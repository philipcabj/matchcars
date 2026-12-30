import { Header } from "@/components/Header";
import { LoginPrompt } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { cdnImage } from "@/lib/cloudinary";
import { app } from "@/lib/firebase";
import { money } from "@/lib/money";
import { THUMB_IMAGE } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { getFunctions, httpsCallable } from "firebase/functions";
import React, { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

type FoundCar = { id: string; brand: string; model: string; year: number; price: number; currency: string; km: number; province: string; coverImage?: string };
type Message = { role: "user" | "assistant"; content: string; vehicles?: FoundCar[] };

const SUGGESTIONS = ["SUV familiar hasta 20 millones", "Para la ciudad, que gaste poco", "Sedán con GNC y financiación", "Pickup con menos de 100.000 km"];

// Tope de historia que se manda, para que el costo no crezca con la charla.
const MAX_HISTORY = 12;

export default function AIAdvisorScreen() {
  const { theme } = useTheme();
  const { user } = useAuth();
  const router = useRouter();
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const reversed = useMemo(() => [...messages].reverse(), [messages]);
  const canSend = !!input.trim() && !sending;

  const ask = async (list: Message[]) => {
    setMessages(list);
    setSending(true);
    setFailed(false);
    try {
      const history = list.slice(-MAX_HISTORY).map(({ role, content }) => ({ role, content }));
      const { data } = await httpsCallable<object, { message: string; vehicles: FoundCar[] }>(getFunctions(app), "chatWithAdvisor")({ messages: history });
      setMessages([...list, { role: "assistant", content: data.message.replace(/\*\*/g, "").trim(), vehicles: data.vehicles }]);
    } catch (e) {
      console.error("[asesor]", e);
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  const send = (raw: string) => {
    const text = raw.trim();
    if (!text || sending) return;
    setInput("");
    // Si lo último quedó sin respuesta va junto: el asesor espera un turno de cada uno.
    const last = failed ? messages[messages.length - 1] : null;
    ask(last ? [...messages.slice(0, -1), { role: "user", content: `${last.content}\n${text}` }] : [...messages, { role: "user", content: text }]);
  };

  const bubble = { alignSelf: "flex-start", maxWidth: "88%", paddingHorizontal: 15, paddingVertical: 11, borderRadius: 20, borderBottomLeftRadius: 5, backgroundColor: theme.card } as const;

  const renderCar = (car: FoundCar, i: number) => (
    <Pressable
      key={car.id}
      onPress={() => router.push(`/car/${car.id}`)}
      accessibilityRole="button"
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 11, borderTopWidth: i ? 1 : 0, borderTopColor: theme.border, opacity: pressed ? 0.7 : 1 })}
    >
      <View style={{ width: 88, height: 66, borderRadius: 12, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.inputBackground }}>
        {car.coverImage ? <Image source={{ uri: cdnImage(car.coverImage, THUMB_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : <Ionicons name="car-sport-outline" size={26} color={theme.textMuted} />}
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text numberOfLines={1} style={{ color: theme.title, fontSize: 16, fontWeight: "800", letterSpacing: -0.3 }}>{car.brand} {car.model}</Text>
        <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 14 }}>{[car.year, `${Number(car.km).toLocaleString("es-AR")} km`, car.province].filter(Boolean).join(" · ")}</Text>
        <Text style={{ color: theme.price, fontSize: 16, fontWeight: "800" }}>{money(car.price, car.currency)}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
    </Pressable>
  );

  const renderMessage = ({ item }: { item: Message }) => item.role === "user" ? (
    <View style={{ alignSelf: "flex-end", maxWidth: "80%", marginTop: 12, paddingHorizontal: 15, paddingVertical: 11, borderRadius: 20, borderBottomRightRadius: 5, backgroundColor: theme.ink }}>
      <Text selectable style={{ color: "#FFFFFF", fontSize: 16, lineHeight: 22, fontWeight: "500" }}>{item.content}</Text>
    </View>
  ) : (
    <View style={{ marginTop: 12, gap: 10 }}>
      <View style={bubble}><Text selectable accessibilityLiveRegion="polite" style={{ color: theme.text, fontSize: 16, lineHeight: 22 }}>{item.content}</Text></View>
      {!!item.vehicles?.length && (
        <View style={{ ...cardElevation, paddingHorizontal: 14, paddingVertical: 3, borderRadius: 20, backgroundColor: theme.card }}>{item.vehicles.map(renderCar)}</View>
      )}
    </View>
  );

  // La lista va invertida: esto queda abajo de todo, donde iría la respuesta.
  const pending = sending ? (
    <View accessible accessibilityLabel="Buscando" style={[bubble, { marginTop: 12, flexDirection: "row", alignItems: "center", gap: 10 }]}>
      <ActivityIndicator size="small" color={theme.accent} />
      <Text style={{ color: theme.textMuted, fontSize: 16 }}>Buscando…</Text>
    </View>
  ) : failed ? (
    <View style={[bubble, { marginTop: 12, gap: 4, paddingBottom: 4 }]}>
      <Text accessibilityLiveRegion="polite" style={{ color: theme.text, fontSize: 16, lineHeight: 22 }}>No pude responderte. Revisá tu conexión.</Text>
      <Pressable onPress={() => ask(messages)} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
        <Text style={{ color: theme.accent, fontSize: 16, fontWeight: "800" }}>Probar de nuevo</Text>
      </Pressable>
    </View>
  ) : null;

  const width = { width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16 } as const;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.card }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <Header title="Asesor con IA" showBack transparent hideRightOptions />
        <View style={{ flex: 1, backgroundColor: theme.background }}>
          <GlowBackground />
          {!user ? (
            <LoginPrompt icon="sparkles-outline" title="Te ayudamos a elegir" text="Entrá a tu cuenta y contale al asesor qué auto buscás." />
          ) : messages.length === 0 ? (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ ...width, paddingTop: 24, paddingBottom: 20, gap: 20 }}>
              <View style={{ gap: 6 }}>
                <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>¿Qué auto <Text style={{ color: theme.accent }}>buscás?</Text></Text>
                <Text style={{ color: theme.textMuted, fontSize: 16, lineHeight: 23 }}>Contale cuánto querés gastar y para qué lo vas a usar. Busca entre los autos publicados en MatchCars.</Text>
              </View>
              <View style={{ ...cardElevation, paddingHorizontal: 18, paddingVertical: 4, borderRadius: 24, backgroundColor: theme.card }}>
                {SUGGESTIONS.map((s, i) => (
                  <Pressable key={s} onPress={() => send(s)} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 56, flexDirection: "row", alignItems: "center", gap: 12, borderTopWidth: i ? 1 : 0, borderTopColor: theme.border, opacity: pressed ? 0.6 : 1 })}>
                    <Text style={{ flex: 1, color: theme.text, fontSize: 16, fontWeight: "600" }}>{s}</Text>
                    <Ionicons name="arrow-up" size={18} color={theme.accent} />
                  </Pressable>
                ))}
              </View>
              <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>Puede equivocarse. Confirmá los datos con el vendedor.</Text>
            </ScrollView>
          ) : (
            <FlatList
              data={reversed}
              inverted
              keyExtractor={(_, i) => String(messages.length - i)}
              renderItem={renderMessage}
              ListHeaderComponent={pending}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ ...width, paddingVertical: 14 }}
            />
          )}
        </View>
        {user && (
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.border }}>
            <TextInput
              value={input}
              onChangeText={setInput}
              accessibilityLabel="Qué auto buscás"
              placeholder="Escribí qué buscás"
              placeholderTextColor={theme.textMuted}
              multiline
              maxLength={500}
              style={{ flex: 1, minHeight: 46, maxHeight: 130, borderRadius: 23, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 12, backgroundColor: theme.background, color: theme.text, fontSize: 16 }}
            />
            <Pressable onPress={() => send(input)} disabled={!canSend} accessibilityRole="button" accessibilityLabel="Enviar" accessibilityState={{ disabled: !canSend }} style={({ pressed }) => ({ width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: canSend ? theme.buttonBackground : theme.inputBackground, opacity: pressed ? 0.8 : 1 })}>
              <Ionicons name="arrow-up" size={22} color={canSend ? theme.buttonText : theme.textMuted} />
            </Pressable>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
