import { db } from "@/lib/firebase";
import { groupModels, type GuideModel, type GuideVersion } from "@/shared/guide-math";
import { brandSlug, CATALOG_BRANDS, CATALOG_VERSIONS, PRICES } from "@/shared/vehicle-catalog";
import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";

// Guía de precios (CCA, enero de 2026). Cambia pocas veces al año: se guarda en
// memoria mientras la app está abierta. Si falla la lectura, se reintenta.
const memory = new Map<string, Promise<any>>();
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = memory.get(key);
  if (hit) return hit;
  const p = load();
  memory.set(key, p);
  p.catch(() => memory.delete(key));
  return p;
}

export const loadGuideBrands = () =>
  once("brands", async () => {
    const snap = await getDocs(collection(db, CATALOG_BRANDS));
    if (snap.empty) throw new Error("guía sin datos (¿sin conexión?)");
    return snap.docs
      .map((d) => ({ name: String(d.data().name), slug: d.id, models: groupModels(d.data().models ?? []) }))
      .filter((b) => b.models.length)
      .sort((a, b) => a.name.localeCompare(b.name, "es"));
  });

export const loadGuideModels = (brand: string): Promise<GuideModel[]> => {
  const slug = brandSlug(brand);
  return once(`brand:${slug}`, async () => {
    if (!slug) return [];
    const snap = await getDoc(doc(db, CATALOG_BRANDS, slug));
    return snap.exists() ? groupModels(snap.data().models ?? []) : [];
  });
};

const byModel = (name: string, brand: string, slugs: string[]) =>
  getDocs(query(collection(db, name), where("brandSlug", "==", brand), where("modelSlug", "in", slugs)));

export const loadGuidePrices = (brand: string, slugs: string[]): Promise<GuideVersion[]> => {
  const b = brandSlug(brand);
  return once(`prices:${b}:${slugs}`, async () => {
    const snap = await byModel(PRICES, b, slugs);
    return snap.docs.map((d) => ({ id: d.id, prices: d.data().usedByYear ?? {} }));
  });
};

export const loadVersionNames = (brand: string, slugs: string[]): Promise<Record<string, string>> => {
  const b = brandSlug(brand);
  return once(`names:${b}:${slugs}`, async () => {
    const snap = await byModel(CATALOG_VERSIONS, b, slugs);
    return Object.fromEntries(snap.docs.map((d) => [d.id, String(d.data().version)]));
  });
};
