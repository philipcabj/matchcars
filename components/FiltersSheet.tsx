// Panel de filtros del inicio. No guarda nada propio: lee y escribe los
// filtros de app/(tabs)/index.tsx, y los resultados cambian al instante.
import { SelectionModal } from "@/components/SelectionModal";
import { Text } from "@/components/ui/Text";
import { useTheme } from "@/contexts/ThemeContext";
import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const ANY = "Cualquiera";

export type FilterField = {
  key: string;
  label: string;
  value: string; // "" = sin elegir
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  onOpen?: () => void;
  loading?: boolean;
  disabledHint?: string; // si viene, no se puede abrir y explica por qué
};

export type FilterChoice = {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
};

type Props = {
  visible: boolean;
  onClose: () => void;
  onClear: () => void;
  canClear: boolean;
  resultLabel: string;
  sort: FilterChoice;
  currency: FilterChoice;
  financing: FilterChoice;
  car: FilterField[];
  price: FilterField[];
  rest: FilterField[];
};

export function FiltersSheet({ visible, onClose, onClear, canClear, resultLabel, sort, currency, financing, car, price, rest }: Props) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const open = [...car, ...price, ...rest].find((f) => f.key === openKey);

  const close = () => {
    setOpenKey(null);
    onClose();
  };

  const renderChoice = (choice: FilterChoice) => (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 16, fontWeight: "800", color: theme.text }}>{choice.label}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {choice.options.map((o) => {
          const selected = o.value === choice.value;
          return (
            <Pressable
              key={o.value}
              onPress={() => choice.onChange(o.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 16, borderRadius: 99, backgroundColor: selected ? theme.ink : theme.background }}
            >
              <Text style={{ fontSize: 14, fontWeight: "700", color: selected ? "#FFFFFF" : theme.text }}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  const renderFields = (fields: FilterField[]) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {fields.map((f) => (
        <Pressable
          key={f.key}
          disabled={!!f.disabledHint}
          onPress={() => { f.onOpen?.(); setOpenKey(f.key); }}
          accessibilityRole="button"
          accessibilityLabel={`${f.label}: ${f.disabledHint ?? (f.value ? f.options.find((o) => o.value === f.value)?.label ?? f.value : ANY)}`}
          accessibilityState={{ disabled: !!f.disabledHint }}
          style={({ pressed }) => ({ flexGrow: 1, flexBasis: "46%", minHeight: 58, justifyContent: "center", borderRadius: 14, paddingHorizontal: 14, paddingVertical: 9, backgroundColor: f.value ? theme.accentSoft : theme.background, opacity: f.disabledHint ? 0.55 : pressed ? 0.7 : 1 })}
        >
          <Text style={{ fontSize: 13, color: f.value ? theme.accentSoftText : theme.textMuted }}>{f.label}</Text>
          <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: "700", color: f.value ? theme.accentSoftText : theme.text }}>
            {f.disabledHint ?? (f.value ? f.options.find((o) => o.value === f.value)?.label ?? f.value : ANY)}
          </Text>
        </Pressable>
      ))}
    </View>
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => (open ? setOpenKey(null) : close())}>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.5)" }}>
        <Pressable onPress={close} accessibilityLabel="Cerrar filtros" style={{ flex: 1, minHeight: insets.top + 40 }} />
        <View style={{ height: "86%", width: "100%", maxWidth: 800, alignSelf: "center", backgroundColor: theme.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: "hidden" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingLeft: open ? 6 : 18, paddingRight: 6, paddingTop: 10, paddingBottom: 6 }}>
            {open && (
              <Pressable onPress={() => setOpenKey(null)} accessibilityRole="button" accessibilityLabel="Volver a los filtros" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="chevron-back" size={24} color={theme.text} />
              </Pressable>
            )}
            <Text accessibilityRole="header" style={{ flex: 1, fontSize: 24, fontWeight: "800", letterSpacing: -0.7, color: theme.title }}>
              {open ? open.label : <>Filtrá <Text style={{ color: theme.accent, fontWeight: "800" }}>a tu gusto</Text>.</>}
            </Text>
            <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Cerrar" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="close" size={24} color={theme.text} />
            </Pressable>
          </View>

          {open ? (
            open.loading ? (
              <ActivityIndicator color={theme.accent} style={{ marginTop: 40 }} />
            ) : (
              <SelectionList field={open} onDone={() => setOpenKey(null)} bottom={insets.bottom} />
            )
          ) : (
            <>
              <ScrollView contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 6, paddingBottom: 24, gap: 20 }}>
                {renderChoice(sort)}
                <View style={{ gap: 8 }}>
                  <Text style={{ fontSize: 16, fontWeight: "800", color: theme.text }}>El auto</Text>
                  {renderFields(car)}
                </View>
                {renderChoice(currency)}
                {renderFields(price)}
                <View style={{ gap: 8 }}>
                  <Text style={{ fontSize: 16, fontWeight: "800", color: theme.text }}>Uso y ubicación</Text>
                  {renderFields(rest)}
                </View>
                {renderChoice(financing)}
              </ScrollView>
              <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 18, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 14), borderTopWidth: 1, borderTopColor: theme.border }}>
                <Pressable onPress={onClear} disabled={!canClear} accessibilityRole="button" accessibilityState={{ disabled: !canClear }} style={{ minHeight: 54, paddingHorizontal: 18, justifyContent: "center", borderRadius: 16, borderWidth: 2, borderColor: theme.text, opacity: canClear ? 1 : 0.35 }}>
                  <Text style={{ fontSize: 17, fontWeight: "800", color: theme.text }}>Limpiar</Text>
                </Pressable>
                <Pressable onPress={close} accessibilityRole="button" style={{ flex: 1, minHeight: 54, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground }}>
                  <Text style={{ fontSize: 17, fontWeight: "800", color: theme.buttonText }}>{resultLabel}</Text>
                </Pressable>
              </View>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

function SelectionList({ field, onDone, bottom }: { field: FilterField; onDone: () => void; bottom: number }) {
  return (
    <View style={{ flex: 1, paddingBottom: bottom }}>
      <SelectionModal
        visible
        variant="embedded"
        title={field.label}
        options={[ANY, ...field.options.map((o) => o.label)]}
        value={field.options.find((o) => o.value === field.value)?.label ?? (field.value || ANY)}
        searchable={field.options.length > 12}
        onSelect={(label) => field.onChange(label === ANY ? "" : field.options.find((o) => o.label === label)?.value ?? "")}
        onClose={onDone}
      />
    </View>
  );
}
