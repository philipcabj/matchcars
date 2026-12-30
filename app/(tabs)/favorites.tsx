import { CarCard } from "@/components/cards/carcard";
import { MatchCard } from "@/components/cards/MatchCard";
import { EmptyState, LoginPrompt } from "@/components/ui/EmptyState";
import { SkeletonList } from "@/components/SkeletonLoader";
import { CustomAlert } from "@/components/CustomAlert";
import { DownloadAppBanner } from "@/components/DownloadAppBanner";
import { Header } from "@/components/Header";
import { HubTabs } from "@/components/HubTabs";
import { WebContainer } from "@/components/WebContainer";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { toPerson } from "@/lib/person";
import { toVehicle } from "@/lib/toVehicle";
import { useMatches } from "@/hooks/useMatches";
import type { Vehicle } from "@/types/vehicle";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { arrayRemove, collection, deleteDoc, doc, getDoc, increment, onSnapshot, updateDoc } from "firebase/firestore";
import { loadFavoritesCache, saveFavoritesCache } from "@/lib/offlineCache";
import React, { useEffect, useState } from "react";
import { FlatList, Platform, Pressable, View } from "react-native";
import { Text } from "@/components/ui/Text";
import { SafeAreaView } from "react-native-safe-area-context";

export default function FavoritesTab() {
  const { theme } = useTheme();
  const { user, blockedUserIds } = useAuth();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(false);
  const [idsLoaded, setIdsLoaded] = useState(false);
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [favVehicles, setFavVehicles] = useState<Vehicle[]>([]);
  const { matches } = useMatches();
  const [alertConfig, setAlertConfig] = useState({ 
    visible: false, 
    title: "", 
    message: "", 
    type: "info" as "success" | "error" | "info" | "warning",
    onClose: () => {}
  });

  const showAlert = (title: string, message: string, type: "success" | "error" | "info" | "warning" = "info", onClose = () => {}) => {
    setAlertConfig({ visible: true, title, message, type, onClose });
  };

  const closeAlert = () => {
    setAlertConfig(prev => ({ ...prev, visible: false }));
    if (alertConfig.onClose) alertConfig.onClose();
  };

  // Seed from cache on mount
  useEffect(() => {
    if (!user) return;
    loadFavoritesCache(user.uid).then((cached) => {
      if (cached && cached.length > 0) {
        setFavVehicles(cached);
        setLoading(false);
      }
    });
  }, [user?.uid]);

  // Persist to cache whenever favVehicles updates
  useEffect(() => {
    if (!user || favVehicles.length === 0) return;
    saveFavoritesCache(user.uid, favVehicles);
  }, [favVehicles]);

  // Suscripción a favoritos del usuario
  useEffect(() => {
    setIdsLoaded(false);
    if (!user) {
      setFavoriteIds([]);
      setFavVehicles([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const favRef = collection(db, "users", user.uid, "favorites");
    const unsubFav = onSnapshot(favRef, (snap) => {
      // Lo último que guardaste va primero.
      const time = (d: (typeof snap.docs)[number]) => d.data().createdAt?.seconds ?? Infinity;
      setFavoriteIds([...snap.docs].sort((a, b) => time(b) - time(a)).map((d) => d.id));
      setIdsLoaded(true);
      setIsOffline(false);
    }, () => {
      setIsOffline(true);
      setLoading(false);
    });
    return () => unsubFav();
  }, [user]);

  // Suscribir a cada vehicle favorito para ver cambios en tiempo real
  useEffect(() => {
    const unsubs: (() => void)[] = [];
    if (!idsLoaded) return; // mientras tanto se ve lo guardado en el teléfono
    setFavVehicles((prev) => prev.filter((v) => favoriteIds.includes(v.id)));
    if (favoriteIds.length === 0) {
      setLoading(false);
      return;
    }
    favoriteIds.forEach((vid) => {
      const vRef = doc(db, "vehicles", vid);
      const unsub = onSnapshot(vRef, (snap) => {
        setFavVehicles((prev) => {
          const others = prev.filter((p) => p.id !== vid);
          if (snap.exists()) {
            const data: any = snap.data();
            // Filter out reported/deleted cars
            if (["rejected", "blocked", "deleted"].includes(data.status)) {
                return others;
            }
            
            // Filter blocked users
            if (data.userId && blockedUserIds.includes(data.userId)) {
                return others;
            }

            if (data.deleted === true) return others;
            return [...others, toVehicle(snap.id, data)];
          }
          return others;
        });
        setLoading(false);
      }, () => setLoading(false));
      unsubs.push(unsub);
    });
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [idsLoaded, favoriteIds, blockedUserIds]);

  const [sellerProfiles, setSellerProfiles] = useState<Record<string, { name: string }>>({});

  useEffect(() => {
    if (favVehicles.length === 0) return;
    
    const fetchSellerProfiles = async () => {
        const idsToFetch = Array.from(new Set(favVehicles.map(v => v.userId).filter((id): id is string => !!id && !sellerProfiles[id])));
        if (idsToFetch.length === 0) return;

        const profiles: Record<string, { name: string }> = {};
        
        await Promise.all(idsToFetch.map(async (uid) => {
            try {
                const userDoc = await getDoc(doc(db, "users", uid));
                profiles[uid] = { name: toPerson(userDoc.data()).name };
            } catch (e) {
                profiles[uid] = { name: "Usuario" };
            }
        }));
        
        setSellerProfiles(prev => ({ ...prev, ...profiles }));
    };
    fetchSellerProfiles();
  }, [favVehicles]);

  const removeFavorite = async (vehicleId: string) => {
    if (!user) return;
    const vRef = doc(db, "vehicles", vehicleId);
    try {
      await deleteDoc(doc(db, "users", user.uid, "favorites", vehicleId));
    } catch {
      showAlert("No se pudo quitar", "Revisá tu conexión y probá de nuevo.", "error");
      return;
    }
    try {
      await updateDoc(vRef, { likedBy: arrayRemove(user.uid), likesCount: increment(-1) });
    } catch {
      await updateDoc(vRef, { likedBy: arrayRemove(user.uid) }).catch(() => {});
    }
    showAlert("Listo", "Sacamos el auto de tus guardados.", "info");
  };

  const sorted = [...favVehicles].sort((a, b) => favoriteIds.indexOf(a.id) - favoriteIds.indexOf(b.id));

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <WebContainer>
        <Header />
        <HubTabs hub="guardados" active="favorites" />
        {!user ? (
          <LoginPrompt icon="heart-outline" title="Guardá los autos que te gustan" text="Con tu cuenta los tenés siempre a mano y te enterás si bajan de precio." />
        ) : loading && favVehicles.length === 0 ? (
          <View style={{ padding: 16 }}><SkeletonList count={4} /></View>
        ) : (
          <FlatList
            data={sorted}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24 }}
            ListHeaderComponent={
              <View>
                {Platform.OS === "web" && (
                  <View style={{ marginBottom: 14 }}>
                    <DownloadAppBanner message="Descargá la App para gestionar tus favoritos" />
                  </View>
                )}
                {matches.length > 0 && (
                  <View style={{ gap: 12, marginBottom: 22 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                      <Text accessibilityRole="header" style={{ fontSize: 25, lineHeight: 30, fontWeight: "800", letterSpacing: -0.8, color: theme.title }}>
                        Hay <Text style={{ color: theme.accent, fontWeight: "800" }}>match</Text>.
                      </Text>
                      {matches.length > 1 && (
                        <Pressable onPress={() => router.navigate("/(tabs)/matches")} accessibilityRole="link" style={{ minHeight: 44, justifyContent: "center", paddingLeft: 12 }}>
                          <Text style={{ fontSize: 15, fontWeight: "800", color: theme.accent }}>Ver los {matches.length}</Text>
                        </Pressable>
                      )}
                    </View>
                    <MatchCard match={matches[0]} />
                  </View>
                )}
                {isOffline && (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, padding: 14, marginBottom: 14, backgroundColor: theme.accentSoft }}>
                    <Ionicons name="cloud-offline-outline" size={18} color={theme.accentSoftText} />
                    <Text style={{ flex: 1, color: theme.accentSoftText, fontSize: 14, fontWeight: "600" }}>Sin conexión. Estás viendo lo último que se cargó.</Text>
                  </View>
                )}
                {matches.length > 0 && sorted.length > 0 && (
                  <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: "800", letterSpacing: -0.5, color: theme.title, marginBottom: 10 }}>Tus guardados</Text>
                )}
              </View>
            }
            ListEmptyComponent={
              <EmptyState
                icon="heart-outline"
                title="Todavía no guardaste autos"
                text="Tocá el corazón en los que te gusten. Quedan acá para compararlos y ver si bajan de precio."
                action={{ label: "Ver autos", onPress: () => router.navigate("/(tabs)") }}
              />
            }
            renderItem={({ item }) => {
              const sellerName = item.userId ? sellerProfiles[item.userId]?.name : undefined;
              return <CarCard vehicle={sellerName ? { ...item, userName: sellerName } : item} liked onToggleLike={() => removeFavorite(item.id)} compact horizontal />;
            }}
          />
        )}
        <CustomAlert
          visible={alertConfig.visible}
          title={alertConfig.title}
          message={alertConfig.message}
          type={alertConfig.type}
          onClose={closeAlert}
        />
      </WebContainer>
    </SafeAreaView>
  );
}
