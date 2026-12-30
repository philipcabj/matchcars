import { CarCard } from "@/components/cards/carcard";
import { Header } from "@/components/Header";
import { ReviewCard, Stars, type Review } from "@/components/ReviewCard";
import { ShareSheet } from "@/components/ShareSheet";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { useAgencyProfile } from "@/hooks/useAgencyProfile";
import { trackEvent } from "@/lib/analytics";
import { cdnImage } from "@/lib/cloudinary";
import { db } from "@/lib/firebase";
import { toPerson } from "@/lib/person";
import { waNumber } from "@/lib/phone";
import { canHavePublicAgencyPage } from "@/lib/planChecks";
import { toVehicle } from "@/lib/toVehicle";
import { toMs } from "@/lib/when";
import type { Vehicle } from "@/types/vehicle";
import { CARD_IMAGE, FULL_IMAGE, THUMB_IMAGE } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import Head from "expo-router/head";
import { collection, getDocs, limit, onSnapshot, orderBy, query, updateDoc, where } from "firebase/firestore";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Linking, Platform, Pressable, TextInput, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

const HIDDEN = ["deleted", "pending", "pending_review", "rejected", "blocked"];
const FIRST = 6; // autos que se ven antes de tocar "Ver todos"

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export default function UserProfileScreen() {
  const { theme } = useTheme();
  const { user, blockedUserIds } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ uid?: string; slug?: string }>();
  const { uid, profileData, loading: profileLoading } = useAgencyProfile(params.uid ?? params.slug);

  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [avgDays, setAvgDays] = useState(0);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [tab, setTab] = useState<"active" | "sold">("active");
  const [search, setSearch] = useState("");
  const [brand, setBrand] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [sharing, setSharing] = useState(false);
  const listRef = useRef<FlatList<Vehicle>>(null);
  const stockY = useRef(0);

  const isOwn = !!uid && user?.uid === uid;
  const isBlocked = !!uid && blockedUserIds.includes(uid);
  const isAgency = canHavePublicAgencyPage(profileData?.plan);
  const person = toPerson(profileData);
  const name: string = (isAgency && profileData?.agencyName?.trim()) || (isAgency && person.name === "Usuario" ? "Agencia" : person.name);

  // Los autos guardan una copia del nombre de la agencia: el dueño la pone al día.
  const agencyName = isOwn ? profileData?.agencyName : null;
  useEffect(() => {
    if (!uid || !agencyName) return;
    getDocs(query(collection(db, "vehicles"), where("userId", "==", uid)))
      .then((snap) => Promise.all(snap.docs.filter((v) => v.data().userName !== agencyName).map((v) => updateDoc(v.ref, { userName: agencyName }))))
      .catch(() => {});
  }, [uid, agencyName]);

  useEffect(() => {
    if (!uid) return;
    getDocs(query(collection(db, "reviews"), where("sellerId", "==", uid), orderBy("createdAt", "desc"), limit(20)))
      .then((snap) => setReviews(snap.docs.map((d) => ({ ...(d.data() as any), id: d.id })).filter((r) => r.review).slice(0, 3)))
      .catch(() => {});
  }, [uid]);

  useEffect(() => {
    if (!uid || isBlocked) return;
    setLoading(true);
    return onSnapshot(query(collection(db, "vehicles"), where("userId", "==", uid)), (snap) => {
      const docs = snap.docs.filter((d) => {
        const v = d.data();
        return !HIDDEN.includes(v.status) && (v.published || v.status === "sold");
      });
      docs.sort((a, b) => toMs(b.data().createdAt) - toMs(a.data().createdAt));
      const days = docs.flatMap((d) => {
        const v = d.data();
        const ms = v.status === "sold" ? toMs(v.soldAt ?? v.updatedAt) - toMs(v.createdAt) : 0;
        return ms > 0 && toMs(v.createdAt) ? [ms / 86400000] : [];
      });
      setAvgDays(days.length ? Math.max(1, Math.round(days.reduce((a, b) => a + b, 0) / days.length)) : 0);
      setVehicles(docs.map((d) => toVehicle(d.id, d.data())));
      setFailed(false);
      setLoading(false);
    }, () => { setFailed(true); setLoading(false); });
  }, [uid, isBlocked]);

  const frame = (children: React.ReactNode) => (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header
        showBack
        transparent
        hideRightOptions
        rightContent={
          <>
            <Pressable onPress={() => router.push("/(tabs)")} accessibilityRole="button" accessibilityLabel="Ir al inicio" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="home-outline" size={24} color={theme.text} />
            </Pressable>
            {!!profileData && !isBlocked && (
              <Pressable onPress={() => setSharing(true)} accessibilityRole="button" accessibilityLabel="Compartir el perfil" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="share-outline" size={25} color={theme.text} />
              </Pressable>
            )}
          </>
        }
      />
      {children}
    </SafeAreaView>
  );

  if (profileLoading) return frame(<ActivityIndicator color={theme.accent} style={{ flex: 1 }} />);
  if (!uid || !profileData) return frame(<EmptyState icon="person-outline" title="No encontramos este perfil" text="Puede que ya no exista o que estés sin conexión." action={{ label: "Ver autos", onPress: () => router.push("/(tabs)") }} />);
  if (isBlocked) return frame(<EmptyState icon="ban-outline" title="Bloqueaste a esta persona" text="Por eso no ves sus autos ni sus datos." action={{ label: "Ver otros autos", onPress: () => router.push("/(tabs)") }} />);

  const city = profileData.location?.city ?? profileData.city;
  const province = profileData.location?.province ?? profileData.province;
  const place = [city, province].filter(Boolean).join(", ");
  const address: string = profileData.businessAddress || (profileData.address ? [profileData.address, place].filter(Boolean).join(", ") : "");
  const cover = isAgency ? profileData.coverImage || profileData.bannerUrl : null;
  const hours = profileData.businessHours || profileData.schedule;
  const brands: string[] = profileData.brandSpecialties || [];
  const gallery: string[] = isAgency ? profileData.showroomGallery || [] : [];
  const rating = Number(profileData.sellerRating) || 0;
  const reviewCount: number = profileData.sellerReviewCount || 0;
  const joined = toMs(profileData.createdAt);
  const since = profileData.foundedYear ? `Desde ${profileData.foundedYear}` : joined ? `En MatchCars desde ${new Date(joined).getFullYear()}` : "";
  const url = profileData.slug ? `https://matchcars.app/agencia/${profileData.slug}` : `https://matchcars.app/user-profile/${uid}`;

  const highlightedIds: string[] = profileData.highlightedVehicleIds || [];
  const active = vehicles.filter((v) => v.status !== "sold");
  const highlighted = active.filter((v) => highlightedIds.includes(v.id));
  const sold = vehicles.filter((v) => v.status === "sold");
  const stock = tab === "sold" ? sold : [...highlighted, ...active.filter((v) => !highlighted.includes(v))];
  const brandCount = new Map<string, number>();
  for (const v of stock) if (v.brand) brandCount.set(v.brand, (brandCount.get(v.brand) ?? 0) + 1);
  const topBrands = [...brandCount].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const needle = plain(search.trim());
  const found = stock.filter((v) => (!brand || v.brand === brand) && (!needle || plain([v.brand, v.model, v.version, v.year].filter(Boolean).join(" ")).includes(needle)));
  const filtering = !!brand || !!needle;
  const shown = showAll || filtering ? found : found.slice(0, FIRST);

  const contact = (channel: string, link: string) => {
    trackEvent("contact_click", { channel, profileId: uid, location: "profile" });
    Linking.openURL(link).catch(() => {});
  };
  const openChat = () => router.push(user ? ({ pathname: "/(screens)/chat/[uid]", params: { uid, name } } as any) : "/login");
  const openReviews = () => router.push({ pathname: "/(screens)/reviews/[uid]", params: { uid } });
  const instagram = profileData.instagram?.trim().replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/^@|\/.*$/g, "");
  const website = profileData.website?.trim();

  const card = { ...cardElevation, backgroundColor: theme.card, borderRadius: 24, padding: 18 };
  const cardTitle = { color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800" as const, letterSpacing: -0.5 };

  const button = (label: string, onPress: () => void, icon?: keyof typeof Ionicons.glyphMap, secondary?: boolean) => (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ flexGrow: 1, flexBasis: 140, minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 14, borderRadius: 16, backgroundColor: secondary ? theme.card : theme.buttonBackground, borderWidth: secondary ? 2 : 0, borderColor: theme.text, opacity: pressed ? 0.8 : 1 })}>
      {icon && <Ionicons name={icon} size={20} color={secondary ? theme.text : theme.buttonText} />}
      <Text style={{ color: secondary ? theme.text : theme.buttonText, fontSize: 16, fontWeight: "800" }}>{label}</Text>
    </Pressable>
  );

  const badge = (label: string, icon: keyof typeof Ionicons.glyphMap, good?: boolean) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, backgroundColor: good ? theme.goodBackground : theme.accentSoft }}>
      <Ionicons name={icon} size={14} color={good ? theme.goodText : theme.accentSoftText} />
      <Text style={{ color: good ? theme.goodText : theme.accentSoftText, fontSize: 13, fontWeight: "700" }}>{label}</Text>
    </View>
  );

  const stats = [
    { value: active.length, label: "en venta" },
    { value: sold.length, label: sold.length === 1 ? "vendido" : "vendidos" },
    ...(avgDays ? [{ value: avgDays, label: avgDays === 1 ? "día en vender" : "días en vender" }] : []),
  ];

  const rows: { icon: keyof typeof Ionicons.glyphMap; label: string; hint?: string; onPress?: () => void }[] = [
    ...(address ? [{ icon: "location-outline" as const, label: address, hint: "Cómo llegar", onPress: () => {
      const q = encodeURIComponent(address);
      Linking.openURL(Platform.select({ ios: `maps:0,0?q=${q}`, android: `geo:0,0?q=${q}`, default: `https://www.google.com/maps/search/?api=1&query=${q}` })).catch(() => {});
    } }] : []),
    ...(hours ? [{ icon: "time-outline" as const, label: hours }] : []),
    ...(profileData.phone ? [{ icon: "call-outline" as const, label: "Llamar", hint: profileData.phone, onPress: () => contact("phone", `tel:${String(profileData.phone).replace(/[^\d+]/g, "")}`) }] : []),
    ...(instagram ? [{ icon: "logo-instagram" as const, label: "Instagram", hint: `@${instagram}`, onPress: () => contact("instagram", `https://instagram.com/${instagram}`) }] : []),
    ...(website ? [{ icon: "globe-outline" as const, label: "Sitio web", hint: website.replace(/^https?:\/\//, ""), onPress: () => contact("website", /^https?:\/\//i.test(website) ? website : `https://${website}`) }] : []),
  ];

  const header = (
    <View style={{ gap: 14 }}>
      {isOwn && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 16, paddingRight: 8, paddingVertical: 4, borderRadius: 18, backgroundColor: theme.ink }}>
          <Text style={{ flex: 1, color: "#FFFFFF", fontSize: 15, fontWeight: "600" }}>Así te ven los compradores</Text>
          <Pressable onPress={() => router.push("/(screens)/edit-profile")} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", paddingHorizontal: 12, opacity: pressed ? 0.6 : 1 })}>
            <Text style={{ color: "#FFFFFF", fontSize: 15, fontWeight: "800", textDecorationLine: "underline" }}>Editar</Text>
          </Pressable>
        </View>
      )}

      <View style={[card, { padding: 0 }]}>
        {!!cover && <Image source={{ uri: cdnImage(cover, FULL_IMAGE) }} style={{ width: "100%", aspectRatio: 2.2, borderTopLeftRadius: 24, borderTopRightRadius: 24 }} contentFit="cover" cachePolicy="memory-disk" />}
        <View style={{ padding: 18, gap: 14 }}>
          <View style={{ width: 88, height: 88, marginTop: cover ? -62 : 0, borderRadius: isAgency ? 24 : 44, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.accentSoft, borderWidth: cover ? 4 : 0, borderColor: theme.card }}>
            {person.photoUrl
              ? <Image source={{ uri: cdnImage(person.photoUrl, THUMB_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" cachePolicy="memory-disk" />
              : <Text style={{ color: theme.accentSoftText, fontSize: 32, fontWeight: "800" }}>{isAgency ? name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() : person.initials}</Text>}
          </View>
          <View style={{ gap: 6 }}>
            <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 28, lineHeight: 33, fontWeight: "800", letterSpacing: -0.9 }}>{name}</Text>
            {(!!place || !!since) && <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>{[place, since].filter(Boolean).join(" · ")}</Text>}
            {(isAgency || profileData.kycStatus === "verified") && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 }}>
                {isAgency && badge("Agencia verificada", "checkmark-circle")}
                {profileData.kycStatus === "verified" && badge("Identidad verificada", "shield-checkmark", true)}
              </View>
            )}
          </View>
          {reviewCount > 0 && rating > 0 && (
            <Pressable onPress={openReviews} accessibilityRole="button" accessibilityLabel={`${rating.toFixed(1)} de 5, ${reviewCount} opiniones. Ver opiniones`} style={({ pressed }) => ({ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, opacity: pressed ? 0.6 : 1 })}>
              <Text style={{ color: theme.title, fontSize: 20, fontWeight: "800" }}>{rating.toFixed(1).replace(".", ",")}</Text>
              <Stars rating={rating} />
              <Text style={{ flex: 1, color: theme.textMuted, fontSize: 15 }}>{reviewCount === 1 ? "1 opinión" : `${reviewCount} opiniones`}</Text>
              <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
            </Pressable>
          )}
          {!loading && !failed && sold.length > 0 && (
            <View style={{ flexDirection: "row", paddingVertical: 14, borderTopWidth: 1, borderBottomWidth: isOwn ? 0 : 1, borderColor: theme.border }}>
              {stats.map((s, i) => (
                <View key={s.label} accessible style={{ flex: 1, paddingLeft: i ? 14 : 0, borderLeftWidth: i ? 1 : 0, borderLeftColor: theme.border }}>
                  <Text style={{ color: theme.title, fontSize: 24, lineHeight: 29, fontWeight: "800", letterSpacing: -0.7 }}>{s.value}</Text>
                  <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 18 }}>{s.label}</Text>
                </View>
              ))}
            </View>
          )}
          {!isOwn && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
              {button(profileData.whatsapp ? "Mensaje" : "Mandar mensaje", openChat, "chatbubble-outline")}
              {!!profileData.whatsapp && button("WhatsApp", () => contact("whatsapp", `https://wa.me/${waNumber(String(profileData.whatsapp))}`), "logo-whatsapp", true)}
            </View>
          )}
        </View>
      </View>

      <View onLayout={(e) => { stockY.current = e.nativeEvent.layout.y; }} style={{ gap: 12, marginTop: 6 }}>
        <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 24, lineHeight: 29, fontWeight: "800", letterSpacing: -0.8 }}>{isAgency ? "Sus autos" : "Autos publicados"}</Text>
        {sold.length > 0 && (
          <View accessibilityRole="tablist" style={{ flexDirection: "row", padding: 4, borderRadius: 18, backgroundColor: theme.inputBackground }}>
            {([["active", `En venta (${active.length})`], ["sold", `Vendidos (${sold.length})`]] as const).map(([key, label]) => (
              <Pressable key={key} onPress={() => { setTab(key); setBrand(""); setSearch(""); setShowAll(false); }} accessibilityRole="tab" accessibilityState={{ selected: tab === key }} style={{ flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: tab === key ? theme.ink : "transparent" }}>
                <Text style={{ color: tab === key ? "#FFFFFF" : theme.textMuted, fontSize: 15, fontWeight: "700" }}>{label}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {stock.length > FIRST && (
          <>
            <View style={{ minHeight: 52, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 16, borderRadius: 18, backgroundColor: theme.card, borderWidth: 1, borderColor: theme.badgeBorder }}>
              <Ionicons name="search" size={20} color={theme.textMuted} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                onFocus={() => listRef.current?.scrollToOffset({ offset: Math.max(0, stockY.current - 8), animated: true })}
                placeholder="Marca, modelo o año"
                placeholderTextColor={theme.textMuted}
                accessibilityLabel="Buscar entre sus autos"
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
            {topBrands.length > 1 && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {topBrands.map(([b, count]) => {
                  const on = brand === b;
                  return (
                    <Pressable key={b} onPress={() => setBrand(on ? "" : b)} accessibilityRole="button" accessibilityState={{ selected: on }} style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, borderRadius: 99, borderWidth: 1, borderColor: on ? theme.ink : theme.badgeBorder, backgroundColor: on ? theme.ink : theme.card }}>
                      <Text style={{ color: on ? "#FFFFFF" : theme.text, fontSize: 15, fontWeight: "700" }}>{b}</Text>
                      <Text style={{ color: on ? "#FFFFFF" : theme.textMuted, fontSize: 14, fontWeight: "600" }}>{count}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </>
        )}
        {tab === "active" && highlighted.length > 0 && !filtering && !showAll && stock.length > FIRST && <Text style={{ color: theme.textMuted, fontSize: 15 }}>Primero, los que destaca {isAgency ? "la agencia" : name}.</Text>}
      </View>
    </View>
  );

  const footer = (
    <View style={{ gap: 14 }}>
      {shown.length < found.length && <View style={{ flexDirection: "row" }}>{button(`Ver los ${found.length} autos`, () => setShowAll(true), undefined, true)}</View>}
      {rows.length > 0 && (
        <View style={[card, { paddingVertical: 6 }]}>
          {rows.map((r, i) => (
            <Pressable key={r.icon} onPress={r.onPress} disabled={!r.onPress} accessibilityRole={r.onPress ? "button" : "text"} style={({ pressed }) => ({ minHeight: 58, paddingVertical: 9, flexDirection: "row", alignItems: "center", gap: 14, borderBottomWidth: i === rows.length - 1 ? 0 : 1, borderBottomColor: theme.border, opacity: pressed ? 0.6 : 1 })}>
              <Ionicons name={r.icon} size={23} color={theme.text} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontSize: 16, lineHeight: 21, fontWeight: "600" }}>{r.label}</Text>
                {!!r.hint && <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 14 }}>{r.hint}</Text>}
              </View>
              {r.onPress && <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />}
            </Pressable>
          ))}
        </View>
      )}
      {(!!profileData.description || brands.length > 0 || gallery.length > 0) && (
        <View style={[card, { gap: 12 }]}>
          <Text accessibilityRole="header" style={cardTitle}>{isAgency ? "Sobre la agencia" : `Sobre ${name}`}</Text>
          {!!profileData.description && <Text style={{ color: theme.text, fontSize: 16, lineHeight: 24 }}>{profileData.description}</Text>}
          {brands.length > 0 && <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 22 }}>Se especializa en <Text style={{ color: theme.text, fontWeight: "700" }}>{brands.join(", ")}</Text>.</Text>}
          {gallery.length > 0 && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {gallery.map((uri, i) => <Image key={uri} source={{ uri: cdnImage(uri, CARD_IMAGE) }} accessibilityLabel={`Foto ${i + 1} del local`} style={{ width: "48%", flexGrow: 1, aspectRatio: 4 / 3, borderRadius: 16, backgroundColor: theme.inputBackground }} contentFit="cover" cachePolicy="memory-disk" />)}
            </View>
          )}
        </View>
      )}
      {reviews.length > 0 && (
        <View style={[card, { gap: 16 }]}>
          <Text accessibilityRole="header" style={cardTitle}>Opiniones de compradores</Text>
          {reviews.map((r) => <ReviewCard key={r.id} item={r} />)}
          {reviewCount > reviews.length && (
            <Pressable onPress={openReviews} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", opacity: pressed ? 0.6 : 1 })}>
              <Text style={{ color: theme.accent, fontSize: 16, fontWeight: "700" }}>Ver las {reviewCount} opiniones</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );

  const rowsView = stock.length > 3;
  return (
    <>
      <Head><title>{`${name} | Matchcars`}</title></Head>
      {frame(
        <FlatList
          ref={listRef}
          data={shown}
          key={rowsView ? "filas" : "tarjetas"}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <CarCard vehicle={item} hideLike horizontal={rowsView} compact={rowsView} />}
          ListHeaderComponent={header}
          ListHeaderComponentStyle={{ marginBottom: 14 }}
          ListEmptyComponent={
            loading ? <ActivityIndicator color={theme.accent} style={{ paddingVertical: 32 }} />
            : <Text style={{ color: theme.textMuted, fontSize: 16, lineHeight: 23, textAlign: "center", paddingVertical: 24 }}>{failed ? "No pudimos cargar los autos. Revisá tu conexión y volvé a entrar." : filtering ? "No tiene ningún auto así." : "Ahora no tiene autos en venta."}</Text>
          }
          ListFooterComponent={footer}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) + 12 }}
        />
      )}
      <ShareSheet
        visible={sharing}
        onClose={() => setSharing(false)}
        url={url}
        title={isAgency ? `Conocé la agencia ${name} en Matchcars` : `Mirá el perfil de ${name} en Matchcars`}
        theme={theme}
        shareCardData={isAgency ? { agencyName: name, logoUrl: profileData.logoUrl || person.photoUrl, city, province, rating: rating || null, reviewCount, vehicles: (highlighted.length ? highlighted : active).slice(0, 3) } : undefined}
        analyticsId={uid}
      />
    </>
  );
}
