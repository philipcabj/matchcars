import { ShareCard, ShareCardData } from "@/components/ShareCard";
import { Analytics } from "@/lib/analytics";
import { logger } from "@/lib/logger";
import { generateAndShareCard } from "@/lib/shareCard";
import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef, useState } from "react";
import {
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  useWindowDimensions,
  View,
} from "react-native";
import { Text } from "@/components/ui/Text";
import { useSafeAreaInsets } from "react-native-safe-area-context";

let QRCode: any = null;
try {
  QRCode = require("react-native-qrcode-svg").default;
} catch {}

interface ShareSheetProps {
  visible: boolean;
  onClose: () => void;
  url: string;
  title: string;
  theme: any;
  shareCardData?: ShareCardData;
  analyticsId?: string;
}

export function ShareSheet({ visible, onClose, url, title, theme, shareCardData, analyticsId }: ShareSheetProps) {
  const [copied, setCopied] = useState(false);
  const [cardVisible, setCardVisible] = useState(false);
  const [downloadingCard, setDownloadingCard] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const cardRef = useRef<View>(null);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isWebDesktop = Platform.OS === "web";
  // Sheet content area is `min(420, windowWidth) - 48` (24px padding each side) —
  // cap the card at that so it never overflows on narrow phones.
  const cardWidth = Math.min(320, (isWebDesktop ? 420 : windowWidth) - 48);

  // Reset the card preview each time the sheet closes, so it reopens fresh.
  useEffect(() => {
    if (!visible) {
      setCardVisible(false);
      setCardError(null);
    }
  }, [visible]);

  const handleConfirmDownload = async () => {
    if (downloadingCard) return;
    setDownloadingCard(true);
    setCardError(null);
    try {
      const imageUrls = [shareCardData?.logoUrl, ...(shareCardData?.vehicles.map((v) => v.coverImage) ?? [])];
      await generateAndShareCard({ cardRef, uid: analyticsId || "matchcars", imageUrls });
      if (analyticsId) Analytics.logShare("card_download", analyticsId);
    } catch (e) {
      logger.warn("[ShareSheet] card download failed", e);
      setCardError("No pudimos generar la imagen. Probá de nuevo.");
    } finally {
      setDownloadingCard(false);
    }
  };

  const handleCopy = async () => {
    if (analyticsId) Analytics.logShare("copy_link", analyticsId);
    if (Platform.OS === "web") {
      try {
        await (navigator as any).clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 2200);
      } catch {}
    } else {
      try {
        await Share.share({ message: `${title}\n${url}`, url });
      } catch {}
    }
  };

  const handleWhatsApp = () => {
    if (analyticsId) Analytics.logShare("whatsapp", analyticsId);
    const msg = encodeURIComponent(`${title}\n${url}`);
    Linking.openURL(`https://wa.me/?text=${msg}`).catch(() => {});
  };

  const button = (label: string, icon: keyof typeof Ionicons.glyphMap, onPress: () => void, primary?: boolean) => (
    <Pressable
      onPress={onPress}
      disabled={downloadingCard}
      accessibilityRole="button"
      style={({ pressed }) => ({ minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 16, backgroundColor: primary ? theme.buttonBackground : theme.card, borderWidth: primary ? 0 : 2, borderColor: theme.text, opacity: downloadingCard ? 0.6 : pressed ? 0.8 : 1 })}
    >
      <Ionicons name={icon} size={20} color={primary ? theme.buttonText : theme.text} />
      <Text style={{ color: primary ? theme.buttonText : theme.text, fontSize: 16, fontWeight: "800" }}>{label}</Text>
    </Pressable>
  );

  return (
    <Modal visible={visible} transparent animationType={isWebDesktop ? "fade" : "slide"} onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
        <Pressable style={{ flex: 1, minHeight: 40 }} onPress={onClose} accessibilityRole="button" accessibilityLabel="Cerrar" />
        <View style={{ flexShrink: 1, width: "100%", maxWidth: 560, maxHeight: windowHeight * 0.9, alignSelf: "center", borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: theme.card }}>
          <View style={{ flexDirection: "row", alignItems: "center", paddingTop: 10, paddingLeft: 20, paddingRight: 10 }}>
            <Text accessibilityRole="header" style={{ flex: 1, color: theme.title, fontSize: 22, fontWeight: "800", letterSpacing: -0.6 }}>Compartir</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Cerrar" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="close" size={24} color={theme.text} />
            </Pressable>
          </View>
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 12 }}>
            {QRCode && !cardVisible && (
              <View style={{ alignItems: "center", gap: 8, paddingBottom: 6 }}>
                <View style={{ backgroundColor: "#FFFFFF", padding: 14, borderRadius: 20, borderWidth: 1, borderColor: theme.border }}>
                  <QRCode value={url} size={160} color="#111827" backgroundColor="#FFFFFF" />
                </View>
                <Text style={{ color: theme.textMuted, fontSize: 15 }}>Que lo escaneen con la cámara</Text>
              </View>
            )}
            {!cardVisible && button("Mandar por WhatsApp", "logo-whatsapp", handleWhatsApp, true)}
            {!cardVisible && button(copied ? "Copiado" : Platform.OS === "web" ? "Copiar el link" : "Más opciones", copied ? "checkmark" : Platform.OS === "web" ? "copy-outline" : "share-outline", handleCopy)}
            {shareCardData && !cardVisible && button("Imagen para historias", "image-outline", () => setCardVisible(true))}
            {shareCardData && cardVisible && (
              <>
                <View style={{ alignSelf: "center", borderRadius: 16, overflow: "hidden" }}>
                  <ShareCard ref={cardRef} qrValue={url} width={cardWidth} {...shareCardData} />
                </View>
                {!!cardError && <Text accessibilityRole="alert" style={{ color: theme.error, fontSize: 15, textAlign: "center" }}>{cardError}</Text>}
                {button(downloadingCard ? "Preparando la imagen…" : "Guardar o compartir", "download-outline", handleConfirmDownload, true)}
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
