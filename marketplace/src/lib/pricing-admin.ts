// marketplace/src/lib/pricing-admin.ts
// Guía de precios y cotización del dólar para las páginas de la web. La cuenta es
// la misma que en la app (shared/guide-math.ts). Server-side porque la web no
// tiene SDK de cliente de Firebase.
import "server-only";

import { adminDb } from "@/lib/firebase-admin";
import { groupModels, type GuideModel, type GuideVersion } from "@/shared/guide-math";
import { CATALOG_BRANDS, CATALOG_VERSIONS, PRICES } from "@/shared/vehicle-catalog";

export type GuideBrand = { name: string; slug: string; models: GuideModel[] };
export type NamedVersion = GuideVersion & { name: string };

async function getConfigUsdToArsRate(): Promise<number> {
  try {
    const snap = await adminDb.doc("config/pricing").get();
    if (snap.exists) {
      const data = snap.data()!;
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

export async function getGuideBrands(): Promise<GuideBrand[]> {
  const snap = await adminDb.collection(CATALOG_BRANDS).get();
  return snap.docs
    .map((d) => ({ name: String(d.data().name), slug: d.id, models: groupModels(d.data().models ?? []) }))
    .filter((b) => b.models.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

export async function getGuideVersions(brandSlug: string, modelSlugs: string[]): Promise<NamedVersion[]> {
  const [prices, versions] = await Promise.all(
    [PRICES, CATALOG_VERSIONS].map((name) =>
      adminDb.collection(name).where("brandSlug", "==", brandSlug).where("modelSlug", "in", modelSlugs).get(),
    ),
  );
  const names = new Map(versions.docs.map((d) => [d.id, String(d.data().version)]));
  return prices.docs.map((d) => ({ id: d.id, name: names.get(d.id) ?? "", prices: d.data().usedByYear ?? {} }));
}
