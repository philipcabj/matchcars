import { CustomAlert } from "@/components/CustomAlert";
import { Header } from "@/components/Header";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { ENTITLEMENT_ID, useRevenueCat } from "@/contexts/RevenueCatContext";
import { useTheme } from "@/contexts/ThemeContext";
import { Analytics } from "@/lib/analytics";
import { db } from "@/lib/firebase";
import { logger } from "@/lib/logger";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { addDoc, collection } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { Text } from "@/components/ui/Text";
import { PurchasesPackage } from "react-native-purchases";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

type PlanDefinition = {
  id: string; // Base ID (e.g., 'pro', 'pro_plus')
  title: string;
  subtitle: string;
  maxCars: number;
  featuredPerMonth: number; // Infinity = ilimitados
  seats: number;
  extras: string[]; // lo que suma sobre los otros planes
  recommended?: boolean;
  packageIdMonthly: string; // ID en RevenueCat
  packageIdAnnual: string;  // ID en RevenueCat
  fallbackPriceMonthly: number; // solo se ven si la tienda no responde
  fallbackPriceAnnual: number;
};

const INCLUDED = [
  "Video del auto en cada publicación",
  "Mejorar fotos y tapar la patente con IA",
  "Tu logo sobre las fotos",
  "Ficha del auto en PDF con código QR",
  "Métricas avanzadas de tus publicaciones",
  "Portal de Agencias en la computadora",
  "Consultas de WhatsApp, Instagram y teléfono en un solo lugar",
  "Seguimiento de la venta y de la posventa",
  "Comisiones por vendedor, gastos y ganancia de cada auto",
  "Reportes y comparación con otras agencias",
  "Carga de muchos autos juntos con una planilla",
];

const PLAN_DEFINITIONS: PlanDefinition[] = [
  {
    id: "pro",
    title: "PRO",
    subtitle: "Para agencias chicas",
    packageIdMonthly: "matchcars_pro_mensual",
    packageIdAnnual: "matchcars_pro_anual",
    fallbackPriceMonthly: 9.99,
    fallbackPriceAnnual: 79.99,
    maxCars: 15,
    featuredPerMonth: 5,
    seats: 5,
    extras: [],
  },
  {
    id: "pro_plus",
    title: "PRO Plus",
    subtitle: "Para agencias en crecimiento",
    packageIdMonthly: "matchcars_pro_plus_mensual",
    packageIdAnnual: "matchcars_pro_plus_anual",
    fallbackPriceMonthly: 19.99,
    fallbackPriceAnnual: 169.99,
    maxCars: 40,
    featuredPerMonth: 15,
    seats: 10,
    extras: ["Más visibilidad los fines de semana"],
    recommended: true,
  },
  {
    id: "pro_dealer",
    title: "PRO Dealer",
    subtitle: "Para agencias de alto volumen",
    packageIdMonthly: "matchcars_dealer_mensual",
    packageIdAnnual: "matchcars_dealer_anual",
    fallbackPriceMonthly: 59.99,
    fallbackPriceAnnual: 499.99,
    maxCars: 100,
    featuredPerMonth: Infinity,
    seats: 30,
    extras: ["Más visibilidad los fines de semana", "Generador de flyers"],
  },
];

export default function SubscribeScreen() {
  const { theme } = useTheme();
  const { user, profile, updatePlan } = useAuth();
  const { currentOffering, purchasePackage, isReady, restorePurchases, debugInfo, checkTrialOrIntroductoryPriceEligibility } = useRevenueCat();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly");
  const [purchasing, setPurchasing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [trialEligibility, setTrialEligibility] = useState<{[key: string]: any}>({});

  useEffect(() => {
    const checkEligibility = async () => {
      if (currentOffering && currentOffering.availablePackages.length > 0) {
        const productIds = currentOffering.availablePackages.map(p => p.product.identifier);
        const eligibility = await checkTrialOrIntroductoryPriceEligibility(productIds);
        setTrialEligibility(eligibility);
      }
    };
    if (isReady) {
        checkEligibility();
    }
  }, [currentOffering, isReady]);

  const [alertConfig, setAlertConfig] = useState({
    visible: false,
    title: "",
    message: "",
    type: "info" as "success" | "error" | "info",
    onClose: () => {},
    showCancel: false,
    onCancel: () => {},
    confirmText: "Entendido",
    cancelText: "Cancelar"
  });

  const showAlert = (
    title: string,
    message: string,
    type: "success" | "error" | "info" = "info",
    onClose?: () => void,
    showCancel = false,
    onCancel?: () => void,
    confirmText = "Entendido",
    cancelText = "Cancelar"
  ) => {
    setAlertConfig({
      visible: true,
      title,
      message,
      type,
      onClose: () => {
        setAlertConfig(prev => ({ ...prev, visible: false }));
        if (onClose) onClose();
      },
      showCancel,
      onCancel: () => {
        setAlertConfig(prev => ({ ...prev, visible: false }));
        if (onCancel) onCancel();
      },
      confirmText,
      cancelText
    });
  };

  const isAdmin = profile?.role === 'admin';
  const isPro = !!profile?.plan && profile.plan !== "free";
  // "pro_monthly" es "pro", pero "pro_plus_monthly" no.
  const currentBase = (profile?.plan || "").replace(/_monthly$|_annual$/, "");
  const currentPlan = PLAN_DEFINITIONS.find((p) => p.id === currentBase);
  const [picked, setSelected] = useState<string | null>(null);
  const selected = picked ?? currentPlan?.id ?? "pro_plus";

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.push("/(tabs)");
    }
  };

  const [consultingPlan, setConsultingPlan] = useState<string | null>(null);
  const [consultationText, setConsultationText] = useState("");
  const [sendingConsultation, setSendingConsultation] = useState(false);
  const [consultationFailed, setConsultationFailed] = useState(false);

  const handleConsultation = async () => {
    if (!user || !consultingPlan) return;
    
    // Track consultation interest
    try {
      Analytics.logEvent('consultation_inquiry', {
        plan_id: consultingPlan,
        user_id: user.uid,
        current_plan: profile?.plan || 'free',
      });
    } catch (e) {
      logger.warn('[Subscribe] Error logging consultation:', e);
    }
    
    setSendingConsultation(true);
    setConsultationFailed(false);
    try {
      // Create a document in the 'mail' collection which is already configured with Trigger Email extension
      // and likely has correct permissions for authenticated users.
      const mailDoc = {
        to: ["matchcarsinfo@gmail.com"],
        from: "Matchcars <noreply@matchcars.app>",
        message: {
          subject: `Nueva consulta de Plan: ${consultingPlan}`,
          text: `El usuario ${user.email} está interesado en el plan ${consultingPlan}.\n\nNombre: ${profile?.firstName ? `${profile.firstName} ${profile.lastName}` : user.displayName || "Usuario"}\nID Usuario: ${user.uid}\nMensaje: ${consultationText}`,
          html: `
            <h3>Nueva consulta de Plan PRO</h3>
            <p>El usuario <b>${user.email}</b> está interesado en el plan <b>${consultingPlan}</b>.</p>
            <p><b>Nombre:</b> ${profile?.firstName ? `${profile.firstName} ${profile.lastName}` : user.displayName || "Usuario"}</p>
            <p><b>ID Usuario:</b> ${user.uid}</p>
            <p><b>Mensaje:</b> ${consultationText}</p>
          `
        },
        createdAt: new Date(),
        // Also keep a record in a separate collection if possible, but let's prioritize the email first
        metadata: {
          userId: user.uid,
          userEmail: user.email,
          type: "plan_consultation",
          planId: consultingPlan
        }
      };

      await addDoc(collection(db, "mail"), mailDoc);

      // Close the modal FIRST
      setConsultingPlan(null);
      setConsultationText("");

      // Then show the success alert
      setTimeout(() => {
        showAlert(
          "Consulta enviada",
          "Te vamos a escribir a tu mail para contarte más sobre el plan.",
          "success"
        );
      }, 450); // iOS no abre un aviso mientras se está cerrando otro panel
    } catch (e: any) {
      console.error(e);
      setConsultationFailed(true);
    } finally {
      setSendingConsultation(false);
    }
  };

  const handleConsultationButtonClick = (planId: string) => {
    if (!user) {
        router.push("/login");
        return;
    }
    setConsultationFailed(false);
    setConsultingPlan(planId);
  };

  const handleSubscribe = async (pack: PurchasesPackage | undefined, planId: string) => {
    if (!user) {
      router.push("/login");
      return;
    }

    if (purchasing) return;

    // --- ADMIN BYPASS ---
    if (isAdmin) {
      showAlert(
        "Modo Admin",
        `¿Asignar plan ${planId} (${billingCycle}) gratis?`,
        "info",
        async () => {
          try {
            setPurchasing(true);
            const internalPlanId = `${planId}_${billingCycle}` as any;
            
            // Track admin assignment as conversion
            const currentPlan = profile?.plan || 'free';
            Analytics.logPlanConversion(currentPlan, planId, 'admin_assign', billingCycle);
            
            await updatePlan(internalPlanId, billingCycle);
            showAlert("Admin", "Plan asignado correctamente.", "success", () => router.back());
          } catch (e) {
            showAlert("Error", "Fallo al asignar plan: " + e, "error");
          } finally {
            setPurchasing(false);
          }
        },
        true,
        () => {},
        "Confirmar",
        "Cancelar"
      );
      return;
    }

    // --- NORMAL FLOW (RevenueCat) ---
    if (!pack) return; // Should not happen given UI logic, but safety check

    setPurchasing(true);
    
    // Track conversion attempt (before the purchase to capture intent)
    try {
      const currentPlan = profile?.plan || 'free';
      Analytics.logPlanConversion(currentPlan, planId, 'subscribe_screen', billingCycle);
    } catch (e) {
      logger.warn('[Subscribe] Error logging plan conversion:', e);
    }
    
    try {
      const { customerInfo } = await purchasePackage(pack);
      
      // Track Purchase in Meta Analytics
      Analytics.logPurchasePro(planId, pack.product.price, pack.product.currencyCode);

      // Sincronizar con Firestore
      // Determinamos el ID interno según la lógica de tipos actual
      let internalPlanId: any = planId;
      
      if (planId === "pro" || planId === "pro_plus" || planId === "pro_dealer") {
         internalPlanId = `${planId}_${billingCycle}`;
      }

      // Obtener fecha de expiración real desde RevenueCat (maneja trials correctamente)
      // Buscamos en entitlements activos
      const entitlement = customerInfo?.entitlements.active[ENTITLEMENT_ID]; // Asegurarse que coincida con ENTITLEMENT_ID
      const expirationDate = entitlement?.expirationDate 
        ? new Date(entitlement.expirationDate) 
        : undefined;

      await updatePlan(internalPlanId, billingCycle, expirationDate);

      showAlert("¡Éxito!", "Suscripción activada correctamente.", "success", () => router.back());
    } catch (error: any) {
      if (!error.userCancelled) {
        showAlert("Error", "No se pudo procesar la compra. Probá de nuevo.", "error");
      }
    } finally {
      setPurchasing(false);
    }
  };

  const handleDowngradeToFree = async () => {
    if (!user) {
      router.push("/login");
      return;
    }

    if (purchasing) return;

    showAlert(
      "Volver al plan gratuito",
      "Esto cambia tu plan en MatchCars, pero no corta el cobro: eso se cancela desde la tienda (App Store o Google Play).\n\nSi la suscripción sigue activa ahí, te la van a seguir cobrando. ¿Querés seguir?",
      "info",
      async () => {
        try {
          setPurchasing(true);
          await updatePlan("free");
          showAlert("Listo", "Volviste al plan gratuito.", "success", () => router.back());
        } catch {
          showAlert("Error", "No se pudo cambiar el plan. Intentá de nuevo.", "error");
        } finally {
          setPurchasing(false);
        }
      },
      true,
      () => {},
      "Sí, volver al gratis",
      "Cancelar"
    );
  };

  const handleRestorePurchases = async () => {
    if (restoring) return;
    setRestoring(true);
    try {
      const found = await restorePurchases();
      if (found) showAlert("Suscripción encontrada", "Tu suscripción está activa en esta cuenta de la tienda.", "success");
      else showAlert("Sin compras", "No encontramos una suscripción activa en esta cuenta de la tienda.", "info");
    } catch {
      showAlert("No se pudo buscar", "Revisá la conexión y probá de nuevo.", "error");
    } finally {
      setRestoring(false);
    }
  };

  // Helper para buscar el paquete de RevenueCat
  const getPackage = (identifier: string): PurchasesPackage | undefined => {
    return currentOffering?.availablePackages.find(p => p.identifier === identifier);
  };

  const plan = PLAN_DEFINITIONS.find((p) => p.id === selected)!;
  const annual = billingCycle === "annual";
  const packageOf = (p: PlanDefinition, cycle = billingCycle) => getPackage(cycle === "annual" ? p.packageIdAnnual : p.packageIdMonthly);
  const priceOf = (p: PlanDefinition) => packageOf(p)?.product.priceString ?? `US$ ${(annual ? p.fallbackPriceAnnual : p.fallbackPriceMonthly).toLocaleString("es-AR", { minimumFractionDigits: 2 })}`;
  const savingOf = (p: PlanDefinition) => {
    const month = packageOf(p, "monthly")?.product.price ?? p.fallbackPriceMonthly;
    const year = packageOf(p, "annual")?.product.price ?? p.fallbackPriceAnnual;
    return Math.round((1 - year / (month * 12)) * 100);
  };
  // Solo se promete la prueba si la tienda la ofrece y a esta persona le corresponde.
  const trialOf = (p: PlanDefinition) => {
    const product = packageOf(p)?.product;
    const intro = product?.introPrice;
    if (!product || intro?.price !== 0 || trialEligibility[product.identifier]?.status !== 2) return null;
    const n = intro.periodNumberOfUnits;
    const units: Record<string, [string, string]> = { DAY: ["día", "días"], WEEK: ["semana", "semanas"], MONTH: ["mes", "meses"], YEAR: ["año", "años"] };
    const unit = units[String(intro.periodUnit)] ?? units[["DAY", "WEEK", "MONTH", "YEAR"][Number(intro.periodUnit)]];
    return unit ? `${n} ${n === 1 ? unit[0] : unit[1]} gratis` : "Prueba gratis";
  };
  const period = annual ? "por año" : "por mes";
  const pack = packageOf(plan);
  const trial = trialOf(plan);
  const isCurrent = currentBase === plan.id;

  const card = [cardElevation, { backgroundColor: theme.card, borderRadius: 24, padding: 18 }];
  const accent = { color: theme.accent, fontWeight: "800" as const };
  const cardTitle = (text: string) => <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800", letterSpacing: -0.6 }}>{text}</Text>;
  const link = (label: string, onPress: () => void, disabled = false) => (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 46, alignItems: "center", justifyContent: "center", paddingHorizontal: 12, opacity: pressed || disabled ? 0.6 : 1 })}>
      <Text style={{ color: theme.accent, fontSize: 15, fontWeight: "700", textAlign: "center" }}>{label}</Text>
    </Pressable>
  );
  const button = (label: string, onPress: () => void, opts: { secondary?: boolean; busy?: boolean; disabled?: boolean } = {}) => (
    <Pressable
      onPress={onPress}
      disabled={opts.busy || opts.disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!(opts.busy || opts.disabled), busy: !!opts.busy }}
      style={({ pressed }) => ({ flex: 1, minHeight: 54, alignItems: "center", justifyContent: "center", paddingHorizontal: 12, borderRadius: 16, backgroundColor: opts.secondary ? theme.card : theme.buttonBackground, borderWidth: opts.secondary ? 2 : 0, borderColor: theme.text, opacity: opts.busy || opts.disabled ? 0.5 : pressed ? 0.8 : 1 })}
    >
      {opts.busy ? <ActivityIndicator color={opts.secondary ? theme.text : theme.buttonText} /> : <Text style={{ color: opts.secondary ? theme.text : theme.buttonText, fontSize: 18, fontWeight: "800", letterSpacing: -0.3, textAlign: "center" }}>{label}</Text>}
    </Pressable>
  );

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions onBackPress={handleBack} />
      <ScrollView contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", padding: 16, paddingTop: 0, paddingBottom: 28, gap: 14 }}>
        <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>Vendé <Text style={accent}>más autos</Text> a la vez.</Text>
        <Text style={{ color: theme.textMuted, fontSize: 16, lineHeight: 22, marginTop: -6 }}>
          {isPro ? `Hoy tenés el plan ${currentPlan?.title ?? "PRO"}.` : "Gratis podés tener 1 auto publicado. Con un plan, muchos más y con más herramientas."}
        </Text>

        <View accessibilityRole="radiogroup" style={{ flexDirection: "row", padding: 4, borderRadius: 18, backgroundColor: theme.inputBackground }}>
          {([["monthly", "Por mes"], ["annual", "Por año"]] as const).map(([value, label]) => {
            const active = billingCycle === value;
            return (
              <Pressable key={value} onPress={() => setBillingCycle(value)} accessibilityRole="radio" accessibilityState={{ checked: active }} style={{ flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: active ? theme.ink : "transparent" }}>
                <Text style={{ color: active ? "#FFFFFF" : theme.textMuted, fontSize: 15, fontWeight: "700" }}>{label}</Text>
              </Pressable>
            );
          })}
        </View>

        <View accessibilityRole="radiogroup" style={{ gap: 12 }}>
          {PLAN_DEFINITIONS.map((p) => {
            const active = selected === p.id;
            const current = currentBase === p.id;
            const tag = current ? "Tu plan" : p.recommended ? "Recomendado" : null;
            const saving = savingOf(p);
            return (
              <Pressable
                key={p.id}
                onPress={() => setSelected(p.id)}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                accessibilityLabel={`${p.title}, ${priceOf(p)} ${period}. ${p.subtitle}${tag ? `. ${tag}` : ""}`}
                style={[cardElevation, { backgroundColor: theme.card, borderRadius: 24, padding: 16, gap: 10, borderWidth: 2.5, borderColor: active ? theme.accent : theme.card }]}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <Ionicons name={active ? "checkmark-circle" : "ellipse-outline"} size={26} color={active ? theme.accentBright : theme.textMuted} />
                  <Text style={{ flexShrink: 1, color: theme.title, fontSize: 22, fontWeight: "800", letterSpacing: -0.7 }}>{p.title}</Text>
                  {!!tag && (
                    <View style={{ marginLeft: "auto", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, backgroundColor: current ? theme.goodBackground : theme.accentSoft }}>
                      <Text style={{ color: current ? theme.goodText : theme.accentSoftText, fontSize: 13, fontWeight: "700" }}>{tag}</Text>
                    </View>
                  )}
                </View>
                <View>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 6 }}>
                    <Text style={{ color: theme.text, fontSize: 24, fontWeight: "800", letterSpacing: -0.8 }}>{priceOf(p)}</Text>
                    <Text style={{ color: theme.textMuted, fontSize: 15, fontWeight: "600" }}>{period}</Text>
                    {annual && saving > 0 && <Text style={{ color: theme.goodText, fontSize: 15, fontWeight: "700" }}>Ahorrás {saving}%</Text>}
                  </View>
                  <Text style={{ color: theme.textMuted, fontSize: 14 }}>{p.subtitle}</Text>
                </View>
                <View style={{ gap: 5 }}>
                  {[`${p.maxCars} autos publicados`, Number.isFinite(p.featuredPerMonth) ? `${p.featuredPerMonth} destacados por mes` : "Destacados sin límite", `${p.seats} usuarios en el portal`, ...p.extras].map((line) => (
                    <View key={line} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Ionicons name="checkmark" size={18} color={theme.accentBright} />
                      <Text style={{ flex: 1, color: theme.text, fontSize: 15 }}>{line}</Text>
                    </View>
                  ))}
                </View>
              </Pressable>
            );
          })}
        </View>

        <View style={[card, { gap: 10 }]}>
          {cardTitle("Los tres planes incluyen")}
          {INCLUDED.map((line) => (
            <View key={line} style={{ flexDirection: "row", gap: 8 }}>
              <Ionicons name="checkmark-circle" size={20} color={theme.accentBright} />
              <Text style={{ flex: 1, color: theme.text, fontSize: 15, lineHeight: 20 }}>{line}</Text>
            </View>
          ))}
        </View>

        <View style={{ gap: 2 }}>
          {link(restoring ? "Buscando tus compras…" : "Restaurar compras", handleRestorePurchases, restoring)}
          {isPro && (
            <>
              {Platform.OS !== "web" && link("Administrar o cancelar en la tienda", () => Linking.openURL(Platform.OS === "ios" ? "https://apps.apple.com/account/subscriptions" : "https://play.google.com/store/account/subscriptions").catch(() => {}))}
              {link("Volver al plan gratuito", handleDowngradeToFree, purchasing)}
            </>
          )}
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 19, textAlign: "center" }}>
          El pago se carga a tu cuenta de Apple ID o Google Play al confirmar la compra. La suscripción se renueva sola, salvo que la canceles al menos 24 horas antes de que termine el período. Podés administrarla y cancelarla desde la configuración de tu cuenta en la tienda.
        </Text>
        <View style={{ flexDirection: "row", justifyContent: "center" }}>
          {link("Términos de uso", () => router.push("/legal-terms" as any))}
          {link("Privacidad", () => router.push("/privacy" as any))}
        </View>

        {isAdmin && (
          <View style={{ padding: 16, backgroundColor: "#000", borderRadius: 16, gap: 2 }}>
            <Text style={{ color: "#0F0", fontWeight: "700" }}>Solo lo ven los administradores</Text>
            <Text style={{ color: "#FFF", fontSize: 12 }}>Tienda configurada: {debugInfo?.isConfigured ? "sí" : "no"} · Error: {debugInfo?.initError || "ninguno"}</Text>
            <Text style={{ color: "#FFF", fontSize: 12 }}>Ofertas: {debugInfo?.allOfferings.join(", ") || "ninguna"} · Actual: {currentOffering?.identifier || "ninguna"}</Text>
            <Text style={{ color: "#FFF", fontSize: 12 }}>Paquetes: {currentOffering?.availablePackages.map((p) => p.identifier).join(", ") || "ninguno"}</Text>
          </View>
        )}
      </ScrollView>

      <View style={{ backgroundColor: theme.card, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 12, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 12) }}>
        <View style={{ width: "100%", maxWidth: 528, alignSelf: "center", gap: 8 }}>
          <View style={{ flexDirection: "row" }}>
            {button(
              isCurrent ? "Ya tenés este plan" : !pack ? `Consultar por el ${plan.title}` : isAdmin ? "Asignar gratis (admin)" : trial ? `Probar ${trial}` : `Suscribirme al ${plan.title}`,
              () => (pack ? handleSubscribe(pack, plan.id) : handleConsultationButtonClick(plan.id)),
              { busy: purchasing, disabled: isCurrent }
            )}
          </View>
          {!isCurrent && !!pack && !isAdmin && (
            <Text style={{ color: theme.textMuted, fontSize: 13, textAlign: "center" }}>{trial ? "Después, " : ""}{priceOf(plan)} {period}. Se renueva sola hasta que la canceles.</Text>
          )}
        </View>
      </View>

      <Modal visible={!!consultingPlan} transparent animationType="slide" onRequestClose={() => setConsultingPlan(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
          <Pressable style={{ flex: 1, minHeight: 40 }} onPress={() => setConsultingPlan(null)} accessibilityRole="button" accessibilityLabel="Cerrar" />
          <View style={{ width: "100%", maxWidth: 560, alignSelf: "center", gap: 14, padding: 20, paddingBottom: Math.max(insets.bottom, 16) + 4, backgroundColor: theme.card, borderTopLeftRadius: 26, borderTopRightRadius: 26 }}>
            <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 22, lineHeight: 27, fontWeight: "800", letterSpacing: -0.6 }}>Consultar por el {plan.title}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 15, lineHeight: 21 }}>Dejanos un mensaje y te escribimos a tu mail.</Text>
            <TextInput
              value={consultationText}
              onChangeText={setConsultationText}
              accessibilityLabel="Tu mensaje"
              placeholder="¿Qué querés saber? (opcional)"
              placeholderTextColor={theme.textMuted}
              multiline
              submitBehavior="blurAndSubmit"
              returnKeyType="done"
              style={{ minHeight: 100, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: theme.inputBackground, color: theme.inputText, fontFamily: "Inter_500Medium", fontSize: 16, textAlignVertical: "top" }}
            />
            {consultationFailed && <Text accessibilityLiveRegion="polite" style={{ color: theme.error, fontSize: 14, fontWeight: "600" }}>No se pudo enviar. Probá de nuevo.</Text>}
            <View style={{ flexDirection: "row", gap: 10 }}>
              {button("Cancelar", () => setConsultingPlan(null), { secondary: true })}
              {button("Enviar", handleConsultation, { busy: sendingConsultation })}
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <CustomAlert {...alertConfig} />
    </SafeAreaView>
  );
}
