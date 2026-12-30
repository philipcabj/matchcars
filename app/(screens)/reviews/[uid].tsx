import { Header } from "@/components/Header";
import { ReviewCard, Stars, type Review } from "@/components/ReviewCard";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useTheme } from "@/contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { useLocalSearchParams } from "expo-router";
import { collection, getDocs, orderBy, query, where } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

export default function ReviewsScreen() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { uid } = useLocalSearchParams<{ uid: string }>();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!uid) return setLoading(false);
    getDocs(query(collection(db, "reviews"), where("sellerId", "==", uid), orderBy("createdAt", "desc")))
      .then((snap) => setReviews(snap.docs.map((d) => ({ ...(d.data() as any), id: d.id }))))
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, [uid]);

  const average = reviews.reduce((sum, r) => sum + (Number(r.rating) || 0), 0) / (reviews.length || 1);
  const card = { ...cardElevation, backgroundColor: theme.card, borderRadius: 24, padding: 18 };

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      {loading ? <ActivityIndicator color={theme.accent} style={{ flex: 1 }} /> : (
        <FlatList
          data={reviews}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <View style={card}><ReviewCard item={item} /></View>}
          ListHeaderComponent={
            <View style={{ gap: 14 }}>
              <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>Lo que dicen los <Text style={{ color: theme.accent }}>compradores</Text></Text>
              {reviews.length > 0 && (
                <View style={[card, { gap: 14 }]}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                    <Text style={{ color: theme.title, fontSize: 48, lineHeight: 54, fontWeight: "800", letterSpacing: -2 }}>{average.toFixed(1).replace(".", ",")}</Text>
                    <View style={{ gap: 4 }}>
                      <Stars rating={average} size={20} />
                      <Text style={{ color: theme.textMuted, fontSize: 15 }}>{reviews.length === 1 ? "1 opinión" : `${reviews.length} opiniones`}</Text>
                    </View>
                  </View>
                  <View style={{ gap: 8 }}>
                    {[5, 4, 3, 2, 1].map((stars) => {
                      const count = reviews.filter((r) => Math.round(r.rating) === stars).length;
                      return (
                        <View key={stars} accessible accessibilityLabel={`${stars} estrellas: ${count}`} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                          <Text style={{ width: 12, color: theme.text, fontSize: 14, fontWeight: "700" }}>{stars}</Text>
                          <View style={{ flex: 1, height: 8, borderRadius: 4, overflow: "hidden", backgroundColor: theme.badgeBorder }}>
                            <View style={{ width: `${(count / reviews.length) * 100}%`, height: 8, borderRadius: 4, backgroundColor: theme.accentBright }} />
                          </View>
                          <Text style={{ width: 24, color: theme.textMuted, fontSize: 14, textAlign: "right" }}>{count}</Text>
                        </View>
                      );
                    })}
                  </View>
                </View>
              )}
            </View>
          }
          ListEmptyComponent={failed
            ? <EmptyState icon="cloud-offline-outline" title="No pudimos cargar las opiniones" text="Revisá tu conexión y volvé a entrar." />
            : <EmptyState icon="star-outline" title="Todavía no hay opiniones" text="Aparecen acá cuando alguien le compra un auto y lo califica." />}
          contentContainerStyle={{ flexGrow: 1, width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) + 12, gap: 14 }}
        />
      )}
    </SafeAreaView>
  );
}
