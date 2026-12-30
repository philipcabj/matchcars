import { BodyTypeIcon } from "@/components/BodyTypeIcon";
import { BuyerPreferencesModal } from "@/components/BuyerPreferencesModal";
import { CarCard, CarCardSkeleton } from "@/components/cards/carcard";
import { CustomAlert } from "@/components/CustomAlert";
import { DownloadAppBanner } from "@/components/DownloadAppBanner";
import { Header } from "@/components/Header";
import { FiltersSheet } from "@/components/FiltersSheet";
import { GlowBackground } from "@/components/ui/GlowBackground";
import { WebContainer } from "@/components/WebContainer";
import { cardElevation } from "@/config/theme";
import { useAuth } from "@/contexts/AuthContext";
import { useHistory } from "@/contexts/HistoryContext";
import { useTheme } from "@/contexts/ThemeContext";
import { useDebounce } from "@/hooks/useDebounce";
import { db } from "@/lib/firebase";
import { logger } from "@/lib/logger";
import { calcMatchScore } from "@/lib/matchScore";
import { parseSearchQuery } from "@/lib/ai";
import { getBoostScoreMultiplier, hasUnlimitedFeatured, hasWeekendBoost, isDealerPlan } from "@/lib/planChecks";
import { getListingYears, getUsdToArsRate } from "@/lib/pricing";
import { logSearchEvent } from "@/lib/search-analytics";
import type { BuyerPreferences } from "@/types/user";
import type { Vehicle } from "@/types/vehicle";
import { safeDate } from "@/utils/dateUtils";
import { priceDropPercent } from "@/lib/priceDrop";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { loadVehiclesCache, saveVehiclesCache } from "@/lib/offlineCache";
import { useLocalSearchParams, useRouter } from "expo-router";
import { DocumentSnapshot, arrayRemove, arrayUnion, collection, deleteDoc, doc, documentId, getDoc, getDocs, increment, limit, onSnapshot, query, serverTimestamp, setDoc, startAfter, Timestamp, updateDoc, where } from "firebase/firestore";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Platform, Pressable, RefreshControl, ScrollView, TextInput, View } from "react-native";
import { Image } from "expo-image";
import { toVehicle } from "@/lib/toVehicle";
import { Text } from "@/components/ui/Text";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import * as CarModelsAr from "../../config/carModelsAr";

type SortKey = "relevance" | "price_asc" | "price_desc" | "year_desc" | "km_asc" | "newest";
const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: "relevance", label: "Sugeridos" },
  { key: "newest", label: "Más nuevos" },
  { key: "price_asc", label: "Menor precio" },
  { key: "price_desc", label: "Mayor precio" },
  { key: "year_desc", label: "Más modernos" },
  { key: "km_asc", label: "Menos km" },
];
// Fallback aproximado del dólar solo para ordenar por precio mezclando ARS/USD
// hasta que getUsdToArsRate() responde. No se muestra en ningún lado.
const USD_ARS_FALLBACK = 1000;

function priceInArs(v: Vehicle, rate: number): number {
  const p = Number(v.price) || 0;
  return v.currency === "USD" ? p * rate : p;
}

function sortVehicles(list: Vehicle[], sortBy: SortKey, rate: number): Vehicle[] {
  if (sortBy === "relevance") return list; // ya viene por boost/recencia/match
  const arr = [...list];
  switch (sortBy) {
    case "price_asc":
      return arr.sort((a, b) => priceInArs(a, rate) - priceInArs(b, rate));
    case "price_desc":
      return arr.sort((a, b) => priceInArs(b, rate) - priceInArs(a, rate));
    case "year_desc":
      return arr.sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
    case "km_asc":
      return arr.sort((a, b) => (Number(a.km) || Infinity) - (Number(b.km) || Infinity));
    case "newest":
      return arr.sort(
        (a, b) => ((b.createdAt as any)?.toMillis?.() ?? 0) - ((a.createdAt as any)?.toMillis?.() ?? 0)
      );
    default:
      return list;
  }
}
import { PROVINCES } from "@/config/locations";
import { BODY_TYPE_OPTIONS, BodyType, ELECTRIC_CHIP_IMAGE, ELECTRIC_CHIP_LABEL, ELECTRIC_FUELS } from "@/config/bodyTypes";

export default function AutosPublicTab() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams();
  const owner = (params?.owner as string) || undefined;
  const favOf = (params?.favOf as string) || undefined;
  const { user, profile, blockedUserIds } = useAuth();
  const { viewedIds } = useHistory();
  const [buyerPrefs, setBuyerPrefs] = useState<BuyerPreferences | undefined>(undefined);
  const [showPrefsModal, setShowPrefsModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(false);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [lastDoc, setLastDoc] = useState<DocumentSnapshot | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [userNamesCache, setUserNamesCache] = useState<Record<string, string>>({}); // New Cache State
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [likesRemaining, setLikesRemaining] = useState<number>(10);
  // Buscador de texto libre — separado de los filtros por dropdown de abajo,
  // siempre visible arriba de la lista. Delay más largo que el de los
  // dropdowns (300ms) porque acá cada disparo también escribe a Firestore
  // (ver logSearchEvent), no solo filtra en memoria.
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearchQuery = useDebounce(searchQuery, 800);
  const lastLoggedSearchRef = React.useRef<string>("");
  const [provinceFilter, setProvinceFilter] = useState("");
  const [brandFilter, setBrandFilter] = useState("");
  const [modelFilter, setModelFilter] = useState("");
  const [yearMin, setYearMin] = useState("");
  const [yearMax, setYearMax] = useState("");
  const [priceMin, setPriceMin] = useState("");
  const [priceMax, setPriceMax] = useState("");
  const [kmMin, setKmMin] = useState("");
  const [kmMax, setKmMax] = useState("");
  const [financingFilter, setFinancingFilter] = useState<"all" | "financed" | "not_financed">("all");
  const [fuelFilter, setFuelFilter] = useState("");
  const [bodyTypeFilter, setBodyTypeFilter] = useState<BodyType | "">("");
  // Chip "Eléctrico": filtro aparte del de combustible (eléctricos + híbridos).
  const [electricFilter, setElectricFilter] = useState(false);
  
  const [makesRemote, setMakesRemote] = useState<string[]>([]);
  const [modelsRemote, setModelsRemote] = useState<string[]>([]);
  // Years that currently have an active listing (scoped to the selected brand/model, if any),
  // so the year filter doesn't offer years with nothing to find. Falls back to the generic
  // 40-year range while loading or if the lookup comes back empty.
  const [yearFilterOptions, setYearFilterOptions] = useState<number[] | null>(null);
  const [yearFilterLoading, setYearFilterLoading] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [smartSearching, setSmartSearching] = useState(false);
  const [smartSummary, setSmartSummary] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortKey>("relevance");
  // Atajos de la fila de arriba: no se guardan, son para mirar un rato.
  const [quick, setQuick] = useState<"" | "drops" | "trade">("");
  const [usdArsRate, setUsdArsRate] = useState<number>(USD_ARS_FALLBACK);

  useEffect(() => {
    getUsdToArsRate()
      .then((r) => { if (r?.rate) setUsdArsRate(r.rate); })
      .catch(() => {});
  }, []);
  const [filterCurrency, setFilterCurrency] = useState<"ARS" | "USD" | undefined>(undefined);
  
  // Persistence for Filters
  const STORAGE_KEY_FILTERS = `matchcars_filters_${user?.uid || 'guest'}`;

  const saveFilters = async (filters: any) => {
    try {
      await AsyncStorage.setItem(STORAGE_KEY_FILTERS, JSON.stringify(filters));
    } catch (e) {
      console.error("Error saving filters:", e);
    }
  };

  const loadSavedFilters = async () => {
    try {
      const saved = await AsyncStorage.getItem(STORAGE_KEY_FILTERS);
      if (saved) {
        const f = JSON.parse(saved);
        if (f.province) setProvinceFilter(f.province);
        if (f.brand) {
            setBrandFilter(f.brand);
            loadModels(f.brand);
        }
        if (f.model) setModelFilter(f.model);
        if (f.yearMin) setYearMin(f.yearMin);
        if (f.yearMax) setYearMax(f.yearMax);
        if (f.priceMin) setPriceMin(f.priceMin);
        if (f.priceMax) setPriceMax(f.priceMax);
        if (f.kmMin) setKmMin(f.kmMin);
        if (f.kmMax) setKmMax(f.kmMax);
        if (f.financing) setFinancingFilter(f.financing);
        if (f.fuel) setFuelFilter(f.fuel);
        if (f.bodyType) setBodyTypeFilter(f.bodyType);
        if (f.electric) setElectricFilter(true);
        if (f.currency) setFilterCurrency(f.currency);
        if (f.sort && SORT_OPTIONS.some((o) => o.key === f.sort)) setSortBy(f.sort);
        
      }
    } catch (e) {
      console.error("Error loading filters:", e);
    }
  };

  const clearFilters = async () => {
    setProvinceFilter("");
    setBrandFilter("");
    setModelFilter("");
    setYearMin("");
    setYearMax("");
    setPriceMin("");
    setPriceMax("");
    setKmMin("");
    setKmMax("");
    setFinancingFilter("all");
    setFuelFilter("");
    setBodyTypeFilter("");
    setElectricFilter(false);
    setQuick("");
    setFilterCurrency(undefined);
    setModelsRemote([]);
    setSmartSummary(null);
    try {
      await AsyncStorage.removeItem(STORAGE_KEY_FILTERS);
    } catch (e) {
      console.error("Error clearing filters:", e);
    }
  };

  // Búsqueda en lenguaje natural: manda el texto a la Cloud Function parseSearch
  // y aplica los filtros que devuelve.
  const runSmartSearch = async () => {
    const q = searchQuery.trim();
    if (q.length < 3 || smartSearching) return;
    setSmartSearching(true);
    try {
      const res = await parseSearchQuery(q);
      const f = res?.filters;
      if (!f || Object.keys(f).length === 0) {
        setSmartSummary("No entendí bien — probá con otras palabras.");
        return;
      }
      if (f.brand) { setBrandFilter(f.brand); loadModels(f.brand); }
      if (f.model) setModelFilter(f.model);
      if (f.province) setProvinceFilter(f.province);
      if (f.fuelType) setFuelFilter(f.fuelType);
      if (f.minYear) setYearMin(String(f.minYear));
      if (f.maxYear) setYearMax(String(f.maxYear));
      if (f.maxPrice) {
        setFilterCurrency(f.currency === "USD" ? "USD" : "ARS");
        setPriceMax(String(f.maxPrice));
      }
      if (f.financing) setFinancingFilter("financed");
      setSmartSummary(res?.summary || null);
      setSearchQuery("");
    } catch {
      setSmartSummary("No se pudo procesar la búsqueda.");
    } finally {
      setSmartSearching(false);
    }
  };

  // Effect to load filters on mount
  useEffect(() => {
    loadSavedFilters();
  }, [user?.uid]);

  // Seed UI from cache while Firestore loads (stale-while-revalidate)
  useEffect(() => {
    loadVehiclesCache().then((cached) => {
      if (cached && cached.length > 0) {
        setVehicles(cached);
        setLoading(false);
      }
    });
  }, []);

  const activeFilterCount = [
    provinceFilter !== "",
    brandFilter !== "",
    modelFilter !== "",
    yearMin !== "" || yearMax !== "",
    priceMin !== "" || priceMax !== "",
    kmMin !== "" || kmMax !== "",
    fuelFilter !== "",
    bodyTypeFilter !== "",
    electricFilter,
    filterCurrency !== undefined,
    financingFilter !== "all",
  ].filter(Boolean).length;
  const hasActiveFilters = activeFilterCount > 0;

  // Effect to save filters whenever they change
  useEffect(() => {
    const timer = setTimeout(() => {
      const currentFilters = {
        province: provinceFilter,
        brand: brandFilter,
        model: modelFilter,
        yearMin,
        yearMax,
        priceMin,
        priceMax,
        kmMin,
        kmMax,
        financing: financingFilter,
        fuel: fuelFilter,
        bodyType: bodyTypeFilter,
        electric: electricFilter ? "1" : "",
        currency: filterCurrency,
        sort: sortBy,
      };
      saveFilters(currentFilters);
    }, 1000); // Debounce save
    return () => clearTimeout(timer);
  }, [provinceFilter, brandFilter, modelFilter, yearMin, yearMax, priceMin, priceMax, kmMin, kmMax, financingFilter, fuelFilter, bodyTypeFilter, electricFilter, filterCurrency, sortBy]);

  // Reset onboarding cuando el usuario inicia sesión si es necesario.

  const [refreshing, setRefreshing] = useState(false);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const [recentVehicles, setRecentVehicles] = useState<Vehicle[]>([]);

  // Sync buyer preferences from profile
  useEffect(() => {
    if (profile?.buyerPreferences) {
      setBuyerPrefs(profile.buyerPreferences);
    }
  }, [profile?.buyerPreferences]);

  // Auto-show preferences modal once for logged-in users without preferences
  useEffect(() => {
    if (!user || profile?.buyerPreferences) return;
    const key = `matchcars_prefs_seen_${user.uid}`;
    AsyncStorage.getItem(key).then((val) => {
      if (!val) {
        setShowPrefsModal(true);
        AsyncStorage.setItem(key, "1").catch(() => {});
      }
    }).catch(() => {});
  }, [user, profile?.buyerPreferences]);

  const onRefresh = React.useCallback(async () => {
    setRefreshing(true);
    try {
        await loadMakes();
        if (brandFilter) await loadModels(brandFilter);
        setRefreshTrigger(t => t + 1);
    } catch (e) {
        console.error(e);
    } finally {
        setRefreshing(false);
    }
  }, [brandFilter]);

  const loadMore = React.useCallback(async () => {
    if (loadingMore || !hasMore || !lastDoc) return;
    setLoadingMore(true);
    try {
      const PAGE_SIZE = 20;
      const q = query(
        collection(db, "vehicles"),
        where("published", "==", true),
        startAfter(lastDoc),
        limit(PAGE_SIZE)
      );
      const snap = await getDocs(q);
      const now = new Date();
      const isWeekend = now.getDay() === 0 || now.getDay() === 6;
      const newItems: Vehicle[] = [];

      snap.forEach((docSnap) => {
        const data: any = docSnap.data();
        if (data.userId && blockedUserIds.includes(data.userId)) return;
        newItems.push(toVehicle(docSnap.id, data));
      });

      setVehicles(prev => {
        const existingIds = new Set(prev.map(v => v.id));
        const merged = [...prev, ...newItems.filter(v => !existingIds.has(v.id))];
        // Re-sort entire list by boost score
        return merged.sort((a, b) => {
          const score = (v: Vehicle) => {
            let s = getBoostScoreMultiplier(v.userPlan ?? "");
            if (v.isFeatured && !hasUnlimitedFeatured(v.userPlan ?? "")) s += 500;
            if (isWeekend && hasWeekendBoost(v.userPlan ?? "")) s += 300;
            return s;
          };
          const diff = score(b) - score(a);
          if (diff !== 0) return diff;
          const tA = (a.createdAt as any)?.toMillis?.() ?? 0;
          const tB = (b.createdAt as any)?.toMillis?.() ?? 0;
          return tB - tA;
        });
      });
      setLastDoc(snap.docs[snap.docs.length - 1] ?? null);
      setHasMore(snap.docs.length === PAGE_SIZE);
    } catch (e) {
      console.error("Error loading more vehicles:", e);
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasMore, lastDoc, blockedUserIds]);

  useEffect(() => {
    const fetchRecentVehicles = async () => {
      if (!viewedIds || viewedIds.length === 0) {
        setRecentVehicles([]);
        return;
      }
      try {
        const ids = viewedIds.slice(0, 3);
        const q = query(
          collection(db, "vehicles"),
          where(documentId(), "in", ids)
        );
        const snap = await getDocs(q);
        const allDocs: any[] = [];
        snap.forEach((d) => allDocs.push({ id: d.id, ...d.data() }));
        const sorted = ids
          .map((id) => allDocs.find((v) => v.id === id))
          .filter((v) => v !== undefined) as Vehicle[];
        setRecentVehicles(sorted);
      } catch (e) {
        console.error(e);
        setRecentVehicles([]);
      }
    };
    fetchRecentVehicles();
  }, [viewedIds]);
  
  const [alertConfig, setAlertConfig] = useState({
    visible: false, 
    title: "", 
    message: "", 
    type: "info" as "success" | "error" | "info" | "warning",
    onClose: () => {}
  });

  const showAlert = (title: string, message: string, type: "success" | "error" | "info" | "warning" = "info", onClose = () => {}) => {
    setAlertConfig({ visible: true, title, message, type, onClose });
  };

  const closeAlert = () => {
    setAlertConfig(prev => ({ ...prev, visible: false }));
    if (alertConfig.onClose) alertConfig.onClose();
  };

  type CarArItem = { make: string; model: string };
  const RAW_CATALOG = (CarModelsAr as any)?.CAR_MODELS_AR;
  const MODELS_AR: CarArItem[] = Array.isArray(RAW_CATALOG) ? (RAW_CATALOG as CarArItem[]) : [];
  const DEFAULT_MAKES: string[] = MODELS_AR.length ? Array.from(new Set(MODELS_AR.map((x) => x.make))).sort() : [
    "Toyota","Volkswagen","Ford","Chevrolet","Peugeot","Renault","Fiat","Honda","Hyundai","Nissan"
  ];
  
  const combinedMakes = React.useMemo(() => {
    // El catálogo remoto repite algunas marcas en mayúsculas ("CHEVROLET").
    const known = new Set(DEFAULT_MAKES.map((m) => m.toLowerCase()));
    return [...DEFAULT_MAKES, ...new Set(makesRemote.filter((m) => !known.has(m.toLowerCase())))].sort();
  }, [DEFAULT_MAKES, makesRemote]);

  const DEFAULT_MODELS_BY_MAKE: Record<string, string[]> = MODELS_AR.length ? MODELS_AR.reduce((acc, item) => {
    const list = acc[item.make] || [];
    if (!list.includes(item.model)) list.push(item.model);
    acc[item.make] = list;
    return acc;
  }, {} as Record<string, string[]>) : {};
  const CURRENT_YEAR = new Date().getFullYear();
  const YEAR_OPTIONS: number[] = Array.from({ length: 40 }, (_, i) => CURRENT_YEAR - i);
  const PRICE_STEPS_ARS: number[] = [4000000, 6000000, 8000000, 10000000, 15000000, 20000000, 30000000, 50000000, 80000000, 120000000];
  const PRICE_STEPS_USD: number[] = [3000, 5000, 8000, 10000, 15000, 20000, 30000, 50000, 80000];
  const ACTIVE_PRICE_STEPS: number[] = filterCurrency === "ARS" ? PRICE_STEPS_ARS : filterCurrency === "USD" ? PRICE_STEPS_USD : [];
  const KM_STEPS: number[] = [0, 10000, 20000, 50000, 80000, 100000, 150000, 200000, 300000];

  const filteredVehicles = vehicles.filter((v) => {
    const favMatch = !favOf || favoriteIds.has(v.id);
    const ownerMatch = !owner || v.userId === owner;
    const notMineMatch = owner || favOf ? true : (!user || v.userId !== user.uid);
    const brandMatch = (v.brand || "").toLowerCase().includes(brandFilter.toLowerCase());
    const modelMatch = (v.model || "").toLowerCase().includes(modelFilter.toLowerCase());
    const prov = (v.location?.province || v.province || "").toLowerCase();
    const pf = provinceFilter.toLowerCase();
    const provinceMatch = !pf || prov.includes(pf) || (pf === "caba" && (prov.includes("caba") || prov.includes("ciudad autónoma de buenos aires") || prov.includes("capital federal")));
    const y = Number(v.year);
    const yMin = yearMin ? Number(yearMin) : undefined;
    const yMax = yearMax ? Number(yearMax) : undefined;
    const yearMatch = (!yMin || (!isNaN(y) && y >= yMin)) && (!yMax || (!isNaN(y) && y <= yMax));
    const p = Number(v.price);
    const pMin = priceMin ? Number(priceMin) : undefined;
    const pMax = priceMax ? Number(priceMax) : undefined;
    const currencyMatch = !filterCurrency || v.currency === filterCurrency;
    const priceActive = !!filterCurrency && (!!pMin || !!pMax);
    const priceMatch = (!priceActive || (currencyMatch && (!pMin || (!isNaN(p) && p >= pMin)) && (!pMax || (!isNaN(p) && p <= pMax))));
    const k = Number(v.km);
    const kMin = kmMin ? Number(kmMin) : undefined;
    const kMax = kmMax ? Number(kmMax) : undefined;
    const kmMatch = (!kMin || (!isNaN(k) && k >= kMin)) && (!kMax || (!isNaN(k) && k <= kMax));
    const finMatch = financingFilter === "all" ? true : financingFilter === "financed" ? v.acceptsFinancing === true : v.acceptsFinancing !== true;
    const fuelMatch = !fuelFilter || (v.fuelType || (v as any).fuel || "").toLowerCase() === fuelFilter.toLowerCase();
    const bodyTypeMatch = !bodyTypeFilter || (v.bodyType || "").toLowerCase() === bodyTypeFilter.toLowerCase();
    const electricMatch = !electricFilter || ELECTRIC_FUELS.includes((v.fuelType || (v as any).fuel || "").toLowerCase());
    const currencyListMatch = !filterCurrency || v.currency === filterCurrency;
    // Buscador de texto libre — mismo criterio de substring que ya usan
    // brandMatch/modelMatch arriba, pero contra varios campos a la vez.
    const sq = debouncedSearchQuery.trim().toLowerCase();
    const searchMatch =
      !sq ||
      (v.brand || "").toLowerCase().includes(sq) ||
      (v.model || "").toLowerCase().includes(sq) ||
      (v.version || "").toLowerCase().includes(sq) ||
      (v.description || "").toLowerCase().includes(sq);

    const quickMatch = !quick || (quick === "trade" ? !!v.acceptsTradeIn : priceDropPercent(v) > 0);

    // Exclude sold and unpublished vehicles from the public index
    // Note: If 'owner' or 'favOf' params are present, we might want different behavior,
    // but generally sold cars shouldn't appear in the main feed.
    const statusMatch = v.status !== 'sold' && v.status !== 'deleted' && v.status !== 'blocked' && v.status !== 'rejected' && v.published !== false;

    return favMatch && ownerMatch && notMineMatch && brandMatch && modelMatch && provinceMatch && yearMatch && currencyListMatch && priceMatch && kmMatch && finMatch && fuelMatch && bodyTypeMatch && electricMatch && searchMatch && quickMatch && statusMatch;
  });

  // Orden elegido por el usuario. "Sugeridos" respeta el orden con el que
  // llegan (boost / recencia / match score).
  const displayVehicles = React.useMemo(
    () => sortVehicles(filteredVehicles, sortBy, usdArsRate),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filteredVehicles, sortBy, usdArsRate]
  );

  // Captura de búsquedas (texto + filtros) para el futuro widget de "lo más
  // buscado" en el dashboard de agencias — ver lib/search-analytics.ts.
  // Se dispara solo cuando la combinación búsqueda+filtros realmente
  // cambió (no en cada render ni cuando lo único que cambió fue la
  // cantidad de resultados por paginación).
  React.useEffect(() => {
    const filters = {
      brand: brandFilter || undefined,
      model: modelFilter || undefined,
      province: provinceFilter || undefined,
      fuelType: fuelFilter || undefined,
      bodyType: bodyTypeFilter || undefined,
      electric: electricFilter || undefined,
      minPrice: priceMin ? Number(priceMin) : undefined,
      maxPrice: priceMax ? Number(priceMax) : undefined,
      minYear: yearMin ? Number(yearMin) : undefined,
      maxYear: yearMax ? Number(yearMax) : undefined,
      financing: financingFilter !== "all" ? true : undefined,
      currency: filterCurrency,
    };
    const signature = JSON.stringify({ q: debouncedSearchQuery.trim(), filters });
    if (signature === lastLoggedSearchRef.current) return;
    lastLoggedSearchRef.current = signature;
    logSearchEvent(debouncedSearchQuery, filters, filteredVehicles.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearchQuery, brandFilter, modelFilter, provinceFilter, fuelFilter, bodyTypeFilter, electricFilter, priceMin, priceMax, yearMin, yearMax, financingFilter, filterCurrency]);

  // Auto-load more pages when active filters produce fewer than PAGE_SIZE results
  // shortcut: para ordenar de verdad hay que tener todos los avisos; con pocos
  // cientos alcanza, con miles hay que ordenar en la consulta.
  const PAGE_SIZE_CONST = 20;
  React.useEffect(() => {
    if (!loading && !loadingMore && hasMore && (sortBy !== "relevance" || filteredVehicles.length < PAGE_SIZE_CONST)) {
      loadMore();
    }
  }, [filteredVehicles.length, hasMore, loading, loadingMore, sortBy]);

  async function loadMakes() {
    try {
      const snap = await getDocs(collection(db, "catalog", "default", "makes"));
      const arr: string[] = [];
      if (snap && (snap as any).forEach) {
        snap.forEach((d) => {
          const data = d.data() as any;
          const name = data?.name || d.id;
          if (name) arr.push(name);
        });
      }
      setMakesRemote(arr);
    } catch {
      setMakesRemote([]);
    }
  }

  async function loadModels(make: string) {
    try {
      const snap = await getDocs(collection(db, "catalog", "default", "makes", make, "models"));
      const arr: string[] = [];
      if (snap && (snap as any).forEach) {
        snap.forEach((d) => {
          const data = d.data() as any;
          const name = data?.name || d.id;
          if (name) arr.push(name);
        });
      }
      const local = DEFAULT_MODELS_BY_MAKE[make] || [];
      const combined = Array.from(new Set([...local, ...arr])).sort();
      setModelsRemote(combined);
    } catch {
      setModelsRemote(DEFAULT_MODELS_BY_MAKE[make] || []);
    }
  }

  async function loadYearFilterOptions() {
    setYearFilterLoading(true);
    try {
      const years = await getListingYears(brandFilter || undefined, modelFilter || undefined);
      setYearFilterOptions(years.length > 0 ? years : null);
    } catch {
      setYearFilterOptions(null);
    } finally {
      setYearFilterLoading(false);
    }
  }

  useEffect(() => {
    const PAGE_SIZE = 20;
    setVehicles([]);
    setLastDoc(null);
    setHasMore(true);

    const ref = query(
      collection(db, "vehicles"),
      where("published", "==", true),
      limit(PAGE_SIZE)
    );
    const unsub = onSnapshot(ref, (snap) => {
      const items: Vehicle[] = [];

      snap.forEach((doc) => {
        const data: any = doc.data();

        // Filter blocked users
        if (data.userId && blockedUserIds.includes(data.userId)) {
          return;
        }

        const mapped = toVehicle(doc.id, data);

        // Lazy expiration check (7 days) for non-dealers
        if (mapped.isFeatured && data.featuredAt && !hasUnlimitedFeatured(mapped.userPlan ?? "")) {
          try {
             const featDate = safeDate(data.featuredAt);
             if (featDate) {
                 const now = new Date();
                 const diffTime = Math.abs(now.getTime() - featDate.getTime());
                 const diffDays = diffTime / (1000 * 60 * 60 * 24);
                 
                 if (diffDays > 7) {
                   mapped.isFeatured = false;
                   // Background update to cleanup DB
                   updateDoc(doc.ref, { isFeatured: false }).catch(e => logger.log("Auto-expire failed", e));
                 }
             }
          } catch (e) {
            logger.log("Error checking expiration", e);
          }
        }

        items.push(mapped);
      });
      
      // Ordenamiento Avanzado: Boosts y Destacados
      const now = new Date();
      const isWeekend = now.getDay() === 0 || now.getDay() === 6; // 0=Sun, 6=Sat

      const getBoostScore = (v: Vehicle) => {
        let score = 0;
        
        // Base boost from plan
        score += getBoostScoreMultiplier(v.userPlan ?? "");

        if (v.isFeatured && !hasUnlimitedFeatured(v.userPlan ?? "")) {
          score += 500;
        }

        if (isWeekend && hasWeekendBoost(v.userPlan ?? "")) {
          score += 300;
        }

        return score;
      };

      items.sort((a, b) => {
        const scoreA = getBoostScore(a);
        const scoreB = getBoostScore(b);

        if (scoreA !== scoreB) {
          return scoreB - scoreA; // Mayor score primero
        }

        // Si hay empate en score, fecha descendente
        const timeA = (a.createdAt as any)?.toMillis ? (a.createdAt as any).toMillis() : 0;
        const timeB = (b.createdAt as any)?.toMillis ? (b.createdAt as any).toMillis() : 0;
        return timeB - timeA;
      });

      setVehicles(items);
      setLastDoc(snap.docs[snap.docs.length - 1] ?? null);
      setHasMore(snap.docs.length === PAGE_SIZE);
      setLoading(false);
      setIsOffline(false);
      saveVehiclesCache(items);
    }, (error) => {
        console.error("Error fetching vehicles:", error);
        setIsOffline(true);
        setLoading(false);
    });

    return () => unsub();
  }, [blockedUserIds, refreshTrigger]);

    // Effect to fetch missing user names (if they look like emails)
    useEffect(() => {
        if (vehicles.length === 0) return;

        const idsToFetch = new Set<string>();
        vehicles.forEach(v => {
            if (!v.userId || userNamesCache[v.userId]) return;
            // Always fetch for dealer plans to resolve agencyName
            if (isDealerPlan(v.userPlan ?? "")) {
                idsToFetch.add(v.userId);
                return;
            }
            // For regular users fetch only if userName is missing, looks like email, or is generic
            if (!v.userName || v.userName.includes('@') || v.userName === 'Usuario') {
                idsToFetch.add(v.userId);
            }
        });

        if (idsToFetch.size === 0) return;

        const fetchNames = async () => {
            const newNames: Record<string, string> = {};
            
            const promises = Array.from(idsToFetch).map(async (uid) => {
                try {
                    const userDoc = await getDoc(doc(db, "users", uid));
                    if (userDoc.exists()) {
                        const u = userDoc.data();
                        let fullName = "Usuario MatchCars";
                        // Agency name takes priority for dealer plans
                        if (u.agencyName) {
                            fullName = u.agencyName;
                        } else if (u.firstName && u.lastName) {
                            fullName = `${u.firstName} ${u.lastName}`.trim();
                        } else if (u.displayName) {
                            fullName = u.displayName;
                        } else if (u.firstName) {
                            fullName = u.firstName;
                        }

                        newNames[uid] = fullName;
                    } else {
                         // User not found
                         newNames[uid] = "Usuario MatchCars";
                    }
                } catch (e) {
                    console.error(`Error fetching user ${uid}`, e);
                }
            });

            await Promise.all(promises);

            if (Object.keys(newNames).length > 0) {
                setUserNamesCache(prev => ({ ...prev, ...newNames }));
            }
        };

        fetchNames();
    }, [vehicles, userNamesCache]);

  useEffect(() => {
    const uid = favOf || user?.uid;
    if (!uid) {
      setFavoriteIds(new Set());
      setLikesRemaining(10);
      return;
    }
    const favRef = collection(db, "users", uid, "favorites");
    const unsub = onSnapshot(favRef, (snap) => {
      const ids = new Set<string>();
      snap.forEach((d) => {
        ids.add(d.id);
      });
      setFavoriteIds(ids);
      if (!favOf) {
        let todayCount = 0;
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        snap.forEach((d) => {
          const data = d.data() as any;
          const ts: Timestamp | undefined = data?.createdAt;
          if (ts && ts.toDate() >= start) {
            todayCount += 1;
          }
        });
        setLikesRemaining(Math.max(0, 10 - todayCount));
      }
    });
    return () => unsub();
  }, [user, favOf]);

  const toggleFavorite = async (vehicleId: string, vehicleOwnerId?: string) => {
    if (!user) {
      router.push("/login");
      return;
    }
    const ref = doc(db, "users", user.uid, "favorites", vehicleId);
    const vRef = doc(db, "vehicles", vehicleId);
    const isFav = favoriteIds.has(vehicleId);
    if (isFav) {
      await deleteDoc(ref);
      try {
        await updateDoc(vRef, { 
          likedBy: arrayRemove(user.uid),
          likesCount: increment(-1) 
        });
      } catch (e) {
        // Fallback: si falla el decremento (ej. por ser negativo), intentamos solo actualizar la lista
        try {
          await updateDoc(vRef, { likedBy: arrayRemove(user.uid) });
        } catch (e2) {
          console.error("Error removing like from vehicle:", e2);
        }
      }
    } else {
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const favRef = collection(db, "users", user.uid, "favorites");
      const q = query(favRef, where("createdAt", ">=", Timestamp.fromDate(start)));
      const snap = await getDocs(q);
      if (snap.size >= 10) {
        showAlert("Límite diario", "Sólo podés dar hasta 10 likes por día.", "warning");
        return;
      }
      await setDoc(ref, { vehicleId, createdAt: serverTimestamp(), userId: user.uid, vehicleOwnerId: vehicleOwnerId ?? null });
      try {
        await updateDoc(vRef, { 
          likedBy: arrayUnion(user.uid),
          likesCount: increment(1)
        });
      } catch (e) {
        // Fallback
        try {
          await updateDoc(vRef, { likedBy: arrayUnion(user.uid) });
        } catch (e2) {
          console.error("Error adding like to vehicle:", e2);
        }
      }
    }
  };

  const smartReady = searchQuery.trim().length > 8 && searchQuery.trim().includes(" ");
  const hasPrefs = !!buyerPrefs && Object.values(buyerPrefs).some(Boolean);
  const isNative = Platform.OS !== "web";
  const sortLabel = SORT_OPTIONS.find((o) => o.key === sortBy)?.label ?? "";
  const customSort = sortBy !== "relevance" && sortBy !== "newest";
  const priceSign = filterCurrency === "USD" ? "US$" : "$";
  const thousands = (n: string) => Number(n).toLocaleString("es-AR");
  const activeNames = [
    brandFilter, modelFilter, provinceFilter, fuelFilter,
    yearMin && `${yearMin} o más nuevo`, yearMax && `${yearMax} o más viejo`,
    priceMin && `más de ${priceSign} ${thousands(priceMin)}`, priceMax && `hasta ${priceSign} ${thousands(priceMax)}`,
    kmMin && `más de ${thousands(kmMin)} km`, kmMax && `hasta ${thousands(kmMax)} km`,
    financingFilter === "financed" ? "con financiación" : financingFilter === "not_financed" ? "sin financiación" : "",
    filterCurrency && !priceMin && !priceMax && (filterCurrency === "USD" ? "en dólares" : "en pesos"),
  ].filter(Boolean).join(" · ");

  const steps = (list: number[], unit = "") => list.map((n) => ({ value: String(n), label: `${n.toLocaleString("es-AR")}${unit}` }));
  const same = (list: string[]) => list.map((v) => ({ value: v, label: v }));
  const years = yearFilterOptions ?? YEAR_OPTIONS;
  const priceHint = filterCurrency ? undefined : "Elegí la moneda";

  const chips = [
    { key: "all", label: "Sugeridos", selected: !quick && sortBy === "relevance", onPress: () => { setQuick(""); setSortBy("relevance"); } },
    { key: "newest", label: "Recientes", selected: !quick && sortBy === "newest", onPress: () => { setQuick(""); setSortBy("newest"); } },
    ...(customSort ? [{ key: "sort", label: sortLabel, selected: !quick, onPress: () => setFiltersOpen(true) }] : []),
    { key: "drops", label: "Bajaron de precio", selected: quick === "drops", onPress: () => setQuick(quick === "drops" ? "" : "drops") },
    { key: "trade", label: "Permutan", selected: quick === "trade", onPress: () => setQuick(quick === "trade" ? "" : "trade") },
    ...(isNative && !profile?.hideHomeRecentlyViewed && recentVehicles.length > 0
      ? [{ key: "seen", label: "Los que viste", selected: false, onPress: () => router.push("/(screens)/recently-viewed") }]
      : []),
    ...(isNative && user && hasPrefs ? [{ key: "prefs", label: "Lo que busco", selected: false, onPress: () => setShowPrefsModal(true) }] : []),
  ];

  const listHeader = (
    <View style={{ gap: 12, paddingBottom: 14 }}>
      {/* Los seis a la vista, sin deslizar. Fondo claro también de noche: las ilustraciones son a color. */}
      <View style={{ flexDirection: "row", backgroundColor: "#FFFFFF", borderRadius: 16, padding: 2 }}>
        {[...BODY_TYPE_OPTIONS, ELECTRIC_CHIP_LABEL].map((bt) => {
          // "Eléctrico" no es una carrocería: prende su propio filtro (combustible).
          const isElectric = bt === ELECTRIC_CHIP_LABEL;
          const selected = isElectric ? electricFilter : bodyTypeFilter === bt;
          return (
            <Pressable
              key={bt}
              onPress={() => (isElectric ? setElectricFilter(!selected) : setBodyTypeFilter(selected ? "" : (bt as BodyType)))}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={bt}
              style={{ flexGrow: 1, alignItems: "center", gap: 2, paddingVertical: 4, borderRadius: 14, backgroundColor: selected ? "#FFEDE0" : "#FFFFFF", borderWidth: 1.5, borderColor: selected ? "#EA580C" : "#FFFFFF" }}
            >
              <View style={{ width: 52, height: 26 }}>
                {isElectric ? (
                  <Image source={ELECTRIC_CHIP_IMAGE} style={{ width: "100%", height: "100%" }} contentFit="contain" />
                ) : (
                  <BodyTypeIcon type={bt as BodyType} />
                )}
              </View>
              <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.1} style={{ color: selected ? "#9A3412" : "#111827", fontSize: 11, fontWeight: "600", letterSpacing: -0.3 }}>{bt}</Text>
            </Pressable>
          );
        })}
      </View>

      {!favOf && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -16 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
          {chips.map((chip) => (
            <Pressable
              key={chip.key}
              onPress={chip.onPress}
              accessibilityRole="button"
              accessibilityState={{ selected: chip.selected }}
              style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", paddingHorizontal: 16, borderRadius: 99, backgroundColor: chip.selected ? theme.ink : theme.card, opacity: pressed ? 0.7 : 1 })}
            >
              <Text style={{ fontSize: 14, fontWeight: "700", color: chip.selected ? "#FFFFFF" : theme.text }}>{chip.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}

      {isOffline && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, padding: 14, backgroundColor: theme.accentSoft }}>
          <Ionicons name="cloud-offline-outline" size={18} color={theme.accentSoftText} />
          <Text style={{ flex: 1, color: theme.accentSoftText, fontSize: 14, fontWeight: "600" }}>Sin conexión. Estás viendo los últimos avisos guardados.</Text>
        </View>
      )}

      {smartSummary && (
        <Pressable
          onPress={() => setSmartSummary(null)}
          accessibilityRole="button"
          accessibilityLabel={`${smartSummary}. Tocar para cerrar`}
          style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: theme.accentSoft }}
        >
          <Ionicons name="sparkles" size={18} color={theme.accentSoftText} />
          <Text style={{ flex: 1, color: theme.accentSoftText, fontSize: 14, fontWeight: "600" }}>{smartSummary}</Text>
          <Ionicons name="close" size={18} color={theme.accentSoftText} />
        </Pressable>
      )}

      {!!activeNames && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text numberOfLines={2} style={{ flex: 1, fontSize: 14, fontWeight: "600", color: theme.text }}>{activeNames}</Text>
          <Pressable onPress={clearFilters} accessibilityRole="button" accessibilityLabel="Quitar todos los filtros" style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 4 }}>
            <Text style={{ fontSize: 15, fontWeight: "800", color: theme.accent }}>Limpiar</Text>
          </Pressable>
        </View>
      )}

      {user && !favOf && isNative && !hasPrefs && (
        <Pressable
          onPress={() => setShowPrefsModal(true)}
          accessibilityRole="button"
          style={({ pressed }) => ({ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: theme.card, opacity: pressed ? 0.7 : 1 })}
        >
          <Ionicons name="options-outline" size={20} color={theme.accent} />
          <Text style={{ flex: 1, fontSize: 14, fontWeight: "600", color: theme.text }}>
            Contanos qué buscás y te decimos cuánto coincide cada auto
          </Text>
          <Text style={{ fontSize: 14, fontWeight: "800", color: theme.accent }}>Empezar</Text>
        </Pressable>
      )}

      {user && !favOf && likesRemaining <= 3 && (
        <Text style={{ fontSize: 14, color: theme.textMuted }}>
          {likesRemaining === 0 ? "Ya usaste tus 10 me gusta de hoy. Mañana tenés más." : `Te ${likesRemaining === 1 ? "queda 1" : `quedan ${likesRemaining}`} me gusta por hoy.`}
        </Text>
      )}
    </View>
  );

  return (
    <SafeAreaView edges={['left', 'right']} style={{ flex: 1, backgroundColor: theme.background }}>
      <WebContainer>
      <View style={{ paddingTop: insets.top, paddingBottom: 10 }}>
        <GlowBackground />
        <Header transparent />
        <View style={{ marginHorizontal: 16, minHeight: 56, flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: theme.card, borderRadius: 18, paddingLeft: 15, paddingRight: 5, ...cardElevation }}>
          <Ionicons name="search" size={20} color={theme.textMuted} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="SUV automática hasta 15 palos"
            placeholderTextColor={theme.textMuted}
            accessibilityLabel="Buscar autos"
            returnKeyType="search"
            onSubmitEditing={() => { if (searchQuery.trim().includes(" ")) runSmartSearch(); }}
            style={{ flex: 1, minWidth: 0, minHeight: 46, color: theme.text, paddingHorizontal: 6, fontSize: 16, fontFamily: "Inter_500Medium" }}
          />
          {searchQuery.length > 0 && (
            <Pressable onPress={() => setSearchQuery("")} accessibilityRole="button" accessibilityLabel="Borrar la búsqueda" hitSlop={6} style={{ width: 32, height: 44, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="close-circle" size={20} color={theme.textMuted} />
            </Pressable>
          )}
          {(isNative || smartReady) && (
            // Con una frase escrita la interpreta la IA; vacío abre el asesor.
            <Pressable
              onPress={smartReady ? runSmartSearch : () => router.push("/(screens)/ai-advisor" as any)}
              disabled={smartSearching}
              accessibilityRole="button"
              accessibilityLabel={smartReady ? "Buscar con IA" : "Preguntarle al asesor con IA"}
              style={{ width: 44, height: 46, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: smartReady ? theme.buttonBackground : theme.accentSoft }}
            >
              {smartSearching
                ? <ActivityIndicator size="small" color={smartReady ? theme.buttonText : theme.accent} />
                : <Ionicons name="sparkles" size={20} color={smartReady ? theme.buttonText : theme.accentSoftText} />}
            </Pressable>
          )}
          <Pressable
            onPress={() => setFiltersOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={activeFilterCount > 0 ? `Filtros, ${activeFilterCount} activos` : "Filtros"}
            style={{ width: 46, height: 46, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: theme.ink }}
          >
            <Ionicons name="options" size={22} color="#FFFFFF" />
            {activeFilterCount > 0 && (
              <View style={{ position: "absolute", top: -5, right: -5, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, alignItems: "center", justifyContent: "center", backgroundColor: "#EA580C" }}>
                <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "800" }}>{activeFilterCount}</Text>
              </View>
            )}
          </Pressable>
        </View>
      </View>
      {!isNative && <DownloadAppBanner floating />}

      {!isNative && (
        <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingBottom: 8 }}>
          {[
            { label: "Agencias", icon: "business-outline", href: "/(screens)/agencias" },
            { label: "¿Cuánto vale tu auto?", icon: "calculator-outline", href: "/(screens)/tasador" },
          ].map((link) => (
            <Pressable
              key={link.href}
              onPress={() => router.push(link.href as any)}
              accessibilityRole="link"
              style={{ flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: theme.card, borderRadius: 99, paddingHorizontal: 10 }}
            >
              <Ionicons name={link.icon as any} size={16} color={theme.accent} />
              <Text numberOfLines={1} style={{ color: theme.text, fontWeight: "700", fontSize: 13 }}>{link.label}</Text>
            </Pressable>
          ))}
        </View>
      )}

      <View style={{ flex: 1 }}>
          <FlatList
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.accent} />}
            style={{ flex: 1 }}
            contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingBottom: 24 }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            ListHeaderComponent={listHeader}
            data={loading ? [] : displayVehicles}
            keyExtractor={(item) => item.id}
            initialNumToRender={10}
            maxToRenderPerBatch={10}
            windowSize={5}
            onEndReachedThreshold={0.4}
            onEndReached={loadMore}
            ListFooterComponent={
              loadingMore && displayVehicles.length > 0 ? (
                <ActivityIndicator color={theme.accent} size="small" style={{ paddingVertical: 16 }} />
              ) : !hasMore && displayVehicles.length > 0 ? (
                <Text style={{ color: theme.textMuted, fontSize: 14, textAlign: "center", paddingVertical: 16 }}>
                  {displayVehicles.length === 1 ? "Es el único auto por ahora" : `Viste los ${displayVehicles.length} autos`}
                </Text>
              ) : null
            }
            ListEmptyComponent={
              loading || (hasMore && !isOffline) ? (
                <View accessibilityLabel="Cargando autos">
                  <CarCardSkeleton />
                  <CarCardSkeleton />
                </View>
              ) : (
                <View style={{ alignItems: "center", gap: 8, paddingTop: 36, paddingHorizontal: 12 }}>
                  <Ionicons name="car-sport-outline" size={48} color={theme.textMuted} />
                  <Text style={{ color: theme.text, fontSize: 20, fontWeight: "800", letterSpacing: -0.5, textAlign: "center" }}>
                    {quick === "drops" ? "Hoy no hay autos que hayan bajado" : "No hay autos así por ahora"}
                  </Text>
                  <Text style={{ color: theme.textMuted, fontSize: 15, textAlign: "center" }}>
                    {electricFilter ? "Todavía no hay eléctricos ni híbridos con estos filtros." : "Probá con menos filtros o volvé a mirar pronto."}
                  </Text>
                  {(hasActiveFilters || !!quick || !!searchQuery) && (
                    <Pressable
                      onPress={() => { clearFilters(); setSearchQuery(""); }}
                      accessibilityRole="button"
                      style={{ marginTop: 8, minHeight: 50, justifyContent: "center", paddingHorizontal: 22, borderRadius: 16, backgroundColor: theme.buttonBackground }}
                    >
                      <Text style={{ color: theme.buttonText, fontSize: 16, fontWeight: "800" }}>Ver todos los autos</Text>
                    </Pressable>
                  )}
                </View>
              )
            }
            renderItem={({ item }) => (
            <CarCard
              vehicle={{ ...item, userName: (item.userId && userNamesCache[item.userId]) ? userNamesCache[item.userId] : item.userName }}
              liked={favoriteIds.has(item.id)}
              likeDisabled={!favoriteIds.has(item.id) && likesRemaining <= 0}
              onToggleLike={() => toggleFavorite(item.id, item.userId)}
              matchScore={buyerPrefs && Object.keys(buyerPrefs).length > 0 ? calcMatchScore(item, buyerPrefs).score : undefined}
              onMessage={
                user && item.userId && user.uid === item.userId
                  ? undefined
                  : () => {
                      if (!user) {
                        router.push("/login");
                        return;
                      }
                      if (!item.userId) {
                        showAlert("Error", "No se puede contactar a este usuario.", "error");
                        return;
                      }
                      const vehicleData = {
                        id: item.id,
                        brand: item.brand,
                        model: item.model,
                        year: item.year,
                        price: item.price,
                        currency: item.currency,
                        cover: (item as any).images?.cover ?? item.coverImage ?? (item as any).cover ?? ""
                      };

                      router.push({
                        pathname: "/(screens)/chat/[uid]",
                        params: { 
                          uid: String(item.userId), 
                          name: item.userName || undefined,
                          vehicleId: item.id,
                          vehicleData: JSON.stringify(vehicleData)
                        },
                      });
                    }
              }
            />
          )} />

        <CustomAlert
          visible={alertConfig.visible}
          title={alertConfig.title}
          message={alertConfig.message}
          type={alertConfig.type}
          onClose={() => setAlertConfig(prev => ({ ...prev, visible: false }))}
        />
      </View>
      </WebContainer>

      <FiltersSheet
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        onClear={clearFilters}
        canClear={hasActiveFilters || !!quick}
        resultLabel={
          loading || (hasMore && loadingMore) ? "Buscando…"
          : displayVehicles.length === 0 ? "No hay autos así"
          : `Ver ${displayVehicles.length}${hasMore ? "+" : ""} ${displayVehicles.length === 1 ? "auto" : "autos"}`
        }
        sort={{ label: "Ordenar por", value: sortBy, options: SORT_OPTIONS.map((s) => ({ value: s.key, label: s.label })), onChange: (v) => setSortBy(v as SortKey) }}
        currency={{
          label: "Precio",
          value: filterCurrency ?? "",
          options: [{ value: "", label: "Todos" }, { value: "ARS", label: "En pesos" }, { value: "USD", label: "En dólares" }],
          onChange: (v) => { setFilterCurrency((v || undefined) as "ARS" | "USD" | undefined); setPriceMin(""); setPriceMax(""); },
        }}
        financing={{
          label: "Financiación",
          value: financingFilter,
          options: [{ value: "all", label: "Todos" }, { value: "financed", label: "Con financiación" }, { value: "not_financed", label: "Sin financiación" }],
          onChange: (v) => setFinancingFilter(v as typeof financingFilter),
        }}
        car={[
          { key: "brand", label: "Marca", value: brandFilter, options: same(combinedMakes), onOpen: loadMakes, onChange: (v) => { setBrandFilter(v); setModelFilter(""); setModelsRemote([]); if (v) loadModels(v); } },
          { key: "model", label: "Modelo", value: modelFilter, options: same(modelsRemote.length ? modelsRemote : DEFAULT_MODELS_BY_MAKE[brandFilter] || []), onChange: setModelFilter, disabledHint: brandFilter ? undefined : "Elegí la marca" },
          { key: "yearMin", label: "Año desde", value: yearMin, options: same(years.map(String)), onOpen: loadYearFilterOptions, loading: yearFilterLoading, onChange: setYearMin },
          { key: "yearMax", label: "Año hasta", value: yearMax, options: same(years.map(String)), onOpen: loadYearFilterOptions, loading: yearFilterLoading, onChange: setYearMax },
        ]}
        price={[
          { key: "priceMin", label: "Precio desde", value: priceMin, options: steps(ACTIVE_PRICE_STEPS), onChange: setPriceMin, disabledHint: priceHint },
          { key: "priceMax", label: "Precio hasta", value: priceMax, options: steps(ACTIVE_PRICE_STEPS), onChange: setPriceMax, disabledHint: priceHint },
        ]}
        rest={[
          { key: "kmMin", label: "Km desde", value: kmMin, options: steps(KM_STEPS, " km"), onChange: setKmMin },
          { key: "kmMax", label: "Km hasta", value: kmMax, options: steps(KM_STEPS.filter((k) => k > 0), " km"), onChange: setKmMax },
          { key: "fuel", label: "Combustible", value: fuelFilter, options: same(["Nafta", "Diésel", "Híbrido", "Eléctrico", "GNC"]), onChange: setFuelFilter },
          { key: "province", label: "Provincia", value: provinceFilter, options: same(PROVINCES), onChange: setProvinceFilter },
        ]}
      />

      {user && (
        <BuyerPreferencesModal
          visible={showPrefsModal}
          userId={user.uid}
          initial={buyerPrefs}
          onSave={(prefs) => { setBuyerPrefs(prefs); setShowPrefsModal(false); }}
          onDismiss={() => setShowPrefsModal(false)}
        />
      )}
    </SafeAreaView>
  );
}
