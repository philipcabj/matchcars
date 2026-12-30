import { DownloadAppBanner } from "@/components/DownloadAppBanner";
import { Header } from "@/components/Header";
import { HubTabs } from "@/components/HubTabs";
import { SkeletonList } from "@/components/SkeletonLoader";
import { EmptyState, LoginPrompt } from "@/components/ui/EmptyState";
import { Text } from "@/components/ui/Text";
import { WebContainer } from "@/components/WebContainer";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useNotifications } from "@/contexts/NotificationContext";
import { useTheme } from "@/contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { toPerson, type Person } from "@/lib/person";
import { toVehicle } from "@/lib/toVehicle";
import type { Vehicle } from "@/types/vehicle";
import { CARD_IMAGE, getOptimizedImageUrl } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useFocusEffect, useRouter } from "expo-router";
import { collection, doc, getDoc, onSnapshot, query, where } from "firebase/firestore";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

type Interested = { userId: string; cars: Vehicle[] };

const carName = (v: Vehicle) => `${v.brand ?? ""} ${v.model ?? ""}`.trim() || "Tu auto";

export default function InteresadosTab() {
  const { theme } = useTheme();
  const { user, blockedUserIds } = useAuth();
  const { markLikesAsSeen } = useNotifications();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const uid = Platform.OS === "web" ? undefined : user?.uid;
  const [cars, setCars] = useState<{ car: Vehicle; likedBy: string[] }[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [people, setPeople] = useState<Record<string, Person>>({});
  const [choosing, setChoosing] = useState<Interested | null>(null); // le gustaron varios: elegir de cuál hablar

  useFocusEffect(
    useCallback(() => {
      markLikesAsSeen();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
  );

  useEffect(() => {
    setCars(null);
    setFailed(false);
    if (!uid) return;
    return onSnapshot(
      query(collection(db, "vehicles"), where("userId", "==", uid)),
      (snap) => setCars(snap.docs
        .filter((d) => d.data().status !== "deleted")
        .map((d) => ({ car: toVehicle(d.id, d.data()), likedBy: Array.isArray(d.data().likedBy) ? d.data().likedBy : [] }))),
      () => setFailed(true),
    );
  }, [uid]);

  // Primero los que guardaron más de un auto tuyo.
  const interested = useMemo<Interested[]>(() => {
    const byUser = new Map<string, Vehicle[]>();
    (cars ?? []).forEach(({ car, likedBy }) => likedBy.forEach((other) => {
      if (other === uid || blockedUserIds.includes(other)) return;
      byUser.set(other, [...(byUser.get(other) ?? []), car]);
    }));
    return Array.from(byUser, ([userId, list]) => ({ userId, cars: list })).sort((a, b) => b.cars.length - a.cars.length);
  }, [cars, uid, blockedUserIds]);

  const peopleKey = interested.map((i) => i.userId).sort().join(",");
  useEffect(() => {
    if (!peopleKey) return;
    peopleKey.split(",").forEach((id) => {
      getDoc(doc(db, "users", id))
        .then((snap) => setPeople((prev) => ({ ...prev, [id]: toPerson(snap.data()) })))
        .catch(() => {});
    });
  }, [peopleKey]);

  const openChat = (userId: string, v: Vehicle) => {
    setChoosing(null);
    router.push({
      pathname: "/(screens)/chat/[uid]",
      params: {
        uid: userId,
        vehicleId: v.id,
        vehicleData: JSON.stringify({ id: v.id, brand: v.brand, model: v.model, year: v.year, price: v.price, currency: v.currency, cover: v.coverImage ?? "" }),
      },
    });
  };

  const renderItem = ({ item }: { item: Interested }) => {
    const person = people[item.userId] ?? toPerson(null);
    const first = item.cars[0];
    const detail = item.cars.length === 1
      ? `Guardó tu ${carName(first)}${first.status === "sold" ? " (vendido)" : ""}`
      : `Guardó ${item.cars.length} autos tuyos`;
    return (
      <View style={{ ...cardElevation, flexDirection: "row", alignItems: "center", gap: 4, padding: 10, marginBottom: 12, borderRadius: 20, backgroundColor: theme.card }}>
        <Pressable
          onPress={() => router.push(`/(screens)/user-profile/${item.userId}` as any)}
          accessibilityRole="button"
          accessibilityLabel={`Ver el perfil de ${person.name}. ${detail}`}
          style={({ pressed }) => ({ flex: 1, flexDirection: "row", alignItems: "center", gap: 12, opacity: pressed ? 0.7 : 1 })}
        >
          <View style={{ width: 52, height: 52, borderRadius: 26, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.accentSoft }}>
            {person.photoUrl
              ? <Image source={{ uri: person.photoUrl }} style={{ width: 52, height: 52 }} contentFit="cover" />
              : <Text style={{ color: theme.accentSoftText, fontSize: 18, fontWeight: "800" }}>{person.initials}</Text>}
          </View>
          <View style={{ flex: 1, gap: 1 }}>
            <Text numberOfLines={1} style={{ color: theme.title, fontSize: 16, fontWeight: "800", letterSpacing: -0.3 }}>{person.name}</Text>
            <Text numberOfLines={2} style={{ color: theme.textMuted, fontSize: 14, lineHeight: 19 }}>{detail}</Text>
            {item.cars.length > 1 && <Text style={{ color: theme.goodText, fontSize: 13, fontWeight: "700" }}>Muy interesado</Text>}
          </View>
        </Pressable>
        <Pressable
          onPress={() => (item.cars.length === 1 ? openChat(item.userId, first) : setChoosing(item))}
          accessibilityRole="button"
          accessibilityLabel={`Escribirle a ${person.name}`}
          style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: theme.buttonBackground, opacity: pressed ? 0.8 : 1 })}
        >
          <Ionicons name="chatbubble-ellipses" size={22} color={theme.buttonText} />
        </Pressable>
      </View>
    );
  };

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <WebContainer>
        <Header />
        <HubTabs hub="misautos" active="interesados" />
        {!user ? (
          <LoginPrompt icon="people-outline" title="Mirá quién quiere tu auto" text="Entrá a tu cuenta para ver quiénes lo guardaron y escribirles." />
        ) : Platform.OS === "web" ? (
          <EmptyState icon="people-outline" title="Tus interesados están en la app" text="Descargala para ver quiénes guardaron tus autos y escribirles.">
            <DownloadAppBanner message="Descargá la App para ver tus interesados" compact />
          </EmptyState>
        ) : failed && !cars ? (
          <EmptyState icon="cloud-offline-outline" title="No pudimos cargar tus interesados" text="Revisá tu conexión y volvé a entrar." />
        ) : !cars ? (
          <View style={{ padding: 16 }}><SkeletonList count={4} /></View>
        ) : (
          <FlatList
            data={interested}
            keyExtractor={(item) => item.userId}
            contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24 }}
            ListHeaderComponent={interested.length > 0 ? (
              <Text accessibilityRole="header" style={{ fontSize: 25, lineHeight: 30, fontWeight: "800", letterSpacing: -0.8, color: theme.title, marginBottom: 14 }}>
                {interested.length === 1 ? "1 persona guardó" : `${interested.length} personas guardaron`} <Text style={{ color: theme.accent, fontWeight: "800" }}>tus autos</Text>.
              </Text>
            ) : null}
            ListEmptyComponent={
              <EmptyState
                icon="people-outline"
                title="Todavía no hay interesados"
                text={cars.length === 0 ? "Cuando publiques un auto, acá vas a ver quiénes lo guardaron." : "Cuando alguien guarde uno de tus autos, aparece acá para que le escribas."}
                action={cars.length === 0 ? { label: "Publicar mi auto", onPress: () => router.push("/(screens)/add-car") } : undefined}
              />
            }
            renderItem={renderItem}
          />
        )}
      </WebContainer>

      <Modal visible={!!choosing} transparent animationType="slide" onRequestClose={() => setChoosing(null)}>
        <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
          <Pressable style={{ flex: 1 }} onPress={() => setChoosing(null)} accessibilityRole="button" accessibilityLabel="Cerrar" />
          <View style={{ maxHeight: "75%", backgroundColor: theme.card, borderTopLeftRadius: 26, borderTopRightRadius: 26 }}>
            <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 20, gap: 6 }}>
              <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 24, fontWeight: "800", letterSpacing: -0.7, marginBottom: 6 }}>¿Por qué auto le escribís?</Text>
              {choosing?.cars.map((v) => (
                <Pressable key={v.id} onPress={() => openChat(choosing.userId, v)} accessibilityRole="button" style={{ minHeight: 68, flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <View style={{ width: 76, height: 56, borderRadius: 12, overflow: "hidden", backgroundColor: theme.inputBackground }}>
                    {v.coverImage && <Image source={{ uri: getOptimizedImageUrl(v.coverImage, CARD_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" />}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ color: theme.title, fontSize: 16, fontWeight: "700" }}>{carName(v)}</Text>
                    <Text style={{ color: theme.textMuted, fontSize: 14 }}>{[v.year, v.status === "sold" ? "Vendido" : null].filter(Boolean).join(" · ")}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={20} color={theme.textMuted} />
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
