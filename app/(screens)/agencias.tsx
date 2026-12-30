import { Header } from "@/components/Header";
import { SelectionModal } from "@/components/SelectionModal";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useTheme } from "@/contexts/ThemeContext";
import { cdnImage } from "@/lib/cloudinary";
import { db } from "@/lib/firebase";
import { toPerson } from "@/lib/person";
import { THUMB_IMAGE } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import Head from "expo-router/head";
import { collection, getCountFromServer, getDocs, query, where } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, TextInput, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

type Agency = {
  id: string;
  slug: string | null;
  name: string;
  initials: string;
  place: string;
  province?: string;
  photoUrl: string | null;
  rating: number;
  reviewCount: number;
  cars: number;
  brands: string[];
};

// Cualquier plan pago tiene ficha pública de agencia.
const AGENCY_PLANS = ["pro_monthly", "pro_annual", "pro_plus_monthly", "pro_plus_annual", "pro_dealer", "pro_dealer_monthly", "pro_dealer_annual"];
const ALL = "Todo el país";
const SORTS = { cars: "Más autos", rating: "Mejor puntaje", name: "A a Z" } as const;

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

async function loadAgencies(): Promise<Agency[]> {
  const snap = await getDocs(query(collection(db, "users"), where("plan", "in", AGENCY_PLANS)));
  return Promise.all(snap.docs.map(async (d) => {
    const data: any = d.data();
    const person = toPerson(data);
    const name = data.agencyName?.trim() || (person.name === "Usuario" ? "Agencia" : person.name);
    const city = data.location?.city ?? data.city;
    const province = data.location?.province ?? data.province;
    const cars = await getCountFromServer(query(collection(db, "vehicles"), where("userId", "==", d.id), where("published", "==", true)))
      .then((c) => c.data().count).catch(() => 0);
    return {
      id: d.id, slug: data.slug || null, name, province: province || undefined, cars,
      initials: name.split(/\s+/).map((w: string) => w[0]).join("").slice(0, 2).toUpperCase(),
      place: [city, province].filter(Boolean).join(", "),
      photoUrl: person.photoUrl,
      rating: Number(data.sellerRating) || 0,
      reviewCount: data.sellerReviewCount || 0,
      brands: data.brandSpecialties || [],
    };
  }));
}

export default function AgenciesDirectoryScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [agencies, setAgencies] = useState<Agency[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [province, setProvince] = useState("");
  const [sortBy, setSortBy] = useState<keyof typeof SORTS>("cars");
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    loadAgencies().then(setAgencies).catch(() => { setFailed(true); setAgencies([]); });
  }, []);

  const all = agencies ?? [];
  const provinces = [...new Set(all.flatMap((a) => (a.province ? [a.province] : [])))].sort((a, b) => a.localeCompare(b, "es"));
  const needle = plain(search.trim());
  const shown = all
    .filter((a) => (!province || a.province === province) && (!needle || [a.name, a.place, ...a.brands].some((t) => plain(t).includes(needle))))
    .sort((a, b) => (sortBy === "cars" ? b.cars - a.cars : sortBy === "rating" ? b.rating - a.rating : 0) || a.name.localeCompare(b.name, "es"));

  const renderItem = ({ item }: { item: Agency }) => (
    <Pressable
      onPress={() => router.push((item.slug ? `/(screens)/agencia/${item.slug}` : `/(screens)/user-profile/${item.id}`) as any)}
      accessibilityRole="button"
      accessibilityLabel={[item.name, item.place, item.reviewCount > 0 && `${item.rating.toFixed(1)} de 5`, `${item.cars} ${item.cars === 1 ? "auto" : "autos"} en venta`].filter(Boolean).join(", ")}
      style={({ pressed }) => ({ ...cardElevation, flexDirection: "row", alignItems: "center", gap: 14, padding: 14, borderRadius: 24, backgroundColor: theme.card, opacity: pressed ? 0.7 : 1 })}
    >
      <View style={{ width: 68, height: 68, borderRadius: 18, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.accentSoft }}>
        {item.photoUrl
          ? <Image source={{ uri: cdnImage(item.photoUrl, THUMB_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" cachePolicy="memory-disk" />
          : <Text style={{ color: theme.accentSoftText, fontSize: 23, fontWeight: "800" }}>{item.initials}</Text>}
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={2} style={{ color: theme.title, fontSize: 18, lineHeight: 22, fontWeight: "800", letterSpacing: -0.4 }}>{item.name}</Text>
        {!!item.place && <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 14 }}>{item.place}</Text>}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 2 }}>
          <Text style={{ color: item.cars ? theme.text : theme.textMuted, fontSize: 14, fontWeight: "700" }}>{item.cars === 0 ? "Sin autos por ahora" : item.cars === 1 ? "1 auto" : `${item.cars} autos`}</Text>
          {item.reviewCount > 0 && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Ionicons name="star" size={14} color={theme.accentBright} />
              <Text style={{ color: theme.text, fontSize: 14, fontWeight: "700" }}>{item.rating.toFixed(1).replace(".", ",")}</Text>
              <Text style={{ color: theme.textMuted, fontSize: 14 }}>({item.reviewCount})</Text>
            </View>
          )}
        </View>
        {item.brands.length > 0 && <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 14 }}>{item.brands.slice(0, 4).join(" · ")}</Text>}
      </View>
      <Ionicons name="chevron-forward" size={20} color={theme.textMuted} />
    </Pressable>
  );

  const header = (
    <View style={{ gap: 14 }}>
      <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>Encontrá tu <Text style={{ color: theme.accent }}>agencia</Text></Text>
      {all.length > 0 && (
        <>
          <View style={{ minHeight: 52, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 16, borderRadius: 18, backgroundColor: theme.card, borderWidth: 1, borderColor: theme.badgeBorder }}>
            <Ionicons name="search" size={20} color={theme.textMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Agencia, ciudad o marca"
              placeholderTextColor={theme.textMuted}
              accessibilityLabel="Buscar agencia, ciudad o marca"
              returnKeyType="search"
              autoCorrect={false}
              style={{ flex: 1, minHeight: 50, color: theme.text, fontSize: 16, fontFamily: "Inter_500Medium", outlineStyle: "none" } as any}
            />
            {!!search && (
              <Pressable onPress={() => setSearch("")} accessibilityRole="button" accessibilityLabel="Borrar la búsqueda" style={{ width: 48, height: 50, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="close-circle" size={20} color={theme.textMuted} />
              </Pressable>
            )}
          </View>
          {provinces.length > 1 && (
            <Pressable onPress={() => setPicking(true)} accessibilityRole="button" accessibilityLabel={`Provincia: ${province || ALL}`} style={({ pressed }) => ({ minHeight: 52, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, borderRadius: 18, backgroundColor: theme.card, borderWidth: 1, borderColor: theme.badgeBorder, opacity: pressed ? 0.6 : 1 })}>
              <Ionicons name="location-outline" size={20} color={theme.textMuted} />
              <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontSize: 16, fontWeight: "600" }}>{province || ALL}</Text>
              <Ionicons name="chevron-down" size={18} color={theme.textMuted} />
            </Pressable>
          )}
          <View accessibilityRole="radiogroup" style={{ flexDirection: "row", padding: 4, borderRadius: 18, backgroundColor: theme.inputBackground }}>
            {(Object.keys(SORTS) as (keyof typeof SORTS)[]).map((key) => {
              const on = sortBy === key;
              return (
                <Pressable key={key} onPress={() => setSortBy(key)} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={`Ordenar por ${SORTS[key]}`} style={{ flexGrow: 1, minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, borderRadius: 14, backgroundColor: on ? theme.ink : "transparent" }}>
                  <Text style={{ color: on ? "#FFFFFF" : theme.textMuted, fontSize: 15, fontWeight: "700" }}>{SORTS[key]}</Text>
                </Pressable>
              );
            })}
          </View>
        </>
      )}
    </View>
  );

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <Head><title>Agencias de autos usados en Argentina | Matchcars</title></Head>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      {!agencies ? <ActivityIndicator color={theme.accent} style={{ flex: 1 }} /> : (
        <FlatList
          data={shown}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          ListHeaderComponent={header}
          ListEmptyComponent={
            failed ? <EmptyState icon="cloud-offline-outline" title="No pudimos cargar las agencias" text="Revisá tu conexión y volvé a entrar." />
            : all.length === 0 ? <EmptyState icon="business-outline" title="Todavía no hay agencias" text="Cuando se sume la primera, la vas a ver acá." />
            : <EmptyState icon="search-outline" title="No encontramos ninguna" text="Probá con otra palabra o mirá en todo el país." action={{ label: "Ver todas", onPress: () => { setSearch(""); setProvince(""); } }} />
          }
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ flexGrow: 1, width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) + 12, gap: 14 }}
        />
      )}
      <SelectionModal visible={picking} title="¿Dónde buscás?" options={[ALL, ...provinces]} value={province || ALL} searchable={provinces.length > 8} onSelect={(v) => setProvince(v === ALL ? "" : v)} onClose={() => setPicking(false)} />
    </SafeAreaView>
  );
}
