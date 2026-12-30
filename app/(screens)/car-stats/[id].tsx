import { CarCard } from "@/components/cards/carcard";
import { PriceMeter } from "@/components/car/PriceMeter";
import { Header } from "@/components/Header";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { usePriceSuggestion } from "@/hooks/usePriceSuggestion";
import { db } from "@/lib/firebase";
import { money } from "@/lib/money";
import { getPriceTag } from "@/lib/priceTag";
import { shareVehicle } from "@/lib/share";
import { toVehicle } from "@/lib/toVehicle";
import { toMs } from "@/lib/when";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { collection, doc, getDocs, onSnapshot, query, where } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default function CarStatsScreen() {
  const { theme } = useTheme();
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [leads, setLeads] = useState<{ total: number; unanswered: number } | null>(null);

  useEffect(() => onSnapshot(doc(db, "vehicles", id), (snap) => {
    setData(snap.exists() ? snap.data() : null);
    setLoading(false);
  }, () => setLoading(false)), [id]);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    getDocs(query(collection(db, "leads"), where("sellerId", "==", uid)))
      .then((snap) => {
        const mine = snap.docs.map((d) => d.data()).filter((l) => l.vehicleId === id && !l.deletedAt);
        setLeads({ total: mine.length, unanswered: mine.filter((l) => l.status === "new").length });
      })
      .catch(() => {});
  }, [id, uid]);

  const market = usePriceSuggestion(data?.brand || "", data?.model || "", data?.year ? String(data.year) : "", data?.currency === "USD" ? "USD" : "ARS", id);

  const frame = (children: React.ReactNode) => (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      {children}
    </SafeAreaView>
  );

  if (loading) return frame(<ActivityIndicator color={theme.accent} style={{ flex: 1 }} />);
  if (!data || data.userId !== uid) return frame(<EmptyState icon="stats-chart-outline" title="No encontramos este auto" text="Puede que ya no exista o que estés sin conexión." action={{ label: "Ir a mis autos", onPress: () => router.dismissTo("/(tabs)/mycars") }} />);

  const vehicle = toVehicle(id, data);
  const created = toMs(data.createdAt);
  const days = created ? Math.floor((Date.now() - created) / 86400000) : 0;
  const photos = (vehicle.coverImage ? 1 : 0) + (vehicle.additionalImages?.length ?? 0);
  const tag = getPriceTag(Number(data.price), market, true);
  const live = data.published && (!data.status || data.status === "available");
  const edit = (tab: string) => router.push({ pathname: "/car/[id]", params: { id, edit: "true", tab } });

  const stats = [
    { value: data.views ?? 0, one: "vista", many: "vistas" },
    { value: data.likedBy?.length ?? 0, one: "guardado", many: "guardados" },
    { value: leads?.total ?? "–", one: "consulta", many: "consultas" },
    { value: days, one: "día publicado", many: "días publicado" },
  ];

  const tips: { icon: keyof typeof Ionicons.glyphMap; title: string; text: string; onPress: () => void }[] = [
    ...(leads?.unanswered ? [{ icon: "chatbubble-ellipses-outline" as const, title: `Tenés ${plural(leads.unanswered, "consulta nueva", "consultas nuevas")}`, text: "Contestá rápido: el que pregunta suele estar mirando varios.", onPress: () => router.push("/(tabs)/messages") }] : []),
    ...(live && tag?.icon === "arrow-up" ? [{ icon: "pricetag-outline" as const, title: "Revisá el precio", text: `Los parecidos andan cerca de ${money(Math.round(market.avg), data.currency).replace(/ /g, "\u00A0")}.`, onPress: () => edit("precio") }] : []),
    ...(live && photos < 6 ? [{ icon: "images-outline" as const, title: "Sumá fotos", text: photos ? `Tenés ${photos}. Mostrá frente, atrás, interior, tablero y baúl.` : "Todavía no tiene ninguna.", onPress: () => edit("fotos") }] : []),
    ...(live && days >= 21 && leads?.total === 0 && tag?.icon !== "arrow-up" ? [{ icon: "refresh-outline" as const, title: `Lleva ${days} días sin consultas`, text: "Probá cambiar la foto de portada o ajustar el precio.", onPress: () => edit("fotos") }] : []),
  ];

  const card = { ...cardElevation, backgroundColor: theme.card, borderRadius: 24, padding: 18 };
  const title = { color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800" as const, letterSpacing: -0.5 };
  const button = (label: string, icon: keyof typeof Ionicons.glyphMap, onPress: () => void, secondary?: boolean) => (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ flex: 1, minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 16, backgroundColor: secondary ? theme.card : theme.buttonBackground, borderWidth: secondary ? 2 : 0, borderColor: theme.text, opacity: pressed ? 0.8 : 1 })}>
      <Ionicons name={icon} size={20} color={secondary ? theme.text : theme.buttonText} />
      <Text style={{ color: secondary ? theme.text : theme.buttonText, fontSize: 16, fontWeight: "800" }}>{label}</Text>
    </Pressable>
  );

  return frame(
    <ScrollView contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) + 12, gap: 14 }}>
      <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>Cómo le <Text style={{ color: theme.accent }}>va</Text></Text>
      <View style={{ marginBottom: -12 }}><CarCard vehicle={vehicle} hideLike hideCompare horizontal compact /></View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {stats.map((s) => (
          <View key={s.many} accessible style={[card, { flexGrow: 1, flexBasis: "45%", padding: 16 }]}>
            <Text style={{ color: theme.title, fontSize: 32, lineHeight: 38, fontWeight: "800", letterSpacing: -1.1 }}>{s.value.toLocaleString("es-AR")}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 15 }}>{s.value === 1 ? s.one : s.many}</Text>
          </View>
        ))}
      </View>

      {tag && (
        <View style={[card, { gap: 12 }]}>
          <Text style={title}>Tu precio</Text>
          <PriceMeter tag={tag} market={market} />
        </View>
      )}

      {tips.length > 0 && (
        <View style={[card, { paddingBottom: 6 }]}>
          <Text style={title}>Para venderlo antes</Text>
          {tips.map((t, i) => (
            <Pressable key={t.title} onPress={t.onPress} accessibilityRole="button" accessibilityLabel={`${t.title}. ${t.text}`} style={({ pressed }) => ({ minHeight: 64, paddingVertical: 12, flexDirection: "row", alignItems: "center", gap: 14, borderBottomWidth: i === tips.length - 1 ? 0 : 1, borderBottomColor: theme.border, opacity: pressed ? 0.6 : 1 })}>
              <Ionicons name={t.icon} size={24} color={theme.accent} />
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={{ color: theme.text, fontSize: 16, lineHeight: 21, fontWeight: "700" }}>{t.title}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>{t.text}</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
            </Pressable>
          ))}
        </View>
      )}

      <View style={{ flexDirection: "row", gap: 10 }}>
        {button("Editar", "create-outline", () => edit("precio"), true)}
        {live && button("Compartir", "share-outline", () => shareVehicle(vehicle).catch(() => {}))}
      </View>
    </ScrollView>
  );
}
