import { Text } from "@/components/ui/Text";
import { useTheme } from "@/contexts/ThemeContext";
import { money, roundPrice } from "@/lib/money";
import type { Vehicle } from "@/types/vehicle";
import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export type OfferInput = { amount: number; currency: "ARS" | "USD"; tradeIn: boolean; tradeInText: string; financing: boolean; financingText: string; note: string };

// Se monta al abrirla: cada oferta arranca con la moneda del auto y sin restos de la anterior.
export function OfferSheet({ vehicle, onSend, onClose }: { vehicle: Vehicle; onSend: (offer: OfferInput) => Promise<void>; onClose: () => void }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const price = Number(vehicle.price) || 0;
  const carCurrency = vehicle.currency === "USD" ? "USD" : "ARS";
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<"ARS" | "USD">(carCurrency);
  const [tradeIn, setTradeIn] = useState(false);
  const [tradeInText, setTradeInText] = useState("");
  const [financing, setFinancing] = useState(false);
  const [financingText, setFinancingText] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const value = Number(amount) || 0;
  const comparable = price > 0 && currency === carCurrency;
  const diff = comparable && value ? Math.round((1 - value / price) * 100) : 0;
  const close = () => { if (!sending) onClose(); };
  const send = async () => {
    setSending(true);
    setError("");
    try {
      await onSend({ amount: value, currency, tradeIn, tradeInText: tradeInText.trim(), financing, financingText: financingText.trim(), note: note.trim() });
      onClose();
    } catch (e) {
      console.error("[oferta]", e);
      setError("No se pudo mandar la oferta. Revisá tu conexión y probá de nuevo.");
      setSending(false);
    }
  };

  const input = { minHeight: 50, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontFamily: "Inter_500Medium", fontSize: 16, lineHeight: 22, color: theme.inputText, backgroundColor: theme.inputBackground, textAlignVertical: "top" } as const;
  const textArea = (label: string, placeholder: string, text: string, set: (t: string) => void) => (
    <TextInput value={text} onChangeText={set} accessibilityLabel={label} placeholder={placeholder} placeholderTextColor={theme.textMuted} multiline submitBehavior="blurAndSubmit" returnKeyType="done" maxLength={200} style={input} />
  );
  const toggle = (label: string, on: boolean, set: (v: boolean) => void) => (
    <Pressable onPress={() => set(!on)} accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={({ pressed }) => ({ minHeight: 50, flexDirection: "row", alignItems: "center", gap: 10, opacity: pressed ? 0.6 : 1 })}>
      <Text style={{ flex: 1, color: theme.text, fontSize: 16, fontWeight: "600" }}>{label}</Text>
      <Ionicons name={on ? "checkmark-circle" : "ellipse-outline"} size={26} color={on ? theme.accentBright : theme.textMuted} />
    </Pressable>
  );

  return (
    <Modal visible transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
        <Pressable style={{ flex: 1, minHeight: 40 + insets.top }} onPress={close} accessibilityRole="button" accessibilityLabel="Cerrar" />
        <View style={{ flexShrink: 1, width: "100%", maxWidth: 560, alignSelf: "center", overflow: "hidden", borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: theme.card }}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingTop: 14, paddingBottom: 12, gap: 14 }}>
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
              <View style={{ flex: 1, paddingTop: 6 }}>
                <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 28, lineHeight: 33, fontWeight: "800", letterSpacing: -0.9 }}>¿Cuánto <Text style={{ color: theme.accent, fontWeight: "800" }}>ofrecés</Text>?</Text>
                <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>{[vehicle.brand, vehicle.model, vehicle.year].filter(Boolean).join(" ")}{price ? `, publicado a ${money(price, carCurrency)}` : ""}</Text>
              </View>
              <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Cerrar la oferta" style={{ width: 44, height: 44, marginRight: -10, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="close" size={24} color={theme.text} />
              </Pressable>
            </View>

            <View accessibilityRole="radiogroup" style={{ flexDirection: "row", padding: 4, borderRadius: 18, backgroundColor: theme.inputBackground }}>
              {([["ARS", "En pesos"], ["USD", "En dólares"]] as const).map(([key, label]) => {
                const active = currency === key;
                return (
                  <Pressable key={key} onPress={() => { if (!active) { setCurrency(key); setAmount(""); } }} accessibilityRole="radio" accessibilityState={{ checked: active }} style={{ flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: active ? theme.ink : "transparent" }}>
                    <Text style={{ color: active ? "#FFFFFF" : theme.textMuted, fontSize: 15, fontWeight: "700" }}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={{ color: value ? theme.price : theme.textMuted, fontSize: 30, fontWeight: "800" }}>{currency === "USD" ? "US$" : "$"}</Text>
              <TextInput
                value={value ? value.toLocaleString("es-AR") : ""}
                onChangeText={(t) => setAmount(t.replace(/\D/g, "").replace(/^0+/, "").slice(0, 10))}
                keyboardType="number-pad"
                inputAccessoryViewButtonLabel="Listo"
                accessibilityLabel={currency === "USD" ? "Tu oferta en dólares" : "Tu oferta en pesos"}
                placeholder="0"
                placeholderTextColor={theme.textMuted}
                style={{ flex: 1, minWidth: 0, minHeight: 56, padding: 0, color: theme.price, fontSize: 36, letterSpacing: -1.2, fontFamily: "Inter_800ExtraBold" }}
              />
            </View>
            {diff !== 0 && <Text accessibilityLiveRegion="polite" style={{ color: theme.textMuted, fontSize: 15, marginTop: -8 }}>{diff > 0 ? `Un ${diff}% menos de lo que pide.` : `Un ${-diff}% más de lo que pide.`}</Text>}
            {comparable && (
              <View style={{ flexDirection: "row", gap: 8 }}>
                {([["Lo que pide", price], ["5% menos", roundPrice(price * 0.95, currency)], ["10% menos", roundPrice(price * 0.9, currency)]] as const).map(([label, option]) => {
                  const on = value === option;
                  return (
                    <Pressable key={label} onPress={() => setAmount(String(option))} accessibilityRole="button" accessibilityState={{ selected: on }} style={{ flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: on ? theme.accentSoft : theme.inputBackground }}>
                      <Text style={{ color: on ? theme.accentSoftText : theme.text, fontSize: 14, fontWeight: "700" }}>{label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}

            <View>
              {toggle("Entrego un auto en parte de pago", tradeIn, setTradeIn)}
              {tradeIn && textArea("El auto que entregás", "Ej: Ford Ka 2015, 90.000 km", tradeInText, setTradeInText)}
              {toggle("Necesito financiación", financing, setFinancing)}
              {financing && textArea("Qué financiación necesitás", "Ej: la mitad en 24 cuotas", financingText, setFinancingText)}
            </View>
            {textArea("Mensaje para el vendedor", "Sumá un mensaje (opcional)", note, setNote)}
          </ScrollView>
          <View style={{ gap: 8, paddingTop: 12, paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16), borderTopWidth: 1, borderTopColor: theme.border }}>
            {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 15, fontWeight: "600", textAlign: "center" }}>{error}</Text>}
            <Pressable onPress={send} disabled={!value || sending} accessibilityRole="button" accessibilityState={{ disabled: !value || sending, busy: sending }} style={({ pressed }) => ({ minHeight: 54, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: !value || sending ? 0.5 : pressed ? 0.8 : 1 })}>
              <Text style={{ color: theme.buttonText, fontSize: 18, fontWeight: "800", letterSpacing: -0.3 }}>{sending ? "Enviando…" : value ? `Ofrecer ${money(value, currency)}` : "Ofrecer"}</Text>
            </Pressable>
            <Text style={{ color: theme.textMuted, fontSize: 14, textAlign: "center" }}>El vendedor tiene 48 horas para responder.</Text>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
