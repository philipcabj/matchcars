import { CustomAlert } from "@/components/CustomAlert";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyState } from "@/components/ui/EmptyState";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useTheme } from "@/contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { staffUserEmails } from "@/lib/staffEmails";
import { toPerson } from "@/lib/person";
import { dayLabel } from "@/lib/when";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { collection, doc, getDoc, getDocs, query, serverTimestamp, where, writeBatch } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Linking, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export interface Report {
  id: string;
  targetId: string;
  targetType: string;
  reason: string;
  details?: string;
  reportedBy?: string;
  createdAt?: any;
}

type Item = Report & { car: any | null; reporter: any | null };
// user es null cuando la cuenta o la publicación ya no existen.
type Group = { key: string; user: any | null; items: Item[] };
type Confirm = { title: string; message: string; confirmText: string; run: () => Promise<void> };

async function groupReports(reports: Report[]): Promise<Group[]> {
  const cache = new Map<string, Promise<any | null>>();
  const load = (path: string, id?: string) => {
    if (!id) return Promise.resolve(null);
    const key = `${path}/${id}`;
    if (!cache.has(key)) cache.set(key, getDoc(doc(db, path, id)).then((s) => (s.exists() ? { ...s.data(), id: s.id } : null)));
    return cache.get(key)!;
  };
  const groups = new Map<string, Group>();
  const rows = await Promise.all(reports.map(async (r) => {
    const car = r.targetType === "user" ? null : await load("vehicles", r.targetId);
    const [user, reporter] = await Promise.all([load("users", r.targetType === "user" ? r.targetId : car?.userId), load("users", r.reportedBy)]);
    return { user, item: { ...r, car, reporter } };
  }));
  for (const { user, item } of rows) {
    const key = user?.id ?? item.targetId;
    const group: Group = groups.get(key) ?? { key, user, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  const found = [...groups.values()].sort((a, b) => b.items.length - a.items.length);
  // Sin los mails solo falta el botón "Escribirle".
  const emails = await staffUserEmails(found.flatMap((g) => g.user?.id ?? [])).catch((e) => { console.error("[mails de reportados]", e); return {} as Record<string, string>; });
  return found.map((g) => (g.user ? { ...g, user: { ...g.user, email: emails[g.user.id] } } : g));
}

export function ReportsTab({ reports, loading }: { reports: Report[]; loading: boolean }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    groupReports(reports)
      .then((g) => { if (current) { setGroups(g); setLoadFailed(false); } })
      .catch((e) => { console.error("[reportes]", e); if (current) setLoadFailed(true); });
    return () => { current = false; };
  }, [reports]);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setConfirm(null);
    setBusy(true);
    setFailed(false);
    try {
      await action();
    } catch (e) {
      console.error("[reportes]", e);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const resolve = (batch: ReturnType<typeof writeBatch>, items: Report[], resolution: string) =>
    items.forEach((r) => batch.update(doc(db, "reports", r.id), { status: "resolved", resolution }));

  const dismiss = (item: Report) => run(async () => {
    const batch = writeBatch(db);
    resolve(batch, [item], "dismissed");
    await batch.commit();
  });

  const removePost = async (car: any, items: Item[]) => {
    const batch = writeBatch(db);
    batch.update(doc(db, "vehicles", car.id), { status: "rejected", published: false, rejectedAt: serverTimestamp(), rejectionReason: "Eliminado por administración (Reporte)" });
    resolve(batch, items.filter((i) => i.car?.id === car.id), "post_deleted");
    await batch.commit();
  };

  const blockUser = async (group: Group) => {
    const cars = await getDocs(query(collection(db, "vehicles"), where("userId", "==", group.user.id)));
    const batch = writeBatch(db);
    batch.update(doc(db, "users", group.user.id), { isBlocked: true, blockedAt: new Date() });
    // Los vendidos y borrados quedan como están: no se ven y son historial.
    cars.docs.filter((c) => !["sold", "deleted"].includes(c.data().status)).forEach((c) => batch.update(c.ref, { published: false, status: "blocked" }));
    resolve(batch, group.items, "blocked");
    await batch.commit();
  };

  const button = (label: string, onPress: () => void, danger?: boolean) => (
    <Pressable onPress={onPress} disabled={busy} accessibilityRole="button" style={({ pressed }) => ({ flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, borderRadius: 14, borderWidth: 2, borderColor: danger ? theme.error : theme.text, opacity: busy ? 0.5 : pressed ? 0.7 : 1 })}>
      <Text style={{ color: danger ? theme.error : theme.text, fontSize: 15, fontWeight: "800", textAlign: "center" }}>{label}</Text>
    </Pressable>
  );

  const renderGroup = ({ item: group }: { item: Group }) => {
    const { user, items } = group;
    const open = openKey === group.key;
    const person = toPerson(user ?? { displayName: items[0].targetType === "user" ? "Cuenta borrada" : items[0].car ? "Dueño sin cuenta" : "Publicación borrada" });
    return (
      <View style={{ ...cardElevation, backgroundColor: theme.card, borderRadius: 24, paddingHorizontal: 18, paddingVertical: 6 }}>
        <Pressable onPress={() => setOpenKey(open ? null : group.key)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={({ pressed }) => ({ minHeight: 68, flexDirection: "row", alignItems: "center", gap: 12, opacity: pressed ? 0.6 : 1 })}>
          <Avatar person={person} size={46} />
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={{ color: theme.title, fontSize: 17, fontWeight: "800", letterSpacing: -0.4 }}>{person.name}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 15 }}>{items.length} {items.length === 1 ? "reporte" : "reportes"}{user?.isBlocked ? " · Bloqueado" : ""}</Text>
          </View>
          <Ionicons name={open ? "chevron-up" : "chevron-down"} size={20} color={theme.textMuted} />
        </Pressable>
        {open && (
          <View style={{ paddingBottom: 12, gap: 14 }}>
            {items.map((item) => (
              <View key={item.id} style={{ borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 14, gap: 10 }}>
                <View style={{ gap: 2 }}>
                  <Text style={{ color: theme.text, fontSize: 16, fontWeight: "800" }}>{item.reason}</Text>
                  {!!item.details && <Text selectable style={{ color: theme.text, fontSize: 15, lineHeight: 22 }}>{item.details}</Text>}
                  <Text style={{ color: theme.textMuted, fontSize: 14 }}>{["Lo reportó " + (item.reporter ? toPerson(item.reporter).name : "alguien sin cuenta"), dayLabel(item.createdAt)].filter(Boolean).join(" · ")}</Text>
                </View>
                {item.car && (
                  <Pressable onPress={() => router.push(`/car/${item.car.id}`)} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, opacity: pressed ? 0.6 : 1 })}>
                    <Ionicons name="car-sport-outline" size={20} color={theme.accent} />
                    <Text numberOfLines={1} style={{ flex: 1, color: theme.accent, fontSize: 16, fontWeight: "700" }}>{[item.car.brand, item.car.model, item.car.year].filter(Boolean).join(" ")}</Text>
                    <Ionicons name="chevron-forward" size={18} color={theme.accent} />
                  </Pressable>
                )}
                <View style={{ flexDirection: "row", gap: 10 }}>
                  {button("Descartar", () => dismiss(item))}
                  {item.car && !["rejected", "blocked", "deleted"].includes(item.car.status) && button("Bajar el auto", () => setConfirm({ title: "¿Bajar esta publicación?", message: "Deja de verse y el dueño la encuentra como rechazada.", confirmText: "Bajar", run: () => removePost(item.car, items) }), true)}
                </View>
              </View>
            ))}
            {failed && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 15, fontWeight: "600" }}>No se pudo guardar. Revisá tu conexión y tus permisos.</Text>}
            {user && (
              <View style={{ borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 14, flexDirection: "row", gap: 10 }}>
                {!!user.email && button("Escribirle", () => { Linking.openURL(`mailto:${user.email}?subject=${encodeURIComponent("Aviso sobre tu cuenta en MatchCars")}&body=${encodeURIComponent("Hola, recibimos reportes sobre tu actividad...")}`).catch(() => {}); })}
                {!user.isBlocked && button("Bloquear cuenta", () => setConfirm({ title: `¿Bloquear a ${person.name}?`, message: "Se bajan todos sus autos y se cierran sus reportes.", confirmText: "Bloquear", run: () => blockUser(group) }), true)}
              </View>
            )}
          </View>
        )}
      </View>
    );
  };

  if (loading || (!groups && !loadFailed)) return <ActivityIndicator color={theme.accent} style={{ flex: 1 }} />;
  if (loadFailed) return <EmptyState icon="cloud-offline-outline" title="No pudimos cargar los reportes" text="Revisá tu conexión y volvé a entrar." />;

  return (
    <>
      <FlatList
        data={groups}
        keyExtractor={(g) => g.key}
        renderItem={renderGroup}
        contentContainerStyle={{ flexGrow: 1, width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 14 }}
        ListEmptyComponent={<EmptyState icon="shield-checkmark-outline" title="No hay reportes" text="Cuando alguien reporte un auto o una persona, aparece acá." />}
      />
      <CustomAlert visible={!!confirm} title={confirm?.title ?? ""} message={confirm?.message ?? ""} type="error" showCancel confirmText={confirm?.confirmText} onCancel={() => setConfirm(null)} onClose={() => confirm && run(confirm.run)} />
    </>
  );
}
