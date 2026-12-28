// ARCHIVO GENERADO por scripts/sync-shared.mjs — NO EDITAR.
// El original es shared/guide-math.ts: editalo ahí y corré el script.

// shared/guide-math.ts
// Cómo se lee la guía de precios: la misma cuenta en la app, la web y el portal.
import { compactKey, modelDisplayName } from "./vehicle-catalog";

export type GuideModel = { name: string; slugs: string[] };
export type GuideVersion = { id: string; prices: Record<string, number> }; // precios en pesos, por año

// La guía separa "Ranger Pick-Up" o "Ecosport Kinetic Design Attraction"; la
// gente y los avisos dicen "Ranger" y "EcoSport".
export const familyName = (model: string) =>
  modelDisplayName(model)
    .replace(/\s+(Pick-?\s?Up|Kinetic Design Attraction)$/i, "")
    .replace(/^C (?=\d)/, "C")
    .replace(/\bIii\b/, "III");

export function groupModels(models: { name: string; slug: string; minYear: number | null }[]): GuideModel[] {
  const families = new Map<string, GuideModel>();
  for (const m of models) {
    if (m.minYear === null) continue; // sin precios de usado
    const name = familyName(m.name);
    const family = families.get(compactKey(name));
    if (family) family.slugs.push(m.slug);
    else families.set(compactKey(name), { name, slugs: [m.slug] });
  }
  return [...families.values()].sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
}

export const findModel = (models: GuideModel[], raw: string) => {
  const key = compactKey(familyName(raw));
  return models.find((m) => compactKey(m.name) === key);
};

export function summarize(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  if (!s.length) return { min: 0, max: 0, avg: 0, count: 0 };
  // Mediana: una versión carísima no arrastra el precio de todas.
  const mid = s.length >> 1;
  const avg = s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  return { min: s[0], max: s[s.length - 1], avg, count: s.length };
}
