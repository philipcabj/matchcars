import { CustomAlert } from "@/components/CustomAlert";
import { Header } from "@/components/Header";
import { SkeletonList } from "@/components/SkeletonLoader";
import { EmptyState, LoginPrompt } from "@/components/ui/EmptyState";
import { Text } from "@/components/ui/Text";
import { WebContainer } from "@/components/WebContainer";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useNotifications } from "@/contexts/NotificationContext";
import { useTheme } from "@/contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { money } from "@/lib/money";
import { toMs, whenLabel } from "@/lib/when";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { collection, doc, onSnapshot, updateDoc } from "firebase/firestore";
import React, { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

const SOURCES = ["offer_notifications", "price_alert_notifications", "rating_notifications", "system_notifications"] as const;
type Source = (typeof SOURCES)[number];
type Notice = { id: string; source: Source; data: any };
type Tone = "good" | "bad" | "accent";

const carOf = (x: any) => `${x?.brand ?? ""} ${x?.model ?? ""}`.trim() || "tu auto";

function describe({ source, data }: Notice): { icon: string; tone: Tone; title: string; text: string } {
  if (source === "price_alert_notifications") {
    const price = data.vehicleData?.price ? money(data.vehicleData.price, data.vehicleData.currency) : data.newPrice;
    return { icon: "arrow-down", tone: "good", title: `Bajó de precio: ${carOf(data)}`, text: `Ahora está a ${price}.` };
  }
  if (source === "rating_notifications") {
    return { icon: "star", tone: "accent", title: data.title || "Calificá tu experiencia", text: data.message || "Contá cómo te fue con el vendedor de tu última compra." };
  }
  if (source === "system_notifications") {
    if (data.type === "vehicle_deleted_by_admin") return { icon: "alert", tone: "bad", title: `Dimos de baja tu ${carOf(data)}`, text: data.rejectionReason || "Escribinos si tenés dudas." };
    return data.type === "vehicle_rejected"
      ? { icon: "alert", tone: "bad", title: `No pudimos publicar tu ${carOf(data)}`, text: data.rejectionReason || "Entrá a Mis autos para ver el motivo." }
      : { icon: "checkmark", tone: "good", title: `Tu ${carOf(data)} ya está publicado`, text: "Los compradores ya lo pueden ver." };
  }
  const car = carOf(data.vehicleSnapshot);
  const amount = data.amount ? money(data.amount, data.currency) : "";
  switch (data.type) {
    case "counter_received":
      return { icon: "swap-horizontal", tone: "accent", title: `Te contraofertaron ${amount}`, text: `Por el ${car}. Respondé desde el chat.` };
    case "offer_accepted":
      return { icon: "checkmark", tone: "good", title: "Aceptaron tu oferta", text: `${amount} por el ${car}.` };
    case "counter_accepted":
      return { icon: "checkmark", tone: "good", title: "Aceptaron tu contraoferta", text: `${amount} por tu ${car}.` };
    case "vehicle_sold":
      return { icon: "car-sport", tone: "good", title: `¿Recibiste el ${car}?`, text: "El vendedor lo marcó como entregado. Confirmalo desde el chat." };
    case "deal_canceled":
      return { icon: "close", tone: "bad", title: "Se canceló el acuerdo", text: `Era por el ${car}.` };
    default: {
      const buyer = [data.buyerSnapshot?.firstName, data.buyerSnapshot?.lastName].filter(Boolean).join(" ") || "Un interesado";
      return { icon: "pricetag", tone: "accent", title: `Te ofrecieron ${amount}`, text: `${buyer}, por tu ${car}.` };
    }
  }
}

export default function NotificationsScreen() {
  const { theme } = useTheme();
  const { user } = useAuth();
  const router = useRouter();
  const { markNotificationsAsRead, clearNotifications, clearedAt, unreadMessagesCount, unreadLikesCount, unreadMatchesCount } = useNotifications();
  const uid = user?.uid;
  const [bySource, setBySource] = useState<Partial<Record<Source, Notice[]>>>({});
  const [failed, setFailed] = useState(false);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    if (!uid) return;
    const stops = SOURCES.map((source) =>
      onSnapshot(
        collection(db, "users", uid, source),
        (snap) => setBySource((prev) => ({ ...prev, [source]: snap.docs.map((d) => ({ id: d.id, source, data: d.data() })) })),
        (e) => {
          console.error(`[${source}]`, e.code);
          setFailed(true);
          setBySource((prev) => ({ ...prev, [source]: prev[source] ?? [] }));
        },
      ),
    );
    return () => stops.forEach((stop) => stop());
  }, [uid]);

  const loading = SOURCES.some((s) => !bySource[s]);
  const notices = useMemo(() => {
    const cleared = toMs(clearedAt);
    return SOURCES.flatMap((s) => bySource[s] ?? [])
      .filter((n) => !n.data.createdAt || toMs(n.data.createdAt) > cleared)
      .sort((a, b) => toMs(b.data.createdAt) - toMs(a.data.createdAt));
  }, [bySource, clearedAt]);

  const open = ({ id, source, data }: Notice) => {
    if (!uid) return;
    if (!data.read) updateDoc(doc(db, "users", uid, source, id), { read: true }).catch((e) => console.error("Error marking as read", e));
    if (source === "price_alert_notifications") return router.push(`/car/${data.vehicleId}`);
    if (source === "rating_notifications") return router.push("/profile");
    if (source === "system_notifications") return data.type !== "vehicle_approved" || !data.vehicleId ? router.navigate("/(tabs)/mycars") : router.push(`/car/${data.vehicleId}`);
    const peer = data.buyerId === uid ? data.sellerId : data.buyerId;
    if (!peer) return;
    router.push({
      pathname: "/(screens)/chat/[uid]",
      params: { uid: peer, conversationId: data.conversationId, vehicleId: data.vehicleId, vehicleData: data.vehicleSnapshot ? JSON.stringify({ ...data.vehicleSnapshot, cover: data.vehicleSnapshot.coverUrl }) : undefined },
    });
  };

  // Mensajes, guardados y matches tienen su propia pantalla: acá va solo el aviso.
  const shortcuts = [
    { n: unreadMessagesCount, icon: "chatbubble-ellipses", one: "1 mensaje sin leer", many: "mensajes sin leer", href: "/(tabs)/messages" },
    { n: unreadLikesCount, icon: "heart", one: "Guardaron uno de tus autos", many: "guardados nuevos en tus autos", href: "/(tabs)/interesados" },
    { n: unreadMatchesCount, icon: "swap-horizontal", one: "1 match nuevo", many: "matches nuevos", href: "/(tabs)/matches" },
  ].filter((s) => s.n > 0);

  const hasUnread = notices.some((n) => !n.data.read);
  const tones = {
    good: { bg: theme.goodBackground, fg: theme.goodText },
    bad: { bg: theme.background, fg: theme.error },
    accent: { bg: theme.accentSoft, fg: theme.accentSoftText },
  };
  const rowStyle = { ...cardElevation, minHeight: 68, flexDirection: "row", alignItems: "center", gap: 12, padding: 12, marginBottom: 10, borderRadius: 20, backgroundColor: theme.card } as const;
  const badge = (icon: string, tone: Tone) => (
    <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: tones[tone].bg }}>
      <Ionicons name={icon as any} size={22} color={tones[tone].fg} />
    </View>
  );

  const renderItem = ({ item }: { item: Notice }) => {
    const { icon, tone, title, text } = describe(item);
    const news = !item.data.read;
    return (
      <Pressable
        onPress={() => open(item)}
        accessibilityRole="button"
        accessibilityLabel={`${news ? "Nuevo. " : ""}${title}. ${text} ${whenLabel(item.data.createdAt)}`}
        style={({ pressed }) => ({ ...rowStyle, alignItems: "flex-start", opacity: pressed ? 0.7 : 1 })}
      >
        {badge(icon, tone)}
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: theme.title, fontSize: 16, lineHeight: 21, fontWeight: news ? "800" : "600", letterSpacing: -0.3 }}>{title}</Text>
          <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 19 }}>{text}</Text>
          <Text style={{ color: theme.textMuted, fontSize: 13 }}>{whenLabel(item.data.createdAt)}</Text>
        </View>
        {news && <View style={{ width: 10, height: 10, marginTop: 6, borderRadius: 5, backgroundColor: theme.accentBright }} />}
      </Pressable>
    );
  };

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <WebContainer>
        <Header showBack title="Novedades" hideRightOptions />
        {!user ? (
          <LoginPrompt icon="notifications-outline" title="Enterate de todo" text="Entrá a tu cuenta para ver ofertas, bajas de precio y mensajes." />
        ) : loading ? (
          <View style={{ padding: 16 }}><SkeletonList count={4} /></View>
        ) : (
          <FlatList
            data={notices}
            keyExtractor={(n) => `${n.source}/${n.id}`}
            renderItem={renderItem}
            contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 28 }}
            ListHeaderComponent={
              <>
                {shortcuts.map((s) => (
                  <Pressable key={s.href} onPress={() => router.navigate(s.href as any)} accessibilityRole="link" style={({ pressed }) => ({ ...rowStyle, opacity: pressed ? 0.7 : 1 })}>
                    {badge(s.icon, "accent")}
                    <Text style={{ flex: 1, color: theme.title, fontSize: 16, fontWeight: "800", letterSpacing: -0.3 }}>{s.n === 1 ? s.one : `${s.n} ${s.many}`}</Text>
                    <Ionicons name="chevron-forward" size={20} color={theme.textMuted} />
                  </Pressable>
                ))}
                {notices.length > 0 && (
                  <View style={{ flexDirection: "row", gap: 22 }}>
                    {hasUnread && (
                      <Pressable onPress={markNotificationsAsRead} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
                        <Text style={{ color: theme.accent, fontSize: 15, fontWeight: "700" }}>Marcar como leídas</Text>
                      </Pressable>
                    )}
                    <Pressable onPress={() => setClearing(true)} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
                      <Text style={{ color: theme.textMuted, fontSize: 15, fontWeight: "700" }}>Limpiar</Text>
                    </Pressable>
                  </View>
                )}
              </>
            }
            ListEmptyComponent={failed ? (
              <EmptyState icon="cloud-offline-outline" title="No pudimos cargar todo" text="Revisá tu conexión y volvé a entrar." />
            ) : shortcuts.length > 0 ? null : (
              <EmptyState
                icon="notifications-outline"
                title="Estás al día"
                text="Acá te avisamos de ofertas, bajas de precio y cambios en tus publicaciones."
                action={{ label: "Crear una alerta", onPress: () => router.push("/(screens)/alerts") }}
              />
            )}
          />
        )}
      </WebContainer>
      <CustomAlert
        visible={clearing}
        title="¿Limpiar las novedades?"
        message="Se van a borrar de esta lista. Tus mensajes y ofertas no cambian."
        type="info"
        showCancel
        confirmText="Limpiar"
        onClose={() => { setClearing(false); clearNotifications(); }}
        onCancel={() => setClearing(false)}
      />
    </SafeAreaView>
  );
}
