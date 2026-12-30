import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useTheme } from "@/contexts/ThemeContext";
import { money, roundPrice } from "@/lib/money";
import React from "react";
import { Pressable, View } from "react-native";

interface Props {
  currentPrice: number;
  avgPrice: number;
  currency: string;
  onLowerPrice: (targetPrice: number) => void;
  onIgnore: () => void;
}

export function PriceRecommendation({ currentPrice, avgPrice, currency, onLowerPrice, onIgnore }: Props) {
  const { theme } = useTheme();
  const target = roundPrice(avgPrice, currency);
  const diff = Math.round(((currentPrice - target) / target) * 100);
  if (diff < 1) return null;
  return (
    <View style={[cardElevation, { backgroundColor: theme.card, borderRadius: 24, padding: 18, gap: 10 }]}>
      <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800", letterSpacing: -0.6 }}>Tu precio está un {diff}% arriba</Text>
      <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>Los autos como el tuyo llegan hasta {money(target, currency)}. Si lo bajás, les avisamos a quienes siguen el precio.</Text>
      <Pressable onPress={() => onLowerPrice(target)} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 50, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: pressed ? 0.8 : 1 })}>
        <Text style={{ color: theme.buttonText, fontSize: 16, fontWeight: "800" }}>Bajar a {money(target, currency)}</Text>
      </Pressable>
      <Pressable onPress={onIgnore} accessibilityRole="button" style={{ minHeight: 44, alignItems: "center", justifyContent: "center" }}>
        <Text style={{ color: theme.accent, fontSize: 15, fontWeight: "700" }}>Dejarlo así</Text>
      </Pressable>
    </View>
  );
}
