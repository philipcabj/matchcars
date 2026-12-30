import { DownloadAppBanner } from "@/components/DownloadAppBanner";
import { Header } from "@/components/Header";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { Text } from "@/components/ui/Text";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { Analytics } from "@/lib/analytics";
import { logger } from "@/lib/logger";
import { getAuthErrorMessage } from "@/utils/firebaseErrors";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, TextInput, View, type TextInputProps } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

let GoogleSignin: any = null;
if (Platform.OS !== "web") {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    GoogleSignin = require("@react-native-google-signin/google-signin").GoogleSignin;
  } catch {
    logger.log("GoogleSignin module not found. Check if you are running in Expo Go.");
  }
}

type Method = "email" | "google" | "apple";

const CANCELLED = ["ERR_REQUEST_CANCELED", "SIGN_IN_CANCELLED", "12501", "-5"];

// Los errores del login con mail ya vienen traducidos y sin código.
const errorText = (e: any): string => (e?.code || !e?.message ? getAuthErrorMessage(e?.code) : e.message);

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const { theme } = useTheme();
  const { loginWithEmail, registerWithEmail, loginWithGoogle, loginWithApple, resetPassword } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const creating = mode === "register";

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState<Method | "reset" | null>(null);
  const [message, setMessage] = useState<{ text: string; good?: boolean } | null>(null);
  const lastNameRef = useRef<TextInput>(null);
  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);

  useEffect(() => {
    GoogleSignin?.configure({ webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID, offlineAccess: false });
  }, []);

  // Vuelve a donde estaba (el auto que quería guardar, por ejemplo). Si falta
  // aceptar los términos, app/_layout.tsx lo manda ahí solo.
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)"));

  const enter = async (method: Method, signIn: () => Promise<boolean | void>) => {
    if (busy) return;
    setMessage(null);
    setBusy(method);
    try {
      if ((await signIn()) === false) return; // canceló
      if (creating) Analytics.logRegistration(method);
      leave();
    } catch (e: any) {
      if (CANCELLED.includes(String(e?.code))) return;
      setMessage({ text: method === "email" ? errorText(e) : `No pudimos entrar con ${method === "google" ? "Google" : "Apple"}. Probá de nuevo o usá tu mail.` });
    } finally {
      setBusy(null);
    }
  };

  const submit = () => {
    const mail = email.trim();
    if ((creating && (!firstName.trim() || !lastName.trim())) || !mail || !password) return setMessage({ text: creating ? "Completá todos los datos para crear tu cuenta." : "Escribí tu mail y tu contraseña." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return setMessage({ text: "Revisá el mail: tiene que ser como nombre@dominio.com." });
    if (creating && password.length < 6) return setMessage({ text: "La contraseña tiene que tener 6 caracteres o más." });
    enter("email", () => (creating
      ? registerWithEmail({ firstName: firstName.trim(), lastName: lastName.trim(), email: mail, password })
      : loginWithEmail(mail, password)));
  };

  const withGoogle = () => enter("google", async () => {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const result: any = await GoogleSignin.signIn();
    if (result?.type === "cancelled") return false;
    await loginWithGoogle(result?.data?.idToken || result?.idToken);
  });

  const forgot = async () => {
    if (busy) return;
    if (!email.trim()) {
      setMessage({ text: "Escribí tu mail arriba y te mandamos cómo cambiar la contraseña." });
      emailRef.current?.focus();
      return;
    }
    setMessage(null);
    setBusy("reset");
    try {
      await resetPassword(email);
      setMessage({ good: true, text: "Te mandamos un mail para cambiar la contraseña. Si no lo ves, fijate en correo no deseado." });
    } catch (e) {
      setMessage({ text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const field = (label: string, value: string, set: (v: string) => void, props: TextInputProps & { ref?: React.Ref<TextInput> }, right?: React.ReactNode) => (
    <View style={{ gap: 6 }}>
      <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{label}</Text>
      <View style={{ minHeight: 52, flexDirection: "row", alignItems: "center", paddingLeft: 16, borderRadius: 16, borderWidth: 1, borderColor: theme.badgeBorder, backgroundColor: theme.inputBackground }}>
        <TextInput
          value={value}
          onChangeText={(v) => { set(v); setMessage(null); }}
          accessibilityLabel={label}
          placeholderTextColor={theme.textMuted}
          returnKeyType="next"
          submitBehavior="submit"
          {...props}
          style={{ flex: 1, minWidth: 0, minHeight: 52, paddingVertical: 0, paddingRight: 16, color: theme.inputText, fontFamily: "Inter_500Medium", fontSize: 16, outlineStyle: "none" } as any}
        />
        {right}
      </View>
    </View>
  );

  const social = (name: "Google" | "Apple", method: "google" | "apple", onPress: () => void) => (
    <Pressable onPress={onPress} disabled={!!busy} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, borderRadius: 16, borderWidth: 2, borderColor: theme.text, backgroundColor: theme.card, opacity: busy && busy !== method ? 0.5 : pressed ? 0.8 : 1 })}>
      {busy === method ? <ActivityIndicator color={theme.text} /> : <Ionicons name={method === "google" ? "logo-google" : "logo-apple"} size={20} color={theme.text} />}
      <Text style={{ color: theme.text, fontSize: 16, fontWeight: "800" }}>Seguir con {name}</Text>
    </Pressable>
  );

  const withApple = Platform.OS === "ios" && !Platform.isPad;

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16) + 12, gap: 16 }}
      >
        <View style={{ gap: 10 }}>
          <Image source={require("@/assets/images/matchcars_auto.png")} style={{ width: 84, height: 30 }} contentFit="contain" />
          <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>
            {creating ? "Creá tu " : "Entrá a "}<Text style={{ color: theme.accent }}>{creating ? "cuenta" : "MatchCars"}</Text>
          </Text>
          <Text style={{ color: theme.textMuted, fontSize: 16, lineHeight: 23 }}>{creating ? "Es gratis: guardás autos, hablás con vendedores y publicás el tuyo." : "Tus autos guardados y tus mensajes te están esperando."}</Text>
        </View>

        {creating && Platform.OS === "web" ? <DownloadAppBanner message="Descargá la App para registrarte" /> : (
          <>
            <View style={{ ...cardElevation, backgroundColor: theme.card, borderRadius: 24, padding: 18, gap: 14 }}>
              {creating && field("Nombre", firstName, setFirstName, { autoComplete: "given-name", textContentType: "givenName", autoCapitalize: "words", onSubmitEditing: () => lastNameRef.current?.focus() })}
              {creating && field("Apellido", lastName, setLastName, { ref: lastNameRef, autoComplete: "family-name", textContentType: "familyName", autoCapitalize: "words", onSubmitEditing: () => emailRef.current?.focus() })}
              {field("Mail", email, setEmail, { ref: emailRef, placeholder: "nombre@mail.com", keyboardType: "email-address", autoCapitalize: "none", autoCorrect: false, autoComplete: "email", textContentType: "username", onSubmitEditing: () => passwordRef.current?.focus() })}
              {field("Contraseña", password, setPassword, { ref: passwordRef, placeholder: creating ? "6 caracteres o más" : undefined, secureTextEntry: !showPassword, autoCapitalize: "none", autoCorrect: false, autoComplete: creating ? "new-password" : "current-password", textContentType: creating ? "newPassword" : "password", returnKeyType: "done", submitBehavior: "blurAndSubmit", onSubmitEditing: submit },
                <Pressable onPress={() => setShowPassword((v) => !v)} accessibilityRole="button" accessibilityLabel={showPassword ? "Ocultar la contraseña" : "Mostrar la contraseña"} style={{ width: 52, height: 52, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name={showPassword ? "eye-off-outline" : "eye-outline"} size={22} color={theme.textMuted} />
                </Pressable>
              )}
              {message && (
                <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ flexDirection: "row", gap: 8 }}>
                  <Ionicons name={message.good ? "checkmark-circle" : "alert-circle"} size={20} color={message.good ? theme.goodText : theme.error} />
                  <Text style={{ flex: 1, color: message.good ? theme.goodText : theme.error, fontSize: 15, lineHeight: 21, fontWeight: "600" }}>{message.text}</Text>
                </View>
              )}
              <Pressable onPress={submit} disabled={!!busy} accessibilityRole="button" accessibilityState={{ busy: busy === "email" }} style={({ pressed }) => ({ minHeight: 54, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: theme.buttonBackground, opacity: busy && busy !== "email" ? 0.5 : pressed ? 0.8 : 1 })}>
                {busy === "email" ? <ActivityIndicator color={theme.buttonText} /> : <Text style={{ color: theme.buttonText, fontSize: 17, fontWeight: "800" }}>{creating ? "Crear mi cuenta" : "Entrar"}</Text>}
              </Pressable>
              {!creating && (
                <Pressable onPress={forgot} disabled={!!busy} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 44, marginVertical: -4, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 })}>
                  <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{busy === "reset" ? "Mandando el mail…" : "Me olvidé la contraseña"}</Text>
                </Pressable>
              )}
            </View>

            {(!!GoogleSignin || withApple) && (
              <>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <View style={{ flex: 1, height: 1, backgroundColor: theme.badgeBorder }} />
                  <Text style={{ color: theme.textMuted, fontSize: 15 }}>o más rápido</Text>
                  <View style={{ flex: 1, height: 1, backgroundColor: theme.badgeBorder }} />
                </View>
                {withApple && social("Apple", "apple", () => enter("apple", loginWithApple))}
                {!!GoogleSignin && social("Google", "google", withGoogle)}
              </>
            )}
          </>
        )}

        {/* replace: así "volver" siempre lleva a donde estaba antes de entrar */}
        <Pressable onPress={() => router.replace(creating ? "/login" : "/register")} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 48, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 })}>
          <Text style={{ color: theme.textMuted, fontSize: 16 }}>{creating ? "¿Ya tenés cuenta? " : "¿No tenés cuenta? "}<Text style={{ color: theme.accent, fontWeight: "800" }}>{creating ? "Entrá" : "Creala gratis"}</Text></Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}
