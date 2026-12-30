import { CustomAlert } from "@/components/CustomAlert";
import { Header } from "@/components/Header";
import { LoginPrompt } from "@/components/ui/EmptyState";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { SwitchTrack } from "@/components/ui/SwitchTrack";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { useDebounce } from "@/hooks/useDebounce";
import { Analytics } from "@/lib/analytics";
import { db, storage } from "@/lib/firebase";
import { logger } from "@/lib/logger";
import { canUseWatermark } from "@/lib/planChecks";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import { useRouter } from "expo-router";
import { collection, doc, getDocs, limit, query, updateDoc, where } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View, type TextInputProps } from "react-native";
import { Text } from "@/components/ui/Text";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

let MapView: any = null;
let Marker: any = null;

if (Platform.OS !== 'web') {
    try {
        const Maps = require("react-native-maps");
        MapView = Maps.default;
        Marker = Maps.Marker;
    } catch (e) {
        logger.log("Maps module not found", e);
    }
}

// Dummy type for web
type Region = {
    latitude: number;
    longitude: number;
    latitudeDelta: number;
    longitudeDelta: number;
};

// Los campos se llenan una sola vez con el perfil: abrir antes de tenerlo dejaría
// todo vacío y, al guardar, se borrarían los datos.
export default function EditProfileScreen() {
  const { theme } = useTheme();
  const { user, profile } = useAuth();
  if (user && profile) return <EditProfileForm />;
  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions />
      {user ? <ActivityIndicator color={theme.accent} style={{ flex: 1 }} /> : <LoginPrompt icon="person-outline" title="Tu perfil" text="Iniciá sesión para editar tus datos." />}
    </SafeAreaView>
  );
}

function EditProfileForm() {
  const { theme } = useTheme();
  const { user, profile } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();

  const isDealer = profile?.plan && profile.plan.includes("pro_dealer");
  const canWatermark = canUseWatermark(profile?.plan || "free");

  const [firstName, setFirstName] = useState(profile?.firstName || "");
  const [lastName, setLastName] = useState(profile?.lastName || "");
  
  // Dealer Fields
  const [description, setDescription] = useState((profile as any)?.description || "");
  const [agencyName, setAgencyName] = useState(profile?.agencyName || "");

  // Vidriera Digital: friendly link (slug) + embeddable widget snippet
  const [slug, setSlug] = useState(profile?.slug || "");
  const [slugTouched, setSlugTouched] = useState(!!profile?.slug);
  const [slugCheck, setSlugCheck] = useState<"idle" | "checking" | "available" | "taken" | "invalid">("idle");
  const [embedCopied, setEmbedCopied] = useState(false);
  const debouncedSlug = useDebounce(slug, 500);

  const [businessAddress, setBusinessAddress] = useState(profile?.businessAddress || "");
  const [businessCoordinates, setBusinessCoordinates] = useState<{latitude: number, longitude: number} | null>(profile?.businessCoordinates || null);
  const [businessHours, setBusinessHours] = useState(profile?.businessHours || "");
  const [website, setWebsite] = useState(profile?.website || "");
  const [instagram, setInstagram] = useState(profile?.instagram || "");
  const [whatsapp, setWhatsapp] = useState(profile?.whatsapp || "");
  
  const [bannerUrl, setBannerUrl] = useState(profile?.bannerUrl || "");
  const [bannerUploading, setBannerUploading] = useState(false);
  const [locating, setLocating] = useState(false);

  // Logo / marca de agua (planes pagos)
  const [logoUrl, setLogoUrl] = useState(profile?.logoUrl || "");
  const [logoUploading, setLogoUploading] = useState(false);
  const [watermarkEnabled, setWatermarkEnabled] = useState(profile?.watermarkEnabled || false);

  // Extended dealer fields
  const [phone, setPhone] = useState(profile?.phone || "");
  const [notifSearchAlerts, setNotifSearchAlerts] = useState((profile as any)?.notifPrefs?.searchAlerts !== false);
  const [notifSellerTips, setNotifSellerTips] = useState((profile as any)?.notifPrefs?.sellerTips !== false);
  const [foundedYear, setFoundedYear] = useState(
    profile?.foundedYear ? String(profile.foundedYear) : ""
  );
  const [brandSpecialties, setBrandSpecialties] = useState<string[]>(
    profile?.brandSpecialties || []
  );
  const [showroomGallery, setShowroomGallery] = useState<string[]>(
    profile?.showroomGallery || []
  );
  const [galleryUploading, setGalleryUploading] = useState(false);

  // Address Autocomplete
  const [suggestions, setSuggestions] = useState<Location.LocationGeocodedAddress[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [typingTimeout, setTypingTimeout] = useState<any>(null);
  const [isSearching, setIsSearching] = useState(false);

  // Map State
  const [mapVisible, setMapVisible] = useState(false);
  const [mapRegion, setMapRegion] = useState<Region>({
      latitude: profile?.businessCoordinates?.latitude || -34.603722,
      longitude: profile?.businessCoordinates?.longitude || -58.381592,
      latitudeDelta: 0.05,
      longitudeDelta: 0.05,
  });

  const [mapFailed, setMapFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  const snapshot = JSON.stringify([firstName, lastName, description, agencyName, slugTouched && slug, businessAddress, businessCoordinates, businessHours, website, instagram, whatsapp, bannerUrl, logoUrl, watermarkEnabled, phone, notifSearchAlerts, notifSellerTips, foundedYear, brandSpecialties, showroomGallery]);
  const [initial] = useState(snapshot);
  const dirty = snapshot !== initial;
  const [alertConfig, setAlertConfig] = useState({
    visible: false,
    title: "",
    message: "",
    type: "info" as "success" | "error" | "info" | "warning",
    onClose: () => {},
    options: undefined as undefined | Array<{ text: string, onPress?: () => void, style?: "default" | "cancel" | "destructive" }>
  });

  const showAlert = (title: string, message: string, type: "success" | "error" | "info" | "warning" = "info", onClose = () => {}, options?: any[]) => {
    setAlertConfig({
      visible: true,
      title,
      message,
      type,
      onClose: () => {
        setAlertConfig((prev) => ({ ...prev, visible: false }));
        onClose();
      },
      options
    });
  };

  const leave = () => {
    if (!dirty) return router.back();
    const close = () => setAlertConfig((prev) => ({ ...prev, visible: false }));
    showAlert("¿Salís sin guardar?", "Se pierden los cambios que hiciste.", "warning", undefined, [
      { text: "Seguir editando", onPress: close },
      { text: "Salir sin guardar", style: "cancel", onPress: () => { close(); router.back(); } },
    ]);
  };

  const SLUG_REGEX = /^[a-z0-9]+(-[a-z0-9]+)*$/;

  const slugify = (input: string) =>
    input
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 40);

  // Suggest a slug from the agency name until the dealer types their own.
  useEffect(() => {
    if (!isDealer || slugTouched || !agencyName) return;
    setSlug(slugify(agencyName));
  }, [agencyName, isDealer, slugTouched]);

  // Check slug format + uniqueness (client-side only — see plan notes on the accepted race-condition tradeoff).
  useEffect(() => {
    if (!isDealer) return;
    if (!debouncedSlug) {
      setSlugCheck("idle");
      return;
    }
    if (debouncedSlug.length < 3 || !SLUG_REGEX.test(debouncedSlug)) {
      setSlugCheck("invalid");
      return;
    }
    if (debouncedSlug === profile?.slug) {
      setSlugCheck("available");
      return;
    }
    let cancelled = false;
    setSlugCheck("checking");
    (async () => {
      try {
        const snap = await getDocs(
          query(collection(db, "users"), where("slug", "==", debouncedSlug), limit(1))
        );
        if (cancelled) return;
        const takenByOther = !snap.empty && snap.docs[0].id !== user?.uid;
        setSlugCheck(takenByOther ? "taken" : "available");
      } catch {
        if (!cancelled) setSlugCheck("idle");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [debouncedSlug, isDealer, profile?.slug, user?.uid]);

  const embedSnippet = `<iframe src="https://matchcars.app/embed/${slug || user?.uid || ""}" width="100%" height="480" style="border:0;border-radius:12px;" loading="lazy"></iframe>`;

  const handleCopyEmbed = async () => {
    if (Platform.OS !== "web") return;
    try {
      await (navigator as any).clipboard.writeText(embedSnippet);
      setEmbedCopied(true);
      if (user?.uid) Analytics.logShare("embed_copy", user.uid);
      setTimeout(() => setEmbedCopied(false), 2200);
    } catch {}
  };

  const formatAddress = (addr: Location.LocationGeocodedAddress) => {
      const street = addr.street || addr.name || "";
      const number = addr.streetNumber || "";
      const city = addr.city || addr.subregion || "";
      const region = addr.region || "";
      const country = addr.country || "";
      
      let parts = [];
      if (street) parts.push(`${street} ${number}`.trim());
      if (city) parts.push(city);
      if (region) parts.push(region);
      if (parts.length < 2 && country) parts.push(country);
      
      return parts.join(", ");
  };

  const handleAddressChange = (text: string) => {
    setBusinessAddress(text);
    setIsSearching(true);
    
    if (typingTimeout) clearTimeout(typingTimeout);

    if (text.length > 3) {
        const timeout = setTimeout(async () => {
            try {
                const results = await Location.geocodeAsync(text);
                const detailedSuggestions: Location.LocationGeocodedAddress[] = [];
                
                if (results.length > 0) {
                     for (let i = 0; i < Math.min(results.length, 5); i++) {
                         const reverse = await Location.reverseGeocodeAsync({
                             latitude: results[i].latitude,
                             longitude: results[i].longitude
                         });
                         if (reverse.length > 0) {
                             detailedSuggestions.push({ ...reverse[0], ...results[i] } as any);
                         }
                     }
                }
                setSuggestions(detailedSuggestions);
                setShowSuggestions(true);
            } catch (e) {
                logger.log("Geocode error", e);
                setSuggestions([]);
            } finally {
                setIsSearching(false);
            }
        }, 800); 
        setTypingTimeout(timeout);
    } else {
        setSuggestions([]);
        setShowSuggestions(false);
        setIsSearching(false);
    }
  };

  const handleSelectSuggestion = (suggestion: any) => {
      const formatted = formatAddress(suggestion);
      setBusinessAddress(formatted);
      setShowSuggestions(false);
      
      // Update coordinates
      if (suggestion.latitude && suggestion.longitude) {
          const newCoords = { latitude: suggestion.latitude, longitude: suggestion.longitude };
          setBusinessCoordinates(newCoords);
          setMapRegion({
              ...newCoords,
              latitudeDelta: 0.005,
              longitudeDelta: 0.005
          });
      }
  };

  const handleSave = async () => {
    if (!user) return;

    if (isDealer && slug && (slugCheck === "taken" || slugCheck === "invalid" || slugCheck === "checking")) {
      showAlert(
        "Link no disponible",
        "Elegí un link válido y disponible antes de guardar, o dejá el campo vacío.",
        "warning"
      );
      return;
    }

    setLoading(true);
    try {
      const updateData: any = {
        firstName,
        lastName,
        description,
        whatsapp,
        phone,
        "notifPrefs.searchAlerts": notifSearchAlerts,
        "notifPrefs.sellerTips": notifSellerTips,
      };

      if (isDealer) {
        updateData.agencyName = agencyName;
        updateData.slug = slug || null;
        updateData.businessAddress = businessAddress;
        updateData.businessCoordinates = businessCoordinates;
        updateData.businessHours = businessHours;
        updateData.website = website;
        updateData.instagram = instagram;
        updateData.bannerUrl = bannerUrl;
        updateData.foundedYear = foundedYear ? Number(foundedYear) : null;
        updateData.brandSpecialties = brandSpecialties;
        updateData.showroomGallery = showroomGallery;
      }

      if (canWatermark) {
        updateData.logoUrl = logoUrl;
        updateData.watermarkEnabled = watermarkEnabled;
      }

      await updateDoc(doc(db, "users", user.uid), updateData);
      // await refreshProfile(); // Context updates automatically via onSnapshot
      showAlert("Listo", "Guardamos tus cambios.", "success", () => router.back());
    } catch (e) {
      console.error("Error updating profile", e);
      showAlert("No se pudo guardar", "Revisá la conexión y probá de nuevo.", "error");
    } finally {
      setLoading(false);
    }
  };

  const handleOpenMap = async () => {
      if (businessCoordinates) {
          setMapRegion({ ...businessCoordinates, latitudeDelta: 0.005, longitudeDelta: 0.005 });
      } else if ((await Location.requestForegroundPermissionsAsync()).status === 'granted') {
          try {
              const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
              setMapRegion({
                  latitude: location.coords.latitude,
                  longitude: location.coords.longitude,
                  latitudeDelta: 0.005,
                  longitudeDelta: 0.005,
              });
          } catch (e) {
              logger.log("Could not get current location for map", e);
          }
      }
      setMapFailed(false);
      setMapVisible(true);
  };

  const handleMapConfirm = async () => {
      setLocating(true);
      setMapFailed(false);
      try {
          const reverse = await Location.reverseGeocodeAsync({
              latitude: mapRegion.latitude,
              longitude: mapRegion.longitude
          });

          if (reverse.length > 0) {
              const formatted = formatAddress(reverse[0]);
              setBusinessAddress(formatted);
              setBusinessCoordinates({ latitude: mapRegion.latitude, longitude: mapRegion.longitude });
              setMapVisible(false);
              
              // Clear any existing suggestions or search state
              setSuggestions([]);
              setShowSuggestions(false);
              setIsSearching(false);
              if (typingTimeout) clearTimeout(typingTimeout);
          } else {
              setMapFailed(true);
          }
      } catch (e) {
          console.error("Map Reverse Geocode Error:", e);
          setMapFailed(true);
      } finally {
          setLocating(false);
      }
  };

  const pickBanner = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [3, 1], // Wide aspect ratio for banner
        quality: 0.7,
      });

      if (!result.canceled && result.assets[0].uri) {
        setBannerUploading(true);
        const uri = result.assets[0].uri;
        
        // Resize
        const manipulated = await ImageManipulator.manipulateAsync(
            uri,
            [{ resize: { width: 1200 } }],
            { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG }
        );

        const blob: Blob = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.onload = function () {
            resolve(xhr.response);
          };
          xhr.onerror = function (e) {
            reject(new TypeError("Network request failed"));
          };
          xhr.responseType = "blob";
          xhr.open("GET", manipulated.uri, true);
          xhr.send(null);
        });

        const storageRef = ref(storage, `banners/${user?.uid}_${Date.now()}.jpg`);
        await uploadBytes(storageRef, blob);
        const url = await getDownloadURL(storageRef);
        setBannerUrl(url);
      }
    } catch (e) {
      console.error(e);
      showAlert("Error", "No se pudo subir el banner.", "error");
    } finally {
      setBannerUploading(false);
    }
  };

  const pickLogo = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 1,
      });

      if (!result.canceled && result.assets[0].uri) {
        setLogoUploading(true);
        const uri = result.assets[0].uri;

        // PNG para preservar transparencia si el logo la tiene
        const manipulated = await ImageManipulator.manipulateAsync(
            uri,
            [{ resize: { width: 500 } }],
            { format: ImageManipulator.SaveFormat.PNG }
        );

        const blob: Blob = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.onload = function () {
            resolve(xhr.response);
          };
          xhr.onerror = function (e) {
            reject(new TypeError("Network request failed"));
          };
          xhr.responseType = "blob";
          xhr.open("GET", manipulated.uri, true);
          xhr.send(null);
        });

        const storageRef = ref(storage, `logos/${user?.uid}_${Date.now()}.png`);
        await uploadBytes(storageRef, blob);
        const url = await getDownloadURL(storageRef);
        setLogoUrl(url);
      }
    } catch (e) {
      console.error(e);
      showAlert("Error", "No se pudo subir el logo.", "error");
    } finally {
      setLogoUploading(false);
    }
  };

  const addGalleryImage = async () => {
    if (showroomGallery.length >= 6) {
      showAlert("Límite alcanzado", "Podés subir hasta 6 fotos del local.", "info");
      return;
    }
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.7,
      });
      if (!result.canceled && result.assets[0].uri) {
        setGalleryUploading(true);
        const uri = result.assets[0].uri;
        const manipulated = await ImageManipulator.manipulateAsync(
          uri,
          [{ resize: { width: 900 } }],
          { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG }
        );
        const blob: Blob = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.onload = () => resolve(xhr.response);
          xhr.onerror = () => reject(new TypeError("Network request failed"));
          xhr.responseType = "blob";
          xhr.open("GET", manipulated.uri, true);
          xhr.send(null);
        });
        const storageRef = ref(storage, `showroom_gallery/${user?.uid}_${Date.now()}.jpg`);
        await uploadBytes(storageRef, blob);
        const url = await getDownloadURL(storageRef);
        setShowroomGallery((prev) => [...prev, url]);
      }
    } catch (e) {
      showAlert("Error", "No se pudo subir la foto.", "error");
    } finally {
      setGalleryUploading(false);
    }
  };

  const removeGalleryImage = (index: number) => {
    setShowroomGallery((prev) => prev.filter((_, i) => i !== index));
  };

  const BRANDS = [
    "Toyota", "Volkswagen", "Chevrolet", "Ford", "Renault", "Fiat", "Peugeot",
    "Citroën", "Honda", "Nissan", "Hyundai", "Kia", "Suzuki", "Jeep", "RAM",
    "BMW", "Mercedes-Benz", "Audi", "Volvo", "Land Rover", "Lexus", "Mazda",
    "Mitsubishi", "Subaru", "Chery", "BYD", "MG", "Dodge",
  ];

  const toggleBrand = (brand: string) => {
    setBrandSpecialties((prev) =>
      prev.includes(brand) ? prev.filter((b) => b !== brand) : [...prev, brand]
    );
  };

  const card = [cardElevation, { backgroundColor: theme.card, borderRadius: 24, padding: 18, gap: 14 }];
  const accent = { color: theme.accent, fontWeight: "800" as const };
  const inputBox = { minHeight: 50, borderRadius: 14, paddingHorizontal: 14, backgroundColor: theme.inputBackground };
  const inputText = { fontFamily: "Inter_500Medium", fontSize: 16, color: theme.inputText };
  const hint = { color: theme.textMuted, fontSize: 13, lineHeight: 18 };
  const cardTitle = (text: string) => <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800", letterSpacing: -0.6 }}>{text}</Text>;
  const label = (text: string) => <Text style={{ color: theme.textMuted, fontSize: 14, fontWeight: "600" }}>{text}</Text>;

  const field = (name: string, value: string, onChangeText: (t: string) => void, props: TextInputProps & { prefix?: string; note?: string } = {}) => {
    const { prefix, note, ...input } = props;
    return (
      <View style={{ gap: 6 }}>
        {label(name)}
        <View style={[inputBox, { flexDirection: "row", alignItems: "center" }]}>
          {!!prefix && <Text style={{ color: theme.textMuted, fontSize: 15 }}>{prefix}</Text>}
          <TextInput value={value} onChangeText={onChangeText} accessibilityLabel={name} placeholderTextColor={theme.textMuted} returnKeyType="done" {...input} style={[inputText, { flex: 1, minWidth: 0, minHeight: 50, paddingVertical: 0, paddingHorizontal: 0 }]} />
        </View>
        {!!note && <Text style={hint}>{note}</Text>}
      </View>
    );
  };

  const switchRow = (title: string, text: string, on: boolean, set: (v: boolean) => void, opts: { disabled?: boolean; last?: boolean } = {}) => (
    <Pressable
      onPress={() => set(!on)}
      disabled={opts.disabled}
      accessibilityRole="switch"
      accessibilityLabel={`${title}. ${text}`}
      accessibilityState={{ checked: on, disabled: !!opts.disabled }}
      style={({ pressed }) => ({ minHeight: 58, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 14, borderBottomWidth: opts.last ? 0 : 1, borderBottomColor: theme.border, opacity: opts.disabled ? 0.5 : pressed ? 0.6 : 1 })}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{title}</Text>
        <Text style={hint}>{text}</Text>
      </View>
      <SwitchTrack on={on} />
    </Pressable>
  );

  const button = (text: string, onPress: () => void, opts: { icon?: keyof typeof Ionicons.glyphMap; secondary?: boolean; busy?: boolean; disabled?: boolean } = {}) => (
    <Pressable
      onPress={onPress}
      disabled={opts.busy || opts.disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!(opts.busy || opts.disabled), busy: !!opts.busy }}
      style={({ pressed }) => ({ minHeight: opts.secondary ? 48 : 54, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 14, borderRadius: 16, backgroundColor: opts.secondary ? theme.card : theme.buttonBackground, borderWidth: opts.secondary ? 2 : 0, borderColor: theme.text, opacity: opts.busy || opts.disabled ? 0.5 : pressed ? 0.8 : 1 })}
    >
      {opts.busy
        ? <ActivityIndicator color={opts.secondary ? theme.text : theme.buttonText} />
        : <>
            {opts.icon && <Ionicons name={opts.icon} size={20} color={opts.secondary ? theme.text : theme.buttonText} />}
            <Text style={{ color: opts.secondary ? theme.text : theme.buttonText, fontSize: opts.secondary ? 16 : 18, fontWeight: "800", letterSpacing: -0.3 }}>{text}</Text>
          </>}
    </Pressable>
  );

  const uploadingCover = (
    <View style={{ ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(17,24,39,0.55)" }}>
      <ActivityIndicator color="#FFFFFF" />
    </View>
  );
  const uploading = bannerUploading || logoUploading || galleryUploading;
  const slugMessage = { idle: "", checking: "Fijándonos si está libre…", available: "Está libre", taken: "Ya lo usa otra agencia", invalid: "Usá letras, números y guiones (3 como mínimo)" }[slugCheck];
  const tile = Math.floor((Math.min(windowWidth, 560) - 32 - 36 - 20) / 3);

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <Header showBack transparent hideRightOptions onBackPress={leave} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1 }}>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", padding: 16, paddingTop: 0, paddingBottom: 28, gap: 14 }}>
          <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>
            {isDealer ? <>Editá <Text style={accent}>tu agencia</Text>.</> : <>Editá <Text style={accent}>tu perfil</Text>.</>}
          </Text>

          {isDealer && (
            <View style={card}>
              {cardTitle("Tu agencia")}
              <View style={{ gap: 6 }}>
                {label("Foto de portada")}
                <Pressable onPress={pickBanner} disabled={bannerUploading} accessibilityRole="button" accessibilityLabel={bannerUrl ? "Cambiar la foto de portada" : "Subir una foto de portada"} style={{ aspectRatio: 3, borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.inputBackground, borderWidth: bannerUrl ? 0 : 1, borderColor: theme.badgeBorder }}>
                  {bannerUrl ? <Image source={{ uri: bannerUrl }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : (
                    <>
                      <Ionicons name="image-outline" size={26} color={theme.textMuted} />
                      <Text style={{ color: theme.textMuted, fontSize: 14, fontWeight: "600" }}>Subir una foto ancha</Text>
                    </>
                  )}
                  {bannerUploading && uploadingCover}
                </Pressable>
              </View>
              {field("Nombre de la agencia", agencyName, setAgencyName, { placeholder: "Ej: Automotores Pilar" })}
              <View style={{ gap: 6 }}>
                {field("Tu link", slug, (v) => { setSlugTouched(true); setSlug(slugify(v)); }, { prefix: "matchcars.app/agencia/", placeholder: "mi-agencia", autoCapitalize: "none", autoCorrect: false })}
                {!!slug && !!slugMessage && (
                  <Text accessibilityLiveRegion="polite" style={{ fontSize: 14, fontWeight: "700", color: slugCheck === "available" ? theme.goodText : slugCheck === "checking" ? theme.textMuted : theme.error }}>{slugMessage}</Text>
                )}
              </View>
              {field("Horarios de atención", businessHours, setBusinessHours, { placeholder: "Lun a vie de 9 a 18" })}
              {field("Año de fundación", foundedYear, (v) => setFoundedYear(v.replace(/\D/g, "").slice(0, 4)), { placeholder: "2005", keyboardType: "number-pad", inputAccessoryViewButtonLabel: "Listo" })}
            </View>
          )}

          <View style={card}>
            {cardTitle("Sobre vos")}
            {field("Nombre", firstName, setFirstName, { autoComplete: "given-name", textContentType: "givenName" })}
            {field("Apellido", lastName, setLastName, { autoComplete: "family-name", textContentType: "familyName" })}
            <View style={{ gap: 6 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                {label("Presentación")}
                <Text style={hint}>{description.length} de 300</Text>
              </View>
              <TextInput value={description} onChangeText={setDescription} accessibilityLabel="Presentación" placeholder="Contá algo sobre vos o tu experiencia vendiendo autos" placeholderTextColor={theme.textMuted} multiline submitBehavior="blurAndSubmit" returnKeyType="done" maxLength={300} style={[inputBox, inputText, { minHeight: 100, paddingVertical: 12, lineHeight: 22, textAlignVertical: "top" }]} />
            </View>
          </View>

          <View style={card}>
            {cardTitle("Contacto")}
            {field("WhatsApp", whatsapp, setWhatsapp, { placeholder: "+54 9 11…", keyboardType: "phone-pad", inputAccessoryViewButtonLabel: "Listo", note: "Los compradores te van a poder escribir directo, incluso desde la web y sin cuenta." })}
            {field("Teléfono", phone, setPhone, { placeholder: "+54 11…", keyboardType: "phone-pad", inputAccessoryViewButtonLabel: "Listo" })}
            {isDealer && field("Instagram", instagram, (v) => setInstagram(v.replace(/^@/, "")), { prefix: "@", placeholder: "usuario", autoCapitalize: "none", autoCorrect: false })}
            {isDealer && field("Sitio web", website, setWebsite, { placeholder: "https://miagencia.com", autoCapitalize: "none", autoCorrect: false, keyboardType: "url" })}
          </View>

          {isDealer && (
            <View style={card}>
              {cardTitle("Dónde está tu local")}
              {field("Dirección", businessAddress, handleAddressChange, { placeholder: "Av. Libertador 1234, CABA", autoCorrect: false })}
              {isSearching && <Text style={hint}>Buscando la dirección…</Text>}
              {showSuggestions && !isSearching && (
                suggestions.length > 0 ? (
                  <View>
                    {suggestions.map((item, i) => (
                      <Pressable key={i} onPress={() => handleSelectSuggestion(item)} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 48, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 10, borderBottomWidth: 1, borderBottomColor: theme.border, opacity: pressed ? 0.6 : 1 })}>
                        <Ionicons name="location-outline" size={20} color={theme.accent} />
                        <Text style={{ flex: 1, color: theme.text, fontSize: 15 }}>{formatAddress(item)}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : <Text style={hint}>No encontramos esa dirección. Marcala en el mapa.</Text>
              )}
              {!!businessCoordinates && Platform.OS !== "web" && !!MapView && (
                <View pointerEvents="none" style={{ height: 150, borderRadius: 16, overflow: "hidden" }}>
                  <MapView style={{ flex: 1 }} region={{ ...businessCoordinates, latitudeDelta: 0.005, longitudeDelta: 0.005 }} scrollEnabled={false} zoomEnabled={false} pitchEnabled={false} rotateEnabled={false}>
                    <Marker coordinate={businessCoordinates} />
                  </MapView>
                </View>
              )}
              {Platform.OS !== "web" && button(businessCoordinates ? "Corregir en el mapa" : "Marcar en el mapa", handleOpenMap, { icon: "map-outline", secondary: true })}
            </View>
          )}

          {isDealer && (
            <View style={card}>
              <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" }}>
                {cardTitle("Fotos del local")}
                <Text style={{ color: theme.textMuted, fontSize: 15, fontWeight: "700" }}>{showroomGallery.length} de 6</Text>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                {showroomGallery.map((uri, i) => (
                  <View key={uri} style={{ width: tile, height: Math.round(tile * 0.75), borderRadius: 14, overflow: "hidden", backgroundColor: theme.inputBackground }}>
                    <Image source={{ uri }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
                    <Pressable onPress={() => removeGalleryImage(i)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Sacar la foto ${i + 1}`} style={{ position: "absolute", top: 4, right: 4, width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(17,24,39,0.75)" }}>
                      <Ionicons name="close" size={18} color="#FFFFFF" />
                    </Pressable>
                  </View>
                ))}
                {showroomGallery.length < 6 && (
                  <Pressable onPress={addGalleryImage} disabled={galleryUploading} accessibilityRole="button" accessibilityLabel="Agregar una foto del local" style={{ width: tile, height: Math.round(tile * 0.75), borderRadius: 14, borderWidth: 2, borderStyle: "dashed", borderColor: theme.accent, alignItems: "center", justifyContent: "center" }}>
                    {galleryUploading ? <ActivityIndicator color={theme.accent} /> : <Ionicons name="add" size={28} color={theme.accent} />}
                  </Pressable>
                )}
              </View>
            </View>
          )}

          {isDealer && (
            <View style={card}>
              {cardTitle("Marcas que más trabajás")}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {BRANDS.map((brand) => {
                  const on = brandSpecialties.includes(brand);
                  return (
                    <Pressable key={brand} onPress={() => toggleBrand(brand)} accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderRadius: 99, borderWidth: 1, borderColor: on ? theme.ink : theme.badgeBorder, backgroundColor: on ? theme.ink : theme.inputBackground }}>
                      <Text style={{ color: on ? "#FFFFFF" : theme.text, fontSize: 15, fontWeight: "600" }}>{brand}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {canWatermark && (
            <View style={[card, { paddingBottom: 6 }]}>
              {cardTitle("Tu logo en las fotos")}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                <Pressable onPress={pickLogo} disabled={logoUploading} accessibilityRole="button" accessibilityLabel={logoUrl ? "Cambiar el logo" : "Subir el logo"} style={{ width: 88, height: 88, borderRadius: 18, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: theme.inputBackground, borderWidth: logoUrl ? 0 : 1, borderColor: theme.badgeBorder }}>
                  {logoUrl ? <Image source={{ uri: logoUrl }} style={{ width: "100%", height: "100%" }} contentFit="contain" /> : <Ionicons name="image-outline" size={26} color={theme.textMuted} />}
                  {logoUploading && uploadingCover}
                </Pressable>
                <Text style={[hint, { flex: 1, fontSize: 14, lineHeight: 20 }]}>{logoUrl ? "Tocá el logo para cambiarlo." : "Subí tu logo para que aparezca en las fotos de tus autos."}</Text>
              </View>
              {switchRow("Mostrar el logo", "Se agrega solo sobre las fotos de tus autos.", watermarkEnabled, setWatermarkEnabled, { disabled: !logoUrl, last: true })}
            </View>
          )}

          <View style={[card, { paddingBottom: 4, gap: 4 }]}>
            {cardTitle("Avisos")}
            {switchRow("Autos nuevos que buscás", "Cuando se publica un auto que coincide con una alerta tuya.", notifSearchAlerts, setNotifSearchAlerts)}
            {switchRow("Consejos para vender", "Sobre el precio, las fotos y los autos que no reciben consultas.", notifSellerTips, setNotifSellerTips, { last: true })}
          </View>

          {isDealer && Platform.OS === "web" && (
            <View style={card}>
              {cardTitle("Tus autos en tu propia web")}
              <Text style={hint}>Pegá este código en tu sitio y se ven tus autos siempre al día.</Text>
              <Text selectable style={{ padding: 12, borderRadius: 14, backgroundColor: theme.inputBackground, color: theme.textMuted, fontSize: 13 }}>{embedSnippet}</Text>
              {button(embedCopied ? "¡Copiado!" : "Copiar el código", handleCopyEmbed, { icon: embedCopied ? "checkmark" : "copy-outline", secondary: true })}
            </View>
          )}
        </ScrollView>
        <View style={{ backgroundColor: theme.card, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 12, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 12) }}>
          <View style={{ width: "100%", maxWidth: 528, alignSelf: "center" }}>
            {button(uploading ? "Subiendo la foto…" : "Guardar", handleSave, { busy: loading, disabled: uploading || !dirty })}
          </View>
        </View>
      </KeyboardAvoidingView>

      <CustomAlert visible={alertConfig.visible} title={alertConfig.title} message={alertConfig.message} type={alertConfig.type} onClose={alertConfig.onClose} options={alertConfig.options} />

      <Modal visible={mapVisible} animationType="slide" onRequestClose={() => setMapVisible(false)}>
        <View style={{ flex: 1, backgroundColor: theme.background }}>
          {!!MapView && <MapView style={{ flex: 1 }} region={mapRegion} onRegionChangeComplete={setMapRegion} showsUserLocation showsMyLocationButton />}
          <View pointerEvents="none" style={{ position: "absolute", top: "50%", left: "50%", marginLeft: -24, marginTop: -48 }}>
            <Ionicons name="location" size={48} color={theme.accent} />
          </View>
          <View style={{ position: "absolute", top: insets.top + 10, left: 16, right: 16, flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Pressable onPress={() => setMapVisible(false)} accessibilityRole="button" accessibilityLabel="Cerrar el mapa" style={[cardElevation, { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: theme.card }]}>
              <Ionicons name="close" size={24} color={theme.text} />
            </Pressable>
            <View style={{ flexShrink: 1, paddingHorizontal: 16, paddingVertical: 11, borderRadius: 99, backgroundColor: theme.ink }}>
              <Text accessibilityLiveRegion="polite" style={{ color: "#FFFFFF", fontSize: 15, fontWeight: "700" }}>{mapFailed ? "No pudimos leer ese punto. Probá de nuevo." : "Mové el mapa hasta tu local"}</Text>
            </View>
          </View>
          <View style={{ position: "absolute", left: 16, right: 16, bottom: Math.max(insets.bottom, 16) + 8 }}>
            {button("Es acá", handleMapConfirm, { busy: locating })}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
