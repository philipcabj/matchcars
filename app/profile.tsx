// app/profile.tsx
import { CustomAlert } from "@/components/CustomAlert";
import { DownloadAppBanner } from "@/components/DownloadAppBanner";
import { Header } from "@/components/Header";
import { openOnboarding } from "@/components/Onboarding";
import { Avatar } from "@/components/ui/Avatar";
import { LoginPrompt } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { SwitchTrack } from "@/components/ui/SwitchTrack";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { db, storage } from "@/lib/firebase";
import { logger } from "@/lib/logger";
import { money } from "@/lib/money";
import { sendPushNotification } from "@/lib/notifications";
import { canAccessCRM, getMaxCars, isDealerPlan } from "@/lib/planChecks";
import { fetchDealerReportData, generateCSV, generatePDF, shareFile } from "@/lib/reporting";
import { submitSellerRating } from "@/lib/ratings";
import { Ionicons } from "@expo/vector-icons";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useFocusEffect, useRouter } from "expo-router";
import { collection, doc, documentId, getDoc, getDocs, query, runTransaction, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Text } from "@/components/ui/Text";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

export default function ProfileScreen() {
  const { theme, themeName, setThemeName } = useTheme();
  const { user, profile, deleteAccount, logout } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [dealerStats, setDealerStats] = useState({ cars: 0, views: 0, likes: 0 });
  const [leadStats, setLeadStats] = useState({
    total: 0,
    nuevo: 0,
    negociacion: 0,
    vendido: 0,
    perdido: 0,
  });
  const [purchases, setPurchases] = useState<any[]>([]);
  const [sales, setSales] = useState<any[]>([]); // New: Sales State
  const [loadingTransactions, setLoadingTransactions] = useState(false);
  const [activeTab, setActiveTab] = useState<"purchases" | "sales">("purchases"); // New: Tab State
  const [uploadingImage, setUploadingImage] = useState(false);
  const [reportLoading, setReportLoading] = useState(false);
  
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

  
  // Rating State
  const [ratingModalVisible, setRatingModalVisible] = useState(false);
  const [selectedPurchase, setSelectedPurchase] = useState<any>(null);
  const [rating, setRating] = useState(0);
  const [review, setReview] = useState("");
  const [submittingRating, setSubmittingRating] = useState(false);
  const [ratingFailed, setRatingFailed] = useState(false);

  const userPlan = profile?.plan;
  useEffect(() => {
    if (user && userPlan && isDealerPlan(userPlan)) {
      const fetchStats = async () => {
        try {
          const vehiclesQuery = query(
            collection(db, "vehicles"),
            where("userId", "==", user.uid)
          );
          const leadsQuery = query(
            collection(db, "leads"),
            where("sellerId", "==", user.uid)
          );

          const [vehiclesSnap, leadsSnap]: any = await Promise.all([
            getDocs(vehiclesQuery),
            getDocs(leadsQuery),
          ]);

          let totalViews = 0;
          let totalLikes = 0;
          const vehicleDocs: any[] = vehiclesSnap?.docs ?? [];
          for (const d of vehicleDocs) {
            const data = d.data();
            totalViews += data.views || 0;
            totalLikes += data.likedBy?.length || 0;
          }
          setDealerStats({
            cars: vehicleDocs.length,
            views: totalViews,
            likes: totalLikes,
          });

          const leadDocs: any[] = leadsSnap?.docs ?? [];
          const stats = {
            total: leadDocs.length,
            nuevo: 0,
            negociacion: 0,
            vendido: 0,
            perdido: 0,
          };
          for (const d of leadDocs) {
            const data: any = d.data();
            if (data.status === "new") stats.nuevo += 1;
            else if (data.status === "negotiation") stats.negociacion += 1;
            else if (data.status === "won") stats.vendido += 1;
            else if (data.status === "lost") stats.perdido += 1;
          }
          setLeadStats(stats);
        } catch (e) {
          logger.log("Error fetching dealer stats", e);
        }
      };
      fetchStats();
    }
  }, [user, userPlan]);

  const fetchTransactions = useCallback(async () => {
    setLoadingTransactions(true);

    let pendingPurchases: any[] = [];
    let pendingSales: any[] = [];

    try {
        if (!user?.uid) {
            setLoadingTransactions(false);
            return;
        }

        // Fetch Purchases and Sales in parallel, handling errors independently
        const [purchasesResult, salesResult] = await Promise.allSettled([
            getDocs(query(collection(db, "sales"), where("buyerId", "==", user.uid))),
            getDocs(query(collection(db, "sales"), where("sellerId", "==", user.uid)))
        ]);

        // Process Purchases
        if (purchasesResult.status === "fulfilled" && purchasesResult.value) {
            const snapPurchases: any = purchasesResult.value;
            const docsPurchases: any[] = snapPurchases?.docs ?? [];
            logger.log("DEBUG: Purchases query success, docs found:", docsPurchases.length);
            
            const purchaseItems: any[] = [];
            const missingSellerIds = new Set<string>();

            for (const d of docsPurchases) {
              const data = d.data();
              const nameIsId =
                data.sellerName &&
                /^[a-zA-Z0-9]{20,}$/.test(data.sellerName) &&
                !data.sellerName.includes(" ");
              
              if ((!data.sellerName || nameIsId) && data.sellerId) {
                missingSellerIds.add(data.sellerId);
              }
              purchaseItems.push({ id: d.id, ...data });
            }

            // Fetch missing seller names
            if (missingSellerIds.size > 0) {
                logger.log("DEBUG: Fetching missing seller names for IDs:", Array.from(missingSellerIds));
                try {
                    const sellerPromises = Array.from(missingSellerIds).map(id => getDoc(doc(db, "users", id)));
                    const sellerSnaps = await Promise.all(sellerPromises);
                    const sellerMap = new Map<string, string>();
                    
                    const snapsArr: any[] = Array.isArray(sellerSnaps) ? sellerSnaps : [];
                    for (const s of snapsArr) {
                      if (s && typeof s.exists === "function" && s.exists()) {
                        const u = s.data();
                        const name =
                          `${u.firstName || ""} ${u.lastName || ""}`.trim() ||
                          u.displayName ||
                          "Vendedor";
                        sellerMap.set(s.id, name);
                      }
                    }

                    // Update items with fetched names
                    for (const item of purchaseItems) {
                        const nameIsId =
                          item.sellerName &&
                          /^[a-zA-Z0-9]{20,}$/.test(item.sellerName) &&
                          !item.sellerName.includes(" ");
                        if ((!item.sellerName || nameIsId) && item.sellerId && sellerMap.has(item.sellerId)) {
                            item.sellerName = sellerMap.get(item.sellerId);
                        }
                    }
                } catch (err) {
                    logger.log("Error fetching seller details:", err);
                }
            }

            // Dedup por vehicleId — igual que ventas
            pendingPurchases = Object.values(
              purchaseItems.reduce((acc: Record<string, any>, item: any) => {
                const vid = item.vehicleId ?? item.id;
                const existing = acc[vid];
                if (!existing || (item.soldAt?.seconds ?? 0) > (existing.soldAt?.seconds ?? 0)) acc[vid] = item;
                return acc;
              }, {})
            ) as any[];
        }

        // Process Sales
        if (salesResult.status === "fulfilled" && salesResult.value) {
            const snapSales: any = salesResult.value;
            const docsSales: any[] = snapSales?.docs ?? [];
            logger.log("DEBUG: Sales query success, docs found:", docsSales.length);
            
            const saleItems: any[] = [];
            const missingBuyerIds = new Set<string>();

            for (const d of docsSales) {
              const data = d.data();
              const nameIsId =
                data.buyerName &&
                /^[a-zA-Z0-9]{20,}$/.test(data.buyerName) &&
                !data.buyerName.includes(" ");
              const nameIsEmail = data.buyerName && data.buyerName.includes("@");
              
              if ((!data.buyerName || nameIsId || nameIsEmail) && data.buyerId) {
                missingBuyerIds.add(data.buyerId);
              }
              saleItems.push({ id: d.id, ...data });
            }

            // Fetch missing buyer names
            if (missingBuyerIds.size > 0) {
                 try {
                    const buyerPromises = Array.from(missingBuyerIds).map(id => getDoc(doc(db, "users", id)));
                    const buyerSnaps = await Promise.all(buyerPromises);
                    const buyerMap = new Map<string, string>();
                    
                    const buyersArr: any[] = Array.isArray(buyerSnaps) ? buyerSnaps : [];
                    for (const s of buyersArr) {
                      if (s && typeof s.exists === "function" && s.exists()) {
                        const u = s.data();
                        const name =
                          (u.firstName && u.lastName)
                            ? `${u.firstName} ${u.lastName}`.trim()
                            : (u.firstName || u.displayName || "Comprador");
                        buyerMap.set(s.id, name);
                      }
                    }

                    // Update items with fetched names
                    for (const item of saleItems) {
                        const nameIsId =
                          item.buyerName &&
                          /^[a-zA-Z0-9]{20,}$/.test(item.buyerName) &&
                          !item.buyerName.includes(" ");
                        const nameIsEmail = item.buyerName && item.buyerName.includes("@");
                        
                        if ((!item.buyerName || nameIsId || nameIsEmail) && item.buyerId && buyerMap.has(item.buyerId)) {
                            item.buyerName = buyerMap.get(item.buyerId);
                        }
                    }
                } catch (err) {
                    logger.log("Error fetching buyer details:", err);
                }
            }

            // Deduplicar por vehicleId — si hay múltiples ventas del mismo auto, mostrar solo la más reciente
            const dedupedSales = Object.values(
              saleItems.reduce((acc: Record<string, any>, item: any) => {
                const vid = item.vehicleId ?? item.id;
                const existing = acc[vid];
                if (!existing || (item.soldAt?.seconds ?? 0) > (existing.soldAt?.seconds ?? 0)) {
                  acc[vid] = item;
                }
                return acc;
              }, {})
            ) as any[];
            pendingSales = dedupedSales;
        }

        // Filter out transactions whose vehicle is no longer sold (e.g. reactivated)
        const allVehicleIds = [
          ...new Set([
            ...pendingPurchases.map((i: any) => i.vehicleId).filter(Boolean),
            ...pendingSales.map((i: any) => i.vehicleId).filter(Boolean),
          ]),
        ];

        if (allVehicleIds.length > 0) {
          const vehicleStatuses = new Map<string, string>();
          for (let i = 0; i < allVehicleIds.length; i += 30) {
            try {
              const chunk = allVehicleIds.slice(i, i + 30);
              const vSnap = await getDocs(
                query(collection(db, "vehicles"), where(documentId(), "in", chunk))
              );
              vSnap.forEach((d) => vehicleStatuses.set(d.id, d.data().status));
            } catch { /* silent — show all if lookup fails */ }
          }
          if (vehicleStatuses.size > 0) {
            // "reserved" = venta ya cerrada, esperando que el comprador
            // confirme la recepción — sigue siendo una venta válida, no
            // una reactivación del auto (eso sería "available" de nuevo).
            const isFinalized = (vid: string) => {
              const s = vehicleStatuses.get(vid);
              return s === "sold" || s === "reserved";
            };
            pendingPurchases = pendingPurchases.filter((i: any) => isFinalized(i.vehicleId));
            pendingSales = pendingSales.filter((i: any) => isFinalized(i.vehicleId));
          }
        }

        setPurchases(pendingPurchases);
        setSales(pendingSales);

    } catch (e: any) {
        logger.log("DEBUG: General Error details:", e);
    } finally {
        setLoadingTransactions(false);
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      if (user) fetchTransactions();
    }, [user, fetchTransactions])
  );

  const [confirmingReceiptId, setConfirmingReceiptId] = useState<string | null>(null);

  // Cierra el paso "confirmar recepción" para compras que vienen de una
  // venta cerrada desde el portal/CRM (sin un chat con oferta de por
  // medio, ver mark-vehicle-sold.ts) — antes solo existía este paso dentro
  // del chat, así que si el comprador y el vendedor nunca chatearon en la
  // app, el comprador no tenía ningún lugar donde confirmar ni calificar.
  const handleConfirmReceipt = async (purchase: any) => {
    if (!purchase.vehicleId || !user?.uid || confirmingReceiptId) return;
    setConfirmingReceiptId(purchase.id);
    try {
      const vehicleRef = doc(db, "vehicles", purchase.vehicleId);
      const saleRef = doc(db, "sales", purchase.vehicleId);
      await runTransaction(db, async (t) => {
        t.update(vehicleRef, { status: "sold" });
        t.update(saleRef, { confirmedByBuyer: true, confirmedAt: serverTimestamp() });
      });
      setPurchases((prev) =>
        prev.map((p) => (p.id === purchase.id ? { ...p, confirmedByBuyer: true } : p))
      );
      showAlert("¡Gracias!", "Venta confirmada. Ahora podés calificar al vendedor.", "success");
      if (purchase.sellerId) {
        const carModel = `${purchase.vehicleSnapshot?.brand ?? ""} ${purchase.vehicleSnapshot?.model ?? ""}`.trim();
        try {
          const sellerSnap = await getDoc(doc(db, "users", purchase.sellerId));
          const sellerPushToken = sellerSnap.data()?.pushToken;
          if (sellerPushToken) {
            sendPushNotification(sellerPushToken, "¡Venta confirmada!", `El comprador confirmó la recepción de ${carModel}.`, {});
          }
        } catch {}
      }
    } catch (err: any) {
      showAlert("Error", err?.message ?? "No se pudo confirmar.", "error");
    } finally {
      setConfirmingReceiptId(null);
    }
  };

  const openRatingModal = (purchase: any) => {
    setSelectedPurchase(purchase);
    setRating(0);
    setRatingFailed(false);
    setReview("");
    setRatingModalVisible(true);
  };

  const submitRating = async () => {
    if (!selectedPurchase || !user) return;
    setSubmittingRating(true);
    setRatingFailed(false);
    try {
        // Escribe en sales/{vehicleId} (canónico, así el chat lo ve igual),
        // en `reviews`, y recalcula sellerRating/sellerReviewCount — ver
        // lib/ratings.ts, mismo camino que usa la calificación desde el chat
        // justo después de confirmar la entrega.
        const canonicalSaleId = selectedPurchase.vehicleId || selectedPurchase.id;
        await submitSellerRating({
          vehicleId: canonicalSaleId,
          sellerId: selectedPurchase.sellerId,
          reviewerId: user.uid,
          reviewerName: (profile as any)?.displayName || (profile as any)?.firstName
            ? `${(profile as any)?.firstName ?? ""} ${(profile as any)?.lastName ?? ""}`.trim()
            : user.displayName || "Anónimo",
          reviewerPhotoUrl: (profile as any)?.photoURL || user.photoURL || null,
          vehicleBrand: selectedPurchase.vehicleBrand || null,
          vehicleModel: selectedPurchase.vehicleModel || null,
          score: rating,
          comment: review,
        });

        // Update local state — match on vehicleId so dedup'd item gets updated
        const canonicalId = selectedPurchase.vehicleId || selectedPurchase.id;
        setPurchases(prev => prev.map(p =>
          (p.vehicleId === canonicalId || p.id === selectedPurchase.id)
            ? { ...p, ratingByBuyer: { score: rating, comment: review }, rating, review }
            : p
        ));
        setRatingModalVisible(false);
        // iOS no abre un aviso mientras se está cerrando otro panel.
        setTimeout(() => showAlert("¡Gracias!", "Ya enviamos tu calificación.", "success"), 450);
    } catch (e) {
        logger.log("Error submitting rating", e);
        setRatingFailed(true);
    } finally {
        setSubmittingRating(false);
    }
  };

  const handleUpdateAvatar = () => {
    if (!user) return;
    
    showAlert(
      "Actualizar Foto de Perfil",
      "Seleccioná una opción",
      "info",
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      [
        {
          text: "Tomar Foto",
          onPress: () => {
            setTimeout(() => pickImage("camera"), 1000);
          },
        },
        {
          text: "Elegir de Galería",
          onPress: () => {
            setTimeout(() => pickImage("gallery"), 1000);
          },
        },
        {
          text: "Cancelar",
          style: "cancel",
        },
      ]
    );
  };

  const handleDownloadReport = async (type: 'pdf' | 'csv') => {
    if (!user) return;
    setReportLoading(true);
    try {
        const data = await fetchDealerReportData(user.uid);
        const userName = fullName || "Dealer";
        
        let uri = "";
        let mimeType = "";
        let filename = "";

        if (type === 'pdf') {
            uri = await generatePDF(data, userName);
            mimeType = "application/pdf";
            filename = "Reporte_Matchcars.pdf";
        } else {
            uri = await generateCSV(data, userName);
            mimeType = "text/csv";
            filename = "Reporte_Matchcars.csv";
        }

        await shareFile(uri, mimeType, filename);
    } catch (e) {
        console.error(e);
        showAlert("Error", "No se pudo generar el reporte.", "error");
    } finally {
        setReportLoading(false);
    }
  };

  const pickImage = async (mode: "camera" | "gallery") => {
    try {
      let result;
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.5,
      };

      if (mode === "camera") {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (permission.status !== "granted") {
          showAlert("Permiso denegado", "Se necesita acceso a la cámara para tomar fotos. Por favor revisá la configuración de tu dispositivo.", "error");
          return;
        }
        result = await ImagePicker.launchCameraAsync(options);
      } else {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (permission.status !== "granted") {
          showAlert("Permiso denegado", "Se necesita acceso a la galería. Por favor revisá la configuración de tu dispositivo.", "error");
          return;
        }
        result = await ImagePicker.launchImageLibraryAsync(options);
      }

      if (!result.canceled) {
        setUploadingImage(true);
        const originalUri = result.assets[0].uri;
        
        // Optimization: Resize to max 800px and compress
        const manipulated = await ImageManipulator.manipulateAsync(
            originalUri,
            [{ resize: { width: 800 } }],
            { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG }
        );

        // Robust Blob creation for React Native (fixes "Network request failed" on some Android devices)
        const blob: Blob = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.onload = function () {
            resolve(xhr.response);
          };
          xhr.onerror = function (e) {
            logger.log(e);
            reject(new TypeError("Network request failed"));
          };
          xhr.responseType = "blob";
          xhr.open("GET", manipulated.uri, true);
          xhr.send(null);
        });

        const storageRef = ref(storage, `profile_images/${user!.uid}`);
        const metadata = { contentType: 'image/jpeg' };
        await uploadBytes(storageRef, blob, metadata);
        const downloadURL = await getDownloadURL(storageRef);

        await updateDoc(doc(db, "users", user!.uid), {
          photoURL: downloadURL
        });
      }
    } catch (error: any) {
      console.error("Error uploading avatar:", error);
      const msg = error?.message || String(error);
      showAlert("Error", `No se pudo actualizar la foto de perfil. ${msg}`, "error");
    } finally {
      setUploadingImage(false);
    }
  };

  const trustBadge = ({
    verified: { label: "Cuenta verificada", icon: "checkmark-circle" },
    active: { label: "Usuario frecuente", icon: "ribbon-outline" },
    new: { label: "Cuenta nueva", icon: "leaf-outline" },
  } as const)[profile?.trustLevel ?? "new"] ?? { label: "Cuenta nueva", icon: "leaf-outline" as const };

  const planLabels: Record<string, string> = {
    free: "Plan Gratuito",
    pro_monthly: "PRO Mensual",
    pro_annual: "PRO Anual",
    pro_plus_monthly: "PRO Plus Mensual",
    pro_plus_annual: "PRO Plus Anual",
    pro_dealer_monthly: "PRO Dealer Mensual",
    pro_dealer_annual: "PRO Dealer Anual",
    pro_dealer: "PRO Dealer",
    pro_internal: "Acceso interno",
  };

  const planName = profile?.plan ? planLabels[profile.plan] || "Plan Gratuito" : "Plan Gratuito";
  const isPro = profile?.plan && profile.plan !== "free";

  const fullName = (profile?.firstName || profile?.lastName)
    ? `${profile?.firstName ?? ""} ${profile?.lastName ?? ""}`.trim()
    : user?.displayName || "";

  const initials =
    profile?.initials ||
    (profile?.firstName && profile?.lastName
      ? `${profile.firstName[0]}${profile.lastName[0]}`
      : user?.email
      ? user.email.slice(0, 2).toUpperCase()
      : "MC");

  const createdAtDate = profile?.createdAt && (profile as any).createdAt?.toDate
    ? (profile as any).createdAt.toDate()
    : null;
  const createdAtLabel = createdAtDate
    ? createdAtDate.toLocaleDateString("es-AR", { month: "long", year: "numeric" })
    : "";

  const isStaff = profile?.role === "admin" || profile?.role === "moderator";

  const toggleRecentlyViewed = async () => {
    if (!user) return;
    try {
      await updateDoc(doc(db, "users", user.uid), { hideHomeRecentlyViewed: !profile?.hideHomeRecentlyViewed });
    } catch (e) {
      console.error("Error updating hideHomeRecentlyViewed", e);
      showAlert("No se pudo cambiar", "Revisá la conexión y probá de nuevo.", "error");
    }
  };

  const confirmDeleteAccount = () =>
    showAlert(
      "Eliminar cuenta",
      "Esto borra tu cuenta y todas tus publicaciones, y no se puede deshacer. ¿Querés seguir?",
      "warning",
      async () => {
        try {
          await deleteAccount();
          router.replace("/login");
        } catch {
          showAlert("Error", "No se pudo eliminar la cuenta. Probá de nuevo.", "error");
        }
      },
      true,
      undefined,
      "Eliminar"
    );


  if (!user) {
    return (
      <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
        <GlowBackground />
        <Header showBack transparent hideRightOptions />
        <LoginPrompt icon="person-outline" title="Tu cuenta" text="Iniciá sesión para ver tu perfil, tus compras y tus ventas." />
      </SafeAreaView>
    );
  }

  const plan = profile?.plan || "free";
  const dealer = isDealerPlan(plan);
  const verified = profile?.kycStatus === "verified";
  const maxCars = getMaxCars(plan);
  const transactions = activeTab === "purchases" ? purchases : sales;
  const card = [cardElevation, { backgroundColor: theme.card, borderRadius: 24, padding: 18 }];
  const cardTitle = (text: string) => <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800", letterSpacing: -0.6 }}>{text}</Text>;

  const badge = (icon: keyof typeof Ionicons.glyphMap, label: string, good?: boolean) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 99, backgroundColor: good ? theme.goodBackground : theme.badgeBackground }}>
      <Ionicons name={icon} size={15} color={good ? theme.goodText : theme.text} />
      <Text style={{ color: good ? theme.goodText : theme.text, fontSize: 13, fontWeight: "700" }}>{label}</Text>
    </View>
  );

  const row = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, opts: { hint?: string; last?: boolean; checked?: boolean; external?: boolean; danger?: boolean } = {}) => {
    const isSwitch = opts.checked !== undefined;
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole={isSwitch ? "switch" : "button"}
        accessibilityLabel={opts.hint ? `${label}. ${opts.hint}` : label}
        accessibilityState={isSwitch ? { checked: opts.checked } : undefined}
        style={({ pressed }) => ({ minHeight: 58, paddingVertical: 9, flexDirection: "row", alignItems: "center", gap: 14, borderBottomWidth: opts.last ? 0 : 1, borderBottomColor: theme.border, opacity: pressed ? 0.6 : 1 })}
      >
        <Ionicons name={icon} size={23} color={opts.danger ? theme.error : theme.text} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: opts.danger ? theme.error : theme.text, fontSize: 16, fontWeight: "600" }}>{label}</Text>
          {!!opts.hint && <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>{opts.hint}</Text>}
        </View>
        {isSwitch ? (
          <SwitchTrack on={!!opts.checked} />
        ) : (
          <Ionicons name={opts.external ? "open-outline" : "chevron-forward"} size={18} color={theme.textMuted} />
        )}
      </Pressable>
    );
  };

  const button = (label: string, onPress: () => void, opts: { secondary?: boolean; busy?: boolean; disabled?: boolean } = {}) => (
    <Pressable
      onPress={onPress}
      disabled={opts.busy || opts.disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!(opts.busy || opts.disabled), busy: !!opts.busy }}
      style={({ pressed }) => ({ flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: 12, borderRadius: 16, backgroundColor: opts.secondary ? theme.card : theme.buttonBackground, borderWidth: opts.secondary ? 2 : 0, borderColor: theme.text, opacity: opts.busy || opts.disabled ? 0.5 : pressed ? 0.8 : 1 })}
    >
      {opts.busy ? <ActivityIndicator size="small" color={opts.secondary ? theme.text : theme.buttonText} /> : <Text style={{ color: opts.secondary ? theme.text : theme.buttonText, fontSize: 16, fontWeight: "800" }}>{label}</Text>}
    </Pressable>
  );

  const stat = (label: string, value: number, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${value} ${label}`} style={({ pressed }) => ({ flex: 1, minHeight: 72, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.inputBackground, opacity: pressed ? 0.6 : 1 })}>
      <Text style={{ color: theme.title, fontSize: 24, fontWeight: "800", letterSpacing: -0.8 }}>{value.toLocaleString("es-AR")}</Text>
      <Text style={{ color: theme.textMuted, fontSize: 13, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );

  const transaction = (t: any, last: boolean) => {
    const buying = activeTab === "purchases";
    const car = [t.vehicleSnapshot?.brand, t.vehicleSnapshot?.model, t.vehicleSnapshot?.year].filter(Boolean).join(" ") || "Auto";
    const score = t.ratingByBuyer?.score ?? t.rating;
    const comment = t.ratingByBuyer?.comment ?? t.review;
    return (
      <View key={t.id} style={{ paddingVertical: 14, gap: 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: theme.border }}>
        <Pressable onPress={() => router.push(`/car/${t.vehicleId}`)} accessibilityRole="button" accessibilityLabel={`Ver ${car}`} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, opacity: pressed ? 0.6 : 1 })}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: theme.text, fontSize: 16, fontWeight: "800" }}>{car}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 14 }}>{buying ? `Se lo compraste a ${t.sellerName || "un vendedor"}` : t.buyerName ? `Se lo vendiste a ${t.buyerName}` : "Vendido fuera de MatchCars"}</Text>
            <Text style={{ color: theme.price, fontSize: 16, fontWeight: "800" }}>{money(t.finalPrice, t.currency)}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
        </Pressable>
        {score ? (
          <View style={{ gap: 4 }}>
            <View accessible accessibilityLabel={`${score} de 5 estrellas`} style={{ flexDirection: "row", gap: 2 }}>
              {[1, 2, 3, 4, 5].map((n) => <Ionicons key={n} name={n <= score ? "star" : "star-outline"} size={17} color={theme.accentBright} />)}
            </View>
            {!!comment && <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>“{comment}”</Text>}
          </View>
        ) : buying ? (
          <View style={{ flexDirection: "row" }}>
            {t.confirmedByBuyer === null
              ? button("Ya recibí el auto", () => handleConfirmReceipt(t), { busy: confirmingReceiptId === t.id })
              : button("Calificar al vendedor", () => openRatingModal(t), { secondary: true })}
          </View>
        ) : t.confirmedByBuyer === null ? (
          <Text style={{ color: theme.textMuted, fontSize: 14 }}>Falta que el comprador confirme que lo recibió.</Text>
        ) : null}
      </View>
    );
  };

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      <ScrollView contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", padding: 16, paddingTop: 0, paddingBottom: Math.max(insets.bottom, 16) + 16, gap: 14 }}>
        <View style={{ alignItems: "center", gap: 10, paddingBottom: 4 }}>
          <Pressable onPress={handleUpdateAvatar} disabled={uploadingImage} accessibilityRole="button" accessibilityLabel="Cambiar tu foto de perfil">
            <Avatar person={{ name: fullName, initials, photoUrl: profile?.photoURL || null }} size={96} />
            {uploadingImage && (
              <View style={{ ...StyleSheet.absoluteFillObject, borderRadius: 48, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(17,24,39,0.55)" }}>
                <ActivityIndicator color="#FFFFFF" />
              </View>
            )}
            <View style={{ position: "absolute", right: -2, bottom: -2, width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: theme.ink, borderWidth: 3, borderColor: theme.background }}>
              <Ionicons name="camera" size={16} color="#FFFFFF" />
            </View>
          </Pressable>
          <View style={{ alignItems: "center", gap: 2 }}>
            <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 30, lineHeight: 35, fontWeight: "800", letterSpacing: -1, textAlign: "center" }}>{fullName || "Tu cuenta"}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 14 }}>{user.email ?? ""}</Text>
            {!!createdAtLabel && <Text style={{ color: theme.textMuted, fontSize: 14 }}>En MatchCars desde {createdAtLabel}</Text>}
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 }}>
            {verified && badge("shield-checkmark", "Identidad verificada", true)}
            {badge(trustBadge.icon, trustBadge.label)}
          </View>
          <View style={{ flexDirection: "row", gap: 10, alignSelf: "stretch" }}>
            {button(dealer ? "Editar agencia" : "Editar perfil", () => router.push("/edit-profile" as any))}
            {button("Cómo me ven", () => router.push(`/(screens)/user-profile/${user.uid}` as any), { secondary: true })}
          </View>
        </View>

        {dealer && (
          <View style={[card, { gap: 12 }]}>
            {cardTitle("Tu agencia")}
            <View style={{ flexDirection: "row", gap: 8 }}>
              {stat("autos", dealerStats.cars, () => router.push("/(tabs)/mycars"))}
              {stat("vistas", dealerStats.views, () => router.push("/(tabs)/mycars"))}
              {stat("guardados", dealerStats.likes, () => router.push("/(tabs)/interesados"))}
            </View>
            <View style={{ gap: 6 }}>
              {([["Consultas nuevas", leadStats.nuevo], ["En negociación", leadStats.negociacion], ["Vendidas", leadStats.vendido], ["Perdidas", leadStats.perdido]] as const).map(([label, value]) => (
                <View key={label} accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Text style={{ color: theme.textMuted, fontSize: 15 }}>{label}</Text>
                  <Text style={{ color: theme.text, fontSize: 15, fontWeight: "800" }}>{value}</Text>
                </View>
              ))}
            </View>
            <View style={{ flexDirection: "row" }}>{button(`Ver las ${leadStats.total} consultas`, () => router.push("/(screens)/leads" as any))}</View>
            <Text style={{ color: theme.textMuted, fontSize: 14, fontWeight: "600" }}>Descargar el reporte</Text>
            <View style={{ flexDirection: "row", gap: 10 }}>
              {button("PDF", () => handleDownloadReport("pdf"), { secondary: true, busy: reportLoading })}
              {button("Planilla", () => handleDownloadReport("csv"), { secondary: true, busy: reportLoading })}
            </View>
          </View>
        )}

        <View style={[card, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: theme.textMuted, fontSize: 14, fontWeight: "600" }}>Tu plan</Text>
            <Text style={{ color: theme.title, fontSize: 20, fontWeight: "800", letterSpacing: -0.6 }}>{planName}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 14 }}>{maxCars === 1 ? "Hasta 1 auto publicado" : `Hasta ${maxCars} autos publicados`}</Text>
          </View>
          <View style={{ width: 128, flexDirection: "row" }}>{button(isPro ? "Ver plan" : "Mejorar", () => router.push("/(screens)/subscribe"), { secondary: !!isPro })}</View>
        </View>

        <View style={[card, { gap: 4 }]}>
          {cardTitle("Compras y ventas")}
          <View accessibilityRole="tablist" style={{ flexDirection: "row", marginTop: 8, padding: 4, borderRadius: 18, backgroundColor: theme.inputBackground }}>
            {([["purchases", "Compras", purchases.length], ["sales", "Ventas", sales.length]] as const).map(([value, label, count]) => {
              const active = activeTab === value;
              return (
                <Pressable key={value} onPress={() => setActiveTab(value)} accessibilityRole="tab" accessibilityState={{ selected: active }} style={{ flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: active ? theme.ink : "transparent" }}>
                  <Text style={{ color: active ? "#FFFFFF" : theme.textMuted, fontSize: 15, fontWeight: "700" }}>{label}{count > 0 ? ` (${count})` : ""}</Text>
                </Pressable>
              );
            })}
          </View>
          {transactions.length > 0
            ? transactions.map((t, i) => transaction(t, i === transactions.length - 1))
            : loadingTransactions
              ? <ActivityIndicator color={theme.accent} style={{ paddingVertical: 20 }} />
              : <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21, paddingVertical: 14 }}>{activeTab === "purchases" ? "Cuando compres un auto por MatchCars, lo vas a ver acá." : "Cuando vendas un auto por MatchCars, lo vas a ver acá."}</Text>}
        </View>

        <View style={[card, { paddingVertical: 4 }]}>
          {!verified && row("shield-checkmark-outline", "Verificar mi identidad", () => router.push("/(screens)/verify-identity" as any), { hint: "Muy pronto." })}
          {canAccessCRM(plan) && !dealer && row("chatbubbles-outline", "Mis consultas", () => router.push("/(screens)/leads" as any), { hint: "Organizá y seguí las consultas de tus autos." })}
          {isPro && row("business-outline", "Portal de Agencias", () => Linking.openURL("https://portal.matchcars.app").catch(() => {}), { external: true })}
          {Platform.OS === "web" && (isPro || profile?.role === "admin") && row("cloud-upload-outline", "Importar stock", () => router.push("/(screens)/bulk-import" as any))}
          {row("notifications-outline", "Alertas de búsqueda", () => router.push("/(screens)/alerts" as any))}
          {row("time-outline", "Autos que viste", () => router.push("/(screens)/recently-viewed" as any), { last: !isStaff })}
          {isStaff && row("construct-outline", "Panel de administración", () => router.push("/(admin)/dashboard"), { last: true })}
        </View>

        <View style={[card, { paddingVertical: 4 }]}>
          {row("moon-outline", "Modo oscuro", () => setThemeName(themeName === "light" ? "dark" : "light"), { checked: themeName !== "light" })}
          {row("eye-outline", "“Seguí viendo” en el inicio", toggleRecentlyViewed, { checked: !profile?.hideHomeRecentlyViewed })}
          {row("help-circle-outline", "Ver el tutorial de nuevo", () => openOnboarding())}
          {row("log-out-outline", "Cerrar sesión", () => showAlert("Cerrar sesión", "¿Seguro que querés salir?", "info", () => { logout().then(() => router.replace("/(tabs)")).catch(() => {}); }, true, undefined, "Salir"), { last: true })}
        </View>

        <Pressable onPress={confirmDeleteAccount} accessibilityRole="button" style={{ minHeight: 48, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: theme.error, fontSize: 15, fontWeight: "700" }}>Eliminar mi cuenta</Text>
        </Pressable>
        {Platform.OS === "web" && !dealer && <DownloadAppBanner message="Descargá la app para la mejor experiencia" />}
      </ScrollView>

      <Modal animationType="slide" transparent visible={ratingModalVisible} onRequestClose={() => setRatingModalVisible(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
          <Pressable style={{ flex: 1, minHeight: 40 }} onPress={() => setRatingModalVisible(false)} accessibilityRole="button" accessibilityLabel="Cerrar" />
          <View style={{ width: "100%", maxWidth: 560, alignSelf: "center", gap: 14, padding: 20, paddingBottom: Math.max(insets.bottom, 16) + 4, backgroundColor: theme.card, borderTopLeftRadius: 26, borderTopRightRadius: 26 }}>
            <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 22, lineHeight: 27, fontWeight: "800", letterSpacing: -0.6 }}>¿Cómo te fue con {selectedPurchase?.sellerName || "el vendedor"}?</Text>
            <View style={{ flexDirection: "row", justifyContent: "center" }}>
              {[1, 2, 3, 4, 5].map((n) => (
                <Pressable key={n} onPress={() => setRating(n)} accessibilityRole="button" accessibilityLabel={`${n} ${n === 1 ? "estrella" : "estrellas"}`} accessibilityState={{ selected: rating === n }} style={{ width: 54, height: 54, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name={n <= rating ? "star" : "star-outline"} size={38} color={theme.accentBright} />
                </Pressable>
              ))}
            </View>
            <TextInput
              value={review}
              onChangeText={setReview}
              accessibilityLabel="Comentario"
              placeholder="Contá cómo te fue (opcional)"
              placeholderTextColor={theme.textMuted}
              multiline
              submitBehavior="blurAndSubmit"
              returnKeyType="done"
              style={{ minHeight: 90, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: theme.inputBackground, color: theme.inputText, fontFamily: "Inter_500Medium", fontSize: 16, textAlignVertical: "top" }}
            />
            {ratingFailed && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 14, fontWeight: "600" }}>No se pudo enviar. Probá de nuevo.</Text>}
            <View style={{ flexDirection: "row", gap: 10 }}>
              {button("Ahora no", () => setRatingModalVisible(false), { secondary: true })}
              {button("Enviar", submitRating, { busy: submittingRating, disabled: rating === 0 })}
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <CustomAlert {...alertConfig} />
    </SafeAreaView>
  );
}
