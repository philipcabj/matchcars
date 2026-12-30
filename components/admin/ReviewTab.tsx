import { CarCard } from "@/components/cards/carcard";
import { EmptyState } from "@/components/ui/EmptyState";
import { Text } from "@/components/ui/Text";
import { useTheme } from "@/contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { sendPushNotification } from "@/lib/notifications";
import { toVehicle } from "@/lib/toVehicle";
import type { Vehicle } from "@/types/vehicle";
import { Ionicons } from "@expo/vector-icons";
import { addDoc, collection, doc, getDoc, serverTimestamp, updateDoc } from "firebase/firestore";
import React, { useState } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const FLAGS: Record<string, string> = {
  price_outlier: "Precio muy por debajo del mercado",
  price_high_outlier: "Precio muy por encima del mercado",
  new_user_mass: "Cuenta nueva con muchas publicaciones",
  external_contact: "Teléfono o link en la descripción",
  duplicate_image: "Fotos repetidas en otras publicaciones",
  year_price_mismatch: "El año y el precio no cierran",
};

const carName = (car: Vehicle) => [car.brand, car.model, car.year].filter(Boolean).join(" ");

// Le avisa al dueño por la app y por push; el mail lo manda el servidor al ver el aviso (functions/src/eventMails.ts). Si un aviso falla, la revisión ya quedó hecha.
async function tellOwner(car: Vehicle, reason?: string) {
  if (!car.userId) return;
  const name = carName(car);
  const log = (e: unknown) => console.error("[revisión] aviso", e);
  addDoc(collection(db, "users", car.userId, "system_notifications"), {
    type: reason ? "vehicle_rejected" : "vehicle_approved",
    vehicleId: car.id, brand: car.brand || null, model: car.model || null, year: car.year || null,
    ...(reason ? { rejectionReason: reason } : {}),
    createdAt: serverTimestamp(), read: false,
  }).catch(log);
  try {
    const token = (await getDoc(doc(db, "users", car.userId))).data()?.pushToken;
    if (token) await sendPushNotification(token, reason ? "Tu publicación fue rechazada" : "¡Tu publicación ya está activa!", reason ? `${name || "Tu auto"} necesita algunos cambios antes de publicarse.` : `${name || "Tu auto"} ya está visible para todos los compradores.`, { url: `matchcars://car/${car.id}` });
  } catch (e) {
    log(e);
  }
}

export function ReviewTab({ cars, loading }: { cars: Vehicle[]; loading: boolean }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<Vehicle | null>(null);
  const [reason, setReason] = useState("");

  const review = async (car: Vehicle, why?: string) => {
    if (busy) return;
    setBusy(car.id);
    setFailed(null);
    try {
      await updateDoc(doc(db, "vehicles", car.id), why
        ? { status: "rejected", published: false, rejectedAt: serverTimestamp(), rejectionReason: why }
        : { status: "available", published: true, approvedAt: serverTimestamp() });
      setRejecting(null);
      tellOwner(car, why);
    } catch (e) {
      console.error("[revisión]", e);
      setFailed(car.id);
    } finally {
      setBusy(null);
    }
  };

  const error = <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 15, lineHeight: 21, fontWeight: "600" }}>No se pudo guardar. Revisá tu conexión y tus permisos.</Text>;

  const button = (label: string, onPress: () => void, opts: { car: Vehicle; main?: boolean; disabled?: boolean }) => {
    const disabled = !!busy || opts.disabled;
    return (
      <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={`${label} ${carName(opts.car)}`} accessibilityState={{ disabled }} style={({ pressed }) => ({ flex: 1, minHeight: 50, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: opts.main ? theme.buttonBackground : theme.card, borderWidth: opts.main ? 0 : 2, borderColor: theme.text, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 })}>
        <Text style={{ color: opts.main ? theme.buttonText : theme.text, fontSize: 16, fontWeight: "800" }}>{label}</Text>
      </Pressable>
    );
  };

  if (loading) return <ActivityIndicator color={theme.accent} style={{ flex: 1 }} />;

  return (
    <>
      <FlatList
        data={cars}
        keyExtractor={(car) => car.id}
        contentContainerStyle={{ flexGrow: 1, width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: insets.bottom + 24 }}
        ListEmptyComponent={<EmptyState icon="checkmark-done-outline" title="Está todo revisado" text="Cuando alguien publique un auto, aparece acá." />}
        renderItem={({ item }) => {
          const flags = item.riskFlags ?? [];
          const score = Math.max(item.riskScore ?? 0, flags.some((f) => f.startsWith("price_")) ? 3 : 0);
          const risk = score >= 5 ? "Riesgo alto" : score >= 3 ? "Riesgo medio" : score > 0 ? "Riesgo bajo" : "Sin alertas";
          return (
            <View style={{ marginBottom: 30, gap: 12 }}>
              <View style={{ marginBottom: -12 }}><CarCard vehicle={toVehicle(item.id, item)} hideLike hideCompare /></View>
              <View style={{ borderRadius: 18, padding: 14, gap: 4, backgroundColor: score >= 3 ? theme.accentSoft : theme.goodBackground }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Ionicons name={score >= 3 ? "alert-circle" : "checkmark-circle"} size={20} color={score >= 3 ? theme.accentSoftText : theme.goodText} />
                  <Text style={{ color: score >= 3 ? theme.accentSoftText : theme.goodText, fontSize: 16, fontWeight: "800" }}>{risk}</Text>
                </View>
                {flags.map((f) => <Text key={f} style={{ color: score >= 3 ? theme.accentSoftText : theme.goodText, fontSize: 15, lineHeight: 21 }}>{FLAGS[f] ?? f}</Text>)}
              </View>
              {failed === item.id && !rejecting && error}
              <View style={{ flexDirection: "row", gap: 10 }}>
                {button("Rechazar", () => { setReason(""); setFailed(null); setRejecting(item); }, { car: item })}
                {button(busy === item.id ? "Guardando…" : "Aprobar", () => review(item), { car: item, main: true })}
              </View>
            </View>
          );
        }}
      />

      <Modal visible={!!rejecting} transparent animationType="slide" onRequestClose={() => setRejecting(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
          <Pressable style={{ flex: 1 }} onPress={() => setRejecting(null)} accessibilityRole="button" accessibilityLabel="Cerrar" />
          {rejecting && (
            <View style={{ width: "100%", maxWidth: 560, alignSelf: "center", gap: 14, padding: 20, paddingBottom: Math.max(insets.bottom, 16) + 4, borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: theme.card }}>
              <View style={{ gap: 4 }}>
                <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 24, lineHeight: 29, fontWeight: "800", letterSpacing: -0.7 }}>¿Qué tiene que corregir?</Text>
                <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>Se lo mandamos a quien publicó el {carName(rejecting)}.</Text>
              </View>
              <TextInput value={reason} onChangeText={setReason} accessibilityLabel="Motivo del rechazo" placeholder="Ej: las fotos están borrosas" placeholderTextColor={theme.textMuted} multiline submitBehavior="blurAndSubmit" returnKeyType="done" maxLength={500} style={{ minHeight: 100, borderRadius: 14, borderWidth: 1, borderColor: theme.badgeBorder, paddingHorizontal: 14, paddingVertical: 12, textAlignVertical: "top", fontFamily: "Inter_500Medium", fontSize: 16, color: theme.inputText, backgroundColor: theme.inputBackground }} />
              {failed === rejecting.id && error}
              <View style={{ flexDirection: "row", gap: 10 }}>
                {button("Cancelar", () => setRejecting(null), { car: rejecting })}
                {button(busy ? "Guardando…" : "Rechazar", () => review(rejecting, reason.trim()), { car: rejecting, main: true, disabled: !reason.trim() })}
              </View>
            </View>
          )}
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}
