import { useTheme } from "@/contexts/ThemeContext";
import React from "react";
import { View } from "react-native";

// Solo el dibujo: lo toca y lo anuncia la fila que lo contiene.
export function SwitchTrack({ on }: { on: boolean }) {
  const { theme } = useTheme();
  return (
    <View style={{ width: 48, height: 28, borderRadius: 14, padding: 3, backgroundColor: on ? theme.accentBright : theme.badgeBorder, alignItems: on ? "flex-end" : "flex-start" }}>
      <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: "#FFFFFF" }} />
    </View>
  );
}
