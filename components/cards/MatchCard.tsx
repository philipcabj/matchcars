import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useTheme } from "@/contexts/ThemeContext";
import type { Match } from "@/hooks/useMatches";
import type { Vehicle } from "@/types/vehicle";
import { CARD_IMAGE, getOptimizedImageUrl } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import React from "react";
import { Pressable, View } from "react-native";

const price = (v: Vehicle) => (v.price ? `${v.currency === "USD" ? "US$" : "$"} ${Number(v.price).toLocaleString("es-AR")}` : "Consultar");

function MatchCar({ owner, vehicle, side }: { owner: string; vehicle: Vehicle; side: "left" | "right" }) {
  const { theme } = useTheme();
  const router = useRouter();
  const name = `${vehicle.brand ?? ""} ${vehicle.model ?? ""}`.trim();
  const facts = [vehicle.year, vehicle.km != null ? `${vehicle.km.toLocaleString("es-AR")} km` : null].filter(Boolean).join(" · ");
  const gone = vehicle.status === "sold" ? "Vendido" : vehicle.status === "reserved" ? "Reservado" : null;
  return (
    <Pressable
      onPress={() => router.push(`/car/${vehicle.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${owner}: ${name}, ${facts}, ${gone ?? price(vehicle)}`}
      style={({ pressed }) => ({ ...cardElevation, flexDirection: "row", alignItems: "center", gap: 12, padding: 10, borderRadius: 20, backgroundColor: theme.card, opacity: pressed ? 0.8 : 1, marginRight: side === "left" ? 40 : 0, marginLeft: side === "right" ? 40 : 0 })}
    >
      <View style={{ width: 92, height: 72, borderRadius: 13, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.inputBackground }}>
        {vehicle.coverImage
          ? <Image source={{ uri: getOptimizedImageUrl(vehicle.coverImage, CARD_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" cachePolicy="memory-disk" transition={200} />
          : <Ionicons name="car-sport-outline" size={28} color={theme.textMuted} />}
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: "600", color: theme.accentSoftText }}>{owner}</Text>
        <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: "800", letterSpacing: -0.3, color: theme.title }}>{name}</Text>
        <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: "500", color: theme.textMuted }}>{facts}</Text>
        <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: "800", letterSpacing: -0.4, color: gone ? theme.textMuted : theme.price }}>{gone ?? price(vehicle)}</Text>
      </View>
    </Pressable>
  );
}

export function MatchCard({ match, score }: { match: Match; score?: number }) {
  const { theme } = useTheme();
  const router = useRouter();
  const { person, mine, theirs, userId } = match;
  const firstName = person.name.split(" ")[0];

  const openChat = () =>
    router.push({
      pathname: "/(screens)/chat/[uid]",
      params: {
        uid: userId,
        name: person.name,
        vehicleId: theirs.id,
        vehicleData: JSON.stringify({ id: theirs.id, brand: theirs.brand, model: theirs.model, year: theirs.year, price: theirs.price, currency: theirs.currency, cover: theirs.coverImage }),
      },
    });

  return (
    <View style={{ gap: 12 }}>
      <View>
        <MatchCar owner="Tu auto" vehicle={mine} side="left" />
        <View pointerEvents="none" style={{ zIndex: 1, alignSelf: "center", marginVertical: -7, width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: "#EA580C", ...cardElevation, elevation: 6 }}>
          <Ionicons name="swap-horizontal" size={26} color="#FFFFFF" />
        </View>
        <MatchCar owner={score ? `El de ${firstName} · ${score}% para vos` : `El de ${firstName}`} vehicle={theirs} side="right" />
      </View>
      <Pressable
        onPress={openChat}
        accessibilityRole="button"
        style={({ pressed }) => ({ minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: pressed ? 0.8 : 1 })}
      >
        <Ionicons name="chatbubble-ellipses" size={20} color={theme.buttonText} />
        <Text numberOfLines={1} style={{ color: theme.buttonText, fontSize: 17, fontWeight: "800" }}>Hablar con {firstName}</Text>
      </Pressable>
    </View>
  );
}
