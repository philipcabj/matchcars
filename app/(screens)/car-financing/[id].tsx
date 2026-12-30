import { FinancingCard } from "@/components/car/FinancingCard";
import { CarCard } from "@/components/cards/carcard";
import { Header } from "@/components/Header";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { toCarEdit, toFinancing, type CarEdit } from "@/lib/carEdit";
import { db } from "@/lib/firebase";
import { toVehicle } from "@/lib/toVehicle";
import { useLocalSearchParams, useRouter } from "expo-router";
import { doc, getDoc, serverTimestamp, updateDoc } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-aware-scroll-view";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

export default function CarFinancingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<any>(null);
  const [form, setForm] = useState<CarEdit | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    getDoc(doc(db, "vehicles", id))
      .then((snap) => {
        if (!snap.exists()) return;
        setData(snap.data());
        setForm(toCarEdit(snap.data()));
      })
      .catch((e) => console.error("[financiación]", e))
      .finally(() => setLoading(false));
  }, [id]);

  const frame = (children: React.ReactNode) => (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      {children}
    </SafeAreaView>
  );

  if (loading) return frame(<ActivityIndicator color={theme.accent} style={{ flex: 1 }} />);
  if (!form || data?.userId !== user?.uid) return frame(<EmptyState icon="cash-outline" title="No encontramos este auto" text="Puede que ya no exista o que estés sin conexión." action={{ label: "Ir a mis autos", onPress: () => router.dismissTo("/(tabs)/mycars") }} />);

  const price = Number(data.price) || 0;
  const invalid = form.acceptsFinancing && price > 0 && Number(form.finDownPayment) >= price;
  const disabled = saving || invalid;

  const save = async () => {
    setSaving(true);
    setFailed(false);
    try {
      await updateDoc(doc(db, "vehicles", id), {
        acceptsFinancing: form.acceptsFinancing,
        financing: toFinancing(form, price),
        updatedAt: serverTimestamp(),
      });
      if (router.canGoBack()) router.back();
      else router.replace("/(tabs)/mycars");
    } catch (e) {
      console.error("[financiación] guardar", e);
      setFailed(true);
      setSaving(false);
    }
  };

  return frame(
    <>
      <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" extraScrollHeight={24} contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: 24, gap: 14 }}>
        <View style={{ gap: 4 }}>
          <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>Vendelo en <Text style={{ color: theme.accent }}>cuotas</Text></Text>
          <Text style={{ color: theme.textMuted, fontSize: 16, lineHeight: 23 }}>Contá si pedís un anticipo y cómo se paga el resto.</Text>
        </View>
        <View style={{ marginBottom: -12 }}><CarCard vehicle={toVehicle(id, data)} hideLike hideCompare horizontal compact /></View>
        <FinancingCard form={form} onChange={(patch) => setForm({ ...form, ...patch })} price={price} currency={form.currency} />
      </KeyboardAwareScrollView>
      <View style={{ backgroundColor: theme.card, borderTopWidth: 1, borderTopColor: theme.border, paddingHorizontal: 16, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 12) }}>
        <View style={{ width: "100%", maxWidth: 528, alignSelf: "center", gap: 8 }}>
          {failed && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 15, fontWeight: "600", textAlign: "center" }}>No se pudo guardar. Revisá tu conexión y probá de nuevo.</Text>}
          <Pressable onPress={save} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled, busy: saving }} style={({ pressed }) => ({ minHeight: 54, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: invalid ? 0.5 : pressed ? 0.8 : 1 })}>
            {saving ? <ActivityIndicator color={theme.buttonText} /> : <Text style={{ color: theme.buttonText, fontSize: 18, fontWeight: "800", letterSpacing: -0.3 }}>Guardar</Text>}
          </Pressable>
        </View>
      </View>
    </>
  );
}
