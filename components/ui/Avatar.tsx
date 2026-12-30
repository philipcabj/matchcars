import { Text } from "@/components/ui/Text";
import { useTheme } from "@/contexts/ThemeContext";
import type { Person } from "@/lib/person";
import { Image } from "expo-image";
import React from "react";
import { View } from "react-native";

export function Avatar({ person, size }: { person: Person; size: number }) {
  const { theme } = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.accentSoft }}>
      {person.photoUrl
        ? <Image source={{ uri: person.photoUrl }} style={{ width: size, height: size }} contentFit="cover" cachePolicy="memory-disk" />
        : <Text style={{ color: theme.accentSoftText, fontSize: Math.round(size * 0.36), fontWeight: "800" }}>{person.initials}</Text>}
    </View>
  );
}
