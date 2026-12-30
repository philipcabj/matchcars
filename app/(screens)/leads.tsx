import { Header } from "@/components/Header";
import { OfferCard } from "@/components/OfferCard";
import { EmptyState, LoginPrompt } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { cdnImage } from "@/lib/cloudinary";
import { db } from "@/lib/firebase";
import { money } from "@/lib/money";
import { toPerson } from "@/lib/person";
import { waNumber } from "@/lib/phone";
import { canAccessCRM } from "@/lib/planChecks";
import { shareProfile } from "@/lib/share";
import { toMs, whenLabel } from "@/lib/when";
import { Lead, LeadStatus, Offer } from "@/types/commerce";
import { THUMB_IMAGE } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { addDoc, collection, doc, onSnapshot, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Linking, Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

type LeadDoc = Lead & { id: string };

const STATUS_ORDER: LeadStatus[] = ["new", "contacted", "negotiation", "won", "lost"];
const STATUS: Record<LeadStatus, { one: string; many: string; hint: string; icon: keyof typeof Ionicons.glyphMap }> = {
  new: { one: "Nueva", many: "Nuevas", hint: "", icon: "sparkles-outline" },
  contacted: { one: "Contactada", many: "Contactadas", hint: "Ya le respondiste.", icon: "chatbubble-outline" },
  negotiation: { one: "En negociación", many: "En negociación", hint: "Están hablando del precio o de la entrega.", icon: "swap-horizontal-outline" },
  won: { one: "Vendida", many: "Vendidas", hint: "Cerraron la venta.", icon: "checkmark-circle-outline" },
  lost: { one: "Perdida", many: "Perdidas", hint: "No siguió adelante. No se puede volver a abrir.", icon: "close-circle-outline" },
};
const NEXT: Record<LeadStatus, LeadStatus[]> = {
  new: ["contacted", "negotiation", "won", "lost"],
  contacted: ["negotiation", "won", "lost"],
  negotiation: ["won", "lost"],
  won: [],
  lost: [],
};

const statusOf = (lead: Lead): LeadStatus => lead.status || "new";
const leadName = (lead: Lead) => lead.manualContact?.name || `${lead.buyerSnapshot?.firstName ?? ""} ${lead.buyerSnapshot?.lastName ?? ""}`.trim() || "Comprador";
const leadCar = (lead: Lead) => {
  const v = lead.vehicleSnapshot;
  return [v?.brand, v?.model, v?.year].filter(Boolean).join(" ") || "Consulta general";
};
const daysBetween = (from: any, to: any) => (toMs(from) && toMs(to) ? Math.max(0, Math.round((toMs(to) - toMs(from)) / 86400000)) : 0);

export default function LeadsScreen() {
  const { theme } = useTheme();
  const { user, profile } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [leads, setLeads] = useState<LeadDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [statusFilter, setStatusFilter] = useState<LeadStatus | "all">("all");
  const [sheet, setSheet] = useState<{ lead: LeadDoc; mode: "status" | "contact" } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!user?.uid) {
      setLoading(false);
      return;
    }
    const col = collection(db, "leads");
    const q = query(col, where("sellerId", "==", user.uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (!snap) {
          setLeads([]);
          setLoading(false);
          return;
        }
        const arr: (Lead & { id: string })[] = [];
        snap.forEach((d) => {
          const data = d.data() as Lead;
          arr.push({ ...data, id: d.id });
        });
        arr.sort((a, b) => {
          const ta = (a.lastMessageAt as any)?.seconds ?? 0;
          const tb = (b.lastMessageAt as any)?.seconds ?? 0;
          return tb - ta;
        });
        setLeads(arr);
        setLoading(false);
      },
      () => { setFailed(true); setLoading(false); }
    );
    return () => unsub();
  }, [user?.uid]);

  const title = (
    <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>
      Tus <Text style={{ color: theme.accent, fontWeight: "800" }}>consultas</Text>.
    </Text>
  );
  const screen = (content: React.ReactNode) => (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      {content}
    </SafeAreaView>
  );

  if (!user) return screen(<LoginPrompt icon="chatbubbles-outline" title="Tus consultas" text="Iniciá sesión para ver quién te escribió por tus autos." />);
  if (!profile) return screen(<ActivityIndicator color={theme.accent} style={{ flex: 1 }} />);
  // Ver y gestionar las consultas es del plan Pro Plus en adelante: se corta la
  // pantalla entera, porque también se llega por link directo.
  if (!canAccessCRM(profile.plan)) return screen(
    <EmptyState icon="lock-closed-outline" title="Seguí cada consulta" text="Ver tus consultas ordenadas por estado está incluido desde el plan Pro Plus. Los mensajes los seguís respondiendo gratis desde Mensajes." action={{ label: "Ver planes", onPress: () => router.push("/(screens)/subscribe" as any) }} secondary={{ label: "Ir a Mensajes", onPress: () => router.push("/(tabs)/messages") }} />
  );

  const open = (url: string) => Linking.openURL(url).catch(() => setError("No se pudo abrir desde este teléfono."));

  // Las que llegan por la web o se cargan en el portal no tienen cuenta ni chat: se muestra el contacto.
  const openLead = (lead: LeadDoc) => {
    if (lead.buyerId) {
      return router.push({ pathname: "/(screens)/chat/[uid]", params: { uid: lead.buyerId, conversationId: lead.conversationId, vehicleId: lead.vehicleId } });
    }
    setError("");
    setSheet({ lead, mode: "contact" });
  };

  const changeStatus = async (lead: LeadDoc, next: LeadStatus) => {
    // La venta con un comprador de la app se registra desde Mis autos, que pide el precio y le avisa.
    if (next === "won" && lead.buyerId && lead.vehicleId) {
      setSheet(null);
      return router.push({ pathname: "/(tabs)/mycars", params: { saleVehicleId: lead.vehicleId, saleBuyerId: lead.buyerId, leadId: lead.id } } as any);
    }
    setSaving(true);
    setError("");
    try {
      const stamp = `${next}At` as "contactedAt" | "negotiationAt" | "wonAt" | "lostAt";
      await updateDoc(doc(db, "leads", lead.id), { status: next, ...(lead[stamp] ? {} : { [stamp]: serverTimestamp() }) });
      setSheet(null);
    } catch (e) {
      console.error("[consultas] estado", e);
      setError("No se pudo guardar. Revisá tu conexión y probá de nuevo.");
    } finally {
      setSaving(false);
    }
  };

  const handleOfferActionInLead = async (
    lead: Lead & { id: string },
    action: "accept" | "reject" | "counter",
    counterData?: { amount: number; currency: "ARS" | "USD"; note?: string }
  ) => {
    if (!lead.offer?.id) return;
    const now = serverTimestamp();
    const offerRef = doc(db, "offers", lead.offer.id);
    const leadRef = doc(db, "leads", lead.id);

    if (action === "accept") {
      const acceptedAmount = lead.offer.status === "countered" && lead.offer.counterAmount
        ? lead.offer.counterAmount : lead.offer.amount;
      const acceptedCurrency = lead.offer.status === "countered" && lead.offer.counterCurrency
        ? lead.offer.counterCurrency : lead.offer.currency;
      await updateDoc(offerRef, { status: "accepted", resolvedAt: now, updatedAt: now });
      await updateDoc(leadRef, {
        "offer.status": "accepted", status: "won", wonAt: now,
        dealPrice: acceptedAmount, dealCurrency: acceptedCurrency,
      });
      const msgText = `Oferta aceptada: ${acceptedCurrency} ${Number(acceptedAmount).toLocaleString("es-AR")}`;
      const convId = lead.conversationId;
      await addDoc(collection(db, "conversations", convId, "messages"), { senderId: user!.uid, text: msgText, createdAt: now });
      await updateDoc(doc(db, "conversations", convId), { lastMessage: msgText, lastSenderId: user!.uid, updatedAt: now, readBy: [user!.uid], deletedBy: [] });
      // Notify buyer
      addDoc(collection(db, "users", lead.buyerId, "offer_notifications"), {
        type: "offer_accepted",
        offerId: lead.offer.id ?? "",
        conversationId: convId,
        vehicleId: lead.vehicleId,
        buyerId: lead.buyerId,
        sellerId: lead.sellerId ?? user!.uid,
        amount: acceptedAmount,
        currency: acceptedCurrency,
        vehicleSnapshot: lead.vehicleSnapshot ?? {},
        buyerSnapshot: lead.buyerSnapshot ?? {},
        read: false,
        createdAt: now,
      }).catch(() => {});
    } else if (action === "reject") {
      await updateDoc(offerRef, { status: "rejected", resolvedAt: now, updatedAt: now });
      await updateDoc(leadRef, { "offer.status": "rejected" });
      const msgText = "Oferta rechazada";
      const convId = lead.conversationId;
      await addDoc(collection(db, "conversations", convId, "messages"), { senderId: user!.uid, text: msgText, createdAt: now });
      await updateDoc(doc(db, "conversations", convId), { lastMessage: msgText, lastSenderId: user!.uid, updatedAt: now, readBy: [user!.uid], deletedBy: [] });
    } else if (action === "counter" && counterData) {
      await updateDoc(offerRef, {
        status: "countered", counterAmount: counterData.amount, counterCurrency: counterData.currency,
        ...(counterData.note ? { counterNote: counterData.note } : {}), updatedAt: now,
      });
      await updateDoc(leadRef, {
        "offer.status": "countered", "offer.counterAmount": counterData.amount,
        "offer.counterCurrency": counterData.currency,
        ...(counterData.note ? { "offer.counterNote": counterData.note } : {}),
      });
      const msgText = `Contraoferta: ${counterData.currency} ${Number(counterData.amount).toLocaleString("es-AR")}`;
      const convId = lead.conversationId;
      await addDoc(collection(db, "conversations", convId, "messages"), { senderId: user!.uid, text: msgText, createdAt: now });
      await updateDoc(doc(db, "conversations", convId), { lastMessage: msgText, lastSenderId: user!.uid, updatedAt: now, readBy: [user!.uid], deletedBy: [] });
      // Notify buyer
      addDoc(collection(db, "users", lead.buyerId, "offer_notifications"), {
        type: "counter_received",
        offerId: lead.offer?.id ?? "",
        conversationId: convId,
        vehicleId: lead.vehicleId,
        buyerId: lead.buyerId,
        sellerId: lead.sellerId ?? user!.uid,
        amount: counterData.amount,
        currency: counterData.currency,
        vehicleSnapshot: lead.vehicleSnapshot ?? {},
        buyerSnapshot: lead.buyerSnapshot ?? {},
        read: false,
        createdAt: now,
      }).catch(() => {});
    }
  };

  const card = { ...cardElevation, backgroundColor: theme.card, borderRadius: 24, padding: 16, gap: 12 };
  const countOf = (key: LeadStatus | "all") => (key === "all" ? leads.length : leads.filter((l) => statusOf(l) === key).length);
  const shown = statusFilter === "all" ? leads : leads.filter((l) => statusOf(l) === statusFilter);
  const won = leads.filter((l) => l.status === "won");
  const wonTotal = (usd: boolean) => won.filter((l) => (l.dealCurrency === "USD") === usd).reduce((sum, l) => sum + (Number(l.dealPrice) || 0), 0);
  const totals = [wonTotal(false) && money(wonTotal(false), "ARS"), wonTotal(true) && money(wonTotal(true), "USD")].filter(Boolean).join(" y ");

  const button = (label: string, onPress: () => void, opts: { icon?: keyof typeof Ionicons.glyphMap; secondary?: boolean } = {}) => (
    <Pressable
      onPress={onPress}
      disabled={saving}
      accessibilityRole="button"
      style={({ pressed }) => ({ minHeight: 50, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 14, borderRadius: 16, backgroundColor: opts.secondary ? theme.card : theme.buttonBackground, borderWidth: opts.secondary ? 2 : 0, borderColor: theme.text, opacity: saving ? 0.5 : pressed ? 0.8 : 1 })}
    >
      {opts.icon && <Ionicons name={opts.icon} size={20} color={opts.secondary ? theme.text : theme.buttonText} />}
      <Text style={{ color: opts.secondary ? theme.text : theme.buttonText, fontSize: 16, fontWeight: "800" }}>{label}</Text>
    </Pressable>
  );

  const renderItem = ({ item }: { item: LeadDoc }) => {
    const status = statusOf(item);
    const closed = status === "won" || status === "lost";
    const car = item.vehicleSnapshot;
    const cover = car?.coverUrl;
    const unread = item.unreadCount > 0;
    const price = status === "won" && item.dealPrice ? item.dealPrice : car?.price ?? item.estimatedValue;
    const currency = status === "won" && item.dealPrice ? item.dealCurrency : car?.currency || item.currency;
    const days = closed ? daysBetween(item.createdAt, status === "won" ? item.wonAt : item.lostAt) : 0;
    const offerOpen = item.offer?.status === "pending" || item.offer?.status === "countered";
    const name = leadName(item);
    return (
      <View style={card}>
        <Pressable onPress={() => openLead(item)} accessibilityRole="button" accessibilityLabel={`${name}, ${leadCar(item)}${unread ? `, ${item.unreadCount} sin leer` : ""}`} style={({ pressed }) => ({ flexDirection: "row", gap: 12, opacity: pressed ? 0.6 : 1 })}>
          <View style={{ width: 84, height: 72, borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.inputBackground }}>
            {cover ? <Image source={{ uri: cdnImage(cover, THUMB_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : <Ionicons name="car-outline" size={28} color={theme.textMuted} />}
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text numberOfLines={1} style={{ flex: 1, color: theme.title, fontSize: 17, fontWeight: "800", letterSpacing: -0.4 }}>{name}</Text>
              <Text style={{ color: theme.textMuted, fontSize: 13 }}>{whenLabel(item.lastMessageAt)}</Text>
            </View>
            <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 14 }}>{leadCar(item)}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text numberOfLines={1} style={{ flex: 1, color: unread ? theme.text : theme.textMuted, fontSize: 15, fontWeight: unread ? "700" : "500" }}>{item.lastMessage || item.manualContact?.notes || "Sin mensaje"}</Text>
              {unread && (
                <View style={{ minWidth: 24, height: 24, paddingHorizontal: 7, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: theme.buttonBackground }}>
                  <Text style={{ color: theme.buttonText, fontSize: 13, fontWeight: "800" }}>{item.unreadCount}</Text>
                </View>
              )}
            </View>
          </View>
        </Pressable>

        {offerOpen && (
          <OfferCard
            offer={{ ...item.offer, leadId: item.id, conversationId: item.conversationId, vehicleId: item.vehicleId, sellerId: item.sellerId, buyerId: item.buyerId, updatedAt: null } as Offer & { id: string }}
            viewerRole="seller"
            bare
            onAccept={() => handleOfferActionInLead(item, "accept")}
            onReject={() => handleOfferActionInLead(item, "reject")}
            onCounter={(amount, cur, note) => handleOfferActionInLead(item, "counter", { amount, currency: cur, note })}
          />
        )}

        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 12 }}>
          <View style={{ flex: 1 }}>
            {!!Number(price) && <Text numberOfLines={1} style={{ color: theme.price, fontSize: 17, fontWeight: "800", letterSpacing: -0.4 }}>{money(price, currency)}</Text>}
            <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 13 }}>
              {status === "won" && item.dealPrice ? "Precio de cierre" : item.source === "web" ? "Llegó por la web" : !item.buyerId ? "Cargada a mano" : "Precio publicado"}
              {days > 0 ? ` · en ${days} ${days === 1 ? "día" : "días"}` : ""}
            </Text>
          </View>
          <Pressable
            onPress={() => { setError(""); setSheet({ lead: item, mode: "status" }); }}
            disabled={closed}
            accessibilityRole="button"
            accessibilityLabel={closed ? STATUS[status].one : `${STATUS[status].one}. Cambiar el estado`}
            style={({ pressed }) => ({ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, borderRadius: 99, backgroundColor: status === "won" ? theme.goodBackground : status === "new" ? theme.accentSoft : theme.inputBackground, opacity: pressed ? 0.6 : 1 })}
          >
            <Text style={{ color: status === "won" ? theme.goodText : status === "new" ? theme.accentSoftText : theme.text, fontSize: 15, fontWeight: "700" }}>{STATUS[status].one}</Text>
            {!closed && <Ionicons name="chevron-down" size={16} color={status === "new" ? theme.accentSoftText : theme.text} />}
          </Pressable>
        </View>
      </View>
    );
  };

  const header = (
    <View style={{ gap: 14 }}>
      {title}
      {won.length > 0 && (
        <View style={{ borderRadius: 24, padding: 18, gap: 2, backgroundColor: theme.ink }}>
          <Text style={{ color: "#FFFFFF", fontSize: 22, lineHeight: 28, fontWeight: "800", letterSpacing: -0.6 }}>{won.length === 1 ? "1 venta cerrada" : `${won.length} ventas cerradas`}</Text>
          <Text style={{ color: "#FFFFFF", opacity: 0.8, fontSize: 15, lineHeight: 21 }}>{totals ? `Por ${totals}. ` : ""}Vendiste en el {Math.round((won.length / leads.length) * 100)}% de tus consultas.</Text>
        </View>
      )}
      <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {(["all", ...STATUS_ORDER] as const).map((key) => {
          const active = statusFilter === key;
          return (
            <Pressable key={key} onPress={() => setStatusFilter(key)} accessibilityRole="radio" accessibilityState={{ checked: active }} style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, borderRadius: 99, borderWidth: 1, borderColor: active ? theme.ink : theme.badgeBorder, backgroundColor: active ? theme.ink : theme.card }}>
              <Text style={{ color: active ? "#FFFFFF" : theme.text, fontSize: 15, fontWeight: "700" }}>{key === "all" ? "Todas" : STATUS[key].many}</Text>
              <Text style={{ color: active ? "#FFFFFF" : theme.textMuted, fontSize: 14, fontWeight: "600" }}>{countOf(key)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  const lead = sheet?.lead;
  const contact = lead?.manualContact;
  const nextOptions = lead ? NEXT[statusOf(lead)] : [];

  return screen(
    <>
      {loading ? <ActivityIndicator color={theme.accent} style={{ flex: 1 }} /> : (
        <FlatList
          data={shown}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          ListHeaderComponent={leads.length > 0 ? header : title}
          ListEmptyComponent={
            failed ? <EmptyState icon="cloud-offline-outline" title="No pudimos cargar tus consultas" text="Revisá tu conexión y volvé a entrar." />
            : leads.length === 0 ? <EmptyState icon="chatbubbles-outline" title="Todavía no tenés consultas" text="Cuando alguien te escriba por uno de tus autos, lo vas a seguir desde acá." action={{ label: "Compartir mis autos", onPress: () => shareProfile(user.uid, toPerson(profile).name) }} />
            : <Text style={{ color: theme.textMuted, fontSize: 16, textAlign: "center", paddingVertical: 32 }}>No tenés consultas en este estado.</Text>
          }
          ListFooterComponent={leads.length > 0 ? button("Compartir mis autos", () => shareProfile(user.uid, toPerson(profile).name), { icon: "share-outline", secondary: true }) : null}
          contentContainerStyle={{ flexGrow: 1, width: "100%", maxWidth: 560, alignSelf: "center", padding: 16, paddingTop: 0, paddingBottom: Math.max(insets.bottom, 16) + 12, gap: 14 }}
        />
      )}
      <Modal visible={!!sheet} transparent animationType="slide" onRequestClose={() => setSheet(null)}>
        <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
          <Pressable style={{ flex: 1, minHeight: 40 }} onPress={() => setSheet(null)} accessibilityRole="button" accessibilityLabel="Cerrar" />
          {sheet && lead && (
            <View style={{ flexShrink: 1, width: "100%", maxWidth: 560, alignSelf: "center", borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: theme.card, paddingTop: 10, paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text accessibilityRole="header" numberOfLines={1} style={{ color: theme.title, fontSize: 22, fontWeight: "800", letterSpacing: -0.6 }}>{sheet.mode === "status" ? "¿Cómo va?" : leadName(lead)}</Text>
                  <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 14 }}>{sheet.mode === "status" ? `${leadName(lead)} · ` : ""}{leadCar(lead)}</Text>
                </View>
                <Pressable onPress={() => setSheet(null)} accessibilityRole="button" accessibilityLabel="Cerrar" style={{ width: 44, height: 44, marginRight: -10, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="close" size={24} color={theme.text} />
                </Pressable>
              </View>
              {sheet.mode === "contact" ? (
                <>
                  <ScrollView style={{ flexShrink: 1 }}>
                    <Text style={{ color: theme.text, fontSize: 16, lineHeight: 23 }}>{contact?.notes || lead.webLead?.message || lead.lastMessage || "No dejó ningún mensaje."}</Text>
                  </ScrollView>
                  {!!contact?.phone && button(`WhatsApp a ${contact.phone}`, () => open(`https://wa.me/${waNumber(contact.phone!)}`), { icon: "logo-whatsapp" })}
                  {!!contact?.phone && button("Llamar", () => open(`tel:${contact.phone}`), { icon: "call-outline", secondary: true })}
                  {!!contact?.email && button("Mandar un mail", () => open(`mailto:${contact.email}`), { icon: "mail-outline", secondary: true })}
                </>
              ) : (
                <View>
                  {nextOptions.map((next, i) => (
                    <Pressable key={next} onPress={() => changeStatus(lead, next)} disabled={saving} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 62, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: i === nextOptions.length - 1 ? 0 : 1, borderBottomColor: theme.border, opacity: saving ? 0.5 : pressed ? 0.6 : 1 })}>
                      <Ionicons name={STATUS[next].icon} size={24} color={next === "lost" ? theme.textMuted : theme.accent} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700" }}>{STATUS[next].one}</Text>
                        <Text style={{ color: theme.textMuted, fontSize: 14 }}>{STATUS[next].hint}</Text>
                      </View>
                      <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
                    </Pressable>
                  ))}
                </View>
              )}
              {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 15, fontWeight: "600" }}>{error}</Text>}
            </View>
          )}
        </View>
      </Modal>
    </>
  );
}
