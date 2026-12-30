import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useTheme } from "@/contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { getUsdToArsRate } from "@/lib/pricing";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";

export function DollarTab() {
  const { theme } = useTheme();
  const [rate, setRate] = useState("");
  const [today, setToday] = useState<{ rate: number; source: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; good?: boolean } | null>(null);

  useEffect(() => {
    getDoc(doc(db, "config", "pricing"))
      .then((snap) => setRate(String(Math.round(Number(snap.data()?.usdToArsRate)) || "")))
      .catch((e) => { console.error("[dólar]", e); setMessage({ text: "No pudimos cargar el valor guardado." }); });
    getUsdToArsRate().then(setToday).catch(() => {});
  }, []);

  const value = Number(rate);
  const disabled = value < 100 || saving;

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await setDoc(doc(db, "config", "pricing"), { usdToArsRate: value, updatedAt: serverTimestamp() }, { merge: true });
      setMessage({ text: "Guardado.", good: true });
    } catch (e) {
      console.error("[dólar] guardar", e);
      setMessage({ text: "No se pudo guardar. Revisá tu conexión y tus permisos." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: 24 }}>
      <View style={{ ...cardElevation, backgroundColor: theme.card, borderRadius: 24, padding: 18, gap: 14 }}>
        <View style={{ gap: 4 }}>
          <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800", letterSpacing: -0.6 }}>Dólar de respaldo</Text>
          <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>La app usa el blue del día{today?.source.includes("Blue") ? ` ($ ${today.rate.toLocaleString("es-AR")})` : ""}. Este valor se usa cuando no lo puede consultar.</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ color: value ? theme.price : theme.textMuted, fontSize: 30, fontWeight: "800" }}>$</Text>
          <TextInput value={value ? value.toLocaleString("es-AR") : ""} onChangeText={(t) => { setMessage(null); setRate(t.replace(/\D/g, "").slice(0, 6)); }} keyboardType="number-pad" inputAccessoryViewButtonLabel="Listo" accessibilityLabel="Pesos por dólar" placeholder="0" placeholderTextColor={theme.textMuted} style={{ flex: 1, minWidth: 0, minHeight: 56, padding: 0, color: theme.price, fontSize: 36, letterSpacing: -1.2, fontFamily: "Inter_800ExtraBold" }} />
        </View>
        {message && <Text accessibilityLiveRegion="polite" style={{ color: message.good ? theme.goodText : theme.error, fontSize: 15, fontWeight: "700" }}>{message.text}</Text>}
        <Pressable onPress={save} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled }} style={({ pressed }) => ({ minHeight: 54, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 })}>
          <Text style={{ color: theme.buttonText, fontSize: 18, fontWeight: "800" }}>{saving ? "Guardando…" : "Guardar"}</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
