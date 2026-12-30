// app/car/[id].tsx
import { CarDetailView } from "@/components/car/CarDetailView";
import { CarEditForm } from "@/components/car/CarEditForm";
import { OfferSheet, type OfferInput } from "@/components/car/OfferSheet";
import { ReplayableVideo } from "@/components/car/ReplayableVideo";
import { CustomAlert } from "@/components/CustomAlert";
import { ShareSheet } from "@/components/ShareSheet";
import { PriceRecommendation } from "@/components/PriceRecommendation";
import { WebContainer } from "@/components/WebContainer";
import type { Theme } from "@/config/theme";
import type { Vehicle } from "@/types/vehicle";
import { CITY_OPTIONS_BY_PROVINCE } from "@/config/locations";
import { useAuth } from "@/contexts/AuthContext";
import { useHistory } from "@/contexts/HistoryContext";
import { useTheme } from "@/contexts/ThemeContext";
import { Offer } from "@/types/commerce";
import { calcMatchScore } from "@/lib/matchScore";
import { usePriceSuggestion } from "@/hooks/usePriceSuggestion";
import { trackEvent } from "@/lib/analytics";
import { db, storage } from "@/lib/firebase";
import { logger } from "@/lib/logger";
import { sendPushNotification } from "@/lib/notifications";
import { toCarEdit, toFinancing, type CarEdit } from "@/lib/carEdit";
import { canExportPDF, canUploadVideo } from "@/lib/planChecks";
import { analyzeMarketPrice } from "@/lib/pricing";
import { playLikeSound } from "@/lib/sounds";
import { formatNumber } from "@/utils/format";
import { FULL_IMAGE, getOptimizedImageUrl } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { ResizeMode } from "expo-av";
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from "expo-haptics";
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as Print from 'expo-print';
import { useLocalSearchParams, useRouter } from "expo-router";
import Head from "expo-router/head";
import * as Sharing from 'expo-sharing';
import { addDoc, arrayRemove, arrayUnion, collection, deleteDoc, deleteField, doc, getDoc, getDocs, getDocFromServer, getDocsFromServer, increment, limit, onSnapshot, query, runTransaction, serverTimestamp, setDoc, Timestamp, updateDoc, where } from "firebase/firestore";
import { deleteObject, getDownloadURL, ref, uploadBytesResumable } from "firebase/storage";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Dimensions, Image, Modal, Platform, ScrollView, Share, StyleSheet, TouchableOpacity, View } from "react-native";
import { Text } from "@/components/ui/Text";
import { SafeAreaView } from "react-native-safe-area-context";


type VehicleDoc = Vehicle & {
  likedBy?: string[];
  fuel?: string; // legacy field alias for fuelType
  images?: { cover?: string; gallery?: string[] };
};

// Firestore rechaza el documento entero si algún campo es undefined.
const noUndefined = <T extends object>(data: T): T => JSON.parse(JSON.stringify(data));

export default function CarDetailsScreen() {
  const { id, tab, edit } = useLocalSearchParams<{ id: string; tab?: string; edit?: string }>();
  const router = useRouter();
  const { user, profile, initializing } = useAuth();
  const { theme } = useTheme();
  const { addToHistory } = useHistory();
  const styles = createStyles(theme);
  const windowWidth = Dimensions.get("window").width;
  const detailWidth = Platform.OS === "web" ? Math.min(windowWidth, 800) : windowWidth;

  const [vehicle, setVehicle] = useState<VehicleDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [ownerProfile, setOwnerProfile] = useState<{
    photoURL?: string;
    initials: string;
    avatarColor: string;
    plan?: string;
    trustLevel?: string;
    sellerRating?: number;
    sellerReviewCount?: number;
    kycStatus?: string;
    salesCount?: number;
  } | null>(null);
  const [editState, setEditState] = useState<CarEdit>(() => toCarEdit({}));
  const patchEdit = (patch: Partial<CarEdit>) => setEditState((prev) => ({ ...prev, ...patch }));
  const dirty = !!vehicle && JSON.stringify(editState) !== JSON.stringify(toCarEdit(vehicle));
  const keepEdits = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [citiesList, setCitiesList] = useState<string[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);

  // Offer state
  const [shareSheetVisible, setShareSheetVisible] = useState(false);
  const [offerModalVisible, setOfferModalVisible] = useState(false);
  const [activeOffer, setActiveOffer] = useState<(Offer & { id: string }) | null>(null);

  // Alert State
  const [alertConfig, setAlertConfig] = useState({ 
    visible: false,
    title: "", 
    message: "", 
    type: "info" as "success" | "error" | "info" | "warning",
    onClose: () => {},
    showCancel: false,
    onCancel: () => {},
    confirmText: "Entendido",
    cancelText: "Cancelar",
    options: undefined as any
  });

  // Full Screen Image Viewer State
  const [viewerVisible, setViewerVisible] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const viewerScrollRef = useRef<ScrollView>(null);

  // Price Recommendation State
  const [hideRecommendation, setHideRecommendation] = useState(false);
  
  // Hero Items State (Images + Video)
   const [heroItems, setHeroItems] = useState<{ type: 'image' | 'video', uri: string }[]>([]);

   // Price Alert State
   const [subscribed, setSubscribed] = useState(false);
   const [alertLoading, setAlertLoading] = useState(false);
  
   useEffect(() => {
    if (!user || !id) return;
    const vehicleId = Array.isArray(id) ? id[0] : id;
    const unsub = onSnapshot(doc(db, "vehicles", vehicleId, "price_alerts", user.uid), (doc) => {
        setSubscribed(doc.exists());
    });
    return () => unsub();
   }, [user, id]);

  useEffect(() => {
    if (id) {
      addToHistory(Array.isArray(id) ? id[0] : id);
    }
  }, [id, addToHistory]);

  useEffect(() => {
    if (!user) {
        setFavoriteIds([]);
        return;
    }
    const favRef = collection(db, "users", user.uid, "favorites");
    const unsubFav = onSnapshot(favRef, (snap) => {
        const ids: string[] = [];
        snap.forEach((d) => ids.push(d.id));
        setFavoriteIds(ids);
    });
    return () => unsubFav();
  }, [user]);

  const toggleFavorite = async () => {
    if (!user) {
        router.push("/login");
        return;
    }
    if (!vehicle) return;

    // Play sound and haptics
    playLikeSound().catch(() => {});
    try {
      if (Platform.OS !== 'web') {
         await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
    } catch {}

    const vehicleId = vehicle.id;
    const ref = doc(db, "users", user.uid, "favorites", vehicleId);
    const vRef = doc(db, "vehicles", vehicleId);
    const isFav = favoriteIds.includes(vehicleId);

    if (isFav) {
        await deleteDoc(ref);
        try {
            await updateDoc(vRef, { 
                likedBy: arrayRemove(user.uid),
                likesCount: increment(-1) 
            });
        } catch {
            try { await updateDoc(vRef, { likedBy: arrayRemove(user.uid) }); } catch {}
        }
    } else {
        // Check daily limit
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        const favRef = collection(db, "users", user.uid, "favorites");
        const q = query(favRef, where("createdAt", ">=", Timestamp.fromDate(start)));
        const snap = await getDocs(q);
        if (snap.size >= 10) {
            showAlert("Límite diario", "Sólo podés dar hasta 10 likes por día.", "warning");
            return;
        }

        await setDoc(ref, { 
            vehicleId, 
            createdAt: serverTimestamp(), 
            userId: user.uid, 
            vehicleOwnerId: vehicle.userId ?? null 
        });
        try {
            await updateDoc(vRef, { 
                likedBy: arrayUnion(user.uid),
                likesCount: increment(1) 
            });
        } catch {
            try { await updateDoc(vRef, { likedBy: arrayUnion(user.uid) }); } catch {}
        }
    }
  };

   useEffect(() => {
    if (!vehicle) return;
    const items: { type: 'image' | 'video', uri: string }[] = [];
    
    // 1. Cover + Gallery
    if (editState.cover) items.push({ type: 'image', uri: editState.cover });
    
    // 2. Video (User requested: between cover and gallery)
    if (vehicle.video) items.push({ type: 'video', uri: vehicle.video });
    
    // 3. Gallery
    if (editState.gallery && editState.gallery.length > 0) {
        editState.gallery.forEach((g: string) => {
            if (g !== editState.cover) items.push({ type: 'image', uri: g });
        });
    }
    
    setHeroItems(items);
  }, [vehicle, editState.cover, editState.gallery]);

  // Similar Vehicles State
  const [similarVehicles, setSimilarVehicles] = useState<any[]>([]);

  useEffect(() => {
    if (!vehicle || !vehicle.brand) return;

    const fetchSimilar = async () => {
      try {
        // Misma marca (1 query, sin índice nuevo) y después se ordenan por
        // parecido real: precio, año, mismo modelo, misma provincia. Antes
        // era "misma marca, agarrá 5" — te mostraba una Hilux de $60M al lado
        // de un Etios de $5M.
        const q = query(
          collection(db, "vehicles"),
          where("brand", "==", vehicle.brand),
          where("published", "==", true),
          limit(20)
        );
        const snap = await getDocs(q);
        const thisPrice = Number(vehicle.price) || 0;
        const thisYear = Number(vehicle.year) || 0;
        const thisProv = (vehicle.location?.province || vehicle.province || "").toLowerCase();
        const thisCurrency = vehicle.currency;

        const scored = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }))
          .filter(
            (v: any) =>
              v.id !== vehicle.id &&
              v.status !== "deleted" &&
              v.status !== "sold" &&
              v.status !== "blocked" &&
              v.status !== "rejected" &&
              v.published !== false
          )
          .map((v: any) => {
            let score = 0;
            const p = Number(v.price) || 0;
            if (thisPrice > 0 && p > 0 && v.currency === thisCurrency) {
              score += (1 - Math.min(1, Math.abs(p - thisPrice) / thisPrice)) * 3;
            } else {
              score += 1; // moneda distinta / sin precio: parecido neutro
            }
            const y = Number(v.year) || 0;
            if (thisYear && y) score += (1 - Math.min(1, Math.abs(y - thisYear) / 8)) * 1.5;
            if (v.model && vehicle.model && v.model === vehicle.model) score += 1.2;
            const prov = (v.location?.province || v.province || "").toLowerCase();
            if (thisProv && prov && prov === thisProv) score += 0.6;
            return { v, score };
          })
          .sort((a, b) => b.score - a.score)
          .slice(0, 6)
          .map((s) => s.v);

        setSimilarVehicles(scored);
      } catch (e) {
        logger.log("Error fetching similar vehicles", e);
      }
    };
    fetchSimilar();
  }, [vehicle]);

  const showAlert = (
    title: string, 
    message: string, 
    type: "success" | "error" | "info" | "warning" = "info",
    onClose?: () => void,
    showCancel = false, 
    onCancel?: () => void,
    confirmText = "Entendido",
    cancelText = "Cancelar",
    options?: any[]
  ) => {
      setAlertConfig({ 
        visible: true,
        title, 
        message, 
        type, 
        onClose: () => {
          setAlertConfig(prev => ({ ...prev, visible: false }));
          if (onClose) onClose();
        },
        showCancel, 
        onCancel: () => {
          setAlertConfig(prev => ({ ...prev, visible: false }));
          if (onCancel) onCancel();
        },
        confirmText, 
        cancelText,
        options: options?.map(opt => ({
            ...opt,
            onPress: () => {
                setAlertConfig(prev => ({ ...prev, visible: false }));
                if (opt.onPress) opt.onPress();
            }
        }))
      });
  };

  // Price Indicator Hook (Safe top-level call)
  const priceSuggestion = usePriceSuggestion(
    vehicle?.brand || "", 
    vehicle?.model || "", 
    String(vehicle?.year || ""),
    (vehicle?.currency as "ARS" | "USD") || "ARS",
    vehicle?.id // Exclude current vehicle from average calculation
  );

  useEffect(() => {
    const fetchCities = async () => {
      const prov = editState.province;
      if (!prov) {
        setCitiesList([]);
        return;
      }

      // 1. Defaults
      const defaults = CITY_OPTIONS_BY_PROVINCE[prov] || ["Córdoba", "Rosario", "Mendoza", "Salta", "Neuquén", "Bariloche"];

      // 2. Firestore
      try {
        const docRef = doc(db, "catalog", "default", "provinces", prov);
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          const data = snap.data();
          const remoteCities: string[] = Array.isArray(data.cities) ? data.cities : [];
          // Merge
          const combined = Array.from(new Set([...defaults, ...remoteCities])).sort();
          setCitiesList(combined);
        } else {
          setCitiesList(defaults.sort());
        }
      } catch (e) {
        logger.log("Error fetching cities for province:", prov, e);
        setCitiesList(defaults.sort());
      }
    };
    fetchCities();
  }, [editState.province]);

  const [authChecking, setAuthChecking] = useState(true);
  

  // ✅ Chequeo de sesión y redirección dentro de useEffect
  useEffect(() => {
    if (initializing) return;
    setAuthChecking(false);
  }, [initializing]);

  useEffect(() => {
    if (edit === "true" || edit === "1") {
      setEditing(true);
    }
  }, [edit]);

  // Mientras se edita, los cambios que llegan del servidor (una visita, un me
  // gusta) no pueden pisar lo que la persona está escribiendo.
  useEffect(() => {
    keepEdits.current = editing && dirty;
  }, [editing, dirty]);

  useEffect(() => {
    // Allow web users to fetch data without login
    const isWeb = Platform.OS === 'web';
    if (!id || initializing || (authChecking && !isWeb) || (!user && !isWeb)) return;

    const ref = doc(db, "vehicles", id);
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          const data = { id: snap.id, ...snap.data() } as VehicleDoc;
          // Hide vehicles that are not publicly accessible to non-owners
          const hiddenStatuses = ["deleted", "blocked", "rejected"];
          if (hiddenStatuses.includes(data.status ?? "") && data.userId !== user?.uid) {
            setVehicle(null);
            setLoading(false);
            return;
          }
          setVehicle(data);
          if (Platform.OS === "web") {
            try {
              trackEvent("car_view", {
                vehicleId: data.id,
                content_ids: data.id,
                brand: data.brand ?? "",
                model: data.model ?? "",
                year: data.year ?? "",
                price: data.price ?? 0,
                value: data.price ?? 0,
                currency: data.currency ?? "",
                status: data.status ?? "",
              });
            } catch {}
          }
          if (!keepEdits.current) setEditState(toCarEdit(data));
        } else {
          setVehicle(null);
        }
        setLoading(false);
      },
      () => {
        setLoading(false);
      }
    );

    return () => unsub();
  }, [id, initializing, authChecking, user]);

  useEffect(() => {
    const ownerUserId = vehicle?.userId;
    if (!ownerUserId) return;
    const fetchOwner = async () => {
      try {
        const docRef = doc(db, "users", ownerUserId);
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          const data = snap.data();
          let initials = data.initials;
          if (!initials) {
            const name = data.displayName || data.firstName || "Usuario";
            initials = name.slice(0, 2).toUpperCase();
          }
          const avatarColor = data.avatarColor || theme.accent;
          const photoURL = data.photoURL || data.avatar || null;
          const plan = data.plan;
          const trustLevel = data.trustLevel;
          setOwnerProfile({
            photoURL,
            initials,
            avatarColor,
            plan,
            trustLevel,
            sellerRating: data.sellerRating,
            sellerReviewCount: data.sellerReviewCount,
            kycStatus: data.kycStatus,
            salesCount: typeof data.salesCount === "number" ? data.salesCount : undefined,
          });

          if (
            vehicle &&
            (vehicle.sellerRating !== data.sellerRating ||
              vehicle.sellerReviewCount !== data.sellerReviewCount ||
              vehicle.sellerTrustLevel !== trustLevel ||
              vehicle.userPlan !== plan)
          ) {
            const vRef = doc(db, "vehicles", id);
            updateDoc(vRef, {
              sellerRating: data.sellerRating ?? null,
              sellerReviewCount: data.sellerReviewCount ?? 0,
              sellerTrustLevel: trustLevel ?? "new",
              userPlan: plan ?? "free",
            }).catch((e) =>
              logger.log("Error syncing vehicle owner data", e)
            );
          }
        }
      } catch (e) {
        console.error("Error fetching owner profile", e);
      }
    };
    fetchOwner();
  }, [vehicle, id, theme.accent]);

  // Track view once per mount (only for non-owners) — must be before early returns
  const viewTrackedRef = useRef(false);
  useEffect(() => {
    if (viewTrackedRef.current || !vehicle?.id || !user || user.uid === vehicle.userId) return;
    viewTrackedRef.current = true;
    updateDoc(doc(db, "vehicles", vehicle.id), { views: increment(1) }).catch(() => {});
  }, [vehicle?.id, user?.uid]);

  // Load active offer for this vehicle+buyer pair
  useEffect(() => {
    if (!vehicle?.id || !user || user.uid === vehicle.userId) return;
    const q = query(
      collection(db, "offers"),
      where("vehicleId", "==", vehicle.id),
      where("buyerId", "==", user.uid),
      where("status", "in", ["pending", "countered", "accepted", "rejected"])
    );
    const unsub = onSnapshot(q, (snap) => {
      if (snap.empty) { setActiveOffer(null); return; }
      const docs = snap.docs.map(d => ({ id: d.id, ...d.data() } as Offer & { id: string }));
      docs.sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
      setActiveOffer(docs[0]);
    }, (err) => console.error("[car/[id] offers listener]", err.code, err.message));
    return () => unsub();
  }, [vehicle?.id, user?.uid]);

  if (initializing || authChecking) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <ActivityIndicator color={theme.accent} />
        <Text style={styles.loadingText}>Verificando sesión...</Text>
      </SafeAreaView>
    );
  }

  if (!user && Platform.OS !== 'web') {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <Text style={styles.errorText}>Necesitás iniciar sesión para ver detalles.</Text>
        <View style={{ flexDirection: "row", gap: 12, marginTop: 8 }}>
          <TouchableOpacity onPress={() => router.push("/login")} style={styles.backPill}>
            <Text style={styles.backPillText}>Iniciar sesión</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => router.push("/register")} style={styles.homePill}>
            <Text style={styles.homePillText}>Registrarme</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const leave = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)");
  };
  // Desde Mis autos se entra directo a editar: al terminar se vuelve ahí, no a la ficha.
  const closeEditor = () => (edit && router.canGoBack() ? router.back() : setEditing(false));

  const handleGoBack = () => {
    if (!editing) return leave();
    if (!dirty) return closeEditor();
    showAlert("¿Salís sin guardar?", "Se pierden los cambios que hiciste.", "warning", undefined, false, undefined, undefined, undefined, [
      { text: "Seguir editando" },
      { text: "Salir sin guardar", style: "cancel", onPress: closeEditor },
    ]);
  };

  const startEditing = () => {
    if (!vehicle) return;
    setEditState(toCarEdit(vehicle));
    setEditing(true);
  };

  const handleReactivate = async () => {
    if (!vehicle) return;
    try {
      const vehicleRef = doc(db, "vehicles", vehicle.id);

      // Force server reads — bypass local cache so we find ALL sale docs regardless of offline state
      const [exactSnap, querySnap] = await Promise.all([
        getDocFromServer(doc(db, "sales", vehicle.id)),
        getDocsFromServer(query(collection(db, "sales"), where("vehicleId", "==", vehicle.id))),
      ]);

      const seenIds = new Set<string>();
      const saleEntries: { ref: any; data: any }[] = [];

      if (exactSnap.exists()) {
        seenIds.add(exactSnap.id);
        saleEntries.push({ ref: exactSnap.ref, data: exactSnap.data() });
      }
      querySnap.forEach((d) => {
        if (!seenIds.has(d.id)) {
          seenIds.add(d.id);
          saleEntries.push({ ref: d.ref, data: d.data() });
        }
      });

      // Delete each sale in its own transaction — runTransaction waits for server confirmation
      for (const { ref: saleRef, data: sd } of saleEntries) {
        const { sellerId, buyerId, ratingBySeller, ratingByBuyer } = sd;
        const soldViaOfferId = (vehicle as any).soldViaOfferId ?? sd.soldViaOfferId;

        await runTransaction(db, async (t) => {
          const snap = await t.get(saleRef);
          if (!snap.exists()) return;

          if (ratingBySeller?.score && buyerId) {
            t.update(doc(db, "users", buyerId), {
              ratingSum: increment(-ratingBySeller.score),
              ratingCount: increment(-1),
            });
          }
          if (ratingByBuyer?.score && sellerId) {
            t.update(doc(db, "users", sellerId), {
              ratingSum: increment(-ratingByBuyer.score),
              ratingCount: increment(-1),
            });
          }
          if (soldViaOfferId) {
            t.update(doc(db, "offers", soldViaOfferId), { vehicleSold: deleteField() });
          }
          t.delete(saleRef);
        });
      }

      // Use transaction for vehicle update too — ensures server confirmation
      await runTransaction(db, async (t) => {
        const vSnap = await t.get(vehicleRef);
        if (!vSnap.exists()) throw new Error("Vehículo no encontrado.");
        t.update(vehicleRef, {
          status: "available",
          published: true,
          soldAt: deleteField(),
          soldViaOfferId: deleteField(),
        });
      });

      showAlert("Publicación reactivada", "El vehículo volvió a estar disponible.", "success");
    } catch (e: any) {
      showAlert("Error", e?.message ?? "No se pudo reactivar el vehículo.", "error");
    }
  };

  const handleContact = async () => {
    if (!user || !vehicle) return;
    
    // Simply navigate to chat with user. 
    // The chat/[uid] screen handles conversation creation (deterministic ID).
    if (vehicle.userId) {
        // Prepare vehicle data for context
        const vehicleData = {
            id: vehicle.id,
            brand: vehicle.brand,
            model: vehicle.model,
            year: vehicle.year,
            price: vehicle.price,
            currency: vehicle.currency,
            cover: vehicle.images?.cover ?? vehicle.coverImage ?? vehicle.cover ?? ""
        };

        router.push({
            pathname: "/chat/[uid]",
            params: { 
                uid: vehicle.userId, 
                name: vehicle.userName || undefined,
                vehicleId: vehicle.id,
                vehicleData: JSON.stringify(vehicleData)
            }
        });
    } else {
        showAlert("Error", "No se puede contactar a este usuario.", "error");
    }
  };

  // Si algo falla, el error lo muestra la hoja de la oferta (en iOS un aviso no se abre encima de otra ventana).
  const handleSubmitOffer = async (offer: OfferInput) => {
    if (!user || !vehicle || !vehicle.userId) throw new Error("Falta el comprador o el vendedor");
    const { amount: parsed, currency: offerCurrency, tradeIn: offerTradeIn, financing: offerFinancing } = offer;
      const [uid1, uid2] = [user.uid, vehicle.userId].sort();
      // Un hilo por auto, mismo criterio que leadId (ver chat/[uid].tsx convId).
      const convId = `${uid1}_${uid2}_${vehicle.id}`;
      const leadId = `${vehicle.userId}_${user.uid}_${vehicle.id}`;

      const vehicleCover = vehicle.images?.cover ?? vehicle.coverImage ?? vehicle.cover ?? "";
      // Sin undefined: getFirestore() no tiene ignoreUndefinedProperties, así
      // que cualquier campo undefined haría fallar el setDoc/updateDoc.
      const convVehicleData = {
        id: vehicle.id,
        brand: vehicle.brand ?? "",
        model: vehicle.model ?? "",
        year: Number(vehicle.year) || null,
        price: Number(vehicle.price) || null,
        currency: vehicle.currency === "USD" ? "USD" : "ARS",
        status: vehicle.status ?? "available",
        cover: vehicleCover,
      };

      // Ensure conversation exists — con el auto en contexto, así la pestaña
      // Mensajes y el chat saben de qué vehículo es la oferta (antes esto
      // creaba el hilo "pelado" y la agencia no sabía de qué auto le hablaban).
      const cRef = doc(db, "conversations", convId);
      const cSnap = await getDoc(cRef);
      if (!cSnap.exists()) {
        await setDoc(cRef, {
          members: [user.uid, vehicle.userId],
          vehicleId: vehicle.id,
          vehicleData: convVehicleData,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(cRef, { vehicleId: vehicle.id, vehicleData: convVehicleData }).catch(() => {});
      }

      const now = serverTimestamp();
      const expiresAt = Timestamp.fromMillis(Date.now() + 48 * 60 * 60 * 1000);

      const offerData: Omit<Offer, "id"> = {
        leadId,
        conversationId: convId,
        vehicleId: vehicle.id,
        sellerId: vehicle.userId,
        buyerId: user.uid,
        amount: parsed,
        currency: offerCurrency,
        includesTradeIn: offerTradeIn,
        ...(offerTradeIn && offer.tradeInText ? { tradeInDescription: offer.tradeInText } : {}),
        includesFinancing: offerFinancing,
        ...(offerFinancing && offer.financingText ? { financingNote: offer.financingText } : {}),
        ...(offer.note ? { note: offer.note } : {}),
        status: "pending",
        createdAt: now,
        updatedAt: now,
        expiresAt,
        vehicleSnapshot: noUndefined({ brand: vehicle.brand ?? "", model: vehicle.model ?? "", year: Number(vehicle.year) || undefined, price: vehicle.price, currency: (vehicle.currency as "ARS" | "USD") || "ARS", ...(vehicleCover ? { coverUrl: vehicleCover } : {}) }),
        buyerSnapshot: noUndefined({ firstName: profile?.firstName, lastName: profile?.lastName, initials: profile?.initials, avatarColor: profile?.avatarColor }),
      };

      const offerRef = await addDoc(collection(db, "offers"), offerData);

      // Notify seller
      addDoc(collection(db, "users", vehicle.userId, "offer_notifications"), {
        type: "offer_received",
        offerId: offerRef.id,
        conversationId: convId,
        vehicleId: vehicle.id,
        buyerId: user.uid,
        sellerId: vehicle.userId,
        amount: parsed,
        currency: offerCurrency,
        buyerSnapshot: offerData.buyerSnapshot ?? {},
        vehicleSnapshot: offerData.vehicleSnapshot ?? {},
        read: false,
        createdAt: now,
      }).catch(() => {});

      const buyerName = (profile?.firstName && profile?.lastName)
        ? `${profile.firstName} ${profile.lastName}`.trim()
        : (profile?.firstName || user.displayName || "Un interesado");
      const carModel = `${vehicle.brand} ${vehicle.model}`.trim();
      const amountText = `${offerCurrency} ${Number(parsed).toLocaleString("es-AR")}`;

      getDoc(doc(db, "users", vehicle.userId)).then((sellerSnap) => {
        const pushToken = sellerSnap.data()?.pushToken;
        if (pushToken) {
          sendPushNotification(pushToken, "¡Recibiste una oferta!", `${buyerName} ofertó ${amountText} por tu ${carModel}`, { url: `matchcars://chat/${user.uid}?vehicleId=${vehicle.id}` });
        }
      }).catch(() => {});

      const offerSummary = {
        id: offerRef.id, amount: parsed, currency: offerCurrency,
        status: "pending", includesTradeIn: offerTradeIn, includesFinancing: offerFinancing,
        ...(offerData.note ? { note: offerData.note } : {}),
        ...(offerData.financingNote ? { financingNote: offerData.financingNote } : {}),
        createdAt: now, expiresAt,
      };

      // Create/update lead
      const leadRef = doc(db, "leads", leadId);
      const leadSnap = await getDoc(leadRef);
      if (!leadSnap.exists()) {
        await setDoc(leadRef, {
          sellerId: vehicle.userId, buyerId: user.uid, vehicleId: vehicle.id,
          conversationId: convId, status: "negotiation", createdAt: now,
          lastMessageAt: now, lastSenderId: user.uid, unreadCount: 1, messageCount: 0,
          estimatedValue: vehicle.price, currency: (vehicle.currency as "ARS" | "USD") || "ARS",
          offer: offerSummary,
          vehicleSnapshot: offerData.vehicleSnapshot,
          buyerSnapshot: offerData.buyerSnapshot,
        });
      } else {
        await updateDoc(leadRef, { status: "negotiation", offer: offerSummary, unreadCount: increment(1), lastMessageAt: now });
      }

      // System message in conversation
      const msgText = carModel
        ? `Oferta por ${carModel}: ${offerCurrency} ${Number(parsed).toLocaleString("es-AR")}`
        : `Oferta: ${offerCurrency} ${Number(parsed).toLocaleString("es-AR")}`;
      await addDoc(collection(db, "conversations", convId, "messages"), {
        senderId: user.uid, text: msgText, type: "offer", offerId: offerRef.id, createdAt: now,
      });
      await updateDoc(cRef, { lastMessage: msgText, lastSenderId: user.uid, updatedAt: now, readBy: [user.uid], deletedBy: [] });

      // Increment vehicle offerCount
      await updateDoc(doc(db, "vehicles", vehicle.id), { offerCount: increment(1) }).catch(() => {});

  };

  const handleWithdrawOffer = async () => {
    if (!activeOffer || !vehicle) return;
    try {
      const now = serverTimestamp();
      await updateDoc(doc(db, "offers", activeOffer.id), { status: "withdrawn", updatedAt: now });
      await updateDoc(doc(db, "leads", activeOffer.leadId), {
        "offer.status": "withdrawn",
        ...(activeOffer.status === "accepted" ? { status: "contacted" } : {}),
      }).catch(() => {});
      // Notificar al vendedor si se cancela un acuerdo aceptado
      if (activeOffer.status === "accepted" && activeOffer.sellerId) {
        addDoc(collection(db, "users", activeOffer.sellerId, "offer_notifications"), {
          type: "deal_canceled",
          offerId: activeOffer.id,
          vehicleId: activeOffer.vehicleId ?? vehicle.id,
          buyerId: activeOffer.buyerId ?? user!.uid,
          sellerId: activeOffer.sellerId,
          vehicleSnapshot: activeOffer.vehicleSnapshot ?? {},
          read: false,
          createdAt: now,
        }).catch(() => {});
      }
    } catch (e) {
      showAlert("Error", "No se pudo cancelar.", "error");
    }
  };

  const normalizedId = Array.isArray(id) ? id[0] : id;

  const pageTitle = vehicle
    ? `${vehicle.brand || ""} ${vehicle.model || ""} ${vehicle.year || ""} en venta | Matchcars`
    : "Auto en venta | Matchcars";

  const pageDescription = vehicle
    ? `Encontrá este ${vehicle.brand || ""} ${vehicle.model || ""} ${vehicle.year || ""} usado en Matchcars${
        vehicle.km ? ` con ${Number(vehicle.km).toLocaleString("es-AR")} km` : ""
      }.`
    : "Encontrá autos usados publicados por particulares y agencias en Matchcars.";

  const vehicleStructuredData =
    vehicle && normalizedId
      ? {
          "@context": "https://schema.org",
          "@type": "Product",
          name: [vehicle.brand, vehicle.model, vehicle.year].filter(Boolean).join(" "),
          description: pageDescription,
          image:
            vehicle.images?.cover ??
            vehicle.coverImage ??
            vehicle.images?.gallery?.[0] ??
            vehicle.additionalImages?.[0] ??
            undefined,
          url: `https://matchcars.app/car/${normalizedId}`,
          brand: vehicle.brand
            ? {
                "@type": "Brand",
                name: vehicle.brand,
              }
            : undefined,
          offers:
            typeof vehicle.price === "number"
              ? {
                  "@type": "Offer",
                  priceCurrency: vehicle.currency || "ARS",
                  price: vehicle.price,
                  availability:
                    vehicle.status === "sold"
                      ? "https://schema.org/SoldOut"
                      : "https://schema.org/InStock",
                }
              : undefined,
        }
      : null;

  if (loading) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <ActivityIndicator color={theme.accent} />
        <Text style={styles.loadingText}>Cargando auto...</Text>
      </SafeAreaView>
    );
  }

  if (!vehicle) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <Text style={styles.errorText}>No se encontró el auto.</Text>
        <TouchableOpacity onPress={handleGoBack} style={styles.backPill}>
          <Text style={styles.backPillText}>← Volver</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }


  const displayTitle =
    [vehicle.brand, vehicle.model, vehicle.year].filter(Boolean).join(" ") ||
    vehicle.title ||
    "Auto sin título";

  const isSold = vehicle.status === "sold";
  
  const isOwner = !!user && user.uid === vehicle.userId;
  // Use current profile plan if owner, else stored vehicle plan for accurate permission check
  const effectivePlan = isOwner ? profile?.plan : vehicle.userPlan;
  
  const showMetrics = effectivePlan && (effectivePlan.includes('pro_plus') || effectivePlan.includes('pro_dealer'));
  const effectiveAvg = priceSuggestion.max; // la versión más cara: por encima, el precio está alto
  
  const priceText =
    vehicle.price && vehicle.currency
      ? `${vehicle.currency} ${Number(vehicle.price).toLocaleString("es-AR")}`
      : "Precio no disponible";

  const handlePickImage = async (type: "cover" | "gallery") => {
    if (uploading) return;

    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      showAlert("Permiso requerido", "Necesitamos acceso a tus fotos.", "info");
      return;
    }

    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 1,
      allowsMultipleSelection: type === "gallery",
      selectionLimit: type === "gallery" ? Math.max(1, 8 - editState.gallery.length) : 1,
    });

    if (res.canceled || !res.assets.length) return;

    setUploading(true);

    const assets = type === "gallery" ? res.assets : [res.assets[0]];
    const newGallery = [...editState.gallery];
    let newCover = editState.cover;

    try {
        for (const asset of assets) {
            // Manipulate/Compress
            const manipulated = await ImageManipulator.manipulateAsync(asset.uri, [{ resize: { width: 1200 } }], {
                compress: 0.82,
                format: ImageManipulator.SaveFormat.JPEG,
            });

            // Blob
            const blob: Blob = await new Promise((resolve, reject) => {
                const xhr = new XMLHttpRequest();
                xhr.onload = function () { resolve(xhr.response); };
                xhr.onerror = function () { reject(new TypeError("Network request failed")); };
                xhr.responseType = "blob";
                xhr.open("GET", manipulated.uri, true);
                xhr.send(null);
            });

            // Upload
            const filename = `${Date.now()}_${Math.floor(Math.random() * 1e6)}.jpg`;
            const path = `vehicles/${vehicle.id}/${filename}`;
            const storageRef = ref(storage, path);
            
            const task = uploadBytesResumable(storageRef, blob, { contentType: "image/jpeg" });
            await new Promise<void>((resolve, reject) => {
                task.on("state_changed", undefined, reject, resolve);
            });
            const url = await getDownloadURL(task.snapshot.ref);

            if (type === "cover") {
                newCover = url;
            } else {
                newGallery.push(url);
            }
        }
        
        patchEdit({ cover: newCover, gallery: newGallery });
        setUploading(false);

    } catch (e) {
        console.error("Upload error:", e);
        showAlert("Error", "No se pudieron subir algunas imágenes.", "error");
        setUploading(false);
    }
  };

  const handlePickVideo = async () => {
    // Check Plan for video upload
    if (!canUploadVideo(profile?.plan || "free")) {
        showAlert("Video", "Subir un video está incluido en los planes PRO.", "info", () => router.push("/(screens)/subscribe"), true, undefined, "Ver planes", "Ahora no");
        return;
    }

    try {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
            showAlert("Permiso requerido", "Necesitamos acceso a tus videos.", "info");
            return;
        }

        const res = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Videos,
            allowsEditing: false,
            videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
        });

        if (res.canceled || !res.assets.length) return;

        setUploading(true);

        const asset = res.assets[0];
        let finalUri = asset.uri;

        // Handle iOS ph:// assets (ensure we have a file:// URI)
        if (Platform.OS === 'ios' && (finalUri.startsWith('ph://') || finalUri.startsWith('assets-library://'))) {
             try {
                 const cacheDir = FileSystem.cacheDirectory + 'video_temp/';
                 const dirInfo = await FileSystem.getInfoAsync(cacheDir);
                 if (!dirInfo.exists) {
                     await FileSystem.makeDirectoryAsync(cacheDir, { intermediates: true });
                 }
                 const tempUri = cacheDir + `${Date.now()}.mp4`;
                 await FileSystem.copyAsync({ from: finalUri, to: tempUri });
                 finalUri = tempUri;
             } catch (err) {
                 logger.log("Error handling iOS video asset:", err);
             }
        }

        // Safe video handling: Copy to cache to ensure we have a valid file:// URI
        // This solves PHPhotosErrorDomain error 3164 (iCloud assets) and restricted URIs
        const cacheDir = FileSystem.cacheDirectory + 'uploads/';
        const cacheUri = cacheDir + `video_upload_${Date.now()}.mp4`;

        // Ensure directory exists
        const dirInfo = await FileSystem.getInfoAsync(cacheDir);
        if (!dirInfo.exists) {
            await FileSystem.makeDirectoryAsync(cacheDir, { intermediates: true });
        }

        // Copy file
        await FileSystem.copyAsync({
            from: finalUri,
            to: cacheUri
        });

        // Fetch from local cache (guaranteed file:// URI)
        const response = await fetch(cacheUri);
        const blob = await response.blob();

        // Upload
        const filename = `${Date.now()}_${Math.floor(Math.random() * 1e6)}.mp4`;
        const path = `vehicles/${vehicle.id}/${filename}`;
        const storageRef = ref(storage, path);
        
        const task = uploadBytesResumable(storageRef, blob, { contentType: "video/mp4" });
        await new Promise<void>((resolve, reject) => {
            task.on("state_changed", undefined, reject, resolve);
        });
        const url = await getDownloadURL(task.snapshot.ref);

        // Cleanup cache
        await FileSystem.deleteAsync(cacheUri, { idempotent: true });

        patchEdit({ video: url });
        setUploading(false);

    } catch (e: any) {
        console.error("Upload error:", e);
        const errorMsg = e.message || JSON.stringify(e);
        if (errorMsg.includes("3164") || errorMsg.includes("PHPhotosErrorDomain")) {
            showAlert("Video en iCloud", "Ese video está en iCloud y no se pudo descargar. Abrí Fotos, reproducilo para que baje al teléfono y probá de nuevo.", "info");
        } else {
            showAlert("No se pudo subir el video", "Probá de nuevo o elegí otro.", "error");
        }
        setUploading(false);
    }
  };

  // Devuelve a cuántas personas se les avisó. Si falla, el precio ya quedó guardado igual.
  const sendPriceDropNotifications = async (newPrice: number, oldPrice: number, currency: string): Promise<number> => {
    if (!vehicle || !user) return 0;
    
    try {
        logger.log("Checking price drop for notifications: ", oldPrice, "->", newPrice);
        
        const subscribersRef = collection(db, "vehicles", vehicle.id, "price_alerts");
        const snap = await getDocs(subscribersRef);
        
        logger.log("Found subscribers: ", snap.size);
        
        if (!snap.empty) {
            const notificationsBatch: Promise<void>[] = [];
            const now = Timestamp.now();
            
            snap.forEach(subDoc => {
                const subData = subDoc.data();
                const subscriberId = subData.userId;
                
                // Don't notify the owner (current user)
                if (subscriberId && subscriberId !== user.uid) {
                    const notifRef = doc(collection(db, "users", subscriberId, "price_alert_notifications"));
                    notificationsBatch.push(setDoc(notifRef, {
                        type: "price_drop",
                        title: "¡Bajó de precio!",
                        message: `El ${vehicle.brand} ${vehicle.model} que te interesa bajó a ${currency} ${formatNumber(newPrice)}.`,
                        vehicleId: vehicle.id,
                        newPrice: `${currency} ${formatNumber(newPrice)}`,
                        brand: vehicle.brand,
                        model: vehicle.model,
                        vehicleData: {
                            brand: vehicle.brand,
                            model: vehicle.model,
                            price: newPrice,
                            currency: currency,
                            coverImage: vehicle.images?.cover || null
                        },
                        read: false,
                        createdAt: now
                    }));
                }
            });
            
            await Promise.all(notificationsBatch);
            logger.log("Notifications sent to", notificationsBatch.length, "users");
            return notificationsBatch.length;
        } else {
            logger.log("No subscribers found for price alert");
        }
    } catch (error: any) {
        console.error("Error sending price drop notifications", error);
    }
    return 0;
  };

  const handleQuickPriceUpdate = async (targetPrice: number) => {
    if (!vehicle) return;
    try {
        const ref = doc(db, "vehicles", vehicle.id);

        let riskUpdate: any = {};
        try {
          if (vehicle.brand && vehicle.model && vehicle.year) {
            const yearNum = Number(vehicle.year);
            if (!Number.isNaN(yearNum) && targetPrice > 0) {
              const currency = (vehicle.currency as "ARS" | "USD") || "ARS";
              const description = typeof vehicle.description === "string" ? vehicle.description : "";
              const coverImage =
                vehicle.images?.cover ||
                vehicle.coverImage ||
                "";
              const trustLevel = (vehicle.sellerTrustLevel as string) || profile?.trustLevel || "new";
              const userId = String(vehicle.userId || "");

              if (userId) {
                const now = new Date();
                const from = new Date(now.getTime() - 24 * 60 * 60 * 1000);

                const flags: string[] = [];
                let score = 0;

            try {
              const analysis = await analyzeMarketPrice(
                String(vehicle.brand),
                String(vehicle.model),
                yearNum,
                currency,
                vehicle.id
              );
              if (analysis.avg > 0) {
                if (targetPrice > analysis.max * 1.5) {
                  showAlert(
                    "Precio muy alto",
                    "El precio que cargaste está más de 50% por encima del valor de mercado estimado. Revisá el precio sugerido y ajustalo antes de guardar.",
                    "info"
                  );
                  return;
                }
                if (targetPrice < analysis.min * 0.6) {
                  flags.push("price_outlier");
                  score += 4;
                } else if (targetPrice > analysis.max * 1.5) {
                  flags.push("price_high_outlier");
                  score += 3;
                }
                const currentYear = now.getFullYear();
                if (yearNum >= currentYear && targetPrice < analysis.min * 0.8) {
                  flags.push("year_price_mismatch");
                  score += 2;
                }
              }
            } catch {}

                try {
                  const qRecent = query(
                    collection(db, "vehicles"),
                    where("userId", "==", userId),
                    where("createdAt", ">=", Timestamp.fromDate(from))
                  );
                  const snapRecent = await getDocs(qRecent);
                  if (snapRecent.docs.length >= 3 && trustLevel !== "verified") {
                    flags.push("new_user_mass");
                    score += 3;
                  }
                } catch {}

                if (description) {
                  const text = description.toLowerCase();
                  const hasPhone = /\d{8,}/.test(text);
                  const hasLink =
                    text.includes("http://") ||
                    text.includes("https://") ||
                    text.includes("www.") ||
                    text.includes(".com");
                  if (hasPhone || hasLink) {
                    flags.push("external_contact");
                    score += 2;
                  }
                }

                try {
                  if (coverImage) {
                    const qDup = query(
                      collection(db, "vehicles"),
                      where("userId", "==", userId),
                      where("images.cover", "==", coverImage)
                    );
                    const snapDup = await getDocs(qDup);
                    if (snapDup.docs.some((d) => d.id !== vehicle.id)) {
                      flags.push("duplicate_image");
                      score += 2;
                    }
                  }
                } catch {}

                riskUpdate = {
                  riskFlags: Array.from(new Set(flags)),
                  riskScore: score,
                };
              }
            }
          }
        } catch {}

        await updateDoc(ref, {
            price: targetPrice,
            updatedAt: serverTimestamp(),
            ...riskUpdate,
        });
        const oldPrice = Number(vehicle.price);
        const notified = targetPrice < oldPrice ? await sendPriceDropNotifications(targetPrice, oldPrice, vehicle.currency || "ARS") : 0;
        showAlert("Precio actualizado", ["Tu auto ya se ve con el precio nuevo.", notifiedText(notified)].filter(Boolean).join(" "), "success");
        setHideRecommendation(true); // Hide recommendation after applying
    } catch (e) {
        console.error("Error updating price", e);
        showAlert("Error", "No se pudo actualizar el precio.", "error");
    }
  };

  const notifiedText = (n: number) => (n > 0 ? `Le avisamos a ${n} ${n === 1 ? "persona que seguía" : "personas que seguían"} el precio.` : "");

  const handleSaveEdits = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await saveEdits();
    } catch (e) {
      console.error("[editar auto] guardar", e);
      showAlert("No se pudo guardar", "Revisá tu conexión y probá de nuevo.", "error");
    } finally {
      setSaving(false);
    }
  };

  async function saveEdits() {
    if (!vehicle) return;

    // Update catalog cities if needed
    if (editState.province && editState.city) {
      try {
        const provRef = doc(db, "catalog", "default", "provinces", editState.province);
        // setDoc with merge will create if not exists, or update merging fields
        // arrayUnion adds only if not present
        await setDoc(provRef, {
            name: editState.province,
            cities: arrayUnion(editState.city)
        }, { merge: true });
      } catch (e: any) {
        if (e.code === 'permission-denied') {
            logger.warn("Advertencia: No tienes permiso para actualizar el catálogo global de ciudades. (Esto requiere actualizar las reglas de seguridad en Firebase). El auto se actualizará igual.");
        } else {
            console.error("Error updating province cities:", e);
        }
      }
    }

    const ref = doc(db, "vehicles", vehicle.id);
    const priceNum = editState.price ? Number(editState.price) : null;
    
    const currentPrice = Number(vehicle.price);
    const priceChanged = priceNum && currentPrice && priceNum !== currentPrice;
    const currency = editState.currency || vehicle.currency || "ARS";

    const kmNum = editState.km ? Number(editState.km) : null;
    const airbagsNum = editState.airbags ? Number(editState.airbags) : null;
    const windowsAutoNum = editState.windowsAuto ? Number(editState.windowsAuto) : null;
    const featuresArr = String(editState.featuresText || "")
      .split(",")
      .map((x) => x.trim())
      .filter((x) => x.length > 0);

    let riskUpdate: any = {};
    try {
      const finalPrice = typeof priceNum === "number" && !Number.isNaN(priceNum) ? priceNum : null;
      const brand = vehicle.brand;
      const model = vehicle.model;
      const yearValue = vehicle.year;
            if (finalPrice && brand && model && yearValue) {
        const yearNum = Number(yearValue);
        if (!Number.isNaN(yearNum)) {
          const description = typeof editState.description === "string" && editState.description.length > 0
            ? editState.description
            : (typeof vehicle.description === "string" ? vehicle.description : "");
          const coverImage =
            editState.cover ||
            vehicle.images?.cover ||
            vehicle.coverImage ||
            "";
          const trustLevel = (vehicle.sellerTrustLevel as string) || profile?.trustLevel || "new";
          const userId = String(vehicle.userId || "");

          if (userId) {
            const now = new Date();
            const from = new Date(now.getTime() - 24 * 60 * 60 * 1000);

            const flags: string[] = [];
            let score = 0;

            try {
              const analysis = await analyzeMarketPrice(
                String(brand),
                String(model),
                yearNum,
                currency as "ARS" | "USD",
                vehicle.id
              );
              if (analysis.avg > 0) {
                if (priceChanged && finalPrice > analysis.max * 1.5) {
                  showAlert(
                    "Precio muy alto",
                    "El precio que cargaste está más de 50% por encima del valor de mercado estimado. Revisá el precio sugerido y ajustalo antes de guardar.",
                    "info"
                  );
                  return;
                }
                if (finalPrice < analysis.min * 0.6) {
                  flags.push("price_outlier");
                  score += 4;
                } else if (finalPrice > analysis.max * 1.5) {
                  flags.push("price_high_outlier");
                  score += 3;
                }
                const currentYear = now.getFullYear();
                if (yearNum >= currentYear && finalPrice < analysis.min * 0.8) {
                  flags.push("year_price_mismatch");
                  score += 2;
                }
              }
            } catch {}

            try {
              const qRecent = query(
                collection(db, "vehicles"),
                where("userId", "==", userId),
                where("createdAt", ">=", Timestamp.fromDate(from))
              );
              const snapRecent = await getDocs(qRecent);
              if (snapRecent.docs.length >= 3 && trustLevel !== "verified") {
                flags.push("new_user_mass");
                score += 3;
              }
            } catch {}

            if (description) {
              const text = description.toLowerCase();
              const hasPhone = /\d{8,}/.test(text);
              const hasLink =
                text.includes("http://") ||
                text.includes("https://") ||
                text.includes("www.") ||
                text.includes(".com");
              if (hasPhone || hasLink) {
                flags.push("external_contact");
                score += 2;
              }
            }

            try {
              if (coverImage) {
                const qDup = query(
                  collection(db, "vehicles"),
                  where("userId", "==", userId),
                  where("images.cover", "==", coverImage)
                );
                const snapDup = await getDocs(qDup);
                if (snapDup.docs.some((d) => d.id !== vehicle.id)) {
                  flags.push("duplicate_image");
                  score += 2;
                }
              }
            } catch {}

            riskUpdate = {
              riskFlags: Array.from(new Set(flags)),
              riskScore: score,
            };
          }
        }
      }
    } catch {}

    const statusUpdate: any = {};
    if (vehicle.status === "rejected") {
      statusUpdate.status = "pending_review";
      statusUpdate.published = false;
      statusUpdate.rejectionReason = null;
      statusUpdate.rejectedAt = null;
    }

    await updateDoc(ref, {
      price: priceNum,
      km: kmNum,
      fuelType: editState.fuelType || null,
      gearbox: editState.gearbox || null,
      currency: editState.currency || vehicle.currency || "ARS",
      location: {
        city: editState.city || null,
        province: editState.province || null,
      },
      description: editState.description || null,
      features: featuresArr.length ? featuresArr : [],
      airbags: airbagsNum,
      windowsAuto: windowsAutoNum,
      wheelType: editState.wheelType || null,
      engine: editState.engine || null,
      acceptsFinancing: !!editState.acceptsFinancing,
      financing: toFinancing(editState, priceNum || 0),
      // History booleans
      singleOwner: !!editState.singleOwner,
      serviceRecords: !!editState.serviceRecords,
      vtvValid: !!editState.vtvValid,
      papersUpToDate: !!editState.papersUpToDate,
      warranty: !!editState.warranty,
      transferibleOnline: !!editState.transferibleOnline,
      // New fields
      sellingReason: editState.sellingReason || null,
      negotiablePrice: !!editState.negotiablePrice,
      immediateDelivery: !!editState.immediateDelivery,
      "flags.tradeIn": !!editState.acceptsTradeIn,
      acceptsTradeIn: !!editState.acceptsTradeIn,
      tradeInWanted: editState.acceptsTradeIn ? (String(editState.tradeInWanted || "").trim() || null) : null,
      video: editState.video || null,
      images: {
          cover: editState.cover || null,
          gallery: editState.gallery || []
      },
      updatedAt: serverTimestamp(),
      ...(priceChanged ? {
        priceHistory: arrayUnion({ price: priceNum, currency: editState.currency || vehicle.currency || "ARS", changedAt: Timestamp.now() }),
      } : {}),
      ...riskUpdate,
      ...statusUpdate,
    });
    const notified = priceNum && currentPrice && priceNum < currentPrice ? await sendPriceDropNotifications(priceNum, currentPrice, currency) : 0;
    if (vehicle.status === "rejected") showAlert("Lo mandamos a revisar", "Te avisamos cuando esté publicado.", "success", closeEditor);
    else showAlert("Listo", ["Guardamos tus cambios.", notifiedText(notified)].filter(Boolean).join(" "), "success", closeEditor);
  }

  // --- Contenidos de cada pestaña ---

  const handlePriceAlertToggle = async () => {
    if (!user) {
        showAlert("Inicia sesión", "Debes estar logueado para suscribirte a alertas.", "info", () => router.push("/login"));
        return;
    }
    if (alertLoading) return;

    setAlertLoading(true);
    try {
        const vehicleId = Array.isArray(id) ? id[0] : id;
        logger.log("Toggling alert for vehicle:", vehicleId, "User:", user.uid);
        
        const ref = doc(db, "vehicles", vehicleId, "price_alerts", user.uid);
        const userAlertRef = doc(db, "users", user.uid, "price_alerts", vehicleId);

        if (subscribed) {
            logger.log("Removing alert...");
            await deleteDoc(ref);
            await deleteDoc(userAlertRef);
        } else {
            logger.log("Adding alert...");
            const alertData = {
                userId: user.uid,
                initialPrice: vehicle?.price || 0,
                createdAt: serverTimestamp()
            };
            await setDoc(ref, alertData);
            // Denormalize data for "My Alerts" screen
            await setDoc(userAlertRef, {
                ...alertData,
                vehicleId,
                brand: vehicle?.brand || "",
                model: vehicle?.model || "",
                year: vehicle?.year || "",
                coverImage: vehicle?.images?.cover || vehicle?.coverImage || null,
                currency: vehicle?.currency || "$",
                currentPrice: vehicle?.price || 0
            });
            
            // Auto-like when subscribing to price alert
            if (vehicle && !favoriteIds.includes(vehicle.id)) {
                 await toggleFavorite();
            }

            logger.log("Alert added successfully");
            showAlert("¡Listo!", "Te avisaremos si este auto baja de precio.", "success");
        }
    } catch (error) {
        console.error("Error toggling price alert", error);
        showAlert("Error", "No se pudo actualizar la alerta.", "error");
    } finally {
        setAlertLoading(false);
    }
  };

  const handleDeleteVehicle = () => {
    showAlert(
      "Eliminar publicación",
      "¿Estás seguro de que querés eliminar esta publicación? Esta acción no se puede deshacer.",
      "warning",
      async () => {
        if (!vehicle?.id) return;
        try {
          setLoading(true);

          // Delete video if exists
          if (vehicle.video) {
              try {
                  const videoRef = ref(storage, vehicle.video);
                  await deleteObject(videoRef);
              } catch (e) {
                  console.error("Error deleting video file:", e);
                  // Continue with vehicle deletion anyway
              }
          }

          const docRef = doc(db, "vehicles", vehicle.id);
          await updateDoc(docRef, {
            status: "deleted",
            // Sin esto el auto queda con published:true y sigue apareciendo
            // en la web (marketplace filtra por published, no por status).
            published: false,
            isFeatured: false,
            updatedAt: serverTimestamp()
          });
          showAlert("Eliminado", "La publicación ha sido eliminada.", "success", () => {
            router.replace("/(tabs)/mycars");
          });
        } catch (error) {
          console.error("Error deleting vehicle:", error);
          showAlert("Error", "No se pudo eliminar la publicación.", "error");
          setLoading(false);
        }
      },
      true,
      () => {},
      "Eliminar",
      "Cancelar"
    );
  };

  const handleGeneratePDF = async () => {
    if (!vehicle) return;
    
    // Check if user is owner (redundant if button is hidden, but good for safety)
    if (!user || user.uid !== vehicle.userId) {
        return;
    }

    // Check Plan Access for PDF export
    const hasAccess = profile?.role === 'admin' || canExportPDF(profile?.plan || "");

    if (!hasAccess) {
        showAlert(
            "Función Premium",
            "Generar la ficha PDF con QR es exclusivo para planes Pro Plus o superiores. ¡Mejorá tu plan para acceder!",
            "info",
            () => router.push("/(screens)/subscribe"), // Redirect to subscribe
            true,
            () => {},
            "Ver Planes",
            "Cancelar"
        );
        return;
    }
    
    // Generar PDF con QR para imprimir
    try {
        const qrData = `https://matchcars.app/car/${vehicle.id}`;
        // Use a reliable QR code API
        const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(qrData)}`;

        const html = `
          <html>
            <head>
              <meta charset="utf-8" />
              <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, minimum-scale=1.0, user-scalable=no" />
              <style>
                @page { margin: 0; size: A4; }
                body { 
                    font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; 
                    padding: 20px; 
                    text-align: center; 
                    background-color: #fff;
                    margin: 0;
                    box-sizing: border-box;
                    width: 100%;
                    height: 100%;
                }
                .container {
                    max-width: 700px;
                    margin: 0 auto;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: center;
                    height: 100vh;
                }
                .header { margin-bottom: 15px; }
                .logo { font-size: 20px; font-weight: bold; color: #EA580C; margin-bottom: 5px; }
                .title { font-size: 26px; font-weight: bold; color: #333; margin: 5px 0; }
                .price { font-size: 36px; font-weight: bold; color: #EA580C; margin: 10px 0; }
                .image-container { 
                    width: 100%; 
                    max-width: 500px;
                    height: 300px; 
                    margin-bottom: 20px; 
                    border-radius: 16px; 
                    overflow: hidden;
                    box-shadow: 0 4px 12px rgba(0,0,0,0.1);
                }
                .image-container img {
                    width: 100%;
                    height: 100%;
                    object-fit: cover;
                }
                .specs { 
                    display: flex; 
                    justify-content: space-around; 
                    width: 100%;
                    max-width: 600px;
                    margin-bottom: 30px; 
                    padding: 15px; 
                    background-color: #f8f8f8; 
                    border-radius: 12px; 
                }
                .spec-item { text-align: center; }
                .spec-value { font-size: 20px; font-weight: bold; color: #333; }
                .spec-label { font-size: 12px; color: #666; text-transform: uppercase; margin-top: 5px; }
                .qr-section { 
                    margin-top: 20px; 
                    padding-top: 20px; 
                    border-top: 2px dashed #ddd; 
                    width: 100%;
                    max-width: 500px;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                }
                .qr-code { width: 150px; height: 150px; margin-bottom: 10px; }
                .cta { font-size: 18px; font-weight: bold; color: #333; margin-bottom: 5px; }
                .footer { margin-top: 20px; color: #999; font-size: 12px; }
              </style>
            </head>
            <body>
              <div class="container">
                  <div class="logo">MatchCars</div>
                  <div class="header">
                    <div class="title">${vehicle.brand} ${vehicle.model} ${vehicle.year}</div>
                    ${vehicle.publicationCode ? `<div style="color:#999;font-size:14px;">Publicación #${vehicle.publicationCode}</div>` : ""}
                    <div class="price">${vehicle.currency} ${Number(vehicle.price).toLocaleString("es-AR")}</div>
                  </div>
                  
                  <div class="image-container">
                    <img src="${vehicle.images?.cover || vehicle.coverImage || vehicle.cover || "https://placehold.co/600x400?text=Sin+Foto"}" alt="Auto" />
                  </div>
                  
                  <div class="specs">
                    <div class="spec-item">
                      <div class="spec-value">${vehicle.km?.toLocaleString("es-AR") || "0"}</div>
                      <div class="spec-label">Kilómetros</div>
                    </div>
                    <div class="spec-item">
                      <div class="spec-value">${vehicle.year}</div>
                      <div class="spec-label">Año</div>
                    </div>
                    <div class="spec-item">
                      <div class="spec-value">${vehicle.fuelType || vehicle.fuel || "-"}</div>
                      <div class="spec-label">Combustible</div>
                    </div>
                  </div>

                  <div class="qr-section">
                    <img src="${qrUrl}" class="qr-code" />
                    <div class="cta">¡Escaneá para ver más fotos y detalles!</div>
                    <div class="footer">Publicado en MatchCars App</div>
                  </div>
              </div>
            </body>
          </html>
        `;

        const { uri } = await Print.printToFileAsync({ html });
        await Sharing.shareAsync(uri, { UTI: '.pdf', mimeType: 'application/pdf' });
    } catch (error) {
        console.error("PDF Error:", error);
        showAlert("Error", "No se pudo generar el PDF.", "error");
    }
  };

  const handleShare = async () => {
    if (!vehicle) return;
    
    // Generamos el link con el esquema personalizado (matchcars://car/ID)
    // Esto permitirá abrir la app directamente si se tiene instalada.
    
    // Link Web Universal (https://matchcars.app/car/ID)
    // Al tener configurado Universal Links, este link abrirá la app si está instalada,
    // o llevará a la landing page si no lo está.
    const webLink = `https://matchcars.app/car/${vehicle.id}`;
    
    const headline = displayTitle;
    const downloadLinks = `\n\n📲 Android: https://play.google.com/store/apps/details?id=com.matchcars.app\n🍏 iOS: https://apps.apple.com/app/id6757968664`;
    const message = `¡Mirá este auto en MatchCars!\n\n${headline}\n${priceText}\n\nVer publicación: ${webLink}`;

    try {
      if (Platform.OS === 'ios') {
        await Share.share({
          message: message + downloadLinks,
          url: webLink
        });
      } else {
        await Share.share({
          message: `${message}${downloadLinks}`,
          title: 'MatchCars',
        });
      }
    } catch {
    }
  };

  const canEdit = editing && (isOwner || profile?.role === "admin" || profile?.role === "moderator");
  const priceRecommendation =
    isOwner && showMetrics && !isSold && !hideRecommendation && effectiveAvg > 0 && Number(vehicle.price) > effectiveAvg ? (
      <PriceRecommendation
        currentPrice={Number(vehicle.price)}
        avgPrice={effectiveAvg}
        currency={vehicle.currency || "ARS"}
        onLowerPrice={handleQuickPriceUpdate}
        onIgnore={() => setHideRecommendation(true)}
      />
    ) : null;

  return (
    <>
      <Head>
        <title>{pageTitle}</title>
        <meta name="description" content={pageDescription} />
        <link rel="canonical" href={`https://matchcars.app/car/${normalizedId}`} />
        {vehicleStructuredData && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify(vehicleStructuredData),
            }}
          />
        )}
      </Head>
    <SafeAreaView style={[styles.container, { paddingHorizontal: 0 }]} edges={canEdit ? ["top"] : ["left", "right"]}>
      <WebContainer>
      {canEdit ? (
        <CarEditForm
          vehicle={vehicle}
          form={editState}
          onChange={patchEdit}
          initialTab={tab === "fotos" || tab === "video" ? "fotos" : tab === "ficha" ? "datos" : "precio"}
          cities={citiesList}
          market={priceSuggestion}
          uploading={uploading}
          saving={saving}
          dirty={dirty}
          onPickImage={handlePickImage}
          onRemoveImage={(index) => patchEdit({ gallery: editState.gallery.filter((_, i) => i !== index) })}
          onPickVideo={handlePickVideo}
          onRemoveVideo={() => patchEdit({ video: "" })}
          onDelete={handleDeleteVehicle}
          onSave={handleSaveEdits}
          onBack={handleGoBack}
        />
      ) : (
        <CarDetailView
          key={vehicle.id}
          vehicle={vehicle}
          media={heroItems}
          width={detailWidth}
          owner={ownerProfile}
          similar={similarVehicles}
          isOwner={isOwner}
          signedIn={!!user}
          canReactivate={isOwner || profile?.role === "admin" || profile?.role === "moderator"}
          canSeeMetrics={!!showMetrics}
          market={priceSuggestion}
          match={profile?.buyerPreferences && !isOwner ? calcMatchScore(vehicle, profile.buyerPreferences) : null}
          offer={activeOffer}
          liked={favoriteIds.includes(vehicle.id)}
          alertOn={subscribed}
          alertLoading={alertLoading}
          recommendation={priceRecommendation}
          showProHint={profile?.plan === "free"}
          onBack={handleGoBack}
          // Cierra de una todas las fichas abiertas, no de a una.
          onHome={() => router.dismissTo("/(tabs)")}
          onShare={() => setShareSheetVisible(true)}
          onLike={toggleFavorite}
          onAlert={handlePriceAlertToggle}
          onMessage={handleContact}
          onOffer={() => setOfferModalVisible(true)}
          onCancelDeal={() => showAlert(
            "Cancelar acuerdo",
            "¿Estás seguro? Esto retirará la oferta y podrás volver a negociar.",
            "warning",
            handleWithdrawOffer,
            true, undefined, "Sí, cancelar", "No"
          )}
          onReactivate={handleReactivate}
          onEdit={startEditing}
          onPdf={handleGeneratePDF}
          onOpenMedia={(index) => { setViewerIndex(index); setViewerVisible(true); }}
        />
      )}
      </WebContainer>

      {loading && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.3)', alignItems: 'center', justifyContent: 'center' }]}>
            <ActivityIndicator size="large" color={theme.accent} />
        </View>
      )}

      <Modal visible={viewerVisible} transparent={true} animationType="fade" onRequestClose={() => setViewerVisible(false)}>
          <View style={{ flex: 1, backgroundColor: "#000", justifyContent: "center" }}>
              <ScrollView
                  ref={viewerScrollRef}
                  horizontal
                  pagingEnabled
                  showsHorizontalScrollIndicator={false}
                  contentOffset={{ x: viewerIndex * Dimensions.get("window").width, y: 0 }}
                  onMomentumScrollEnd={(e) => {
                      const idx = Math.round(e.nativeEvent.contentOffset.x / Dimensions.get("window").width);
                      setViewerIndex(idx);
                  }}
              >
                  {heroItems.map((item, idx) => (
                      <View key={idx} style={{ width: Dimensions.get("window").width, height: Dimensions.get("window").height, justifyContent: "center", alignItems: "center" }}>
                           {item.type === 'video' ? (
                               <View style={{ width: Dimensions.get("window").width, height: Dimensions.get("window").height, justifyContent: "center" }}>
                                   <ReplayableVideo
                                       uri={item.uri}
                                       style={{ width: '100%', height: '100%' }}
                                       useNativeControls
                                       resizeMode={ResizeMode.CONTAIN}
                                       shouldPlay={viewerIndex === idx}
                                       isMuted={true}
                                   />
                               </View>
                           ) : (
                               <ScrollView
                                  minimumZoomScale={1}
                                  maximumZoomScale={3}
                                  showsHorizontalScrollIndicator={false}
                                  showsVerticalScrollIndicator={false}
                                  contentContainerStyle={{ flex: 1, justifyContent: 'center' }}
                               >
                                  <Image 
                                      source={{ uri: getOptimizedImageUrl(item.uri, FULL_IMAGE) }} 
                                      style={{ width: Dimensions.get("window").width, height: Dimensions.get("window").height * 0.8, resizeMode: "contain" }} 
                                  />
                               </ScrollView>
                           )}
                      </View>
                  ))}
              </ScrollView>
              
              <TouchableOpacity
                  style={{ position: "absolute", top: 40, right: 20, zIndex: 999, elevation: 10, padding: 8, backgroundColor: "rgba(0,0,0,0.5)", borderRadius: 20 }}
                  onPress={() => setViewerVisible(false)}
              >
                  <Ionicons name="close" size={24} color="#FFF" />
              </TouchableOpacity>

              {Platform.OS === 'web' && heroItems.length > 1 && (
                  <>
                      {viewerIndex > 0 && (
                          <TouchableOpacity
                              activeOpacity={0.8}
                              accessibilityLabel="Foto anterior"
                              onPress={() => {
                                  const newIndex = Math.max(0, viewerIndex - 1);
                                  viewerScrollRef.current?.scrollTo({ x: newIndex * Dimensions.get("window").width, y: 0, animated: true });
                                  setViewerIndex(newIndex);
                              }}
                              style={{ position: "absolute", left: 20, top: Dimensions.get("window").height / 2 - 22, width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center", zIndex: 999, elevation: 10 }}
                          >
                              <Ionicons name="chevron-back" size={26} color="#FFF" />
                          </TouchableOpacity>
                      )}
                      {viewerIndex < heroItems.length - 1 && (
                          <TouchableOpacity
                              activeOpacity={0.8}
                              accessibilityLabel="Foto siguiente"
                              onPress={() => {
                                  const newIndex = Math.min(heroItems.length - 1, viewerIndex + 1);
                                  viewerScrollRef.current?.scrollTo({ x: newIndex * Dimensions.get("window").width, y: 0, animated: true });
                                  setViewerIndex(newIndex);
                              }}
                              style={{ position: "absolute", right: 20, top: Dimensions.get("window").height / 2 - 22, width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center", zIndex: 999, elevation: 10 }}
                          >
                              <Ionicons name="chevron-forward" size={26} color="#FFF" />
                          </TouchableOpacity>
                      )}
                  </>
              )}

              <View style={{ position: "absolute", bottom: 40, alignSelf: "center", backgroundColor: "rgba(0,0,0,0.5)", paddingHorizontal: 16, paddingVertical: 8, borderRadius: 16, zIndex: 999, elevation: 10 }}>
                  <Text style={{ color: "#FFF", fontWeight: "bold", fontSize: 16 }}>{viewerIndex + 1} / {heroItems.length}</Text>
              </View>
          </View>
      </Modal>

      <CustomAlert
        visible={alertConfig.visible}
        title={alertConfig.title}
        message={alertConfig.message}
        type={alertConfig.type}
        onClose={alertConfig.onClose}
        showCancel={alertConfig.showCancel}
        onCancel={alertConfig.onCancel}
        confirmText={alertConfig.confirmText}
        cancelText={alertConfig.cancelText}
        options={alertConfig.options}
      />

      {offerModalVisible && <OfferSheet vehicle={vehicle} onSend={handleSubmitOffer} onClose={() => setOfferModalVisible(false)} />}

      <ShareSheet
        visible={shareSheetVisible}
        onClose={() => setShareSheetVisible(false)}
        url={`https://matchcars.app/car/${vehicle?.id ?? normalizedId}`}
        title={`${displayTitle} · ${priceText}`}
        theme={theme}
        analyticsId={vehicle?.id ?? normalizedId}
        shareCardData={{
          agencyName: vehicle?.userName || ownerProfile?.initials || "Publicación",
          logoUrl: ownerProfile?.photoURL || null,
          city: vehicle?.location?.city || vehicle?.city,
          province: vehicle?.location?.province || vehicle?.province,
          rating: ownerProfile?.sellerRating ?? vehicle?.sellerRating ?? null,
          reviewCount: ownerProfile?.sellerReviewCount ?? vehicle?.sellerReviewCount ?? 0,
          vehicles: [
            {
              id: vehicle?.id ?? normalizedId,
              brand: vehicle?.brand,
              model: vehicle?.model,
              price: vehicle?.price,
              currency: vehicle?.currency,
              coverImage: vehicle?.images?.cover || vehicle?.coverImage || vehicle?.cover,
            },
          ],
        }}
      />
    </SafeAreaView>
    </>
  );
}

function createStyles(theme: Theme) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.background,
      paddingHorizontal: 12,
    },
    loadingContainer: {
      flex: 1,
      backgroundColor: theme.background,
      alignItems: "center",
      justifyContent: "center",
    },
    loadingText: {
      marginTop: 8,
      color: theme.text,
    },
    errorText: {
      color: theme.error,
      fontSize: 16,
      marginBottom: 16,
      textAlign: "center",
    },
    backPill: {
      paddingVertical: 6,
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: theme.card,
    },
    backPillText: {
      color: theme.primary,
      fontWeight: "600",
    },
    homePill: {
      paddingVertical: 6,
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: theme.card,
    },
    homePillText: {
      color: theme.text,
      fontWeight: "600",
    },
  });
}
