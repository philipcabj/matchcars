import { Text } from "@/components/ui/Text";
import { useTheme } from "@/contexts/ThemeContext";
import { cdnImage } from "@/lib/cloudinary";
import { money } from "@/lib/money";
import { hourLabel, dayLabel, toMs } from "@/lib/when";
import { Offer, OfferStatus } from "@/types/commerce";
import { THUMB_IMAGE } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { Image as ExpoImage } from "expo-image";
import React, { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

interface Props {
  offer: Offer & { id: string };
  viewerRole: "buyer" | "seller";
  bare?: boolean; // dentro del panel del chat, que ya muestra el auto y el estado
  locked?: boolean; // el auto ya no está a la venta: se ve la oferta, sin botones
  onAccept?: () => Promise<void>;
  onReject?: () => Promise<void>;
  onCounter?: (amount: number, currency: "ARS" | "USD", note?: string) => Promise<void>;
  onWithdraw?: () => Promise<void>;
}

const STATUS_LABEL: Record<OfferStatus, string> = {
  pending: "Pendiente",
  countered: "Contraoferta",
  accepted: "Aceptada",
  rejected: "Rechazada",
  expired: "Vencida",
  withdrawn: "Retirada",
};

export function OfferCard({ offer, viewerRole, bare, locked, onAccept, onReject, onCounter, onWithdraw }: Props) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [countering, setCountering] = useState(false);
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<"ARS" | "USD">(offer.currency);
  const [note, setNote] = useState("");

  const expired = offer.status === "pending" && !!offer.expiresAt && toMs(offer.expiresAt) < Date.now();
  const status: OfferStatus = expired ? "expired" : offer.status;
  const open = (status === "pending" || status === "countered") && !locked;
  const car = offer.vehicleSnapshot;

  const run = async (fn?: () => Promise<void>, onDone?: () => void) => {
    if (!fn || loading) return;
    setLoading(true);
    setError("");
    try {
      await fn();
      onDone?.();
    } catch (e) {
      console.error("[offer]", e);
      setError("No se pudo guardar. Revisá tu conexión y probá de nuevo.");
    } finally {
      setLoading(false);
    }
  };

  const tone = status === "accepted"
    ? { bg: theme.goodBackground, fg: theme.goodText }
    : status === "pending" || status === "countered"
    ? { bg: theme.accentSoft, fg: theme.accentSoftText }
    : { bg: theme.background, fg: theme.textMuted };

  const line = (label: string, value: string, strong = false) => (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
      <Text style={{ color: strong ? theme.text : theme.textMuted, fontSize: 15, fontWeight: strong ? "800" : "500" }}>{label}</Text>
      <Text style={{ color: strong ? theme.price : theme.textMuted, fontSize: strong ? 21 : 15, fontWeight: strong ? "800" : "500", letterSpacing: strong ? -0.6 : 0 }}>{value}</Text>
    </View>
  );
  const button = (label: string, onPress: () => void, kind: "main" | "soft" | "danger", flex = 1) => (
    <Pressable
      onPress={onPress}
      disabled={loading}
      accessibilityRole="button"
      style={({ pressed }) => ({ flexGrow: flex, minHeight: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, borderRadius: 14, backgroundColor: kind === "main" ? theme.buttonBackground : theme.background, opacity: loading ? 0.5 : pressed ? 0.8 : 1 })}
    >
      <Text style={{ color: kind === "main" ? theme.buttonText : kind === "danger" ? theme.error : theme.text, fontSize: 15, fontWeight: "800" }}>{label}</Text>
    </Pressable>
  );

  const counter = offer.counterAmount ? money(offer.counterAmount, offer.counterCurrency ?? offer.currency) : null;
  const inputStyle = { minHeight: 52, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: theme.background, color: theme.text, fontSize: 16 } as const;

  return (
    <View style={bare ? { gap: 10 } : { gap: 10, padding: 14, marginVertical: 4, borderRadius: 20, backgroundColor: theme.card }}>
      {!bare && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={{ width: 48, height: 40, borderRadius: 10, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.inputBackground }}>
            {car?.coverUrl
              ? <ExpoImage source={{ uri: cdnImage(car.coverUrl, THUMB_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
              : <Ionicons name="car-sport-outline" size={20} color={theme.textMuted} />}
          </View>
          <Text numberOfLines={1} style={{ flex: 1, color: theme.title, fontSize: 16, fontWeight: "800", letterSpacing: -0.3 }}>{[car?.brand, car?.model, car?.year].filter(Boolean).join(" ") || "Oferta"}</Text>
          <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 99, backgroundColor: tone.bg }}>
            <Text style={{ color: tone.fg, fontSize: 13, fontWeight: "700" }}>{STATUS_LABEL[status]}</Text>
          </View>
        </View>
      )}

      {!!car?.price && line("Publicado a", money(car.price, car.currency ?? offer.currency))}
      {line(viewerRole === "buyer" ? "Ofreciste" : "Te ofrecieron", money(offer.amount, offer.currency), !counter)}
      {counter && line(viewerRole === "seller" ? "Contraofertaste" : "Te contraofertaron", counter, true)}

      {offer.includesTradeIn && <Text style={{ color: theme.text, fontSize: 14, lineHeight: 19 }}>Entrega un auto{offer.tradeInDescription ? `: ${offer.tradeInDescription}` : ""}</Text>}
      {offer.includesFinancing && <Text style={{ color: theme.text, fontSize: 14, lineHeight: 19 }}>Necesita financiación{offer.financingNote ? `: ${offer.financingNote}` : ""}</Text>}
      {!!offer.note && <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 19 }}>“{offer.note}”</Text>}
      {!!offer.counterNote && <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 19 }}>“{offer.counterNote}”</Text>}
      {open && status === "pending" && !!offer.expiresAt && (
        <Text style={{ color: theme.textMuted, fontSize: 14 }}>Vence: {dueLabel(offer.expiresAt)}</Text>
      )}

      {!!error && !countering && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 14, fontWeight: "600" }}>{error}</Text>}
      {open && viewerRole === "seller" && status === "pending" && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {button("Aceptar", () => run(onAccept), "main", 2)}
          {button("Contraofertar", () => { setError(""); setCountering(true); }, "soft")}
          {button("Rechazar", () => run(onReject), "danger")}
        </View>
      )}
      {open && viewerRole === "buyer" && status === "countered" && (
        <View style={{ flexDirection: "row", gap: 8 }}>
          {button("Aceptar", () => run(onAccept), "main", 2)}
          {button("Rechazar", () => run(onReject), "danger")}
        </View>
      )}
      {open && viewerRole === "buyer" && status === "pending" && button("Retirar mi oferta", () => run(onWithdraw), "soft")}
      {open && viewerRole === "seller" && status === "countered" && !bare && <Text style={{ color: theme.textMuted, fontSize: 14 }}>Esperando al comprador</Text>}
      {loading && <ActivityIndicator color={theme.accent} />}

      <Modal visible={countering} transparent animationType="slide" onRequestClose={() => setCountering(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
          <Pressable style={{ flex: 1, minHeight: 40 }} onPress={() => setCountering(false)} accessibilityRole="button" accessibilityLabel="Cerrar" />
          <View style={{ flexShrink: 1, width: "100%", maxWidth: 560, alignSelf: "center", backgroundColor: theme.card, borderTopLeftRadius: 26, borderTopRightRadius: 26 }}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 20, gap: 12 }}>
              <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 26, lineHeight: 31, fontWeight: "800", letterSpacing: -0.8 }}>¿Por cuánto <Text style={{ color: theme.accent, fontWeight: "800" }}>lo dejás</Text>?</Text>
              <Text style={{ color: theme.textMuted, fontSize: 15 }}>Te ofrecieron {money(offer.amount, offer.currency)}.</Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                {(["ARS", "USD"] as const).map((c) => (
                  <Pressable key={c} onPress={() => setCurrency(c)} accessibilityRole="radio" accessibilityState={{ selected: currency === c }} style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 18, borderRadius: 99, backgroundColor: currency === c ? theme.ink : theme.background }}>
                    <Text style={{ color: currency === c ? "#FFFFFF" : theme.text, fontSize: 15, fontWeight: "700" }}>{c === "ARS" ? "Pesos" : "Dólares"}</Text>
                  </Pressable>
                ))}
              </View>
              <TextInput
                value={amount ? Number(amount).toLocaleString("es-AR") : ""}
                onChangeText={(t) => setAmount(t.replace(/\D/g, "").slice(0, 12))}
                keyboardType="number-pad"
                inputAccessoryViewButtonLabel="Listo"
                accessibilityLabel="Monto de la contraoferta"
                placeholder="0"
                placeholderTextColor={theme.textMuted}
                style={[inputStyle, { fontSize: 22, fontFamily: "Inter_800ExtraBold" }]}
              />
              <TextInput
                value={note}
                onChangeText={setNote}
                accessibilityLabel="Nota para el comprador"
                placeholder="Sumá una nota (opcional)"
                placeholderTextColor={theme.textMuted}
                multiline
                style={[inputStyle, { minHeight: 76, textAlignVertical: "top" }]}
              />
              {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 14, fontWeight: "600" }}>{error}</Text>}
              <View style={{ flexDirection: "row", gap: 10 }}>
                {button("Cancelar", () => setCountering(false), "soft")}
                {button(loading ? "Enviando…" : "Enviar contraoferta", () => {
                  if (!Number(amount)) return setError("Escribí el monto.");
                  if (onCounter) run(() => onCounter(Number(amount), currency, note.trim() || undefined), () => setCountering(false));
                }, "main", 2)}
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

// dayLabel está pensado para fechas pasadas; una oferta vence en 48 h como mucho.
function dueLabel(ts: any): string {
  const date = new Date(toMs(ts));
  const days = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
  return `${days === 0 ? "hoy" : days === 1 ? "mañana" : days === 2 ? "pasado mañana" : dayLabel(ts)} a las ${hourLabel(ts)}`;
}
