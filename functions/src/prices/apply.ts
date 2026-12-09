// functions/src/prices/apply.ts
// Motor único de escritura de catálogo y precios. Lo usan el importador manual
// (vista previa + confirmación) y la sincronización programada.
//
// 1. planPriceChanges: lee el estado actual y calcula qué cambia, sin escribir.
// 2. applyPricePlan: escribe solo lo que cambió (catalog_versions, prices,
//    prices/{id}/history/{aaaa-mm}, catalog_brands).
// El plan tiene una huella (hash): la confirmación del importador la compara
// para garantizar que se escribe exactamente lo que se vio en la vista previa.
import { createHash } from "node:crypto";
import { getFirestore, FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import {
  CATALOG_BRANDS,
  CATALOG_VERSIONS,
  PRICE_HISTORY,
  PRICES,
  brandDisplayName,
  brandSlug as toBrandSlug,
  buildVersionId,
  modelDisplayName,
  modelSlug as toModelSlug,
  periodKey,
  versionDisplayName,
  type CatalogBrand,
  type CatalogBrandModel,
  type CatalogVersion,
  type PriceCurrency,
  type PriceSource,
} from "../shared/vehicle-catalog";
import type { NormalizedPrice, ProviderBatch, ProviderRowError } from "./types";

export const PRICE_SYNC_LOGS = "price_sync_logs";

/** Cambio de precio mayor a este porcentaje: se avisa en la vista previa. */
const BIG_CHANGE_RATIO = 0.5;

interface PriceDocData {
  versionId: string;
  brandSlug: string;
  modelSlug: string;
  price0km: number | null;
  usedByYear: Record<string, number>;
  currency: PriceCurrency;
  source: PriceSource;
  sourceName: string;
  sourceUpdatedAt: Date;
}

interface SnapshotData {
  period: string;
  price0km: number | null;
  usedByYear: Record<string, number>;
  currency: PriceCurrency;
  source: PriceSource;
  capturedAt: Date;
}

export interface FieldChange {
  /** "0km" o el año ("2019"). */
  field: string;
  before: number | null;
  after: number | null;
}

export interface VersionChange {
  versionId: string;
  brand: string;
  model: string;
  version: string;
  kind: "new" | "changed";
  changes: FieldChange[];
  /** Código externo que se asocia a la versión en esta importación. */
  externalIdAdded?: string;
}

export interface PlanWarning {
  versionId: string;
  label: string;
  message: string;
}

export interface PricePlan {
  catalogWrites: Map<string, CatalogVersion>;
  priceWrites: Map<string, PriceDocData>;
  historyWrites: Map<string, SnapshotData>;
  brandWrites: Map<string, CatalogBrand>;
  changes: VersionChange[];
  unchanged: number;
  errors: ProviderRowError[];
  warnings: PlanWarning[];
  hash: string;
}

export interface PlanSummary {
  newVersions: number;
  changedVersions: number;
  unchanged: number;
  errors: number;
  warnings: number;
  writes: number;
}

// ─── Utilidades ──────────────────────────────────────────────────────────────

/** JSON con claves ordenadas y fechas/Timestamps comparables; ignora updatedAt. */
function stable(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(obj)
        .filter((k) => k !== "updatedAt" && obj[k] !== undefined)
        .sort()
        .map((k) => [k, stable(obj[k])]),
    );
  }
  return value;
}
const stableJson = (value: unknown) => JSON.stringify(stable(value));

function yearsOf(usedByYear: Record<string, number>): number[] {
  return Object.keys(usedByYear)
    .map(Number)
    .sort((a, b) => b - a);
}

async function getAllDocs(db: Firestore, collection: string, ids: string[]) {
  const out = new Map<string, FirebaseFirestore.DocumentData>();
  for (let i = 0; i < ids.length; i += 300) {
    const chunk = ids.slice(i, i + 300);
    if (!chunk.length) continue;
    const snaps = await db.getAll(...chunk.map((id) => db.collection(collection).doc(id)));
    snaps.forEach((snap, k) => {
      if (snap.exists) out.set(chunk[k], snap.data()!);
    });
  }
  return out;
}

function buildBrandDoc(slug: string, versions: CatalogVersion[]): CatalogBrand {
  const models = new Map<string, CatalogBrandModel>();
  for (const v of versions) {
    let m = models.get(v.modelSlug);
    if (!m) {
      m = { name: v.model, slug: v.modelSlug, versionCount: 0, pricedVersionCount: 0, minYear: null, maxYear: null, has0km: false };
      models.set(v.modelSlug, m);
    }
    m.versionCount++;
    if (v.active) m.pricedVersionCount++;
    if (v.has0km) m.has0km = true;
    for (const y of v.years) {
      m.minYear = m.minYear === null ? y : Math.min(m.minYear, y);
      m.maxYear = m.maxYear === null ? y : Math.max(m.maxYear, y);
    }
  }
  return {
    name: versions[0]?.brand ?? slug,
    slug,
    models: [...models.values()].sort((a, b) => a.name.localeCompare(b.name, "es")),
  };
}

// ─── Plan ────────────────────────────────────────────────────────────────────

export async function planPriceChanges(batch: ProviderBatch, source: PriceSource, db: Firestore = getFirestore()): Promise<PricePlan> {
  const errors: ProviderRowError[] = [...batch.errors];
  const warnings: PlanWarning[] = [];
  const changes: VersionChange[] = [];
  let unchanged = 0;

  // Catálogo completo en memoria (~6k docs): resuelve códigos externos y
  // permite reconstruir catalog_brands sin más lecturas.
  const catalogSnap = await db.collection(CATALOG_VERSIONS).get();
  const catalog = new Map<string, CatalogVersion>();
  const byExternalId = new Map<string, string>();
  catalogSnap.forEach((d) => {
    const v = d.data() as CatalogVersion;
    catalog.set(d.id, v);
    if (v.externalIds?.infoauto) byExternalId.set(v.externalIds.infoauto, d.id);
  });

  // Resolver cada fila a un versionId.
  const resolved: { entry: NormalizedPrice; versionId: string; rowIndex: number }[] = [];
  const usedIds = new Map<string, number>();
  batch.prices.forEach((entry, rowIndex) => {
    const label = { brand: entry.brand, model: entry.model, version: entry.version };
    const byName = buildVersionId(entry.brand, entry.model, entry.version);
    let versionId = byName;
    if (entry.externalId) {
      const byCode = byExternalId.get(entry.externalId);
      if (byCode) {
        versionId = byCode;
      } else {
        const otherCode = catalog.get(byName)?.externalIds?.infoauto;
        if (otherCode && otherCode !== entry.externalId) {
          errors.push({ row: entry.row ?? rowIndex + 1, ...label, message: `La versión ya tiene el código ${otherCode}; el archivo trae ${entry.externalId}.` });
          return;
        }
      }
    }
    if (usedIds.has(versionId)) {
      errors.push({ row: entry.row ?? rowIndex + 1, ...label, message: "Otra fila del archivo apunta a la misma versión." });
      return;
    }
    usedIds.set(versionId, rowIndex);
    resolved.push({ entry, versionId, rowIndex });
  });

  const existingPrices = await getAllDocs(db, PRICES, resolved.map((r) => r.versionId));

  const catalogWrites = new Map<string, CatalogVersion>();
  const priceWrites = new Map<string, PriceDocData>();
  const historyWrites = new Map<string, SnapshotData>();
  const period = periodKey(batch.sourceUpdatedAt);

  for (const { entry, versionId, rowIndex } of resolved) {
    const cur = catalog.get(versionId);
    const ep = existingPrices.get(versionId);
    const label = `${entry.brand} ${entry.model} ${entry.version}`;

    const before0km: number | null = ep?.price0km ?? null;
    const beforeUsed: Record<string, number> = { ...(ep?.usedByYear ?? {}) };
    const hasExistingPrices = before0km !== null || Object.keys(beforeUsed).length > 0;
    const touchesPrices = entry.price0km !== undefined || Object.keys(entry.usedByYear).length > 0;

    if (touchesPrices && hasExistingPrices && ep?.currency && ep.currency !== batch.currency) {
      errors.push({
        row: entry.row ?? rowIndex + 1,
        brand: entry.brand,
        model: entry.model,
        version: entry.version,
        message: `La versión tiene precios en ${ep.currency} y el archivo es ${batch.currency}.`,
      });
      continue;
    }

    const after0km = entry.price0km === undefined ? before0km : entry.price0km;
    const afterUsed = { ...beforeUsed };
    for (const [year, value] of Object.entries(entry.usedByYear)) {
      if (value === null) delete afterUsed[year];
      else afterUsed[year] = value;
    }

    const fieldChanges: FieldChange[] = [];
    if (after0km !== before0km) fieldChanges.push({ field: "0km", before: before0km, after: after0km });
    const allYears = new Set([...Object.keys(beforeUsed), ...Object.keys(afterUsed)]);
    for (const year of [...allYears].sort((a, b) => Number(b) - Number(a))) {
      const b = beforeUsed[year] ?? null;
      const a = afterUsed[year] ?? null;
      if (a !== b) fieldChanges.push({ field: year, before: b, after: a });
    }
    for (const c of fieldChanges) {
      if (c.before && c.after && Math.abs(c.after - c.before) / c.before > BIG_CHANGE_RATIO) {
        const pct = Math.round(((c.after - c.before) / c.before) * 100);
        warnings.push({ versionId, label, message: `${c.field}: ${pct > 0 ? "+" : ""}${pct}% (${c.before} → ${c.after})` });
      }
    }

    // Catálogo: las versiones nuevas toman los nombres de la fila; las
    // existentes conservan los suyos y solo actualizan años/estado/código.
    const years = yearsOf(afterUsed);
    const has0km = after0km !== null;
    const externalIds = { ...(cur?.externalIds ?? {}) };
    const externalIdAdded = entry.externalId && externalIds.infoauto !== entry.externalId ? entry.externalId : undefined;
    if (externalIdAdded) externalIds.infoauto = externalIdAdded;
    const nextCatalog: CatalogVersion = cur
      ? { ...cur, externalIds, years, has0km, active: has0km || years.length > 0 }
      : {
          versionId,
          brand: brandDisplayName(entry.brand),
          brandSlug: toBrandSlug(entry.brand),
          model: modelDisplayName(entry.model),
          modelSlug: toModelSlug(entry.model),
          version: versionDisplayName(entry.version),
          externalIds,
          active: has0km || years.length > 0,
          years,
          has0km,
        };
    const catalogChanged = !cur || stableJson(cur) !== stableJson(nextCatalog);

    if (!fieldChanges.length && !catalogChanged) {
      unchanged++;
      continue;
    }
    if (catalogChanged) {
      catalogWrites.set(versionId, nextCatalog);
      catalog.set(versionId, nextCatalog);
    }
    if (fieldChanges.length) {
      const doc: PriceDocData = {
        versionId,
        brandSlug: nextCatalog.brandSlug,
        modelSlug: nextCatalog.modelSlug,
        price0km: after0km,
        usedByYear: afterUsed,
        currency: batch.currency,
        source,
        sourceName: batch.sourceName,
        sourceUpdatedAt: batch.sourceUpdatedAt,
      };
      priceWrites.set(versionId, doc);
      historyWrites.set(`${versionId}/${PRICE_HISTORY}/${period}`, {
        period,
        price0km: after0km,
        usedByYear: afterUsed,
        currency: batch.currency,
        source,
        capturedAt: batch.sourceUpdatedAt,
      });
    }
    changes.push({
      versionId,
      brand: nextCatalog.brand,
      model: nextCatalog.model,
      version: nextCatalog.version,
      kind: cur ? "changed" : "new",
      changes: fieldChanges,
      externalIdAdded,
    });
  }

  // catalog_brands de las marcas tocadas, reconstruido desde el catálogo en memoria.
  const touchedBrands = new Set([...catalogWrites.values()].map((v) => v.brandSlug));
  const existingBrands = await getAllDocs(db, CATALOG_BRANDS, [...touchedBrands]);
  const brandWrites = new Map<string, CatalogBrand>();
  for (const slug of touchedBrands) {
    const doc = buildBrandDoc(
      slug,
      [...catalog.values()].filter((v) => v.brandSlug === slug),
    );
    if (stableJson(existingBrands.get(slug)) !== stableJson(doc)) brandWrites.set(slug, doc);
  }

  const hash = createHash("sha256")
    .update(
      stableJson({
        catalog: [...catalogWrites.entries()].sort(),
        prices: [...priceWrites.entries()].sort(),
        history: [...historyWrites.entries()].sort(),
        brands: [...brandWrites.entries()].sort(),
      }),
    )
    .digest("hex");

  return { catalogWrites, priceWrites, historyWrites, brandWrites, changes, unchanged, errors, warnings, hash };
}

export function summarizePlan(plan: PricePlan): PlanSummary {
  return {
    newVersions: plan.changes.filter((c) => c.kind === "new").length,
    changedVersions: plan.changes.filter((c) => c.kind === "changed").length,
    unchanged: plan.unchanged,
    errors: plan.errors.length,
    warnings: plan.warnings.length,
    writes: plan.catalogWrites.size + plan.priceWrites.size + plan.historyWrites.size + plan.brandWrites.size,
  };
}

// ─── Escritura ───────────────────────────────────────────────────────────────

export async function applyPricePlan(plan: PricePlan, db: Firestore = getFirestore()): Promise<void> {
  const writer = db.bulkWriter();
  const stamp = { updatedAt: FieldValue.serverTimestamp() };
  for (const [id, doc] of plan.catalogWrites) writer.set(db.collection(CATALOG_VERSIONS).doc(id), { ...doc, ...stamp });
  for (const [id, doc] of plan.priceWrites) writer.set(db.collection(PRICES).doc(id), { ...doc, ...stamp });
  for (const [path, doc] of plan.historyWrites) writer.set(db.collection(PRICES).doc(path), { ...doc, ...stamp });
  for (const [slug, doc] of plan.brandWrites) writer.set(db.collection(CATALOG_BRANDS).doc(slug), { ...doc, ...stamp });
  await writer.close();
}

// ─── Registro ────────────────────────────────────────────────────────────────

export interface SyncLogEntry {
  provider: PriceSource;
  trigger: "manual" | "scheduled";
  status: "ok" | "error";
  startedAt: Date;
  actorUid?: string;
  fileName?: string;
  sourceName?: string;
  summary?: PlanSummary;
  error?: string;
}

export async function writeSyncLog(entry: SyncLogEntry, db: Firestore = getFirestore()): Promise<void> {
  const clean = Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined));
  await db.collection(PRICE_SYNC_LOGS).add({ ...clean, finishedAt: FieldValue.serverTimestamp() });
}
