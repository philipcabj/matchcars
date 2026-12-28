// scripts/seed-catalog-prices.mjs
// Carga inicial de catalog_versions, catalog_brands y prices (+ history) desde
// la guía de precios que ya está en el repo (data/price_reference_flat.csv, la
// misma que alimentó price_reference). No toca price_reference ni
// catalog/default: conviven hasta terminar la migración.
//
// Por defecto SOLO SIMULA: muestra totales y escribe un reporte de revisión.
// Para escribir en Firestore hay que pasar --write.
//
//   node scripts/seed-catalog-prices.mjs                  # simulación + reporte
//   node scripts/seed-catalog-prices.mjs --write          # escribe
//   opciones: --csv <ruta> --report <ruta> --source-date 2026-07-28
//
// Es idempotente: los IDs salen del texto (shared/vehicle-catalog.ts) y solo
// se escriben los documentos que cambiaron.
//
// Particularidades de esta guía (no aplican a importaciones nuevas):
// - La columna "0 Km" quedó como año 2026 en el CSV plano.
// - Excel autocompletó la columna Modelo en varios bloques ("HILUX SW4" →
//   SW5 … SW27). Esos modelos se fusionan con el primero de la serie y se
//   listan en el reporte para revisarlos.
// - Hay precios con los miles recortados ("242" = 242.000).
// - Los valores están en MILES DE PESOS (verificado: el Corolla XLI 0km figura
//   como 42715 y su precio oficial de enero de 2026 era $ 42.715.000), aunque
//   la columna diga USD. La columna 0km mezcla pesos y dólares según la marca
//   ("0KM EN US$") sin decir cuál en cada fila: no se carga.
// - Algunos títulos de modelo quedaron como si fueran una versión del modelo
//   anterior ("S-10 PICK - UP" dentro de PRISMA): ver HEADINGS.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  CATALOG_BRANDS,
  CATALOG_VERSIONS,
  PRICE_HISTORY,
  PRICES,
  brandDisplayName,
  brandSlug,
  buildVersionId,
  modelDisplayName,
  modelSlug,
  parsePriceInput,
  periodKey,
  versionDisplayName,
} from "../shared/vehicle-catalog.ts";

const require = createRequire(import.meta.url);
const Papa = require("papaparse");

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ZERO_KM_YEAR_IN_LEGACY_CSV = 2026;
const SOURCE_NAME = "Guía de precios de referencia";
const CURRENCY = "ARS";
const UNIT = 1000;

// ─── Argumentos ──────────────────────────────────────────────────────────────

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const WRITE = process.argv.includes("--write");
const CSV_PATH = path.resolve(arg("csv", path.join(ROOT, "data", "price_reference_flat.csv")));
const REPORT_PATH = path.resolve(arg("report", path.join(ROOT, "data", "reports", "catalog-seed-review.csv")));
// Fecha de los datos: coincide con la guía de la CCA de enero de 2026.
const SOURCE_DATE = new Date(`${arg("source-date", "2026-01-31")}T00:00:00Z`);
if (Number.isNaN(SOURCE_DATE.getTime())) throw new Error("--source-date inválida (usar AAAA-MM-DD)");

// ─── Lectura del CSV ─────────────────────────────────────────────────────────

const parsed = Papa.parse(fs.readFileSync(CSV_PATH, "utf8").replace(/^﻿/, ""), {
  header: true,
  delimiter: ";",
  skipEmptyLines: true,
});
const rows = parsed.data
  .map((r) => ({
    brand: String(r.Marca ?? "").trim(),
    model: String(r.Modelo ?? "").trim(),
    version: String(r.Version ?? "").trim(),
    year: Number(String(r.year ?? "").trim()),
    price: r.avg,
  }))
  .filter((r) => r.brand && r.model && r.version);

const report = [];
const addReport = (type, brand, model, version, detail) => report.push({ type, brand, model, version, detail });

// ─── Títulos de modelo cargados como versión ─────────────────────────────────
// Desde esa fila hasta el próximo modelo, las versiones son de otro modelo.

const HEADINGS = {
  "BMW|135|218 i": "218 i",
  "BMW|135|220 i": "220 i",
  "CHEVROLET|MERIVA|MONTANA PICK - UP": "MONTANA PICK - UP",
  "CHEVROLET|PRISMA|S-10 PICK - UP": "S10 PICK - UP",
  "CHEVROLET|SPARK|SPARK EUV": "SPARK EUV",
  "FIAT|DOBLÓ|DOBLÓ CARGO": "DOBLÓ CARGO",
  "FIAT|FIORINO|FIORINO QUBO": "FIORINO QUBO",
  "GEELY|EMGRAND X7|EX5": "EX5",
  "HYUNDAI|ISUZU|D-MAX PICK UP": "ISUZU|D-MAX PICK - UP",
  "JEEP|COMPASS|GLADIATOR PICK-UP": "GLADIATOR PICK - UP",
  "LAND ROVER|RANGE ROVER|RANGE ROVER EVOQUE": "RANGE ROVER EVOQUE",
  "MERCEDES BENZ|GT 63|MERCEDES-AMG GT c": "AMG GT C",
  "MERCEDES BENZ|GT 63|MERCEDES-AMG GT 4": "AMG GT 4",
  "MERCEDES BENZ|GT 63|MERCEDES-AMG GT R": "AMG GT R",
  "MERCEDES BENZ|GT 63|MERCEDES-AMG GT s": "AMG GT S",
  "NISSAN|COUPE|FRONTIER PICK - UP": "FRONTIER PICK - UP",
  "PEUGEOT|208|301": "301",
  "PEUGEOT|RCZ|TRAVELLER": "TRAVELLER",
  "PORSCHE|911 TURBO PDK|BOXSTER 718": "BOXSTER 718",
  "PORSCHE|PANAMERA|SPYDER 718": "SPYDER 718",
  "PORSCHE|PANAMERA|TAYCAN (ELECTRICO)": "TAYCAN",
  "RENAULT|DUSTER|DUSTER OROCH PICK - UP": "DUSTER OROCH PICK - UP",
  "RENAULT|KANGOO II EXPRESS|KANGOO II VERSION PASAJEROS": "KANGOO II",
  "RENAULT|KWID|KWID E-TECH": "KWID E-TECH",
  "RENAULT|MEGANE III|MEGANE E-TECH": "MEGANE E-TECH",
  "VOLVO|ZANELLA|FORCE TRUCK": "ZANELLA|FORCE TRUCK",
};
{
  let block = "";
  let heading = null;
  const kept = [];
  for (const r of rows) {
    const here = `${r.brand}|${r.model}`;
    if (here !== block) [block, heading] = [here, null];
    const found = HEADINGS[`${here}|${r.version}`];
    if (found) {
      if (found !== heading) addReport("titulo_como_version", r.brand, r.model, r.version, `modelo aparte: "${found}"`);
      heading = found;
      continue;
    }
    if (heading) {
      const [model, brand] = heading.split("|").reverse();
      r.model = model;
      if (brand) r.brand = brand;
    }
    // "NISSAN COUPE" es el 370 Z.
    if (here === "NISSAN|COUPE" && !heading) r.model = "370 Z";
    // Citroën C3 y DS 3 autocompletados como C 4 … C 51 y DS 4 … DS 19.
    const n = Number(r.model.match(/^(?:C|DS) (\d+)$/)?.[1]);
    if (r.brand === "CITROEN" && n && (n > 5 || (n === 5 && /^5P/.test(r.version)) || (n === 4 && /^5P 1,4 i/.test(r.version)))) r.model = "C 3";
    if (r.brand === "DS AUTOMOBILES" && n && /^(3P|CABRIO)/.test(r.version)) r.model = "DS 3";
    kept.push(r);
  }
  rows.splice(0, rows.length, ...kept);
}

// ─── Modelos autocompletados por Excel ───────────────────────────────────────
// Un modelo es autocompletado si: termina en número, viene justo después de la
// misma serie con número - 1, tiene una sola versión, y la serie sigue (el
// siguiente también es +1 con una versión) o el anterior ya era autocompletado.

const modelOrder = [];
const versionsByModel = new Map();
for (const r of rows) {
  const key = `${r.brand}|${r.model}`;
  if (!versionsByModel.has(key)) {
    versionsByModel.set(key, new Set());
    modelOrder.push(key);
  }
  versionsByModel.get(key).add(r.version);
}

function seriesOf(key) {
  if (!key) return null;
  const [brand, model] = key.split("|");
  const m = model.match(/^(.*?)(\d+)$/);
  return m ? { brand, prefix: m[1], n: Number(m[2]) } : null;
}
const follows = (a, b) => a && b && a.brand === b.brand && a.prefix === b.prefix && a.n === b.n + 1;

const autofilled = new Set();
for (let i = 1; i < modelOrder.length; i++) {
  const key = modelOrder[i];
  const cur = seriesOf(key);
  if (!follows(cur, seriesOf(modelOrder[i - 1])) || versionsByModel.get(key).size !== 1) continue;
  const nextKey = modelOrder[i + 1];
  const nextContinues = follows(seriesOf(nextKey), cur) && versionsByModel.get(nextKey)?.size === 1;
  if (autofilled.has(modelOrder[i - 1]) || nextContinues) autofilled.add(key);
}

const realModel = new Map(); // "MARCA|MODELO" → modelo real
modelOrder.forEach((key, i) => {
  let j = i;
  while (autofilled.has(modelOrder[j])) j--;
  const root = modelOrder[j].split("|")[1];
  realModel.set(key, root);
  if (j !== i) {
    const [brand, model] = key.split("|");
    addReport("modelo_autocompletado", brand, model, [...versionsByModel.get(key)][0], `fusionado con "${root}"`);
  }
});

// ─── Armado por versión ──────────────────────────────────────────────────────

const versions = new Map(); // versionId → { brand, model, version, price0km, usedByYear, raw }
let invalidPrices = 0;

for (const r of rows) {
  const model = realModel.get(`${r.brand}|${r.model}`);
  const versionId = buildVersionId(r.brand, model, r.version);
  let v = versions.get(versionId);
  if (!v) {
    v = {
      versionId,
      brand: brandDisplayName(r.brand),
      brandSlug: brandSlug(r.brand),
      model: modelDisplayName(model),
      modelSlug: modelSlug(model),
      version: versionDisplayName(r.version),
      price0km: null,
      usedByYear: {},
      rawVersions: new Set(),
    };
    versions.set(versionId, v);
  }
  v.rawVersions.add(r.version);

  const rawPrice = String(r.price ?? "").trim();
  if (!rawPrice || rawPrice.toLowerCase() === "null") continue;
  // En esta guía Excel recortó los miles: "242" es 242.000 (verificado contra
  // los años vecinos). Solo acá: la lectura general no adivina unidades.
  const parsedPrice = parsePriceInput(/^\d{1,3}$/.test(rawPrice) ? Number(rawPrice) * 1000 : rawPrice);
  const price = parsedPrice === null ? null : parsedPrice * UNIT;
  if (price === null || !Number.isInteger(r.year)) {
    invalidPrices++;
    addReport("precio_invalido", r.brand, r.model, r.version, `año ${r.year}: "${rawPrice.replace(/\s+/g, " ")}"`);
    continue;
  }
  if (r.year === ZERO_KM_YEAR_IN_LEGACY_CSV) {
    continue; // moneda dudosa, ver arriba
  } else {
    // Si dos filas caen en la misma versión y año (por la fusión), queda la primera.
    v.usedByYear[String(r.year)] ??= price;
  }
}

for (const v of versions.values()) {
  if (v.rawVersions.size > 1) {
    addReport("versiones_unidas", v.brand, v.model, v.version, `mismo ID para: ${[...v.rawVersions].join(" / ")}`);
  }
}

// ─── Documentos ──────────────────────────────────────────────────────────────

const catalogDocs = new Map();
const priceDocs = new Map();
const brands = new Map(); // brandSlug → { name, models: Map }

for (const v of versions.values()) {
  const years = Object.keys(v.usedByYear).map(Number).sort((a, b) => b - a);
  const has0km = v.price0km !== null;
  const active = has0km || years.length > 0;
  if (!active) addReport("version_sin_precios", v.brand, v.model, v.version, "queda inactiva");

  catalogDocs.set(v.versionId, {
    versionId: v.versionId,
    brand: v.brand,
    brandSlug: v.brandSlug,
    model: v.model,
    modelSlug: v.modelSlug,
    version: v.version,
    externalIds: {},
    active,
    years,
    has0km,
  });

  if (active) {
    priceDocs.set(v.versionId, {
      versionId: v.versionId,
      brandSlug: v.brandSlug,
      modelSlug: v.modelSlug,
      price0km: v.price0km,
      usedByYear: v.usedByYear,
      currency: CURRENCY,
      source: "manual",
      sourceName: SOURCE_NAME,
      sourceUpdatedAt: SOURCE_DATE,
    });
  }

  if (!brands.has(v.brandSlug)) brands.set(v.brandSlug, { name: v.brand, slug: v.brandSlug, models: new Map() });
  const models = brands.get(v.brandSlug).models;
  if (!models.has(v.modelSlug)) {
    models.set(v.modelSlug, {
      name: v.model,
      slug: v.modelSlug,
      versionCount: 0,
      pricedVersionCount: 0,
      minYear: null,
      maxYear: null,
      has0km: false,
    });
  }
  const m = models.get(v.modelSlug);
  m.versionCount++;
  if (active) m.pricedVersionCount++;
  if (has0km) m.has0km = true;
  for (const y of years) {
    m.minYear = m.minYear === null ? y : Math.min(m.minYear, y);
    m.maxYear = m.maxYear === null ? y : Math.max(m.maxYear, y);
  }
}

const brandDocs = new Map(
  [...brands.values()].map((b) => [
    b.slug,
    { name: b.name, slug: b.slug, models: [...b.models.values()].sort((a, c) => a.name.localeCompare(c.name, "es")) },
  ]),
);

// ─── Reporte ─────────────────────────────────────────────────────────────────

fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
fs.writeFileSync(
  REPORT_PATH,
  "﻿" + Papa.unparse(report, { delimiter: ";", columns: ["type", "brand", "model", "version", "detail"] }),
  "utf8",
);

// Copia local para revisar antes de escribir.
if (process.argv.includes("--dump")) {
  fs.writeFileSync(arg("dump", ""), JSON.stringify({ prices: [...priceDocs.values()], brands: [...brandDocs.values()], versions: [...catalogDocs.values()] }));
}

const count = (type) => report.filter((r) => r.type === type).length;
const with0km = [...priceDocs.values()].filter((p) => p.price0km !== null).length;
console.log(`Filas leídas: ${rows.length}`);
console.log(`Marcas: ${brandDocs.size} | Modelos: ${[...brandDocs.values()].reduce((n, b) => n + b.models.length, 0)}`);
console.log(`Versiones: ${catalogDocs.size} (con precio: ${priceDocs.size}, con 0km: ${with0km})`);
console.log(`Modelos autocompletados fusionados: ${count("modelo_autocompletado")}`);
console.log(`Versiones con más de un texto original: ${count("versiones_unidas")}`);
console.log(`Precios inválidos descartados: ${invalidPrices}`);
console.log(`Reporte: ${REPORT_PATH}`);

// ─── Escritura ───────────────────────────────────────────────────────────────

if (!WRITE) {
  console.log("\nSimulación: no se escribió nada. Pasá --write para escribir en Firestore.");
  process.exit(0);
}

const admin = require("firebase-admin");
admin.initializeApp({ credential: admin.credential.cert(require(path.join(ROOT, "credentials.json"))) });
const db = admin.firestore();
const { Timestamp, FieldValue } = admin.firestore;

// Compara ignorando updatedAt y pasando Timestamps a milisegundos.
function comparable(value) {
  if (value instanceof Timestamp) return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (Array.isArray(value)) return value.map(comparable);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .filter((k) => k !== "updatedAt")
        .sort()
        .map((k) => [k, comparable(value[k])]),
    );
  }
  return value;
}
const same = (a, b) => JSON.stringify(comparable(a)) === JSON.stringify(comparable(b));

// Lo que cargó este mismo script y ya no corresponde (la versión pasó a otro
// modelo). Los precios de otra fuente no se tocan.
async function removeStale() {
  const old = await db.collection(PRICES).where("sourceName", "==", SOURCE_NAME).select().get();
  const stale = old.docs.filter((d) => !priceDocs.has(d.id));
  const writer = db.bulkWriter();
  for (const d of old.docs) {
    // Historial de la carga anterior: estaba en dólares y con otra fecha.
    writer.delete(d.ref.collection(PRICE_HISTORY).doc("2026-07"));
  }
  for (const d of stale) {
    writer.delete(d.ref);
    if (!catalogDocs.has(d.id)) writer.delete(db.collection(CATALOG_VERSIONS).doc(d.id));
  }
  await writer.close();
  console.log(`Mal ubicados que se borran: ${stale.length}`);
}

async function syncCollection(collection, docs) {
  const ids = [...docs.keys()];
  let written = 0;
  const writer = db.bulkWriter();
  for (let i = 0; i < ids.length; i += 300) {
    const chunk = ids.slice(i, i + 300);
    const snaps = await db.getAll(...chunk.map((id) => db.collection(collection).doc(id)));
    // getAll devuelve en el mismo orden; se usa la clave completa porque en el
    // historial ("{versionId}/history/{período}") snap.id es solo el período.
    for (const [k, snap] of snaps.entries()) {
      const next = docs.get(chunk[k]);
      if (snap.exists && same(snap.data(), next)) continue;
      writer.set(snap.ref, { ...next, updatedAt: FieldValue.serverTimestamp() });
      written++;
    }
  }
  await writer.close();
  console.log(`${collection}: ${written} escritos, ${ids.length - written} sin cambios`);
}

const period = periodKey(SOURCE_DATE);
const historyDocs = new Map(
  [...priceDocs.values()].map((p) => [
    `${p.versionId}/${PRICE_HISTORY}/${period}`,
    {
      period,
      price0km: p.price0km,
      usedByYear: p.usedByYear,
      currency: p.currency,
      source: p.source,
      capturedAt: SOURCE_DATE,
    },
  ]),
);

await syncCollection(CATALOG_VERSIONS, catalogDocs);
await syncCollection(CATALOG_BRANDS, brandDocs);
await syncCollection(PRICES, priceDocs);
await syncCollection(PRICES, historyDocs);
await removeStale(); // al final: mientras corre, nunca faltan precios
console.log("Listo.");
process.exit(0);
