import { FinancingCard } from "@/components/car/FinancingCard";
import { PriceMeter } from "@/components/car/PriceMeter";
import { ReplayableVideo } from "@/components/car/ReplayableVideo";
import { Header } from "@/components/Header";
import { SelectionModal } from "@/components/SelectionModal";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { PROVINCES } from "@/config/locations";
import { cardElevation } from "@/config/theme";
import { useTheme } from "@/contexts/ThemeContext";
import type { PriceSuggestion } from "@/hooks/usePriceSuggestion";
import { app } from "@/lib/firebase";
import { type CarEdit } from "@/lib/carEdit";
import { money, roundPrice } from "@/lib/money";
import { getPriceTag } from "@/lib/priceTag";
import { CARD_IMAGE, getOptimizedImageUrl } from "@/utils/imageUtils";
import type { Vehicle } from "@/types/vehicle";
import { Ionicons } from "@expo/vector-icons";
import { ResizeMode } from "expo-av";
import { Image } from "expo-image";
import { getFunctions, httpsCallable } from "firebase/functions";
import React, { useState } from "react";
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, TextInput, useWindowDimensions, View, type TextInputProps } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-aware-scroll-view";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type Picker = "province" | "city" | "reason" | "fuel" | "gearbox";
type TextKey = { [K in keyof CarEdit]: CarEdit[K] extends string ? K : never }[keyof CarEdit];
type FlagKey = { [K in keyof CarEdit]: CarEdit[K] extends boolean ? K : never }[keyof CarEdit];
export type CarEditTab = "precio" | "fotos" | "datos";

const TABS: { key: CarEditTab; label: string }[] = [{ key: "precio", label: "Precio" }, { key: "fotos", label: "Fotos" }, { key: "datos", label: "Datos" }];
const MAX_GALLERY = 8;

type Props = {
  vehicle: Vehicle;
  form: CarEdit;
  onChange: (patch: Partial<CarEdit>) => void;
  initialTab: CarEditTab;
  cities: string[];
  market: PriceSuggestion;
  uploading: boolean;
  saving: boolean;
  dirty: boolean;
  onPickImage: (type: "cover" | "gallery") => void;
  onRemoveImage: (index: number) => void;
  onPickVideo: () => void;
  onRemoveVideo: () => void;
  onDelete: () => void;
  onSave: () => void;
  onBack: () => void;
};

export function CarEditForm({ vehicle, form, onChange, initialTab, cities, market, uploading, saving, dirty, onPickImage, onRemoveImage, onPickVideo, onRemoveVideo, onDelete, onSave, onBack }: Props) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<CarEditTab>(initialTab);
  const [picking, setPicking] = useState<Picker | null>(null);
  const [writing, setWriting] = useState(false);
  const [writeFailed, setWriteFailed] = useState(false);

  const name = vehicle.model || "auto";
  const card = { ...cardElevation, backgroundColor: theme.card, borderRadius: 24, padding: 18 };
  const rowStyle = { minHeight: 56, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 10 } as const;
  const line = (last?: boolean) => ({ borderBottomWidth: last ? 0 : 1, borderBottomColor: theme.border });
  const inputStyle = { minHeight: 50, fontFamily: "Inter_500Medium", fontSize: 16, color: theme.inputText, backgroundColor: theme.inputBackground, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 };
  const muted = { color: theme.textMuted, fontSize: 14, lineHeight: 20 };
  const cardTitle = (text: string) => <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800", letterSpacing: -0.6 }}>{text}</Text>;
  const label = (text: string) => <Text style={{ color: theme.textMuted, fontSize: 14, fontWeight: "600" }}>{text}</Text>;

  const pickers: Record<Picker, { title: string; value: string; options: string[]; search?: boolean; onSelect: (v: string) => void }> = {
    province: { title: "Provincia", value: form.province, options: PROVINCES, search: true, onSelect: (v) => onChange(v === form.province ? {} : { province: v, city: "" }) },
    city: { title: "Ciudad", value: form.city, options: cities, search: true, onSelect: (v) => onChange({ city: v }) },
    reason: { title: "Motivo de venta", value: form.sellingReason, options: ["Cambio de auto", "Necesidad económica", "Poco uso", "Urgente", "Otro"], onSelect: (v) => onChange({ sellingReason: v }) },
    fuel: { title: "Combustible", value: form.fuelType, options: ["Nafta", "Diésel", "Híbrido", "Eléctrico", "GNC"], onSelect: (v) => onChange({ fuelType: v }) },
    gearbox: { title: "Caja", value: form.gearbox, options: ["Manual", "Automática"], onSelect: (v) => onChange({ gearbox: v }) },
  };
  const picker = picking && pickers[picking];

  const row = (key: Picker, opts: { blocked?: string | false; last?: boolean } = {}) => {
    const { title, value } = pickers[key];
    return (
      <Pressable onPress={() => { Keyboard.dismiss(); setPicking(key); }} disabled={!!opts.blocked} accessibilityRole="button" accessibilityLabel={`${title}: ${value || opts.blocked || "elegir"}`} accessibilityState={{ disabled: !!opts.blocked }} style={({ pressed }) => [rowStyle, line(opts.last), { opacity: pressed ? 0.6 : 1 }]}>
        <Text style={{ width: 132, color: theme.textMuted, fontSize: 15, fontWeight: "600" }}>{title}</Text>
        <Text numberOfLines={2} style={{ flex: 1, textAlign: "right", color: value ? theme.text : opts.blocked ? theme.textMuted : theme.accent, fontSize: 16, fontWeight: opts.blocked && !value ? "500" : "800" }}>{value || opts.blocked || "Elegir"}</Text>
        {!opts.blocked && <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />}
      </Pressable>
    );
  };

  const inputRow = (title: string, key: TextKey, opts: TextInputProps & { digits?: number; last?: boolean } = {}) => {
    const { digits, last, ...input } = opts;
    return (
      <View style={[rowStyle, line(last)]}>
        <Text style={{ width: 132, color: theme.textMuted, fontSize: 15, fontWeight: "600" }}>{title}</Text>
        <TextInput
          value={digits && form[key] ? Number(form[key]).toLocaleString("es-AR") : form[key]}
          onChangeText={(t) => onChange({ [key]: digits ? t.replace(/\D/g, "").slice(0, digits) : t })}
          accessibilityLabel={title}
          placeholderTextColor={theme.textMuted}
          returnKeyType="done"
          {...(digits ? { keyboardType: "number-pad" as const, inputAccessoryViewButtonLabel: "Listo" } : {})}
          {...input}
          style={{ flex: 1, minWidth: 0, minHeight: 44, padding: 0, textAlign: "right", color: theme.text, fontSize: 16, fontFamily: "Inter_800ExtraBold" }}
        />
      </View>
    );
  };

  const toggle = (text: string, key: FlagKey, last?: boolean) => (
    <Pressable onPress={() => onChange({ [key]: !form[key] })} accessibilityRole="checkbox" accessibilityState={{ checked: form[key] }} style={({ pressed }) => [rowStyle, line(last), { opacity: pressed ? 0.6 : 1 }]}>
      <Text style={{ flex: 1, color: theme.text, fontSize: 16, fontWeight: "600" }}>{text}</Text>
      <Ionicons name={form[key] ? "checkmark-circle" : "ellipse-outline"} size={26} color={form[key] ? theme.accentBright : theme.textMuted} />
    </Pressable>
  );

  const button = (text: string, onPress: () => void, opts: { icon?: keyof typeof Ionicons.glyphMap; main?: boolean; disabled?: boolean } = {}) => (
    <Pressable onPress={onPress} disabled={opts.disabled} accessibilityRole="button" accessibilityState={{ disabled: !!opts.disabled }} style={({ pressed }) => ({ minHeight: opts.main ? 54 : 46, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 14, borderRadius: 16, backgroundColor: opts.main ? theme.buttonBackground : theme.card, borderWidth: opts.main ? 0 : 2, borderColor: theme.text, opacity: opts.disabled ? 0.5 : pressed ? 0.8 : 1 })}>
      {opts.icon && <Ionicons name={opts.icon} size={20} color={theme.text} />}
      <Text style={{ flexShrink: 1, textAlign: "center", color: opts.main ? theme.buttonText : theme.text, fontSize: opts.main ? 18 : 16, fontWeight: "800", letterSpacing: -0.3 }}>{text}</Text>
    </Pressable>
  );

  const writeDescription = async () => {
    setWriting(true);
    setWriteFailed(false);
    try {
      const extras = [
        form.singleOwner && "único dueño", form.serviceRecords && "services oficiales", form.vtvValid && "VTV al día",
        form.papersUpToDate && "papeles al día", form.warranty && "en garantía", form.acceptsFinancing && "acepta financiación",
      ].filter(Boolean).join(", ");
      const res = await httpsCallable<object, { text: string }>(getFunctions(app), "generateVehicleDescription")({
        brand: vehicle.brand, model: vehicle.model, version: vehicle.version ?? "", year: String(vehicle.year ?? ""),
        km: form.km, city: form.city, province: form.province, currency: form.currency, price: form.price,
        fuel: form.fuelType ? `motor ${form.fuelType.toLowerCase()}` : "", gear: form.gearbox ? `caja ${form.gearbox.toLowerCase()}` : "", extras,
      });
      onChange({ description: res.data.text.trim() });
    } catch (e) {
      console.error("[editar auto] descripción", e);
      setWriteFailed(true);
    } finally {
      setWriting(false);
    }
  };

  // Precio
  const price = Number(form.price) || 0;
  const symbol = form.currency === "USD" ? "US$" : "$";
  const hasMarket = !market.loading && market.avg > 0;
  const tag = getPriceTag(price, market, true);
  const suggested = roundPrice(market.avg, form.currency);
  const range = [market.min, market.max].map((n) => money(roundPrice(n, form.currency), form.currency));

  const priceTab = (
    <>
      <View style={[card, { gap: 14 }]}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }}>
          <Text style={{ color: price ? theme.price : theme.textMuted, fontSize: 30, fontWeight: "800" }}>{symbol}</Text>
          <TextInput
            value={price ? price.toLocaleString("es-AR") : ""}
            onChangeText={(t) => onChange({ price: t.replace(/\D/g, "").replace(/^0+/, "").slice(0, 10) })}
            keyboardType="number-pad"
            inputAccessoryViewButtonLabel="Listo"
            accessibilityLabel={form.currency === "USD" ? "Precio en dólares" : "Precio en pesos"}
            placeholder="0"
            placeholderTextColor={theme.textMuted}
            style={{ minWidth: 40, maxWidth: "85%", minHeight: 56, color: theme.price, fontSize: form.price.length > 9 ? 30 : 36, letterSpacing: -1.2, fontFamily: "Inter_800ExtraBold" }}
          />
        </View>
        {hasMarket && (
          <>
            {tag ? <PriceMeter tag={tag} market={market} /> : price > 0 ? (
              <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 15, lineHeight: 21, fontWeight: "600" }}>
                {price > market.max ? "Está muy por encima de lo que vale este auto." : "Está muy por debajo de lo que vale este auto. Fijate que no falte un número."}
              </Text>
            ) : null}
            <Text style={muted}>
              {market.source === "listings" ? `${market.count} autos parecidos en MatchCars van de ` : "La guía de enero de 2026 "}
              {range[0] === range[1] ? `${market.source === "listings" ? "" : "marca "}${range[0]}.` : `${market.source === "listings" ? "" : "va de "}${range[0]} a ${range[1]}.`}
            </Text>
            {suggested !== price && button(`Usar ${money(suggested, form.currency)}`, () => onChange({ price: String(suggested) }))}
          </>
        )}
        <Text style={muted}>Si lo bajás, les avisamos a quienes pidieron el aviso de precio.</Text>
      </View>

      <View style={[card, { paddingBottom: 4 }]}>
        {cardTitle("Condiciones")}
        {toggle("Precio conversable", "negotiablePrice")}
        {toggle("Entrega inmediata", "immediateDelivery")}
        {toggle("Acepto permuta", "acceptsTradeIn")}
        {form.acceptsTradeIn && (
          <View style={[{ gap: 6, paddingVertical: 12 }, line()]}>
            {label("¿Qué buscás a cambio? (opcional)")}
            <TextInput value={form.tradeInWanted} onChangeText={(t) => onChange({ tradeInWanted: t })} accessibilityLabel="Qué buscás a cambio" placeholder="Ej: una SUV más nueva" placeholderTextColor={theme.textMuted} maxLength={120} returnKeyType="done" style={inputStyle} />
          </View>
        )}
        {row("reason", { last: true })}
      </View>

      <FinancingCard form={form} onChange={onChange} price={price} currency={form.currency} />
    </>
  );

  // Fotos
  const tile = Math.floor((Math.min(width, 560) - 32 - 36 - 20) / 3);
  const photosTab = (
    <>
      <View style={[card, { gap: 14 }]}>
        {cardTitle("Portada")}
        <Pressable onPress={() => onPickImage("cover")} disabled={uploading} accessibilityRole="button" accessibilityLabel={form.cover ? "Cambiar la foto de portada" : "Subir la foto de portada"} style={{ aspectRatio: 4 / 3, borderRadius: 18, overflow: "hidden", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: theme.inputBackground }}>
          {form.cover ? <Image source={{ uri: getOptimizedImageUrl(form.cover, CARD_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : (
            <>
              <Ionicons name="camera-outline" size={30} color={theme.textMuted} />
              <Text style={{ color: theme.textMuted, fontSize: 15, fontWeight: "600" }}>Subir la portada</Text>
            </>
          )}
        </Pressable>
        {!!form.cover && button("Cambiar la portada", () => onPickImage("cover"), { icon: "image-outline", disabled: uploading })}
      </View>

      <View style={[card, { gap: 14 }]}>
        <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" }}>
          {cardTitle("Más fotos")}
          <Text style={{ color: theme.textMuted, fontSize: 15, fontWeight: "700" }}>{form.gallery.length} de {Math.max(MAX_GALLERY, form.gallery.length)}</Text>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          {form.gallery.map((uri, i) => (
            <View key={`${uri}${i}`} style={{ width: tile, height: Math.round(tile * 0.75), borderRadius: 14, overflow: "hidden", backgroundColor: theme.inputBackground }}>
              <Image source={{ uri: getOptimizedImageUrl(uri, CARD_IMAGE) }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
              <Pressable onPress={() => onRemoveImage(i)} disabled={uploading} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Sacar la foto ${i + 1}`} style={{ position: "absolute", top: 4, right: 4, width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(17,24,39,0.75)" }}>
                <Ionicons name="close" size={18} color="#FFFFFF" />
              </Pressable>
            </View>
          ))}
          {form.gallery.length < MAX_GALLERY && (
            <Pressable onPress={() => onPickImage("gallery")} disabled={uploading} accessibilityRole="button" accessibilityLabel="Agregar fotos" style={{ width: tile, height: Math.round(tile * 0.75), borderRadius: 14, borderWidth: 2, borderStyle: "dashed", borderColor: theme.accent, alignItems: "center", justifyContent: "center" }}>
              {uploading ? <ActivityIndicator color={theme.accent} /> : <Ionicons name="add" size={28} color={theme.accent} />}
            </Pressable>
          )}
        </View>
      </View>

      <View style={[card, { gap: 14 }]}>
        {cardTitle("Video")}
        {form.video ? (
          <>
            <View style={{ alignSelf: "center", width: "65%", aspectRatio: 9 / 16, borderRadius: 18, overflow: "hidden", backgroundColor: "#000000" }}>
              <ReplayableVideo uri={form.video} style={{ width: "100%", height: "100%" }} useNativeControls resizeMode={ResizeMode.CONTAIN} shouldPlay={false} isMuted />
            </View>
            {button("Cambiar el video", onPickVideo, { icon: "videocam-outline", disabled: uploading })}
            <Pressable onPress={onRemoveVideo} disabled={uploading} accessibilityRole="button" style={{ minHeight: 44, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ color: theme.error, fontSize: 16, fontWeight: "700" }}>Sacar el video</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={muted}>Una vuelta corta alrededor del auto muestra más que diez fotos. Incluido en los planes PRO.</Text>
            {button("Elegir un video", onPickVideo, { icon: "videocam-outline", disabled: uploading })}
          </>
        )}
      </View>
    </>
  );

  const dataTab = (
    <>
      <View style={[card, { paddingBottom: 4 }]}>
        {cardTitle("El auto")}
        {inputRow("Kilómetros", "km", { digits: 7, placeholder: "Ej: 35.000" })}
        {row("fuel")}
        {row("gearbox")}
        {inputRow("Motor", "engine", { placeholder: "Ej: 1.6 16v" })}
        {inputRow("Dirección", "wheelType", { placeholder: "Ej: asistida" })}
        {inputRow("Airbags", "airbags", { digits: 2, placeholder: "Cuántos" })}
        {inputRow("Levantacristales", "windowsAuto", { digits: 1, placeholder: "Cuántos", last: true })}
      </View>

      <View style={[card, { paddingBottom: 4 }]}>
        {cardTitle("Dónde está")}
        {row("province")}
        {row("city", { blocked: !form.province && "Primero la provincia", last: true })}
      </View>

      <View style={[card, { gap: 12 }]}>
        {cardTitle("Descripción")}
        <TextInput value={form.description} onChangeText={(t) => onChange({ description: t })} editable={!writing} accessibilityLabel="Descripción del auto" placeholder="Contá el estado, los services, los extras…" placeholderTextColor={theme.textMuted} multiline submitBehavior="blurAndSubmit" returnKeyType="done" style={[inputStyle, { minHeight: 130, lineHeight: 22, textAlignVertical: "top" }]} />
        {button(writing ? "Escribiendo…" : form.description.trim() ? "Escribirla de nuevo con IA" : "Escribirla con IA", writeDescription, { icon: "sparkles", disabled: writing })}
        {writeFailed && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 15, fontWeight: "600" }}>No se pudo escribir. Probá de nuevo en un rato.</Text>}
      </View>

      <View style={[card, { gap: 12 }]}>
        {cardTitle("Equipamiento")}
        <TextInput value={form.featuresText} onChangeText={(t) => onChange({ featuresText: t })} accessibilityLabel="Equipamiento, separado por comas" placeholder="Aire acondicionado, cámara de retroceso…" placeholderTextColor={theme.textMuted} multiline submitBehavior="blurAndSubmit" returnKeyType="done" style={[inputStyle, { minHeight: 84, lineHeight: 22, textAlignVertical: "top" }]} />
        <Text style={muted}>Separá cada cosa con una coma.</Text>
      </View>

      <View style={[card, { paddingBottom: 4 }]}>
        {cardTitle("Historial y papeles")}
        <Text style={[muted, { marginTop: 4 }]}>Marcá solo lo que puedas mostrar.</Text>
        {toggle("Único dueño", "singleOwner")}
        {toggle("Services oficiales", "serviceRecords")}
        {toggle("VTV al día", "vtvValid")}
        {toggle("Papeles al día", "papersUpToDate")}
        {toggle("En garantía", "warranty")}
        {toggle("Transferible 100% online (RUNA)", "transferibleOnline", true)}
      </View>

      <Pressable onPress={onDelete} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 50, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, opacity: pressed ? 0.6 : 1 })}>
        <Ionicons name="trash-outline" size={20} color={theme.error} />
        <Text style={{ color: theme.error, fontSize: 16, fontWeight: "700" }}>Eliminar la publicación</Text>
      </Pressable>
    </>
  );

  // Un auto que ya estaba sin precio se puede seguir editando; lo que no se puede es borrárselo.
  const lostPrice = !price && Number(vehicle.price) > 0;

  return (
    <View style={{ flex: 1 }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions onBackPress={onBack} />
      <KeyboardAwareScrollView key={tab} style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", padding: 16, paddingTop: 0, paddingBottom: 24, gap: 14 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" enableOnAndroid extraScrollHeight={Platform.OS === "ios" ? 60 : 0}>
        <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>
          Editá tu <Text style={{ color: theme.accent, fontWeight: "800" }}>{name}</Text>.
        </Text>
        <View accessibilityRole="tablist" style={{ flexDirection: "row", padding: 4, borderRadius: 18, backgroundColor: theme.inputBackground }}>
          {TABS.map((t) => (
            <Pressable key={t.key} onPress={() => { Keyboard.dismiss(); setTab(t.key); }} accessibilityRole="tab" accessibilityState={{ selected: tab === t.key }} style={{ flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: tab === t.key ? theme.ink : "transparent" }}>
              <Text style={{ color: tab === t.key ? "#FFFFFF" : theme.textMuted, fontSize: 15, fontWeight: "700" }}>{t.label}</Text>
            </Pressable>
          ))}
        </View>
        {vehicle.status === "rejected" && (
          <View style={[card, { gap: 6, borderWidth: 2, borderColor: theme.error }]}>
            {cardTitle("No se pudo publicar")}
            <Text style={{ color: theme.text, fontSize: 15, lineHeight: 21 }}>{vehicle.rejectionReason || "Revisá los datos y el precio."}</Text>
            <Text style={muted}>Corregilo y guardá: lo volvemos a revisar.</Text>
          </View>
        )}
        {{ precio: priceTab, fotos: photosTab, datos: dataTab }[tab]}
      </KeyboardAwareScrollView>

      <View style={{ backgroundColor: theme.card, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 12, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 12) }}>
        <View style={{ width: "100%", maxWidth: 528, alignSelf: "center" }}>
          {button(
            saving ? "Guardando…" : uploading ? "Subiendo…" : lostPrice ? "Poné el precio para guardar" : vehicle.status === "rejected" ? "Guardar y enviar a revisión" : "Guardar",
            onSave,
            { main: true, disabled: saving || uploading || lostPrice || writing || (!dirty && vehicle.status !== "rejected") },
          )}
        </View>
      </View>

      <Modal visible={!!picker} transparent animationType="slide" onRequestClose={() => setPicking(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
          <Pressable style={{ ...StyleSheet.absoluteFillObject }} onPress={() => setPicking(null)} accessibilityRole="button" accessibilityLabel="Cerrar" />
          {picker && (
            <View style={{ height: picker.search ? "80%" : 90 + picker.options.length * 52 + insets.bottom, width: "100%", maxWidth: 560, alignSelf: "center", overflow: "hidden", backgroundColor: theme.card, borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingBottom: insets.bottom }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: 20, paddingRight: 8, paddingTop: 10 }}>
                <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 22, fontWeight: "800", letterSpacing: -0.6 }}>{picker.title}</Text>
                <Pressable onPress={() => setPicking(null)} accessibilityRole="button" accessibilityLabel="Cerrar la lista" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="close" size={24} color={theme.text} />
                </Pressable>
              </View>
              <SelectionModal key={picking} visible variant="embedded" title="" searchable={!!picker.search} allowAdd={picking === "city"} placeholder={`Buscar ${picker.title.toLowerCase()}`} options={picker.options} value={picker.value} onSelect={picker.onSelect} onClose={() => setPicking(null)} />
            </View>
          )}
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}
