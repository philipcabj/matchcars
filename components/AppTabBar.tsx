import { Text } from "@/components/ui/Text";
import { useAuth } from "@/contexts/AuthContext";
import { useNotifications } from "@/contexts/NotificationContext";
import { useTheme } from "@/contexts/ThemeContext";
import { cancelPendingPublish, requestPublishAfterLogin } from "@/lib/pendingPublish";
import { Ionicons } from "@expo/vector-icons";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import React from "react";
import { Platform, Pressable, View } from "react-native";

type TabItem = {
  route: string;
  label: string;
  icon: string;
  activeIcon: string;
  // Pantallas que viven dentro de esta pestaña y la mantienen marcada.
  children?: string[];
};

const LEFT: TabItem[] = [
  { route: "index", label: "Autos", icon: "car-sport-outline", activeIcon: "car-sport" },
  { route: "favorites", label: "Guardados", icon: "heart-outline", activeIcon: "heart", children: ["matches"] },
];
const RIGHT: TabItem[] = [
  { route: "mycars", label: "Mis autos", icon: "pricetag-outline", activeIcon: "pricetag", children: ["interesados"] },
  { route: "messages", label: "Mensajes", icon: "chatbubble-outline", activeIcon: "chatbubble" },
];

const PLUS_SIZE = 54;

const tapFeedback = () => {
  if (Platform.OS !== "web") {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }
};

export function AppTabBar({ state, navigation, insets }: BottomTabBarProps) {
  const { theme } = useTheme();
  const { user } = useAuth();
  const router = useRouter();
  const { unreadMessagesCount, unreadLikesCount, unreadMatchesCount } = useNotifications();

  const current = state.routes[state.index]?.name;
  const badges: Record<string, number> = {
    favorites: unreadMatchesCount,
    mycars: unreadLikesCount,
    messages: unreadMessagesCount,
  };

  const goToTab = (name: string) => {
    tapFeedback();
    cancelPendingPublish();
    const target = state.routes.find((r) => r.name === name);
    if (!target) return;
    const event = navigation.emit({ type: "tabPress", target: target.key, canPreventDefault: true });
    if (current !== name && !event.defaultPrevented) navigation.navigate(name);
  };

  const goToPublish = () => {
    tapFeedback();
    if (user) {
      router.push("/(screens)/add-car");
    } else {
      requestPublishAfterLogin();
      router.push("/login");
    }
  };

  const renderTab = (tab: TabItem) => {
    const active = current === tab.route || !!tab.children?.includes(current);
    const badge = badges[tab.route] ?? 0;
    return (
      <Pressable
        key={tab.route}
        onPress={() => goToTab(tab.route)}
        accessibilityRole="tab"
        accessibilityState={{ selected: active }}
        accessibilityLabel={badge > 0 ? `${tab.label}, ${badge} sin ver` : tab.label}
        style={{ flex: 1, minHeight: 48, alignItems: "center", gap: 3 }}
      >
        <View>
          <Ionicons
            name={(active ? tab.activeIcon : tab.icon) as any}
            size={25}
            color={active ? theme.accent : theme.textMuted}
          />
          {badge > 0 && (
            <View
              style={{
                position: "absolute",
                top: -5,
                left: 14,
                minWidth: 18,
                height: 18,
                borderRadius: 9,
                paddingHorizontal: 4,
                backgroundColor: "#DC2626",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ color: "#FFFFFF", fontSize: 11, fontWeight: "800" }} maxFontSizeMultiplier={1}>
                {badge > 99 ? "99+" : badge}
              </Text>
            </View>
          )}
        </View>
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.15}
          style={{ fontSize: 12, fontWeight: active ? "800" : "600", color: active ? theme.text : theme.textMuted }}
        >
          {tab.label}
        </Text>
      </Pressable>
    );
  };

  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: "row",
        backgroundColor: theme.tabBackground,
        borderTopWidth: 1,
        borderTopColor: theme.border,
        paddingTop: 9,
        paddingHorizontal: 4,
        paddingBottom: Math.max(insets.bottom, 10),
      }}
    >
      {LEFT.map(renderTab)}
      <Pressable
        onPress={goToPublish}
        accessibilityRole="button"
        accessibilityLabel="Publicar un auto"
        style={{ flex: 1, minHeight: 48, alignItems: "center" }}
      >
        {({ pressed }) => (
          <>
            {/* El aro del color de la barra separa el botón del contenido. */}
            <View
              style={{
                marginTop: -36,
                width: PLUS_SIZE + 8,
                height: PLUS_SIZE + 8,
                borderRadius: (PLUS_SIZE + 8) / 2,
                backgroundColor: theme.tabBackground,
                alignItems: "center",
                justifyContent: "center",
                transform: [{ scale: pressed ? 0.94 : 1 }],
              }}
            >
              <View
                style={{
                  width: PLUS_SIZE,
                  height: PLUS_SIZE,
                  borderRadius: PLUS_SIZE / 2,
                  backgroundColor: "#EA580C",
                  alignItems: "center",
                  justifyContent: "center",
                  shadowColor: "#EA580C",
                  shadowOffset: { width: 0, height: 6 },
                  shadowOpacity: 0.35,
                  shadowRadius: 10,
                  elevation: 6,
                }}
              >
                <Ionicons name="add" size={32} color="#FFFFFF" />
              </View>
            </View>
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.15}
              style={{ marginTop: 5, fontSize: 12, fontWeight: "800", color: theme.text }}
            >
              Publicar
            </Text>
          </>
        )}
      </Pressable>
      {RIGHT.map(renderTab)}
    </View>
  );
}
