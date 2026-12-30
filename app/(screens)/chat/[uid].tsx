import { CustomAlert } from "@/components/CustomAlert";
import { DealPanel } from "@/components/chat/DealPanel";
import { DownloadAppBanner } from "@/components/DownloadAppBanner";
import { Header } from "@/components/Header";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyState, LoginPrompt } from "@/components/ui/EmptyState";
import { Text } from "@/components/ui/Text";
import { WebContainer } from "@/components/WebContainer";
import { cardElevation } from "@/config/theme";
import { TransferGuideMessage } from "@/config/transfer";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { cdnImage } from "@/lib/cloudinary";
import { type DealRole, dealStage, ourSale } from "@/lib/dealState";
import { db } from "@/lib/firebase";
import { logger } from "@/lib/logger";
import { money } from "@/lib/money";
import { sendPushNotification } from "@/lib/notifications";
import { type Person, toPerson } from "@/lib/person";
import { submitSellerRating } from "@/lib/ratings";
import { dayLabel, hourLabel } from "@/lib/when";
import { Offer, LeadStatus } from "@/types/commerce";
import { THUMB_IMAGE } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { Image as ExpoImage } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { addDoc, arrayUnion, collection, deleteDoc, doc, getDoc, onSnapshot, orderBy, query, runTransaction, serverTimestamp, setDoc, Timestamp, updateDoc, where } from "firebase/firestore";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

type ChatMessage = { id: string; senderId: string; text: string; createdAt: any; kind?: string; guide?: TransferGuideMessage };

export default function ChatWithUserScreen() {
  const { theme } = useTheme();
  const { user, profile } = useAuth();
  const router = useRouter();
  const { uid, name: paramName, vehicleId, vehicleData: vehicleDataParam, conversationId: conversationIdParam } = useLocalSearchParams<{ uid: string; name?: string; vehicleId?: string; vehicleData?: string; conversationId?: string }>();
  const peerUid = typeof uid === "string" ? uid : "";
  const [loading, setLoading] = useState(true);
  const [peer, setPeer] = useState<Person>(() => toPerson({ displayName: paramName }));
  const [peerPushToken, setPeerPushToken] = useState<string | null>(null);
  const [peerTrust, setPeerTrust] = useState<{ verified: boolean; rating: number | null; reviews: number }>({
    verified: false,
    rating: null,
    reviews: 0,
  });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [convReadBy, setConvReadBy] = useState<string[]>([]);
  const [peerTypingAt, setPeerTypingAt] = useState<any>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const peerTypingClearRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingWrite = useRef(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  // Alert State
  const [alertVisible, setAlertVisible] = useState(false);
  const [alertConfig, setAlertConfig] = useState({
    title: "",
    message: "",
    type: "info" as "success" | "error" | "info" | "warning"
  });
  const [blockConfirmVisible, setBlockConfirmVisible] = useState(false);
  const [cancelDealConfirmVisible, setCancelDealConfirmVisible] = useState(false);
  const [markingAsSold, setMarkingAsSold] = useState(false);
  const [saleData, setSaleData] = useState<any>(null);
  const [submittingRating, setSubmittingRating] = useState(false);

  const showAlert = (title: string, message: string, type: "success" | "error" | "info" | "warning" = "info") => {
    setAlertConfig({ title, message, type });
    setAlertVisible(true);
  };

  // Nombre con el que me ve la otra persona: nunca el mail.
  const myName = toPerson({ ...profile, displayName: (profile as any)?.displayName || user?.displayName }).name;

  const [activeVehicleData, setActiveVehicleData] = useState<any>(null);
  const [currentVehicleId, setCurrentVehicleId] = useState<string | null>(vehicleId || null);

  useEffect(() => {
    if (vehicleId) setCurrentVehicleId(vehicleId);
  }, [vehicleId]);

  // Initial load from params
  useEffect(() => {
    if (vehicleDataParam) {
        try {
            const parsed = JSON.parse(vehicleDataParam);
            const normalized = {
                ...parsed,
                cover: parsed.coverImage ?? parsed.images?.cover ?? parsed.images?.gallery?.[0] ?? parsed.cover ?? ""
            };
            setActiveVehicleData(normalized);
        } catch {}
    }
  }, [vehicleDataParam]);

  // Real-time listener for vehicle data (if vehicleId exists)
  useEffect(() => {
    if (!currentVehicleId) return;
    
    // Si ya tenemos una cover válida de los params, quizás no sea urgente, 
    // pero igual escuchamos cambios para precio/estado, etc.
    // La prioridad es que si NO hay cover, esto la traiga.

    const unsub = onSnapshot(doc(db, "vehicles", currentVehicleId), (snap) => {
      if (snap.exists()) {
        const v = snap.data() as any;
        const cover = v.coverImage ?? v.images?.cover ?? v.images?.gallery?.[0] ?? v.cover ?? "";
        setActiveVehicleData((prev: any) => ({
          ...(prev || {}),
          id: snap.id,
          brand: v.brand,
          model: v.model,
          year: v.year,
          price: v.price,
          currency: v.currency,
          status: v.status,
          cover: cover || prev?.cover || "",
          sellerId: v.userId || prev?.sellerId || null,
        }));
      } else {
        setActiveVehicleData((prev: any) => (prev ? { ...prev, status: "deleted" } : prev));
      }
    });

    return () => unsub();
  }, [currentVehicleId]);

  const resolveLeadParticipants = async () => {
    if (!user?.uid || !peerUid) return null;
    const vid = currentVehicleId || activeVehicleData?.id || (vehicleId as string | undefined) || null;
    if (!vid) return null;
    let sellerId = activeVehicleData?.sellerId as string | undefined;
    if (!sellerId) {
      try {
        const vSnap = await getDoc(doc(db, "vehicles", vid));
        if (vSnap.exists()) {
          const v = vSnap.data() as any;
          sellerId = v.userId as string | undefined;
          if (sellerId) {
            setActiveVehicleData((prev: any) => ({
              ...(prev || {}),
              sellerId,
            }));
          }
        }
      } catch {}
    }
    if (!sellerId) return null;
    const buyerId = sellerId === user.uid ? peerUid : user.uid;
    return { sellerId, buyerId, vehicleId: vid };
  };

  const postDealMessage = async (text: string, now: any) => {
    await addDoc(collection(db, "conversations", convId, "messages"), { senderId: user!.uid, text, createdAt: now });
    await updateDoc(doc(db, "conversations", convId), { lastMessage: text, lastSenderId: user!.uid, updatedAt: now, readBy: [user!.uid], deletedBy: [] });
  };

  const handleOfferAction = async (action: "accept" | "reject" | "withdraw" | "counter", counterData?: { amount: number; currency: "ARS" | "USD"; note?: string }) => {
    if (!activeOffer || !user?.uid) return;
    const isSeller = user.uid === activeOffer.sellerId;
    const now = serverTimestamp();
    const offerRef = doc(db, "offers", activeOffer.id);
    const leadRef = doc(db, "leads", activeOffer.leadId);

    if (action === "accept") {
      const acceptedAmount = activeOffer.status === "countered" && activeOffer.counterAmount
        ? activeOffer.counterAmount : activeOffer.amount;
      const acceptedCurrency = activeOffer.status === "countered" && activeOffer.counterCurrency
        ? activeOffer.counterCurrency : activeOffer.currency;
      await updateDoc(offerRef, { status: "accepted", resolvedAt: now, updatedAt: now });
      await updateDoc(leadRef, {
        "offer.status": "accepted", status: "won", wonAt: now,
        dealPrice: acceptedAmount, dealCurrency: acceptedCurrency,
      }).catch(() => {});
      const msgText = `Oferta aceptada: ${acceptedCurrency} ${Number(acceptedAmount).toLocaleString("es-AR")}`;
      await postDealMessage(msgText, now);
      // Notify the other party
      const notifyUid = isSeller ? activeOffer.buyerId : activeOffer.sellerId;
      const notifType = isSeller ? "offer_accepted" : "counter_accepted";
      addDoc(collection(db, "users", notifyUid, "offer_notifications"), {
        type: notifType,
        offerId: activeOffer.id,
        conversationId: convId,
        vehicleId: activeOffer.vehicleId,
        buyerId: activeOffer.buyerId,
        sellerId: activeOffer.sellerId,
        amount: acceptedAmount,
        currency: acceptedCurrency,
        vehicleSnapshot: activeOffer.vehicleSnapshot ?? {},
        buyerSnapshot: activeOffer.buyerSnapshot ?? {},
        read: false,
        createdAt: now,
      }).catch(() => {});

      {
        const carModel = `${activeOffer.vehicleSnapshot?.brand ?? ""} ${activeOffer.vehicleSnapshot?.model ?? ""}`.trim();
        const amountText = `${acceptedCurrency} ${Number(acceptedAmount).toLocaleString("es-AR")}`;
        if (peerPushToken) {
          sendPushNotification(peerPushToken, "¡Acuerdo cerrado!", `Llegaron a un acuerdo por ${amountText} · ${carModel}`, { url: `matchcars://chat/${user.uid}${currentVehicleId ? `?vehicleId=${currentVehicleId}` : ""}` });
        }
      }
    } else if (action === "reject") {
      await updateDoc(offerRef, { status: "rejected", resolvedAt: now, updatedAt: now });
      await updateDoc(leadRef, { "offer.status": "rejected" }).catch(() => {});
      const msgText = isSeller ? "Oferta rechazada" : "Contraoferta rechazada";
      await postDealMessage(msgText, now);
    } else if (action === "withdraw") {
      await updateDoc(offerRef, { status: "withdrawn", updatedAt: now });
      await updateDoc(leadRef, {
        "offer.status": "withdrawn",
        ...(activeOffer.status === "accepted" ? { status: "contacted" } : {}),
      }).catch(() => {});
      // Si era un acuerdo aceptado, notificar a la otra parte y revertir vehículo si es el vendedor
      if (activeOffer.status === "accepted") {
        const notifyUid = isSeller ? activeOffer.buyerId : activeOffer.sellerId;
        if (notifyUid) {
          addDoc(collection(db, "users", notifyUid, "offer_notifications"), {
            type: "deal_canceled",
            offerId: activeOffer.id,
            vehicleId: activeOffer.vehicleId,
            buyerId: activeOffer.buyerId,
            sellerId: activeOffer.sellerId,
            vehicleSnapshot: activeOffer.vehicleSnapshot ?? {},
            read: false,
            createdAt: now,
          }).catch(() => {});
        }
        if (isSeller && activeOffer.vehicleId) {
          updateDoc(doc(db, "vehicles", activeOffer.vehicleId), {
            status: "available", published: true,
          }).catch(() => {});
        }
      }
    } else if (counterData && isSeller) {
      await updateDoc(offerRef, {
        status: "countered", counterAmount: counterData.amount, counterCurrency: counterData.currency,
        ...(counterData.note ? { counterNote: counterData.note } : {}), updatedAt: now,
      });
      await updateDoc(leadRef, {
        "offer.status": "countered", "offer.counterAmount": counterData.amount,
        "offer.counterCurrency": counterData.currency,
        ...(counterData.note ? { "offer.counterNote": counterData.note } : {}),
      }).catch(() => {});
      const msgText = `Contraoferta: ${counterData.currency} ${Number(counterData.amount).toLocaleString("es-AR")}`;
      await postDealMessage(msgText, now);
      // Notify buyer
      addDoc(collection(db, "users", activeOffer.buyerId, "offer_notifications"), {
        type: "counter_received",
        offerId: activeOffer.id,
        conversationId: convId,
        vehicleId: activeOffer.vehicleId,
        buyerId: activeOffer.buyerId,
        sellerId: user.uid,
        amount: counterData.amount,
        currency: counterData.currency,
        vehicleSnapshot: activeOffer.vehicleSnapshot ?? {},
        buyerSnapshot: activeOffer.buyerSnapshot ?? {},
        read: false,
        createdAt: now,
      }).catch(() => {});

      {
        const carModel = `${activeOffer.vehicleSnapshot?.brand ?? ""} ${activeOffer.vehicleSnapshot?.model ?? ""}`.trim();
        const amountText = `${counterData.currency} ${Number(counterData.amount).toLocaleString("es-AR")}`;
        if (peerPushToken) {
          sendPushNotification(peerPushToken, "Te hicieron una contraoferta", `${myName} contraofertó ${amountText} por ${carModel}`, { url: `matchcars://chat/${user.uid}${currentVehicleId ? `?vehicleId=${currentVehicleId}` : ""}` });
        }
      }
    }
  };

  // Con comprador real: el auto pasa a "reserved" (no "sold" todavía) hasta
  // que el comprador confirme que lo recibió (ver handleConfirmReceived /
  // handleDenyReceived más abajo) — evita cerrar la venta unilateralmente.
  // Sin buyerId (no debería pasar acá: este botón solo existe si hay una
  // oferta con comprador real) se deja como red de seguridad yendo directo
  // a "sold", igual que antes.
  // Guía "Cómo transferir" (app/(screens)/como-transferir.tsx) — se abre con
  // el precio acordado y el rol de quien la mira. Desde un mensaje
  // "transfer_guide" llegan los datos del mensaje en vez de la oferta.
  const openTransferGuide = (data?: TransferGuideMessage) => {
    if (!user?.uid) return;
    const offer = activeOffer;
    const sellerId = data?.sellerId ?? offer?.sellerId ?? activeVehicleData?.sellerId ?? "";
    const price = data?.price ?? (offer ? (offer.counterAmount ?? offer.amount ?? 0) : 0);
    const currency = data?.currency ?? (offer ? (offer.counterCurrency ?? offer.currency ?? "ARS") : "ARS");
    const snap = offer?.vehicleSnapshot ?? activeVehicleData;
    const car = data?.car ?? [snap?.brand, snap?.model, snap?.year].filter(Boolean).join(" ");
    router.push({
      pathname: "/como-transferir",
      params: {
        price: String(price || ""),
        currency,
        car,
        role: user.uid === sellerId ? "vendedor" : "comprador",
        sellerId,
        vehicleId: data?.vehicleId ?? offer?.vehicleId ?? currentVehicleId ?? "",
        convId: convId ?? "",
      },
    } as any);
  };

  const handleMarkAsSold = async () => {
    if (!activeOffer?.vehicleId || !user?.uid || markingAsSold) return;
    setMarkingAsSold(true);
    try {
      const vehicleRef = doc(db, "vehicles", activeOffer.vehicleId);
      const offerRef = doc(db, "offers", activeOffer.id);
      // ID = vehicleId → un único documento de venta por vehículo, sin duplicados
      const saleRef = doc(db, "sales", activeOffer.vehicleId);
      const buyerId = activeOffer.buyerId ?? peerUid;
      const pendingConfirmation = !!buyerId;
      const deadline = Timestamp.fromMillis(Date.now() + 3 * 24 * 60 * 60 * 1000);
      await runTransaction(db, async (t) => {
        const vehicleSnap = await t.get(vehicleRef);
        if (!vehicleSnap.exists()) throw new Error("Vehículo no encontrado.");
        t.update(vehicleRef, {
          status: pendingConfirmation ? "reserved" : "sold",
          published: false,
          soldAt: serverTimestamp(),
          soldViaOfferId: activeOffer.id,
        });
        t.update(offerRef, { vehicleSold: true });
        t.set(saleRef, {
          vehicleId: activeOffer.vehicleId,
          sellerId: user.uid,
          buyerId,
          finalPrice: activeOffer.counterAmount ?? activeOffer.amount ?? 0,
          currency: activeOffer.counterCurrency ?? activeOffer.currency ?? "ARS",
          soldAt: serverTimestamp(),
          source: "matchcars",
          vehicleSnapshot: activeOffer.vehicleSnapshot ?? {},
          confirmedByBuyer: pendingConfirmation ? null : true,
          ...(pendingConfirmation ? { buyerConfirmDeadline: deadline } : { confirmedAt: serverTimestamp() }),
        }, { merge: true });
      });
      showAlert(
        pendingConfirmation ? "¡Listo!" : "¡Venta registrada!",
        pendingConfirmation ? "Le avisamos al comprador — se confirma cuando él lo reciba." : "El vehículo fue marcado como vendido.",
        "success"
      );
      if (buyerId) {
        addDoc(collection(db, "users", buyerId, "offer_notifications"), {
          type: "vehicle_sold", offerId: activeOffer.id, vehicleId: activeOffer.vehicleId,
          sellerId: user.uid, buyerId,
          vehicleSnapshot: activeOffer.vehicleSnapshot ?? {}, read: false, createdAt: serverTimestamp(),
        }).catch(() => {});

        const carModel = `${activeOffer.vehicleSnapshot?.brand ?? ""} ${activeOffer.vehicleSnapshot?.model ?? ""}`.trim();
        if (peerPushToken) {
          sendPushNotification(peerPushToken, "Confirmá tu compra", `El vendedor marcó ${carModel} como entregado — confirmá que lo recibiste.`, { url: `matchcars://chat/${user.uid}${currentVehicleId ? `?vehicleId=${currentVehicleId}` : ""}` });
        }
      }
    } catch (err: any) {
      showAlert("Error", err?.message ?? "No se pudo marcar como vendido.", "error");
    } finally {
      setMarkingAsSold(false);
    }
  };

  const [confirmingReceipt, setConfirmingReceipt] = useState(false);

  const handleConfirmReceived = async () => {
    if (!currentVehicleId || !user?.uid || confirmingReceipt) return;
    setConfirmingReceipt(true);
    try {
      const vehicleRef = doc(db, "vehicles", currentVehicleId);
      const saleRef = doc(db, "sales", currentVehicleId);
      const sellerId = activeVehicleData?.sellerId;
      await runTransaction(db, async (t) => {
        t.update(vehicleRef, { status: "sold" });
        t.update(saleRef, { confirmedByBuyer: true, confirmedAt: serverTimestamp() });
      });
      showAlert("¡Gracias!", "Venta confirmada. Ahora podés calificar al vendedor.", "success");
      if (sellerId) {
        const carModel = `${activeVehicleData?.brand ?? ""} ${activeVehicleData?.model ?? ""}`.trim();
        if (peerPushToken) {
          sendPushNotification(peerPushToken, "¡Venta confirmada!", `El comprador confirmó la recepción de ${carModel}.`, { url: `matchcars://chat/${user.uid}${currentVehicleId ? `?vehicleId=${currentVehicleId}` : ""}` });
        }
      }
    } catch (err: any) {
      showAlert("Error", err?.message ?? "No se pudo confirmar.", "error");
    } finally {
      setConfirmingReceipt(false);
    }
  };

  const handleDenyReceived = async () => {
    if (!currentVehicleId || !user?.uid || confirmingReceipt) return;
    setConfirmingReceipt(true);
    try {
      const vehicleRef = doc(db, "vehicles", currentVehicleId);
      const saleRef = doc(db, "sales", currentVehicleId);
      const participants = await resolveLeadParticipants();
      const sellerId = activeVehicleData?.sellerId;
      await runTransaction(db, async (t) => {
        t.update(vehicleRef, { status: "available", published: true });
        t.update(saleRef, { confirmedByBuyer: false });
      });
      if (participants) {
        const leadId = `${participants.sellerId}_${participants.buyerId}_${participants.vehicleId}`;
        await updateDoc(doc(db, "leads", leadId), {
          status: "negotiation", revertedAt: serverTimestamp(), revertReason: "buyer_declined",
        }).catch(() => {});
      }
      showAlert("Listo", "Le avisamos al vendedor. El auto vuelve a estar disponible.", "info");
      if (sellerId) {
        const carModel = `${activeVehicleData?.brand ?? ""} ${activeVehicleData?.model ?? ""}`.trim();
        if (peerPushToken) {
          sendPushNotification(peerPushToken, "La venta no se confirmó", `El comprador indicó que no recibió ${carModel} — volvió a estar disponible.`, { url: `matchcars://chat/${user.uid}${currentVehicleId ? `?vehicleId=${currentVehicleId}` : ""}` });
        }
      }
    } catch (err: any) {
      showAlert("Error", err?.message ?? "No se pudo actualizar.", "error");
    } finally {
      setConfirmingReceipt(false);
    }
  };

  const syncLeadOnMessage = async (messageText: string, createdAt: any) => {
    const participants = await resolveLeadParticipants();
    if (!participants || !user?.uid) return;
    const { sellerId, buyerId, vehicleId } = participants;
    const leadId = `${sellerId}_${buyerId}_${vehicleId}`;
    const ref = doc(db, "leads", leadId);
    const existing = await getDoc(ref);
    const ts = createdAt || serverTimestamp();
    const isSellerSender = user.uid === sellerId;

    if (!existing.exists()) {
      const data: any = {
        sellerId,
        buyerId,
        vehicleId,
        conversationId: convId,
        status: "new" as LeadStatus,
        createdAt: ts,
        lastMessageAt: ts,
        lastSenderId: user.uid,
        lastMessage: messageText,
        unreadCount: isSellerSender ? 0 : 1,
        estimatedValue: activeVehicleData?.price ?? null,
        currency: activeVehicleData?.currency === "USD" ? "USD" : "ARS",
        source: "other",
        messageCount: 1,
      };
      const buyerSnapshot =
        buyerId === user.uid
          ? {
              firstName: profile?.firstName,
              lastName: profile?.lastName,
              initials: profile?.initials,
              avatarColor: profile?.avatarColor,
            }
          : {
              firstName: peer.name,
              initials: peer.initials,
              ...(peer.avatarColor ? { avatarColor: peer.avatarColor } : {}),
            };
      data.buyerSnapshot = buyerSnapshot;
      if (activeVehicleData) {
        data.vehicleSnapshot = {
          brand: activeVehicleData.brand,
          model: activeVehicleData.model,
          year: activeVehicleData.year,
          price: activeVehicleData.price,
          currency: activeVehicleData.currency === "USD" ? "USD" : "ARS",
          coverUrl: activeVehicleData.cover || null,
        };
      }
      await setDoc(ref, data);
      return;
    }

    const prev = existing.data() as any;
    const updates: any = {
      lastMessageAt: ts,
      lastSenderId: user.uid,
      lastMessage: messageText,
      messageCount: (prev.messageCount || 0) + 1,
    };

    if (isSellerSender) {
      updates.lastSellerReplyAt = ts;
      if (prev.status === "new") {
        updates.status = "contacted" as LeadStatus;
      }
      updates.unreadCount = 0;
    } else {
      updates.unreadCount = (prev.unreadCount || 0) + 1;
    }

    if (!prev.vehicleSnapshot && activeVehicleData) {
      updates.vehicleSnapshot = {
        brand: activeVehicleData.brand,
        model: activeVehicleData.model,
        year: activeVehicleData.year,
        price: activeVehicleData.price,
        currency: activeVehicleData.currency === "USD" ? "USD" : "ARS",
        coverUrl: activeVehicleData.cover || null,
      };
    }

    await updateDoc(ref, updates);
  };

  const markLeadAsReadForSeller = async () => {
    const participants = await resolveLeadParticipants();
    if (!participants || !user?.uid) return;
    const { sellerId, buyerId, vehicleId } = participants;
    if (user.uid !== sellerId) return;
    const leadId = `${sellerId}_${buyerId}_${vehicleId}`;
    const ref = doc(db, "leads", leadId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    await updateDoc(ref, { unreadCount: 0 });
  };

  // Si quien navega ya sabe qué documento abrir (ej. messages.tsx, que tiene
  // el id real de la conversación tapeada en la lista) lo pasa directo por
  // `conversationId` y se usa tal cual, sin recalcular nada — así una
  // conversación vieja (esquema par-de-usuarios, de antes de scopear por
  // auto) se sigue abriendo en el mismo documento donde está su historial,
  // en vez de calcular un id "por auto" que no existe. Recalcular por
  // vehicleId (mismo criterio que leadId = sellerId_buyerId_vehicleId) solo
  // aplica para ARRANCAR una conversación nueva sin id conocido todavía (ej.
  // "Mensajear"/"Hacer oferta" desde car/[id].tsx). Sin auto en contexto
  // (ej. "Mensaje" desde un perfil), es el hilo general de siempre.
  const convId = useMemo(() => {
    if (conversationIdParam) return String(conversationIdParam);
    const a = String(user?.uid || "");
    const b = String(peerUid || "");
    const pair = [a, b].sort().join("_");
    return currentVehicleId ? `${pair}_${currentVehicleId}` : pair;
  }, [conversationIdParam, user?.uid, peerUid, currentVehicleId]);

  const [activeOffer, setActiveOffer] = useState<(Offer & { id: string }) | null>(null);

  useEffect(() => {
    if (!convId || !user?.uid) return;
    const uid = user.uid;
    const validStatuses = new Set(["pending", "countered", "accepted", "rejected"]);

    let asBuyer: (Offer & { id: string })[] = [];
    let asSeller: (Offer & { id: string })[] = [];

    const pick = () => {
      const all = [...asBuyer, ...asSeller]
        .filter(o => validStatuses.has(o.status))
        .sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
      setActiveOffer(all[0] ?? null);
    };

    // Two separate queries so the security rule (buyerId/sellerId == uid) is always satisfied
    const unsub1 = onSnapshot(
      query(collection(db, "offers"), where("conversationId", "==", convId), where("buyerId", "==", uid)),
      (snap) => { asBuyer = snap.docs.map(d => ({ id: d.id, ...d.data() } as Offer & { id: string })); pick(); },
      (err) => console.error("[offers/buyerId listener]", err.code, err.message)
    );
    const unsub2 = onSnapshot(
      query(collection(db, "offers"), where("conversationId", "==", convId), where("sellerId", "==", uid)),
      (snap) => { asSeller = snap.docs.map(d => ({ id: d.id, ...d.data() } as Offer & { id: string })); pick(); },
      (err) => console.error("[offers/sellerId listener]", err.code, err.message)
    );

    return () => { unsub1(); unsub2(); };
  }, [convId, user?.uid]);

  // Si la conversación se abrió sin auto en contexto (ej. desde la pestaña
  // Mensajes, cuyo doc de conversación puede no tener vehicleId) pero hay una
  // oferta formal, el auto de la oferta ES el auto de la conversación: lo
  // adoptamos para que aparezca la tarjeta del vehículo, los datos en vivo y
  // los paneles de venta/confirmación.
  useEffect(() => {
    if (!currentVehicleId && activeOffer?.vehicleId) {
      setCurrentVehicleId(activeOffer.vehicleId);
    }
    // Semilla desde el snapshot de la oferta — así hay tarjeta de auto aunque
    // el listener de /vehicles todavía no respondió o la publicación se borró.
    if (activeOffer?.vehicleSnapshot?.brand && !activeVehicleData) {
      const vs = activeOffer.vehicleSnapshot;
      setActiveVehicleData({
        id: activeOffer.vehicleId,
        brand: vs.brand ?? "",
        model: vs.model ?? "",
        year: vs.year ?? null,
        price: vs.price ?? null,
        currency: vs.currency === "USD" ? "USD" : "ARS",
        cover: vs.coverUrl || "",
        sellerId: activeOffer.sellerId ?? null,
      });
    }
  }, [currentVehicleId, activeOffer, activeVehicleData]);

  // Listener del documento de venta — sigue al auto de ESTA conversación
  // (currentVehicleId), no a activeOffer: un cierre manual (portal, sin
  // oferta formal) también tiene que poder mostrar el panel de confirmar/
  // calificar acá.
  useEffect(() => {
    if (!currentVehicleId) { setSaleData(null); return; }
    const unsub = onSnapshot(
      doc(db, "sales", currentVehicleId),
      (snap) => setSaleData(snap.exists() ? { id: snap.id, ...snap.data() } : null),
      (err) => console.error("[sale listener]", err.code)
    );
    return () => unsub();
  }, [currentVehicleId]);

  const handleSubmitRating = async (ratingScore: number, ratingComment: string) => {
    // Usa saleData (siempre tiene sellerId/buyerId, venga de una oferta
    // formal o de un cierre manual desde el portal) en vez de activeOffer,
    // que puede no existir en el segundo caso.
    if (!ratingScore || !saleData || !currentVehicleId || !user?.uid || submittingRating) return;
    const isSeller = user.uid === saleData.sellerId;
    const ratedUserId = isSeller ? saleData.buyerId : saleData.sellerId;
    if (!ratedUserId) return;
    setSubmittingRating(true);
    try {
      if (isSeller) {
        // Vendedor califica al comprador — sin pantalla pública que lo
        // muestre todavía, se guarda tal cual en la venta.
        await updateDoc(doc(db, "sales", currentVehicleId), {
          ratingBySeller: { score: ratingScore, comment: ratingComment || null, ratedAt: serverTimestamp(), ratedByUid: user.uid },
        });
      } else {
        // Comprador califica al vendedor — mismo camino que Perfil > Mis
        // Compras (lib/ratings.ts), así se ve reflejado en sellerRating y en
        // `reviews`. Antes esto escribía en ratingSum/ratingCount, campos
        // que ningún lado de la app lee — la calificación se guardaba y
        // desaparecía.
        await submitSellerRating({
          vehicleId: currentVehicleId,
          sellerId: saleData.sellerId,
          reviewerId: user.uid,
          reviewerName: myName,
          reviewerPhotoUrl: (profile as any)?.photoURL || user.photoURL || null,
          vehicleBrand: saleData.vehicleSnapshot?.brand ?? null,
          vehicleModel: saleData.vehicleSnapshot?.model ?? null,
          score: ratingScore,
          comment: ratingComment,
        });
      }
      showAlert("¡Gracias!", "Tu calificación fue enviada.", "success");
    } catch (err: any) {
      showAlert("Error", err?.message ?? "No se pudo enviar la calificación.", "error");
    } finally {
      setSubmittingRating(false);
    }
  };

  const lastSentMessageId = useMemo(() => {
    const mine = messages.filter((m) => m.senderId === user?.uid);
    return mine.length > 0 ? mine[mine.length - 1].id : null;
  }, [messages, user?.uid]);

  const updateTyping = () => {
    if (!user?.uid || !peerUid || !convId) return;
    const cRef = doc(db, "conversations", convId);
    // Una escritura cada 3 segundos, no una por tecla.
    if (Date.now() - lastTypingWrite.current > 3000) {
      lastTypingWrite.current = Date.now();
      updateDoc(cRef, { [`typing.${user.uid}`]: { seconds: Math.floor(Date.now() / 1000) } }).catch(() => {});
    }
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
    typingTimeoutRef.current = setTimeout(() => {
      updateDoc(cRef, { [`typing.${user.uid}`]: null }).catch(() => {});
    }, 7000);
  };

  useEffect(() => {
    if (!user?.uid || !peerUid || !convId) return;
    const cRef = doc(db, "conversations", convId);
    const unsub = onSnapshot(cRef, (snap) => {
      if (snap.exists()) {
        const d = snap.data() as any;
        setConvReadBy(Array.isArray(d.readBy) ? d.readBy : []);
        // Con el chat abierto, lo que llega ya se está leyendo.
        if (d.lastSenderId && d.lastSenderId !== user.uid && !d.readBy?.includes(user.uid)) {
          updateDoc(cRef, { readBy: arrayUnion(user.uid) }).catch(() => {});
        }
        const typingObj = d.typing || {};
        const stamp = typingObj?.[peerUid] || null;
        setPeerTypingAt(stamp || null);
        if (stamp) {
          if (peerTypingClearRef.current) clearTimeout(peerTypingClearRef.current);
          peerTypingClearRef.current = setTimeout(() => setPeerTypingAt(null), 6000);
        }
      }
    });
    return () => { unsub(); if (peerTypingClearRef.current) clearTimeout(peerTypingClearRef.current); };
  }, [user?.uid, peerUid, convId]);

  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setKeyboardOpen(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardOpen(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  useEffect(() => {
    if (!user?.uid || !peerUid) return;
    const checkBlocked = async () => {
        try {
            const blockedRef = doc(db, "users", user.uid, "blocked", peerUid);
            const snap = await getDoc(blockedRef);
            if (snap.exists()) {
                setIsBlocked(true);
            }
        } catch {}
    };
    checkBlocked();
  }, [user?.uid, peerUid]);

  useEffect(() => {
    if (!peerUid) {
      setLoading(false);
      return;
    }
    (async () => {
      try {
        const pSnap = await getDoc(doc(db, "users", peerUid));
        const pd = pSnap.data() as any;
        if (pd) setPeer(toPerson(pd));
        setPeerPushToken(pd?.pushToken || null);
        setPeerTrust({
          verified: pd?.kycStatus === "verified",
          rating: typeof pd?.sellerRating === "number" && pd.sellerRating > 0 ? pd.sellerRating : null,
          reviews: Number(pd?.sellerReviewCount) || 0,
        });
      } catch (e) {
        logger.log("Error fetching peer", e);
      }
    })();
  }, [peerUid]);

  useEffect(() => {
    if (!user?.uid || !peerUid || !convId) {
      setLoading(false);
      return;
    }
    let unsub: (() => void) | undefined;
    let canceled = false;
    (async () => {
      try {
        const cRef = doc(db, "conversations", convId);
        const cSnap = await getDoc(cRef);
        
        const commonData: any = {
          members: [user.uid, peerUid],
        };

        if (vehicleId) {
          commonData.vehicleId = vehicleId;
          if (activeVehicleData) {
            commonData.vehicleData = activeVehicleData;
          } else if (!activeVehicleData) {
             try {
                const vRef = doc(db, "vehicles", vehicleId);
                const vSnap = await getDoc(vRef);
                if (vSnap.exists()) {
                     const v = vSnap.data() as any;
                     const vData = {
                         id: vSnap.id,
                         brand: v.brand,
                         model: v.model,
                         year: v.year,
                         price: v.price,
                         currency: v.currency,
                         cover: v.coverImage ?? v.images?.cover ?? v.images?.gallery?.[0] ?? v.cover ?? ""
                     };
                     setActiveVehicleData(vData);
                     commonData.vehicleData = vData;
                }
             } catch {}
          }
        } else if (cSnap.exists()) {
            // Hilo general (sin vehicleId en los params): a lo sumo se muestra
            // el auto cacheado en el doc como contexto informativo, pero NUNCA
            // se cambia currentVehicleId acá — eso saltaría a un hilo por-auto
            // distinto a mitad de conversación. Un hilo general se queda general.
            const d = cSnap.data() as any;
            if (d.vehicleData && !activeVehicleData) {
                setActiveVehicleData(d.vehicleData);
            }
        }
        
        commonData.readBy = arrayUnion(user.uid);
        commonData[`lastSeen.${user.uid}`] = serverTimestamp();

        if (cSnap.exists()) {
          const data = cSnap.data() as any;
          const members: string[] = Array.isArray(data?.members) ? data.members : [];
          const ensureMembers = Array.from(new Set([...(members || []), user.uid, peerUid]));
          
          await updateDoc(cRef, {
            ...commonData,
            members: ensureMembers,
          });
        }
        await markLeadAsReadForSeller();
      } catch {}
      if (canceled) return;
      const ref = query(collection(db, "conversations", convId, "messages"), orderBy("createdAt", "asc"));
      unsub = onSnapshot(
        ref,
        (snap) => {
          if (!snap || !(snap as any).forEach) {
            setMessages([]);
            setLoading(false);
            return;
          }
          const arr: ChatMessage[] = [];
          snap.forEach((d) => {
            const data = d.data() as any;
            arr.push({ id: d.id, senderId: data.senderId, text: data.text, createdAt: data.createdAt, kind: data.kind, guide: data.guide });
          });
          setMessages(arr);
          setLoading(false);
        },
        () => setLoading(false)
      );
    })();
    return () => { canceled = true; if (unsub) unsub(); };
  }, [user?.uid, peerUid, convId]);

  const send = async () => {
    const text = input.trim();
    if (!text || !user?.uid || !peerUid || !convId || sending) return;

    if (isBlocked) {
        showAlert("Usuario bloqueado", "No podés enviar mensajes a este usuario.", "error");
        return;
    }

    setSending(true);
    setInput("");
    try {
      const cRef = doc(db, "conversations", convId);
      const cSnap = await getDoc(cRef);
      if (!cSnap.exists()) {
        await setDoc(cRef, { members: [user.uid, peerUid], createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      } else {
        const data = cSnap.data() as any;
        const members: string[] = Array.isArray(data?.members) ? data.members : [];
        const ensureMembers = Array.from(new Set([...(members || []), user.uid, peerUid]));
        if (ensureMembers.length !== members.length) {
          await updateDoc(cRef, { members: ensureMembers, updatedAt: serverTimestamp() });
        }
      }
      const createdAt = serverTimestamp();
      await addDoc(collection(db, "conversations", convId, "messages"), { senderId: user.uid, text, createdAt });
      await updateDoc(cRef, {
        lastMessage: text,
        lastSenderId: user.uid,
        updatedAt: createdAt,
        readBy: [user.uid],
        deletedBy: [],
        [`lastSeen.${user.uid}`]: createdAt,
      });
      await syncLeadOnMessage(text, createdAt);

      // El mail lo manda el servidor (functions/src/eventMails.ts); acá solo el push.
      if (peerPushToken) {
        logger.log("Sending push notification to:", peerPushToken);
        sendPushNotification(
            peerPushToken,
            myName,
            text,
            { url: `matchcars://chat/${user.uid}${currentVehicleId ? `?vehicleId=${currentVehicleId}` : ""}` }
        );
      } else {
        logger.log("No peer push token found for user:", peerUid);
      }

    } catch (e) {
      console.error("[chat send]", e);
      setInput((prev) => prev || text);
      showAlert("No se pudo enviar", "Revisá tu conexión y probá de nuevo.", "error");
    }
    setSending(false);
  };

  const confirmBlockUser = async () => {
    setBlockConfirmVisible(false);
    if (!user?.uid || !peerUid) return;
    try {
      const blockedRef = doc(db, "users", user.uid, "blocked", peerUid);
      if (isBlocked) {
        await deleteDoc(blockedRef);
        setIsBlocked(false);
        showAlert("Desbloqueado", `${peer.name} fue desbloqueado.`, "success");
      } else {
        await setDoc(blockedRef, { blockedAt: serverTimestamp(), uid: peerUid });
        setIsBlocked(true);
        showAlert("Bloqueado", `${peer.name} fue bloqueado. Ya no se pueden escribir.`, "success");
      }
    } catch {
      showAlert("Error", "No se pudo completar la acción.", "error");
    }
  };

  const me = user?.uid ?? "";
  const sale = ourSale(saleData, me, peerUid);
  const carStatus: string | undefined = activeVehicleData?.status;
  const stage = dealStage(activeOffer, carStatus, saleData, me, peerUid);
  const sellerId: string | undefined = sale?.sellerId ?? activeOffer?.sellerId ?? activeVehicleData?.sellerId;
  const role: DealRole = me === sellerId ? "seller" : "buyer";
  const carGone = carStatus === "sold" || carStatus === "deleted";
  const carName = activeVehicleData ? `${activeVehicleData.brand ?? ""} ${activeVehicleData.model ?? ""}`.trim() : "";
  const carId = currentVehicleId || activeVehicleData?.id;
  const typing = !!peerTypingAt?.seconds && Date.now() - peerTypingAt.seconds * 1000 < 5000;
  const reversed = useMemo(() => [...messages].reverse(), [messages]);
  const canSend = !!input.trim() && !sending && !loading;

  if (!user || Platform.OS === "web") {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
        <WebContainer>
          <Header title={user ? peer.name : "Mensajes"} showBack hideRightOptions />
          {!user ? (
            <LoginPrompt icon="chatbubbles-outline" title="Hablá directo con el vendedor" text="Entrá a tu cuenta para escribirle y hacerle una oferta." />
          ) : (
            <EmptyState icon="chatbubbles-outline" title="El chat está en la app" text={`Descargala para hablar con ${peer.name}.`}>
              <DownloadAppBanner message="Descargá la App para chatear" />
            </EmptyState>
          )}
        </WebContainer>
      </SafeAreaView>
    );
  }

  const openCar = () => router.push(`/car/${carId}` as any);
  const openProfile = () => router.push(`/user-profile/${peerUid}` as any);
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)/messages"));

  // Para arrancar la charla: se muestran hasta que mandás tu primer mensaje.
  const starters = loading || input || !sellerId || carGone || messages.some((m) => m.senderId === me)
    ? []
    : role === "seller"
    ? messages.length > 0 ? ["Sí, sigue disponible", "¿Cuándo querés verlo?"] : []
    : ["¿Sigue disponible?", "¿Se puede ver hoy?", "¿Aceptás permuta?", "¿Aceptás financiación?"];

  const renderMessage = ({ item, index }: { item: ChatMessage; index: number }) => {
    const mine = item.senderId === me;
    const older = reversed[index + 1];
    const day = dayLabel(item.createdAt);
    const newDay = !!day && (!older || dayLabel(older.createdAt) !== day);
    const sameSender = !newDay && older?.senderId === item.senderId;
    const seen = convReadBy.includes(peerUid);
    return (
      <View style={{ paddingTop: sameSender ? 4 : 12 }}>
        {newDay && <Text style={{ alignSelf: "center", marginTop: 4, marginBottom: 14, color: theme.textMuted, fontSize: 13, fontWeight: "600" }}>{day}</Text>}
        {item.kind === "transfer_guide" && item.guide ? (
          <Pressable
            onPress={() => openTransferGuide(item.guide)}
            accessibilityRole="button"
            style={({ pressed }) => ({ ...cardElevation, alignSelf: mine ? "flex-end" : "flex-start", width: "82%", minHeight: 64, flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 20, backgroundColor: theme.card, opacity: pressed ? 0.8 : 1 })}
          >
            <Ionicons name="document-text-outline" size={26} color={theme.accent} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: theme.title, fontSize: 16, fontWeight: "800", letterSpacing: -0.3 }}>Guía para transferir el auto</Text>
              <Text style={{ color: theme.textMuted, fontSize: 14 }}>{mine ? "La mandaste vos" : "Pasos, costos y qué hace cada uno"}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
          </Pressable>
        ) : (
          <View style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "80%", paddingHorizontal: 15, paddingTop: 10, paddingBottom: 8, borderRadius: 20, borderBottomRightRadius: mine ? 5 : 20, borderBottomLeftRadius: mine ? 20 : 5, backgroundColor: mine ? theme.ink : theme.card }}>
            <Text selectable style={{ color: mine ? "#FFFFFF" : theme.text, fontSize: 16, lineHeight: 22, fontWeight: "500" }}>{item.text}</Text>
            <View style={{ flexDirection: "row", alignSelf: "flex-end", alignItems: "center", gap: 4 }}>
              <Text style={{ color: mine ? "#D1D5DB" : theme.textMuted, fontSize: 12 }}>{hourLabel(item.createdAt)}</Text>
              {item.id === lastSentMessageId && (
                <Ionicons accessibilityLabel={seen ? "Leído" : "Enviado"} name={seen ? "checkmark-done" : "checkmark"} size={15} color={seen ? "#FB923C" : "#D1D5DB"} />
              )}
            </View>
          </View>
        )}
      </View>
    );
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.card }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 4, paddingRight: 6, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: theme.border }}>
          <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Volver" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="chevron-back" size={26} color={theme.text} />
          </Pressable>
          <Pressable onPress={openProfile} accessibilityRole="button" accessibilityLabel={`Ver el perfil de ${peer.name}`} style={({ pressed }) => ({ flex: 1, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, opacity: pressed ? 0.7 : 1 })}>
            <Avatar person={peer} size={42} />
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.title, fontSize: 17, fontWeight: "800", letterSpacing: -0.4 }}>{peer.name}</Text>
                {peerTrust.verified && <Ionicons accessibilityLabel="Identidad verificada" name="shield-checkmark" size={16} color={theme.price} />}
              </View>
              <Text numberOfLines={1} style={{ color: typing ? theme.accent : theme.textMuted, fontSize: 13, fontWeight: "500" }}>
                {typing ? "Escribiendo…" : peerTrust.rating != null ? `★ ${peerTrust.rating.toFixed(1).replace(".", ",")}${peerTrust.reviews > 0 ? ` (${peerTrust.reviews})` : ""} · Ver perfil` : "Ver perfil"}
              </Text>
            </View>
          </Pressable>
          <Pressable onPress={() => setBlockConfirmVisible(true)} accessibilityRole="button" accessibilityLabel={isBlocked ? "Desbloquear a esta persona" : "Bloquear a esta persona"} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name={isBlocked ? "lock-closed" : "ban-outline"} size={21} color={isBlocked ? theme.accent : theme.textMuted} />
          </Pressable>
        </View>

        {!!carName && !(keyboardOpen && stage) && (
          <Pressable
            onPress={openCar}
            disabled={!carId || carStatus === "deleted"}
            accessibilityRole="button"
            accessibilityLabel={`Ver el ${carName}`}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: theme.border, opacity: pressed ? 0.7 : 1 })}
          >
            <View style={{ width: 60, height: 46, borderRadius: 11, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.inputBackground, opacity: carGone ? 0.55 : 1 }}>
              {activeVehicleData.cover
                ? <ExpoImage source={{ uri: cdnImage(activeVehicleData.cover, THUMB_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
                : <Ionicons name="car-sport-outline" size={22} color={theme.textMuted} />}
            </View>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{carName}{activeVehicleData.year ? ` ${activeVehicleData.year}` : ""}</Text>
              <Text numberOfLines={1} style={{ color: carGone ? theme.error : theme.price, fontSize: 15, fontWeight: "800" }}>
                {carStatus === "deleted" ? "La publicación se eliminó" : carStatus === "sold" ? "Ya se vendió" : `${money(activeVehicleData.price, activeVehicleData.currency)}${carStatus === "reserved" ? " · Reservado" : ""}`}
              </Text>
            </View>
            {carStatus !== "deleted" && <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />}
          </Pressable>
        )}

        {stage && (
          <DealPanel
            stage={stage}
            role={role}
            offer={activeOffer}
            sale={sale}
            locked={carGone}
            keyboardOpen={keyboardOpen}
            busy={markingAsSold || confirmingReceipt || submittingRating}
            onAccept={() => handleOfferAction("accept")}
            onReject={() => handleOfferAction("reject")}
            onWithdraw={() => handleOfferAction("withdraw")}
            onCounter={(amount, currency, note) => handleOfferAction("counter", { amount, currency, note })}
            onCancelDeal={() => setCancelDealConfirmVisible(true)}
            onDelivered={handleMarkAsSold}
            onReceived={handleConfirmReceived}
            onNotReceived={handleDenyReceived}
            onRate={handleSubmitRating}
            onGuide={() => openTransferGuide()}
          />
        )}

        <View style={{ flex: 1, backgroundColor: theme.background }}>
          {loading ? (
            <ActivityIndicator color={theme.accent} style={{ flex: 1 }} />
          ) : messages.length === 0 ? (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
              <EmptyState icon="chatbubbles-outline" title="Rompé el hielo" text={carName && role === "buyer" ? `Preguntale lo que quieras sobre el ${carName}.` : `Mandale el primer mensaje a ${peer.name}.`} />
            </ScrollView>
          ) : (
            <FlatList
              data={reversed}
              inverted
              keyExtractor={(item) => item.id}
              renderItem={renderMessage}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 12 }}
            />
          )}
          {starters.length > 0 && !isBlocked && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 14, paddingBottom: 10 }}>
              {starters.map((t) => (
                <Pressable key={t} onPress={() => setInput(t)} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", paddingHorizontal: 15, borderRadius: 99, backgroundColor: theme.card, opacity: pressed ? 0.7 : 1 })}>
                  <Text style={{ color: theme.text, fontSize: 14, fontWeight: "700" }}>{t}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>

        {isBlocked ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.border }}>
            <Text style={{ flex: 1, color: theme.textMuted, fontSize: 15 }}>Bloqueaste a {peer.name}.</Text>
            <Pressable onPress={() => setBlockConfirmVisible(true)} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
              <Text style={{ color: theme.accent, fontSize: 15, fontWeight: "800" }}>Desbloquear</Text>
            </Pressable>
          </View>
        ) : (
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.border }}>
            <TextInput
              value={input}
              onChangeText={(t) => { setInput(t); updateTyping(); }}
              accessibilityLabel="Mensaje"
              placeholder="Escribí un mensaje"
              placeholderTextColor={theme.textMuted}
              multiline
              style={{ flex: 1, minHeight: 46, maxHeight: 130, borderRadius: 23, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 12, backgroundColor: theme.background, color: theme.text, fontSize: 16 }}
            />
            <Pressable
              onPress={send}
              disabled={!canSend}
              accessibilityRole="button"
              accessibilityLabel="Enviar"
              accessibilityState={{ disabled: !canSend }}
              style={({ pressed }) => ({ width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: canSend ? theme.buttonBackground : theme.inputBackground, opacity: pressed ? 0.8 : 1 })}
            >
              <Ionicons name="arrow-up" size={22} color={canSend ? theme.buttonText : theme.textMuted} />
            </Pressable>
          </View>
        )}
      </KeyboardAvoidingView>

      <CustomAlert visible={alertVisible} title={alertConfig.title} message={alertConfig.message} type={alertConfig.type} onClose={() => setAlertVisible(false)} />
      <CustomAlert
        visible={blockConfirmVisible}
        title={isBlocked ? `¿Desbloquear a ${peer.name}?` : `¿Bloquear a ${peer.name}?`}
        message={isBlocked ? "Van a poder volver a escribirse." : "No vas a ver más sus mensajes. Lo podés deshacer cuando quieras."}
        type="info"
        showCancel
        confirmText={isBlocked ? "Desbloquear" : "Bloquear"}
        onClose={confirmBlockUser}
        onCancel={() => setBlockConfirmVisible(false)}
      />
      <CustomAlert
        visible={cancelDealConfirmVisible}
        title="¿Cancelar el acuerdo?"
        message="La oferta queda anulada y pueden volver a negociar."
        type="error"
        showCancel
        confirmText="Sí, cancelar"
        cancelText="Volver"
        onClose={() => {
          setCancelDealConfirmVisible(false);
          handleOfferAction("withdraw").catch((e) => {
            console.error("[offer]", e);
            showAlert("Algo falló", "No se pudo cancelar el acuerdo. Probá de nuevo.", "error");
          });
        }}
        onCancel={() => setCancelDealConfirmVisible(false)}
      />
    </SafeAreaView>
  );
}
