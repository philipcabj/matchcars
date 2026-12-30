import { Text } from "@/components/ui/Text";
import { useNotifications } from "@/contexts/NotificationContext";
import { useTheme } from "@/contexts/ThemeContext";
import { useRouter } from "expo-router";
import React from "react";
import { Pressable, ScrollView, View } from "react-native";

type HubItem = { key: string; label: string; href: string; screen?: boolean };

const HUBS: Record<"guardados" | "misautos", HubItem[]> = {
  guardados: [
    { key: "favorites", label: "Autos", href: "/(tabs)/favorites" },
    { key: "matches", label: "Matches", href: "/(tabs)/matches" },
    { key: "alerts", label: "Alertas", href: "/(screens)/alerts", screen: true },
  ],
  misautos: [
    { key: "mycars", label: "Mis autos", href: "/(tabs)/mycars" },
    { key: "interesados", label: "Interesados", href: "/(tabs)/interesados" },
    { key: "tasador", label: "¿Cuánto vale mi auto?", href: "/(screens)/tasador", screen: true },
  ],
};

// Fila de accesos arriba de Guardados y de Mis autos.
export function HubTabs({ hub, active }: { hub: "guardados" | "misautos"; active: string }) {
  const { theme } = useTheme();
  const router = useRouter();
  const { unreadLikesCount, unreadMatchesCount } = useNotifications();
  const badges: Record<string, number> = { matches: unreadMatchesCount, interesados: unreadLikesCount };

  return (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 }}
      >
        {HUBS[hub].map((item) => {
          const selected = item.key === active;
          const badge = badges[item.key] ?? 0;
          return (
            <Pressable
              key={item.key}
              onPress={() => {
                if (selected) return;
                if (item.screen) router.push(item.href as any);
                else router.navigate(item.href as any);
              }}
              accessibilityRole={item.screen ? "link" : "tab"}
              accessibilityState={{ selected }}
              accessibilityLabel={badge > 0 ? `${item.label}, ${badge} sin ver` : item.label}
              style={({ pressed }) => ({
                minHeight: 44,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 16,
                borderRadius: 99,
                backgroundColor: selected ? theme.ink : theme.card,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text style={{ fontSize: 14, fontWeight: "700", color: selected ? "#FFFFFF" : theme.text }}>{item.label}</Text>
              {badge > 0 && !selected && (
                <View style={{ minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: "#DC2626", alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ color: "#FFFFFF", fontSize: 11, fontWeight: "800" }}>{badge > 99 ? "99+" : badge}</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
