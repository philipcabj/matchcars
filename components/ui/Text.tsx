import React, { createContext, useContext } from "react";
import { Text as RNText, StyleSheet, type TextProps, type TextStyle } from "react-native";

// Text de la app con la tipografía Inter. Se usa igual que el de react-native:
// elige el archivo de fuente según el fontWeight del estilo.
const FAMILIES: Record<string, string> = {
  "500": "Inter_500Medium",
  "600": "Inter_600SemiBold",
  "700": "Inter_700Bold",
  bold: "Inter_700Bold",
  "800": "Inter_800ExtraBold",
  "900": "Inter_800ExtraBold",
};

const InsideText = createContext(false);

export function Text({ style, ...props }: TextProps & { ref?: React.Ref<RNText> }) {
  const nested = useContext(InsideText);
  const flat = (StyleSheet.flatten(style) ?? {}) as TextStyle;
  const { fontWeight, ...rest } = flat;

  let finalStyle: TextStyle = flat;
  // Un Text anidado sin peso propio hereda la fuente del padre. Inter no trae
  // cursiva acá, así que esos textos siguen con la fuente del sistema.
  const keepAsIs = flat.fontFamily || flat.fontStyle === "italic" || (nested && !fontWeight);
  if (!keepAsIs) {
    // Sin fontWeight: Android le sumaría una negrita falsa a la fuente.
    finalStyle = { ...rest, fontFamily: FAMILIES[String(fontWeight)] ?? "Inter_400Regular" };
  }

  return (
    <InsideText.Provider value={true}>
      <RNText {...props} style={finalStyle} />
    </InsideText.Provider>
  );
}
