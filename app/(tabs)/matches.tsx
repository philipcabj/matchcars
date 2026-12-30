import { MatchCard } from "@/components/cards/MatchCard";
import { DownloadAppBanner } from "@/components/DownloadAppBanner";
import { Header } from "@/components/Header";
import { HubTabs } from "@/components/HubTabs";
import { SkeletonList } from "@/components/SkeletonLoader";
import { EmptyState, LoginPrompt } from "@/components/ui/EmptyState";
import { WebContainer } from "@/components/WebContainer";
import { useAuth } from "@/contexts/AuthContext";
import { useNotifications } from "@/contexts/NotificationContext";
import { useTheme } from "@/contexts/ThemeContext";
import { useMatches } from "@/hooks/useMatches";
import { calcMatchScore } from "@/lib/matchScore";
import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback } from "react";
import { FlatList, Platform, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export default function MatchesTab() {
  const { theme } = useTheme();
  const { user, profile } = useAuth();
  const { markMatchesAsSeen } = useNotifications();
  const router = useRouter();
  const { matches, loading } = useMatches();

  useFocusEffect(
    useCallback(() => {
      markMatchesAsSeen();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
  );

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <WebContainer>
        <Header />
        <HubTabs hub="guardados" active="matches" />
        {!user ? (
          <LoginPrompt icon="swap-horizontal" title="Encontrá con quién permutar" text="Hay match cuando a vos te gusta el auto de alguien y a esa persona le gusta el tuyo." />
        ) : Platform.OS === "web" ? (
          <EmptyState icon="swap-horizontal" title="Tus matches están en la app" text="Descargala para ver con quién coincidiste y hablar del cambio.">
            <DownloadAppBanner message="Descargá la App para ver tus matches" compact />
          </EmptyState>
        ) : loading ? (
          <View style={{ padding: 16 }}><SkeletonList count={3} /></View>
        ) : (
          <FlatList
            data={matches}
            keyExtractor={(item) => item.userId}
            contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24 }}
            ItemSeparatorComponent={() => <View style={{ height: 30 }} />}
            ListEmptyComponent={
              <EmptyState
                icon="swap-horizontal"
                title="Todavía no tenés matches"
                text="Hay match cuando a vos te gusta el auto de alguien y a esa persona le gusta el tuyo. Cuantos más guardes, más chances."
                action={{ label: "Ver autos", onPress: () => router.navigate("/(tabs)") }}
              />
            }
            renderItem={({ item }) => (
              <MatchCard match={item} score={profile?.buyerPreferences ? calcMatchScore(item.theirs, profile.buyerPreferences).score : undefined} />
            )}
          />
        )}
      </WebContainer>
    </SafeAreaView>
  );
}
