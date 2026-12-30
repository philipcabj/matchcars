import { useTheme } from "@/contexts/ThemeContext";
import React, { useId } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Defs, Path, Pattern, RadialGradient, Rect, Stop } from "react-native-svg";

// Fondo de los reels: resplandor naranja y grilla suave. Va detrás del
// contenido de una tarjeta destacada (el padre lleva overflow hidden).
export function GlowBackground() {
  const { theme } = useTheme();
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id={`glow${id}`} cx="60%" cy="30%" r="68%">
            <Stop offset="0" stopColor="#F97316" stopOpacity={0.17} />
            <Stop offset="0.6" stopColor="#F97316" stopOpacity={0.05} />
            <Stop offset="1" stopColor="#F97316" stopOpacity={0} />
          </RadialGradient>
          <Pattern id={`grid${id}`} width={26} height={26} patternUnits="userSpaceOnUse">
            <Path d="M26 0H0V26" stroke={theme.text} strokeOpacity={0.05} strokeWidth={1} fill="none" />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#grid${id})`} />
        <Rect width="100%" height="100%" fill={`url(#glow${id})`} />
      </Svg>
    </View>
  );
}
