import { CarCardSkeleton } from "@/components/cards/carcard";
import { MyCarCard } from "@/components/cards/MyCarCard";
import { CustomAlert } from "@/components/CustomAlert";
import { DownloadAppBanner } from "@/components/DownloadAppBanner";
import { Header } from "@/components/Header";
import { HubTabs } from "@/components/HubTabs";
import { EmptyState, LoginPrompt } from "@/components/ui/EmptyState";
import { WebContainer } from "@/components/WebContainer";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { app, db } from "@/lib/firebase";
import { isDealerPlan } from "@/lib/planChecks";
import { featuredDaysLeft, myCarGroup, type MyCarGroup } from "@/lib/myCarStatus";
import { toPerson } from "@/lib/person";
import { shareProfile } from "@/lib/share";
import type { Vehicle } from "@/types/vehicle";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { collection, doc, getDoc, getDocs, increment, limit, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View
} from "react-native";
import { Text } from "@/components/ui/Text";
import { SafeAreaView } from "react-native-safe-area-context";

const GROUPS: { key: MyCarGroup; label: string; empty: string }[] = [
  { key: "published", label: "Publicados", empty: "No tenés autos publicados" },
  { key: "review", label: "En revisión", empty: "No hay autos en revisión" },
  { key: "hidden", label: "Ocultos", empty: "No hay autos ocultos" },
  { key: "rejected", label: "Rechazados", empty: "No hay autos rechazados" },
  { key: "sold", label: "Vendidos", empty: "Todavía no vendiste autos" },
];

export default function MyCarsTab() {
  const { theme } = useTheme();
  const { user, profile, refreshTrustLevel } = useAuth();
  const router = useRouter();
  const { saleVehicleId, saleBuyerId, leadId } = useLocalSearchParams<{
    saleVehicleId?: string;
    saleBuyerId?: string;
    leadId?: string;
  }>();
  const [loading, setLoading] = useState(true);
  const [myVehicles, setMyVehicles] = useState<Vehicle[]>([]);

  // Alert State
  const [alertVisible, setAlertVisible] = useState(false);
  const [alertConfig, setAlertConfig] = useState({ 
    title: "", 
    message: "", 
    type: "info" as "success" | "error" | "info" | "warning",
    showCancel: false,
    onCancel: undefined as (() => void) | undefined,
    confirmText: "Entendido",
    cancelText: "Cancelar",
    onConfirm: undefined as (() => void) | undefined
  });

  const showAlert = (
    title: string, 
    message: string, 
    type: "success" | "error" | "info" | "warning" = "info",
    showCancel = false, 
    onConfirm?: () => void,
    confirmText = "Entendido",
    cancelText = "Cancelar",
    onCancel?: () => void
  ) => {
      setAlertConfig({ 
        title, 
        message, 
        type, 
        showCancel, 
        onConfirm: () => {
          if (onConfirm) onConfirm();
          setAlertVisible(false);
        }, 
        confirmText, 
        cancelText, 
        onCancel: () => {
          if (onCancel) onCancel();
          setAlertVisible(false);
        }
      });
      setAlertVisible(true);
  };

  // Sale Modal State
  const [saleModalVisible, setSaleModalVisible] = useState(false);
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle | null>(null);
  const [finalPrice, setFinalPrice] = useState("");
  const [submittingSale, setSubmittingSale] = useState(false);

  // Buyer Search State
  const [buyerSearchQuery, setBuyerSearchQuery] = useState("");
  const [buyerSearchResults, setBuyerSearchResults] = useState<any[]>([]);
  const [selectedBuyer, setSelectedBuyer] = useState<any | null>(null);
  const [isSearchingBuyer, setIsSearchingBuyer] = useState(false);
  const [recentBuyers, setRecentBuyers] = useState<any[]>([]);
  const [loadingRecent, setLoadingRecent] = useState(false);
  const [leadToSync, setLeadToSync] = useState<{
    id: string;
    buyerId?: string;
  } | null>(null);

  const [pickedGroup, setPickedGroup] = useState<MyCarGroup | null>(null);

  // Calculate quota
  
  const getFeaturedLimit = () => {
    const p = profile?.plan || "free";
    if (p.includes("pro_dealer")) return Infinity;
    if (p.includes("pro_plus")) return 15;
    if (p.includes("pro")) return 5;
    return 0;
  };

  const getPublicationLimit = () => {
    const p = profile?.plan || "free";
    if (p.includes("pro_dealer")) return 100;
    if (p.includes("pro_plus")) return 40;
    if (p.includes("pro")) return 15;
    return 1;
  };

  const handleShareProfile = async () => {
    if (!user) return;
    try {
      const name = profile?.agencyName || (profile?.firstName ? `${profile.firstName} ${profile.lastName || ""}`.trim() : "Usuario");
      await shareProfile(user.uid, name);
    } catch (error) {
      console.error(error);
    }
  };

  const quotaLimit = getFeaturedLimit();
  const pubLimit = getPublicationLimit();
  // Only count vehicles whose featured status hasn't expired (7-day window)
  const featuredCount = myVehicles.filter(v => {
    if (!v.isFeatured) return false;
    if (quotaLimit === Infinity) return true; // Dealer plans: unlimited, no expiry concern
    return featuredDaysLeft(v.featuredAt) > 0;
  }).length;
  const totalVehiclesCount = myVehicles.filter(v => {
    const status = v.status || "available";
    if (status === "deleted" || status === "rejected" || status === "rejected_limit" || status === "blocked" || status === "sold" || status === "reserved") return false;
    return true;
  }).length;

  const groupCounts = GROUPS.map((g) => ({ ...g, count: myVehicles.filter((v) => myCarGroup(v) === g.key).length }));
  // Arranca en el primer grupo que tenga algo.
  const activeGroup = groupCounts.find((g) => g.key === pickedGroup) ?? groupCounts.find((g) => g.count > 0) ?? groupCounts[0];
  const filteredVehicles = myVehicles.filter((v) => myCarGroup(v) === activeGroup.key);

  const handleToggleFeature = async (vehicle: Vehicle) => {
    if (!vehicle.id) return;

    // Si ya está destacado, ofrecemos extender/renovar o quitar
    if (vehicle.isFeatured) {
       showAlert(
         "Gestionar Destacado",
         "¿Querés renovar el destacado por 7 días más o quitarlo?",
         "info",
         true,
         async () => {
            // Renovar
            try {
                const ref = doc(db, "vehicles", vehicle.id);
                await updateDoc(ref, { 
                  featuredAt: serverTimestamp()
                });
                showAlert("¡Listo!", "Tu destacado ha sido renovado por 7 días más.", "success");
            } catch (e) {
                showAlert("Error", "No se pudo renovar.", "error");
            }
         },
         "Renovar (7 días)",
         "Quitar Destacado",
         async () => {
             // Quitar
             try {
                const ref = doc(db, "vehicles", vehicle.id);
                await updateDoc(ref, { isFeatured: false });
             } catch (e) {
                showAlert("Error", "No se pudo quitar.", "error");
             }
         }
       );
       return;
    }

    // Si quiere destacar, verificamos cupo
    if (quotaLimit !== Infinity && featuredCount >= quotaLimit) {
      showAlert(
        quotaLimit === 0 ? "Destacar este auto" : "Límite alcanzado",
        quotaLimit === 0
          ? "Tu plan no incluye autos destacados. Mirá cómo destacar este."
          : `Tu plan permite destacar hasta ${quotaLimit} autos a la vez. Mirá cómo destacar este también.`,
        "info",
        true,
        () => router.push({ pathname: "/(screens)/boost/[id]" as any, params: { id: vehicle.id } }),
        "Ver opciones",
        "Cancelar"
      );
      return;
    }

    try {
      const ref = doc(db, "vehicles", vehicle.id);
      await updateDoc(ref, { 
        isFeatured: true,
        featuredAt: serverTimestamp()
      });
    } catch (e) {
      showAlert("Error", "No se pudo destacar el auto.", "error");
    }
  };

  const openSaleModal = (vehicle: Vehicle) => {
    setSelectedVehicle(vehicle);
    setFinalPrice(vehicle.price ? String(Math.round(Number(vehicle.price))) : "");
    setLeadToSync(null); // que no quede el de una venta anterior
    setBuyerSearchQuery("");
    setBuyerSearchResults([]);
    setSelectedBuyer(null);
    setSaleModalVisible(true);
  };

  // Se llega desde un interesado con "Vendido": abre la venta una sola vez.
  useEffect(() => {
    if (!saleVehicleId || !myVehicles.length) return;
    const veh = myVehicles.find((v) => v.id === saleVehicleId);
    if (!veh) return;
    openSaleModal(veh);
    if (saleBuyerId) {
      getDoc(doc(db, "users", saleBuyerId))
        .then((snap) => {
          if (!snap.exists()) return;
          setLeadToSync({ id: leadId || "", buyerId: snap.id });
          selectBuyer({ id: snap.id, ...snap.data() });
        })
        .catch((e) => console.error("Error preselecting buyer from params", e));
    }
    router.setParams({ saleVehicleId: undefined, saleBuyerId: undefined, leadId: undefined });
  }, [saleVehicleId, saleBuyerId, leadId, myVehicles, router]);

  const searchBuyers = async (text: string) => {
    setBuyerSearchQuery(text);
    if (text.length < 3) {
      setBuyerSearchResults([]);
      return;
    }
    setIsSearchingBuyer(true);
    try {
      // El mail es privado: solo el servidor puede buscar por mail, y tiene que ser el exacto.
      const byEmail = /^\S+@\S+\.\S+$/.test(text.trim())
        ? await httpsCallable<object, { user: any | null }>(getFunctions(app), "findUserByEmail")({ email: text }).then(({ data }) => data.user, (e) => { console.error("[comprador por mail]", e); return null; })
        : null;

      const qName = query(collection(db, "users"),
        where("firstName", ">=", text),
        where("firstName", "<=", text + "\uf8ff"),
        limit(5)
      );
      const snapName = await getDocs(qName);

      const results = new Map();
      if (byEmail) results.set(byEmail.id, byEmail);
      snapName.forEach(d => results.set(d.id, { id: d.id, ...d.data() }));

      setBuyerSearchResults(Array.from(results.values()));
    } catch (e) {
      console.error(e);
    } finally {
      setIsSearchingBuyer(false);
    }
  };

  const selectBuyer = (user: any) => {
    setSelectedBuyer(user);
    setBuyerSearchQuery("");
    setBuyerSearchResults([]);
  };

  useEffect(() => {
    if (saleModalVisible && user) {
        fetchRecentBuyers();
    }
  }, [saleModalVisible, user]);

  const fetchRecentBuyers = async () => {
    setLoadingRecent(true);
    try {
        // Buscar conversaciones recientes
        const q = query(
            collection(db, "conversations"),
            where("members", "array-contains", user!.uid),
            limit(10)
        );
        const snap = await getDocs(q);
        const userIds = new Set<string>();
        
        snap.forEach(d => {
            const data = d.data();
            const other = data.members?.find((id: string) => id !== user!.uid);
            if (other) userIds.add(other);
        });

        const users: any[] = [];
        for (const uid of userIds) {
            // Evitar re-fetchear si ya tenemos muchos, o hacerlo en batch si fuera necesario
            // Aquí lo hacemos simple 1 a 1
            const userDoc = await getDoc(doc(db, "users", uid));
            if (userDoc.exists()) {
                users.push({ id: userDoc.id, ...userDoc.data() });
            }
        }
        setRecentBuyers(users);
    } catch (e) {
        console.error("Error fetching recent buyers", e);
    } finally {
        setLoadingRecent(false);
    }
  };



  const confirmSale = async () => {
    if (!selectedVehicle || !finalPrice || !user) return;

    if (selectedBuyer?.id && selectedBuyer.id === user.uid) {
      showAlert("Error", "No podés registrarte como comprador de tu propio auto.", "error");
      return;
    }
    setSubmittingSale(true);
    try {
      const vehicleSnapshot: any = {
        brand: selectedVehicle.brand || "Desconocido",
        model: selectedVehicle.model || "Desconocido",
        year:
          typeof selectedVehicle.year === "string"
            ? parseInt(selectedVehicle.year) || 0
            : selectedVehicle.year || 0,
      };
      if (selectedVehicle.coverImage) {
        vehicleSnapshot.coverImage = selectedVehicle.coverImage;
      }

      const saleData: any = {
        vehicleId: selectedVehicle.id,
        sellerId: user.uid,
        sellerName: user.displayName || "Vendedor",
        buyerName: selectedBuyer ? toPerson(selectedBuyer).name : buyerSearchQuery.trim() || "Comprador Externo",
        finalPrice: parseFloat(finalPrice) || 0,
        currency: (selectedVehicle.currency as "ARS" | "USD") || "USD",
        soldAt: serverTimestamp(),
        source: selectedBuyer ? "matchcars" : "external",
        vehicleSnapshot,
      };

      if (selectedBuyer?.id) {
        saleData.buyerId = selectedBuyer.id;
      }

      // ID = vehicleId → garantiza un único documento de venta por vehículo, sin duplicados
      const saleDocId = selectedVehicle.id;
      await setDoc(doc(db, "sales", saleDocId), saleData, { merge: true });

      try {
        if (saleData.buyerId && saleData.source === "matchcars") {
          const notifRef = doc(collection(db, "users", saleData.buyerId, "rating_notifications"));
          await setDoc(notifRef, {
            type: "rate_seller",
            title: "Calificá tu experiencia",
            message: `Contanos cómo fue la compra de tu ${vehicleSnapshot.brand} ${vehicleSnapshot.model}.`,
            saleId: saleDocId,
            sellerId: saleData.sellerId,
            sellerName: saleData.sellerName,
            vehicleId: saleData.vehicleId,
            vehicle: {
              brand: vehicleSnapshot.brand,
              model: vehicleSnapshot.model,
              year: vehicleSnapshot.year,
              coverImage: vehicleSnapshot.coverImage || null
            },
            read: false,
            createdAt: serverTimestamp()
          });
        }
      } catch (e) {
        console.error("Error creating rating notification", e);
      }

      // 2. Update Vehicle Status
      const vehicleRef = doc(db, "vehicles", selectedVehicle.id);
      await updateDoc(vehicleRef, {
        status: "sold",
        published: false,
        soldAt: serverTimestamp()
      });

      // 2b. Sync lead (if coming from CRM)
      try {
        if (leadToSync?.id) {
          const priceNum = parseFloat(finalPrice);
          const dealPrice = isNaN(priceNum) ? undefined : priceNum;
          const currency = (selectedVehicle.currency as "ARS" | "USD") || "USD";
          const ref = doc(db, "leads", leadToSync.id);
          const updates: any = {
            status: "won",
            wonAt: serverTimestamp(),
          };
          if (dealPrice && dealPrice > 0) updates.dealPrice = dealPrice;
          updates.dealCurrency = currency;
          await updateDoc(ref, updates);
        }
      } catch (e) {
        console.error("Error syncing lead after sale", e);
      }

      // 3. Update User Stats
      const userRef = doc(db, "users", user.uid);
      await updateDoc(userRef, {
        salesCount: increment(1)
      });
      
      // Update trust level
      await refreshTrustLevel();

      setSaleModalVisible(false);
      showAlert("¡Felicitaciones!", "Tu venta ha sido registrada y tu historial actualizado.", "success");
    } catch (error) {
      console.error(error);
      showAlert("Error", "No se pudo registrar la venta.", "error");
    } finally {
      setSubmittingSale(false);
    }
  };

  useEffect(() => {
    if (!user) {
      setMyVehicles([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const ref = query(collection(db, "vehicles"), where("userId", "==", user.uid));
    const unsub = onSnapshot(ref, (snap) => {
      const items: Vehicle[] = [];
      snap.forEach((doc) => {
        const data = doc.data() as Vehicle;
        if (data.status === 'deleted') return;
        items.push({ ...data, id: doc.id });
      });
      // Sort: Pending first, then Active, then Sold
      items.sort((a, b) => {
          const aPending = a.status === 'pending' || a.status === 'pending_review';
          const bPending = b.status === 'pending' || b.status === 'pending_review';
          if (aPending && !bPending) return -1;
          if (bPending && !aPending) return 1;
          if (a.status === 'sold' && b.status !== 'sold') return 1;
          if (b.status === 'sold' && a.status !== 'sold') return -1;
          // Then by date
          return (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0);
      });
      setMyVehicles(items);
      setLoading(false);
    });
    return () => unsub();
  }, [user]);

  // Sincronización de likedBy se hace al momento del like (en index/favorites)

  if (!user) {
    return (
      <SafeAreaView edges={["top", "left", "right"]} style={{ flex: 1, backgroundColor: theme.background }}>
        <WebContainer>
          <Header />
          <HubTabs hub="misautos" active="mycars" />
          <LoginPrompt icon="car-sport-outline" title="Vendé tu auto en MatchCars" text="Entrá a tu cuenta para publicarlo y ver cuántos lo miran, lo guardan y te hacen ofertas." />
        </WebContainer>
      </SafeAreaView>
    );
  }

  const plan = profile?.plan ?? "free";
  const canSeePriceTag = ["pro_plus", "pro_dealer"].some((p) => plan.includes(p));
  const inputStyle = { minHeight: 50, backgroundColor: theme.background, color: theme.text, paddingHorizontal: 14, borderRadius: 14, fontSize: 16, fontFamily: "Inter_500Medium" } as const;
  const labelStyle = { color: theme.text, fontSize: 15, fontWeight: "700" } as const;

  const renderBuyer = (buyer: any, trailing: React.ReactNode, onPress?: () => void) => {
    const person = toPerson(buyer);
    return (
      <Pressable key={buyer.id} onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? "button" : undefined} style={{ minHeight: 56, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 6 }}>
        <View style={{ width: 40, height: 40, borderRadius: 20, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.accentSoft }}>
          {person.photoUrl
            ? <Image source={{ uri: person.photoUrl }} style={{ width: 40, height: 40 }} contentFit="cover" />
            : <Text style={{ color: theme.accentSoftText, fontSize: 14, fontWeight: "800" }}>{person.initials}</Text>}
        </View>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{person.name}</Text>
        </View>
        {trailing}
      </Pressable>
    );
  };

  const salePrice = Number(finalPrice) || 0;
  const visibleGroups = groupCounts.filter((g) => g.count > 0);

  const listHeader = (
    <View style={{ gap: 12, paddingBottom: 14 }}>
      {Platform.OS === "web" && !isDealerPlan(plan) && (
        <DownloadAppBanner message="Descargá la App para gestionar mejor tus ventas" />
      )}
      {myVehicles.length > 0 && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Pressable onPress={() => router.push("/(screens)/subscribe")} accessibilityRole="button" accessibilityHint="Abre los planes" style={{ flex: 1, minHeight: 44, justifyContent: "center" }}>
            <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>
              {totalVehiclesCount} de {pubLimit} {pubLimit === 1 ? "publicación" : "publicaciones"}
            </Text>
            <Text style={{ color: theme.textMuted, fontSize: 14 }}>
              {quotaLimit === Infinity ? "Destacados sin límite" : quotaLimit > 0 ? `${featuredCount} de ${quotaLimit} destacados` : "Ver planes para publicar más"}
              {profile?.salesCount ? ` · ${profile.salesCount} ${profile.salesCount === 1 ? "venta" : "ventas"}` : ""}
            </Text>
          </Pressable>
          <Pressable
            onPress={handleShareProfile}
            accessibilityRole="button"
            accessibilityLabel="Compartir mi perfil"
            style={({ pressed }) => ({ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, borderRadius: 14, backgroundColor: theme.card, opacity: pressed ? 0.7 : 1 })}
          >
            <Ionicons name="share-outline" size={18} color={theme.accent} />
            <Text style={{ color: theme.text, fontSize: 14, fontWeight: "700" }}>Compartir</Text>
          </Pressable>
        </View>
      )}
      {visibleGroups.length > 1 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {visibleGroups.map((g) => {
            const selected = g.key === activeGroup.key;
            return (
              <Pressable
                key={g.key}
                onPress={() => setPickedGroup(g.key)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderRadius: 14, borderWidth: 1.5, borderColor: selected ? theme.accent : theme.border, backgroundColor: selected ? theme.accentSoft : "transparent" }}
              >
                <Text style={{ fontSize: 14, fontWeight: "700", color: selected ? theme.accentSoftText : theme.text }}>{g.label} {g.count}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <CustomAlert
        visible={alertVisible}
        title={alertConfig.title}
        message={alertConfig.message}
        type={alertConfig.type}
        onClose={alertConfig.onConfirm || (() => setAlertVisible(false))}
        showCancel={alertConfig.showCancel}
        onCancel={alertConfig.onCancel || (() => setAlertVisible(false))}
        confirmText={alertConfig.confirmText}
        cancelText={alertConfig.cancelText}
      />
      <WebContainer>
        <Header />
        <HubTabs hub="misautos" active="mycars" />
        <FlatList
          style={{ flex: 1 }}
          contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 24 }}
          data={loading ? [] : filteredVehicles}
          keyExtractor={(item) => item.id}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={
            loading ? (
              <View accessibilityLabel="Cargando tus autos"><CarCardSkeleton /><CarCardSkeleton /></View>
            ) : myVehicles.length === 0 ? (
              <EmptyState
                icon="car-sport-outline"
                title="Todavía no publicaste ningún auto"
                text="Publicar es gratis. Vas a ver acá cuántos lo miran, lo guardan y te hacen ofertas."
                action={{ label: "Publicar mi auto", onPress: () => router.push("/(screens)/add-car") }}
                secondary={{ label: "¿Cuánto vale mi auto?", onPress: () => router.push("/(screens)/tasador") }}
              />
            ) : (
              <EmptyState icon="car-sport-outline" title={activeGroup.empty} text="Elegí otro grupo de arriba para ver el resto de tus autos." />
            )
          }
          renderItem={({ item }) => (
            <MyCarCard
              vehicle={item}
              showPriceAnalysis={canSeePriceTag}
              featuredNeverExpires={quotaLimit === Infinity}
              onFeature={() => handleToggleFeature(item)}
              onSold={() => openSaleModal(item)}
            />
          )}
        />

        <Modal visible={saleModalVisible} transparent animationType="slide" onRequestClose={() => setSaleModalVisible(false)}>
          <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
            <Pressable style={{ flex: 1, minHeight: 40 }} onPress={() => setSaleModalVisible(false)} accessibilityRole="button" accessibilityLabel="Cerrar" />
            <View style={{ flexShrink: 1, width: "100%", maxWidth: 560, alignSelf: "center", backgroundColor: theme.card, borderTopLeftRadius: 26, borderTopRightRadius: 26 }}>
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingBottom: 34, gap: 10 }}>
                <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 26, lineHeight: 31, fontWeight: "800", letterSpacing: -0.8 }}>
                  ¡<Text style={{ color: theme.accent, fontWeight: "800" }}>Vendiste</Text> tu {selectedVehicle?.brand} {selectedVehicle?.model}!
                </Text>
                <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21, marginBottom: 4 }}>El aviso deja de verse y la venta suma a tu historial.</Text>

                <Text style={labelStyle}>¿A cuánto lo vendiste? ({selectedVehicle?.currency === "USD" ? "dólares" : "pesos"})</Text>
                <TextInput
                  value={finalPrice ? Number(finalPrice).toLocaleString("es-AR") : ""}
                  onChangeText={(t) => setFinalPrice(t.replace(/\D/g, "").slice(0, 12))}
                  keyboardType="number-pad"
                  inputAccessoryViewButtonLabel="Listo"
                  accessibilityLabel="Precio final de venta"
                  style={[inputStyle, { fontSize: 20, fontFamily: "Inter_800ExtraBold" }]}
                  placeholder="0"
                  placeholderTextColor={theme.textMuted}
                />

                <Text style={[labelStyle, { marginTop: 8 }]}>¿Quién lo compró? (opcional)</Text>
                {selectedBuyer ? (
                  renderBuyer(
                    selectedBuyer,
                    <Pressable onPress={() => setSelectedBuyer(null)} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center", paddingLeft: 12 }}>
                      <Text style={{ color: theme.accent, fontSize: 15, fontWeight: "800" }}>Cambiar</Text>
                    </Pressable>,
                  )
                ) : (
                  <>
                    <TextInput
                      value={buyerSearchQuery}
                      onChangeText={searchBuyers}
                      accessibilityLabel="Nombre del comprador"
                      style={inputStyle}
                      placeholder="Escribí su nombre"
                      placeholderTextColor={theme.textMuted}
                    />
                    {(isSearchingBuyer || loadingRecent) && <ActivityIndicator color={theme.accent} />}
                    {buyerSearchQuery
                      ? buyerSearchResults.map((b) => renderBuyer(b, null, () => selectBuyer(b)))
                      : recentBuyers.length > 0 && (
                        <View>
                          <Text style={{ color: theme.textMuted, fontSize: 14, fontWeight: "600" }}>Hablaste hace poco con</Text>
                          {recentBuyers.slice(0, 5).map((b) => renderBuyer(b, null, () => selectBuyer(b)))}
                        </View>
                      )}
                    <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>Si tiene cuenta, elegilo de la lista y va a poder calificarte. Si no, alcanza con el nombre.</Text>
                  </>
                )}

                <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
                  <Pressable onPress={() => setSaleModalVisible(false)} accessibilityRole="button" style={{ flex: 1, minHeight: 52, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.background }}>
                    <Text style={{ color: theme.text, fontSize: 16, fontWeight: "800" }}>Cancelar</Text>
                  </Pressable>
                  <Pressable
                    onPress={confirmSale}
                    disabled={submittingSale || !salePrice}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: submittingSale || !salePrice }}
                    style={{ flex: 1.4, minHeight: 52, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: submittingSale || !salePrice ? 0.5 : 1 }}
                  >
                    {submittingSale
                      ? <ActivityIndicator color={theme.buttonText} />
                      : <Text style={{ color: theme.buttonText, fontSize: 16, fontWeight: "800" }}>Registrar venta</Text>}
                  </Pressable>
                </View>
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      </WebContainer>
    </SafeAreaView>
  );
}
