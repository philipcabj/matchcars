// components/CarCard.tsx
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useCompare } from "@/contexts/CompareContext";
import { useTheme } from "@/contexts/ThemeContext";
import { usePriceSuggestion } from "@/hooks/usePriceSuggestion";
import { db } from "@/lib/firebase";
import { logger } from "@/lib/logger";
import { canHavePublicAgencyPage, isDealerPlan } from "@/lib/planChecks";
import { priceDropPercent } from "@/lib/priceDrop";
import { getPriceTag } from "@/lib/priceTag";
import { playLikeSound } from "@/lib/sounds";
import type { Vehicle } from "@/types/vehicle";
import { CARD_IMAGE, getOptimizedImageUrl } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { Image as ExpoImage } from "expo-image";
import { useRouter } from "expo-router";
import { doc, getDoc } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { Platform, Pressable, Image as RNImage, ScrollView, TouchableOpacity, View } from "react-native";

const STATUS_LABELS: Record<string, { label: string; color: string } | undefined> = {
  sold: { label: "Vendido", color: "#111827" },
  pending: { label: "En revisión", color: "#9A3412" },
  pending_review: { label: "En revisión", color: "#9A3412" },
  rejected: { label: "Rechazado", color: "#B91C1C" },
  blocked: { label: "Bloqueado", color: "#B91C1C" },
};

const shortProvince = (name: string) =>
  /ciudad aut[oó]noma|capital federal/i.test(name) ? "CABA" : name.replace(/ /g, "\u00A0"); // que no se corte en dos renglones

type Props = { vehicle: Vehicle; liked?: boolean; likeDisabled?: boolean; onToggleLike?: () => void; hideLike?: boolean; hideCompare?: boolean; showEdit?: boolean; onEdit?: () => void; compact?: boolean; horizontal?: boolean; onMessage?: () => void; showPriceAnalysis?: boolean; matchScore?: number };

export function CarCard({ vehicle, liked = false, likeDisabled = false, onToggleLike, hideLike = false, hideCompare = false, showEdit = false, onEdit, compact = false, horizontal = false, onMessage, showPriceAnalysis = false, matchScore }: Props) {
  const router = useRouter();
  const { theme } = useTheme();
  const { toggleVehicle, isSelected } = useCompare();
  
  const selected = isSelected(vehicle.id);
  
  const [sellerName, setSellerName] = useState<string | null>(null);
  const [cardWidth, setCardWidth] = useState(0);
  const [activeImageIndex, setActiveImageIndex] = useState(0);

  useEffect(() => {
    const shouldFetch =
      !!vehicle?.userId &&
      isDealerPlan(vehicle?.userPlan) &&
      !sellerName &&
      !vehicle.userName; // Skip if parent already provided the name via userNamesCache
    if (!shouldFetch) return;
    (async () => {
      try {
        const ref = doc(db, "users", String(vehicle.userId));
        const snap = await getDoc(ref);
        if (snap.exists()) {
          const data: any = snap.data();
          const name =
            data?.agencyName ||
            (data?.firstName || data?.lastName
              ? `${data?.firstName ?? ""} ${data?.lastName ?? ""}`.trim()
              : data?.displayName || "Agencia");
          setSellerName(name);
        }
      } catch {}
    })();
  }, [vehicle?.userId, vehicle?.userPlan, sellerName]);
  
  const handleLikePress = async (e: any) => {
    e.stopPropagation();
    if (likeDisabled) return;
    
    // Play sound and haptics
    playLikeSound().catch(() => {});
    try {
      if (Platform.OS !== 'web') {
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
    } catch {}
    
    onToggleLike && onToggleLike();
  };
  
  const isAvailable = !vehicle?.status || vehicle.status === "available";
  // Cada consulta lee avisos parecidos: solo se hace si la etiqueta se va a mostrar.
  const wantsPriceTag = showPriceAnalysis || (isAvailable && !compact && !horizontal && !showEdit && !hideLike);
  const priceSuggestion = usePriceSuggestion(
    wantsPriceTag ? vehicle?.brand || "" : "",
    vehicle?.model || "",
    String(vehicle?.year || ""),
    (vehicle?.currency === "USD" ? "USD" : "ARS"),
    vehicle?.id
  );

  if (!vehicle) return null;

  const priceTag = wantsPriceTag ? getPriceTag(Number(vehicle.price), priceSuggestion, showPriceAnalysis) : null;

  // Gathers cover + gallery photos, tolerating both the normalized Vehicle shape
  // (coverImage/additionalImages) and raw Firestore docs (images.cover/images.gallery)
  // that some screens still pass through directly.
  const anyVehicle: any = vehicle;
  const galleryImages: string[] = (() => {
    const cover = vehicle.coverImage || anyVehicle.images?.cover || (Array.isArray(anyVehicle.images) ? anyVehicle.images[0] : undefined);
    const extra: string[] = Array.isArray(vehicle.additionalImages)
      ? vehicle.additionalImages
      : Array.isArray(anyVehicle.images?.gallery)
      ? anyVehicle.images.gallery
      : [];
    const combined = [cover, ...extra].filter(Boolean) as string[];
    return Array.from(new Set(combined)).slice(0, 6);
  })();

  // 4:3 es el aspect ratio real de la gran mayoría de las fotos subidas (cámaras
  // de celular estándar). Antes el contenedor tenía una altura fija en píxeles
  // bastante más baja que ancha (~2.5:1), lo que con resizeMode="cover" recortaba
  // más de la mitad de cada foto verticalmente y daba sensación de "zoom".
  const IMAGE_ASPECT_RATIO = 4 / 3;
  const showWebArrows = Platform.OS === 'web' && galleryImages.length > 1;
  const webImageIndex = Math.min(activeImageIndex, Math.max(0, galleryImages.length - 1));

  const renderImagePlaceholder = (height: number) => (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: theme.inputBackground }}>
      <Ionicons name="car-sport-outline" size={Math.min(40, height * 0.35)} color={theme.textMuted} />
    </View>
  );

  const legacy: any = vehicle;
  const goToDetail = () => router.push(`/car/${vehicle.id}`);
  const title = [vehicle.brand, vehicle.model, horizontal ? null : vehicle.version].filter(Boolean).join(" ");
  const province = vehicle.location?.province || vehicle.province;
  const facts = [
    vehicle.year,
    vehicle.km != null ? `${vehicle.km.toLocaleString("es-AR")} km` : null,
    compact && !horizontal ? null : vehicle.gearbox || vehicle.transmission,
    province ? shortProvince(province) : null,
  ].filter(Boolean).join(" · ");
  const price = vehicle.price != null && vehicle.currency
    ? `${vehicle.currency === "USD" ? "US$" : "$"} ${vehicle.price.toLocaleString("es-AR")}`
    : "Consultar";

  const isAgency = canHavePublicAgencyPage(vehicle.userPlan);
  const sellerLabel = isAgency
    ? sellerName || vehicle.userName || "Agencia"
    : vehicle.userName || "Particular";
  const isVerified = isAgency || vehicle.sellerTrustLevel === "verified";
  const reviewCount = vehicle.sellerReviewCount || 0;
  const downPayment = legacy.financing?.downPayment;

  // Datos que suman confianza. Van abajo, en texto, y no tapando la foto.
  const drop = priceDropPercent(vehicle);
  const extras = compact || horizontal ? [] : ([
    drop > 0 && `Bajó ${drop}%`,
    vehicle.singleOwner && "Único dueño",
    vehicle.serviceRecords && "Services al día",
    downPayment > 0 && `Anticipo ${vehicle.currency === "USD" ? "US$" : "$"} ${Number(downPayment).toLocaleString("es-AR")}`,
  ].filter(Boolean) as string[]);

  const status = STATUS_LABELS[vehicle.status as string];

  const renderSeller = () => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1, minHeight: 20 }}>
      <Text style={{ fontSize: 14, fontWeight: "500", color: theme.textMuted, flexShrink: 1 }} numberOfLines={1}>
        {sellerLabel}
      </Text>
      {isVerified && (
        <View
          accessible
          accessibilityLabel={isAgency ? "Agencia verificada" : "Identidad verificada"}
          style={{ width: 17, height: 17, borderRadius: 9, backgroundColor: theme.accentBright, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name="checkmark" size={12} color="#FFFFFF" />
        </View>
      )}
      {reviewCount > 0 && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3, marginLeft: 3 }}>
          <Ionicons name="star" size={13} color={theme.accentBright} />
          <Text style={{ fontSize: 14, fontWeight: "700", color: theme.text }}>
            {Number(vehicle.sellerRating || 0).toFixed(1)}
          </Text>
          <Text style={{ fontSize: 13, color: theme.textMuted }}>({reviewCount})</Text>
        </View>
      )}
    </View>
  );

  const renderPriceTag = () =>
    priceTag && (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, backgroundColor: priceTag.good ? theme.goodBackground : theme.badgeBackground }}>
        <Ionicons name={priceTag.icon} size={13} color={priceTag.good ? theme.goodText : theme.text} />
        <Text style={{ fontSize: 13, fontWeight: "700", color: priceTag.good ? theme.goodText : theme.text }}>{priceTag.text}</Text>
      </View>
    );

  const renderStatus = (small?: boolean) =>
    status && (
      <View pointerEvents="none" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(17,24,39,0.5)", alignItems: "center", justifyContent: "center" }}>
        <View style={{ backgroundColor: "#FFFFFF", borderRadius: 99, paddingHorizontal: small ? 10 : 16, paddingVertical: small ? 4 : 8 }}>
          <Text style={{ fontSize: small ? 12 : 16, fontWeight: "800", color: status.color }}>{status.label}</Text>
        </View>
      </View>
    );

  const canCompare = !showEdit && !hideCompare && vehicle.status !== "sold" && Platform.OS !== "web";
  const canLike = !showEdit && !hideLike && Platform.OS !== "web";

  // Mismo botón en las dos versiones: sobre la foto va blanco, en la lista va liso.
  const renderRoundButton = (opts: { icon: string; color: string; label: string; onPress: (e: any) => void; background?: string; disabled?: boolean; selected?: boolean }) => (
    <Pressable
      onPress={opts.onPress}
      disabled={opts.disabled}
      accessibilityRole="button"
      accessibilityLabel={opts.label}
      accessibilityState={{ disabled: !!opts.disabled, selected: !!opts.selected }}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: opts.background ?? "transparent",
        opacity: opts.disabled ? 0.5 : 1,
        transform: [{ scale: pressed ? 0.92 : 1 }],
      })}
    >
      <Ionicons name={opts.icon as any} size={22} color={opts.color} />
    </Pressable>
  );

  const renderActions = (overPhoto: boolean) => {
    const idle = overPhoto ? "#111827" : theme.textMuted;
    return (
      <>
        {canCompare && renderRoundButton({
          icon: "git-compare-outline",
          color: selected ? (overPhoto ? "#FFFFFF" : theme.accent) : idle,
          background: overPhoto ? (selected ? "#EA580C" : "#FFFFFF") : undefined,
          label: selected ? "Quitar de la comparación" : "Comparar",
          selected,
          onPress: (e) => { e.stopPropagation(); toggleVehicle(vehicle); },
        })}
        {canLike && renderRoundButton({
          icon: liked ? "heart" : "heart-outline",
          color: liked ? "#EA580C" : idle,
          background: overPhoto ? "#FFFFFF" : undefined,
          label: liked ? "Quitar de guardados" : "Guardar",
          disabled: likeDisabled,
          selected: liked,
          onPress: handleLikePress,
        })}
      </>
    );
  };

  const cardShell = {
    ...cardElevation,
    marginBottom: compact ? 12 : 16,
    borderRadius: horizontal ? 20 : 24,
    backgroundColor: theme.card,
    opacity: vehicle.status === "sold" ? 0.8 : 1,
  };

  if (horizontal) {
    return (
      <View style={[cardShell, { flexDirection: "row", alignItems: "center", padding: 10, gap: 12 }]}>
        <Pressable
          onPress={goToDetail}
          accessibilityRole="button"
          accessibilityLabel={`Ver ${title}, ${price}`}
          style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 12 }}
        >
          <View style={{ width: 108, height: 84, borderRadius: 13, overflow: "hidden", backgroundColor: theme.inputBackground }}>
            {galleryImages.length === 0 ? (
              renderImagePlaceholder(84)
            ) : (
              <ExpoImage
                source={{ uri: getOptimizedImageUrl(galleryImages[0], CARD_IMAGE) }}
                style={{ width: "100%", height: "100%" }}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={200}
                onError={(e) => logger.log("Error loading image:", galleryImages[0], e.error)}
              />
            )}
            {renderStatus(true)}
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text numberOfLines={2} style={{ fontSize: 16, lineHeight: 20, fontWeight: "800", letterSpacing: -0.3, color: theme.title }}>{title}</Text>
            <Text numberOfLines={2} style={{ fontSize: 13, fontWeight: "500", color: theme.textMuted }}>{facts}</Text>
            <Text style={{ fontSize: 18, fontWeight: "800", letterSpacing: -0.5, color: theme.price }}>{price}</Text>
            {drop > 0 && <Text style={{ fontSize: 13, fontWeight: "700", color: theme.goodText }}>Bajó {drop}%</Text>}
            {renderPriceTag()}
          </View>
        </Pressable>
        {(canLike || canCompare) && <View>{renderActions(false)}</View>}
      </View>
    );
  }

  return (
    <View style={cardShell}>
      <View style={{ borderRadius: 24, overflow: "hidden" }}>
        <View
          onLayout={(e) => setCardWidth(e.nativeEvent.layout.width)}
          style={{ width: "100%", aspectRatio: IMAGE_ASPECT_RATIO, backgroundColor: theme.inputBackground, overflow: "hidden" }}
        >
            {galleryImages.length === 0 ? (
              <Pressable onPress={goToDetail} style={{ width: '100%', height: '100%' }}>
                {renderImagePlaceholder(cardWidth > 0 ? cardWidth / IMAGE_ASPECT_RATIO : (compact ? 150 : 240))}
              </Pressable>
            ) : Platform.OS !== 'web' && galleryImages.length > 1 && cardWidth > 0 ? (
              <>
                <ScrollView
                  horizontal
                  pagingEnabled
                  showsHorizontalScrollIndicator={false}
                  onMomentumScrollEnd={(e) => {
                    const idx = Math.round(e.nativeEvent.contentOffset.x / cardWidth);
                    setActiveImageIndex(Math.max(0, Math.min(galleryImages.length - 1, idx)));
                  }}
                >
                  {galleryImages.map((uri, idx) => (
                    <Pressable key={`${vehicle.id}-${idx}`} onPress={goToDetail} style={{ width: cardWidth, height: cardWidth / IMAGE_ASPECT_RATIO }}>
                      <ExpoImage
                        source={{ uri: getOptimizedImageUrl(uri, CARD_IMAGE) }}
                        style={{ width: "100%", height: "100%" }}
                        contentFit="cover"
                        cachePolicy="memory-disk"
                        transition={200}
                        onError={(e) => logger.log("Error loading image:", uri, e.error)}
                      />
                    </Pressable>
                  ))}
                </ScrollView>
                <View pointerEvents="none" style={{ position: 'absolute', bottom: 8, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 4 }}>
                  {galleryImages.map((_, idx) => (
                    <View
                      key={idx}
                      style={{
                        width: idx === activeImageIndex ? 14 : 6,
                        height: 6,
                        borderRadius: 3,
                        backgroundColor: idx === activeImageIndex ? '#FFFFFF' : 'rgba(255,255,255,0.5)',
                      }}
                    />
                  ))}
                </View>
              </>
            ) : (
              <>
                <Pressable onPress={goToDetail} style={{ width: "100%", height: "100%" }}>
                  {Platform.OS === 'web' ? (
                    <RNImage
                      source={{ uri: getOptimizedImageUrl(galleryImages[webImageIndex], CARD_IMAGE) }}
                      style={{ width: "100%", height: "100%" }}
                      resizeMode="cover"
                      onError={(e) => logger.log("Web Image Error (Vertical):", galleryImages[webImageIndex], e.nativeEvent)}
                    />
                  ) : (
                    <ExpoImage
                      source={{ uri: getOptimizedImageUrl(galleryImages[0], CARD_IMAGE) }}
                      style={{ width: "100%", height: "100%" }}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                      transition={200}
                      onError={(e) => logger.log("Error loading image:", galleryImages[0], e.error)}
                    />
                  )}
                  {galleryImages.length > 1 && !showWebArrows && (
                    <View style={{ position: 'absolute', bottom: 8, right: 8, flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 10 }}>
                      <Ionicons name="images-outline" size={11} color="#FFF" />
                      <Text style={{ color: '#FFF', fontSize: 10, fontWeight: '700' }}>{galleryImages.length}</Text>
                    </View>
                  )}
                </Pressable>
                {showWebArrows && (
                  <>
                    {webImageIndex > 0 && (
                      <TouchableOpacity
                        activeOpacity={0.8}
                        accessibilityLabel="Foto anterior"
                        onPress={(e) => { e.stopPropagation(); setActiveImageIndex((i) => Math.max(0, i - 1)); }}
                        style={{ position: 'absolute', left: 6, top: '50%', marginTop: -14, width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Ionicons name="chevron-back" size={18} color="#FFF" />
                      </TouchableOpacity>
                    )}
                    {webImageIndex < galleryImages.length - 1 && (
                      <TouchableOpacity
                        activeOpacity={0.8}
                        accessibilityLabel="Foto siguiente"
                        onPress={(e) => { e.stopPropagation(); setActiveImageIndex((i) => Math.min(galleryImages.length - 1, i + 1)); }}
                        style={{ position: 'absolute', right: 6, top: '50%', marginTop: -14, width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Ionicons name="chevron-forward" size={18} color="#FFF" />
                      </TouchableOpacity>
                    )}
                    <View pointerEvents="none" style={{ position: 'absolute', bottom: 8, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 4 }}>
                      {galleryImages.map((_, idx) => (
                        <View
                          key={idx}
                          style={{
                            width: idx === webImageIndex ? 14 : 6,
                            height: 6,
                            borderRadius: 3,
                            backgroundColor: idx === webImageIndex ? '#FFFFFF' : 'rgba(255,255,255,0.5)',
                          }}
                        />
                      ))}
                    </View>
                  </>
                )}
              </>
            )}
          {renderStatus()}
        </View>

        <View pointerEvents="none" style={{ position: "absolute", top: 12, left: 12, gap: 6, alignItems: "flex-start" }}>
          {vehicle.isFeatured && (
            <View style={{ backgroundColor: "#111827", borderRadius: 99, paddingHorizontal: 11, paddingVertical: 5 }}>
              <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "700" }}>Destacado</Text>
            </View>
          )}
          {matchScore !== undefined && matchScore > 0 && (
            <View style={{ backgroundColor: "#FFEDE0", borderRadius: 99, paddingHorizontal: 11, paddingVertical: 5 }}>
              <Text style={{ color: "#9A3412", fontSize: 12, fontWeight: "700" }}>{matchScore}% para vos</Text>
            </View>
          )}
        </View>

        <Pressable
          onPress={goToDetail}
          accessibilityRole="button"
          accessibilityLabel={`Ver ${title}, ${facts}, ${price}`}
          style={{ paddingHorizontal: compact ? 14 : 16, paddingTop: compact ? 12 : 14, paddingBottom: compact ? 14 : 16, gap: 3 }}
        >
          {/* La compacta va en fila: un renglón por dato para que todas midan igual. */}
          <Text numberOfLines={compact ? 1 : 2} style={{ fontSize: compact ? 16 : 19, lineHeight: compact ? 20 : 23, fontWeight: "800", letterSpacing: -0.4, color: theme.title }}>{title}</Text>
          <Text numberOfLines={compact ? 1 : 2} style={{ fontSize: compact ? 14 : 15, fontWeight: "500", color: theme.textMuted }}>{facts}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6, paddingVertical: 3 }}>
            <Text style={{ fontSize: compact ? 20 : 27, lineHeight: compact ? 25 : 32, fontWeight: "800", letterSpacing: compact ? -0.5 : -0.8, color: theme.price }}>{price}</Text>
            {renderPriceTag()}
          </View>
          {renderSeller()}
          {extras.length > 0 && (
            <Text style={{ fontSize: 14, fontWeight: "600", color: theme.text }}>{extras.join(" · ")}</Text>
          )}
          {showEdit && vehicle.publicationCode && (
            <Text style={{ fontSize: 13, color: theme.textMuted }}>#{vehicle.publicationCode}</Text>
          )}
        </Pressable>

        <View style={{ position: "absolute", top: 12, right: 12, flexDirection: "row", gap: 8 }}>
          {showEdit
            ? renderRoundButton({
                icon: "create-outline",
                color: "#111827",
                background: "#FFFFFF",
                label: "Editar aviso",
                onPress: (e) => {
                  e.stopPropagation();
                  if (onEdit) onEdit();
                  else router.push(`/car/${vehicle.id}?edit=true`);
                },
              })
            : renderActions(true)}
        </View>

        {onMessage && vehicle.status !== "sold" && (
          <View style={{ position: "absolute", right: 8, bottom: 6 }}>
            {renderRoundButton({
              icon: "chatbubble-outline",
              color: theme.text,
              label: "Mandar mensaje",
              onPress: (e) => { e.stopPropagation(); onMessage(); },
            })}
          </View>
        )}
      </View>
    </View>
  );
}

export function CarCardSkeleton() {
  const { theme } = useTheme();
  const bar = (width: `${number}%`, height: number) => (
    <View style={{ width, height, borderRadius: 8, backgroundColor: theme.badgeBackground }} />
  );
  return (
    <View style={{ ...cardElevation, borderRadius: 24, marginBottom: 16, backgroundColor: theme.card }}>
      <View style={{ borderRadius: 24, overflow: "hidden" }}>
        <View style={{ aspectRatio: 4 / 3, backgroundColor: theme.badgeBackground }} />
        <View style={{ padding: 16, gap: 9 }}>
          {bar("75%", 20)}
          {bar("55%", 15)}
          {bar("45%", 26)}
        </View>
      </View>
    </View>
  );
}
