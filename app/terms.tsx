import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

const POINTS = [
  { title: "Qué es MatchCars", text: "MatchCars actúa como plataforma para conectar personas interesadas en comprar, vender, permutar o financiar vehículos." },
  { title: "Los datos de cada auto", text: "Los datos de publicación de los vehículos son responsabilidad de quien los carga. MatchCars no garantiza la veracidad ni el estado real del vehículo." },
  { title: "Cuándo te contactamos", text: "El uso de la app implica la aceptación de que el equipo de MatchCars pueda contactarte por los medios proporcionados para coordinar visitas, ofertas y opciones de financiación entre privados." },
  { title: "El cierre de la operación", text: "Cualquier operación final (compra, venta, permuta, financiación) deberá formalizarse por los medios legales correspondientes. Te recomendamos siempre recurrir a profesionales idóneos para documentación y verificación de vehículo." },
  { title: "Tolerancia cero con los abusos", text: "MatchCars tiene una política de TOLERANCIA CERO respecto al contenido objetable o usuarios abusivos. Nos reservamos el derecho de eliminar cualquier contenido que se considere ofensivo, ilegal o inapropiado, así como de bloquear y expulsar a los usuarios que generen dicho contenido, dentro de las 24 horas de haber sido reportados." },
  { title: "Si estos términos cambian", text: "MatchCars podrá actualizar estos términos en el futuro. Te avisaremos dentro de la app cuando haya cambios relevantes." },
];

export default function TermsScreen() {
  const { theme } = useTheme();
  const { user, acceptTerms, logout } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const accept = async () => {
    if (!user) return router.replace("/login");
    setSaving(true);
    setFailed(false);
    try {
      await acceptTerms();
      router.replace("/(tabs)");
    } catch (e) {
      console.error("[términos]", e);
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const leave = async () => {
    try {
      await logout();
      router.replace("/(tabs)");
    } catch (e) {
      console.error("[términos] salir", e);
    }
  };

  const link = (label: string, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityRole="link" style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", opacity: pressed ? 0.6 : 1 })}>
      <Text style={{ color: theme.accent, fontSize: 16, fontWeight: "700" }}>{label}</Text>
    </Pressable>
  );

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <ScrollView contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingTop: 24, paddingBottom: 20, gap: 14 }}>
        <View style={{ gap: 4 }}>
          <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>Antes de <Text style={{ color: theme.accent }}>empezar</Text></Text>
          <Text style={{ color: theme.textMuted, fontSize: 16, lineHeight: 23 }}>Leé los términos y condiciones para usar MatchCars.</Text>
        </View>
        <View style={{ ...cardElevation, backgroundColor: theme.card, borderRadius: 24, padding: 18, gap: 20 }}>
          {POINTS.map((p, i) => (
            <View key={p.title} style={{ gap: 4 }}>
              <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 17, lineHeight: 22, fontWeight: "800", letterSpacing: -0.4 }}>{i + 1}. {p.title}</Text>
              <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 22 }}>{p.text}</Text>
            </View>
          ))}
        </View>
        <View>
          {link("Leer los términos de uso completos", () => router.push("/legal-terms"))}
          {link("Leer la política de privacidad", () => router.push("/privacy"))}
        </View>
      </ScrollView>

      <View style={{ backgroundColor: theme.card, borderTopWidth: 1, borderTopColor: theme.border, paddingHorizontal: 16, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 8) }}>
        <View style={{ width: "100%", maxWidth: 528, alignSelf: "center", gap: 4 }}>
          {failed && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 15, lineHeight: 21, fontWeight: "600", textAlign: "center", marginBottom: 6 }}>No se pudo guardar. Revisá tu conexión y probá de nuevo.</Text>}
          <Pressable onPress={accept} disabled={saving} accessibilityRole="button" accessibilityState={{ disabled: saving, busy: saving }} style={({ pressed }) => ({ minHeight: 54, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: pressed ? 0.8 : 1 })}>
            {saving ? <ActivityIndicator color={theme.buttonText} /> : <Text style={{ color: theme.buttonText, fontSize: 18, fontWeight: "800", letterSpacing: -0.3 }}>Acepto los términos</Text>}
          </Pressable>
          {user && (
            <Pressable onPress={leave} disabled={saving} accessibilityRole="button" style={{ minHeight: 44, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ color: theme.textMuted, fontSize: 15, fontWeight: "600" }}>No acepto, cerrar sesión</Text>
            </Pressable>
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}
