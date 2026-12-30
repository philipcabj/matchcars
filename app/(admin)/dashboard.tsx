import { DollarTab } from "@/components/admin/DollarTab";
import { ReportsTab, type Report } from "@/components/admin/ReportsTab";
import { ReviewTab } from "@/components/admin/ReviewTab";
import { UsersTab } from "@/components/admin/UsersTab";
import { Header } from "@/components/Header";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { toMs } from "@/lib/when";
import type { Vehicle } from "@/types/vehicle";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

type Tab = "review" | "reports" | "users" | "dollar";

export default function AdminDashboardScreen() {
  const { theme } = useTheme();
  const { profile } = useAuth();
  const [tab, setTab] = useState<Tab>("review");
  const [cars, setCars] = useState<Vehicle[] | null>(null);
  const [reports, setReports] = useState<Report[] | null>(null);
  // Se abre una sola vez: cargar todos los usuarios en cada toque sale caro.
  const [usersOpened, setUsersOpened] = useState(false);

  useEffect(() => onSnapshot(query(collection(db, "vehicles"), where("status", "in", ["pending", "pending_review"])), (snap) => {
    // Primero los más riesgosos; a igual riesgo, el que más espera.
    setCars(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as Vehicle).sort((a, b) => (b.riskScore || 0) - (a.riskScore || 0) || toMs(a.createdAt) - toMs(b.createdAt)));
  }, (e) => { console.error("[admin] autos", e); setCars([]); }), []);

  useEffect(() => onSnapshot(query(collection(db, "reports"), where("status", "==", "pending")), (snap) => {
    setReports(snap.docs.map((d) => ({ ...d.data(), id: d.id }) as Report));
  }, (e) => { console.error("[admin] reportes", e); setReports([]); }), []);

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: "review", label: "Autos", count: cars?.length },
    { key: "reports", label: "Reportes", count: reports?.length },
    ...(profile?.role === "admin" ? [{ key: "users" as const, label: "Usuarios" }] : []),
    { key: "dollar", label: "Dólar" },
  ];

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header title="Administración" showBack transparent hideRightOptions />
      <View style={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: 14 }}>
        <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 2, padding: 4, borderRadius: 18, backgroundColor: theme.inputBackground }}>
          {tabs.map((t) => {
            const on = t.key === tab;
            return (
              <Pressable key={t.key} onPress={() => { setTab(t.key); if (t.key === "users") setUsersOpened(true); }} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={t.count ? `${t.label}, ${t.count} pendientes` : t.label} style={{ flexGrow: 1, minHeight: 46, flexDirection: "row", gap: 5, alignItems: "center", justifyContent: "center", paddingHorizontal: 6, borderRadius: 14, backgroundColor: on ? theme.ink : "transparent" }}>
                <Text style={{ color: on ? "#FFFFFF" : theme.textMuted, fontSize: 14, fontWeight: "800" }}>{t.label}</Text>
                {!!t.count && <Text style={{ color: on ? "#FDBA74" : theme.accent, fontSize: 14, fontWeight: "800" }}>{t.count}</Text>}
              </Pressable>
            );
          })}
        </View>
      </View>
      {tab === "review" && <ReviewTab cars={cars ?? []} loading={!cars} />}
      {tab === "reports" && <ReportsTab reports={reports ?? []} loading={!reports} />}
      {usersOpened && <View style={{ flex: 1, display: tab === "users" ? "flex" : "none" }}><UsersTab /></View>}
      {tab === "dollar" && <DollarTab />}
    </SafeAreaView>
  );
}
