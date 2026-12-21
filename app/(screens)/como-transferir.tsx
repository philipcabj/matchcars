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
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { addDoc, collection, doc, serverTimestamp, updateDoc } from "firebase/firestore";
import React, { useState } from "react";
import { Linking, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

const ORANGE = "#F97316";

export default function ComoTransferirScreen() {
  const { theme } = useTheme();
  const { user } = useAuth();
  const router = useRouter();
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

  const fmt = (n: number) => `${currency} ${n.toLocaleString("es-AR")}`;
  const fee = estimateTransferFee(price, mode);
  const runaFee = estimateTransferFee(price, "runa");
  const savings = estimateTransferFee(price, "registro") - runaFee;
  const other = role === "vendedor" ? "comprador" : "vendedor";

  // Le deja la guía en el chat como un mensaje especial — el otro la abre
  // con su propio rol (ver TransferGuideMessage en config/transfer.ts).
  const shareInChat = async () => {
    if (!params.convId || !user?.uid || sending || sent) return;
    setSending(true);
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
    } catch {
      // Sin alerta propia: el botón vuelve a quedar disponible para reintentar.
    } finally {
      setSending(false);
    }
  };

  const tab = (m: TransferMode, label: string) => {
    const on = mode === m;
    return (
      <TouchableOpacity
        onPress={() => setMode(m)}
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        style={{
          flex: 1,
          minHeight: 44,
          borderRadius: 9,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: on ? theme.card : "transparent",
          shadowColor: "#000",
          shadowOpacity: on ? 0.1 : 0,
          shadowRadius: 2,
          shadowOffset: { width: 0, height: 1 },
          elevation: on ? 1 : 0,
        }}
      >
        <Text style={{ color: on ? theme.text : theme.secondaryText, fontWeight: on ? "700" : "600", fontSize: 14 }}>{label}</Text>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <Header title="Cómo transferir el auto" showBack />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        {price > 0 && (
          <View>
            <Text style={{ color: theme.secondaryText, fontSize: 13 }}>
              {params.car ? `${params.car} · precio acordado` : "Precio acordado"}
            </Text>
            <Text style={{ color: theme.text, fontSize: 26, fontWeight: "800" }}>{fmt(price)}</Text>
          </View>
        )}

        <View style={{ flexDirection: "row", gap: 4, backgroundColor: theme.inputBackground, borderRadius: 12, padding: 4 }}>
          {tab("runa", "Online (RUNA)")}
          {tab("registro", "En el Registro")}
        </View>

        {mode === "runa" && !runaAvailable() && (
          <View style={{ backgroundColor: "#F59E0B15", borderRadius: 12, padding: 12, borderWidth: 1, borderColor: "#F59E0B44" }}>
            <Text style={{ color: "#B45309", fontSize: 13, fontWeight: "600" }}>RUNA funciona desde el 4 de enero de 2027.</Text>
          </View>
        )}

        <View style={{ backgroundColor: theme.card, borderRadius: 16, padding: 16, gap: 6 }}>
          <Text style={{ color: theme.secondaryText, fontSize: 13 }}>Arancel de transferencia estimado</Text>
          <View style={{ flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
            <Text style={{ color: theme.text, fontSize: 28, fontWeight: "800" }}>{price > 0 ? fmt(fee) : mode === "runa" ? "0,8%" : "1%"}</Text>
            <Text style={{ color: theme.secondaryText, fontSize: 13 }}>
              {price > 0 ? (mode === "runa" ? "0,8% · " : "1% · ") : "del valor · "}lo suele pagar el comprador
            </Text>
          </View>
          {price > 0 && mode === "runa" && savings > 0 && (
            <Text style={{ color: "#15803D", fontSize: 13, fontWeight: "700" }}>{fmt(savings)} menos que en el Registro</Text>
          )}
          {price > 0 && mode === "registro" && (
            <Text style={{ color: theme.secondaryText, fontSize: 13 }}>Por RUNA serían {fmt(runaFee)} y sin turnos.</Text>
          )}
        </View>

        <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700", marginTop: 4 }}>Antes de arrancar</Text>
        {TRANSFER_PREP[mode].map((p) => (
          <View key={p.title} style={{ backgroundColor: theme.card, borderRadius: 12, padding: 12, flexDirection: "row", gap: 10 }}>
            <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: ORANGE, marginTop: 1 }} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: theme.text, fontSize: 14, fontWeight: "600" }}>{p.title}</Text>
              <Text style={{ color: theme.secondaryText, fontSize: 13, lineHeight: 18 }}>{p.sub}</Text>
            </View>
          </View>
        ))}

        <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700", marginTop: 4 }}>Paso a paso</Text>
        {TRANSFER_STEPS[mode].map((s, i) => {
          const mine = stepIsMine(s.role, role);
          return (
            <View
              key={`${mode}-${i}`}
              style={{
                backgroundColor: theme.card,
                borderRadius: 12,
                padding: 12,
                flexDirection: "row",
                gap: 12,
                borderWidth: mine ? 1.5 : 1,
                borderColor: mine ? ORANGE : theme.inputBackground,
              }}
            >
              <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: mine ? ORANGE : theme.inputBackground }}>
                <Text style={{ color: mine ? "#FFFFFF" : theme.text, fontWeight: "800", fontSize: 13 }}>{i + 1}</Text>
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <View style={{ alignSelf: "flex-start", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: mine ? "#FFEDD5" : "#DBEAFE" }}>
                  <Text style={{ color: mine ? "#9A3412" : "#1E40AF", fontSize: 12, fontWeight: "700" }}>{stepWho(s.role, role)}</Text>
                </View>
                <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{s.text}</Text>
              </View>
            </View>
          );
        })}

        <View style={{ backgroundColor: "#FFFBEB", borderColor: "#FCD34D", borderWidth: 1, borderRadius: 14, padding: 14, flexDirection: "row", gap: 10 }}>
          <Ionicons name="shield-checkmark-outline" size={22} color="#B45309" />
          <Text style={{ flex: 1, color: "#78350F", fontSize: 13, lineHeight: 19 }}>
            La plata del auto la arreglan entre ustedes. Acordá cómo se paga antes de firmar el 08 y no entregues el auto sin el pago acreditado.
          </Text>
        </View>

        <TouchableOpacity
          onPress={() => Linking.openURL(mode === "runa" ? RUNA_CIUDADANO_URL : REGISTRO_TRAMITE_URL)}
          style={{ minHeight: 48, borderRadius: 12, backgroundColor: ORANGE, alignItems: "center", justifyContent: "center", marginTop: 4 }}
        >
          <Text style={{ color: "#FFFFFF", fontWeight: "700", fontSize: 15 }}>{mode === "runa" ? "Abrir RUNA" : "Cómo es el trámite en el Registro"}</Text>
        </TouchableOpacity>

        {!!params.convId && (
          <TouchableOpacity
            onPress={sent ? () => router.back() : shareInChat}
            disabled={sending}
            style={{ minHeight: 48, borderRadius: 12, backgroundColor: theme.card, borderWidth: 1, borderColor: theme.likeBox, alignItems: "center", justifyContent: "center", opacity: sending ? 0.6 : 1 }}
          >
            <Text style={{ color: theme.text, fontWeight: "600", fontSize: 14 }}>
              {sending ? "Enviando…" : sent ? "Guía enviada · volver al chat" : `Mandarle la guía al ${other}`}
            </Text>
          </TouchableOpacity>
        )}

        <Text style={{ color: theme.textLight, fontSize: 12, lineHeight: 17, marginTop: 2 }}>
          Estimado sobre el precio acordado. El Registro puede usar la tabla de valuación si es mayor, hay un mínimo y pueden sumarse sellos provinciales.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
