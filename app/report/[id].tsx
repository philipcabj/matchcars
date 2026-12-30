import { Header } from "@/components/Header";
import { EmptyState, LoginPrompt } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { notifyAdminNewReport } from "@/lib/admin-notifications";
import { db } from "@/lib/firebase";
import { logger } from "@/lib/logger";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { addDoc, collection, doc, increment, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import React, { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-aware-scroll-view";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

const REASONS = ["Contenido inapropiado", "Spam o fraude", "Información falsa", "Acoso", "Otro"];

export default function ReportScreen() {
  const { id, type } = useLocalSearchParams<{ id: string; type?: string }>(); // id de un auto o de una persona
  const isPerson = type === "user";
  const { theme } = useTheme();
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sent, setSent] = useState(false);

  const leave = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)"));

  const send = async () => {
    if (!user) return;
    setSending(true);
    setFailed(false);
    try {
      // Primero el bloqueo: si algo falla y se reintenta, no queda el reporte repetido.
      if (isPerson) await setDoc(doc(db, "users", user.uid, "blocked", id), { uid: id, blockedAt: serverTimestamp(), reason });
      const report = { targetId: id, targetType: type || "vehicle", reason, details: details.trim(), reportedBy: user.uid };
      const ref = await addDoc(collection(db, "reports"), { ...report, createdAt: serverTimestamp(), status: "pending" });
      notifyAdminNewReport(ref.id, report).catch(() => {});
      if (isPerson) updateDoc(doc(db, "users", id), { flags: increment(1) }).catch((e) => logger.log("Error incrementing flags:", e));
      setSent(true);
    } catch (e) {
      console.error("[reporte]", e);
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  const disabled = !reason || sending;

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions onBackPress={leave} />
      {!user ? (
        <LoginPrompt icon="flag-outline" title="Entrá para reportar" text="Necesitamos saber quién reporta para poder revisarlo." />
      ) : sent ? (
        <EmptyState icon="shield-checkmark-outline" title="Gracias por avisar" text={isPerson ? "Lo vamos a revisar. Además bloqueamos a esta persona: ya no se pueden escribir." : "Vamos a revisar la publicación."} action={{ label: "Listo", onPress: leave }} />
      ) : (
        <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" extraScrollHeight={24} contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) + 12, gap: 14 }}>
          <View style={{ gap: 4 }}>
            <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>¿Qué <Text style={{ color: theme.accent }}>pasó?</Text></Text>
            <Text style={{ color: theme.textMuted, fontSize: 16, lineHeight: 23 }}>{isPerson ? "La persona no se entera de que la reportaste." : "El vendedor no se entera de que lo reportaste."}</Text>
          </View>
          <View accessibilityRole="radiogroup" style={{ ...cardElevation, backgroundColor: theme.card, borderRadius: 24, paddingHorizontal: 18, paddingVertical: 4 }}>
            {REASONS.map((r, i) => (
              <Pressable key={r} onPress={() => setReason(r)} accessibilityRole="radio" accessibilityState={{ checked: reason === r }} style={({ pressed }) => ({ minHeight: 56, flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: i ? 1 : 0, borderTopColor: theme.border, opacity: pressed ? 0.6 : 1 })}>
                <Text style={{ flex: 1, color: theme.text, fontSize: 16, fontWeight: "600" }}>{r}</Text>
                <Ionicons name={reason === r ? "checkmark-circle" : "ellipse-outline"} size={26} color={reason === r ? theme.accentBright : theme.textMuted} />
              </Pressable>
            ))}
          </View>
          <TextInput
            value={details}
            onChangeText={setDetails}
            accessibilityLabel="Detalles"
            placeholder="Contanos más (opcional)"
            placeholderTextColor={theme.textMuted}
            multiline
            submitBehavior="blurAndSubmit"
            returnKeyType="done"
            maxLength={1000}
            style={{ minHeight: 110, borderRadius: 18, borderWidth: 1, borderColor: theme.badgeBorder, paddingHorizontal: 16, paddingVertical: 14, textAlignVertical: "top", fontFamily: "Inter_500Medium", fontSize: 16, color: theme.text, backgroundColor: theme.card }}
          />
          {failed && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 15, fontWeight: "600", textAlign: "center" }}>No se pudo enviar. Revisá tu conexión y probá de nuevo.</Text>}
          <Pressable onPress={send} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled, busy: sending }} style={({ pressed }) => ({ minHeight: 54, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 })}>
            <Text style={{ color: theme.buttonText, fontSize: 18, fontWeight: "800", letterSpacing: -0.3 }}>{sending ? "Enviando…" : "Enviar reporte"}</Text>
          </Pressable>
        </KeyboardAwareScrollView>
      )}
    </SafeAreaView>
  );
}
