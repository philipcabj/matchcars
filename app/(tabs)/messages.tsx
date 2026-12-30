import { CustomAlert } from "@/components/CustomAlert";
import { DownloadAppBanner } from "@/components/DownloadAppBanner";
import { Header } from "@/components/Header";
import { SkeletonList } from "@/components/SkeletonLoader";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyState, LoginPrompt } from "@/components/ui/EmptyState";
import { Text } from "@/components/ui/Text";
import { WebContainer } from "@/components/WebContainer";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { cdnImage } from "@/lib/cloudinary";
import { db } from "@/lib/firebase";
import { logger } from "@/lib/logger";
import { money } from "@/lib/money";
import { type Person, toPerson } from "@/lib/person";
import { toMs, whenLabel } from "@/lib/when";
import { THUMB_IMAGE } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { arrayUnion, collection, doc, getDoc, onSnapshot, query, updateDoc, where, writeBatch } from "firebase/firestore";
import React, { useEffect, useRef, useState } from "react";
import { FlatList, Platform, Pressable, View } from "react-native";
import { Swipeable } from "react-native-gesture-handler";
import { SafeAreaView } from "react-native-safe-area-context";

type Chat = {
  id: string;
  otherUid?: string;
  lastMessage?: string;
  lastSenderId?: string;
  readBy?: string[];
  updatedAt?: any;
  vehicleId?: string;
  vehicleData?: any;
};

export default function MessagesTab() {
  const { theme } = useTheme();
  const { user, blockedUserIds } = useAuth();
  const router = useRouter();
  const uid = user?.uid;
  const [chats, setChats] = useState<Chat[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [people, setPeople] = useState<Record<string, Person>>({});
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [toDelete, setToDelete] = useState<string[]>([]);
  const [error, setError] = useState("");
  const checkedCars = useRef(new Set<string>());

  useEffect(() => {
    setChats(null);
    setFailed(false);
    if (!uid) return;
    // Sin orderBy para no depender de un índice: se ordena acá.
    return onSnapshot(
      query(collection(db, "conversations"), where("members", "array-contains", uid)),
      (snap) => {
        const list: Chat[] = [];
        snap.forEach((d) => {
          const data = d.data();
          if (Array.isArray(data.deletedBy) && data.deletedBy.includes(uid)) return;
          const otherUid = (data.members || []).find((m: string) => m !== uid);
          if (otherUid && blockedUserIds.includes(otherUid)) return;
          list.push({ ...data, id: d.id, otherUid });
        });
        list.sort((a, b) => toMs(b.updatedAt) - toMs(a.updatedAt));
        setFailed(false);
        setChats(list);
      },
      (e) => {
        console.error("Error fetching conversations:", e);
        setFailed(true);
      },
    );
  }, [uid, blockedUserIds]);

  const peopleKey = [...new Set((chats ?? []).map((c) => c.otherUid).filter(Boolean))].sort().join(",");
  useEffect(() => {
    if (!peopleKey) return;
    peopleKey.split(",").forEach((id) => {
      getDoc(doc(db, "users", id))
        .then((snap) => setPeople((prev) => ({ ...prev, [id]: toPerson(snap.data()) })))
        .catch((e) => logger.log("Error fetching user profile", id, e));
    });
  }, [peopleKey]);

  // La conversación guarda una copia de los datos del auto. Se completa si falta
  // y se actualizan precio y estado (vendido, eliminado) una sola vez por visita.
  useEffect(() => {
    (chats ?? []).forEach(async (chat) => {
      if (!chat.vehicleId || chat.vehicleData?.status === "deleted" || checkedCars.current.has(chat.id)) return;
      checkedCars.current.add(chat.id);
      try {
        const snap = await getDoc(doc(db, "vehicles", chat.vehicleId));
        const v = snap.data() as any;
        const ref = doc(db, "conversations", chat.id);
        if (!chat.vehicleData) {
          if (!v) return;
          await updateDoc(ref, {
            vehicleData: {
              id: snap.id,
              brand: v.brand ?? "",
              model: v.model ?? "",
              year: v.year ?? null,
              price: v.price ?? null,
              currency: v.currency ?? "ARS",
              cover: v.coverImage ?? v.images?.cover ?? v.images?.gallery?.[0] ?? v.cover ?? "",
              status: v.status || "available",
            },
          });
          return;
        }
        const status = v ? v.status || "available" : "deleted";
        const changes: Record<string, any> = {};
        if (status !== chat.vehicleData.status) changes["vehicleData.status"] = status;
        if (v?.price && (v.price !== chat.vehicleData.price || v.currency !== chat.vehicleData.currency)) {
          changes["vehicleData.price"] = v.price;
          changes["vehicleData.currency"] = v.currency ?? "ARS";
        }
        if (Object.keys(changes).length > 0) await updateDoc(ref, changes);
      } catch (e) {
        logger.log("Error refreshing vehicle for chat", chat.id, e);
      }
    });
  }, [chats]);

  const isUnread = (c: Chat) => !!uid && !!c.lastSenderId && c.lastSenderId !== uid && !c.readBy?.includes(uid);
  const unread = (chats ?? []).filter(isUnread);

  const markAllAsRead = async () => {
    try {
      const batch = writeBatch(db);
      unread.forEach((c) => batch.update(doc(db, "conversations", c.id), { readBy: arrayUnion(uid) }));
      await batch.commit();
    } catch (e) {
      console.error(e);
      setError("No se pudieron marcar los mensajes como leídos.");
    }
  };

  const stopSelecting = () => {
    setSelecting(false);
    setSelected([]);
  };

  const confirmDelete = async () => {
    const ids = toDelete;
    setToDelete([]);
    try {
      const batch = writeBatch(db);
      ids.forEach((id) => batch.update(doc(db, "conversations", id), { deletedBy: arrayUnion(uid) }));
      await batch.commit();
      stopSelecting();
    } catch (e) {
      console.error(e);
      setError("No se pudo eliminar. Revisá tu conexión y probá de nuevo.");
    }
  };

  const openChat = (c: Chat, name: string) =>
    router.push({
      pathname: "/(screens)/chat/[uid]",
      params: { uid: c.otherUid ?? "", name, conversationId: c.id, vehicleId: c.vehicleId, vehicleData: c.vehicleData ? JSON.stringify(c.vehicleData) : undefined },
    });

  const renderItem = ({ item }: { item: Chat }) => {
    const person = people[item.otherUid ?? ""] ?? toPerson(null);
    const car = item.vehicleData;
    const carName = car ? `${car.brand ?? ""} ${car.model ?? ""}`.trim() : "";
    const gone = car?.status === "deleted" ? "Eliminado" : car?.status === "sold" ? "Vendido" : car?.status === "reserved" ? "Reservado" : null;
    const news = isUnread(item);
    const checked = selected.includes(item.id);
    const mine = !!uid && item.lastSenderId === uid;
    const seen = mine && !!item.otherUid && !!item.readBy?.includes(item.otherUid);
    const last = item.lastMessage || "Todavía no se escribieron";

    const row = (
      <Pressable
        onPress={() => (selecting ? setSelected((prev) => (checked ? prev.filter((id) => id !== item.id) : [...prev, item.id])) : openChat(item, person.name))}
        onLongPress={selecting ? undefined : () => setToDelete([item.id])}
        accessibilityRole={selecting ? "checkbox" : "button"}
        accessibilityState={selecting ? { checked } : undefined}
        accessibilityLabel={`${news ? "Mensaje nuevo de " : ""}${person.name}${carName ? `, por ${carName}${gone ? `, ${gone}` : ""}` : ""}. ${mine ? "Vos: " : ""}${last}`}
        accessibilityActions={selecting ? undefined : [{ name: "delete", label: "Eliminar conversación" }]}
        onAccessibilityAction={() => setToDelete([item.id])}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, padding: 10, borderRadius: 20, backgroundColor: pressed ? theme.background : theme.card })}
      >
        {selecting && <Ionicons name={checked ? "checkmark-circle" : "ellipse-outline"} size={26} color={checked ? theme.accent : theme.textMuted} />}
        {car ? (
          <View style={{ width: 80, height: 70 }}>
            <View style={{ width: 74, height: 64, borderRadius: 14, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.inputBackground, opacity: gone ? 0.55 : 1 }}>
              {car.cover
                ? <Image source={{ uri: cdnImage(car.cover, THUMB_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" cachePolicy="memory-disk" />
                : <Ionicons name="car-sport-outline" size={26} color={theme.textMuted} />}
            </View>
            <View style={{ position: "absolute", right: 0, bottom: 0, borderRadius: 18, borderWidth: 2, borderColor: theme.card }}>
              <Avatar person={person} size={30} />
            </View>
          </View>
        ) : (
          <View style={{ width: 80, alignItems: "center" }}><Avatar person={person} size={58} /></View>
        )}
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text numberOfLines={1} style={{ flex: 1, color: theme.title, fontSize: 16, fontWeight: "800", letterSpacing: -0.3 }}>{person.name}</Text>
            <Text style={{ color: news ? theme.accent : theme.textMuted, fontSize: 13, fontWeight: news ? "700" : "500" }}>{whenLabel(item.updatedAt)}</Text>
          </View>
          {!!carName && (
            <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 14, fontWeight: "500" }}>
              {carName} · {gone ?? money(car.price, car.currency)}
            </Text>
          )}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            {mine && <Ionicons name={seen ? "checkmark-done" : "checkmark"} size={16} color={seen ? theme.accent : theme.textMuted} />}
            <Text numberOfLines={1} style={{ flex: 1, color: news ? theme.text : theme.textMuted, fontSize: 15, fontWeight: news ? "700" : "400" }}>{last}</Text>
            {news && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: theme.accentBright }} />}
          </View>
        </View>
      </Pressable>
    );

    return (
      <View style={{ ...cardElevation, marginBottom: 10, borderRadius: 20, backgroundColor: theme.card }}>
        {selecting ? row : (
          <Swipeable
            overshootRight={false}
            containerStyle={{ borderRadius: 20 }}
            renderRightActions={() => (
              <Pressable onPress={() => setToDelete([item.id])} accessibilityRole="button" accessibilityLabel="Eliminar conversación" style={{ width: 88, alignItems: "center", justifyContent: "center", gap: 2, backgroundColor: "#DC2626" }}>
                <Ionicons name="trash-outline" size={22} color="#FFFFFF" />
                <Text style={{ color: "#FFFFFF", fontSize: 13, fontWeight: "700" }}>Eliminar</Text>
              </Pressable>
            )}
          >
            {row}
          </Swipeable>
        )}
      </View>
    );
  };

  const textButton = (label: string, onPress: () => void, color = theme.accent, disabled = false) => (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled }} style={{ minHeight: 44, justifyContent: "center", opacity: disabled ? 0.45 : 1 }}>
      <Text style={{ color, fontSize: 15, fontWeight: "700" }}>{label}</Text>
    </Pressable>
  );

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <WebContainer>
        <Header />
        {!user ? (
          <LoginPrompt icon="chatbubbles-outline" title="Hablá directo con el vendedor" text="Entrá a tu cuenta para escribir, hacer ofertas y seguir tus conversaciones." />
        ) : Platform.OS === "web" ? (
          <EmptyState icon="chatbubbles-outline" title="Tus mensajes están en la app" text="Descargala para hablar con vendedores y compradores.">
            <DownloadAppBanner message="Descargá la App para ver tus mensajes" compact />
          </EmptyState>
        ) : failed && !chats ? (
          <EmptyState icon="cloud-offline-outline" title="No pudimos cargar tus mensajes" text="Revisá tu conexión y volvé a entrar." />
        ) : !chats ? (
          <View style={{ padding: 16 }}><SkeletonList count={4} /></View>
        ) : (
          <FlatList
            data={chats}
            keyExtractor={(item) => item.id}
            renderItem={renderItem}
            initialNumToRender={10}
            contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingBottom: 24 }}
            ListHeaderComponent={chats.length > 0 ? (
              <View style={{ marginBottom: 6 }}>
                <Text accessibilityRole="header" style={{ fontSize: 25, lineHeight: 30, fontWeight: "800", letterSpacing: -0.8, color: theme.title }}>
                  {unread.length === 0 ? <>Tus <Text style={{ color: theme.accent, fontWeight: "800" }}>mensajes</Text>.</> : <>{unread.length === 1 ? "1 mensaje" : `${unread.length} mensajes`} <Text style={{ color: theme.accent, fontWeight: "800" }}>sin leer</Text>.</>}
                </Text>
                <View style={{ flexDirection: "row", gap: 22 }}>
                  {selecting ? (
                    <>
                      {textButton("Cancelar", stopSelecting, theme.text)}
                      {textButton("Elegir todos", () => setSelected(chats.map((c) => c.id)))}
                      {textButton(`Eliminar${selected.length ? ` (${selected.length})` : ""}`, () => setToDelete(selected), theme.error, selected.length === 0)}
                    </>
                  ) : (
                    <>
                      {unread.length > 0 && textButton("Marcar como leídos", markAllAsRead)}
                      {textButton("Seleccionar", () => setSelecting(true), theme.textMuted)}
                    </>
                  )}
                </View>
              </View>
            ) : null}
            ListEmptyComponent={
              <EmptyState
                icon="chatbubbles-outline"
                title="Todavía no hablaste con nadie"
                text="Cuando le escribas a un vendedor o alguien pregunte por tu auto, la charla aparece acá."
                action={{ label: "Ver autos", onPress: () => router.navigate("/(tabs)") }}
              />
            }
          />
        )}
      </WebContainer>
      <CustomAlert
        visible={toDelete.length > 0}
        title={toDelete.length === 1 ? "¿Eliminar esta conversación?" : `¿Eliminar ${toDelete.length} conversaciones?`}
        message="Se saca de tu lista. Si te vuelven a escribir, aparece de nuevo."
        type="error"
        showCancel
        confirmText="Eliminar"
        onClose={confirmDelete}
        onCancel={() => setToDelete([])}
      />
      <CustomAlert visible={!!error} title="Algo falló" message={error} onClose={() => setError("")} />
    </SafeAreaView>
  );
}
