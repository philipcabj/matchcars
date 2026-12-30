import { CustomAlert } from "@/components/CustomAlert";
import { ShowroomBackgroundModal } from "@/components/ShowroomBackgroundModal";
import { Text } from "@/components/ui/Text";
import { useTheme } from "@/contexts/ThemeContext";
import { detectCar, detectLicensePlate, type BoundingBox } from "@/lib/ai";
import { computeReframeCrop, coverSize, visibleCrop } from "@/lib/photoCrop";
import { canEnhancePhoto, canUseAITools } from "@/lib/planChecks";
import { Ionicons } from "@expo/vector-icons";
import * as FileSystem from "expo-file-system/legacy";
import * as ImageManipulator from "expo-image-manipulator";
import { useRouter } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Image, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Path, Svg } from "react-native-svg";
import { captureRef } from "react-native-view-shot";

// Siempre oscuro, en cualquier tema: así se ve bien la foto.
const INK = "#111827";
const PANEL = "#1F2937";
const MUTED = "#CBD5E1";
const BRUSH = 22;
const JPEG = { compress: 0.9, format: ImageManipulator.SaveFormat.JPEG };

type Mode = "ver" | "recortar" | "pintar" | "logo";
type Tool = { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; paid?: boolean };

const sizeOf = (uri: string) =>
  new Promise<{ width: number; height: number }>((resolve, reject) => Image.getSize(uri, (width, height) => resolve({ width, height }), reject));

type Props = {
  uri: string;
  uploadedUrl?: string; // la misma foto ya subida: sobre esa trabaja el fondo de concesionaria
  title: string;
  plan: string;
  onSave: (uri: string) => void;
  onReplace: (url: string) => void;
  onPrev?: () => void;
  onNext?: () => void;
  onClose: () => void;
};

export function PhotoEditor({ uri, uploadedUrl, title, plan, onSave, onReplace, onPrev, onNext, onClose }: Props) {
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const [original] = useState(uri);
  const [working, setWorking] = useState(uri);
  const [size, setSize] = useState({ width: 4, height: 3 });
  const [mode, setMode] = useState<Mode>("ver");
  const [cropRatio, setCropRatio] = useState(4 / 3);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [alert, setAlert] = useState<{ title: string; message: string; options: { text: string; style?: "cancel"; onPress?: () => void }[] } | null>(null);
  const [showroom, setShowroom] = useState(false);
  const [paths, setPaths] = useState<string[]>([]);
  const [drawing, setDrawing] = useState("");
  const [logoBox, setLogoBox] = useState<BoundingBox>({ xmin: 0.3, xmax: 0.7, ymin: 0.45, ymax: 0.55 });
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const photoRef = useRef<View>(null);
  const dirty = working !== original;

  useEffect(() => {
    let alive = true;
    sizeOf(working).then((s) => { if (alive && s.width && s.height) setSize(s); }).catch(() => {});
    return () => { alive = false; };
  }, [working]);

  // El recuadro más grande de la proporción pedida que entra en el lugar disponible.
  const ratio = mode === "recortar" ? cropRatio : size.width / size.height;
  const frame = stage.width / stage.height > ratio
    ? { width: Math.round(stage.height * ratio), height: Math.round(stage.height) }
    : { width: Math.round(stage.width), height: Math.round(stage.width / ratio) };
  const drawn = coverSize(frame, size.width / size.height);

  const run = async (text: string, fn: () => Promise<void>, failure: string) => {
    setBusy(text);
    setNotice("");
    try {
      await fn();
    } catch (e) {
      console.error("[editor de fotos]", e);
      setNotice(failure);
    } finally {
      setBusy(null);
    }
  };

  const cancelMode = () => {
    setPaths([]);
    setDrawing("");
    setNotice("");
    setMode("ver");
  };
  const close = () => {
    if (busy) return;
    if (mode !== "ver") return cancelMode();
    if (!dirty) return onClose();
    setAlert({ title: "¿Salís sin guardar?", message: "La foto queda como estaba.", options: [{ text: "Seguir editando" }, { text: "Salir sin guardar", style: "cancel", onPress: onClose }] });
  };
  // Pasar de foto no puede perder lo que se le hizo a esta.
  const move = (go: () => void) => {
    if (dirty) onSave(working);
    go();
  };

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => { close(); return true; });
    return () => sub.remove();
  });

  // Recorte
  const scale = useSharedValue(1);
  const startScale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const resetCrop = () => {
    scale.value = 1;
    x.value = 0;
    y.value = 0;
  };
  const limit = (value: number, drawnSide: number, frameSide: number, s: number) => {
    "worklet";
    const max = Math.max(0, (drawnSide * s - frameSide) / 2);
    return Math.max(-max, Math.min(max, value));
  };
  const cropGesture = Gesture.Simultaneous(
    Gesture.Pinch()
      .onStart(() => { startScale.value = scale.value; })
      .onUpdate((e) => {
        scale.value = Math.max(1, Math.min(5, startScale.value * e.scale));
        x.value = limit(x.value, drawn.width, frame.width, scale.value);
        y.value = limit(y.value, drawn.height, frame.height, scale.value);
      }),
    Gesture.Pan()
      .onStart(() => { startX.value = x.value; startY.value = y.value; })
      .onUpdate((e) => {
        x.value = limit(startX.value + e.translationX, drawn.width, frame.width, scale.value);
        y.value = limit(startY.value + e.translationY, drawn.height, frame.height, scale.value);
      }),
  );
  const cropStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }] }));

  const applyCrop = () => run("Recortando…", async () => {
    const real = await sizeOf(working);
    const result = await ImageManipulator.manipulateAsync(working, [{ crop: visibleCrop(frame, real, scale.value, x.value, y.value) }], JPEG);
    setWorking(result.uri);
    setMode("ver");
  }, "No se pudo recortar. Probá de nuevo.");

  const rotate = () => run("Girando…", async () => {
    const result = await ImageManipulator.manipulateAsync(working, [{ rotate: 90 }], JPEG);
    setWorking(result.uri);
  }, "No se pudo girar. Probá de nuevo.");

  // Tapar la patente: con el dedo o con el logo
  const path = useSharedValue("");
  const finishPath = (d: string) => {
    setPaths((prev) => [...prev, d]);
    setDrawing("");
  };
  const paintGesture = Gesture.Pan()
    .minDistance(0)
    .onStart((e) => {
      path.value = `M${e.x},${e.y} L${e.x + 0.1},${e.y}`;
      runOnJS(setDrawing)(path.value);
    })
    .onUpdate((e) => {
      path.value = `${path.value} L${e.x},${e.y}`;
      runOnJS(setDrawing)(path.value);
    })
    .onEnd(() => {
      runOnJS(finishPath)(path.value);
    });

  const applyMarks = () => run("Tapando la patente…", async () => {
    // tmpfile: queda una foto nueva con lo tapado adentro, no una capa que se pueda sacar.
    const result = await captureRef(photoRef, { format: "jpg", quality: 0.95, result: "tmpfile" });
    setWorking(result);
    setPaths([]);
    setMode("ver");
  }, "No se pudo tapar la patente. Probá de nuevo.");

  const needsPlan = (what: string) => setAlert({ title: what, message: "Está incluido en los planes pagos.", options: [{ text: "Ver planes", onPress: () => router.push("/(screens)/subscribe") }, { text: "Ahora no", style: "cancel" }] });

  // La IA mira una copia derecha y más chica: así coinciden los lugares y tarda menos.
  const forAI = async () => {
    const real = await sizeOf(working);
    const copy = await ImageManipulator.manipulateAsync(working, real.width > 2048 ? [{ resize: { width: 2048 } }] : [], JPEG);
    return { ...copy, base64: await FileSystem.readAsStringAsync(copy.uri, { encoding: "base64" }) };
  };

  const findPlate = async (photo: Awaited<ReturnType<typeof forAI>>): Promise<BoundingBox | null> => {
    // Primero el auto y después la patente adentro del auto: el fondo confunde.
    const car = await detectCar(photo.base64);
    if (car.success && car.box) {
      const b = car.box;
      const crop = await ImageManipulator.manipulateAsync(photo.uri, [{ crop: {
        originX: Math.max(0, Math.floor(b.xmin * photo.width)),
        originY: Math.max(0, Math.floor(b.ymin * photo.height)),
        width: Math.max(1, Math.floor((b.xmax - b.xmin) * photo.width)),
        height: Math.max(1, Math.floor((b.ymax - b.ymin) * photo.height)),
      } }], JPEG);
      const inCar = await detectLicensePlate(await FileSystem.readAsStringAsync(crop.uri, { encoding: "base64" }));
      if (inCar.success && inCar.box) {
        const p = inCar.box;
        const w = b.xmax - b.xmin;
        const h = b.ymax - b.ymin;
        return { xmin: b.xmin + p.xmin * w, xmax: b.xmin + p.xmax * w, ymin: b.ymin + p.ymin * h, ymax: b.ymin + p.ymax * h };
      }
    }
    const whole = await detectLicensePlate(photo.base64);
    return whole.success && whole.box ? whole.box : null;
  };

  const hidePlateWithAI = () => {
    if (!canUseAITools(plan)) return needsPlan("Tapar la patente sola");
    run("Buscando la patente…", async () => {
      const found = await findPlate(await forAI());
      if (found) {
        const padX = (found.xmax - found.xmin) * 0.1;
        const padY = (found.ymax - found.ymin) * 0.1;
        setLogoBox({ xmin: Math.max(0, found.xmin - padX), xmax: Math.min(1, found.xmax + padX), ymin: Math.max(0, found.ymin - padY), ymax: Math.min(1, found.ymax + padY) });
      } else {
        setLogoBox({ xmin: 0.3, xmax: 0.7, ymin: 0.45, ymax: 0.55 });
        setNotice("No encontramos la patente. Llevá el logo hasta ahí.");
      }
      setMode("logo");
    }, "No se pudo buscar la patente. Podés taparla con el dedo.");
  };

  const reframe = () => {
    if (!canEnhancePhoto(plan)) return needsPlan("Centrar el auto");
    run("Buscando el auto…", async () => {
      const photo = await forAI();
      const car = await detectCar(photo.base64);
      if (!car.success || !car.box) return setNotice("No encontramos el auto en la foto. Probá con Recortar.");
      const crop = computeReframeCrop(car.box, photo.width, photo.height, 4 / 3);
      if (!crop) return setNotice("La foto ya está bien encuadrada.");
      const result = await ImageManipulator.manipulateAsync(photo.uri, [{ crop }], JPEG);
      setWorking(result.uri);
    }, "No se pudo centrar el auto. Probá con Recortar.");
  };

  const openShowroom = () => {
    if (plan === "free") return needsPlan("Fondo de concesionaria");
    if (!uploadedUrl || !/^https?:/.test(uploadedUrl)) return setNotice("La foto todavía se está subiendo. Probá en unos segundos.");
    if (dirty) return setNotice("Guardá primero esta foto y volvé a abrirla para ponerle el fondo.");
    setShowroom(true);
  };

  const tools: Tool[] = [
    { icon: "crop", label: "Recortar", onPress: () => { resetCrop(); setCropRatio(4 / 3); setNotice(""); setMode("recortar"); } },
    { icon: "refresh", label: "Girar", onPress: rotate },
    { icon: "brush-outline", label: "Tapar patente", onPress: () => { setNotice(""); setMode("pintar"); } },
    { icon: "sparkles", label: "Tapar patente con IA", onPress: hidePlateWithAI, paid: !canUseAITools(plan) },
    { icon: "scan-outline", label: "Centrar el auto", onPress: reframe, paid: !canEnhancePhoto(plan) },
    { icon: "business-outline", label: "Fondo de agencia", onPress: openShowroom, paid: plan === "free" },
  ];

  const button = (text: string, onPress: () => void, opts: { secondary?: boolean; disabled?: boolean } = {}) => (
    <Pressable onPress={onPress} disabled={!!busy || opts.disabled} accessibilityRole="button" accessibilityState={{ disabled: !!busy || !!opts.disabled }} style={({ pressed }) => ({ flex: 1, minHeight: 52, alignItems: "center", justifyContent: "center", paddingHorizontal: 12, borderRadius: 16, backgroundColor: opts.secondary ? "transparent" : theme.buttonBackground, borderWidth: opts.secondary ? 2 : 0, borderColor: "#FFFFFF", opacity: busy || opts.disabled ? 0.5 : pressed ? 0.8 : 1 })}>
      <Text style={{ color: opts.secondary ? "#FFFFFF" : theme.buttonText, fontSize: 17, fontWeight: "800" }}>{text}</Text>
    </Pressable>
  );
  const arrow = (side: "left" | "right", go: () => void) => (
    <Pressable onPress={() => move(go)} accessibilityRole="button" accessibilityLabel={side === "left" ? "Foto anterior" : "Foto siguiente"} style={{ position: "absolute", top: "50%", marginTop: -22, [side]: 10, width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(17,24,39,0.75)" }}>
      <Ionicons name={side === "left" ? "chevron-back" : "chevron-forward"} size={24} color="#FFFFFF" />
    </Pressable>
  );

  const photo = <Image source={{ uri: working }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />;
  const help = { ver: "", recortar: "Movela con un dedo y agrandala con dos.", pintar: "Pasá el dedo por arriba de la patente.", logo: "Llevá el logo hasta la patente. Con dos dedos cambia de tamaño." }[mode];
  const tileWidth = Math.floor((Math.min(windowWidth, 560) - 32 - 20) / 3);

  return (
    <GestureHandlerRootView style={{ ...StyleSheet.absoluteFillObject, zIndex: 100, backgroundColor: INK }}>
      <View accessibilityViewIsModal style={{ flex: 1, width: "100%", maxWidth: 560, alignSelf: "center", paddingTop: insets.top }}>
        <View style={{ minHeight: 52, flexDirection: "row", alignItems: "center", paddingHorizontal: 8 }}>
          <Pressable onPress={close} disabled={!!busy} accessibilityRole="button" accessibilityLabel={mode === "ver" ? "Cerrar el editor" : "Cancelar"} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="close" size={28} color="#FFFFFF" />
          </Pressable>
          <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, color: "#FFFFFF", fontSize: 18, fontWeight: "800", letterSpacing: -0.4 }}>{title}</Text>
          {mode === "ver" && dirty && (
            <Pressable onPress={() => { setNotice(""); setWorking(original); }} disabled={!!busy} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 10 }}>
              <Text style={{ color: "#FFFFFF", fontSize: 15, fontWeight: "700", textDecorationLine: "underline" }}>Deshacer todo</Text>
            </Pressable>
          )}
        </View>

        <View style={{ flex: 1, margin: 16, marginTop: 4, alignItems: "center", justifyContent: "center" }} onLayout={(e) => setStage({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}>
          {stage.width > 0 && (
            <View style={{ width: frame.width, height: frame.height, borderRadius: 14, overflow: "hidden", backgroundColor: "#000000" }}>
              {mode === "recortar" ? (
                <GestureDetector gesture={cropGesture}>
                  <View style={{ flex: 1, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                    <Animated.View style={[{ width: drawn.width, height: drawn.height, flexShrink: 0 }, cropStyle]}>{photo}</Animated.View>
                    <View pointerEvents="none" style={{ ...StyleSheet.absoluteFillObject, borderWidth: 2, borderColor: "#FFFFFF", borderRadius: 14 }}>
                      {(["33.33%", "66.66%"] as const).map((at) => (
                        <React.Fragment key={at}>
                          <View style={{ position: "absolute", top: 0, bottom: 0, left: at, width: 1, backgroundColor: "rgba(255,255,255,0.5)" }} />
                          <View style={{ position: "absolute", left: 0, right: 0, top: at, height: 1, backgroundColor: "rgba(255,255,255,0.5)" }} />
                        </React.Fragment>
                      ))}
                    </View>
                  </View>
                </GestureDetector>
              ) : (
                <GestureDetector gesture={paintGesture.enabled(mode === "pintar" && !busy)}>
                  <View ref={photoRef} collapsable={false} style={{ flex: 1, backgroundColor: "#000000" }}>
                    {photo}
                    {mode === "pintar" && (
                      <Svg pointerEvents="none" width="100%" height="100%" style={StyleSheet.absoluteFill}>
                        {[...paths, drawing].filter(Boolean).map((d, i) => <Path key={i} d={d} stroke="#000000" strokeWidth={BRUSH} fill="none" strokeLinecap="round" strokeLinejoin="round" />)}
                      </Svg>
                    )}
                    {mode === "logo" && <LogoMask box={logoBox} frame={frame} onChange={setLogoBox} />}
                  </View>
                </GestureDetector>
              )}
            </View>
          )}
          {busy ? (
            <View accessibilityLiveRegion="polite" style={{ ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", gap: 12, backgroundColor: "rgba(17,24,39,0.7)" }}>
              <ActivityIndicator size="large" color="#FFFFFF" />
              <Text style={{ color: "#FFFFFF", fontSize: 16, fontWeight: "700" }}>{busy}</Text>
            </View>
          ) : mode === "ver" && (
            <>
              {onPrev && arrow("left", onPrev)}
              {onNext && arrow("right", onNext)}
            </>
          )}
        </View>

        <View style={{ gap: 14, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) }}>
          {!!(notice || help) && <Text accessibilityLiveRegion="polite" style={{ color: notice ? "#FFFFFF" : MUTED, fontSize: 15, lineHeight: 21, fontWeight: notice ? "700" : "500", textAlign: "center" }}>{notice || help}</Text>}
          {mode === "ver" && (
            <>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                {tools.map((tool) => (
                  <Pressable key={tool.label} onPress={tool.onPress} disabled={!!busy} accessibilityRole="button" accessibilityLabel={tool.paid ? `${tool.label}, incluido en los planes pagos` : tool.label} style={({ pressed }) => ({ width: tileWidth, height: 84, alignItems: "center", justifyContent: "center", gap: 6, padding: 6, borderRadius: 18, backgroundColor: PANEL, opacity: pressed ? 0.7 : 1 })}>
                    <Ionicons name={tool.icon} size={24} color={theme.accentBright} />
                    <Text numberOfLines={2} style={{ color: "#FFFFFF", fontSize: 13, lineHeight: 16, fontWeight: "700", textAlign: "center" }}>{tool.label}</Text>
                    {tool.paid && <Ionicons name="lock-closed" size={13} color={MUTED} style={{ position: "absolute", top: 8, right: 8 }} />}
                  </Pressable>
                ))}
              </View>
              <View style={{ flexDirection: "row" }}>{button("Guardar foto", () => { onSave(working); onClose(); }, { disabled: !dirty })}</View>
            </>
          )}
          {mode === "recortar" && (
            <>
              <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: 8 }}>
                {([["4:3", 4 / 3], ["1:1", 1], ["16:9", 16 / 9], ["Entera", size.width / size.height]] as const).map(([text, value]) => {
                  const on = cropRatio === value;
                  return (
                    <Pressable key={text} onPress={() => { resetCrop(); setCropRatio(value); }} accessibilityRole="radio" accessibilityState={{ checked: on }} style={{ flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: on ? "#FFFFFF" : PANEL }}>
                      <Text style={{ color: on ? INK : "#FFFFFF", fontSize: 15, fontWeight: "700" }}>{text}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <View style={{ flexDirection: "row", gap: 10 }}>{button("Cancelar", cancelMode, { secondary: true })}{button("Recortar", applyCrop)}</View>
            </>
          )}
          {mode === "pintar" && (
            <View style={{ flexDirection: "row", gap: 10 }}>
              {paths.length > 0 ? button("Borrar trazo", () => setPaths((prev) => prev.slice(0, -1)), { secondary: true }) : button("Cancelar", cancelMode, { secondary: true })}
              {button("Listo", applyMarks, { disabled: paths.length === 0 })}
            </View>
          )}
          {mode === "logo" && <View style={{ flexDirection: "row", gap: 10 }}>{button("Cancelar", cancelMode, { secondary: true })}{button("Listo", applyMarks)}</View>}
        </View>
      </View>

      {showroom && uploadedUrl && <ShowroomBackgroundModal photoUrl={uploadedUrl} onApply={onReplace} onClose={() => setShowroom(false)} />}
      <CustomAlert
        visible={!!alert}
        type="info"
        title={alert?.title ?? ""}
        message={alert?.message ?? ""}
        options={alert?.options.map((o) => ({ ...o, onPress: () => { setAlert(null); o.onPress?.(); } }))}
        onClose={() => setAlert(null)}
      />
    </GestureHandlerRootView>
  );
}

function LogoMask({ box, frame, onChange }: { box: BoundingBox; frame: { width: number; height: number }; onChange: (box: BoundingBox) => void }) {
  const x = useSharedValue(box.xmin * frame.width);
  const y = useSharedValue(box.ymin * frame.height);
  const w = useSharedValue((box.xmax - box.xmin) * frame.width);
  const h = useSharedValue((box.ymax - box.ymin) * frame.height);
  const start = useSharedValue({ x: 0, y: 0, w: 0, h: 0 });
  const save = () => {
    "worklet";
    runOnJS(onChange)({ xmin: x.value / frame.width, ymin: y.value / frame.height, xmax: (x.value + w.value) / frame.width, ymax: (y.value + h.value) / frame.height });
  };
  const begin = () => {
    "worklet";
    start.value = { x: x.value, y: y.value, w: w.value, h: h.value };
  };
  const pan = Gesture.Pan().maxPointers(1).onStart(begin)
    .onUpdate((e) => {
      x.value = start.value.x + e.translationX;
      y.value = start.value.y + e.translationY;
    })
    .onEnd(save);
  const pinch = Gesture.Pinch().onStart(begin)
    .onUpdate((e) => {
      w.value = start.value.w * e.scale;
      h.value = start.value.h * e.scale;
      x.value = start.value.x - (w.value - start.value.w) / 2;
      y.value = start.value.y - (h.value - start.value.h) / 2;
    })
    .onEnd(save);
  const style = useAnimatedStyle(() => ({ position: "absolute", left: x.value, top: y.value, width: w.value, height: h.value }));
  return (
    <GestureDetector gesture={Gesture.Race(pan, pinch)}>
      <Animated.View accessible accessibilityLabel="Logo para tapar la patente" style={[style, { overflow: "hidden", borderRadius: 8, backgroundColor: "#000000" }]}>
        <Image source={require("../assets/images/icon.png")} style={{ width: "100%", height: "100%" }} resizeMode="stretch" />
      </Animated.View>
    </GestureDetector>
  );
}
