// Ficha del auto tal como la ve quien mira el aviso (y el dueño, con sus
// herramientas). Los datos y las acciones los maneja app/car/[id].tsx.
import { CarCard } from "@/components/cards/carcard";
import { ReplayableVideo } from "@/components/car/ReplayableVideo";
import { DownloadAppBanner } from "@/components/DownloadAppBanner";
import { PriceMeter } from "@/components/car/PriceMeter";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useTheme } from "@/contexts/ThemeContext";
import type { PriceSuggestion } from "@/hooks/usePriceSuggestion";
import type { MatchScoreDetail } from "@/lib/matchScore";
import { canHavePublicAgencyPage } from "@/lib/planChecks";
import { priceDropPercent } from "@/lib/priceDrop";
import { getPriceTag } from "@/lib/priceTag";
import type { Offer } from "@/types/commerce";
import type { Vehicle } from "@/types/vehicle";
import { getOptimizedImageUrl, type CdnOptions } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { ResizeMode } from "expo-av";
import { Image as ExpoImage } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import React, { useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleProp, View, ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const HERO_IMAGE: CdnOptions = { width: 400, aspect: "4:3" };
const TILE_IMAGE: CdnOptions = { width: 200, aspect: "4:3" };
const isWeb = Platform.OS === "web";

export type OwnerProfile = {
  photoURL?: string;
  initials: string;
  avatarColor: string;
  plan?: string;
  trustLevel?: string;
  sellerRating?: number;
  sellerReviewCount?: number;
  kycStatus?: string;
  salesCount?: number;
};

type MediaItem = { type: "image" | "video"; uri: string };

type Props = {
  vehicle: Vehicle & { fuel?: string };
  media: MediaItem[];
  width: number;
  owner: OwnerProfile | null;
  similar: Vehicle[];
  isOwner: boolean;
  signedIn: boolean;
  canReactivate: boolean;
  canSeeMetrics: boolean; // el plan del dueño incluye el análisis de precio
  market: PriceSuggestion;
  match: MatchScoreDetail | null;
  offer: (Offer & { id: string }) | null;
  liked: boolean;
  alertOn: boolean;
  alertLoading: boolean;
  recommendation: React.ReactNode;
  showProHint: boolean;
  onBack: () => void;
  onHome: () => void;
  onShare: () => void;
  onLike: () => void;
  onAlert: () => void;
  onMessage: () => void;
  onOffer: () => void;
  onCancelDeal: () => void;
  onReactivate: () => void;
  onEdit: () => void;
  onPdf: () => void;
  onOpenMedia: (index: number) => void;
};

const toDate = (value: any): Date | null => {
  if (!value) return null;
  const date = value.toDate ? value.toDate() : value.seconds ? new Date(value.seconds * 1000) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};
const money = (amount: number, currency?: string) => `${currency === "USD" ? "US$" : "$"} ${Number(amount).toLocaleString("es-AR")}`;
const shortPlace = (name: string) => (/ciudad aut[oó]noma|capital federal/i.test(name) ? "CABA" : name);

function Card({ children, style, glow }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; glow?: boolean }) {
  const { theme } = useTheme();
  return (
    <View style={[cardElevation, { backgroundColor: theme.card, borderRadius: 24 }]}>
      <View style={[{ borderRadius: 24, overflow: "hidden", padding: 18, gap: 12 }, style]}>
        {glow && <GlowBackground />}
        {children}
      </View>
    </View>
  );
}

// Título de sección de los reels: negro, con el final en naranja.
function Title({ children, accent, end = "." }: { children?: string; accent: string; end?: string }) {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="header" style={{ fontSize: 26, lineHeight: 31, fontWeight: "800", letterSpacing: -0.8, color: theme.title, flexShrink: 1 }}>
      {children ? `${children} ` : ""}
      <Text style={{ color: theme.accent, fontWeight: "800" }}>{accent}</Text>
      {end}
    </Text>
  );
}

function CheckRow({ label, ok = true, style }: { label: string; ok?: boolean; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityLabel={ok ? label : `No coincide: ${label}`} style={[{ flexDirection: "row", alignItems: "center", gap: 10 }, style]}>
      <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: ok ? theme.accentBright : theme.badgeBackground }}>
        <Ionicons name={ok ? "checkmark" : "close"} size={15} color={ok ? "#FFFFFF" : theme.textMuted} />
      </View>
      <Text style={{ flex: 1, fontSize: 15, fontWeight: "600", color: ok ? theme.text : theme.textMuted }}>{label}</Text>
    </View>
  );
}

function ActionRow({ icon, title, detail, onPress, trailing, last }: { icon: string; title: string; detail: string; onPress?: () => void; trailing?: React.ReactNode; last?: boolean }) {
  const { theme } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={`${title}. ${detail}`}
      style={({ pressed }) => ({
        minHeight: 64,
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
        paddingVertical: 12,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: theme.border,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Ionicons name={icon as any} size={25} color={theme.accent} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 16, fontWeight: "700", color: theme.text }}>{title}</Text>
        <Text style={{ fontSize: 14, color: theme.textMuted }}>{detail}</Text>
      </View>
      {trailing ?? (onPress && <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />)}
    </Pressable>
  );
}

function DataRow({ label, value, last }: { label: string; value: string; last?: boolean }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 16, paddingVertical: 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: theme.border }}>
      <Text style={{ fontSize: 15, color: theme.textMuted }}>{label}</Text>
      <Text style={{ flex: 1, textAlign: "right", fontSize: 15, fontWeight: "700", color: theme.text }}>{value}</Text>
    </View>
  );
}

function RoundButton({ icon, label, onPress, color = "#111827", selected }: { icon: string; label: string; onPress: () => void; color?: string; selected?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => [cardElevation, { width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", transform: [{ scale: pressed ? 0.92 : 1 }] }]}
    >
      <Ionicons name={icon as any} size={22} color={color} />
    </Pressable>
  );
}

function BottomButton({ label, onPress, filled, disabled }: { label: string; onPress: () => void; filled?: boolean; disabled?: boolean }) {
  const { theme } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 54,
        paddingHorizontal: 10,
        borderRadius: 16,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: disabled ? theme.badgeBackground : filled ? theme.buttonBackground : "transparent",
        borderWidth: filled || disabled ? 0 : 2,
        borderColor: theme.text,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <Text style={{ fontSize: 18, fontWeight: "800", letterSpacing: -0.4, color: disabled ? theme.textMuted : filled ? theme.buttonText : theme.text }}>{label}</Text>
    </Pressable>
  );
}

const FINANCING_TYPES: Record<string, string> = { propio: "Del vendedor", banco: "Banco", sin_interes: "Sin interés" };

export function CarDetailView(props: Props) {
  const { vehicle, media, width, owner, isOwner, market, match, offer } = props;
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const heroRef = useRef<ScrollView>(null);
  const [mediaIndex, setMediaIndex] = useState(0);
  const [solidHeader, setSolidHeader] = useState(false);
  const [showFinancing, setShowFinancing] = useState(false);
  const [showAllFeatures, setShowAllFeatures] = useState(false);
  const [showDescription, setShowDescription] = useState(false);

  // 4:3 es la proporción de casi todas las fotos: se le suma lo que tapa la
  // barra de estado y el borde de la primera tarjeta.
  const heroHeight = Math.round(width * 0.75) + insets.top + 10;
  const isSold = vehicle.status === "sold";
  const isBuyer = props.signedIn && !isOwner && !isWeb;
  const currency = vehicle.currency;
  const price = Number(vehicle.price) || 0;
  const title = [vehicle.brand, vehicle.model].filter(Boolean).join(" ") || vehicle.title || "Auto sin título";
  const priceText = price && currency ? money(price, currency) : "Consultar precio";
  const tag = isSold || (isOwner && !props.canSeeMetrics) ? null : getPriceTag(price, market, isOwner);
  const drop = priceDropPercent(vehicle);

  const published = toDate(vehicle.createdAt);
  const days = published ? Math.max(0, Math.floor((Date.now() - published.getTime()) / 86400000)) : null;
  const inDemand = !isSold && (((vehicle.views ?? 0) > 50 && days !== null && days < 7) || (vehicle.likesCount ?? 0) > 5);

  const province = vehicle.location?.province || vehicle.province;
  const city = vehicle.location?.city || vehicle.city;
  const facts = [
    ["Kilómetros", vehicle.km != null ? vehicle.km.toLocaleString("es-AR") : "Sin datos"],
    ["Caja", vehicle.gearbox || vehicle.transmission || "Sin datos"],
    ["Combustible", vehicle.fuelType || vehicle.fuel || "Sin datos"],
    ["Ubicación", province ? shortPlace(province) : "Sin datos"],
  ];

  const acceptsTradeIn = !!(vehicle.flags?.tradeIn || vehicle.acceptsTradeIn) || vehicle.operationType === "swap";
  const fin = vehicle.financing;
  const financing = vehicle.acceptsFinancing && fin
    ? ([
        fin.type && ["Tipo", [FINANCING_TYPES[fin.type] ?? fin.type, fin.type === "banco" && fin.entity].filter(Boolean).join(" · ")],
        fin.downPayment && ["Anticipo", money(fin.downPayment, currency)],
        fin.months && ["Cuotas", fin.monthlyPayment ? `${fin.months} de ${money(fin.monthlyPayment, currency)}` : String(fin.months)],
        fin.type !== "sin_interes" && fin.rate && ["Tasa anual", `${fin.rate}%`],
      ].filter(Boolean) as string[][])
    : [];
  const financingDetail = financing.length
    ? [
        fin?.downPayment && `Anticipo ${money(fin.downPayment, currency)}`,
        fin?.months && fin.monthlyPayment && `${fin.months} cuotas de ${money(fin.monthlyPayment, currency)}`,
      ].filter(Boolean).join(" · ") || "Mirá las condiciones"
    : "El vendedor ofrece financiación";

  const pros = [
    vehicle.singleOwner && "Único dueño",
    vehicle.serviceRecords && "Service oficial",
    vehicle.vtvValid && "VTV al día",
    vehicle.papersUpToDate && "Papeles al día",
    vehicle.warranty && "En garantía",
    vehicle.immediateDelivery && "Entrega ya",
  ].filter(Boolean) as string[];

  const specs = [
    ["Versión", vehicle.version],
    ["Año", vehicle.year],
    ["Motor", vehicle.engine],
    ["Carrocería", vehicle.bodyType],
    ["Dirección", vehicle.wheelType],
    ["Airbags", vehicle.airbags],
    ["Levantavidrios", vehicle.windowsAuto],
  ].filter(([, value]) => value).map(([label, value]) => [String(label), String(value)]);
  const features = vehicle.features ?? [];
  const visibleFeatures = showAllFeatures ? features : features.slice(0, 8);

  const isAgency = canHavePublicAgencyPage(owner?.plan || "") || canHavePublicAgencyPage(vehicle.userPlan || "");
  const trust = owner?.trustLevel ?? vehicle.sellerTrustLevel;
  const isVerified = isAgency || trust === "verified" || owner?.kycStatus === "verified";
  const reviews = owner?.sellerReviewCount ?? vehicle.sellerReviewCount ?? 0;
  const rating = Number(owner?.sellerRating ?? vehicle.sellerRating ?? 0);
  const sellerKind = isAgency ? "Agencia verificada"
    : owner?.kycStatus === "verified" ? "Identidad verificada"
    : trust === "verified" ? "Vendedor verificado"
    : trust === "active" ? "Vendedor activo"
    : "Particular";
  const sales = owner?.salesCount ?? 0;
  const description = vehicle.description?.trim() ?? "";
  const sellingReason = /^otros?$/i.test(vehicle.sellingReason?.trim() ?? "") ? "" : vehicle.sellingReason;
  const longDescription = description.length > 220 || description.split("\n").length > 5;

  const priceHistory = [...(vehicle.priceHistory ?? [])].sort((a, b) => (toDate(b.changedAt)?.getTime() ?? 0) - (toDate(a.changedAt)?.getTime() ?? 0));
  const updated = toDate(vehicle.updatedAt);

  const offerOpen = !!offer && !["rejected", "withdrawn", "expired"].includes(offer.status);
  const offerAccepted = offer?.status === "accepted";
  const offerCountered = offer?.status === "countered";
  const useCounter = (offerAccepted || offerCountered) && !!offer?.counterAmount;

  // Fotos chicas del medio: las que siguen a la portada, con el video primero.
  const tiles = media
    .map((item, index) => ({ ...item, index }))
    .slice(1)
    .sort((a, b) => Number(b.type === "video") - Number(a.type === "video"))
    .slice(0, 2);

  const goToMedia = (index: number) => {
    heroRef.current?.scrollTo({ x: index * width, y: 0, animated: true });
    setMediaIndex(index);
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={(e) => {
          const solid = e.nativeEvent.contentOffset.y > heroHeight - insets.top - 90;
          if (solid !== solidHeader) setSolidHeader(solid);
        }}
        contentContainerStyle={{ paddingBottom: 28 }}
      >
        <View style={{ height: heroHeight, backgroundColor: theme.badgeBackground }}>
          {media.length === 0 ? (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 6 }}>
              <Ionicons name="car-sport-outline" size={48} color={theme.textMuted} />
              <Text style={{ fontSize: 15, color: theme.textMuted }}>Todavía no tiene fotos</Text>
            </View>
          ) : (
            <ScrollView
              ref={heroRef}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(e) => setMediaIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
            >
              {media.map((item, index) => (
                <View key={`${item.uri}-${index}`} style={{ width, height: heroHeight, backgroundColor: item.type === "video" ? "#000000" : undefined }}>
                  {item.type === "video" ? (
                    // Los controles del video quedarían debajo de la tarjeta blanca.
                    <ReplayableVideo uri={item.uri} style={{ width: "100%", height: heroHeight - 30 }} resizeMode={ResizeMode.COVER} shouldPlay={mediaIndex === index} isMuted />
                  ) : (
                    <Pressable onPress={() => props.onOpenMedia(index)} accessibilityRole="imagebutton" accessibilityLabel={`Ampliar foto ${index + 1} de ${media.length}`} style={{ flex: 1 }}>
                      <ExpoImage source={{ uri: getOptimizedImageUrl(item.uri, HERO_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                    </Pressable>
                  )}
                </View>
              ))}
            </ScrollView>
          )}
          {insets.top > 0 && <LinearGradient pointerEvents="none" colors={theme.statusBarStyle === "dark-content" ? ["rgba(255,255,255,0.65)", "rgba(255,255,255,0)"] : ["rgba(14,17,23,0.65)", "rgba(14,17,23,0)"]} style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top + 6 }} />}
          {media.length > 1 && (
            <View pointerEvents="none" style={{ position: "absolute", right: 16, bottom: 40, backgroundColor: "#111827", borderRadius: 99, paddingHorizontal: 12, paddingVertical: 5 }}>
              <Text style={{ color: "#FFFFFF", fontSize: 13, fontWeight: "700" }}>{mediaIndex + 1} de {media.length}</Text>
            </View>
          )}
          {isWeb && media.length > 1 && (
            <View pointerEvents="box-none" style={{ position: "absolute", left: 12, right: 12, top: heroHeight / 2 - 22, flexDirection: "row", justifyContent: "space-between" }}>
              {mediaIndex > 0 ? <RoundButton icon="chevron-back" label="Foto anterior" onPress={() => goToMedia(mediaIndex - 1)} /> : <View />}
              {mediaIndex < media.length - 1 && <RoundButton icon="chevron-forward" label="Foto siguiente" onPress={() => goToMedia(mediaIndex + 1)} />}
            </View>
          )}
        </View>

        <View style={{ marginTop: -26, paddingHorizontal: 16, gap: 16 }}>
          <Card>
            {isSold && (
              <View style={{ backgroundColor: theme.ink, borderRadius: 14, padding: 14, gap: 2 }}>
                <Text style={{ color: "#FFFFFF", fontWeight: "800", fontSize: 17 }}>Vendido</Text>
                <Text style={{ color: "#FFFFFF", fontSize: 14 }}>Este auto ya no está disponible.</Text>
                {props.canReactivate && (
                  <Pressable onPress={props.onReactivate} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
                    <Text style={{ color: "#FDBA74", fontWeight: "800", fontSize: 15 }}>Volver a publicarlo</Text>
                  </Pressable>
                )}
              </View>
            )}
            <View style={{ gap: 3 }}>
              <Text accessibilityRole="header" style={{ fontSize: 29, lineHeight: 32, fontWeight: "800", letterSpacing: -0.9, color: theme.title }}>{title}</Text>
              <Text style={{ fontSize: 15, fontWeight: "500", color: theme.textMuted }}>{[vehicle.version, vehicle.year].filter(Boolean).join(" · ")}</Text>
            </View>
            <View style={{ gap: 2 }}>
              <Text adjustsFontSizeToFit numberOfLines={1} style={{ fontSize: price ? 38 : 28, lineHeight: price ? 44 : 34, fontWeight: "800", letterSpacing: -1.1, color: theme.price }}>{priceText}</Text>
              {drop > 0 && (
                <Text style={{ fontSize: 14, fontWeight: "600", color: theme.text }}>
                  Bajó {drop}% · <Text style={{ color: theme.textMuted, textDecorationLine: "line-through" }}>antes {money(vehicle.originalPrice!, currency)}</Text>
                </Text>
              )}
            </View>
            {tag && <PriceMeter tag={tag} market={market} />}
            {(vehicle.negotiablePrice || inDemand) && !isSold && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {[vehicle.negotiablePrice && "Precio charlable", inDemand && "Muy buscado"].filter(Boolean).map((label) => (
                  <View key={String(label)} style={{ backgroundColor: theme.accentSoft, borderRadius: 99, paddingHorizontal: 11, paddingVertical: 5 }}>
                    <Text style={{ fontSize: 13, fontWeight: "700", color: theme.accentSoftText }}>{label}</Text>
                  </View>
                ))}
              </View>
            )}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {facts.map(([label, value]) => (
                <View key={label} accessible accessibilityLabel={`${label}: ${value}`} style={{ flexGrow: 1, flexBasis: "46%", backgroundColor: theme.background, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11 }}>
                  <Text style={{ fontSize: 13, color: theme.textMuted }}>{label}</Text>
                  <Text style={{ fontSize: 17, fontWeight: "800", letterSpacing: -0.3, color: theme.text }}>{value}</Text>
                </View>
              ))}
            </View>
            {isBuyer && !isSold && (
              <Pressable
                onPress={props.onAlert}
                disabled={props.alertLoading}
                accessibilityRole="switch"
                accessibilityState={{ checked: props.alertOn, busy: props.alertLoading }}
                accessibilityLabel="Avisarme si baja de precio"
                style={({ pressed }) => ({ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, borderRadius: 14, backgroundColor: props.alertOn ? theme.accentSoft : theme.background, opacity: pressed ? 0.7 : 1 })}
              >
                {props.alertLoading ? <ActivityIndicator size="small" color={theme.accent} /> : <Ionicons name={props.alertOn ? "notifications" : "notifications-outline"} size={20} color={props.alertOn ? theme.accentSoftText : theme.text} />}
                <Text style={{ flex: 1, fontSize: 15, fontWeight: "700", color: props.alertOn ? theme.accentSoftText : theme.text }}>
                  {props.alertOn ? "Te avisamos si baja de precio" : "Avisame si baja de precio"}
                </Text>
              </Pressable>
            )}
          </Card>

          {isOwner && (
            <Card>
              <Title accent="aviso">Tu</Title>
              <View style={{ flexDirection: "row", gap: 8 }}>
                {[["Vistas", vehicle.views], ["Guardados", vehicle.likesCount]].map(([label, value]) => (
                  <View key={String(label)} style={{ flex: 1, backgroundColor: theme.background, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11 }}>
                    <Text style={{ fontSize: 13, color: theme.textMuted }}>{label}</Text>
                    <Text style={{ fontSize: 22, fontWeight: "800", letterSpacing: -0.5, color: theme.text }}>{(Number(value) || 0).toLocaleString("es-AR")}</Text>
                  </View>
                ))}
              </View>
              {props.showProHint && (
                <Pressable onPress={() => router.push("/(screens)/subscribe")} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
                  <Text style={{ fontSize: 15, fontWeight: "800", color: theme.accent }}>Pasate a PRO y mostralo más</Text>
                </Pressable>
              )}
            </Card>
          )}
          {props.recommendation}

          {match && match.score > 0 && match.breakdown.length > 0 && (
            <Card glow>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                {match.score >= 60 ? <Title accent="para vos">Es</Title> : <Title accent="lo que buscás">Comparado con</Title>}
                <View style={{ backgroundColor: theme.buttonBackground, borderRadius: 99, paddingHorizontal: 14, paddingVertical: 5 }}>
                  <Text style={{ fontSize: 21, fontWeight: "800", letterSpacing: -0.6, color: theme.buttonText }}>{match.score}%</Text>
                </View>
              </View>
              <View style={{ gap: 10 }}>
                {match.breakdown.map((c) => <CheckRow key={c.label} label={c.label} ok={c.matched} />)}
              </View>
            </Card>
          )}

          {!isSold && (
            <Card style={{ paddingBottom: 6, gap: 4 }}>
              <Title accent="como quieras">Compralo</Title>
              <View>
                {acceptsTradeIn && (
                  <ActionRow
                    icon="swap-horizontal"
                    title="Entregá tu auto"
                    detail={vehicle.tradeInWanted ? `Busca: ${vehicle.tradeInWanted}` : isOwner ? "Aceptás permuta" : "Mirá cuánto vale el tuyo"}
                    onPress={isOwner ? undefined : () => router.push("/(screens)/tasador")}
                  />
                )}
                {vehicle.acceptsFinancing && (
                  <>
                    <ActionRow
                      icon="card-outline"
                      title="Pagalo en cuotas"
                      detail={financingDetail}
                      onPress={financing.length ? () => setShowFinancing((v) => !v) : isBuyer ? props.onMessage : undefined}
                      trailing={financing.length ? <Ionicons name={showFinancing ? "chevron-up" : "chevron-down"} size={18} color={theme.textMuted} /> : undefined}
                    />
                    {showFinancing && financing.length > 0 && (
                      <View style={{ backgroundColor: theme.background, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 4, marginVertical: 10 }}>
                        {financing.map(([label, value], i) => <DataRow key={label} label={label} value={value} last={i === financing.length - 1 && !isBuyer} />)}
                        {isBuyer && (
                          <Pressable onPress={props.onMessage} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
                            <Text style={{ fontSize: 15, fontWeight: "800", color: theme.accent }}>Consultar financiación</Text>
                          </Pressable>
                        )}
                      </View>
                    )}
                  </>
                )}
                <ActionRow
                  icon="document-text-outline"
                  title="Transferilo"
                  detail={vehicle.transferibleOnline ? "Listo para transferir online por RUNA" : "Online por RUNA o en el Registro"}
                  onPress={() => router.push({
                    pathname: "/(screens)/como-transferir",
                    params: { price: String(price), currency: currency || "ARS", car: `${title} ${vehicle.year ?? ""}`.trim(), role: isOwner ? "vendedor" : "comprador" },
                  } as any)}
                  last
                />
              </View>
            </Card>
          )}

          {tiles.length > 0 && (
            <View style={{ flexDirection: "row", gap: 10 }}>
              {tiles.map((item, i) => {
                const more = i === tiles.length - 1 && media.length > 3;
                return (
                  <Pressable
                    key={item.index}
                    onPress={() => props.onOpenMedia(more ? 0 : item.index)}
                    accessibilityRole="button"
                    accessibilityLabel={more ? `Ver las ${media.length} fotos` : item.type === "video" ? "Ver el video" : "Ampliar foto"}
                    style={{ flex: 1, height: 132, borderRadius: 20, overflow: "hidden", backgroundColor: item.type === "video" ? "#111827" : theme.badgeBackground }}
                  >
                    {item.type === "image" && <ExpoImage source={{ uri: getOptimizedImageUrl(item.uri, TILE_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" cachePolicy="memory-disk" transition={150} />}
                    {(more || item.type === "video") && (
                      <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center", gap: 4, backgroundColor: item.type === "video" ? undefined : "rgba(17,24,39,0.55)" }}>
                        {item.type === "video" && !more && <Ionicons name="play-circle" size={38} color="#FFFFFF" />}
                        <Text style={{ color: "#FFFFFF", fontSize: 17, fontWeight: "800" }}>{more ? `Ver las ${media.length}` : "Ver el video"}</Text>
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>
          )}

          {pros.length > 0 && (
            <Card>
              <Title accent="a favor">Qué tiene</Title>
              <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 10, columnGap: 6 }}>
                {pros.map((label) => <CheckRow key={label} label={label} style={{ flexBasis: "47%", flexGrow: pros.length === 1 ? 1 : 0 }} />)}
              </View>
              <Text style={{ fontSize: 13, color: theme.textMuted }}>Lo declara el vendedor.</Text>
            </Card>
          )}

          <Card style={{ paddingBottom: longDescription ? 6 : 18 }}>
            <Pressable
              onPress={() => router.push(`/(screens)/user-profile/${vehicle.userId}` as any)}
              disabled={!vehicle.userId}
              accessibilityRole="button"
              accessibilityLabel={`Ver el perfil de ${vehicle.userName || "quien vende"}, ${sellerKind}`}
              style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 14, opacity: pressed ? 0.6 : 1 })}
            >
              <View style={{ width: 56, height: 56, borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.ink }}>
                {owner?.photoURL
                  ? <ExpoImage source={{ uri: owner.photoURL }} style={{ width: 56, height: 56 }} contentFit="cover" />
                  : <Text style={{ color: "#FFFFFF", fontSize: 19, fontWeight: "800" }}>{owner?.initials || (vehicle.userName || "U").slice(0, 2).toUpperCase()}</Text>}
              </View>
              <View style={{ flex: 1, gap: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text numberOfLines={2} style={{ flexShrink: 1, fontSize: 17, fontWeight: "800", letterSpacing: -0.3, color: theme.text }}>{vehicle.userName || "Usuario de MatchCars"}</Text>
                  {isVerified && (
                    <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: theme.accentBright, alignItems: "center", justifyContent: "center" }}>
                      <Ionicons name="checkmark" size={12} color="#FFFFFF" />
                    </View>
                  )}
                </View>
                <Text style={{ fontSize: 14, color: theme.textMuted }}>{[sellerKind, city || (province && shortPlace(province))].filter(Boolean).join(" · ")}</Text>
                {(reviews > 0 || sales > 0) && (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 }}>
                    {reviews > 0 && <Ionicons name="star" size={13} color={theme.accentBright} />}
                    <Text style={{ fontSize: 14, color: theme.textMuted }}>
                      {[
                        reviews > 0 && `${rating.toFixed(1)} (${reviews})`,
                        sales > 0 && (sales === 1 ? "Vendió 1 auto acá" : `Vendió ${sales} autos acá`),
                      ].filter(Boolean).join(" · ")}
                    </Text>
                  </View>
                )}
              </View>
              {!!vehicle.userId && <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />}
            </Pressable>
            {(!!description || !!sellingReason) && (
              <View style={{ borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 12, gap: 8 }}>
                {!!sellingReason && (
                  <Text style={{ fontSize: 15, lineHeight: 22, color: theme.text }}><Text style={{ fontWeight: "700" }}>Por qué lo vende: </Text>{sellingReason}</Text>
                )}
                {!!description && <Text numberOfLines={longDescription && !showDescription ? 5 : undefined} style={{ fontSize: 15, lineHeight: 22, color: theme.text }}>{description}</Text>}
              </View>
            )}
            {longDescription && (
              <Pressable onPress={() => setShowDescription((v) => !v)} accessibilityRole="button" style={{ alignSelf: "flex-start", minHeight: 44, justifyContent: "center" }}>
                <Text style={{ fontSize: 15, fontWeight: "800", color: theme.accent }}>{showDescription ? "Leer menos" : "Leer todo"}</Text>
              </Pressable>
            )}
          </Card>

          {isWeb && <DownloadAppBanner message="Descargá la App para contactar al vendedor" />}

          {(specs.length > 0 || features.length > 0) && (
            <Card style={{ gap: 6 }}>
              <Title accent="técnica">Ficha</Title>
              <View>{specs.map(([label, value], i) => <DataRow key={label} label={label} value={value} last={i === specs.length - 1} />)}</View>
              {features.length > 0 && (
                <View style={{ gap: 8 }}>
                  <Text style={{ fontSize: 16, fontWeight: "800", color: theme.text }}>Equipamiento</Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    {visibleFeatures.map((feature, i) => (
                      <View key={`${feature}-${i}`} style={{ backgroundColor: theme.background, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 7 }}>
                        <Text style={{ fontSize: 14, fontWeight: "500", color: theme.text }}>{feature}</Text>
                      </View>
                    ))}
                  </View>
                  {features.length > 8 && (
                    <Pressable onPress={() => setShowAllFeatures((v) => !v)} accessibilityRole="button" style={{ alignSelf: "flex-start", minHeight: 44, justifyContent: "center" }}>
                      <Text style={{ fontSize: 15, fontWeight: "800", color: theme.accent }}>{showAllFeatures ? "Ver menos" : `Ver los ${features.length}`}</Text>
                    </Pressable>
                  )}
                </View>
              )}
            </Card>
          )}

          <Card style={{ gap: 6 }}>
            <Title accent="del aviso">Historia</Title>
            <View>
              {([
                days !== null && ["Publicado", days === 0 ? "Hoy" : days === 1 ? "Ayer" : `Hace ${days} días`],
                updated && ["Última actualización", updated.toLocaleDateString("es-AR")],
                !isOwner && ["Vistas", (vehicle.views || 0).toLocaleString("es-AR")],
                !isOwner && ["Guardado", vehicle.likesCount === 1 ? "1 vez" : `${vehicle.likesCount || 0} veces`],
                vehicle.publicationCode && ["Código", `#${vehicle.publicationCode}`],
              ].filter(Boolean) as string[][]).map(([label, value], i, all) => <DataRow key={label} label={label} value={value} last={i === all.length - 1} />)}
            </View>
            {priceHistory.length > 1 && (
              <View>
                <Text style={{ fontSize: 16, fontWeight: "800", color: theme.text }}>Cómo fue el precio</Text>
                {priceHistory.map((entry, i) => {
                  const previous = priceHistory[i + 1];
                  const change = previous && previous.currency === entry.currency && previous.price
                    ? Math.round(((entry.price - previous.price) / previous.price) * 100)
                    : 0;
                  return (
                    <DataRow
                      key={i}
                      label={toDate(entry.changedAt)?.toLocaleDateString("es-AR") ?? "Sin fecha"}
                      value={`${money(entry.price, entry.currency)}${change ? ` (${change > 0 ? "+" : ""}${change}%)` : ""}`}
                      last={i === priceHistory.length - 1}
                    />
                  );
                })}
              </View>
            )}
          </Card>

          {!isOwner && (
            <Pressable
              onPress={() => router.push({ pathname: "/report/[id]", params: { id: vehicle.id, type: "vehicle" } })}
              accessibilityRole="button"
              style={{ alignSelf: "center", minHeight: 44, justifyContent: "center", paddingHorizontal: 12 }}
            >
              <Text style={{ fontSize: 14, fontWeight: "600", color: theme.textMuted, textDecorationLine: "underline" }}>Reportar este aviso</Text>
            </Pressable>
          )}
        </View>

        {props.similar.length > 0 && (
          <View style={{ marginTop: 12, gap: 12 }}>
            <View style={{ paddingHorizontal: 16 }}><Title accent="parecidos">Autos</Title></View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingHorizontal: 16, paddingBottom: 12 }}>
              {props.similar.map((v) => (
                <View key={v.id} style={{ width: 270 }}>
                  <CarCard vehicle={v} compact hideLike hideCompare={isWeb} />
                </View>
              ))}
            </ScrollView>
          </View>
        )}
      </ScrollView>

      {/* Botones fijos: sobre la foto van sueltos y al bajar quedan en una barra */}
      <View pointerEvents="box-none" style={{ position: "absolute", top: 0, left: 0, right: 0, paddingTop: insets.top + 4, paddingBottom: 8, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: solidHeader ? theme.card : "transparent", borderBottomWidth: solidHeader ? 1 : 0, borderBottomColor: theme.border }}>
        <RoundButton icon="chevron-back" label="Volver" onPress={props.onBack} />
        <RoundButton icon="home-outline" label="Ir al inicio" onPress={props.onHome} />
        <View pointerEvents="none" style={{ flex: 1 }}>
          {solidHeader && (
            <>
              <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: "800", letterSpacing: -0.3, color: theme.text }}>{title}</Text>
              <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: "700", color: theme.price }}>{priceText}</Text>
            </>
          )}
        </View>
        <RoundButton icon="share-outline" label="Compartir" onPress={props.onShare} />
        {!isOwner && !isWeb && (
          <RoundButton icon={props.liked ? "heart" : "heart-outline"} color={props.liked ? "#EA580C" : undefined} selected={props.liked} label={props.liked ? "Quitar de guardados" : "Guardar"} onPress={props.onLike} />
        )}
      </View>

      {(isBuyer || isOwner) && (
        <View style={{ backgroundColor: theme.card, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 12, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 12), gap: 10 }}>
          {isBuyer && offerOpen && offer && (
            <View>
              <Pressable
                onPress={props.onMessage}
                accessibilityRole="button"
                style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: offerAccepted ? theme.goodBackground : theme.accentSoft }}
              >
                <Ionicons name={offerAccepted ? "checkmark-circle" : "pricetag"} size={18} color={offerAccepted ? theme.goodText : theme.accentSoftText} />
                <Text style={{ flex: 1, fontSize: 14, fontWeight: "700", color: offerAccepted ? theme.goodText : theme.accentSoftText }}>
                  {offerAccepted ? "Oferta aceptada" : offerCountered ? "Te hicieron una contraoferta" : "Tu oferta espera respuesta"}
                  {` · ${money(Number(useCounter ? offer.counterAmount : offer.amount), useCounter ? offer.counterCurrency ?? offer.currency : offer.currency)}`}
                </Text>
                <Ionicons name="chevron-forward" size={18} color={offerAccepted ? theme.goodText : theme.accentSoftText} />
              </Pressable>
              {offerAccepted && (
                <Pressable onPress={props.onCancelDeal} accessibilityRole="button" style={{ alignSelf: "center", minHeight: 44, justifyContent: "center", paddingHorizontal: 12 }}>
                  <Text style={{ fontSize: 14, fontWeight: "600", color: theme.textMuted, textDecorationLine: "underline" }}>Cancelar acuerdo</Text>
                </Pressable>
              )}
            </View>
          )}
          <View style={{ flexDirection: "row", gap: 10 }}>
            {isOwner ? (
              <>
                {!isWeb && <BottomButton label="Ficha PDF" onPress={props.onPdf} />}
                <BottomButton label="Editar aviso" filled onPress={props.onEdit} />
              </>
            ) : isSold ? (
              <BottomButton label="Vendido" disabled onPress={() => {}} />
            ) : (
              <>
                {!offerOpen && <BottomButton label="Ofertar" onPress={props.onOffer} />}
                <BottomButton label="Mensaje" filled onPress={props.onMessage} />
              </>
            )}
          </View>
        </View>
      )}
    </View>
  );
}
