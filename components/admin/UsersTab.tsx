import { SelectionModal } from "@/components/SelectionModal";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyState } from "@/components/ui/EmptyState";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useTheme } from "@/contexts/ThemeContext";
import { db } from "@/lib/firebase";
import { staffUserEmails } from "@/lib/staffEmails";
import { toPerson } from "@/lib/person";
import { getPlanFeatures } from "@/lib/planChecks";
import { dayLabel, maskDay, parseDay, toDay, toMs } from "@/lib/when";
import type { SubscriptionPlan, UserRole } from "@/types/user";
import { Ionicons } from "@expo/vector-icons";
import { collection, doc, getDocs, limit, query, Timestamp, updateDoc } from "firebase/firestore";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const ROLES: Record<UserRole, string> = { user: "Usuario", moderator: "Moderador", admin: "Admin" };
const PLANS: Record<SubscriptionPlan, string> = {
  free: "Gratis",
  pro_monthly: "Pro mensual",
  pro_annual: "Pro anual",
  pro_plus_monthly: "Pro Plus mensual",
  pro_plus_annual: "Pro Plus anual",
  pro_dealer_monthly: "Dealer mensual",
  pro_dealer_annual: "Dealer anual",
  pro_dealer: "Pro Dealer",
  pro_internal: "Interno (acceso total)",
};
// Techo de seguridad: con 300 había usuarios que no se veían.
const MAX_USERS = 5000;

const roleOf = (u: any): UserRole => u.role ?? "user";
const planOf = (u: any): SubscriptionPlan => u.plan ?? "free";
const expiryOf = (u: any) => {
  // Una suscripción paga activa también tiene nextBillingDate: no es un vencimiento.
  const ms = u.cancelAtPeriodEnd ? toMs(u.nextBillingDate) || new Date(u.nextBillingDate ?? NaN).getTime() : NaN;
  return ms ? toDay(ms) : "";
};

export function UsersTab() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [users, setUsers] = useState<any[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [role, setRole] = useState<UserRole | null>(null);
  const [plan, setPlan] = useState<SubscriptionPlan | null>(null);
  const [picking, setPicking] = useState<"role" | "plan" | null>(null);
  const [editing, setEditing] = useState<any | null>(null);

  const load = useCallback(() => {
    setLoadFailed(false);
    getDocs(query(collection(db, "users"), limit(MAX_USERS)))
      .then((snap) => {
        const all = snap.docs.map((d): any => ({ ...d.data(), id: d.id })).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
        setUsers(all);
        // El mail no está en el perfil público; llega aparte y la lista no lo espera.
        staffUserEmails(all.map((u) => u.id)).then((emails) => setUsers((now) => now!.map((u) => ({ ...u, email: emails[u.id] })))).catch((e) => console.error("[mails de usuarios]", e));
      })
      .catch((e) => { console.error("[usuarios]", e); setLoadFailed(true); });
  }, []);
  useEffect(load, [load]);

  const found = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (users ?? []).filter((u) => (!role || roleOf(u) === role) && (!plan || planOf(u) === plan) && (!q || `${u.firstName ?? ""} ${u.lastName ?? ""} ${u.email ?? ""}`.toLowerCase().includes(q)));
  }, [users, search, role, plan]);

  if (loadFailed) return <EmptyState icon="cloud-offline-outline" title="No pudimos cargar los usuarios" text="Revisá tu conexión." action={{ label: "Probar de nuevo", onPress: load }} />;
  if (!users) return <ActivityIndicator color={theme.accent} style={{ flex: 1 }} />;

  const filter = (key: "role" | "plan", label: string, on: boolean) => (
    <Pressable onPress={() => setPicking(key)} accessibilityRole="button" style={({ pressed }) => ({ flex: 1, minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, paddingHorizontal: 14, borderRadius: 14, backgroundColor: on ? theme.ink : theme.card, opacity: pressed ? 0.7 : 1 })}>
      <Text numberOfLines={1} style={{ flex: 1, color: on ? "#FFFFFF" : theme.text, fontSize: 15, fontWeight: "700" }}>{label}</Text>
      <Ionicons name="chevron-down" size={16} color={on ? "#FFFFFF" : theme.textMuted} />
    </Pressable>
  );
  const names: Record<string, string> = picking === "plan" ? PLANS : ROLES;

  return (
    <>
      <FlatList
        data={found}
        keyExtractor={(u) => u.id}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 10 }}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <View style={{ ...cardElevation, minHeight: 52, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 15, paddingRight: 5, borderRadius: 18, backgroundColor: theme.card }}>
              <Ionicons name="search" size={20} color={theme.textMuted} />
              <TextInput value={search} onChangeText={setSearch} accessibilityLabel="Buscar usuarios" placeholder="Nombre o mail" placeholderTextColor={theme.textMuted} autoCapitalize="none" autoCorrect={false} returnKeyType="search" style={{ flex: 1, minWidth: 0, minHeight: 46, color: theme.text, fontSize: 16, fontFamily: "Inter_500Medium" }} />
              {!!search && (
                <Pressable onPress={() => setSearch("")} accessibilityRole="button" accessibilityLabel="Borrar la búsqueda" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="close-circle" size={20} color={theme.textMuted} />
                </Pressable>
              )}
            </View>
            <View style={{ flexDirection: "row", gap: 10 }}>
              {filter("role", role ? ROLES[role] : "Rol: todos", !!role)}
              {filter("plan", plan ? PLANS[plan] : "Plan: todos", !!plan)}
            </View>
            <Text style={{ color: theme.textMuted, fontSize: 15, marginVertical: 2 }}>{found.length === users.length ? `${users.length} usuarios` : `${found.length} de ${users.length} usuarios`}{users.length === MAX_USERS ? " (hay más sin cargar)" : ""}</Text>
          </View>
        }
        ListEmptyComponent={<EmptyState icon="people-outline" title="No encontramos a nadie" text="Probá con otra búsqueda o sacá los filtros." />}
        renderItem={({ item }) => {
          const person = toPerson(item);
          const [since, seen] = [dayLabel(item.createdAt), dayLabel(item.lastLoginAt)];
          return (
            <Pressable onPress={() => setEditing(item)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 20, backgroundColor: theme.card, opacity: pressed ? 0.7 : 1 })}>
              <Avatar person={person} size={46} />
              <View style={{ flex: 1, gap: 1 }}>
                <Text numberOfLines={1} style={{ color: theme.title, fontSize: 16, fontWeight: "800", letterSpacing: -0.3 }}>{person.name}</Text>
                <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 14 }}>{item.email}</Text>
                <Text numberOfLines={1} style={{ color: item.isBlocked ? theme.error : theme.accent, fontSize: 14, fontWeight: "700" }}>{[item.isBlocked && "Bloqueado", roleOf(item) !== "user" && ROLES[roleOf(item)], PLANS[planOf(item)] ?? planOf(item)].filter(Boolean).join(" · ")}</Text>
                <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 13 }}>{[since && `Se sumó: ${since.toLowerCase()}`, seen && `Entró: ${seen.toLowerCase()}`].filter(Boolean).join(" · ")}</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
            </Pressable>
          );
        }}
      />
      <SelectionModal
        visible={!!picking}
        title={picking === "plan" ? "Plan" : "Rol"}
        searchable={false}
        options={["Todos", ...Object.values(names)]}
        value={(picking === "plan" ? plan && PLANS[plan] : role && ROLES[role]) || "Todos"}
        onSelect={(label) => {
          const key = Object.keys(names).find((k) => names[k] === label) ?? null;
          if (picking === "plan") setPlan(key as SubscriptionPlan | null);
          else setRole(key as UserRole | null);
        }}
        onClose={() => setPicking(null)}
      />
      {editing && <UserSheet user={editing} onClose={() => setEditing(null)} onSaved={(patch) => setUsers((all) => all!.map((u) => (u.id === editing.id ? { ...u, ...patch } : u)))} />}
    </>
  );
}

function UserSheet({ user, onClose, onSaved }: { user: any; onClose: () => void; onSaved: (patch: any) => void }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [role, setRole] = useState<UserRole>(roleOf(user));
  const [plan, setPlan] = useState<SubscriptionPlan>(planOf(user));
  const [expiry, setExpiry] = useState(expiryOf(user));
  const [blocked, setBlocked] = useState(!!user.isBlocked);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const person = toPerson(user);
  const badDate = !!expiry && !parseDay(expiry);

  const write = async (patch: any) => {
    setSaving(true);
    setError("");
    try {
      await updateDoc(doc(db, "users", user.id), patch);
      onSaved(patch);
      return true;
    } catch (e) {
      console.error("[usuarios] guardar", e);
      setError("No se pudo guardar. Revisá tu conexión y tus permisos.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    const date = parseDay(expiry);
    const patch: any = {};
    if (role !== roleOf(user)) patch.role = role;
    if (plan !== planOf(user)) patch.plan = plan;
    // Solo si cambió el vencimiento: si no, se pisaría la fecha real de una suscripción paga.
    if (expiry !== expiryOf(user)) Object.assign(patch, { cancelAtPeriodEnd: !!date, nextBillingDate: date ? Timestamp.fromDate(date) : null });
    if (!Object.keys(patch).length || (await write(patch))) onClose();
  };

  const heading = (text: string) => <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 18, fontWeight: "800", letterSpacing: -0.4 }}>{text}</Text>;
  const chips = <T extends string>(names: Record<T, string>, value: T, set: (v: T) => void) => (
    <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {(Object.keys(names) as T[]).map((k) => {
        const on = k === value;
        return (
          <Pressable key={k} onPress={() => set(k)} accessibilityRole="radio" accessibilityState={{ checked: on }} style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderRadius: 99, borderWidth: 1, borderColor: on ? theme.ink : theme.badgeBorder, backgroundColor: on ? theme.ink : theme.inputBackground }}>
            <Text style={{ color: on ? "#FFFFFF" : theme.text, fontSize: 15, fontWeight: "700" }}>{names[k]}</Text>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
        <Pressable style={{ flex: 1, minHeight: 40 + insets.top }} onPress={onClose} accessibilityRole="button" accessibilityLabel="Cerrar" />
        <View style={{ flexShrink: 1, width: "100%", maxWidth: 560, alignSelf: "center", overflow: "hidden", borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: theme.card }}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, gap: 14 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <Avatar person={person} size={50} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ color: theme.title, fontSize: 22, lineHeight: 27, fontWeight: "800", letterSpacing: -0.6 }}>{person.name}</Text>
                <Text selectable numberOfLines={1} style={{ color: theme.textMuted, fontSize: 15 }}>{user.email}</Text>
              </View>
              <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Cerrar" style={{ width: 44, height: 44, marginRight: -10, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="close" size={24} color={theme.text} />
              </Pressable>
            </View>
            {blocked && (
              <View style={{ gap: 6, borderRadius: 16, padding: 14, backgroundColor: theme.accentSoft }}>
                <Text style={{ color: theme.accentSoftText, fontSize: 15, lineHeight: 21, fontWeight: "600" }}>Esta cuenta está bloqueada. Al desbloquearla, sus autos no vuelven a publicarse solos.</Text>
                <Pressable onPress={async () => { if (await write({ isBlocked: false, blockedAt: null })) setBlocked(false); }} disabled={saving} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
                  <Text style={{ color: theme.accentSoftText, fontSize: 16, fontWeight: "800" }}>Desbloquear</Text>
                </Pressable>
              </View>
            )}
            {heading("Rol")}
            {chips(ROLES, role, setRole)}
            {heading("Plan")}
            {chips(PLANS, plan, setPlan)}
            <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 22 }}>{getPlanFeatures(plan).join("\n")}</Text>
            {heading("Vencimiento del plan")}
            <TextInput value={expiry} onChangeText={(t) => setExpiry(maskDay(t))} accessibilityLabel="Fecha de vencimiento" placeholder="DD/MM/AAAA (opcional)" placeholderTextColor={theme.textMuted} keyboardType="number-pad" inputAccessoryViewButtonLabel="Listo" style={{ minHeight: 50, borderRadius: 14, borderWidth: 1, borderColor: badDate && expiry.length === 10 ? theme.error : theme.badgeBorder, paddingHorizontal: 14, fontFamily: "Inter_500Medium", fontSize: 16, color: theme.inputText, backgroundColor: theme.inputBackground }} />
            <Text style={{ color: badDate && expiry.length === 10 ? theme.error : theme.textMuted, fontSize: 14, lineHeight: 20 }}>{badDate ? (expiry.length === 10 ? "Esa fecha no existe." : "Completá día, mes y año.") : expiry ? `El plan vuelve a Gratis después del ${expiry}.` : "Sin fecha, el plan queda hasta que lo cambies."}</Text>
          </ScrollView>
          <View style={{ gap: 8, paddingTop: 12, paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 16), borderTopWidth: 1, borderTopColor: theme.border }}>
            {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 15, fontWeight: "600", textAlign: "center" }}>{error}</Text>}
            <Pressable onPress={save} disabled={saving || badDate} accessibilityRole="button" accessibilityState={{ disabled: saving || badDate, busy: saving }} style={({ pressed }) => ({ minHeight: 54, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: saving || badDate ? 0.5 : pressed ? 0.8 : 1 })}>
              <Text style={{ color: theme.buttonText, fontSize: 18, fontWeight: "800", letterSpacing: -0.3 }}>{saving ? "Guardando…" : "Guardar"}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
