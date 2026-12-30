import { Header } from "@/components/Header";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useCompare } from "@/contexts/CompareContext";
import { useTheme } from "@/contexts/ThemeContext";
import { cdnImage } from "@/lib/cloudinary";
import { bestIndexes, shortMoney, winsByCar } from "@/lib/compare";
import { db } from "@/lib/firebase";
import { toVehicle } from "@/lib/toVehicle";
import type { Vehicle } from "@/types/vehicle";
import { CARD_IMAGE } from "@/utils/imageUtils";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { doc, getDoc } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

// null = el aviso ya no existe
type Fresh = Record<string, Vehicle | null>;

const DECLARED: [string, (v: Vehicle) => unknown][] = [
  ["Permuta", (v) => v.acceptsTradeIn],
  ["Financiación", (v) => v.acceptsFinancing],
  ["Precio conversable", (v) => v.negotiablePrice],
  ["Único dueño", (v) => v.singleOwner],
  ["Services al día", (v) => v.serviceRecords],
  ["VTV vigente", (v) => v.vtvValid],
  ["Papeles al día", (v) => v.papersUpToDate],
  ["Garantía", (v) => v.warranty],
];

const unavailable = (v: Vehicle | null) => {
  if (!v || v.status === "deleted") return "Ya no está";
  if (v.status === "sold") return "Vendido";
  if (v.status === "reserved") return "Reservado";
  return v.published === false ? "En pausa" : null;
};

export default function CompareScreen() {
  const { selectedVehicles, toggleVehicle, clearSelection } = useCompare();
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  // La selección vive en memoria con los datos del listado: al entrar se vuelve a
  // leer cada aviso, por si cambió el precio o se vendió, y para tener los datos
  // que el listado no trae (VTV, garantía, papeles).
  const [fresh, setFresh] = useState<Fresh>({});
  useEffect(() => {
    let cancelled = false;
    selectedVehicles.forEach(async (v) => {
      try {
        const snap = await getDoc(doc(db, "vehicles", v.id));
        const data: any = snap.data();
        if (!cancelled) setFresh((prev) => ({ ...prev, [v.id]: data ? { ...data, ...toVehicle(v.id, data) } : null }));
      } catch {
        // Sin conexión quedan los datos del listado.
      }
    });
    return () => { cancelled = true; };
  }, [selectedVehicles]);

  const goHome = () => router.navigate("/(tabs)");

  const cars = selectedVehicles.map((v) => fresh[v.id] ?? v);
  const states = selectedVehicles.map((v) => (v.id in fresh ? unavailable(fresh[v.id]) : null));
  const three = cars.length === 3;

  // El nombre más corto que los distinga entre sí.
  const names = cars.map((c, i) => {
    const model = c.model || c.brand || "Auto";
    const same = cars.filter((o) => o.model === c.model);
    if (same.length === 1) return model;
    const withYear = `${model} ${c.year ?? ""}`.trim();
    return same.filter((o) => String(o.year) === String(c.year)).length === 1 ? withYear : `${withYear} (${i + 1})`;
  });

  if (cars.length === 0) {
    return (
      <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
        <Header showBack title="Comparar" hideRightOptions />
        <EmptyState
          icon="git-compare-outline"
          title="Elegí autos para comparar"
          text="Tocá el botón de comparar en las tarjetas de los autos que te gusten. Podés sumar hasta 3."
          action={{ label: "Ver autos", onPress: goHome }}
        />
      </SafeAreaView>
    );
  }

  const text = (get: (v: Vehicle) => unknown) => cars.map((c) => String(get(c) || "—"));
  const rows: { label: string; values: string[]; best?: number[] }[] = [
    { label: "Precio", values: cars.map((c) => shortMoney(c.price, c.currency)), best: bestIndexes(cars, "price") },
    { label: "Año", values: text((c) => c.year), best: bestIndexes(cars, "year") },
    { label: "Kilómetros", values: cars.map((c) => (c.km === undefined || c.km === null ? "—" : Number(c.km).toLocaleString("es-AR"))), best: bestIndexes(cars, "km") },
    { label: "Caja", values: text((c) => c.gearbox) },
    { label: "Combustible", values: text((c) => c.fuelType) },
    { label: "Ubicación", values: text((c) => c.city || c.province) },
  ];
  const declared = DECLARED.filter(([, get]) => cars.some(get)).map(([label, get]) => ({ label, values: cars.map((c) => !!get(c)) }));
  const wins = winsByCar(cars);
  const mixedCurrencies = new Set(cars.map((c) => c.currency || "ARS")).size > 1;

  const row = (label: string, last: boolean, cells: React.ReactNode[]) => (
    <View
      key={label}
      style={{ flexDirection: three ? "column" : "row", alignItems: three ? "stretch" : "center", gap: three ? 2 : 6, paddingVertical: three ? 8 : 5, borderBottomWidth: last ? 0 : 1, borderBottomColor: theme.border }}
    >
      <Text style={{ width: three ? undefined : 88, color: theme.textMuted, fontSize: 13, fontWeight: "600" }}>{label}</Text>
      <View style={{ flex: three ? undefined : 1, flexDirection: "row", gap: 6 }}>{cells}</View>
    </View>
  );

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header
        showBack
        transparent
        rightContent={
          <Pressable onPress={clearSelection} accessibilityRole="button" accessibilityLabel="Vaciar la comparación" style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}>
            <Text style={{ color: theme.accent, fontSize: 15, fontWeight: "700" }}>Vaciar</Text>
          </Pressable>
        }
      />
      <ScrollView contentContainerStyle={{ width: "100%", maxWidth: 720, alignSelf: "center", padding: 16, paddingTop: 0, paddingBottom: 24, gap: 14 }}>
        <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>
          Lado a <Text style={{ color: theme.accent, fontWeight: "800" }}>lado</Text>.
        </Text>

        <View style={{ flexDirection: "row", gap: three ? 8 : 12 }}>
          {cars.map((c, i) => (
            <View key={c.id} style={[cardElevation, { flex: 1, minWidth: 0, backgroundColor: theme.card, borderRadius: 22, padding: three ? 6 : 8 }]}>
              <Pressable
                onPress={() => router.push(`/car/${c.id}` as any)}
                disabled={states[i] === "Ya no está"}
                accessibilityRole="button"
                accessibilityLabel={`${c.brand ?? ""} ${names[i]}${states[i] ? `, ${states[i]}` : ""}. Ver el auto`}
                style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
              >
                <View style={{ height: three ? 84 : 112, borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.inputBackground }}>
                  {c.coverImage
                    ? <Image source={{ uri: cdnImage(c.coverImage, CARD_IMAGE) }} style={{ width: "100%", height: "100%", opacity: states[i] ? 0.5 : 1 }} contentFit="cover" cachePolicy="memory-disk" />
                    : <Ionicons name="car-sport-outline" size={32} color={theme.textMuted} />}
                  {states[i] && (
                    <View style={{ position: "absolute", bottom: 6, backgroundColor: theme.ink, borderRadius: 99, paddingHorizontal: 9, paddingVertical: 3 }}>
                      <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "800" }}>{states[i]}</Text>
                    </View>
                  )}
                </View>
                <View style={{ paddingHorizontal: 2, paddingTop: 8, paddingBottom: 4 }}>
                  <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 12, fontWeight: "600", textAlign: "center" }}>{c.brand}</Text>
                  <Text numberOfLines={1} style={{ color: theme.title, fontSize: three ? 14 : 16, fontWeight: "800", letterSpacing: -0.3, textAlign: "center" }}>{names[i]}</Text>
                </View>
              </Pressable>
              <Pressable
                onPress={() => toggleVehicle(c)}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`Sacar ${names[i]} de la comparación`}
                style={{ position: "absolute", top: three ? 10 : 12, right: three ? 10 : 12, width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(17,24,39,0.7)" }}
              >
                <Ionicons name="close" size={18} color="#FFFFFF" />
              </Pressable>
            </View>
          ))}
          {cars.length === 1 && (
            <Pressable
              onPress={goHome}
              accessibilityRole="button"
              accessibilityLabel="Sumar otro auto para comparar"
              style={({ pressed }) => ({ flex: 1, alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 22, borderWidth: 2, borderStyle: "dashed", borderColor: theme.accentBright, opacity: pressed ? 0.6 : 1 })}
            >
              <Ionicons name="add" size={32} color={theme.accent} />
              <Text style={{ color: theme.accent, fontSize: 16, fontWeight: "800" }}>Sumá otro</Text>
            </Pressable>
          )}
          {cars.length === 2 && (
            <View pointerEvents="none" style={{ position: "absolute", top: 42, left: 0, right: 0, alignItems: "center" }}>
              <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: theme.buttonBackground, borderWidth: 3, borderColor: theme.card }}>
                <Text style={{ color: theme.buttonText, fontSize: 14, fontWeight: "800" }}>VS</Text>
              </View>
            </View>
          )}
        </View>

        {cars.length > 1 && (wins.some(Boolean) || mixedCurrencies) && (
          <View style={{ gap: 2 }}>
            {wins.map((w, i) => !!w && (
              <Text key={cars[i].id} style={{ color: theme.text, fontSize: 16, lineHeight: 22 }}>
                <Text style={{ fontWeight: "800" }}>{names[i]}</Text>: mejor en {w}.
              </Text>
            ))}
            {mixedCurrencies && <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>Los precios están en monedas distintas, así que no los comparamos.</Text>}
          </View>
        )}

        <View style={[cardElevation, { backgroundColor: theme.card, borderRadius: 24, paddingHorizontal: 14, paddingVertical: 8 }]}>
          {rows.map((r, ri) => row(r.label, ri === rows.length - 1 && !declared.length, r.values.map((v, i) => {
            const best = !!r.best?.includes(i);
            return (
              <View key={cars[i].id} accessible accessibilityLabel={`${names[i]}, ${r.label}: ${v}${best ? ", el mejor" : ""}`} style={{ flex: 1, minWidth: 0, minHeight: 38, justifyContent: "center", borderRadius: 10, paddingHorizontal: 3, paddingVertical: 6, backgroundColor: best ? theme.accentSoft : "transparent" }}>
                <Text style={{ color: best ? theme.accentSoftText : theme.text, fontSize: three ? 13 : 14, fontWeight: best ? "800" : "600", textAlign: "center" }}>{v}</Text>
              </View>
            );
          })))}
          {declared.map((r, ri) => row(r.label, ri === declared.length - 1, r.values.map((yes, i) => (
            <View key={cars[i].id} accessible accessibilityLabel={`${names[i]}, ${r.label}: ${yes ? "sí" : "no lo indica"}`} style={{ flex: 1, minHeight: 38, alignItems: "center", justifyContent: "center" }}>
              {yes ? <Ionicons name="checkmark-circle" size={22} color={theme.accentBright} /> : <Text style={{ color: theme.textMuted, fontSize: 14 }}>—</Text>}
            </View>
          ))))}
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18 }}>La raya (—) quiere decir que el vendedor no lo indicó. Preguntale antes de descartarlo.</Text>

        {cars.length === 2 && (
          <Pressable onPress={goHome} accessibilityRole="button" style={{ minHeight: 44, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ color: theme.accent, fontSize: 15, fontWeight: "700" }}>Sumar un tercer auto</Text>
          </Pressable>
        )}
      </ScrollView>

      <View style={{ backgroundColor: theme.card, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 12, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 12) }}>
        <View style={{ width: "100%", maxWidth: 720, alignSelf: "center", flexDirection: "row", gap: 10 }}>
          {cars.map((c, i) => {
            const gone = states[i] === "Ya no está";
            return (
              <Pressable
                key={c.id}
                onPress={() => router.push(`/car/${c.id}` as any)}
                disabled={gone}
                accessibilityRole="button"
                accessibilityState={{ disabled: gone }}
                style={({ pressed }) => ({ flex: 1, minWidth: 0, minHeight: 52, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, borderRadius: 16, borderWidth: 2, borderColor: theme.text, opacity: gone ? 0.4 : pressed ? 0.7 : 1 })}
              >
                <Text numberOfLines={1} style={{ color: theme.text, fontSize: three ? 14 : 17, fontWeight: "800", letterSpacing: -0.3 }}>Ver {names[i]}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </SafeAreaView>
  );
}
