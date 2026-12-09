// functions/src/prices/index.ts
// Functions de precios de referencia:
// - previewPriceImport / commitPriceImport: importador manual (CSV/XLSX) del
//   panel admin del portal. La confirmación recalcula el plan y lo compara con
//   la huella de la vista previa antes de escribir.
// - savePriceSyncConfig: frecuencia de la sincronización y proveedores activos.
// - syncPriceProviders: sincronización programada de los proveedores remotos
//   (hoy solo InfoAuto, apagado hasta tener el contrato).
// Solo usuarios con users/{uid}.role == "admin".
import { getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall, type CallableRequest } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import * as logger from "firebase-functions/logger";
import type { PriceCurrency } from "../shared/vehicle-catalog";
import { applyPricePlan, planPriceChanges, summarizePlan, writeSyncLog, type PricePlan } from "./apply";
import { InfoAutoProvider, type InfoAutoConfig } from "./infoautoProvider";
import { MAX_IMPORT_BYTES, ManualProvider } from "./manualProvider";

const REGION = "us-central1";
const TIME_ZONE = "America/Argentina/Buenos_Aires";
const PRICE_SYNC_CONFIG = "config/priceSync";
/** Cuántos ítems de cada lista devuelve la vista previa (el resto se cuenta). */
const PREVIEW_LIMIT = 300;

type SyncFrequency = "weekly" | "monthly";

interface PriceSyncConfig {
  frequency: SyncFrequency;
  providers: { infoauto: InfoAutoConfig };
  /** Último sync exitoso por proveedor (ISO), para pedir solo lo nuevo. */
  lastSuccess?: Record<string, string>;
}

const DEFAULT_CONFIG: PriceSyncConfig = {
  frequency: "weekly",
  providers: { infoauto: { enabled: false } },
};

async function readConfig(): Promise<PriceSyncConfig> {
  const snap = await getFirestore().doc(PRICE_SYNC_CONFIG).get();
  const data = (snap.data() ?? {}) as Partial<PriceSyncConfig>;
  return {
    frequency: data.frequency === "monthly" ? "monthly" : "weekly",
    providers: { infoauto: { ...DEFAULT_CONFIG.providers.infoauto, ...(data.providers?.infoauto ?? {}) } },
    lastSuccess: data.lastSuccess ?? {},
  };
}

async function requireAdmin(request: CallableRequest): Promise<string> {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Necesitás iniciar sesión.");
  const snap = await getFirestore().doc(`users/${uid}`).get();
  if (snap.data()?.role !== "admin") throw new HttpsError("permission-denied", "Solo administradores.");
  return uid;
}

// ─── Importador manual ───────────────────────────────────────────────────────

interface ImportInput {
  fileBase64?: unknown;
  fileName?: unknown;
  currency?: unknown;
  sourceName?: unknown;
  sourceDate?: unknown;
  planHash?: unknown;
}

function parseImportInput(data: ImportInput) {
  const fileName = typeof data.fileName === "string" ? data.fileName.trim() : "";
  if (!fileName) throw new HttpsError("invalid-argument", "Falta el archivo.");
  if (typeof data.fileBase64 !== "string" || !data.fileBase64) throw new HttpsError("invalid-argument", "Falta el archivo.");
  // base64 ocupa ~4/3 del archivo: se corta antes de decodificar.
  if (data.fileBase64.length > Math.ceil((MAX_IMPORT_BYTES * 4) / 3) + 4) {
    throw new HttpsError("invalid-argument", "El archivo supera los 5 MB.");
  }
  const currency = data.currency === "ARS" || data.currency === "USD" ? (data.currency as PriceCurrency) : null;
  if (!currency) throw new HttpsError("invalid-argument", "Elegí la moneda del archivo (ARS o USD).");
  const sourceName = typeof data.sourceName === "string" ? data.sourceName.trim() : "";
  if (sourceName.length < 2 || sourceName.length > 80) {
    throw new HttpsError("invalid-argument", "Escribí el nombre de la fuente (entre 2 y 80 caracteres).");
  }
  const sourceDate = typeof data.sourceDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.sourceDate) ? new Date(`${data.sourceDate}T12:00:00Z`) : null;
  if (!sourceDate || Number.isNaN(sourceDate.getTime())) throw new HttpsError("invalid-argument", "Fecha de los datos inválida.");
  if (sourceDate.getTime() > Date.now() + 24 * 3600 * 1000) throw new HttpsError("invalid-argument", "La fecha de los datos no puede ser futura.");

  return {
    buffer: Buffer.from(data.fileBase64, "base64"),
    options: { fileName, currency, sourceName, sourceUpdatedAt: sourceDate },
  };
}

async function planFromFile(data: ImportInput): Promise<{ plan: PricePlan; fileName: string; sourceName: string }> {
  const { buffer, options } = parseImportInput(data);
  const batch = await new ManualProvider(buffer, options).fetchPrices();
  const plan = await planPriceChanges(batch, "manual");
  return { plan, fileName: options.fileName, sourceName: options.sourceName };
}

const importOptions = { region: REGION, memory: "1GiB" as const, timeoutSeconds: 300, cors: true };

export const previewPriceImport = onCall(importOptions, async (request) => {
  await requireAdmin(request);
  const { plan } = await planFromFile(request.data as ImportInput);
  return {
    summary: summarizePlan(plan),
    planHash: plan.hash,
    changes: plan.changes.slice(0, PREVIEW_LIMIT),
    errors: plan.errors.slice(0, PREVIEW_LIMIT),
    warnings: plan.warnings.slice(0, PREVIEW_LIMIT),
  };
});

export const commitPriceImport = onCall(importOptions, async (request) => {
  const actorUid = await requireAdmin(request);
  const input = request.data as ImportInput;
  if (typeof input.planHash !== "string" || !input.planHash) {
    throw new HttpsError("invalid-argument", "Falta la vista previa: previsualizá antes de confirmar.");
  }
  const startedAt = new Date();
  const { plan, fileName, sourceName } = await planFromFile(input);
  if (plan.hash !== input.planHash) {
    throw new HttpsError("failed-precondition", "Los datos cambiaron desde la vista previa. Volvé a previsualizar.");
  }
  const summary = summarizePlan(plan);
  try {
    await applyPricePlan(plan);
    await writeSyncLog({ provider: "manual", trigger: "manual", status: "ok", startedAt, actorUid, fileName, sourceName, summary });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    logger.error("commitPriceImport falló", { error, fileName });
    await writeSyncLog({ provider: "manual", trigger: "manual", status: "error", startedAt, actorUid, fileName, sourceName, summary, error });
    throw new HttpsError("internal", "No se pudo guardar la importación. Revisá el registro de sincronizaciones.");
  }
  return { summary };
});

// ─── Configuración ───────────────────────────────────────────────────────────

export const savePriceSyncConfig = onCall({ region: REGION, cors: true }, async (request) => {
  await requireAdmin(request);
  const { frequency, infoautoEnabled } = (request.data ?? {}) as { frequency?: unknown; infoautoEnabled?: unknown };
  if (frequency !== "weekly" && frequency !== "monthly") throw new HttpsError("invalid-argument", "Frecuencia inválida.");
  if (typeof infoautoEnabled !== "boolean") throw new HttpsError("invalid-argument", "Falta el estado de InfoAuto.");
  await getFirestore()
    .doc(PRICE_SYNC_CONFIG)
    .set({ frequency, providers: { infoauto: { enabled: infoautoEnabled } } }, { merge: true });
  return { frequency, infoautoEnabled };
});

// ─── Sincronización programada ───────────────────────────────────────────────
// Corre todos los lunes; con frecuencia mensual solo el primer lunes del mes.
// Es idempotente: el plan solo escribe lo que cambió respecto de Firestore.

function dayOfMonthInArgentina(date: Date): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, day: "numeric" }).format(date));
}

export const syncPriceProviders = onSchedule(
  { schedule: "0 6 * * 1", timeZone: TIME_ZONE, region: REGION, memory: "1GiB", timeoutSeconds: 540 },
  async () => {
    const config = await readConfig();
    if (config.frequency === "monthly" && dayOfMonthInArgentina(new Date()) > 7) {
      logger.info("syncPriceProviders: frecuencia mensual, no toca esta semana.");
      return;
    }
    if (!config.providers.infoauto.enabled) {
      logger.info("syncPriceProviders: no hay proveedores remotos activos.");
      return;
    }

    const startedAt = new Date();
    const provider = new InfoAutoProvider(config.providers.infoauto);
    const last = config.lastSuccess?.infoauto;
    try {
      const batch = await provider.fetchPrices(last ? new Date(last) : undefined);
      const plan = await planPriceChanges(batch, "infoauto");
      await applyPricePlan(plan);
      await writeSyncLog({
        provider: "infoauto",
        trigger: "scheduled",
        status: "ok",
        startedAt,
        sourceName: batch.sourceName,
        summary: summarizePlan(plan),
      });
      await getFirestore()
        .doc(PRICE_SYNC_CONFIG)
        .set({ lastSuccess: { infoauto: startedAt.toISOString() } }, { merge: true });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      logger.error("syncPriceProviders: InfoAuto falló", { error });
      await writeSyncLog({ provider: "infoauto", trigger: "scheduled", status: "error", startedAt, error });
    }
  },
);
