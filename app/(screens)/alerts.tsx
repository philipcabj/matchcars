import { CustomAlert } from "@/components/CustomAlert";
import { Header } from "@/components/Header";
import { SelectionModal } from "@/components/SelectionModal";
import { SkeletonList } from "@/components/SkeletonLoader";
import { EmptyState, LoginPrompt } from "@/components/ui/EmptyState";
import { Text } from "@/components/ui/Text";
import { WebContainer } from "@/components/WebContainer";
import { CAR_MODELS_AR } from "@/config/carModelsAr";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { cdnImage } from "@/lib/cloudinary";
import { db } from "@/lib/firebase";
import { money } from "@/lib/money";
import { toMs } from "@/lib/when";
import { THUMB_IMAGE } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { addDoc, collection, deleteDoc, doc, getDoc, onSnapshot, serverTimestamp } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

type SearchAlert = { id: string; brand?: string | null; model?: string | null; minYear?: string | null; maxYear?: string | null; minPrice?: string | null; maxPrice?: string | null; createdAt?: any };
type Followed = { id: string; vehicleId: string; brand: string; model: string; year: string; coverImage: string | null; currency: string; initialPrice: number; createdAt?: any };
type LiveCar = { price: number; currency: string; status: string } | null; // null = ya no existe

const EMPTY = { brand: "", model: "", minYear: "", maxYear: "", minPrice: "", maxPrice: "" };
const BRANDS = [...new Set(CAR_MODELS_AR.map((m) => m.make))].sort((a, b) => a.localeCompare(b));

const digits = (t?: string | null) => String(t ?? "").replace(/\D/g, "");
const range = (from: string, to: string) => (from && to ? `${from} a ${to}` : from ? `Desde ${from}` : `Hasta ${to}`);

function describe(a: SearchAlert): string {
  const dots = (t?: string | null) => (digits(t) ? Number(digits(t)).toLocaleString("es-AR") : "");
  const years = a.minYear || a.maxYear ? range(a.minYear ?? "", a.maxYear ?? "") : "Cualquier año";
  const prices = a.minPrice || a.maxPrice ? range(dots(a.minPrice), dots(a.maxPrice)) : "Cualquier precio";
  return `${years} · ${prices}`;
}

export default function AlertsScreen() {
  const { user } = useAuth();
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const uid = user?.uid;

  const [searches, setSearches] = useState<SearchAlert[] | null>(null);
  const [followed, setFollowed] = useState<Followed[] | null>(null);
  const [live, setLive] = useState<Record<string, LiveCar>>({});
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [picking, setPicking] = useState<"brand" | "model" | null>(null);
  const [formError, setFormError] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!uid) return;
    const listen = (name: string, set: (list: any[]) => void) =>
      onSnapshot(
        collection(db, "users", uid, name),
        (snap) => set(snap.docs.map((d) => ({ ...d.data(), id: d.id })).sort((a: any, b: any) => toMs(b.createdAt) - toMs(a.createdAt))),
        () => setFailed(true),
      );
    const stops = [listen("alerts", setSearches), listen("price_alerts", setFollowed)];
    return () => stops.forEach((stop) => stop());
  }, [uid]);

  // El precio guardado al empezar a seguir un auto no se actualiza: se lee el del aviso.
  const followedKey = (followed ?? []).map((f) => f.vehicleId).sort().join(",");
  useEffect(() => {
    if (!followedKey) return;
    followedKey.split(",").forEach((id) => {
      getDoc(doc(db, "vehicles", id))
        .then((snap) => {
          const v = snap.data() as any;
          setLive((prev) => ({ ...prev, [id]: v && v.status !== "deleted" ? { price: Number(v.price) || 0, currency: v.currency ?? "ARS", status: v.status ?? "available" } : null }));
        })
        .catch(() => {});
    });
  }, [followedKey]);

  const set = (patch: Partial<typeof EMPTY>) => {
    setFormError("");
    setForm((prev) => ({ ...prev, ...patch }));
  };

  const closeForm = () => {
    setCreating(false);
    setPicking(null);
    setForm(EMPTY);
    setFormError("");
  };

  const create = async () => {
    if (!uid || saving) return;
    if (!Object.values(form).some(Boolean)) return setFormError("Elegí al menos una cosa: marca, año o precio.");
    const badYear = [form.minYear, form.maxYear].some((y) => y && (Number(y) < 1900 || Number(y) > 2100));
    if (badYear) return setFormError("Escribí el año con cuatro números, por ejemplo 2018.");
    const inverted = (a: string, b: string) => !!a && !!b && Number(a) > Number(b);
    if (inverted(form.minYear, form.maxYear) || inverted(form.minPrice, form.maxPrice)) return setFormError("El \"desde\" tiene que ser menor que el \"hasta\".");
    setSaving(true);
    try {
      // Año y precio van sin puntos: el servidor leería "15.000.000" como 15.
      await addDoc(collection(db, "users", uid, "alerts"), {
        ...Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v || null])),
        createdAt: serverTimestamp(),
      });
      closeForm();
    } catch (e) {
      console.error(e);
      setFormError("No se pudo guardar. Revisá tu conexión y probá de nuevo.");
    } finally {
      setSaving(false);
    }
  };

  const removeSearch = async (id: string) => {
    if (!uid) return;
    try {
      await deleteDoc(doc(db, "users", uid, "alerts", id));
    } catch (e) {
      console.error(e);
      setError("No se pudo eliminar la alerta. Probá de nuevo.");
    }
  };

  const unfollow = async (vehicleId: string) => {
    if (!uid) return;
    try {
      // Primero la del auto, que es la que dispara los avisos: si falla la segunda, la alerta sigue a la vista.
      await deleteDoc(doc(db, "vehicles", vehicleId, "price_alerts", uid));
      await deleteDoc(doc(db, "users", uid, "price_alerts", vehicleId));
    } catch (e) {
      console.error(e);
      setError("No se pudo dejar de seguir el auto. Probá de nuevo.");
    }
  };

  const cardStyle = { ...cardElevation, flexDirection: "row", alignItems: "center", borderRadius: 20, backgroundColor: theme.card } as const;
  const fieldStyle = { minHeight: 52, borderRadius: 14, paddingHorizontal: 16, backgroundColor: theme.background, color: theme.text, fontSize: 16 } as const;
  const label = (text: string) => <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700", marginBottom: -4 }}>{text}</Text>;
  const title = (start: string, end: string) => (
    <Text accessibilityRole="header" style={{ fontSize: 22, lineHeight: 27, fontWeight: "800", letterSpacing: -0.7, color: theme.title }}>{start} <Text style={{ color: theme.accent, fontWeight: "800" }}>{end}</Text>.</Text>
  );
  const hint = (text: string) => <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>{text}</Text>;
  const removeButton = (name: string, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={name} style={({ pressed }) => ({ width: 48, height: 48, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 })}>
      <Ionicons name="trash-outline" size={21} color={theme.textMuted} />
    </Pressable>
  );

  const picker = (key: "brand" | "model", text: string, disabled = false) => (
    <Pressable
      onPress={() => setPicking(key)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${text}: ${form[key] || "cualquiera"}`}
      accessibilityState={{ disabled }}
      style={{ ...fieldStyle, flexDirection: "row", alignItems: "center", opacity: disabled ? 0.55 : 1 }}
    >
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 16, fontWeight: "700", color: form[key] ? theme.text : theme.textMuted }}>{disabled ? "Primero elegí la marca" : form[key] || "Cualquiera"}</Text>
      <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
    </Pressable>
  );
  const numberInput = (key: "minYear" | "maxYear" | "minPrice" | "maxPrice", name: string, placeholder: string) => {
    const price = key.endsWith("Price");
    return (
      <TextInput
        value={price && form[key] ? Number(form[key]).toLocaleString("es-AR") : form[key]}
        onChangeText={(t) => set({ [key]: digits(t).slice(0, price ? 12 : 4) })}
        keyboardType="number-pad"
        inputAccessoryViewButtonLabel="Listo"
        accessibilityLabel={name}
        placeholder={placeholder}
        placeholderTextColor={theme.textMuted}
        style={[fieldStyle, { flex: 1, minWidth: 0, fontFamily: "Inter_700Bold" }]}
      />
    );
  };

  const models = [...new Set(CAR_MODELS_AR.filter((m) => m.make === form.brand).map((m) => m.model))].sort((a, b) => a.localeCompare(b));

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <WebContainer>
        <Header showBack title="Alertas" />
        {!user ? (
          <LoginPrompt icon="notifications-outline" title="Te avisamos nosotros" text="Entrá a tu cuenta y decinos qué auto buscás. Cuando se publique, te llega un aviso." />
        ) : failed && (!searches || !followed) ? (
          <EmptyState icon="cloud-offline-outline" title="No pudimos cargar tus alertas" text="Revisá tu conexión y volvé a entrar." />
        ) : !searches || !followed ? (
          <View style={{ padding: 16 }}><SkeletonList count={3} /></View>
        ) : (
          <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 4, paddingBottom: insets.bottom + 28, gap: 12 }}>
            {title("Autos que", "buscás")}
            {searches.length === 0 && hint("Decinos qué auto querés y te avisamos apenas alguien lo publique.")}
            {searches.map((a) => (
              <View key={a.id} style={{ ...cardStyle, paddingLeft: 16, paddingRight: 4, paddingVertical: 10 }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text numberOfLines={1} style={{ color: theme.title, fontSize: 16, fontWeight: "800", letterSpacing: -0.3 }}>{`${a.brand ?? ""} ${a.model ?? ""}`.trim() || "Cualquier marca"}</Text>
                  <Text style={{ color: theme.textMuted, fontSize: 14 }}>{describe(a)}</Text>
                </View>
                {removeButton(`Eliminar la alerta de ${`${a.brand ?? ""} ${a.model ?? ""}`.trim() || "cualquier marca"}`, () => removeSearch(a.id))}
              </View>
            ))}
            <Pressable onPress={() => setCreating(true)} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: pressed ? 0.8 : 1 })}>
              <Ionicons name="add" size={22} color={theme.buttonText} />
              <Text style={{ color: theme.buttonText, fontSize: 17, fontWeight: "800" }}>Crear alerta</Text>
            </Pressable>

            <View style={{ height: 8 }} />
            {title("Precios que", "seguís")}
            {followed.length === 0 && hint("En la ficha de un auto, tocá la campana y te avisamos si baja de precio.")}
            {followed.map((f) => {
              const car = live[f.vehicleId];
              const now = car?.price || f.initialPrice;
              const currency = car?.currency ?? f.currency;
              const sameCurrency = (currency === "USD") === (f.currency === "USD");
              const drop = car && sameCurrency && now < f.initialPrice ? Math.round((1 - now / f.initialPrice) * 100) : 0;
              const gone = car === null ? "Ya no está publicado" : car?.status === "sold" ? "Vendido" : car?.status === "reserved" ? "Reservado" : null;
              const name = `${f.brand} ${f.model}`.trim();
              return (
                <View key={f.id} style={{ ...cardStyle, padding: 10, paddingRight: 4 }}>
                  <Pressable
                    onPress={() => router.push(`/car/${f.vehicleId}`)}
                    disabled={car === null}
                    accessibilityRole="button"
                    accessibilityLabel={`${name} ${f.year}, ${gone ?? money(now, currency)}${drop > 0 ? `, bajó ${drop}%` : ""}`}
                    style={({ pressed }) => ({ flex: 1, flexDirection: "row", alignItems: "center", gap: 12, opacity: pressed ? 0.7 : 1 })}
                  >
                    <View style={{ width: 84, height: 66, borderRadius: 13, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.inputBackground, opacity: gone ? 0.55 : 1 }}>
                      {f.coverImage
                        ? <Image source={{ uri: cdnImage(f.coverImage, THUMB_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" cachePolicy="memory-disk" />
                        : <Ionicons name="car-sport-outline" size={26} color={theme.textMuted} />}
                    </View>
                    <View style={{ flex: 1, gap: 1 }}>
                      <Text numberOfLines={1} style={{ color: theme.title, fontSize: 16, fontWeight: "800", letterSpacing: -0.3 }}>{name}</Text>
                      <Text numberOfLines={1} style={{ color: gone ? theme.textMuted : theme.price, fontSize: 16, fontWeight: "800", letterSpacing: -0.4 }}>{gone ?? money(now, currency)}</Text>
                      {!gone && (drop > 0
                        ? <Text style={{ color: theme.goodText, fontSize: 13, fontWeight: "700" }}>Bajó {drop}% desde que lo seguís</Text>
                        : <Text style={{ color: theme.textMuted, fontSize: 13 }}>Todavía no bajó</Text>)}
                    </View>
                  </Pressable>
                  {removeButton(`Dejar de seguir ${name}`, () => unfollow(f.vehicleId))}
                </View>
              );
            })}
          </ScrollView>
        )}
      </WebContainer>

      <Modal visible={creating} transparent animationType="slide" onRequestClose={() => (picking ? setPicking(null) : closeForm())}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
          <Pressable style={{ flex: 1, minHeight: 40 }} onPress={closeForm} accessibilityRole="button" accessibilityLabel="Cerrar" />
          <View style={{ flexShrink: 1, height: picking ? "80%" : undefined, width: "100%", maxWidth: 560, alignSelf: "center", overflow: "hidden", backgroundColor: theme.card, borderTopLeftRadius: 26, borderTopRightRadius: 26 }}>
            {picking ? (
              <>
                <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 6, paddingTop: 10 }}>
                  <Pressable onPress={() => setPicking(null)} accessibilityRole="button" accessibilityLabel="Volver" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                    <Ionicons name="chevron-back" size={24} color={theme.text} />
                  </Pressable>
                  <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 22, fontWeight: "800", letterSpacing: -0.6 }}>{picking === "brand" ? "Marca" : "Modelo"}</Text>
                </View>
                <SelectionModal
                  key={picking}
                  visible
                  variant="embedded"
                  allowAdd
                  title=""
                  options={picking === "brand" ? BRANDS : models}
                  value={form[picking]}
                  onSelect={(v) => set(picking === "brand" ? { brand: v, model: v === form.brand ? form.model : "" } : { model: v })}
                  onClose={() => setPicking(null)}
                />
              </>
            ) : (
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 20, gap: 12 }}>
                <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 26, lineHeight: 31, fontWeight: "800", letterSpacing: -0.8 }}>¿Qué auto <Text style={{ color: theme.accent, fontWeight: "800" }}>buscás</Text>?</Text>
                <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21, marginTop: -6 }}>Completá lo que te importe. El resto lo podés dejar vacío.</Text>
                {label("Marca")}
                {picker("brand", "Marca")}
                {label("Modelo")}
                {picker("model", "Modelo", !form.brand)}
                {label("Año")}
                <View style={{ flexDirection: "row", gap: 10 }}>{numberInput("minYear", "Año desde", "Desde")}{numberInput("maxYear", "Año hasta", "Hasta")}</View>
                {label("Precio")}
                <View style={{ flexDirection: "row", gap: 10 }}>{numberInput("minPrice", "Precio desde", "Desde")}{numberInput("maxPrice", "Precio hasta", "Hasta")}</View>
                <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18, marginTop: -4 }}>Se compara con el número del aviso, esté en pesos o en dólares.</Text>
                {!!formError && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 15, fontWeight: "600" }}>{formError}</Text>}
                <View style={{ flexDirection: "row", gap: 10, marginTop: 6 }}>
                  <Pressable onPress={closeForm} accessibilityRole="button" style={{ flex: 1, minHeight: 52, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.background }}>
                    <Text style={{ color: theme.text, fontSize: 16, fontWeight: "800" }}>Cancelar</Text>
                  </Pressable>
                  <Pressable onPress={create} disabled={saving} accessibilityRole="button" accessibilityState={{ disabled: saving }} style={{ flex: 1.4, minHeight: 52, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: saving ? 0.6 : 1 }}>
                    <Text style={{ color: theme.buttonText, fontSize: 16, fontWeight: "800" }}>{saving ? "Guardando…" : "Avisame"}</Text>
                  </Pressable>
                </View>
              </ScrollView>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
      <CustomAlert visible={!!error} title="Algo falló" message={error} onClose={() => setError("")} />
    </SafeAreaView>
  );
}
