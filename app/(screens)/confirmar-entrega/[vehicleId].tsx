// app/(screens)/confirmar-entrega/[vehicleId].tsx
// Pantalla que abre el QR de confirmación de entrega (ver
// portal/src/app/dashboard/leads/[id]/page.tsx) cuando quien escanea ya
// tiene la app instalada — universal link (iOS)/App Link (Android) al
// mismo path que la versión web (marketplace/src/app/confirmar-entrega/
// [vehicleId]/page.tsx). A propósito NO usa Firestore directo ni depende de
// tener sesión propia: la autorización es el token del link, igual que la
// versión web, así que habla con el mismo backend (marketplace) en vez de
// reimplementar la transacción + calificación acá con reglas de seguridad
// que asumen un usuario logueado.
import { Header } from "@/components/Header";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useTheme } from "@/contexts/ThemeContext";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-aware-scroll-view";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

const CONFIRM_DELIVERY_API = "https://matchcars.app/api/confirm-delivery";

type Sale = { vehicle?: { brand?: string; model?: string; year?: number }; sellerName: string };
type State = "loading" | "ready" | "not_found" | "invalid_token" | "already_confirmed" | "error" | "done";

const MESSAGES = {
  not_found: { icon: "help-circle-outline", title: "No encontramos esta venta", text: "Pedile a la agencia que te muestre el código de nuevo." },
  invalid_token: { icon: "qr-code-outline", title: "Este código no sirve", text: "Pedile a la agencia que te muestre uno nuevo." },
  already_confirmed: { icon: "checkmark-circle-outline", title: "Ya estaba confirmada", text: "Esta entrega ya se confirmó. ¡Disfrutá tu auto!" },
  done: { icon: "checkmark-circle-outline", title: "¡Entrega confirmada!", text: "Gracias por calificar. ¡Disfrutá tu auto!" },
  error: { icon: "cloud-offline-outline", title: "No pudimos cargar la venta", text: "Revisá tu conexión y probá de nuevo." },
};

export default function ConfirmarEntregaScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { vehicleId, token } = useLocalSearchParams<{ vehicleId: string; token: string }>();
  const [state, setState] = useState<State>("loading");
  const [sale, setSale] = useState<Sale | null>(null);
  const [score, setScore] = useState(0);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await fetch(`${CONFIRM_DELIVERY_API}?vehicleId=${encodeURIComponent(vehicleId)}&token=${encodeURIComponent(token ?? "")}`);
      const data = await res.json();
      setSale(data);
      setState(["ready", "not_found", "invalid_token", "already_confirmed"].includes(data.state) ? data.state : "error");
    } catch {
      setState("error");
    }
  }, [vehicleId, token]);

  useEffect(() => { load(); }, [load]);

  const submit = async () => {
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch(CONFIRM_DELIVERY_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vehicleId, token, score, comment }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) setState("done");
      else setError(data?.error || "No pudimos confirmar la entrega. Probá de nuevo.");
    } catch {
      setError("No se pudo confirmar. Revisá tu conexión y probá de nuevo.");
    } finally {
      setSubmitting(false);
    }
  };

  const goHome = () => router.replace("/(tabs)");
  const card = { ...cardElevation, backgroundColor: theme.card, borderRadius: 24, padding: 18 };
  const disabled = !score || submitting;
  const car = [sale?.vehicle?.brand, sale?.vehicle?.model, sale?.vehicle?.year].filter(Boolean).join(" ");

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions onBackPress={() => (router.canGoBack() ? router.back() : goHome())} />
      {state === "loading" ? (
        <ActivityIndicator color={theme.accent} style={{ flex: 1 }} />
      ) : state !== "ready" ? (
        <EmptyState {...MESSAGES[state]} action={state === "error" ? { label: "Probar de nuevo", onPress: load } : { label: "Ir al inicio", onPress: goHome }} />
      ) : (
        <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" extraScrollHeight={24} contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) + 12, gap: 14 }}>
          <View style={{ gap: 4 }}>
            <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>¿Ya tenés <Text style={{ color: theme.accent }}>tu auto?</Text></Text>
            <Text style={{ color: theme.textMuted, fontSize: 16, lineHeight: 23 }}>Confirmá solo si {sale?.sellerName || "el vendedor"} ya te lo entregó.</Text>
          </View>
          {!!car && (
            <View style={[card, { flexDirection: "row", alignItems: "center", gap: 14 }]}>
              <Ionicons name="car-sport" size={28} color={theme.accent} />
              <Text style={{ flex: 1, color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800", letterSpacing: -0.6 }}>{car}</Text>
            </View>
          )}
          <View style={[card, { gap: 14 }]}>
            <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800", letterSpacing: -0.6 }}>¿Cómo te atendieron?</Text>
            <View accessibilityRole="radiogroup" style={{ flexDirection: "row", justifyContent: "center" }}>
              {[1, 2, 3, 4, 5].map((n) => (
                <Pressable key={n} onPress={() => setScore(n)} accessibilityRole="radio" accessibilityState={{ checked: n === score }} accessibilityLabel={`${n} ${n === 1 ? "estrella" : "estrellas"}`} style={{ width: 54, height: 54, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name={n <= score ? "star" : "star-outline"} size={38} color={theme.accentBright} />
                </Pressable>
              ))}
            </View>
            <TextInput
              value={comment}
              onChangeText={setComment}
              accessibilityLabel="Comentario"
              placeholder="Contá cómo fue (opcional)"
              placeholderTextColor={theme.textMuted}
              multiline
              submitBehavior="blurAndSubmit"
              returnKeyType="done"
              maxLength={500}
              style={{ minHeight: 88, borderRadius: 14, borderWidth: 1, borderColor: theme.badgeBorder, paddingHorizontal: 14, paddingVertical: 12, textAlignVertical: "top", fontFamily: "Inter_500Medium", fontSize: 16, color: theme.inputText, backgroundColor: theme.inputBackground }}
            />
          </View>
          {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 15, lineHeight: 21, fontWeight: "600", textAlign: "center" }}>{error}</Text>}
          <Pressable onPress={submit} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled, busy: submitting }} style={({ pressed }) => ({ minHeight: 54, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 })}>
            <Text style={{ color: theme.buttonText, fontSize: 18, fontWeight: "800", letterSpacing: -0.3 }}>{submitting ? "Confirmando…" : score ? "Sí, ya lo tengo" : "Elegí las estrellas"}</Text>
          </Pressable>
        </KeyboardAwareScrollView>
      )}
    </SafeAreaView>
  );
}
