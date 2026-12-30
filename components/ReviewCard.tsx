import { Avatar } from "@/components/ui/Avatar";
import { Text } from "@/components/ui/Text";
import { useTheme } from "@/contexts/ThemeContext";
import { toPerson } from "@/lib/person";
import { dayLabel } from "@/lib/when";
import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { View } from "react-native";

export interface Review {
  id: string;
  reviewerName?: string | null;
  reviewerPhotoUrl?: string | null;
  rating: number;
  review?: string | null;
  vehicleBrand?: string | null;
  vehicleModel?: string | null;
  createdAt?: any;
}

export function Stars({ rating, size = 16 }: { rating: number; size?: number }) {
  const { theme } = useTheme();
  return (
    <View accessible accessibilityLabel={`${Number(rating).toLocaleString("es-AR", { maximumFractionDigits: 1 })} de 5 estrellas`} style={{ flexDirection: "row", gap: 2 }}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Ionicons key={i} name={i <= Math.round(rating) ? "star" : "star-outline"} size={size} color={theme.accentBright} />
      ))}
    </View>
  );
}

export function ReviewCard({ item }: { item: Review }) {
  const { theme } = useTheme();
  // Algunas opiniones viejas guardaron el mail como nombre.
  const person = toPerson({ displayName: item.reviewerName?.includes("@") ? "Comprador" : item.reviewerName, photoURL: item.reviewerPhotoUrl });
  const detail = [[item.vehicleBrand, item.vehicleModel].filter(Boolean).join(" "), dayLabel(item.createdAt)].filter(Boolean).join(" · ");
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Avatar person={person} size={44} />
        <View style={{ flex: 1, gap: 1 }}>
          <Text numberOfLines={1} style={{ color: theme.text, fontSize: 16, fontWeight: "800", letterSpacing: -0.3 }}>{person.name}</Text>
          {!!detail && <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 14 }}>{detail}</Text>}
        </View>
        <Stars rating={item.rating} />
      </View>
      {!!item.review && <Text style={{ color: theme.text, fontSize: 16, lineHeight: 23 }}>{item.review}</Text>}
    </View>
  );
}
