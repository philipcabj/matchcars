import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useTheme } from "@/contexts/ThemeContext";
import { toFinancing, type FinancingEdit } from "@/lib/carEdit";
import { money } from "@/lib/money";
import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Pressable, TextInput, View, type TextInputProps } from "react-native";

type Props = { form: FinancingEdit; onChange: (patch: Partial<FinancingEdit>) => void; price: number; currency: string };

export function FinancingCard({ form, onChange, price, currency }: Props) {
  const { theme } = useTheme();
  const saved = toFinancing(form, price);
  const tooMuch = price > 0 && Number(form.finDownPayment) >= price;

  const label = (text: string) => <Text style={{ color: theme.textMuted, fontSize: 14, fontWeight: "600" }}>{text}</Text>;

  const inputRow = (title: string, value: string, props: TextInputProps) => (
    <View style={{ minHeight: 56, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 10, borderBottomWidth: 1, borderBottomColor: theme.border }}>
      <Text style={{ width: 132, color: theme.textMuted, fontSize: 15, fontWeight: "600" }}>{title}</Text>
      <TextInput value={value} accessibilityLabel={title} placeholderTextColor={theme.textMuted} returnKeyType="done" inputAccessoryViewButtonLabel="Listo" {...props} style={{ flex: 1, minWidth: 0, minHeight: 44, padding: 0, textAlign: "right", color: theme.text, fontSize: 16, fontFamily: "Inter_800ExtraBold" }} />
    </View>
  );

  const chips = (options: [string, string][], key: "finType" | "finMonths") => (
    <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {options.map(([value, text]) => {
        const on = form[key] === value;
        return (
          <Pressable key={value} onPress={() => onChange({ [key]: on ? "" : value })} accessibilityRole="radio" accessibilityState={{ checked: on }} style={{ minHeight: 44, minWidth: 52, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, borderRadius: 99, borderWidth: 1, borderColor: on ? theme.ink : theme.badgeBorder, backgroundColor: on ? theme.ink : theme.inputBackground }}>
            <Text style={{ color: on ? "#FFFFFF" : theme.text, fontSize: 15, fontWeight: "700" }}>{text}</Text>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <View style={{ ...cardElevation, backgroundColor: theme.card, borderRadius: 24, padding: 18, paddingBottom: form.acceptsFinancing ? 18 : 4 }}>
      <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800", letterSpacing: -0.6 }}>Financiación</Text>
      <Pressable onPress={() => onChange({ acceptsFinancing: !form.acceptsFinancing })} accessibilityRole="checkbox" accessibilityState={{ checked: form.acceptsFinancing }} style={({ pressed }) => ({ minHeight: 56, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 10, borderBottomWidth: form.acceptsFinancing ? 1 : 0, borderBottomColor: theme.border, opacity: pressed ? 0.6 : 1 })}>
        <Text style={{ flex: 1, color: theme.text, fontSize: 16, fontWeight: "600" }}>Ofrezco financiación</Text>
        <Ionicons name={form.acceptsFinancing ? "checkmark-circle" : "ellipse-outline"} size={26} color={form.acceptsFinancing ? theme.accentBright : theme.textMuted} />
      </Pressable>
      {form.acceptsFinancing && (
        <View style={{ gap: 14 }}>
          <View style={{ gap: 6 }}>
            {inputRow(`Anticipo (${currency === "USD" ? "US$" : "$"})`, form.finDownPayment && Number(form.finDownPayment).toLocaleString("es-AR"), { placeholder: "Opcional", keyboardType: "number-pad", onChangeText: (t) => onChange({ finDownPayment: t.replace(/\D/g, "").slice(0, 10) }) })}
            {tooMuch && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 14, lineHeight: 20, fontWeight: "600" }}>El anticipo tiene que ser menor que el precio ({money(price, currency)}).</Text>}
          </View>
          <View style={{ gap: 8 }}>
            {label("Quién financia")}
            {chips([["propio", "Yo"], ["banco", "Un banco"], ["sin_interes", "Sin interés"]], "finType")}
          </View>
          {form.finType === "banco" && inputRow("Banco", form.finEntity, { placeholder: "Ej: Banco Nación", onChangeText: (t) => onChange({ finEntity: t }) })}
          <View style={{ gap: 8 }}>
            {label("Hasta cuántas cuotas")}
            {chips(["12", "24", "36", "48", "60"].map((m) => [m, m]), "finMonths")}
          </View>
          {form.finType !== "sin_interes" && inputRow("Tasa anual (%)", form.finRate, { placeholder: "Ej: 45", keyboardType: "decimal-pad", onChangeText: (t) => onChange({ finRate: t.replace(",", ".").replace(/[^\d.]/g, "") }) })}
          {!!saved?.monthlyPayment && (
            <View style={{ borderRadius: 16, padding: 14, backgroundColor: theme.accentSoft }}>
              <Text style={{ color: theme.accentSoftText, fontSize: 20, fontWeight: "800", letterSpacing: -0.5 }}>{saved.months} cuotas de {money(saved.monthlyPayment, currency)}</Text>
              <Text style={{ color: theme.accentSoftText, fontSize: 14 }}>Así lo ven los compradores.</Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
}
