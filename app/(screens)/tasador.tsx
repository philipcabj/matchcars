import { DownloadAppBanner } from "@/components/DownloadAppBanner";
import { Header } from "@/components/Header";
import { SelectionModal } from "@/components/SelectionModal";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { money, roundPrice } from "@/lib/money";
import { requestPublishAfterLogin, setPublishPrefill } from "@/lib/pendingPublish";
import { summarize, type GuideVersion } from "@/shared/guide-math";
import { loadGuideBrands, loadGuidePrices, loadVersionNames } from "@/lib/priceGuide";
import { getUsdToArsRate } from "@/lib/pricing";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

type Field = "brand" | "model" | "year" | "version";
type Currency = "ARS" | "USD";
type Brands = Awaited<ReturnType<typeof loadGuideBrands>>;

const TITLES: Record<Field, string> = { brand: "Marca", model: "Modelo", year: "Año", version: "Versión" };
const ANY_VERSION = "No sé cuál es";

const rounded = (n: number, currency: Currency) => money(roundPrice(n, currency), currency);

export default function TasadorScreen() {
  const { theme } = useTheme();
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollView>(null);

  const [car, setCar] = useState({ brand: "", model: "", year: "", version: "" });
  const [currency, setCurrency] = useState<Currency>("ARS");
  const [picking, setPicking] = useState<Field | null>(null);
  const [brands, setBrands] = useState<Brands | null>(null);
  const [versions, setVersions] = useState<(GuideVersion & { name: string })[] | null>(null);
  const [rate, setRate] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [showDownload, setShowDownload] = useState(false);
  const { brand, model, year, version } = car;

  const pick = (field: Field, value: string) => {
    if (value === car[field]) return;
    if (field === "version") return setCar({ ...car, version: value === ANY_VERSION ? "" : value });
    if (field === "year") {
      setCar({ ...car, year: value, version: "" });
      scroll.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    setVersions(null);
    setCar({ brand: field === "brand" ? value : brand, model: field === "model" ? value : "", year: "", version: "" });
  };

  useEffect(() => {
    let cancelled = false;
    loadGuideBrands().then((b) => { if (!cancelled) setBrands(b); }, () => { if (!cancelled) setFailed(true); });
    getUsdToArsRate().then((r) => { if (!cancelled) setRate(r.rate); });
    return () => { cancelled = true; };
  }, [attempt]);

  const models = brands?.find((b) => b.name === brand)?.models ?? [];
  const slugs = models.find((m) => m.name === model)?.slugs;
  useEffect(() => {
    if (!slugs) return;
    let cancelled = false;
    Promise.all([loadGuidePrices(brand, slugs), loadVersionNames(brand, slugs)]).then(
      ([prices, names]) => { if (!cancelled) setVersions(prices.map((p) => ({ ...p, name: names[p.id] ?? "" }))); },
      () => { if (!cancelled) setFailed(true); },
    );
    return () => { cancelled = true; };
  }, [brand, slugs, attempt]);

  const retry = () => { setFailed(false); setAttempt((n) => n + 1); };

  // En la web no se publica: se lleva a la gente a la app.
  const publish = () => {
    if (Platform.OS === "web") {
      const ua = navigator.userAgent;
      if (/iphone|ipad|ipod/i.test(ua)) Linking.openURL("https://apps.apple.com/ar/app/matchcars/id6757968664");
      else if (/android/i.test(ua)) Linking.openURL("https://play.google.com/store/apps/details?id=com.matchcars.app");
      else setShowDownload(true);
      return;
    }
    setPublishPrefill(car);
    if (user) return router.push("/(screens)/add-car");
    requestPublishAfterLogin();
    router.push("/login");
  };

  const ofYear = (versions ?? []).filter((v) => v.prices[year] > 0);
  const options: Record<Field, string[]> = {
    brand: (brands ?? []).map((b) => b.name),
    model: models.map((m) => m.name),
    year: [...new Set((versions ?? []).flatMap((v) => Object.keys(v.prices)))].sort((a, b) => Number(b) - Number(a)),
    version: [ANY_VERSION, ...[...new Set(ofYear.map((v) => v.name).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es", { numeric: true }))],
  };
  const chosen = version ? ofYear.filter((v) => v.name === version) : ofYear;
  const unit = currency === "USD" ? 1 / rate : 1;
  const result = summarize(chosen.map((v) => v.prices[year] * unit));
  const waitingRate = currency === "USD" && !rate;
  const found = !!year && result.count > 0 && !waitingRate;
  const spread = found && result.max > result.min;
  const dot = spread ? 12 + (76 * (result.avg - result.min)) / (result.max - result.min) : 50;
  const accent = { color: theme.accent, fontWeight: "800" as const };
  const card = [cardElevation, { backgroundColor: theme.card, borderRadius: 24, padding: 18 }];

  const field = (key: Field, blocked: string | null) => (
    <Pressable
      key={key}
      onPress={() => setPicking(key)}
      disabled={!!blocked}
      accessibilityRole="button"
      accessibilityLabel={`${TITLES[key]}: ${car[key] || blocked || "elegir"}`}
      accessibilityState={{ disabled: !!blocked }}
      style={({ pressed }) => ({ minHeight: 56, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 10, opacity: pressed ? 0.6 : 1, borderBottomWidth: key === "version" ? 0 : 1, borderBottomColor: theme.border })}
    >
      <Text style={{ width: 76, color: theme.textMuted, fontSize: 15, fontWeight: "600" }}>{TITLES[key]}</Text>
      <Text numberOfLines={2} style={{ flex: 1, textAlign: "right", color: car[key] ? theme.text : blocked ? theme.textMuted : theme.accent, fontSize: 16, fontWeight: blocked ? "500" : "800" }}>{car[key] || blocked || (key === "version" ? "Elegir para afinar" : "Elegir")}</Text>
      {!blocked && <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />}
    </Pressable>
  );

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      <ScrollView ref={scroll} contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", padding: 16, paddingTop: 0, paddingBottom: 24, gap: 14 }}>
        <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>
          {found
            ? <>Tu {model} vale <Text style={accent}>cerca de</Text></>
            : <>¿Cuánto vale <Text style={accent}>tu auto</Text>?</>}
        </Text>
        {!year && <Text style={{ color: theme.textMuted, fontSize: 16, lineHeight: 22, marginTop: -6 }}>Elegí marca, modelo y año, y te mostramos el precio de guía.</Text>}

        {!!year && waitingRate && (
          <View style={[card, { minHeight: 210, alignItems: "center", justifyContent: "center", gap: 10 }]}>
            <ActivityIndicator color={theme.accent} />
            <Text style={{ color: theme.textMuted, fontSize: 15 }}>Buscando la cotización…</Text>
          </View>
        )}

        {found && (
          <View accessibilityLiveRegion="polite" style={[card, { minHeight: 210, gap: 14, justifyContent: "center" }]}>
            <View style={{ alignItems: "center" }}>
              <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: theme.price, fontSize: 40, lineHeight: 47, fontWeight: "800", letterSpacing: -1.4 }}>{rounded(result.avg, currency)}</Text>
              <Text style={{ color: theme.textMuted, fontSize: 15, fontWeight: "500", textAlign: "center" }}>{brand} {model} · {year}</Text>
              {!!version && <Text style={{ color: theme.textMuted, fontSize: 14, textAlign: "center" }}>{version}</Text>}
            </View>
            {spread && (
              <View accessible accessibilityLabel={`Rango estimado: de ${rounded(result.min, currency)} a ${rounded(result.max, currency)}`} style={{ gap: 8 }}>
                <View style={{ height: 24, justifyContent: "center" }}>
                  <View style={{ height: 10, borderRadius: 5, backgroundColor: theme.badgeBorder }} />
                  <View style={{ position: "absolute", left: "12%", right: "12%", height: 10, borderRadius: 5, backgroundColor: theme.accentBright }} />
                  <View style={{ position: "absolute", left: `${dot}%`, marginLeft: -12, width: 24, height: 24, borderRadius: 12, backgroundColor: theme.text, borderWidth: 4, borderColor: theme.card }} />
                </View>
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
                  <View style={{ flexShrink: 1 }}>
                    <Text style={{ color: theme.textMuted, fontSize: 13 }}>La versión más simple</Text>
                    <Text style={{ color: theme.text, fontSize: 16, fontWeight: "800" }}>{rounded(result.min, currency)}</Text>
                  </View>
                  <View style={{ flexShrink: 1, alignItems: "flex-end" }}>
                    <Text style={{ color: theme.textMuted, fontSize: 13 }}>La más completa</Text>
                    <Text style={{ color: theme.text, fontSize: 16, fontWeight: "800" }}>{rounded(result.max, currency)}</Text>
                  </View>
                </View>
              </View>
            )}
            <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18, textAlign: "center" }}>
              {spread ? "El precio cambia mucho según la versión: elegí la tuya abajo. " : ""}Guía de precios de enero de 2026. Los kilómetros y el estado del auto pueden cambiarlo.
              {currency === "USD" ? ` Pasado a dólares a ${money(Math.round(rate), "ARS")}.` : ""}
            </Text>
          </View>
        )}

        {failed && (
          <View accessibilityLiveRegion="polite" style={[card, { alignItems: "center", gap: 6 }]}>
            <Ionicons name="cloud-offline-outline" size={34} color={theme.accent} />
            <Text style={{ color: theme.title, fontSize: 19, lineHeight: 24, fontWeight: "800", letterSpacing: -0.5, textAlign: "center" }}>No pudimos cargar los precios</Text>
            <Pressable onPress={retry} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 16 }}>
              <Text style={{ color: theme.accent, fontSize: 16, fontWeight: "800" }}>Probar de nuevo</Text>
            </Pressable>
          </View>
        )}

        <View style={[card, { paddingVertical: 4 }]}>
          {field("brand", brands ? null : failed ? "Sin conexión" : "Cargando…")}
          {field("model", brand ? null : "Primero la marca")}
          {field("year", !model ? "Primero el modelo" : versions ? null : failed ? "Sin conexión" : "Buscando años…")}
          {field("version", year ? null : "Primero el año")}
        </View>

        <View accessibilityRole="radiogroup" style={{ flexDirection: "row", padding: 4, borderRadius: 18, backgroundColor: theme.inputBackground }}>
          {([["ARS", "En pesos"], ["USD", "En dólares"]] as const).map(([value, label]) => {
            const active = currency === value;
            return (
              <Pressable
                key={value}
                onPress={() => { setCurrency(value); }}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                style={{ flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: active ? theme.ink : "transparent" }}
              >
                <Text style={{ color: active ? "#FFFFFF" : theme.textMuted, fontSize: 15, fontWeight: "700" }}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
        {showDownload && <DownloadAppBanner message="Descargá la app para publicar tu auto" />}
      </ScrollView>

      {found && (
        <View style={{ backgroundColor: theme.card, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 12, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 12) }}>
          <Pressable onPress={publish} accessibilityRole="button" style={({ pressed }) => ({ width: "100%", maxWidth: 528, alignSelf: "center", minHeight: 54, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: pressed ? 0.8 : 1 })}>
            <Text style={{ color: theme.buttonText, fontSize: 18, fontWeight: "800", letterSpacing: -0.3 }}>Publicar mi auto</Text>
          </Pressable>
        </View>
      )}

      <Modal visible={!!picking} transparent animationType="slide" onRequestClose={() => setPicking(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
          <Pressable style={{ flex: 1, minHeight: 40 }} onPress={() => setPicking(null)} accessibilityRole="button" accessibilityLabel="Cerrar" />
          <View style={{ flexShrink: 1, height: "80%", width: "100%", maxWidth: 560, alignSelf: "center", overflow: "hidden", backgroundColor: theme.card, borderTopLeftRadius: 26, borderTopRightRadius: 26 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: 20, paddingRight: 8, paddingTop: 10 }}>
              <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 22, fontWeight: "800", letterSpacing: -0.6 }}>{picking ? TITLES[picking] : ""}</Text>
              <Pressable onPress={() => setPicking(null)} accessibilityRole="button" accessibilityLabel="Cerrar la lista" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="close" size={24} color={theme.text} />
              </Pressable>
            </View>
            {picking && (
              <SelectionModal
                key={picking}
                visible
                variant="embedded"
                title=""
                searchable={picking !== "year"}
                placeholder={`Buscar ${TITLES[picking].toLowerCase()}`}
                options={options[picking]}
                value={car[picking] || (picking === "version" ? ANY_VERSION : "")}
                onSelect={(v) => pick(picking, v)}
                onClose={() => setPicking(null)}
              />
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}
