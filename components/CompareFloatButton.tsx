import { useCompare } from '@/contexts/CompareContext';
import { useTheme } from '@/contexts/ThemeContext';
import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import React from 'react';
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Text } from "@/components/ui/Text";
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function CompareFloatButton() {
  const { selectedVehicles, clearSelection } = useCompare();
  const { theme } = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();

  if (Platform.OS === 'web') return null;

  if (selectedVehicles.length === 0) return null;
  
  // Hide on compare screen
  if (pathname === '/compare') return null;

  // Adjust bottom position to avoid tab bar (approx 60-80px)
  const tabPaths = ['/', '/favorites', '/matches', '/interesados', '/messages', '/mycars'];
  const isTab = tabPaths.includes(pathname);
  // 92: alto de la barra más lo que sobresale el botón +
  const bottomOffset = isTab ? 92 : 20;

  const count = selectedVehicles.length;

  return (
    <View style={[styles.bar, { backgroundColor: theme.ink, bottom: insets.bottom + bottomOffset }]}>
      <Pressable
        onPress={clearSelection}
        accessibilityRole="button"
        accessibilityLabel="Vaciar la comparación"
        style={styles.close}
      >
        <Ionicons name="close" size={22} color="#FFFFFF" />
      </Pressable>
      <Text style={styles.label}>Comparando ({count})</Text>
      <Pressable
        onPress={() => router.push('/compare')}
        accessibilityRole="button"
        accessibilityLabel={`Ver la comparación de ${count} autos`}
        style={({ pressed }) => [styles.view, { opacity: pressed ? 0.7 : 1 }]}
      >
        <Text style={styles.viewText}>Ver</Text>
        <Ionicons name="arrow-forward" size={18} color="#FDBA74" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 16,
    right: 16,
    minHeight: 52,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    zIndex: 9999,
    shadowColor: '#111827',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 8,
  },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  label: { flex: 1, color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  view: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 14 },
  viewText: { color: '#FDBA74', fontSize: 16, fontWeight: '800' },
});
