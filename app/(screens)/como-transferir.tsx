// app/(screens)/como-transferir.tsx
// Guía "Cómo transferir el auto" — se abre desde el chat cuando una oferta
// queda aceptada (chat/[uid].tsx) o desde el mensaje "transfer_guide" que
// uno le manda al otro. Explica los dos caminos (RUNA online / Registro),
// con el arancel estimado y los pasos marcados según quién la mira. No
// toca ningún trámite: solo guía y linkea al sitio oficial. Textos y números
// en config/transfer.ts.
import { Header } from "@/components/Header";
import {
  estimateTransferFee,
  REGISTRO_TRAMITE_URL,
  RUNA_CIUDADANO_URL,
  runaAvailable,
  stepIsMine,
  stepWho,
  TRANSFER_PREP,
  TRANSFER_STEPS,
  TransferGuideMessage,
  TransferMode,
  TransferRole,
} from "@/config/transfer";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { money } from "@/lib/money";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { addDoc, collection, doc, serverTimestamp, updateDoc } from "firebase/firestore";
import React, { useState } from "react";
import { Linking, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

export default function ComoTransferirScreen() {
  const { theme } = useTheme();
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    price?: string;
    currency?: string;
    car?: string;
    role?: string;
    sellerId?: string;
    vehicleId?: string;
    convId?: string;
  }>();
  const price = Number(params.price) || 0;
  const currency = params.currency || "ARS";
  const role: TransferRole = params.role === "comprador" ? "comprador" : "vendedor";
  const [mode, setMode] = useState<TransferMode>("runa");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [failed, setFailed] = useState(false);

  const fee = estimateTransferFee(price, mode);
  const runaFee = estimateTransferFee(price, "runa");
  const savings = estimateTransferFee(price, "registro") - runaFee;
  const other = role === "vendedor" ? "comprador" : "vendedor";

  // Le deja la guía en el chat como un mensaje especial — el otro la abre
  // con su propio rol (ver TransferGuideMessage en config/transfer.ts).
  const shareInChat = async () => {
    if (!params.convId || !user?.uid || sending || sent) return;
    setSending(true);
    setFailed(false);
    try {
      const guide: TransferGuideMessage = {
        sellerId: params.sellerId || (role === "vendedor" ? user.uid : ""),
        price,
        currency,
        car: params.car || "",
        vehicleId: params.vehicleId || null,
      };
      const text = "Te mandé la guía para transferir el auto";
      const createdAt = serverTimestamp();
      await addDoc(collection(db, "conversations", params.convId, "messages"), {
        senderId: user.uid,
        text,
        kind: "transfer_guide",
        guide,
        createdAt,
      });
      await updateDoc(doc(db, "conversations", params.convId), {
        lastMessage: text,
        lastSenderId: user.uid,
        updatedAt: createdAt,
        readBy: [user.uid],
        [`lastSeen.${user.uid}`]: createdAt,
      });
      setSent(true);
    } catch (e) {
      console.error("[guía transferencia]", e);
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  const card = { ...cardElevation, backgroundColor: theme.card, borderRadius: 24, padding: 18 };
  const cardTitle = (text: string) => <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800", letterSpacing: -0.6 }}>{text}</Text>;
  const muted = { color: theme.textMuted, fontSize: 15, lineHeight: 21 };

  const button = (label: string, onPress: () => void, secondary?: boolean) => (
    <Pressable onPress={onPress} disabled={secondary && sending} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 54, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, borderRadius: 16, backgroundColor: secondary ? theme.card : theme.buttonBackground, borderWidth: secondary ? 2 : 0, borderColor: theme.text, opacity: pressed || (secondary && sending) ? 0.7 : 1 })}>
      <Text style={{ color: secondary ? theme.text : theme.buttonText, fontSize: 17, fontWeight: "800", letterSpacing: -0.3, textAlign: "center" }}>{label}</Text>
    </Pressable>
  );

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      <ScrollView contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) + 12, gap: 14 }}>
        <View style={{ gap: 4 }}>
          <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>Pasalo a <Text style={{ color: theme.accent }}>{role === "vendedor" ? "su nombre" : "tu nombre"}</Text></Text>
          <Text style={{ color: theme.textMuted, fontSize: 16, lineHeight: 23 }}>{params.car ? `Cómo transferir el ${params.car}, paso a paso.` : "Cómo transferir el auto, paso a paso."}</Text>
        </View>

        <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 4, padding: 4, borderRadius: 18, backgroundColor: theme.inputBackground }}>
          {([["runa", "Online (RUNA)"], ["registro", "En el Registro"]] as const).map(([m, label]) => {
            const on = mode === m;
            return (
              <Pressable key={m} onPress={() => setMode(m)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ flex: 1, minHeight: 46, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: on ? theme.ink : "transparent" }}>
                <Text style={{ color: on ? "#FFFFFF" : theme.textMuted, fontSize: 15, fontWeight: "800" }}>{label}</Text>
              </Pressable>
            );
          })}
        </View>

        {mode === "runa" && !runaAvailable() && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 16, padding: 14, backgroundColor: theme.accentSoft }}>
            <Ionicons name="time-outline" size={22} color={theme.accentSoftText} />
            <Text style={{ flex: 1, color: theme.accentSoftText, fontSize: 15, lineHeight: 21, fontWeight: "600" }}>RUNA funciona desde el 4 de enero de 2027.</Text>
          </View>
        )}

        <View style={[card, { gap: 4 }]}>
          {cardTitle("Cuánto cuesta")}
          <Text style={{ marginTop: 4, color: theme.title, fontSize: 32, lineHeight: 38, fontWeight: "800", letterSpacing: -1.1 }}>{price > 0 ? money(fee, currency) : mode === "runa" ? "0,8%" : "1%"}</Text>
          <Text style={muted}>
            {price > 0 ? `Es el ${mode === "runa" ? "0,8%" : "1%"} de ${money(price, currency)}, el precio ${params.convId ? "acordado" : "publicado"}. Lo suele pagar el comprador.` : "Del valor del auto. Lo suele pagar el comprador."}
          </Text>
          {price > 0 && savings > 0 && (
            <Text style={mode === "runa" ? { color: theme.goodText, fontSize: 15, lineHeight: 21, fontWeight: "700" } : muted}>
              {mode === "runa" ? `Ahorrás ${money(savings, currency)} contra ir al Registro.` : `Por RUNA serían ${money(runaFee, currency)} y sin turnos.`}
            </Text>
          )}
          <Text style={{ marginTop: 6, color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>Es un estimado. El Registro puede usar la tabla de valuación si es mayor, hay un mínimo y pueden sumarse sellos provinciales.</Text>
        </View>

        <View style={[card, { gap: 16 }]}>
          {cardTitle("Tené a mano")}
          {TRANSFER_PREP[mode].map((p) => (
            <View key={p.title} style={{ gap: 2 }}>
              <Text style={{ color: theme.text, fontSize: 16, lineHeight: 21, fontWeight: "700" }}>{p.title}</Text>
              <Text style={muted}>{p.sub}</Text>
            </View>
          ))}
        </View>

        <View style={[card, { gap: 18 }]}>
          {cardTitle("Paso a paso")}
          {TRANSFER_STEPS[mode].map((s, i) => {
            const mine = stepIsMine(s.role, role);
            return (
              <View key={`${mode}-${i}`} accessible style={{ flexDirection: "row", gap: 12 }}>
                <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: mine ? theme.buttonBackground : theme.badgeBorder }}>
                  <Text style={{ color: mine ? theme.buttonText : theme.text, fontSize: 15, fontWeight: "800" }}>{i + 1}</Text>
                </View>
                <View style={{ flex: 1, gap: 1, paddingTop: 4 }}>
                  <Text style={{ color: mine ? theme.accent : theme.textMuted, fontSize: 15, fontWeight: "800" }}>{stepWho(s.role, role)}</Text>
                  <Text style={{ color: theme.text, fontSize: 16, lineHeight: 23 }}>{s.text}</Text>
                </View>
              </View>
            );
          })}
        </View>

        <View style={{ flexDirection: "row", gap: 12, borderRadius: 24, padding: 18, backgroundColor: theme.accentSoft }}>
          <Ionicons name="shield-checkmark" size={24} color={theme.accentSoftText} />
          <Text style={{ flex: 1, color: theme.accentSoftText, fontSize: 15, lineHeight: 22, fontWeight: "600" }}>
            La plata del auto la arreglan entre ustedes. Acordá cómo se paga antes de firmar el 08 y no entregues el auto sin el pago acreditado.
          </Text>
        </View>

        {button(mode === "runa" ? "Abrir RUNA" : "Ver el trámite oficial", () => { Linking.openURL(mode === "runa" ? RUNA_CIUDADANO_URL : REGISTRO_TRAMITE_URL).catch(() => {}); })}
        {!!params.convId && button(sending ? "Enviando…" : sent ? "Guía enviada. Volver al chat" : `Mandarle la guía al ${other}`, sent ? () => router.back() : shareInChat, true)}
        {failed && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 15, fontWeight: "600", textAlign: "center" }}>No se pudo mandar. Revisá tu conexión y probá de nuevo.</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}
