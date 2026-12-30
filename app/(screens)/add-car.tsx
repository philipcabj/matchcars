// app/(screens)/add-car.tsx
import { CustomAlert } from "@/components/CustomAlert";
import { DownloadAppBanner } from "@/components/DownloadAppBanner";
import { PhotoEditor } from "@/components/PhotoEditor";
import { PriceMeter } from "@/components/car/PriceMeter";
import { SelectionModal } from "@/components/SelectionModal";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { WebDealerAddCarForm } from "@/components/WebDealerAddCarForm";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { notifyAdminNewVehicle } from "@/lib/admin-notifications";
import { Analytics } from "@/lib/analytics";
import { app, db, storage } from "@/lib/firebase";
import { logger } from "@/lib/logger";
import { analyzeMarketPrice } from "@/lib/pricing";
import { evaluateListing } from "@/lib/listingQuality";
import { money, roundPrice } from "@/lib/money";
import { takePublishPrefill, type PublishPrefill } from "@/lib/pendingPublish";
import { getPriceTag } from "@/lib/priceTag";
import { evaluateVehicleRisk } from "@/lib/riskScoring";
import { getFunctions, httpsCallable } from "firebase/functions";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ResizeMode, Video } from "expo-av";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import * as FileSystem from "expo-file-system/legacy";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { Image as ExpoImage } from "expo-image";
import { useFocusEffect, useRouter } from "expo-router";
import { SHOTS, takeGuidedPhotos } from "@/lib/cameraHandoff";
import { addDoc, arrayUnion, collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, Timestamp, where } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes, uploadBytesResumable, uploadString } from "firebase/storage";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    BackHandler,
    Image,
    Keyboard,
    KeyboardAvoidingView,
    Modal,
    Platform,
    Pressable,
    StyleSheet,
    TextInput,
    TouchableOpacity,
    useWindowDimensions,
    View
} from "react-native";
import { Text } from "@/components/ui/Text";
import { KeyboardAwareScrollView } from "react-native-keyboard-aware-scroll-view";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { CAR_MODELS_AR } from "../../config/carModelsAr";
import { BODY_TYPE_OPTIONS } from "../../config/bodyTypes";
const DEFAULT_MODELS_BY_MAKE: Record<string, string[]> = {
  Toyota: ["Corolla", "Hilux", "Yaris", "Etios"],
  Volkswagen: ["Gol", "Polo", "Virtus", "T-Cross"],
  Ford: ["Fiesta", "Focus", "Ka", "Ranger"],
  Chevrolet: ["Onix", "Cruze", "S10", "Tracker"],
  Peugeot: ["208", "308", "2008", "Partner"],
  Renault: ["Sandero", "Logan", "Kwid", "Duster"],
  Fiat: ["Argo", "Cronos", "Uno", "Toro"],
  Honda: ["Civic", "Fit", "HR-V", "City"],
  Hyundai: ["HB20", "i20", "Creta", "Tucson"],
  Nissan: ["Versa", "March", "Sentra", "Frontier"],
};

import { usePriceSuggestion } from "@/hooks/usePriceSuggestion";
import { canUploadVideo, getMaxCars, isDealerPlan } from "@/lib/planChecks";
import { CITY_OPTIONS_BY_PROVINCE, PROVINCES } from "@/config/locations";

type Picker = "brand" | "model" | "version" | "year" | "fuel" | "gearbox" | "body" | "province" | "city" | "reason";
type PhotoAsset = { uri?: string; shot?: string };

export default function AddCarScreen() {
  const router = useRouter();
  const { user, agencyId, sellerProfile, refreshTrustLevel } = useAuth();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();

  if (Platform.OS === "web" && isDealerPlan(sellerProfile?.plan || "free")) {
    return <WebDealerAddCarForm />;
  }

  if (Platform.OS === "web") {
    return (
      <SafeAreaView
        style={{
          flex: 1,
          backgroundColor: theme.background,
          alignItems: "center",
          justifyContent: "center",
          padding: 20,
        }}
      >
        <DownloadAppBanner message="Descargá la App para publicar tu auto" />
        <TouchableOpacity
          onPress={() => router.replace("/(tabs)")}
          style={{ marginTop: 20, padding: 10 }}
        >
          <Text style={{ color: theme.accent, fontSize: 16, fontWeight: "600" }}>
            Volver al inicio
          </Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  // userId = la agencia dueña si esta cuenta es un vendedor invitado (ver
  // agencyId en AuthContext) — así el auto y cualquier lead que le hagan
  // aparecen en el Portal del dueño, no "perdidos" bajo el uid personal del
  // vendedor. Para el dueño y para cuentas sin agencia, agencyId === su
  // propio uid, así que no cambia nada.
  const userId = agencyId || user?.uid || "anon";
  const isDealer = isDealerPlan(sellerProfile?.plan || "free");
  const defaultUserName =
    sellerProfile?.firstName && sellerProfile?.lastName
      ? `${sellerProfile.firstName} ${sellerProfile.lastName}`
      : user?.displayName || "Usuario";
  const userName = isDealer && sellerProfile?.agencyName ? sellerProfile.agencyName : defaultUserName;

  const [brand, setBrand] = useState("");
  const [model, setModel] = useState("");
  const [version, setVersion] = useState("");
  const [year, setYear] = useState("");
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState<"ARS" | "USD">("ARS");
  const [km, setKm] = useState("");
  const [province, setProvince] = useState("");
  const [city, setCity] = useState("");
  const [citiesList, setCitiesList] = useState<string[]>([]);

  const [valuationResult, setValuationResult] = useState<{
    conditionLabel: string; conditionScore: number; issues: string[]; priceMin: number; priceMax: number; priceRationale: string;
  } | null>(null);
  const [valuationLoading, setValuationLoading] = useState(false);

  const [coverImage, setCoverImage] = useState("");
  const [coverLocalUri, setCoverLocalUri] = useState<string>("");
  const [coverOriginalUri, setCoverOriginalUri] = useState<string>("");
  const [coverShot, setCoverShot] = useState("");
  const [coverUploading, setCoverUploading] = useState<boolean>(false);
  const [coverProgress, setCoverProgress] = useState<number>(0);

  const [videoUri, setVideoUri] = useState("");
  const [videoUploading, setVideoUploading] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);

  const [gallery, setGallery] = useState<{ localUri: string; originalUri?: string; base64?: string; url?: string; uploading: boolean; progress?: number; shot?: string }[]>([]);

  // Al volver de la cámara guiada, las fotos siguen el mismo camino que las de la galería.
  useFocusEffect(
    useCallback(() => {
      const photos = takeGuidedPhotos();
      if (photos?.length) addPhotos(photos);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [coverLocalUri, coverImage, gallery.length, userId])
  );
  const [editing, setEditing] = useState<{ type: "cover" | "gallery"; index: number } | null>(null);

  const [loading, setLoading] = useState(false);
  const [loadingAI, setLoadingAI] = useState(false);
  
  const [makesRemote, setMakesRemote] = useState<string[]>([]);
  type CarArItem = { make: string; model: string; versions?: string[] };
  const [modelsRemote, setModelsRemote] = useState<string[]>([]);
  const [versionsRemote, setVersionsRemote] = useState<string[]>([]);
  const [fuelType, setFuelType] = useState("");
  const [gearbox, setGearbox] = useState("");
  const [bodyType, setBodyType] = useState("");
  // Sin formato forzado a propósito: hay patentes viejas (ABC123) y Mercosur
  // (AB123CD) en circulación — mismo criterio que el portal
  // (components/VehicleForm.tsx). Hace falta para el boleto de
  // compraventa/recibo de seña (Módulo A, portal) — antes quedaba "A
  // completar" en esos documentos legales porque nada la pedía acá.
  const [licensePlate, setLicensePlate] = useState("");
  const [acceptsFinancing, setAcceptsFinancing] = useState(false);
  
  const [step, setStep] = useState(0);
  const [picking, setPicking] = useState<Picker | null>(null);
  const [showMissing, setShowMissing] = useState(false);
  // History fields
  const [singleOwner, setSingleOwner] = useState(false);
  const [serviceRecords, setServiceRecords] = useState(false);
  const [vtvValid, setVtvValid] = useState(false);
  const [papersUpToDate, setPapersUpToDate] = useState(false);
  const [warranty, setWarranty] = useState(false);
  const [transferibleOnline, setTransferibleOnline] = useState(false);

  const [details, setDetails] = useState("");
  
  // New fields
  const [sellingReason, setSellingReason] = useState("");
  const [negotiablePrice, setNegotiablePrice] = useState(false);
  const [immediateDelivery, setImmediateDelivery] = useState(false);
  const [acceptsTradeIn, setAcceptsTradeIn] = useState(true); // Default true based on previous logic
  const [tradeInWanted, setTradeInWanted] = useState("");
  const priceSuggestion = usePriceSuggestion(brand, model, year, currency);

  const listingQuality = useMemo(
    () =>
      evaluateListing({
        photoCount: (coverImage ? 1 : 0) + gallery.filter((g) => g.url).length,
        hasCover: !!coverImage,
        descriptionLength: details.trim().length,
        year,
        km,
        version,
        price: parseFloat(String(price).replace(/[^\d]/g, "")) || undefined,
        marketAvg: !priceSuggestion.loading && priceSuggestion.count > 0 ? (priceSuggestion.source === "reference" ? priceSuggestion.max : priceSuggestion.avg) : null,
        fuelType,
        gearbox,
      }),
    [coverImage, gallery, details, year, km, version, price, priceSuggestion.avg, priceSuggestion.max, priceSuggestion.source, priceSuggestion.count, priceSuggestion.loading, fuelType, gearbox]
  );

  // Draft System
  const DRAFT_KEY = `@add_car_draft_${user?.uid || "anon"}`;
  const isRestoring = useRef(false);
  const hasContent = !!brand || !!coverLocalUri || gallery.length > 0;

  // El auto que se eligió en el tasador.
  const applyPrefill = (car: PublishPrefill) => {
    const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const makeName = MODELS_AR.find((x) => plain(x.make) === plain(car.brand))?.make || car.brand;
    setBrand(makeName);
    setModel(MODELS_AR.find((x) => x.make === makeName && plain(x.model) === plain(car.model))?.model || car.model);
    setYear(car.year);
    setVersion(car.version);
    loadModels(makeName);
  };
  
  // Load draft on mount
  useEffect(() => {
    const prefill = takePublishPrefill();
    const checkDraft = async () => {
        try {
            const savedDraft = await AsyncStorage.getItem(DRAFT_KEY);
            if (savedDraft) {
                const draft = JSON.parse(savedDraft);
                // Basic validation to ensure draft isn't empty
                if (!draft.brand && !draft.coverLocalUri && !draft.gallery?.length) {
                   await AsyncStorage.removeItem(DRAFT_KEY);
                   if (prefill) applyPrefill(prefill);
                   return;
                }

                showAlert(
                    "Tenés una publicación sin terminar",
                    `${[draft.brand, draft.model, draft.year].filter(Boolean).join(" ") || "Un auto con fotos cargadas"}. ¿Querés seguirla o empezar de cero?`,
                    "info",
                    {
                        showCancel: true,
                        confirmText: "Seguirla",
                        cancelText: prefill ? `Publicar el ${prefill.model}` : "Empezar de cero",
                        onConfirm: () => {
                            logger.log("Restoring draft for user:", user?.uid);
                            isRestoring.current = true;
                            
                            // Restore all fields
                            setBrand(draft.brand || "");
                            setModel(draft.model || "");
                            setVersion(draft.version || "");
                            setYear(draft.year || "");
                            setPrice(draft.price || "");
                            setCurrency(draft.currency || "ARS");
                            setKm(draft.km || "");
                            setProvince(draft.province || "");
                            setCity(draft.city || "");
                            setCoverImage(draft.coverImage || "");
                            // Una subida cortada no sigue sola: queda con "Reintentar".
                            setCoverLocalUri(draft.coverImage || draft.coverLocalUri || "");
                            setCoverShot(draft.coverShot || "");
                            setGallery((draft.gallery || []).map((g: any) => ({ ...g, localUri: g.url || g.localUri, originalUri: g.url || g.originalUri, uploading: false })));
                            setLicensePlate(draft.licensePlate || "");
                            setStep(draft.step || 0);
                            setFuelType(draft.fuelType || "");
                            setGearbox(draft.gearbox || "");
                            setBodyType(draft.bodyType || "");
                            setAcceptsFinancing(draft.acceptsFinancing || false);
                            setSingleOwner(draft.singleOwner || false);
                            setServiceRecords(draft.serviceRecords || false);
                            setVtvValid(draft.vtvValid || false);
                            setPapersUpToDate(draft.papersUpToDate || false);
                            setWarranty(draft.warranty || false);
                            setTransferibleOnline(draft.transferibleOnline || false);
                            setDetails(draft.details || "");
                            setSellingReason(draft.sellingReason || "");
                            setNegotiablePrice(draft.negotiablePrice || false);
                            setImmediateDelivery(draft.immediateDelivery || false);
                            setAcceptsTradeIn(draft.acceptsTradeIn ?? true);
                            setTradeInWanted(draft.tradeInWanted || "");
                            setVideoUri(draft.videoUri || "");
                            
                            // Load dependent lists if needed
                            if (draft.brand) loadModels(draft.brand);
                            
                            // Allow auto-save again after state settles
                            setTimeout(() => {
                                isRestoring.current = false;
                            }, 2000);
                        },
                        onCancel: async () => {
                            logger.log("Discarding draft...");
                            try {
                                await AsyncStorage.removeItem(DRAFT_KEY);
                                if (prefill) applyPrefill(prefill);
                            } catch (e) {
                                console.error("Error discarding draft:", e);
                            }
                        }
                    }
                );
            } else if (prefill) applyPrefill(prefill);
        } catch (e) {
            console.error("Error reading draft", e);
        }
    };
    checkDraft();
    Analytics.logStartPublication();
  }, [user?.uid]);

  const saveDraft = async () => {
    const draftData = {
      brand, model, version, year, price, currency, km, province, city, licensePlate, step,
      coverImage, coverLocalUri, coverShot, gallery, fuelType, gearbox, bodyType,
      acceptsFinancing,
      singleOwner, serviceRecords, vtvValid, papersUpToDate, warranty, transferibleOnline,
      details, sellingReason, negotiablePrice, immediateDelivery, acceptsTradeIn, tradeInWanted,
      videoUri
    };
    try {
      await AsyncStorage.setItem(DRAFT_KEY, JSON.stringify(draftData));
    } catch (e) {
      console.error("Error saving draft", e);
    }
  };

  // Auto-save draft
  useEffect(() => {
    if (loading || isRestoring.current) return; // Don't save while publishing or restoring
    
    if (!hasContent) return; // sin esto se guardaría un borrador vacío al abrir

    const timeout = setTimeout(saveDraft, 1000); // Debounce 1s
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    brand, model, version, year, price, currency, km, province, city, licensePlate, step,
    coverImage, coverLocalUri, coverShot, gallery, fuelType, gearbox, bodyType,
    acceptsFinancing,
    singleOwner, serviceRecords, vtvValid, papersUpToDate, warranty, transferibleOnline,
    details, sellingReason, negotiablePrice, immediateDelivery, acceptsTradeIn, tradeInWanted,
    videoUri
  ]);

  // Botón atrás de Android: vuelve un paso antes de salir. Con el editor abierto lo maneja el editor.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (editing || step === 0) return false;
        setStep(step - 1);
        return true;
      });
      return () => sub.remove();
    }, [editing, step])
  );

  // Clear draft on success (called in handlePublish)
  const clearDraft = async () => {
    try {
        await AsyncStorage.removeItem(DRAFT_KEY);
    } catch (e) {
        console.error("Error clearing draft", e);
    }
  };

  const MODELS_AR: CarArItem[] = useMemo(() => Array.isArray(CAR_MODELS_AR) ? CAR_MODELS_AR : [], []);

  const [successAction, setSuccessAction] = useState<(() => void) | null>(null);
  const [alertConfig, setAlertConfig] = useState<{ 
    visible: boolean; 
    title: string; 
    message: string; 
    type: "error" | "success" | "info";
    showCancel?: boolean;
    onCancel?: () => void;
    confirmText?: string;
    cancelText?: string;
    onConfirm?: () => void;
  }>({ visible: false, title: "", message: "", type: "info" });
  
  const showAlert = (
    title: string, 
    message: string, 
    type: "error" | "success" | "info", 
    arg4?: { 
        showCancel?: boolean, 
        confirmText?: string, 
        cancelText?: string, 
        onConfirm?: () => void, 
        onCancel?: () => void 
    } | (() => void),
    arg5?: {
        showCancel?: boolean, 
        confirmText?: string, 
        cancelText?: string, 
        onConfirm?: () => void, 
        onCancel?: () => void 
    }
  ) => {
    let onConfirm: (() => void) | undefined;
    let options: any = {};

    if (typeof arg4 === 'function') {
        onConfirm = arg4;
        if (arg5 && typeof arg5 === 'object') {
            options = arg5;
        }
    } else if (arg4 && typeof arg4 === 'object') {
        options = arg4;
        onConfirm = options.onConfirm;
    }

    setAlertConfig({ 
        visible: true, 
        title, 
        message, 
        type, 
        showCancel: options?.showCancel, 
        confirmText: options?.confirmText, 
        cancelText: options?.cancelText, 
        onConfirm: onConfirm, 
        onCancel: options?.onCancel 
    });
  };

  const handleConfirm = () => {
      setAlertConfig(prev => ({ ...prev, visible: false }));
      if (alertConfig.onConfirm) alertConfig.onConfirm();
      else if (successAction) successAction();
  };

  const handleCancel = () => {
      setAlertConfig(prev => ({ ...prev, visible: false }));
      if (alertConfig.onCancel) alertConfig.onCancel();
  };

  // Levenshtein distance for fuzzy matching
  const levenshteinDistance = (a: string, b: string): number => {
    const m = a.length;
    const n = b.length;
    const dp: number[][] = [];

    for (let i = 0; i <= m; i++) dp[i] = [i];
    for (let j = 0; j <= n; j++) dp[0][j] = j;

    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (a[i - 1] === b[j - 1]) {
          dp[i][j] = dp[i - 1][j - 1];
        } else {
          dp[i][j] = Math.min(
            dp[i - 1][j - 1] + 1, // substitution
            dp[i][j - 1] + 1,     // insertion
            dp[i - 1][j] + 1      // deletion
          );
        }
      }
    }
    return dp[m][n];
  };

  const checkSimilarity = (input: string, existingList: string[]): string | null => {
    const normalizedInput = input.trim().toLowerCase();
    
    // Exact match check
    if (existingList.some(item => item.toLowerCase() === normalizedInput)) {
      return null; 
    }

    let bestMatch: string | null = null;
    let minDistance = Infinity;

    for (const item of existingList) {
      const normalizedItem = item.toLowerCase();
      const dist = levenshteinDistance(normalizedInput, normalizedItem);
      
      // Similarity rules:
      // If length > 3 and <= 6, distance <= 1
      // If length > 6, distance <= 2
      const isSimilar = (normalizedInput.length > 3 && normalizedInput.length <= 6 && dist <= 1) ||
                        (normalizedInput.length > 6 && dist <= 2);

      if (isSimilar && dist < minDistance) {
        minDistance = dist;
        bestMatch = item;
      }
    }
    return bestMatch;
  };

  const handleSelectionWithValidation = (
    value: string, 
    existingOptions: string[], 
    onConfirm: (val: string) => void,
    label: string
  ) => {
    // Exact match check (case insensitive)
    const exactMatch = existingOptions.find(opt => opt.toLowerCase() === value.toLowerCase());
    if (exactMatch) {
      onConfirm(exactMatch);
      return;
    }

    // Similarity check
    const similar = checkSimilarity(value, existingOptions);
    if (similar) {
      showAlert(
        "Posible duplicado",
        `"${value}" es muy similar a "${similar}". ¿Quisiste decir "${similar}"?`,
        "info",
        () => onConfirm(similar), // User accepts suggestion
        {
          showCancel: true,
          confirmText: `Usar ${similar}`,
          cancelText: `No, es nuevo`,
          onCancel: () => onConfirm(value) // User insists on new value
        }
      );
    } else {
      // New value
      onConfirm(value);
    }
  };



  const hideAlert = () => {
    setAlertConfig((prev) => ({ ...prev, visible: false }));
    if (successAction) {
      successAction();
      setSuccessAction(null);
    }
  };

  useEffect(() => {
    if (brand && model) {
      (async () => {
        try {
          const docRef = doc(db, "catalog", "default", "makes", brand, "models", model);
          const snap = await getDoc(docRef);
          
          if (snap.exists()) {
            const item = snap.data() as any;
            if (item?.versions && Array.isArray(item.versions) && item.versions.length > 0) {
              logger.log("Remote item found:", item);
              setVersionsRemote(item.versions);
              return;
            }
          }
          
          // Fallback to local if remote not found or empty
          const item = MODELS_AR.find((x) => x.make === brand && x.model === model);
          setVersionsRemote(item?.versions || []);
        } catch (e) {
          console.error("Error loading versions:", e);
          const item = MODELS_AR.find((x) => x.make === brand && x.model === model);
          setVersionsRemote(item?.versions || []);
        }
      })();
    } else {
      setVersionsRemote([]);
    }
  }, [brand, model, MODELS_AR]);

  useEffect(() => {
    const fetchCities = async () => {
      if (!province) {
        setCitiesList([]);
        return;
      }

      // 1. Defaults
      const defaults = CITY_OPTIONS_BY_PROVINCE[province] || [];

      // 2. Firestore
      try {
        const docRef = doc(db, "catalog", "default", "provinces", province);
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          const data = snap.data();
          const remoteCities: string[] = Array.isArray(data.cities) ? data.cities : [];
          // Merge
          const combined = Array.from(new Set([...defaults, ...remoteCities])).sort();
          setCitiesList(combined);
        } else {
          setCitiesList(defaults.sort());
        }
      } catch (e) {
        logger.log("Error fetching cities for province:", province, e);
        setCitiesList(defaults.sort());
      }
    };
    fetchCities();
  }, [province]);

  const DEFAULT_MAKES: string[] = [
    "Toyota",
    "Volkswagen",
    "Ford",
    "Chevrolet",
    "Peugeot",
    "Renault",
    "Fiat",
    "Honda",
    "Hyundai",
    "Nissan",
  ];

  const makes: string[] = MODELS_AR.length
    ? Array.from(new Set(MODELS_AR.map((x) => x.make))).sort()
    : DEFAULT_MAKES;

  const brandOptions = useMemo(() => {
    const combined = new Set([...makes, ...makesRemote]);
    return Array.from(combined).sort();
  }, [makes, makesRemote]);

  const modelsByMake: Record<string, string[]> = useMemo(() => MODELS_AR.length ? MODELS_AR.reduce((acc, item) => {
    const list = acc[item.make] || [];
    if (!list.includes(item.model)) list.push(item.model);
    acc[item.make] = list;
    return acc;
  }, {} as Record<string, string[]>) : DEFAULT_MODELS_BY_MAKE, [MODELS_AR]);

  const modelOptions = useMemo(() => {
    const local = modelsByMake[brand] || [];
    const combined = new Set([...local, ...modelsRemote]);
    return Array.from(combined).sort();
  }, [brand, modelsByMake, modelsRemote]);
  const CURRENT_YEAR = new Date().getFullYear();
  const yearOptions = Array.from({ length: 40 }, (_, i) => String(CURRENT_YEAR - i));

  

  async function loadMakes() {
    try {
      const snap = await getDocs(collection(db, "catalog", "default", "makes"));
      const arr: string[] = [];
      snap.forEach((d) => {
        const data = d.data() as any;
        const name = data?.name || d.id;
        if (name) arr.push(name);
      });
      setMakesRemote(arr);
    } catch {
      setMakesRemote([]);
    }
  }

  async function loadModels(make: string) {
    try {
      const snap = await getDocs(collection(db, "catalog", "default", "makes", make, "models"));
      const arr: string[] = [];
      snap.forEach((d) => {
        const data = d.data() as any;
        const name = data?.name || d.id;
        if (name) arr.push(name);
      });
      setModelsRemote(arr.length ? arr : (modelsByMake[make] || []));
    } catch {
      setModelsRemote(modelsByMake[make] || []);
    }
  }



  async function uploadCatalogToFirestore() {
    const makesList: string[] = Array.from(new Set(MODELS_AR.map((x) => x.make)));
    for (const mk of makesList) {
      await setDoc(doc(db, "catalog", "default", "makes", mk), { name: mk });
      
      const itemsForMake = MODELS_AR.filter(x => x.make === mk);
      for (const item of itemsForMake) {
        const mo = item.model;
        const versions = item.versions || [];
        await setDoc(doc(db, "catalog", "default", "makes", mk, "models", mo), { 
          name: mo,
          versions: versions 
        });
      }
    }
    await loadMakes();
    if (brand) await loadModels(brand);
  }


  async function uploadWithRetry(storageRef: any, base64: string, onProgress?: (p: number) => void, storagePath?: string) {
    const delays = [800, 1600];
    for (let i = 0; i <= delays.length; i++) {
      try {
        const url = await uploadImage(storageRef, undefined, base64, onProgress, storagePath);
        return url;
      } catch (e) {
        if (i === delays.length) throw e;
        await new Promise((r) => setTimeout(r, delays[i]));
      }
    }
    throw new Error("retry failed");
  }

  const uploadImage = async (
    storageRef: any,
    blob?: Blob,
    base64?: string,
    onProgress?: (p: number) => void,
    storagePath?: string,
    contentType: string = "image/jpeg"
  ) => {
    if (blob) {
      try {
        logger.log("Starting uploadBytesResumable to:", storageRef.fullPath);
        // Forzamos un objeto Blob nuevo para evitar problemas de tipos
        const cleanBlob = blob; // En Expo el blob ya viene bien del XHR
        const task = uploadBytesResumable(storageRef, cleanBlob, { contentType });
        task.on("state_changed", (snap) => {
          if (onProgress) {
            const pct = Math.round((snap.bytesTransferred / snap.totalBytes) * 100);
            onProgress(pct);
          }
        });
        await new Promise<void>((resolve, reject) => {
          task.on("state_changed", undefined, reject, resolve);
        });
        const url = await getDownloadURL(task.snapshot.ref);
        return url;
      } catch (e: any) {
        console.error("uploadBytesResumable failed:", e);
        // fallback sin progreso
        try {
            logger.log("Falling back to uploadBytes");
            await uploadBytes(storageRef, blob, { contentType });
            const url = await getDownloadURL(storageRef);
            if (onProgress) onProgress(100);
            return url;
        } catch (e2) {
             console.error("uploadBytes failed as well:", e2);
             throw e2;
        }
      }
    }
    if (base64) {
      const isExpoGo = Constants.appOwnership === "expo";
      if (!isExpoGo && Platform.OS !== "web") {
        try {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const rnStorage = require("@react-native-firebase/storage").default;
          if (rnStorage && storagePath) {
            const nativeRef = rnStorage().ref(storagePath);
            const task = nativeRef.putString(base64, "base64", { contentType });
            task.on("state_changed", (snap: any) => {
              if (onProgress) {
                const pct = Math.round((snap.bytesTransferred / snap.totalBytes) * 100);
                onProgress(pct);
              }
            });
            await task;
            const url = await nativeRef.getDownloadURL();
            return url;
          }
        } catch {}
      }
      const dataUrl = `data:${contentType};base64,${base64}`;
      await uploadString(storageRef, dataUrl, "data_url");
      const url = await getDownloadURL(storageRef);
      if (onProgress) onProgress(100);
      return url;
    }
    if (!blob) throw new Error("No image content provided");
    const task = uploadBytesResumable(storageRef, blob, { contentType });
    task.on("state_changed", (snap) => {
      if (onProgress) {
        const pct = Math.round((snap.bytesTransferred / snap.totalBytes) * 100);
        onProgress(pct);
      }
    });
    await new Promise<void>((resolve, reject) => {
      task.on("state_changed", undefined, reject, resolve);
    });
    const url = await getDownloadURL(task.snapshot.ref);
    return url;
  };



  async function ensureMaxSize(uri: string, maxBytes = 200_000): Promise<string> {
    let size = 0;
    if (Platform.OS !== 'web') {
      try {
        const info = await FileSystem.getInfoAsync(uri, { size: true } as any);
        size = (info as any).size ?? 0;
      } catch {}
    } else if (uri.startsWith('data:')) {
      const b64 = uri.split(',')[1] ?? '';
      size = Math.ceil(b64.length * 0.75);
    }
    if (!size || size <= maxBytes) return uri;
    const ratio = maxBytes / size;
    const compress = Math.max(0.3, Math.min(0.75, ratio * 0.82));
    const newWidth = size > maxBytes * 3 ? 800 : 1000;
    const result = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: newWidth } }],
      { compress, format: ImageManipulator.SaveFormat.JPEG }
    );
    return result.uri;
  }

  // Prepara la foto para subir SIN tocar el encuadre: solo la achica (lado
  // largo 1600 px) y la comprime. Antes se recortaba a 4:3 acá y las fotos
  // seguían llegando con zoom (dic 2026), así que el recorte se sacó de la
  // subida: el encuadre de cada pantalla lo hace Cloudinary al mostrarla,
  // centrado en el auto (ver lib/cloudinary.ts). El original queda completo.
  async function standardizeImage(uri: string): Promise<string> {
    const MAX_SIDE = 1600;
    let resize: { width?: number; height?: number } = { width: MAX_SIDE };
    try {
      // Image.getSize en Android puede ignorar la rotación EXIF; en el peor
      // caso una foto vertical queda con 1600 de ancho, nunca recortada.
      const { width, height } = await getImageSize(uri);
      if (height > width) resize = { height: Math.min(MAX_SIDE, height) };
      else resize = { width: Math.min(MAX_SIDE, width) };
    } catch {}

    const result = await ImageManipulator.manipulateAsync(uri, [{ resize }], {
        compress: 0.85,
        format: ImageManipulator.SaveFormat.JPEG,
    });
    return ensureMaxSize(result.uri, 450_000);
  }

  async function pickImageAndUpload(type: "cover" | "gallery", shot?: string) {
    if (!user) {
      showAlert("Sesión requerida", "Iniciá sesión para subir fotos.", "info");
      return;
    }
    const room = 8 - gallery.length + (coverLocalUri || coverImage ? 0 : 1);
    if (type === "gallery" && room <= 0) {
      showAlert("Ya están todas", "Podés cargar la portada y hasta 8 fotos más. Sacá alguna para sumar otra.", "info");
      return;
    }
    // Sin pedir permiso: el selector del teléfono solo comparte lo que la persona elige.
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 1,
      allowsMultipleSelection: type === "gallery" && !shot,
      selectionLimit: type === "gallery" && !shot ? room : 1,
      orderedSelection: true,
    });
    if (res.canceled) return;
    const assets: PhotoAsset[] = shot ? res.assets.slice(0, 1).map((a) => ({ uri: a.uri, shot })) : res.assets || [];
    if (type === "cover") await uploadAssets(assets.slice(0, 1), "cover");
    else await addPhotos(assets);
  }

  // Si todavía no hay portada, la primera foto va de portada y el resto a la galería.
  async function addPhotos(assets: PhotoAsset[]) {
    const needsCover = !coverLocalUri && !coverImage;
    const rest = needsCover ? assets.slice(1) : assets;
    await Promise.all([
      needsCover ? uploadAssets(assets.slice(0, 1), "cover") : null,
      rest.length > 0 ? uploadAssets(rest, "gallery") : null,
    ]);
  }

  // Sube un lote de imágenes (de la galería o de la cámara guiada). Cada una
  // pasa por standardizeImage (solo achica y comprime, sin recortar) antes de subir.
  async function uploadAssets(assets: PhotoAsset[], type: "cover" | "gallery") {
    let batch = assets.filter((a): a is PhotoAsset & { uri: string } => !!a?.uri);
    if (type === "gallery") {
      const room = Math.max(0, 8 - gallery.length);
      if (batch.length > room) showAlert("Límite de fotos", "Entran la portada y 8 fotos más: las últimas quedaron afuera.", "info");
      batch = batch.slice(0, room);
      // Se muestran todas desde el principio: así no se puede publicar con el lote a medio subir.
      setGallery((prev) => [...prev, ...batch.map((a) => ({ localUri: a.uri, originalUri: a.uri, uploading: true, progress: 0, shot: a.shot }))]);
    } else if (batch[0]) {
      setCoverImage("");
      setCoverLocalUri(batch[0].uri);
      setCoverShot(batch[0].shot || "");
      setCoverUploading(true);
      setCoverProgress(0);
    }

    for (const asset of batch) {
      let uri = asset.uri;
      // Por dirección y no por posición: mientras suben se pueden sacar otras fotos.
      const update = (from: string, change: Partial<(typeof gallery)[number]>) =>
        setGallery((prev) => prev.map((g) => (g.localUri === from ? { ...g, ...change } : g)));
      try {
          // Achica y comprime sin tocar el encuadre
          uri = await standardizeImage(uri);
      } catch (e) {
          console.error("Error standardizing image:", e);
          // Fallback to original if fails
      }

      let blob: Blob | undefined;
      try {
        blob = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.onload = function () {
            resolve(xhr.response);
          };
          xhr.onerror = function (e) {
            logger.log(e);
            reject(new TypeError("Network request failed"));
          };
          xhr.responseType = "blob";
          xhr.open("GET", uri, true);
          xhr.send(null);
        });
        // Explicit cast for TS
        blob = blob as Blob;
      } catch {
        showAlert("Error", "No se pudo procesar la imagen.", "error");
        if (type === "cover") setCoverUploading(false);
        else update(asset.uri, { uploading: false });
        continue;
      }
      const filename = `${Date.now()}_${Math.floor(Math.random() * 1e6)}.jpg`;
      const path = `uploads/${userId}/${filename}`;
      const storageRef = ref(storage, path);

      if (type === "cover") {
        setCoverOriginalUri(uri);
        setCoverLocalUri(uri);
        try {
          // console.log("user in upload", user?.uid);
          
          const url = await uploadImage(
            storageRef,
            blob!,
            undefined,
            (p) => setCoverProgress(p),
            path
          );
          setCoverImage(url);
        } catch (e: any) {
          console.error("upload cover error", {
            code: e?.code,
            message: e?.message,
            name: e?.name,
            customData: e?.customData,
            full: JSON.stringify(e, null, 2),
          });
          showAlert("No se pudo subir una foto", "Revisá la conexión y tocá Reintentar sobre la foto.", "error");
        } finally {
          setCoverUploading(false);
        }
      } else {
        update(asset.uri, { localUri: uri, originalUri: uri });
        try {
          const url = await uploadImage(storageRef, blob!, undefined, (p) => update(uri, { progress: p }), path);
          update(uri, { url, uploading: false, progress: 100 });
        } catch {
          showAlert("No se pudo subir una foto", "Revisá la conexión y tocá Reintentar sobre la foto.", "error");
          update(uri, { uploading: false, progress: 0 });
        }
      }
    }
  }

  async function retryGalleryUpload(index: number) {
    const item = gallery[index];
    if (!item || item.url || item.uploading) return;
    try {
      setGallery((prev) => prev.map((g) => (g.localUri === item.localUri ? { ...g, uploading: true, progress: 0 } : g)));
      const blob = await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.onload = function () {
          resolve(xhr.response);
        };
        xhr.onerror = function (e) {
          reject(new TypeError("Network request failed"));
        };
        xhr.responseType = "blob";
        xhr.open("GET", item.localUri, true);
        xhr.send(null);
      }) as Blob;
      const filename = `${Date.now()}_${Math.floor(Math.random() * 1e6)}.jpg`;
      const path = `uploads/${userId}/${filename}`;
      const storageRef = ref(storage, path);
      
      const url = await uploadImage(storageRef, blob, undefined, (p) => {
        setGallery((prev) => prev.map((g) => (g.localUri === item.localUri ? { ...g, progress: p } : g)));
      }, path);
      setGallery((prev) => prev.map((g) => (g.localUri === item.localUri ? { ...g, url, uploading: false, progress: 100 } : g)));
    } catch {
      setGallery((prev) => prev.map((g) => (g.localUri === item.localUri ? { ...g, uploading: false, progress: 0 } : g)));
      showAlert("Error", "No se pudo reintentar la subida.", "error");
    }
  }

  const removeCoverImage = () => {
    setCoverImage("");
    setCoverLocalUri("");
    setCoverOriginalUri("");
    setCoverShot("");
    setCoverProgress(0);
  };

  const removeGalleryImage = (index: number) => {
    setGallery((prev) => prev.filter((_, i) => i !== index));
  };

  async function getImageSize(uri: string): Promise<{ width: number; height: number }> {
    return await new Promise((resolve, reject) => {
      Image.getSize(
        uri,
        (w, h) => resolve({ width: w, height: h }),
        () => reject(new Error("size"))
      );
    });
  }

  function scheduleCoverUpload(uri: string) {
    if (!user) return;
    const filename = `${Date.now()}_${Math.floor(Math.random() * 1e6)}.jpg`;
    const path = `uploads/${userId}/${filename}`;
    const storageRef = ref(storage, path);
    setCoverImage(""); // si falla, no se publica la versión sin editar (puede mostrar la patente)
    setCoverUploading(true);
    setCoverProgress(0);
    (async () => {
      try {
        const blob = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.onload = function () {
            resolve(xhr.response);
          };
          xhr.onerror = function () {
            reject(new TypeError("Network request failed"));
          };
          xhr.responseType = "blob";
          xhr.open("GET", uri, true);
          xhr.send(null);
        }) as Blob;
        const url = await uploadImage(storageRef, blob, undefined, (p) => setCoverProgress(p), path);
        setCoverImage(url);
      } catch {
        showAlert("Error", "No se pudo subir la portada editada.", "error");
      } finally {
        setCoverUploading(false);
      }
    })();
  }

  function scheduleGalleryUpload(index: number, uri: string) {
    if (!user) return;
    const filename = `${Date.now()}_${Math.floor(Math.random() * 1e6)}.jpg`;
    const path = `uploads/${userId}/${filename}`;
    const storageRef = ref(storage, path);
    setGallery((prev) => prev.map((g, i) => (i === index ? { ...g, localUri: uri, url: undefined, uploading: true, progress: 0 } : g)));
    (async () => {
      try {
        const blob = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.onload = function () {
            resolve(xhr.response);
          };
          xhr.onerror = function () {
            reject(new TypeError("Network request failed"));
          };
          xhr.responseType = "blob";
          xhr.open("GET", uri, true);
          xhr.send(null);
        }) as Blob;
        const url = await uploadImage(
          storageRef,
          blob,
          undefined,
          (p) => {
            setGallery((prev) => prev.map((g) => (g.localUri === uri ? { ...g, progress: p } : g)));
          },
          path
        );
        setGallery((prev) => prev.map((g) => (g.localUri === uri ? { ...g, url, uploading: false, progress: 100 } : g)));
      } catch {
        setGallery((prev) => prev.map((g) => (g.localUri === uri ? { ...g, uploading: false, progress: 0 } : g)));
        showAlert("Error", "No se pudo subir la imagen editada.", "error");
      }
    })();
  }

  const editedItem = editing?.type === "gallery" ? gallery[editing.index] : null;
  const editingUri = !editing ? "" : editing.type === "cover" ? coverOriginalUri || coverLocalUri || coverImage : editedItem?.originalUri || editedItem?.localUri || editedItem?.url || "";

  function saveEditedPhoto(uri: string) {
    if (!editing) return;
    if (editing.type === "cover") {
      setCoverOriginalUri(uri);
      setCoverLocalUri(uri);
      scheduleCoverUpload(uri);
    } else {
      setGallery((prev) => prev.map((g, i) => (i === editing.index ? { ...g, originalUri: uri } : g)));
      scheduleGalleryUpload(editing.index, uri);
    }
  }

  // Fondo de concesionaria: la foto nueva ya viene subida.
  function replaceEditedPhoto(url: string) {
    if (!editing) return;
    if (editing.type === "cover") {
      setCoverImage(url);
      setCoverLocalUri(url);
      setCoverOriginalUri(url);
    } else {
      setGallery((prev) => prev.map((g, i) => (i === editing.index ? { ...g, url, localUri: url, originalUri: url, uploading: false } : g)));
    }
    setEditing(null);
  }

  async function pickVideoAndUpload() {
    if (!user) return;
    
    const plan = sellerProfile?.plan || 'free';
    
    if (!canUploadVideo(plan)) {
        showAlert("Función Premium", "El video walkaround es exclusivo para usuarios PRO. Suscribite para desbloquearlo.", "info", () => router.push("/(screens)/subscribe"));
        return;
    }

    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Videos,
      quality: 1, // Ignored for videos in some versions, but good practice
      videoQuality: 1, // Medium quality (0=low, 1=medium, 2=high) - Reduces file size significantly
      allowsMultipleSelection: false,
    });

    if (res.canceled || !res.assets?.[0]?.uri) return;

    const asset = res.assets[0];
    
    // Check duration (limit to 60s for example) if possible, or size
    if (asset.duration && asset.duration > 60000) {
        showAlert("Video muy largo", "El video no puede durar más de 60 segundos.", "info");
        return;
    }

    setVideoUploading(true);
    setVideoProgress(0);

    try {
        let finalUri = asset.uri;

        // Handle iOS ph:// assets (ensure we have a file:// URI)
        if (Platform.OS === 'ios' && (finalUri.startsWith('ph://') || finalUri.startsWith('assets-library://'))) {
             try {
                 const cacheDir = FileSystem.cacheDirectory + 'video_temp/';
                 const dirInfo = await FileSystem.getInfoAsync(cacheDir);
                 if (!dirInfo.exists) {
                     await FileSystem.makeDirectoryAsync(cacheDir, { intermediates: true });
                 }
                 const tempUri = cacheDir + `${Date.now()}.mp4`;
                 await FileSystem.copyAsync({ from: finalUri, to: tempUri });
                 finalUri = tempUri;
             } catch (err) {
                 logger.log("Error handling iOS video asset:", err);
             }
        }

        const blob = await new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.onload = function () {
              resolve(xhr.response);
            };
            xhr.onerror = function (e) {
              reject(new TypeError("Network request failed"));
            };
            xhr.responseType = "blob";
            xhr.open("GET", finalUri, true);
            xhr.send(null);
        }) as Blob;

        const filename = `${Date.now()}_video.mp4`;
        const path = `uploads/${userId}/videos/${filename}`;
        const storageRef = ref(storage, path);

        const url = await uploadImage(
            storageRef,
            blob,
            undefined,
            (p) => setVideoProgress(p),
            path,
            "video/mp4"
        );
        setVideoUri(url);
    } catch (e: any) {
        console.error("Upload video error", e);
        showAlert("Error", "No se pudo subir el video.", "error");
    } finally {
        setVideoUploading(false);
    }
  }

  const removeVideo = () => {
      setVideoUri("");
      setVideoProgress(0);
  };

  async function handleSubmit() {
    if (!user) {
      showAlert("Sesión requerida", "Iniciá sesión para publicar.", "info");
      return;
    }

    // Verificar límites de publicación según plan
    const plan = sellerProfile?.plan || 'free';
    const limit = getMaxCars(plan);

    if (limit !== Infinity) {
      try {
        const qAll = query(collection(db, "vehicles"), where("userId", "==", userId));
        const snapshot = await getDocs(qAll);
        const EXCLUDED_STATUSES = ["deleted", "rejected", "blocked", "sold", "a_preparar"];
        const activeCount = snapshot.docs.filter(d => {
            const status = (d.data().status as string) || "available";
            return !EXCLUDED_STATUSES.includes(status);
        }).length;

        if (activeCount >= limit) {
          showAlert(
            "Límite alcanzado",
            `Tu plan actual permite hasta ${limit} autos activos. Tenés ${activeCount} (incluyendo los pendientes de aprobación). Actualizá tu plan para publicar más.`,
            "info",
            () => router.push("/(screens)/subscribe")
          );
          return;
        }
      } catch (e) {
        console.error("Error checking limit", e);
        showAlert("Error", "No se pudo verificar el límite de publicaciones. Intentá de nuevo.", "info");
        return;
      }
    }

    if (!brand || !model || !year || !price) {
      showAlert("Faltan datos", "Marca, modelo, año y precio son obligatorios.", "info");
      return;
    }

    if (!coverImage || coverUploading || gallery.some((g) => g.uploading)) {
      showAlert("Carga en proceso", "Esperá a que terminen de subir las fotos.", "info");
      return;
    }

    const yearNum = Number(year);
    const priceNum = Number(price);
    const kmNum = km ? Number(km) : 0;

    try {
      setLoading(true);

      try {
        const market = await analyzeMarketPrice(
          brand,
          model,
          yearNum,
          currency
        );
        if (market.avg > 0 && priceNum > market.max * 1.5) {
          showAlert(
            "Precio muy alto",
            "El precio que cargaste está más de 50% por encima del valor de mercado estimado. Revisá el precio sugerido y ajustalo para publicar.",
            "info"
          );
          setLoading(false);
          return;
        }
      } catch {}

      let risk = { flags: [] as string[], score: 0 };
      try {
        risk = await evaluateVehicleRisk({
          brand,
          model,
          year: yearNum,
          price: priceNum,
          currency,
          description: details || "",
          userId,
          trustLevel: sellerProfile?.trustLevel || "new",
          coverImage: coverImage,
        });
      } catch (e) {
        // El scoring de riesgo es un análisis adicional: si falla, publicamos igual sin bloquear al usuario.
        console.error("Error evaluando riesgo (no bloqueante):", e);
      }

      const vehicleData = {
        userId,
        // uid real que publica — puede ser un vendedor invitado de una
        // agencia (userId ya es el dueño, no la persona). Sin esto no hay
        // forma de saber quién del equipo publicó cada auto (ver
        // logVehicleCreatedActivity en functions/src/index.ts).
        createdByUid: user?.uid || userId,
        userName,
        userPlan: sellerProfile?.plan || 'free',
        sellerTrustLevel: sellerProfile?.trustLevel || "new",
        brand,
        model,
        version: version || null,
        year: yearNum,
        price: priceNum,
        currency,
        km: kmNum,
        licensePlate: licensePlate.trim() || null,
        fuelType: fuelType || null,
        gearbox: gearbox || null,
        bodyType: bodyType || null,
        doors: null,
        description: details || null,
        
        // Historial
        singleOwner,
        serviceRecords,
        vtvValid,
        papersUpToDate,
        warranty,
        transferibleOnline,

        location: {
          province: province || null,
          city: city || null,
        },
        images: {
          cover: coverImage || "https://placehold.co/800x600?text=Auto",
          gallery: gallery.map((g) => g.url).filter(Boolean),
        },
        video: videoUri || null,
        acceptsFinancing,
        acceptsTradeIn,
        tradeInWanted: acceptsTradeIn ? (tradeInWanted.trim() || null) : null,
        negotiablePrice,
        immediateDelivery,
        sellingReason: sellingReason || null,
        originalPrice: priceNum,
        priceHistory: priceNum ? [{ price: priceNum, currency: currency || "ARS", changedAt: Timestamp.now() }] : [],
        updatedAt: serverTimestamp(),
        financing: null,
        published: false,
        status: "pending_review",
        likedBy: [],
        isFeatured: sellerProfile?.plan?.includes('pro_dealer') || false,
        featuredAt: sellerProfile?.plan?.includes('pro_dealer') ? serverTimestamp() : null,
        views: 0,
        likesCount: 0,
        flags: {
          forSale: true,
          tradeIn: acceptsTradeIn,
        },
        riskFlags: risk.flags,
        riskScore: risk.score,
        // Desde qué app/versión se cargó: sirve para diagnosticar problemas que
        // dependen de la versión instalada (ej. fotos con zoom de apps viejas).
        clientInfo: {
          platform: Platform.OS,
          appVersion: Constants.expoConfig?.version ?? null,
          updateId: Updates.updateId ?? null,
        },
        createdAt: serverTimestamp(),
      };

      const docRef = await addDoc(collection(db, "vehicles"), vehicleData);

      // Track car publication in Meta Analytics
      Analytics.logCarPublished(brand, model, priceNum, currency);

      // Notificar a administración vía WhatsApp/Email
      try {
        await notifyAdminNewVehicle(docRef.id, vehicleData);
      } catch (e) {
        console.error("Error notifying admin:", e);
      }

      // Update catalog with new values if they don't exist
      try {
        logger.log("Updating catalog with:", { brand, model, version });
        
        // 1. Ensure Make exists
        const brandRef = doc(db, "catalog", "default", "makes", brand);
        await setDoc(brandRef, { name: brand }, { merge: true });

        // 2. Ensure Model exists under Make
        const modelRef = doc(db, "catalog", "default", "makes", brand, "models", model);
        await setDoc(modelRef, { name: model }, { merge: true });

        // 3. Add Version to Model's versions array
        if (version) {
             await setDoc(modelRef, { versions: arrayUnion(version) }, { merge: true });
        }

        // 4. Update Province/City
        if (province && city) {
          try {
             const provRef = doc(db, "catalog", "default", "provinces", province);
             await setDoc(provRef, { 
                name: province,
                cities: arrayUnion(city) 
             }, { merge: true });
          } catch (e: any) {
             if (e.code !== 'permission-denied') {
                 console.error("Error updating province cities:", e);
             }
          }
        }
        logger.log("Catalog updated successfully");
      } catch (e) {
        console.error("Error updating catalog:", e);
      }

      // Actualizar nivel de confianza del usuario (por si pasa de Nuevo a Activo)
      await refreshTrustLevel();
      await clearDraft();
      
      showAlert("¡Listo! Lo estamos revisando", "Te avisamos cuando tu auto esté publicado.", "success", () => router.replace("/(tabs)/mycars"));
    } catch (e: any) {
      // console.error(e);
      showAlert("Error", e.message ?? "No se pudo publicar el auto.", "error");
    } finally {
      setLoading(false);
    }
  }

  const generateDescription = async () => {
    if (!brand || !model || !year || !km) {
      showAlert("Faltan datos", "Completá marca, modelo, año y kilómetros para generar una descripción.", "info");
      return;
    }

    setLoadingAI(true);
    try {
      const fuel = fuelType ? `motor ${fuelType.toLowerCase()}` : "";
      const gear = gearbox ? `caja ${gearbox.toLowerCase()}` : "";
      const extras = [
        singleOwner ? "único dueño" : "",
        serviceRecords ? "services oficiales" : "",
        vtvValid ? "VTV al día" : "",
        papersUpToDate ? "papeles al día" : "",
        warranty ? "en garantía" : "",
        acceptsFinancing ? "acepta financiación" : "",
      ].filter(Boolean).join(", ");

      const fns = getFunctions(app);
      const generate = httpsCallable<object, { text: string }>(fns, "generateVehicleDescription");
      const res = await generate({
        brand,
        model,
        version,
        year,
        km,
        city,
        province,
        currency,
        price,
        fuel,
        gear,
        extras,
      });

      setDetails(res.data.text.trim());
    } catch (error: any) {
      // La IA es una ayuda opcional: si falla, el usuario siempre puede escribir la descripción a mano.
      console.error("Error generando descripción con IA:", error);
      showAlert(
        "IA no disponible",
        "La generación automática no está disponible por el momento. Podés reintentar o escribir la descripción manualmente.",
        "info",
        { showCancel: true, confirmText: "Reintentar", cancelText: "Escribir manualmente", onConfirm: () => generateDescription() }
      );
    } finally {
      setLoadingAI(false);
    }
  };

  const analyzePhotos = async () => {
    const imageUrls = [coverImage, ...gallery.map((g) => g.url ?? "")].filter(Boolean);
    if (imageUrls.length === 0) return;
    setValuationLoading(true);
    try {
      const analyze = httpsCallable<object, typeof valuationResult>(getFunctions(app), "analyzeCarPhotos");
      const res = await analyze({
        imageUrls,
        brand: brand || "Desconocido",
        model: model || "",
        year: Number(year) || new Date().getFullYear(),
        km: Number(km) || 0,
        currency,
        marketAvgPrice: priceSuggestion.avg > 0 ? Math.round(priceSuggestion.avg) : undefined,
      });
      setValuationResult(res.data);
    } catch {
      showAlert("No se pudo analizar", "Probá de nuevo en un rato. Podés publicar igual, sin este paso.", "info");
    } finally {
      setValuationLoading(false);
    }
  };

  const missing = [
    { step: 0, label: "la foto de portada", ok: !!coverLocalUri || !!coverImage },
    { step: 0, label: "volver a subir la portada", ok: !coverLocalUri || !!coverImage || coverUploading },
    { step: 0, label: "reintentar o sacar las fotos que no se subieron", ok: gallery.every((g) => g.url || g.uploading) },
    { step: 1, label: "la marca", ok: !!brand },
    { step: 1, label: "el modelo", ok: !!model },
    { step: 1, label: "el año", ok: !!year },
    { step: 1, label: "los kilómetros", ok: !!km },
    { step: 1, label: "la provincia", ok: !!province },
    { step: 1, label: "la ciudad", ok: !!city },
    { step: 2, label: "el precio", ok: Number(price) > 0 },
  ].filter((m) => !m.ok);
  const missingHere = missing.filter((m) => m.step === step);
  const missingBefore = missing.filter((m) => m.step < 2);
  const uploading = coverUploading || gallery.some((g) => g.uploading);

  const goTo = (next: number) => {
    Keyboard.dismiss();
    setShowMissing(false);
    setStep(next);
  };
  const next = () => {
    if (step === 1 && missingHere.length > 0) return setShowMissing(true);
    goTo(step + 1);
  };
  const leave = async () => {
    Keyboard.dismiss();
    const exit = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)"));
    if (!hasContent) return exit();
    await saveDraft();
    showAlert("¿Salís de la publicación?", "Lo que cargaste queda guardado en este teléfono. Cuando vuelvas a Publicar, seguís desde acá.", "info", {
      showCancel: true,
      confirmText: "Salir",
      cancelText: "Seguir acá",
      onConfirm: exit,
    });
  };

  const pickers: Record<Picker, { title: string; value: string; options: string[]; search?: boolean; add?: boolean; onSelect: (v: string) => void }> = {
    brand: {
      title: "Marca", value: brand, options: brandOptions, search: true, add: true,
      onSelect: (v) => {
        const choose = () => handleSelectionWithValidation(v, brandOptions, (make) => {
          if (make === brand) return;
          setBrand(make);
          setModel("");
          setVersion("");
          loadModels(make);
        }, "Marca");
        // iOS no abre un aviso mientras se está cerrando otro panel.
        if (brandOptions.includes(v)) choose();
        else setTimeout(choose, 450);
      },
    },
    model: { title: "Modelo", value: model, options: modelOptions, search: true, add: true, onSelect: (v) => { if (v !== model) setVersion(""); setModel(v); } },
    version: { title: "Versión", value: version, options: versionsRemote, search: true, add: true, onSelect: setVersion },
    year: { title: "Año", value: year, options: yearOptions, onSelect: setYear },
    fuel: { title: "Combustible", value: fuelType, options: ["Nafta", "Diésel", "Híbrido", "Eléctrico", "GNC"], onSelect: setFuelType },
    gearbox: { title: "Caja", value: gearbox, options: ["Manual", "Automática"], onSelect: setGearbox },
    body: { title: "Carrocería", value: bodyType, options: [...BODY_TYPE_OPTIONS], onSelect: setBodyType },
    province: { title: "Provincia", value: province, options: PROVINCES, search: true, onSelect: (v) => { if (v !== province) setCity(""); setProvince(v); } },
    city: { title: "Ciudad", value: city, options: citiesList, search: true, add: true, onSelect: setCity },
    reason: { title: "Motivo de venta", value: sellingReason, options: ["Cambio de auto", "Necesidad económica", "Poco uso", "Urgente", "Otro"], onSelect: setSellingReason },
  };
  const openPicker = (key: Picker) => {
    Keyboard.dismiss();
    if (key === "brand") loadMakes();
    if (key === "model") loadModels(brand);
    setPicking(key);
  };

  const card = [cardElevation, { backgroundColor: theme.card, borderRadius: 24, padding: 18 }];
  const accent = { color: theme.accent, fontWeight: "800" as const };
  const errorColor = theme.error || "#EF4444";
  const rowStyle = { minHeight: 56, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 10 } as const;
  const line = (last?: boolean) => ({ borderBottomWidth: last ? 0 : 1, borderBottomColor: theme.border });
  const inputStyle = { fontFamily: "Inter_500Medium", fontSize: 16, color: theme.inputText, backgroundColor: theme.inputBackground, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 };
  const cardTitle = (text: string) => <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 20, lineHeight: 25, fontWeight: "800", letterSpacing: -0.6 }}>{text}</Text>;

  const row = (key: Picker, opts: { blocked?: string | false; required?: boolean; last?: boolean } = {}) => {
    const { title, value } = pickers[key];
    const lacks = showMissing && !!opts.required && !value;
    return (
      <Pressable
        onPress={() => openPicker(key)}
        disabled={!!opts.blocked}
        accessibilityRole="button"
        accessibilityLabel={`${title}: ${value || opts.blocked || (lacks ? "falta elegir" : "elegir")}`}
        accessibilityState={{ disabled: !!opts.blocked }}
        style={({ pressed }) => [rowStyle, line(opts.last), { opacity: pressed ? 0.6 : 1 }]}
      >
        <Text style={{ width: 104, color: lacks ? errorColor : theme.textMuted, fontSize: 15, fontWeight: "600" }}>{title}</Text>
        <Text numberOfLines={2} style={{ flex: 1, textAlign: "right", color: value ? theme.text : opts.blocked ? theme.textMuted : lacks ? errorColor : theme.accent, fontSize: 16, fontWeight: opts.blocked && !value ? "500" : "800" }}>
          {value || opts.blocked || "Elegir"}
        </Text>
        {!opts.blocked && <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />}
      </Pressable>
    );
  };

  const toggle = (label: string, value: boolean, set: (v: boolean) => void, opts: { hint?: string; last?: boolean } = {}) => (
    <Pressable
      onPress={() => set(!value)}
      accessibilityRole="checkbox"
      accessibilityLabel={opts.hint ? `${label}. ${opts.hint}` : label}
      accessibilityState={{ checked: value }}
      style={({ pressed }) => [rowStyle, line(opts.last), { opacity: pressed ? 0.6 : 1 }]}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600" }}>{label}</Text>
        {!!opts.hint && <Text style={{ color: theme.textMuted, fontSize: 13, lineHeight: 18, marginTop: 2 }}>{opts.hint}</Text>}
      </View>
      <Ionicons name={value ? "checkmark-circle" : "ellipse-outline"} size={26} color={value ? theme.accentBright : theme.textMuted} />
    </Pressable>
  );

  const button = (label: string, onPress: () => void, opts: { icon?: keyof typeof Ionicons.glyphMap; secondary?: boolean; disabled?: boolean; small?: boolean } = {}) => (
    <Pressable
      onPress={onPress}
      disabled={opts.disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!opts.disabled }}
      style={({ pressed }) => ({
        flex: 1, minHeight: opts.small ? 46 : 54, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 10, borderRadius: 16,
        backgroundColor: opts.secondary ? theme.card : theme.buttonBackground, borderWidth: opts.secondary ? 2 : 0, borderColor: theme.text,
        opacity: opts.disabled ? 0.5 : pressed ? 0.8 : 1,
      })}
    >
      {opts.icon && <Ionicons name={opts.icon} size={20} color={opts.secondary ? theme.text : theme.buttonText} />}
      <Text style={{ flexShrink: 1, textAlign: "center", color: opts.secondary ? theme.text : theme.buttonText, fontSize: opts.small ? 16 : 18, fontWeight: "800", letterSpacing: -0.3 }}>{label}</Text>
    </Pressable>
  );

  // Paso 1: fotos
  const hasCover = !!coverLocalUri || !!coverImage;
  const photoCount = (hasCover ? 1 : 0) + gallery.length;
  const takenShots = [coverShot, ...gallery.map((g) => g.shot)];
  const pendingShots = SHOTS.filter((s) => !takenShots.includes(s.key)).slice(0, Math.max(0, SHOTS.length - photoCount));
  const tile = Math.floor((Math.min(windowWidth, 560) - 32 - 36 - 20) / 3);
  const openCamera = (shot?: string) => router.push({ pathname: "/(screens)/camera-guiada", params: shot ? { shot } : {} });

  const addShot = (shot: string, label: string) => {
    if (Platform.OS === "web") return void pickImageAndUpload("gallery", shot);
    Alert.alert(label, undefined, [
      { text: "Elegir de mis fotos", onPress: () => pickImageAndUpload("gallery", shot) },
      { text: "Sacar la foto", onPress: () => openCamera(shot) },
      { text: "Cancelar", style: "cancel" },
    ], { cancelable: true });
  };

  const photoTile = (p: { key: string; uri: string; label: string; busy: boolean; progress: number; failed: boolean; onEdit: () => void; onRemove: () => void; onRetry: () => void }) => (
    <View key={p.key} style={{ width: tile, gap: 5 }}>
      <Pressable onPress={p.onEdit} disabled={p.busy} accessibilityRole="button" accessibilityLabel={`Editar foto: ${p.label}`} style={{ height: Math.round(tile * 0.75), borderRadius: 14, overflow: "hidden", backgroundColor: theme.inputBackground }}>
        <ExpoImage source={{ uri: p.uri }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
        {p.busy && (
          <View style={{ ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", gap: 4, backgroundColor: "rgba(17,24,39,0.55)" }}>
            <ActivityIndicator size="small" color="#FFFFFF" />
            <Text style={{ color: "#FFFFFF", fontSize: 13, fontWeight: "700" }}>{p.progress}%</Text>
          </View>
        )}
      </Pressable>
      {p.failed && (
        <Pressable onPress={p.onRetry} accessibilityRole="button" accessibilityLabel={`Volver a subir: ${p.label}`} style={{ position: "absolute", top: 0, left: 0, width: tile, height: Math.round(tile * 0.75), borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(17,24,39,0.7)" }}>
          <Ionicons name="refresh" size={20} color="#FFFFFF" />
          <Text style={{ color: "#FFFFFF", fontSize: 13, fontWeight: "700" }}>Reintentar</Text>
        </Pressable>
      )}
      {!p.busy && (
        <Pressable onPress={p.onRemove} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Sacar foto: ${p.label}`} style={{ position: "absolute", top: 4, right: 4, width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(17,24,39,0.75)" }}>
          <Ionicons name="close" size={18} color="#FFFFFF" />
        </Pressable>
      )}
      <Text numberOfLines={1} style={{ textAlign: "center", color: theme.text, fontSize: 13, fontWeight: "600" }}>{p.label}</Text>
    </View>
  );
  const shotLabel = (key?: string) => SHOTS.find((s) => s.key === key)?.label;

  const photosStep = (
    <>
      <View style={[card, { gap: 14 }]}>
        <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
          {cardTitle("8 tomas que venden")}
          <Text style={{ color: theme.textMuted, fontSize: 15, fontWeight: "700" }}>{photoCount > SHOTS.length ? `${photoCount} fotos` : `${photoCount} de ${SHOTS.length}`}</Text>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 10, rowGap: 12 }}>
          {hasCover && photoTile({
            key: "cover", uri: coverLocalUri || coverImage, label: "Portada", busy: coverUploading, progress: coverProgress, failed: !coverUploading && !coverImage,
            onEdit: () => setEditing({ type: "cover", index: 0 }), onRemove: removeCoverImage, onRetry: () => scheduleCoverUpload(coverLocalUri),
          })}
          {!hasCover && gallery.length > 0 && (
            <Pressable onPress={() => pickImageAndUpload("cover")} accessibilityRole="button" accessibilityLabel="Elegir la portada" style={{ width: tile, gap: 5 }}>
              <View style={{ height: Math.round(tile * 0.75), borderRadius: 14, borderWidth: 2, borderStyle: "dashed", borderColor: theme.accent, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="add" size={24} color={theme.accent} />
              </View>
              <Text style={{ textAlign: "center", color: theme.accent, fontSize: 13, fontWeight: "700" }}>Portada</Text>
            </Pressable>
          )}
          {gallery.map((g, i) => photoTile({
            key: `${g.localUri}-${i}`, uri: g.localUri, label: shotLabel(g.shot) || `Foto ${i + 2}`, busy: g.uploading, progress: g.progress ?? 0, failed: !g.uploading && !g.url,
            onEdit: () => setEditing({ type: "gallery", index: i }), onRemove: () => removeGalleryImage(i), onRetry: () => retryGalleryUpload(i),
          }))}
          {pendingShots.map((s) => (
            <Pressable key={s.key} onPress={() => addShot(s.key, s.label)} accessibilityRole="button" accessibilityLabel={`Agregar foto: ${s.label}`} style={({ pressed }) => ({ width: tile, gap: 5, opacity: pressed ? 0.6 : 1 })}>
              <View style={{ height: Math.round(tile * 0.75), borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: theme.inputBackground, borderWidth: 1, borderColor: theme.badgeBorder }}>
                <Ionicons name="add" size={26} color={theme.textMuted} />
              </View>
              <Text numberOfLines={1} style={{ textAlign: "center", color: theme.textMuted, fontSize: 13, fontWeight: "600" }}>{s.label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>
          {photoCount === 0 ? "Usá fotos que ya tengas o sacalas ahora: la cámara te guía en cada toma. Podés saltear las que quieras." : "Tocá una foto para recortarla, tapar la patente o mejorarla."}
        </Text>
        {photoCount > 0 && (
          <>
            <View style={{ flexDirection: "row", gap: 10 }}>
              {button("Mis fotos", () => pickImageAndUpload("gallery"), { icon: "images-outline", secondary: true, small: true, disabled: uploading })}
              {button("Cámara", () => openCamera(pendingShots[0]?.key), { icon: "camera-outline", secondary: true, small: true, disabled: uploading })}
            </View>
            {hasCover && !coverUploading && (
              <Pressable onPress={() => pickImageAndUpload("cover")} accessibilityRole="button" style={{ minHeight: 44, alignItems: "center", justifyContent: "center", marginVertical: -8 }}>
                <Text style={{ color: theme.accent, fontSize: 15, fontWeight: "700" }}>Cambiar la portada</Text>
              </Pressable>
            )}
          </>
        )}
      </View>

      <View style={[card, { gap: 12 }]}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          {cardTitle("Video")}
          {!canUploadVideo(sellerProfile?.plan || "free") && (
            <View style={{ backgroundColor: theme.accentSoft, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 99 }}>
              <Text style={{ color: theme.accentSoftText, fontSize: 13, fontWeight: "700" }}>Plan PRO</Text>
            </View>
          )}
        </View>
        {videoUri ? (
          <View style={{ height: 200, borderRadius: 16, overflow: "hidden", backgroundColor: "#000000" }}>
            <Video source={{ uri: videoUri }} style={{ width: "100%", height: "100%" }} useNativeControls resizeMode={ResizeMode.COVER} isLooping={false} shouldPlay isMuted />
            <Pressable onPress={removeVideo} hitSlop={6} accessibilityRole="button" accessibilityLabel="Sacar el video" style={{ position: "absolute", top: 8, right: 8, width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(17,24,39,0.75)" }}>
              <Ionicons name="close" size={20} color="#FFFFFF" />
            </Pressable>
          </View>
        ) : (
          <>
            <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>Una vuelta alrededor del auto, de hasta 60 segundos. Es opcional.</Text>
            <View style={{ flexDirection: "row" }}>
              {button(videoUploading ? `Subiendo el video… ${videoProgress}%` : "Elegir un video", pickVideoAndUpload, { icon: "videocam-outline", secondary: true, small: true, disabled: videoUploading })}
            </View>
          </>
        )}
      </View>
    </>
  );

  // Paso 2: datos
  const lacksKm = showMissing && !km;
  const dataStep = (
    <>
      <View style={[card, { paddingVertical: 4 }]}>
        {row("brand", { required: true })}
        {row("model", { required: true, blocked: !brand && "Primero la marca" })}
        {row("year", { required: true })}
        {row("version", { blocked: !model && "Primero el modelo" })}
        <View style={[rowStyle, line()]}>
          <Text style={{ width: 104, color: lacksKm ? errorColor : theme.textMuted, fontSize: 15, fontWeight: "600" }}>Kilómetros</Text>
          <TextInput
            value={km ? Number(km).toLocaleString("es-AR") : ""}
            onChangeText={(t) => setKm(t.replace(/\D/g, "").slice(0, 7))}
            keyboardType="number-pad"
            inputAccessoryViewButtonLabel="Listo"
            accessibilityLabel="Kilómetros"
            placeholder="Ej: 35.000"
            placeholderTextColor={lacksKm ? errorColor : theme.textMuted}
            style={{ flex: 1, minWidth: 0, minHeight: 44, padding: 0, marginRight: 28, textAlign: "right", color: theme.text, fontSize: 16, fontFamily: "Inter_800ExtraBold" }}
          />
        </View>
        {row("fuel")}
        {row("gearbox")}
        {row("body", { last: true })}
      </View>

      <View style={[card, { paddingBottom: 4 }]}>
        {cardTitle("Dónde está")}
        {row("province", { required: true })}
        {row("city", { required: true, blocked: !province && "Primero la provincia", last: true })}
      </View>

      <View style={[card, { paddingBottom: 4 }]}>
        {cardTitle("Historial y papeles")}
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20, marginTop: 4 }}>Marcá solo lo que puedas mostrar.</Text>
        {toggle("Único dueño", singleOwner, setSingleOwner)}
        {toggle("Services oficiales", serviceRecords, setServiceRecords)}
        {toggle("VTV al día", vtvValid, setVtvValid)}
        {toggle("Papeles al día", papersUpToDate, setPapersUpToDate)}
        {toggle("En garantía", warranty, setWarranty)}
        {toggle("Transferible 100% online (RUNA)", transferibleOnline, setTransferibleOnline, { last: true, hint: "Está a tu nombre como persona, sin prendas ni deudas, y tenés o vas a sacar firma digital." })}
      </View>

      <View style={[card, { gap: 12 }]}>
        {cardTitle("Descripción")}
        <TextInput
          value={details}
          onChangeText={setDetails}
          accessibilityLabel="Descripción del auto"
          placeholder="Contá el estado, los services, los extras…"
          placeholderTextColor={theme.textMuted}
          multiline
          submitBehavior="blurAndSubmit"
          returnKeyType="done"
          style={[inputStyle, { minHeight: 130, lineHeight: 22, textAlignVertical: "top" }]}
        />
        <View style={{ flexDirection: "row" }}>
          {button(loadingAI ? "Escribiendo…" : details.trim() ? "Escribirla de nuevo con IA" : "Escribirla con IA", generateDescription, { icon: "sparkles", secondary: true, small: true, disabled: loadingAI })}
        </View>
      </View>

      <View style={[card, { gap: 10 }]}>
        {cardTitle("Patente")}
        <TextInput
          value={licensePlate}
          onChangeText={(t) => setLicensePlate(t.toUpperCase().slice(0, 10))}
          accessibilityLabel="Patente, opcional"
          placeholder="AB123CD"
          placeholderTextColor={theme.textMuted}
          autoCorrect={false}
          autoCapitalize="characters"
          returnKeyType="done"
          style={[inputStyle, { minHeight: 50 }]}
        />
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>Es opcional y no se muestra en la publicación.</Text>
      </View>
    </>
  );

  // Paso 3: precio y revisión
  const market = priceSuggestion;
  const hasMarket = !market.loading && market.avg > 0;
  const priceNumber = Number(price) || 0;
  const priceTag = getPriceTag(priceNumber, market, true);
  const tooHigh = hasMarket && priceNumber > market.max * 1.5;
  const suggested = roundPrice(market.avg, currency);
  const range = [market.min, market.max].map((n) => money(roundPrice(n, currency), currency));
  const pendingTips = listingQuality.checks.filter((c) => !c.ok).slice(0, 3);
  const aiPrice = valuationResult ? Math.round((valuationResult.priceMin + valuationResult.priceMax) / 2) : 0;

  const priceStep = (
    <>
      <View style={[card, { gap: 14 }]}>
        <View accessibilityRole="radiogroup" style={{ flexDirection: "row", padding: 4, borderRadius: 18, backgroundColor: theme.inputBackground }}>
          {([["ARS", "En pesos"], ["USD", "En dólares"]] as const).map(([value, label]) => {
            const active = currency === value;
            return (
              <Pressable
                key={value}
                onPress={() => { if (!active) { setCurrency(value); setValuationResult(null); } }}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                style={{ flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: active ? theme.ink : "transparent" }}
              >
                <Text style={{ color: active ? "#FFFFFF" : theme.textMuted, fontSize: 15, fontWeight: "700" }}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }}>
          <Text style={{ color: priceNumber ? theme.price : theme.textMuted, fontSize: 30, fontWeight: "800" }}>{currency === "USD" ? "US$" : "$"}</Text>
          <TextInput
            value={price ? Number(price).toLocaleString("es-AR") : ""}
            onChangeText={(t) => setPrice(t.replace(/\D/g, "").replace(/^0+/, "").slice(0, 10))}
            keyboardType="number-pad"
            inputAccessoryViewButtonLabel="Listo"
            accessibilityLabel={currency === "USD" ? "Precio en dólares" : "Precio en pesos"}
            placeholder="0"
            placeholderTextColor={theme.textMuted}
            style={{ minWidth: 40, maxWidth: "85%", minHeight: 56, color: theme.price, fontSize: price.length > 9 ? 30 : 36, letterSpacing: -1.2, fontFamily: "Inter_800ExtraBold" }}
          />
        </View>
        {market.loading ? (
          <Text style={{ color: theme.textMuted, fontSize: 14, textAlign: "center" }}>Buscando el precio de guía…</Text>
        ) : hasMarket ? (
          <>
            {tooHigh ? (
              <Text accessibilityLiveRegion="polite" style={{ color: errorColor, fontSize: 15, lineHeight: 21, fontWeight: "600" }}>Está muy por encima de lo que vale este auto. Con este precio no se puede publicar.</Text>
            ) : priceTag ? (
              <PriceMeter tag={priceTag} market={market} />
            ) : priceNumber > 0 ? (
              <Text accessibilityLiveRegion="polite" style={{ color: errorColor, fontSize: 15, lineHeight: 21, fontWeight: "600" }}>Está muy por debajo de lo que vale este auto. Fijate que no falte un número.</Text>
            ) : null}
            <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>
              {market.source === "listings"
                ? `${market.count} autos parecidos en MatchCars van de ${range[0]} a ${range[1]}.`
                : range[0] === range[1]
                  ? `La guía de enero de 2026 marca ${range[0]} para un ${model} ${year}.`
                  : `La guía de enero de 2026 va de ${range[0]} a ${range[1]} para un ${model} ${year}, según la versión.`}
            </Text>
            {suggested !== priceNumber && (
              <View style={{ flexDirection: "row" }}>
                {button(`Usar ${money(suggested, currency)}`, () => setPrice(String(suggested)), { secondary: true, small: true })}
              </View>
            )}
          </>
        ) : (
          <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>
            {brand && model && year ? "No tenemos precio de guía para este auto. Poné el que te parezca justo." : "Cargá la marca, el modelo y el año, y te mostramos el precio de guía."}
          </Text>
        )}
      </View>

      {!!coverImage && (
        <View style={[card, { gap: 12 }]}>
          {cardTitle("Tasación con tus fotos")}
          {valuationResult ? (
            <>
              <Text style={{ color: theme.price, fontSize: 20, fontWeight: "800", letterSpacing: -0.5 }}>De {money(valuationResult.priceMin, currency)} a {money(valuationResult.priceMax, currency)}</Text>
              <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>Estado: {valuationResult.conditionLabel}, {valuationResult.conditionScore} de 10</Text>
              <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{valuationResult.priceRationale}</Text>
              {valuationResult.issues.map((issue, i) => (
                <View key={i} style={{ flexDirection: "row", gap: 8 }}>
                  <Ionicons name="alert-circle-outline" size={18} color={theme.accent} />
                  <Text style={{ flex: 1, color: theme.text, fontSize: 14, lineHeight: 20 }}>{issue}</Text>
                </View>
              ))}
              <View style={{ flexDirection: "row" }}>
                {aiPrice !== priceNumber
                  ? button(`Usar ${money(aiPrice, currency)}`, () => setPrice(String(aiPrice)), { secondary: true, small: true })
                  : button("Volver a analizar", analyzePhotos, { icon: "refresh", secondary: true, small: true, disabled: valuationLoading })}
              </View>
            </>
          ) : (
            <>
              <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>La inteligencia artificial mira el estado del auto en tus fotos y te sugiere un precio. Es gratis.</Text>
              <View style={{ flexDirection: "row" }}>
                {button(valuationLoading ? "Mirando las fotos…" : "Analizar mis fotos", analyzePhotos, { icon: "sparkles", secondary: true, small: true, disabled: valuationLoading || uploading })}
              </View>
            </>
          )}
        </View>
      )}

      <View style={[card, { paddingBottom: 4 }]}>
        {cardTitle("Condiciones")}
        {toggle("Precio conversable", negotiablePrice, setNegotiablePrice)}
        {toggle("Acepto permuta", acceptsTradeIn, setAcceptsTradeIn)}
        {acceptsTradeIn && (
          <View style={[{ gap: 6, paddingVertical: 12 }, line()]}>
            <Text style={{ color: theme.textMuted, fontSize: 14, fontWeight: "600" }}>¿Qué buscás a cambio? (opcional)</Text>
            <TextInput value={tradeInWanted} onChangeText={setTradeInWanted} accessibilityLabel="Qué buscás a cambio" placeholder="Ej: una SUV más nueva" placeholderTextColor={theme.textMuted} maxLength={120} returnKeyType="done" style={[inputStyle, { minHeight: 50 }]} />
          </View>
        )}
        {toggle("Entrega inmediata", immediateDelivery, setImmediateDelivery)}
        {toggle("Financiación posible", acceptsFinancing, setAcceptsFinancing, { hint: acceptsFinancing ? "El anticipo y las cuotas se cargan después, desde Mis autos." : undefined })}
        {row("reason", { last: true })}
      </View>

      <View style={[card, { gap: 14 }]}>
        {cardTitle(missingBefore.length ? "Todavía falta" : "Así va tu publicación")}
        {missingBefore.map((m) => (
          <Pressable key={m.label} onPress={() => { goTo(m.step); setShowMissing(true); }} accessibilityRole="button" style={({ pressed }) => ({ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, opacity: pressed ? 0.6 : 1 })}>
            <Ionicons name="alert-circle" size={20} color={errorColor} />
            <Text style={{ flex: 1, color: theme.text, fontSize: 16, fontWeight: "600" }}>{m.label[0].toUpperCase() + m.label.slice(1)}</Text>
            <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
          </Pressable>
        ))}
        {hasCover && (
          <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
            <ExpoImage source={{ uri: coverLocalUri || coverImage }} style={{ width: 96, height: 72, borderRadius: 14, backgroundColor: theme.inputBackground }} contentFit="cover" />
            <View style={{ flex: 1, gap: 2 }}>
              <Text numberOfLines={2} style={{ color: theme.title, fontSize: 17, fontWeight: "800", letterSpacing: -0.4 }}>{[brand, model, year].filter(Boolean).join(" ") || "Tu auto"}</Text>
              <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 14 }}>{[km && `${Number(km).toLocaleString("es-AR")} km`, city].filter(Boolean).join(" · ")}</Text>
              {priceNumber > 0 && <Text style={{ color: theme.price, fontSize: 17, fontWeight: "800" }}>{money(priceNumber, currency)}</Text>}
            </View>
          </View>
        )}
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>Completa al</Text>
            <Text style={{ color: theme.text, fontSize: 15, fontWeight: "800" }}>{listingQuality.score}%</Text>
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: theme.badgeBorder, overflow: "hidden" }}>
            <View style={{ width: `${listingQuality.score}%`, height: 8, backgroundColor: theme.accentBright }} />
          </View>
        </View>
        {missingBefore.length === 0 && pendingTips.map((c) => (
          <View key={c.label}>
            <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{c.label}</Text>
            {!!c.hint && <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 20 }}>{c.hint}</Text>}
          </View>
        ))}
      </View>
    </>
  );

  const titles = [
    photoCount === 0 ? <>Empecemos por las <Text style={accent}>fotos</Text>.</> : <>Van quedando <Text style={accent}>las fotos</Text>.</>,
    <>Contanos <Text style={accent}>del auto</Text>.</>,
    <>¿A cuánto <Text style={accent}>lo vendés</Text>?</>,
  ];

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.background }}>
      <GlowBackground />
      <View style={{ width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 16, paddingBottom: 8, gap: 4 }}>
        <View style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable onPress={leave} accessibilityRole="button" accessibilityLabel="Cerrar la publicación" style={{ width: 44, height: 44, marginLeft: -10, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="close" size={28} color={theme.text} />
          </Pressable>
          <Text numberOfLines={1} style={{ flex: 1, color: theme.title, fontSize: 17, fontWeight: "700" }}>{brand && model ? `Tu ${brand} ${model} ${year}`.trim() : "Publicar tu auto"}</Text>
        </View>
        <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 5 }}>
          {["Fotos", "Datos", "Precio"].map((label, i) => (
            <Pressable key={label} onPress={() => goTo(i)} accessibilityRole="tab" accessibilityLabel={`Paso ${i + 1} de 3: ${label}`} accessibilityState={{ selected: step === i }} style={{ flex: 1, minHeight: 44, justifyContent: "center", gap: 6 }}>
              <View style={{ height: 6, borderRadius: 3, backgroundColor: i <= step ? theme.accentBright : theme.badgeBorder }} />
              <Text style={{ textAlign: "center", color: step === i ? theme.text : theme.textMuted, fontSize: 14, fontWeight: step === i ? "800" : "600" }}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <KeyboardAwareScrollView
        key={step}
        style={{ flex: 1 }}
        contentContainerStyle={{ width: "100%", maxWidth: 560, alignSelf: "center", padding: 16, paddingTop: 6, paddingBottom: 24, gap: 14 }}
        keyboardShouldPersistTaps="handled"
        enableOnAndroid
        extraScrollHeight={Platform.OS === "ios" ? 60 : 0}
        keyboardDismissMode="on-drag"
      >
        <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 32, lineHeight: 37, fontWeight: "800", letterSpacing: -1.1 }}>{titles[step]}</Text>
        {[photosStep, dataStep, priceStep][step]}
        {process.env.EXPO_PUBLIC_ENABLE_CATALOG_UPLOAD === "1" && (
          <Pressable onPress={uploadCatalogToFirestore} style={{ alignSelf: "flex-end", padding: 12 }}>
            <Text style={{ color: theme.text, fontWeight: "600" }}>Cargar catálogo (dev)</Text>
          </Pressable>
        )}
      </KeyboardAwareScrollView>

      <View style={{ backgroundColor: theme.card, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 12, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 12) }}>
        <View style={{ width: "100%", maxWidth: 528, alignSelf: "center", gap: 10 }}>
          {showMissing && missingHere.length > 0 && (
            <Text accessibilityLiveRegion="polite" style={{ color: errorColor, fontSize: 14, lineHeight: 19, fontWeight: "600", textAlign: "center" }}>Te falta: {missingHere.map((m) => m.label).join(", ")}.</Text>
          )}
          <View style={{ flexDirection: "row", gap: 10 }}>
            {step === 0 && photoCount === 0 ? (
              <>
                {button("Mis fotos", () => pickImageAndUpload("gallery"), { icon: "images-outline", secondary: true })}
                {button("Abrir cámara", () => openCamera(), { icon: "camera" })}
              </>
            ) : step < 2 ? (
              button("Seguir", next)
            ) : missing.length > 0 ? (
              button(priceNumber > 0 || missingBefore.length > 0 ? "Completar lo que falta" : "Poné el precio para publicar", () => { goTo(missing[0].step); setShowMissing(true); }, { disabled: missing[0].step === 2 })
            ) : (
              button(loading ? "Publicando…" : uploading ? "Subiendo las fotos…" : "Publicar mi auto", handleSubmit, { disabled: loading || uploading || tooHigh })
            )}
          </View>
        </View>
      </View>

      <Modal visible={!!picking} transparent animationType="slide" onRequestClose={() => setPicking(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(17,24,39,0.55)" }}>
          <Pressable style={{ flex: 1, minHeight: 40 }} onPress={() => setPicking(null)} accessibilityRole="button" accessibilityLabel="Cerrar" />
          {picking && (
            <View style={{ flexShrink: 1, height: pickers[picking].options.length > 8 || pickers[picking].search ? "80%" : 90 + pickers[picking].options.length * 52 + insets.bottom, width: "100%", maxWidth: 560, alignSelf: "center", overflow: "hidden", backgroundColor: theme.card, borderTopLeftRadius: 26, borderTopRightRadius: 26 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: 20, paddingRight: 8, paddingTop: 10 }}>
                <Text accessibilityRole="header" style={{ color: theme.title, fontSize: 22, fontWeight: "800", letterSpacing: -0.6 }}>{pickers[picking].title}</Text>
                <Pressable onPress={() => setPicking(null)} accessibilityRole="button" accessibilityLabel="Cerrar la lista" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="close" size={24} color={theme.text} />
                </Pressable>
              </View>
              <SelectionModal
                key={picking}
                visible
                variant="embedded"
                title=""
                searchable={!!pickers[picking].search}
                allowAdd={!!pickers[picking].add}
                placeholder={`Buscar ${pickers[picking].title.toLowerCase()}`}
                options={pickers[picking].options}
                value={pickers[picking].value}
                onSelect={pickers[picking].onSelect}
                onClose={() => setPicking(null)}
              />
            </View>
          )}
        </KeyboardAvoidingView>
      </Modal>
      <CustomAlert
        visible={alertConfig.visible}
        title={alertConfig.title}
        message={alertConfig.message}
        type={alertConfig.type}
        showCancel={alertConfig.showCancel}
        onCancel={handleCancel}
        confirmText={alertConfig.confirmText}
        cancelText={alertConfig.cancelText}
        onClose={handleConfirm}
      />
      {editing && !!editingUri && (
        <PhotoEditor
          key={`${editing.type}${editing.index}`}
          uri={editingUri}
          uploadedUrl={editing.type === "cover" ? coverImage : editedItem?.url}
          title={editing.type === "cover" ? "Portada" : shotLabel(editedItem?.shot) ?? `Foto ${editing.index + 1}`}
          plan={sellerProfile?.plan || "free"}
          onSave={saveEditedPhoto}
          onReplace={replaceEditedPhoto}
          onPrev={editing.type === "gallery" && editing.index > 0 ? () => setEditing({ type: "gallery", index: editing.index - 1 }) : undefined}
          onNext={editing.type === "gallery" && editing.index < gallery.length - 1 ? () => setEditing({ type: "gallery", index: editing.index + 1 }) : undefined}
          onClose={() => setEditing(null)}
        />
      )}
    </SafeAreaView>
  );
}
