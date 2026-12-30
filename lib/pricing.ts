import { db } from '@/lib/firebase';
import { findModel, summarize } from '@/shared/guide-math';
import { loadGuideModels, loadGuidePrices } from '@/lib/priceGuide';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';

export interface MarketAnalysis {
  min: number;
  max: number;
  avg: number;
  count: number;
  // 'reference': guía de precios. 'listings': avisos publicados en MatchCars, solo si la guía
  // no tiene ese auto.
  source?: "listings" | "reference";
  // La guía está en pesos: solo viene cuando se pidió en dólares.
  exchangeRate?: number;
  exchangeRateSource?: string;
}

async function getConfigUsdToArsRate(): Promise<number> {
  try {
    const snap = await getDoc(doc(db, "config", "pricing"));
    if (snap.exists()) {
      const data: any = snap.data();
      let raw = data.usdToArsRate;

      // Handle string inputs with comma or dot issues if necessary
      if (typeof raw === 'string') {
        // If it contains a comma, replace with dot? Or if it's "1.400" (thousands)?
        // Simple Number() parse
        raw = Number(raw.replace(',', '.'));
      }

      let value = Number(raw);

      // Heuristic for rate: ARS/USD is currently > 1000.
      // If we get something like 1.4 or 1.2, it might be 1.4k or 1.2k (or user entered 1.400 meaning 1400)
      if (!Number.isNaN(value)) {
         if (value > 0 && value < 10) {
            value = value * 1000;
         }
         if (value > 100) return value;
      }
    }
  } catch (e) {
    console.error("Error reading usdToArsRate config", e);
  }
  // Fallback to a realistic default if config is missing (approximate Blue Dollar rate)
  // This prevents displaying USD values as ARS (e.g. 32,000 instead of 32,000,000)
  return 1200;
}

// Public, no-auth exchange rate (Blue Dollar, the rate commonly used to price used goods in
// Argentina) from dolarapi.com. Falls back to the internal config doc, then a hardcoded default,
// if the public API is unreachable.
let lastRate: { at: number; value: { rate: number; source: string } } | null = null;

export async function getUsdToArsRate(): Promise<{ rate: number; source: string }> {
  if (lastRate && Date.now() - lastRate.at < 10 * 60 * 1000) return lastRate.value;
  try {
    const res = await fetch("https://dolarapi.com/v1/dolares/blue");
    if (res.ok) {
      const data = await res.json();
      const rate = Number(data?.venta);
      if (!Number.isNaN(rate) && rate > 100) {
        lastRate = { at: Date.now(), value: { rate, source: "Dólar Blue (dolarapi.com)" } };
        return lastRate.value;
      }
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
// del medio. Para decir que un precio está "alto" hay que mirar max, no avg.
export async function analyzeMarketPrice(
  brand: string,
  model: string,
  year: number,
  currency: "ARS" | "USD",
  excludeId?: string
): Promise<MarketAnalysis> {
  if (!brand?.trim() || !model?.trim() || !Number(year) || !currency) return NO_DATA;

  // 1) La guía de precios, por modelo exacto.
  try {
    const found = findModel(await loadGuideModels(brand), model);
    if (found) {
      const versions = await loadGuidePrices(brand, found.slugs);
      const result = summarize(versions.map((v) => v.prices[String(year)]).filter((p) => p > 0));
      if (result.count > 0) {
        if (currency === "ARS") return { ...result, source: "reference" };
        const { rate, source } = await getUsdToArsRate();
        return { min: result.min / rate, max: result.max / rate, avg: result.avg / rate, count: result.count, source: "reference", exchangeRate: rate, exchangeRateSource: source };
      }
    }
  } catch (e) {
    console.error("Error reading price guide", e);
  }

  // 2) Avisos publicados parecidos. Con menos de tres no se puede hablar de mercado.
  try {
    const name = brand.trim();
    const snap = await getDocs(
      query(
        collection(db, "vehicles"),
        where("brand", "in", Array.from(new Set([name, name.toUpperCase(), name.toLowerCase()]))),
        where("year", "==", Number(year)),
        where("currency", "==", currency)
      )
    );
    const prices: number[] = [];
    snap.forEach((d) => {
      const data: any = d.data();
      if (d.id === excludeId || data.published === false || HIDDEN.includes(data.status)) return;
      if (String(data.model || "").trim().toLowerCase() !== model.trim().toLowerCase()) return;
      if (Number(data.price) > 0) prices.push(Number(data.price));
    });
    if (prices.length >= 3) return { ...summarize(prices), source: "listings" };
  } catch (e) {
    console.error("Error reading internal listings for price analysis", e);
  }
  return NO_DATA;
}

// Years that currently have at least one active, published MatchCars listing — optionally
// scoped by brand and/or model. Used by the index feed's year filter so it doesn't offer years
// with nothing to actually find. Unlike getAvailableYears, this intentionally does NOT consult
// the external reference guide — it's about what's browsable right now, not market pricing.
export async function getListingYears(brand?: string, model?: string): Promise<number[]> {
  const years = new Set<number>();
  const normalizedBrand = brand?.trim();
  const targetModel = model?.trim().toLowerCase();

  try {
    const baseQuery = normalizedBrand
      ? query(
          collection(db, "vehicles"),
          where("brand", "in", Array.from(new Set([normalizedBrand, normalizedBrand.toUpperCase(), normalizedBrand.toLowerCase()])))
        )
      : query(collection(db, "vehicles"));

    const snap = await getDocs(baseQuery);
    snap.forEach((d) => {
      const data: any = d.data();
      if (data.published === false) return;
      if (HIDDEN.includes(data.status)) return;
      if (targetModel && String(data.model || "").toLowerCase() !== targetModel) return;
      const y = Number(data.year);
      if (!isNaN(y) && y > 1900) years.add(y);
    });
  } catch (e) {
    console.error("Error fetching listing years", e);
  }

  return Array.from(years).sort((a, b) => b - a);
}
