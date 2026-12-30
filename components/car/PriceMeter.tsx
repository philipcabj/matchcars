import { Text } from "@/components/ui/Text";
import { useTheme } from "@/contexts/ThemeContext";
import type { PriceSuggestion } from "@/hooks/usePriceSuggestion";
import type { PriceTag } from "@/lib/priceTag";
import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { View } from "react-native";

export function PriceMeter({ tag, market }: { tag: PriceTag; market: PriceSuggestion }) {
  const { theme } = useTheme();
  const { position } = tag;
  const zone = Math.min(2, Math.floor(position / (100 / 3)));
  const source = market.source === "listings" ? `contra ${market.count} autos parecidos` : "contra precios de guía";
  return (
    <View style={{ gap: 7 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, backgroundColor: tag.good ? theme.goodBackground : theme.badgeBackground }}>
          <Ionicons name={tag.icon} size={13} color={tag.good ? theme.goodText : theme.text} />
          <Text style={{ fontSize: 13, fontWeight: "700", color: tag.good ? theme.goodText : theme.text }}>{tag.text}</Text>
        </View>
        <Text style={{ fontSize: 13, color: theme.textMuted }}>{source}</Text>
      </View>
      <View accessible accessibilityLabel={`${tag.text}, ${source}`} style={{ height: 21, justifyContent: "center" }}>
        <View style={{ flexDirection: "row", gap: 3, borderRadius: 5, overflow: "hidden" }}>
          <View style={{ flex: 1, height: 9, backgroundColor: "#16A34A" }} />
          <View style={{ flex: 1, height: 9, backgroundColor: "#D1D5DB" }} />
          <View style={{ flex: 1, height: 9, backgroundColor: "#9CA3AF" }} />
        </View>
        <View style={{ position: "absolute", left: `${position}%`, marginLeft: -11, width: 22, height: 22, borderRadius: 11, backgroundColor: theme.text, borderWidth: 3, borderColor: theme.card }} />
      </View>
      <View style={{ flexDirection: "row" }}>
        {["Bajo", "Promedio", "Alto"].map((label, i) => (
          <Text key={label} style={{ flex: 1, textAlign: "center", fontSize: 13, fontWeight: i === zone ? "800" : "500", color: i !== zone ? theme.textMuted : zone === 0 ? theme.goodText : theme.text }}>{label}</Text>
        ))}
      </View>
    </View>
  );
}
