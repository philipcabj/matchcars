// portal/src/lib/pricing.ts
// Versión para el portal de lib/pricing.ts (raíz): primero la guía de precios,
// y si no tiene ese auto, los avisos publicados en MatchCars. La cuenta es la
// misma que en la app (shared/guide-math.ts).
import { db } from "@/lib/firebase-client";
import { findModel, groupModels, summarize } from "@/shared/guide-math";
import { brandSlug, CATALOG_BRANDS, PRICES } from "@/shared/vehicle-catalog";
import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";

export interface MarketAnalysis {
  min: number;
  max: number;
  avg: number;
  count: number;
  source?: "listings" | "reference";
  exchangeRate?: number;
  exchangeRateSource?: string;
}

async function getConfigUsdToArsRate(): Promise<number> {
  try {
    const snap = await getDoc(doc(db, "config", "pricing"));
    if (snap.exists()) {
      const data = snap.data();
      let raw: unknown = data.usdToArsRate;
      if (typeof raw === "string") raw = Number(raw.replace(",", "."));
      let value = Number(raw);
      if (!Number.isNaN(value)) {
        if (value > 0 && value < 10) value = value * 1000;
        if (value > 100) return value;
      }
    }
  } catch (e) {
    console.error("Error reading usdToArsRate config", e);
  }
  return 1200;
}

export async function getUsdToArsRate(): Promise<{ rate: number; source: string }> {
  try {
    const res = await fetch("https://dolarapi.com/v1/dolares/blue");
    if (res.ok) {
      const data = await res.json();
      const rate = Number(data?.venta);
      if (!Number.isNaN(rate) && rate > 100) return { rate, source: "Dólar Blue (dolarapi.com)" };
    }
  } catch (e) {
    console.error("Error fetching public USD/ARS rate", e);
  }
  const fallbackRate = await getConfigUsdToArsRate();
  return { rate: fallbackRate, source: "Referencia interna de MatchCars" };
}

const NO_DATA: MarketAnalysis = { min: 0, max: 0, avg: 0, count: 0 };
const HIDDEN = ["deleted", "rejected", "rejected_limit", "blocked", "sold", "pending", "pending_review"];

// min y max son la versión más barata y la más cara de ese modelo y año; avg, la
// del medio.
export async function analyzeMarketPrice(
  brand: string,
  model: string,
  year: number,
  currency: "ARS" | "USD",
): Promise<MarketAnalysis> {
  if (!brand?.trim() || !model?.trim() || !Number(year) || !currency) return NO_DATA;

  try {
    const slug = brandSlug(brand);
    const brandDoc = slug ? await getDoc(doc(db, CATALOG_BRANDS, slug)) : null;
    const found = findModel(groupModels(brandDoc?.data()?.models ?? []), model);
    if (found) {
      const snap = await getDocs(query(collection(db, PRICES), where("brandSlug", "==", slug), where("modelSlug", "in", found.slugs)));
      const result = summarize(snap.docs.map((d) => Number(d.data().usedByYear?.[String(year)])).filter((p) => p > 0));
      if (result.count > 0) {
        if (currency === "ARS") return { ...result, source: "reference" };
        const { rate, source } = await getUsdToArsRate();
        return { min: result.min / rate, max: result.max / rate, avg: result.avg / rate, count: result.count, source: "reference", exchangeRate: rate, exchangeRateSource: source };
      }
    }
  } catch (e) {
    console.error("Error reading price guide", e);
  }

  // Con menos de tres avisos no se puede hablar de mercado.
  try {
    const name = brand.trim();
    const snap = await getDocs(
      query(
        collection(db, "vehicles"),
        where("brand", "in", Array.from(new Set([name, name.toUpperCase(), name.toLowerCase()]))),
        where("year", "==", Number(year)),
        where("currency", "==", currency),
      ),
    );
    const prices: number[] = [];
    snap.forEach((d) => {
      const data = d.data();
      if (data.published === false || HIDDEN.includes(data.status)) return;
      if (String(data.model || "").trim().toLowerCase() !== model.trim().toLowerCase()) return;
      if (Number(data.price) > 0) prices.push(Number(data.price));
    });
    if (prices.length >= 3) return { ...summarize(prices), source: "listings" };
  } catch (e) {
    console.error("Error reading internal listings for price analysis", e);
  }
  return NO_DATA;
}
