// La verificación con DNI todavía no tiene proveedor contratado: hasta entonces
// esta pantalla lo dice y ofrece lo que hoy sí suma confianza. Cuando haya uno,
// el resultado lo tiene que escribir el servidor, no la app.
import { Header } from "@/components/Header";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

export default function VerifyIdentityScreen() {
  const { theme } = useTheme();
  const { user, profile } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const p = profile as any;
  const verified = p?.kycStatus === "verified";

  const steps = [
    { label: "Tu nombre completo", done: !!p?.firstName && !!p?.lastName },
    { label: "Una foto tuya o el logo de tu agencia", done: !!p?.photoURL },
    { label: "Unas líneas sobre vos", done: !!p?.description },
    { label: "Un WhatsApp para que te escriban", done: !!p?.whatsapp },
  ];
  const card = { ...cardElevation, backgroundColor: theme.card, borderRadius: 24, padding: 18 };

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      <ScrollView contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) + 12, gap: 14 }}>
        <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>
          {verified ? "Tu identidad está " : "Que confíen "}<Text style={{ color: theme.accent }}>{verified ? "verificada" : "en vos"}</Text>
        </Text>

        <View style={[card, { flexDirection: "row", gap: 14 }]}>
          <View style={{ width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", backgroundColor: verified ? theme.goodBackground : theme.accentSoft }}>
            <Ionicons name={verified ? "shield-checkmark" : "id-card-outline"} size={26} color={verified ? theme.goodText : theme.accentSoftText} />
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={{ color: theme.title, fontSize: 18, lineHeight: 23, fontWeight: "800", letterSpacing: -0.4 }}>{verified ? "Ya se ve en tu perfil y en tus autos" : "Verificación con DNI: muy pronto"}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>{verified ? "Los compradores saben que sos quien decís ser." : "Todavía no está disponible. Cuando se active, la vas a poder hacer desde acá."}</Text>
          </View>
        </View>

        {!!user && !verified && (
          <View style={[card, { gap: 4 }]}>
            <Text style={{ color: theme.title, fontSize: 20, fontWeight: "800", letterSpacing: -0.5 }}>Lo que ya podés hacer</Text>
            {steps.map((step) => (
              <View key={step.label} accessible accessibilityLabel={`${step.label}: ${step.done ? "listo" : "falta"}`} style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12 }}>
                <Ionicons name={step.done ? "checkmark-circle" : "ellipse-outline"} size={24} color={step.done ? theme.accentBright : theme.textMuted} />
                <Text style={{ flex: 1, color: step.done ? theme.textMuted : theme.text, fontSize: 16, fontWeight: "600" }}>{step.label}</Text>
              </View>
            ))}
            {steps.some((s) => !s.done) && (
              <Pressable onPress={() => router.push("/(screens)/edit-profile")} accessibilityRole="button" style={({ pressed }) => ({ marginTop: 8, minHeight: 52, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: pressed ? 0.8 : 1 })}>
                <Text style={{ color: theme.buttonText, fontSize: 17, fontWeight: "800" }}>Completar mi perfil</Text>
              </Pressable>
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
