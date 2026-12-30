// app/components/Header.tsx
import { CustomAlert } from "@/components/CustomAlert";
import { useNotifications } from "@/contexts/NotificationContext";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { Linking, Modal, Pressable, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "@/components/ui/Text";
import { useAuth } from "../contexts/AuthContext";
import { useTheme } from "../contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { cardElevation } from "@/config/theme";

export interface HeaderProps {
  title?: string;
  showBack?: boolean;
  onBackPress?: () => void;
  customTitle?: React.ReactNode;
  hideRightOptions?: boolean;
  showHome?: boolean;
  rightContent?: React.ReactNode;
  transparent?: boolean; // cuando el fondo lo pone la pantalla
}

export const Header: React.FC<HeaderProps> = ({ title, showBack, onBackPress, customTitle, hideRightOptions, showHome, rightContent, transparent }) => {
  const { theme } = useTheme();
  const { user, profile, logout } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { totalUnreadCount } = useNotifications();

  const [menuVisible, setMenuVisible] = useState(false);
  const [pendingVehiclesCount, setPendingVehiclesCount] = useState(0);
  const isAdmin = profile?.role === "admin" || profile?.role === "moderator";

  useEffect(() => {
    if (!isAdmin) return;
    const q = query(collection(db, "vehicles"), where("status", "in", ["pending", "pending_review"]));
    const unsub = onSnapshot(q, (snap) => { setPendingVehiclesCount(snap.size); }, () => {});
    return () => unsub();
  }, [isAdmin]);
  const [alertConfig, setAlertConfig] = useState({
    visible: false,
    title: "",
    message: "",
    type: "info" as "success" | "error" | "info" | "warning",
    showCancel: false,
    onConfirm: () => {},
    onCancel: () => {},
    confirmText: "OK",
    cancelText: "Cancelar"
  });

  const showAlert = (
    title: string, 
    message: string, 
    type: "success" | "error" | "info" | "warning" = "info",
    showCancel = false,
    onConfirm = () => {},
    confirmText = "OK",
    cancelText = "Cancelar"
  ) => {
    setAlertConfig({ 
      visible: true, 
      title, 
      message, 
      type, 
      showCancel, 
      onConfirm, 
      onCancel: () => setAlertConfig(prev => ({ ...prev, visible: false })),
      confirmText,
      cancelText
    });
  };

  const handleConfirm = () => {
    setAlertConfig(prev => ({ ...prev, visible: false }));
    if (alertConfig.onConfirm) alertConfig.onConfirm();
  };

  const handleBack = () => {
    if (onBackPress) {
      onBackPress();
    } else if (router.canGoBack()) {
      router.back();
    } else {
      router.push("/(tabs)");
    }
  };

  const initials =
    profile?.initials ||
    (profile?.firstName && profile?.lastName
      ? `${profile.firstName[0]}${profile.lastName[0]}`
      : user?.email
      ? user.email.slice(0, 2).toUpperCase()
      : "MC");

  const avatarColor =
    profile?.avatarColor || theme.accent;

  const fullName =
    profile?.firstName || profile?.lastName
      ? `${profile?.firstName ?? ""} ${profile?.lastName ?? ""}`.trim()
      : user?.email ?? "";

  const plan: string = profile?.plan ?? "free";
  const isPaid = plan !== "free";
  const planName = plan.includes("pro_dealer") ? "Dealer" : plan.includes("pro_plus") ? "PRO Plus" : isPaid ? "PRO" : "Gratis";

  const go = (href: string) => { setMenuVisible(false); router.push(href as any); };
  const askLogout = () => {
    setMenuVisible(false);
    // iOS no abre un aviso mientras se cierra el menú.
    setTimeout(() => showAlert("¿Cerrar sesión?", "Vas a tener que volver a entrar para ver tus mensajes y tus autos.", "info", true, () => logout().catch(() => {}), "Cerrar sesión", "Cancelar"), 450);
  };
  const menuRow = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, opts: { note?: string; icon?: keyof typeof Ionicons.glyphMap; badge?: number; danger?: boolean } = {}) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={[label, opts.note, opts.badge ? `${opts.badge} pendientes` : ""].filter(Boolean).join(", ")} style={({ pressed }) => ({ minHeight: 50, flexDirection: "row", alignItems: "center", gap: 14, opacity: pressed ? 0.6 : 1 })}>
      <Ionicons name={icon} size={22} color={opts.danger ? theme.error : theme.text} />
      <Text numberOfLines={1} style={{ flex: 1, color: opts.danger ? theme.error : theme.text, fontSize: 16, fontWeight: "600" }}>{label}</Text>
      {!!opts.note && <Text style={{ color: theme.textMuted, fontSize: 14, fontWeight: "600" }}>{opts.note}</Text>}
      {!!opts.icon && <Ionicons name={opts.icon} size={16} color={theme.textMuted} />}
      {!!opts.badge && (
        <View style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: "center", justifyContent: "center", backgroundColor: "#DC2626" }}>
          <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "800" }}>{opts.badge > 99 ? "99+" : opts.badge}</Text>
        </View>
      )}
    </Pressable>
  );

  return (
    <View
      style={{
        paddingHorizontal: 16,
        paddingVertical: 12,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        backgroundColor: transparent ? "transparent" : theme.headerBackground,
      }}
    >
      {/* IZQUIERDA: Marca + saludo o Botón Volver + Título */}
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 12 }}>
        {showBack ? (
          <>
            <TouchableOpacity onPress={handleBack} hitSlop={8} accessibilityRole="button" accessibilityLabel="Volver" style={{ padding: 4 }}>
              <Ionicons name="chevron-back" size={28} color={theme.text} />
            </TouchableOpacity>
            {showHome && (
              <TouchableOpacity onPress={() => router.push("/(tabs)")} style={{ padding: 4, marginRight: 4 }}>
                  <Ionicons name="home-outline" size={24} color={theme.text} />
              </TouchableOpacity>
            )}
            {customTitle ? (
              customTitle
            ) : (
              title && (
                <Text style={{ color: theme.text, fontSize: 21, fontWeight: "800", letterSpacing: -0.4, flex: 1 }} numberOfLines={1}>
                  {title}
                </Text>
              )
            )}
          </>
        ) : (
          <TouchableOpacity
            onPress={() => router.push("/(tabs)")}
            activeOpacity={0.7}
            accessibilityRole="link"
            accessibilityLabel="MatchCars, ir al inicio"
            style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 }}
          >
            <Image source={require("@/assets/images/matchcars_auto.png")} style={{ width: 50, height: 18 }} contentFit="contain" />
            <Text style={{ color: theme.text, fontSize: 27, fontWeight: "800", letterSpacing: -0.8 }}>
              MatchCars<Text style={{ color: theme.accent }}>.</Text>
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* DERECHA: contenido custom o campanita + logout + avatar */}
      {rightContent ? (
        <View style={{ flexDirection: "row", alignItems: "center" }}>{rightContent}</View>
      ) : !hideRightOptions && (
        <>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {/* Campanita */}
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => { if (!user) { router.push("/login"); } else { router.push("/(screens)/notifications"); } }}
            accessibilityLabel={totalUnreadCount > 0 ? `${totalUnreadCount} notificaciones sin leer` : "Notificaciones"}
            accessibilityRole="button"
            style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: theme.card, alignItems: "center", justifyContent: "center" }}
          >
            <View>
              <Ionicons name="notifications-outline" size={24} color={theme.text} />
              {totalUnreadCount > 0 && (
                <View style={{
                  position: "absolute",
                  top: -6,
                  right: -6,
                  minWidth: 18,
                  height: 18,
                  borderRadius: 9,
                  backgroundColor: "#FF3B30",
                  alignItems: "center",
                  justifyContent: "center",
                  paddingHorizontal: 4,
                }}>
                  <Text style={{ color: "white", fontSize: 10, fontWeight: "bold" }}>
                    {totalUnreadCount > 99 ? "99+" : totalUnreadCount}
                  </Text>
                </View>
              )}
            </View>
          </TouchableOpacity>

          {/* Avatar con dropdown */}
          <TouchableOpacity
            onPress={() => user ? setMenuVisible(true) : router.push("/login")}
            activeOpacity={0.8}
            accessibilityLabel={user ? "Menú de perfil" : "Iniciar sesión"}
            accessibilityRole="button"
            style={{ position: "relative" }}
          >
            <View style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: avatarColor,
              alignItems: "center",
              justifyContent: "center",
              overflow: "hidden",
              borderWidth: profile?.plan && profile.plan !== "free" ? 2 : 0,
              borderColor: theme.accent,
            }}>
              {profile?.photoURL ? (
                <Image
                  source={{ uri: profile.photoURL }}
                  style={{ width: 44, height: 44 }}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  transition={200}
                  placeholder={{ color: avatarColor }}
                />
              ) : (
                <Text style={{ color: "#FFFFFF", fontWeight: "700" }}>
                  {initials}
                </Text>
              )}
            </View>
            {/* Plan badge */}
            {profile?.plan && profile.plan !== "free" && (
              <View style={{
                position: "absolute",
                bottom: -4,
                right: -4,
                backgroundColor: theme.accent,
                borderRadius: 4,
                paddingHorizontal: 3,
                paddingVertical: 1,
              }}>
                <Text style={{ color: "#fff", fontSize: 9, fontWeight: "800", letterSpacing: 0.3 }}>
                  {profile.plan.includes("pro_dealer") ? "DLR" : profile.plan.includes("pro_plus") ? "PRO+" : "PRO"}
                </Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {/* Menú de la cuenta */}
        <Modal visible={menuVisible} transparent animationType="fade" onRequestClose={() => setMenuVisible(false)}>
          <Pressable onPress={() => setMenuVisible(false)} accessibilityRole="button" accessibilityLabel="Cerrar el menú" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(17,24,39,0.35)" }} />
          <View style={{ ...cardElevation, position: "absolute", top: insets.top + 64, right: 16, width: 290, maxWidth: "90%", borderRadius: 24, paddingHorizontal: 18, paddingVertical: 8, backgroundColor: theme.card, borderWidth: 1, borderColor: theme.badgeBorder }}>
            <Pressable onPress={() => go("/profile")} accessibilityRole="button" accessibilityLabel="Ver mi perfil" style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, borderBottomWidth: 1, borderBottomColor: theme.border, opacity: pressed ? 0.6 : 1 })}>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ color: theme.title, fontSize: 18, fontWeight: "800", letterSpacing: -0.4 }}>{fullName || "Mi cuenta"}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 14 }}>Ver mi perfil</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
            </Pressable>
            {menuRow("create-outline", "Editar mis datos", () => go("/(screens)/edit-profile"))}
            {menuRow("star-outline", "Planes", () => go("/(screens)/subscribe"), { note: planName })}
            {menuRow("business-outline", "Agencias", () => go("/(screens)/agencias"))}
            {isPaid && menuRow("grid-outline", "Portal de Agencias", () => { setMenuVisible(false); Linking.openURL("https://portal.matchcars.app").catch(() => {}); }, { icon: "open-outline" })}
            {isAdmin && menuRow("construct-outline", "Administración", () => go("/(admin)/dashboard"), { badge: pendingVehiclesCount })}
            {menuRow("log-out-outline", "Cerrar sesión", askLogout, { danger: true })}
          </View>
        </Modal>
        </>
      )}

      <CustomAlert 
        visible={alertConfig.visible}
        title={alertConfig.title}
        message={alertConfig.message}
        type={alertConfig.type}
        onClose={handleConfirm}
        showCancel={alertConfig.showCancel}
        onCancel={alertConfig.onCancel}
        confirmText={alertConfig.confirmText}
        cancelText={alertConfig.cancelText}
      />
    </View>
  );
};
