import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useTheme } from "@/contexts/ThemeContext";
import { usePriceSuggestion } from "@/hooks/usePriceSuggestion";
import { featuredDaysLeft, myCarGroup } from "@/lib/myCarStatus";
import { getPriceTag } from "@/lib/priceTag";
import type { Vehicle } from "@/types/vehicle";
import { FULL_IMAGE, getOptimizedImageUrl } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import React from "react";
import { Pressable, View } from "react-native";

type Props = {
  vehicle: Vehicle;
  showPriceAnalysis: boolean;
  featuredNeverExpires: boolean;
  onFeature: () => void;
  onSold: () => void;
};

// Un aviso propio: cómo le va y qué se puede hacer con él.
export function MyCarCard({ vehicle, showPriceAnalysis, featuredNeverExpires, onFeature, onSold }: Props) {
  const { theme } = useTheme();
  const router = useRouter();
  const group = myCarGroup(vehicle);
  const live = group === "published";
  const market = usePriceSuggestion(
    live && showPriceAnalysis ? vehicle.brand || "" : "",
    vehicle.model || "",
    String(vehicle.year || ""),
    vehicle.currency === "USD" ? "USD" : "ARS",
    vehicle.id,
  );
  const priceTag = live && showPriceAnalysis ? getPriceTag(Number(vehicle.price), market, true) : null;

  const data: any = vehicle; // viene directo de la base: puede tener la foto en images.cover
  const cover = vehicle.coverImage || data.images?.cover || data.images?.gallery?.[0];
  const title = [vehicle.brand, vehicle.model, vehicle.version].filter(Boolean).join(" ");
  const facts = [vehicle.year, vehicle.km != null ? `${Number(vehicle.km).toLocaleString("es-AR")} km` : null, vehicle.publicationCode ? `#${vehicle.publicationCode}` : null].filter(Boolean).join(" · ");
  const price = vehicle.price ? `${vehicle.currency === "USD" ? "US$" : "$"} ${Number(vehicle.price).toLocaleString("es-AR")}` : "Sin precio";

  const good = { background: theme.goodBackground, color: theme.goodText };
  const warn = { background: theme.accentSoft, color: theme.accentSoftText };
  const status = {
    published: { label: "Publicado", ...good },
    review: { label: "En revisión", ...warn },
    hidden: { label: "Oculto", ...warn },
    rejected: { label: vehicle.status === "blocked" ? "Bloqueado" : vehicle.status === "rejected_limit" ? "Sin lugar en tu plan" : "Rechazado", background: "#FEE2E2", color: "#991B1B" },
    sold: { label: vehicle.status === "reserved" ? "Reservado" : "Vendido", ...good },
  }[group];

  const notice =
    group === "review" ? "Lo estamos revisando. Te avisamos cuando esté publicado."
    : group === "hidden" ? (data.senaHold ? "Tiene una seña, por eso nadie más lo ve." : "Los compradores no lo están viendo.")
    : vehicle.status === "rejected" ? (vehicle.rejectionReason ? `Motivo: ${vehicle.rejectionReason}` : "Corregilo y lo volvemos a revisar.")
    : vehicle.status === "rejected_limit" ? (vehicle.rejectedReason || "Mejorá tu plan para publicar más autos.")
    : vehicle.status === "blocked" ? "Lo bloqueó el equipo de MatchCars."
    : vehicle.status === "reserved" ? "Falta que el comprador confirme que lo recibió."
    : null;

  const openCar = () => router.push(`/car/${vehicle.id}`);
  const edit = () => router.push({ pathname: "/car/[id]", params: { id: vehicle.id, edit: "true" } });

  const daysLeft = featuredDaysLeft(vehicle.featuredAt);
  const featured = !!vehicle.isFeatured && (featuredNeverExpires || daysLeft > 0);
  const financed = !!(vehicle.financing?.downPayment || vehicle.financing?.monthlyPayment || vehicle.acceptsFinancing);

  const stats = [
    { label: "vistas", value: vehicle.views ?? 0 },
    { label: "guardados", value: vehicle.likedBy?.length ?? 0 },
    { label: "ofertas", value: vehicle.offerCount ?? 0 },
  ];

  const tools = [
    {
      icon: featured ? "star" : "star-outline",
      label: featured ? "Destacado" : "Destacar",
      detail: featured ? (featuredNeverExpires ? "Activo" : daysLeft === 1 ? "Último día" : `Quedan ${daysLeft} días`) : vehicle.isFeatured ? "Se venció" : "Más visible",
      on: featured,
      onPress: onFeature,
    },
    {
      icon: "cash-outline",
      label: "Financiación",
      detail: financed ? "Activa" : "Agregar",
      on: financed,
      onPress: () => router.push({ pathname: "/(screens)/car-financing/[id]" as any, params: { id: vehicle.id } }),
    },
    {
      icon: "stats-chart-outline",
      label: "Estadísticas",
      detail: "Ver detalle",
      on: false,
      onPress: () => router.push({ pathname: "/(screens)/car-stats/[id]" as any, params: { id: vehicle.id } }),
    },
  ];

  const renderButton = (label: string, onPress: () => void, primary: boolean) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${title}`}
      style={({ pressed }) => ({ flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: primary ? theme.buttonBackground : theme.background, opacity: pressed ? 0.75 : 1 })}
    >
      <Text style={{ fontSize: 16, fontWeight: "800", letterSpacing: -0.2, color: primary ? theme.buttonText : theme.text }}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={{ ...cardElevation, borderRadius: 24, backgroundColor: theme.card, padding: 10, gap: 10, marginBottom: 14 }}>
      <Pressable onPress={openCar} accessibilityRole="button" accessibilityLabel={`Ver ${title}, ${price}, ${status.label}`} style={{ gap: 10 }}>
        <View style={{ width: "100%", height: 150, borderRadius: 17, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.inputBackground }}>
          {cover
            ? <Image source={{ uri: getOptimizedImageUrl(cover, FULL_IMAGE) }} style={{ width: "100%", height: "100%", opacity: live ? 1 : 0.6 }} contentFit="cover" cachePolicy="memory-disk" transition={200} />
            : <Ionicons name="car-sport-outline" size={44} color={theme.textMuted} />}
        </View>
        <View style={{ paddingHorizontal: 6, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
            <Text numberOfLines={2} style={{ flex: 1, fontSize: 18, lineHeight: 22, fontWeight: "800", letterSpacing: -0.4, color: theme.title }}>{title}</Text>
            <View style={{ borderRadius: 99, paddingHorizontal: 11, paddingVertical: 5, backgroundColor: status.background }}>
              <Text style={{ fontSize: 13, fontWeight: "700", color: status.color }}>{status.label}</Text>
            </View>
          </View>
          <Text style={{ fontSize: 14, fontWeight: "500", color: theme.textMuted }}>{facts}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Text style={{ fontSize: 22, lineHeight: 28, fontWeight: "800", letterSpacing: -0.6, color: theme.price }}>{price}</Text>
            {priceTag && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 99, paddingHorizontal: 9, paddingVertical: 4, backgroundColor: priceTag.good ? theme.goodBackground : theme.badgeBackground }}>
                <Ionicons name={priceTag.icon} size={12} color={priceTag.good ? theme.goodText : theme.text} />
                <Text style={{ fontSize: 13, fontWeight: "700", color: priceTag.good ? theme.goodText : theme.text }}>{priceTag.text}</Text>
              </View>
            )}
          </View>
        </View>
      </Pressable>

      {notice && (
        <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: "500", color: theme.text, paddingHorizontal: 6 }}>{notice}</Text>
      )}
      {vehicle.status === "rejected" && <View style={{ flexDirection: "row" }}>{renderButton("Corregir", edit, true)}</View>}
      {vehicle.status === "rejected_limit" && <View style={{ flexDirection: "row" }}>{renderButton("Ver planes", () => router.push("/(screens)/subscribe"), true)}</View>}
      {(group === "review" || group === "hidden") && <View style={{ flexDirection: "row" }}>{renderButton("Editar", edit, false)}</View>}

      {live && (
        <>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {stats.map((s) => (
              <View key={s.label} accessible style={{ flex: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: theme.background }}>
                <Text style={{ fontSize: 21, lineHeight: 25, fontWeight: "800", letterSpacing: -0.6, color: theme.text }}>{s.value.toLocaleString("es-AR")}</Text>
                <Text style={{ fontSize: 13, color: theme.textMuted }}>{s.label}</Text>
              </View>
            ))}
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {tools.map((t) => (
              <Pressable
                key={t.label}
                onPress={t.onPress}
                accessibilityRole="button"
                accessibilityLabel={`${t.label}. ${t.detail}`}
                style={({ pressed }) => ({ flex: 1, minHeight: 72, alignItems: "center", justifyContent: "center", gap: 2, borderRadius: 14, backgroundColor: t.on ? theme.accentSoft : "transparent", borderWidth: 1, borderColor: t.on ? theme.accentSoft : theme.border, opacity: pressed ? 0.7 : 1 })}
              >
                <Ionicons name={t.icon as any} size={20} color={t.on ? theme.accentSoftText : theme.accent} />
                <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: "700", color: t.on ? theme.accentSoftText : theme.text }}>{t.label}</Text>
                <Text numberOfLines={1} style={{ fontSize: 12, color: t.on ? theme.accentSoftText : theme.textMuted }}>{t.detail}</Text>
              </Pressable>
            ))}
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {renderButton("Editar", edit, false)}
            {renderButton("Ya lo vendí", onSold, true)}
          </View>
        </>
      )}
    </View>
  );
}
