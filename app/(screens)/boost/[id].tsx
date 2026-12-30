import { CarCard } from "@/components/cards/carcard";
import { Header } from "@/components/Header";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useRevenueCat } from "@/contexts/RevenueCatContext";
import { useTheme } from "@/contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { toVehicle } from "@/lib/toVehicle";
import type { Vehicle } from "@/types/vehicle";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { doc, getDoc, serverTimestamp, updateDoc } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

const BENEFITS: { icon: keyof typeof Ionicons.glyphMap; text: string }[] = [
  { icon: "arrow-up-circle-outline", text: "Sale antes que los demás en la app y en la web" },
  { icon: "star-outline", text: "Lleva la etiqueta Destacado" },
  { icon: "time-outline", text: "Dura 7 días" },
];

export default function BoostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, profile } = useAuth();
  const { currentOffering, purchasePackage, isReady } = useRevenueCat();

  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    getDoc(doc(db, "vehicles", id))
      .then((snap) => { if (snap.exists()) setVehicle(toVehicle(snap.id, snap.data())); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [id]);

  const pkg = currentOffering?.availablePackages.find((p) => p.identifier === "matchcars_boost_7days");
  const isAdmin = profile?.role === "admin";
  const canFeature = !!pkg || isAdmin || paid;

  const feature = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    let charged = paid;
    try {
      if (pkg && !charged) {
        await purchasePackage(pkg);
        charged = true;
        setPaid(true);
      }
      await updateDoc(doc(db, "vehicles", id), { isFeatured: true, featuredAt: serverTimestamp(), boostType: "paid_7_days" });
      setDone(true);
    } catch (e: any) {
      // Si ya se cobró, el botón pasa a "Terminar de destacar" y no vuelve a cobrar.
      // shortcut: eso se pierde si cierra la pantalla; al activar la venta de verdad, que lo destaque el servidor.
      if (charged) setError("El pago salió bien, pero no pudimos destacar el auto. Tocá de nuevo: no te vamos a volver a cobrar.");
      else if (!e?.userCancelled) setError("No se pudo hacer la compra. No te cobramos nada.");
    } finally {
      setBusy(false);
    }
  };

  const goBack = () => router.dismissTo("/(tabs)/mycars");
  const mine = !!vehicle && (vehicle.userId === user?.uid || isAdmin);
  const button = (label: string, onPress: () => void) => (
    <Pressable onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityState={{ busy }} style={({ pressed }) => ({ minHeight: 54, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: pressed ? 0.8 : 1 })}>
      {busy ? <ActivityIndicator color={theme.buttonText} /> : <Text style={{ color: theme.buttonText, fontSize: 17, fontWeight: "800" }}>{label}</Text>}
    </Pressable>
  );

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      {loading || !isReady ? <ActivityIndicator color={theme.accent} style={{ flex: 1 }} />
      : !mine ? <EmptyState icon="car-outline" title="No encontramos este auto" text="Puede que ya no exista o que estés sin conexión." action={{ label: "Ir a mis autos", onPress: goBack }} />
      : done ? <EmptyState icon="star" title="Tu auto está destacado" text="Durante 7 días sale antes que los demás." action={{ label: "Ir a mis autos", onPress: goBack }} />
      : (
        <ScrollView contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) + 12, gap: 14 }}>
          <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>Que lo vean <Text style={{ color: theme.accent }}>primero</Text></Text>
          <View pointerEvents="none" style={{ marginBottom: -12 }}><CarCard vehicle={vehicle!} hideLike hideCompare horizontal compact /></View>
          <View style={{ ...cardElevation, backgroundColor: theme.card, borderRadius: 24, padding: 18, gap: 16 }}>
            <Text style={{ color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800", letterSpacing: -0.5 }}>Si lo destacás</Text>
            {BENEFITS.map((b) => (
              <View key={b.text} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <Ionicons name={b.icon} size={24} color={theme.accentBright} />
                <Text style={{ flex: 1, color: theme.text, fontSize: 16, lineHeight: 22, fontWeight: "600" }}>{b.text}</Text>
              </View>
            ))}
            {!!error && <Text accessibilityRole="alert" style={{ color: theme.error, fontSize: 15, lineHeight: 21, fontWeight: "600" }}>{error}</Text>}
            {!canFeature && <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>Por ahora los destacados vienen con los planes: 5 por mes con PRO y 15 con PRO Plus.</Text>}
            {canFeature
              ? button(paid ? "Terminar de destacar" : pkg ? `Destacar por ${pkg.product.priceString}` : "Destacar (admin)", feature)
              : button("Ver los planes", () => router.push("/(screens)/subscribe"))}
            {!!pkg && !paid && <Text style={{ color: theme.textMuted, fontSize: 14, textAlign: "center" }}>Es un solo pago, no una suscripción.</Text>}
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
