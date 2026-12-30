import { Header } from "@/components/Header";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { useTheme } from "@/contexts/ThemeContext";
import React from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

export function LegalPage({ title, accent, updated, sections }: { title: string; accent: string; updated: string; sections: { title: string; content: string }[] }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      <ScrollView contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: insets.bottom + 28, gap: 24 }}>
        <View style={{ gap: 4 }}>
          <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>{title} <Text style={{ color: theme.accent }}>{accent}</Text></Text>
          <Text style={{ color: theme.textMuted, fontSize: 15 }}>Última actualización: {updated}</Text>
        </View>
        {sections.map((s) => (
          <View key={s.title} style={{ gap: 6 }}>
            <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 18, lineHeight: 23, fontWeight: "800", letterSpacing: -0.4 }}>{s.title}</Text>
            <Text selectable style={{ color: theme.text, fontSize: 16, lineHeight: 24 }}>{s.content}</Text>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
