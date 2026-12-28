// portal/src/lib/risk-scoring.ts
// Puerto server-side (Admin SDK) de lib/riskScoring.ts (raíz, client SDK) —
// mismo cálculo de riesgo que corre la app móvil al publicar un auto, para
// que una publicación hecha desde el portal reciba la misma evaluación en
// vez de quedar siempre en riskScore: 0 (ver agency/vehicles/route.ts).
import { adminDb } from "@/lib/firebase-admin";
import { findModel, groupModels, summarize } from "@/shared/guide-math";
import { brandSlug, CATALOG_BRANDS, PRICES } from "@/shared/vehicle-catalog";
import { Timestamp } from "firebase-admin/firestore";

async function getConfigUsdToArsRate(): Promise<number> {
  try {
    const snap = await adminDb.doc("config/pricing").get();
    if (snap.exists) {
      const data = snap.data() ?? {};
      let raw: unknown = data.usdToArsRate;
      if (typeof raw === "string") raw = Number(raw.replace(",", "."));
      let value = Number(raw);
      if (!Number.isNaN(value)) {
        if (value > 0 && value < 10) value = value * 1000;
        if (value > 100) return value;
      }
    }
  } catch {
  }
  return 1200;
}

async function getUsdToArsRate(): Promise<number> {
  try {
    const res = await fetch("https://dolarapi.com/v1/dolares/blue");
    if (res.ok) {
      const data = await res.json();
      const rate = Number(data?.venta);
      if (!Number.isNaN(rate) && rate > 100) return rate;
    }
  } catch {
  }
  return getConfigUsdToArsRate();
}

const HIDDEN = ["deleted", "rejected", "rejected_limit", "blocked", "sold", "pending", "pending_review"];

// Precio de la versión más barata y de la más cara. Misma cuenta que
// portal/src/lib/pricing.ts, con Admin SDK.
async function getMarketRange(brand: string, model: string, year: number, currency: "ARS" | "USD"): Promise<{ min: number; max: number } | null> {
  try {
    const slug = brandSlug(brand);
    const brandDoc = slug ? await adminDb.collection(CATALOG_BRANDS).doc(slug).get() : null;
    const found = findModel(groupModels(brandDoc?.data()?.models ?? []), model);
    if (found) {
      const snap = await adminDb.collection(PRICES).where("brandSlug", "==", slug).where("modelSlug", "in", found.slugs).get();
      const { min, max, count } = summarize(snap.docs.map((d) => Number(d.data().usedByYear?.[String(year)])).filter((p) => p > 0));
      if (count > 0) {
        const rate = currency === "USD" ? await getUsdToArsRate() : 1;
        return { min: min / rate, max: max / rate };
      }
    }
  } catch {
  }

  try {
    const name = brand.trim();
    const snap = await adminDb
      .collection("vehicles")
      .where("brand", "in", Array.from(new Set([name, name.toUpperCase(), name.toLowerCase()])))
      .where("year", "==", year)
      .where("currency", "==", currency)
      .get();
    const prices = snap.docs
      .map((d) => d.data())
      .filter((v) => v.published !== false && !HIDDEN.includes(v.status) && String(v.model || "").trim().toLowerCase() === model.trim().toLowerCase())
      .map((v) => Number(v.price))
      .filter((p) => p > 0);
    if (prices.length >= 3) return summarize(prices);
  } catch {
  }

  return null;
}

export async function evaluateVehicleRiskServer(options: {
  brand: string;
  model: string;
  year: number;
  price: number;
  currency: "ARS" | "USD";
  description: string;
  userId: string;
  trustLevel: string;
  coverImage: string;
}): Promise<{ flags: string[]; score: number }> {
  const flags: string[] = [];
  let score = 0;

  try {
    const market = await getMarketRange(options.brand, options.model, options.year, options.currency);
    if (market) {
      if (options.price < market.min * 0.6) {
        flags.push("price_outlier");
        score += 4;
      } else if (options.price > market.max * 1.5) {
        flags.push("price_high_outlier");
        score += 3;
      }
      const currentYear = new Date().getFullYear();
      if (options.year >= currentYear && options.price < market.min * 0.8) {
        flags.push("year_price_mismatch");
        score += 2;
      }
    }
  } catch {
  }

  try {
    const from = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const snapRecent = await adminDb
      .collection("vehicles")
      .where("userId", "==", options.userId)
      .where("createdAt", ">=", Timestamp.fromDate(from))
      .get();
    if (snapRecent.docs.length >= 3 && options.trustLevel !== "verified") {
      flags.push("new_user_mass");
      score += 3;
    }
  } catch {
  }

  if (options.description) {
    const text = options.description.toLowerCase();
    const hasPhone = /\d{8,}/.test(text);
    const hasLink = text.includes("http://") || text.includes("https://") || text.includes("www.") || text.includes(".com");
    if (hasPhone || hasLink) {
      flags.push("external_contact");
      score += 2;
    }
  }

  try {
    if (options.coverImage) {
      const snapDup = await adminDb
        .collection("vehicles")
        .where("userId", "==", options.userId)
        .where("images.cover", "==", options.coverImage)
        .get();
      if (!snapDup.empty) {
        flags.push("duplicate_image");
        score += 2;
      }
    }
  } catch {
  }

  return { flags: Array.from(new Set(flags)), score };
}
