import { AppTabBar } from "@/components/AppTabBar";
import { useAuth } from "@/contexts/AuthContext";
import { consumePendingPublish } from "@/lib/pendingPublish";
import { Tabs, useFocusEffect, useRouter } from "expo-router";
import React, { useCallback } from "react";

export default function TabsLayout() {
  const { user, profile } = useAuth();
  const router = useRouter();
  const canPublish = !!user && profile?.acceptedTerms === true;

  // Tocó "Publicar" sin sesión: apenas ingresa (y acepta los términos), seguimos
  // a donde quería ir.
  useFocusEffect(
    useCallback(() => {
      if (canPublish && consumePendingPublish()) {
        router.push("/(screens)/add-car");
      }
    }, [canPublish, router])
  );

  // matches e interesados ya no tienen botón propio (se entra desde Guardados y
  // Mis autos), pero siguen siendo rutas: las usan las notificaciones y el perfil.
  return (
    <Tabs backBehavior="history" screenOptions={{ headerShown: false }} tabBar={(props) => <AppTabBar {...props} />}>
      <Tabs.Screen name="index" options={{ title: "Autos" }} />
      <Tabs.Screen name="favorites" options={{ title: "Guardados" }} />
      <Tabs.Screen name="matches" options={{ title: "Matches" }} />
      <Tabs.Screen name="mycars" options={{ title: "Mis autos" }} />
      <Tabs.Screen name="interesados" options={{ title: "Interesados" }} />
      <Tabs.Screen name="messages" options={{ title: "Mensajes" }} />
    </Tabs>
  );
}
