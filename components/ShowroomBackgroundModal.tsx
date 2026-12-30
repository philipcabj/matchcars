// components/ShowroomBackgroundModal.tsx
// "Fondo de concesionaria": pone el auto de una foto dentro del showroom fijo
// de la agencia (función showroomBackground, functions/src/showroom.ts).
// Muestra una vista previa; al aplicar se guarda una foto nueva que reemplaza
// a la elegida en el aviso (la original queda guardada). El showroom que se
// elige queda como el de la agencia para todas sus fotos. Misma lógica que
// portal/src/components/ShowroomBackgroundDialog.tsx.
import { useTheme } from "@/contexts/ThemeContext";
import { app } from "@/lib/firebase";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { getFunctions, httpsCallable } from "firebase/functions";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, TouchableOpacity, View } from "react-native";
import { Text } from "@/components/ui/Text";

type Showroom = { id: string; label: string; thumbUrl: string };
type PreviewRes = { previewUrl: string; showroomId: string; showrooms: Showroom[] };
type ApplyRes = { url: string; showroomId: string };
type Req = { photoUrl: string; showroomId?: string; action: "preview" | "apply" };

const showroomBackground = () =>
  httpsCallable<Req, PreviewRes & ApplyRes>(getFunctions(app, "us-central1"), "showroomBackground", { timeout: 180_000 });

function errorText(e: unknown): string {
  const msg = (e as { message?: string })?.message || "";
  return msg && !/^internal$/i.test(msg) ? msg : "No se pudo procesar la foto. Probá de nuevo en un rato.";
}

export function ShowroomBackgroundModal({
  photoUrl,
  onApply,
  onClose,
}: {
  /** Foto ya subida (URL de Firebase Storage). */
  photoUrl: string;
  onApply: (newUrl: string) => void;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  // choice = lo que eligió la agencia acá (pide una vista previa nueva);
  // showroomId = el que confirmó el servidor (su fijo actual).
  const [choice, setChoice] = useState<string | undefined>();
  const [showroomId, setShowroomId] = useState<string | undefined>();
  const [showrooms, setShowrooms] = useState<Showroom[]>([]);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<"preview" | "apply" | null>("preview");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    showroomBackground()({ photoUrl, showroomId: choice, action: "preview" })
      .then(({ data }) => {
        if (cancelled) return;
        setPreview(data.previewUrl);
        setShowrooms(data.showrooms);
        setShowroomId(data.showroomId);
      })
      .catch((e) => !cancelled && setError(errorText(e)))
      .finally(() => !cancelled && setBusy(null));
    return () => {
      cancelled = true;
    };
  }, [photoUrl, choice]);

  function pick(id: string) {
    if (id === showroomId || busy) return;
    setBusy("preview");
    setError(null);
    setPreview(null);
    setChoice(id);
  }

  async function apply() {
    setBusy("apply");
    setError(null);
    try {
      const { data } = await showroomBackground()({ photoUrl, showroomId, action: "apply" });
      onApply(data.url);
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(null);
    }
  }

  return (
    <Modal visible transparent animationType="fade" onRequestClose={busy ? undefined : onClose}>
      <Pressable
        onPress={busy ? undefined : onClose}
        style={{ flex: 1, backgroundColor: "rgba(17,24,39,0.55)", justifyContent: "center", padding: 16 }}
      >
        <Pressable onPress={() => {}} style={{ backgroundColor: theme.card, borderRadius: 26, maxHeight: "92%", width: "100%", maxWidth: 560, alignSelf: "center" }}>
          <ScrollView contentContainerStyle={{ padding: 18, gap: 14 }}>
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 24, lineHeight: 29, fontWeight: "800", letterSpacing: -0.8 }}>Fondo de <Text style={{ color: theme.accent, fontWeight: "800" }}>agencia</Text></Text>
                <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21, marginTop: 4 }}>
                  El auto se pone en el showroom de tu agencia, con tu logo si tenés la marca de agua activada. La foto original no se borra.
                </Text>
              </View>
              <TouchableOpacity onPress={onClose} disabled={!!busy} accessibilityLabel="Cerrar" hitSlop={12}>
                <Ionicons name="close" size={22} color={theme.secondaryText} />
              </TouchableOpacity>
            </View>

            <View style={{ width: "100%", aspectRatio: 4 / 3, borderRadius: 18, overflow: "hidden", backgroundColor: theme.inputBackground }}>
              {preview && <Image source={{ uri: preview }} style={{ width: "100%", height: "100%" }} contentFit="cover" />}
              {busy === "preview" && (
                <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", gap: 8, padding: 16 }}>
                  <ActivityIndicator color={theme.accent} />
                  <Text style={{ color: theme.textMuted, fontSize: 15, textAlign: "center" }}>
                    Recortando el auto… puede tardar unos segundos.
                  </Text>
                </View>
              )}
            </View>

            {showrooms.length > 0 && (
              <View style={{ gap: 6 }}>
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>Showroom de tu agencia</Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {showrooms.map((s) => (
                    <TouchableOpacity
                      key={s.id}
                      onPress={() => pick(s.id)}
                      disabled={!!busy}
                      accessibilityLabel={`Showroom ${s.label}`}
                      style={{
                        flex: 1,
                        borderRadius: 14,
                        overflow: "hidden",
                        borderWidth: 2,
                        borderColor: s.id === showroomId ? theme.accent : theme.border,
                      }}
                    >
                      <Image source={{ uri: s.thumbUrl }} style={{ width: "100%", aspectRatio: 4 / 3 }} contentFit="cover" />
                      <Text numberOfLines={1} style={{ color: theme.text, fontSize: 13, paddingHorizontal: 6, paddingVertical: 4 }}>
                        {s.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={{ color: theme.textMuted, fontSize: 14 }}>El que elijas queda para todas las fotos de tu agencia.</Text>
              </View>
            )}

            {error && <Text style={{ color: theme.error, fontSize: 15, fontWeight: "600" }}>{error}</Text>}

            <View style={{ flexDirection: "row", gap: 10 }}>
              <TouchableOpacity
                onPress={onClose}
                disabled={!!busy}
                style={{ flex: 1, minHeight: 52, borderRadius: 16, borderWidth: 2, borderColor: theme.text, alignItems: "center", justifyContent: "center" }}
              >
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: "800" }}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={apply}
                disabled={!preview || !!busy}
                style={{
                  flex: 1,
                  minHeight: 52,
                  borderRadius: 16,
                  backgroundColor: theme.buttonBackground,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: !preview || busy ? 0.6 : 1,
                }}
              >
                {busy === "apply" ? <ActivityIndicator color={theme.buttonText} /> : <Text style={{ color: theme.buttonText, fontSize: 16, fontWeight: "800" }}>Usar esta foto</Text>}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
