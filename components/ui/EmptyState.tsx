import { Text } from "@/components/ui/Text";
import { useTheme } from "@/contexts/ThemeContext";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React from "react";
import { Pressable, View } from "react-native";

type Action = { label: string; onPress: () => void };

export function EmptyState({ icon, title, text, action, secondary, children }: { icon: string; title: string; text: string; action?: Action; secondary?: Action; children?: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexGrow: 1, alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 28, paddingVertical: 36 }}>
      <View style={{ width: 84, height: 84, borderRadius: 42, marginBottom: 6, alignItems: "center", justifyContent: "center", backgroundColor: theme.accentSoft }}>
        <Ionicons name={icon as any} size={40} color={theme.accentSoftText} />
      </View>
      <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 22, lineHeight: 27, fontWeight: "800", letterSpacing: -0.6, textAlign: "center" }}>{title}</Text>
      <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21, textAlign: "center", maxWidth: 320 }}>{text}</Text>
      {action && (
        <Pressable
          onPress={action.onPress}
          accessibilityRole="button"
          style={({ pressed }) => ({ marginTop: 10, minHeight: 52, justifyContent: "center", paddingHorizontal: 26, borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: pressed ? 0.8 : 1 })}
        >
          <Text style={{ color: theme.buttonText, fontSize: 17, fontWeight: "800" }}>{action.label}</Text>
        </Pressable>
      )}
      {secondary && (
        <Pressable onPress={secondary.onPress} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 16 }}>
          <Text style={{ color: theme.accent, fontSize: 15, fontWeight: "700" }}>{secondary.label}</Text>
        </Pressable>
      )}
      {children}
    </View>
  );
}

export function LoginPrompt({ icon, title, text }: { icon: string; title: string; text: string }) {
  const router = useRouter();
  return (
    <EmptyState
      icon={icon}
      title={title}
      text={text}
      action={{ label: "Iniciar sesión", onPress: () => router.push("/login") }}
      secondary={{ label: "Crear una cuenta", onPress: () => router.push("/register") }}
    />
  );
}
