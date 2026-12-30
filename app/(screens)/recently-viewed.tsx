import { CarCard } from "@/components/cards/carcard";
import { CustomAlert } from "@/components/CustomAlert";
import { Header } from "@/components/Header";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { useHistory } from "@/contexts/HistoryContext";
import { useTheme } from "@/contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { toVehicle } from "@/lib/toVehicle";
import type { Vehicle } from "@/types/vehicle";
import { useRouter } from "expo-router";
import { collection, documentId, getDocs, query, where } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

const HIDDEN = ["sold", "pending", "pending_review", "rejected", "blocked", "deleted"];

export default function RecentlyViewedScreen() {
  const { viewedIds, clearHistory } = useHistory();
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const chunks: string[][] = [];
        for (let i = 0; i < viewedIds.length; i += 10) chunks.push(viewedIds.slice(i, i + 10));
        const snaps = await Promise.all(chunks.map((ids) => getDocs(query(collection(db, "vehicles"), where(documentId(), "in", ids)))));
        if (cancelled) return;
        const docs = snaps.flatMap((s) => s.docs).filter((d) => !HIDDEN.includes(d.data().status) && d.data().published !== false);
        // Lo último que viste va primero.
        docs.sort((a, b) => viewedIds.indexOf(a.id) - viewedIds.indexOf(b.id));
        setVehicles(docs.map((d) => toVehicle(d.id, d.data())));
        setFailed(false);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [viewedIds]);

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      {loading ? <ActivityIndicator color={theme.accent} style={{ flex: 1 }} /> : (
        <FlatList
          data={vehicles}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <CarCard vehicle={item} horizontal compact hideLike />}
          ListHeaderComponent={
            <View style={{ gap: 4, marginBottom: 14 }}>
              <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>Autos que <Text style={{ color: theme.accent }}>viste</Text></Text>
              {vehicles.length > 0 && (
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <Text style={{ flex: 1, color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>Los que siguen en venta.</Text>
                  <Pressable onPress={() => setConfirming(true)} accessibilityRole="button" accessibilityLabel="Borrar la lista de autos que viste" style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", paddingLeft: 14, opacity: pressed ? 0.6 : 1 })}>
                    <Text style={{ color: theme.accent, fontSize: 15, fontWeight: "700" }}>Borrar</Text>
                  </Pressable>
                </View>
              )}
            </View>
          }
          ListEmptyComponent={failed
            ? <EmptyState icon="cloud-offline-outline" title="No pudimos cargar los autos" text="Revisá tu conexión y volvé a entrar." />
            : <EmptyState icon="time-outline" title={viewedIds.length ? "Los que viste ya no están en venta" : "Todavía no viste ningún auto"} text="Cada auto que abras queda acá, por si querés volver a verlo." action={{ label: "Ver autos", onPress: () => router.push("/(tabs)") }} />}
          contentContainerStyle={{ flexGrow: 1, width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) + 12 }}
        />
      )}
      <CustomAlert
        visible={confirming}
        title="¿Borramos la lista?"
        message="Se borra de este teléfono. Tus autos guardados no se tocan."
        type="warning"
        options={[
          { text: "Borrar", onPress: () => { setConfirming(false); clearHistory(); } },
          { text: "Cancelar", style: "cancel", onPress: () => setConfirming(false) },
        ]}
        onClose={() => setConfirming(false)}
      />
    </SafeAreaView>
  );
}
