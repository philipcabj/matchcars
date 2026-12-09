"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.syncPriceProviders = exports.savePriceSyncConfig = exports.commitPriceImport = exports.previewPriceImport = void 0;
// functions/src/prices/index.ts
// Functions de precios de referencia:
// - previewPriceImport / commitPriceImport: importador manual (CSV/XLSX) del
//   panel admin del portal. La confirmación recalcula el plan y lo compara con
//   la huella de la vista previa antes de escribir.
// - savePriceSyncConfig: frecuencia de la sincronización y proveedores activos.
// - syncPriceProviders: sincronización programada de los proveedores remotos
//   (hoy solo InfoAuto, apagado hasta tener el contrato).
// Solo usuarios con users/{uid}.role == "admin".
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const logger = __importStar(require("firebase-functions/logger"));
const apply_1 = require("./apply");
const infoautoProvider_1 = require("./infoautoProvider");
const manualProvider_1 = require("./manualProvider");
const REGION = "us-central1";
const TIME_ZONE = "America/Argentina/Buenos_Aires";
const PRICE_SYNC_CONFIG = "config/priceSync";
/** Cuántos ítems de cada lista devuelve la vista previa (el resto se cuenta). */
const PREVIEW_LIMIT = 300;
const DEFAULT_CONFIG = {
    frequency: "weekly",
    providers: { infoauto: { enabled: false } },
};
async function readConfig() {
    var _a, _b, _c, _d;
    const snap = await (0, firestore_1.getFirestore)().doc(PRICE_SYNC_CONFIG).get();
    const data = ((_a = snap.data()) !== null && _a !== void 0 ? _a : {});
    return {
        frequency: data.frequency === "monthly" ? "monthly" : "weekly",
        providers: { infoauto: Object.assign(Object.assign({}, DEFAULT_CONFIG.providers.infoauto), ((_c = (_b = data.providers) === null || _b === void 0 ? void 0 : _b.infoauto) !== null && _c !== void 0 ? _c : {})) },
        lastSuccess: (_d = data.lastSuccess) !== null && _d !== void 0 ? _d : {},
    };
}
async function requireAdmin(request) {
    var _a, _b;
    const uid = (_a = request.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid)
        throw new https_1.HttpsError("unauthenticated", "Necesitás iniciar sesión.");
    const snap = await (0, firestore_1.getFirestore)().doc(`users/${uid}`).get();
    if (((_b = snap.data()) === null || _b === void 0 ? void 0 : _b.role) !== "admin")
        throw new https_1.HttpsError("permission-denied", "Solo administradores.");
    return uid;
}
function parseImportInput(data) {
    const fileName = typeof data.fileName === "string" ? data.fileName.trim() : "";
    if (!fileName)
        throw new https_1.HttpsError("invalid-argument", "Falta el archivo.");
    if (typeof data.fileBase64 !== "string" || !data.fileBase64)
        throw new https_1.HttpsError("invalid-argument", "Falta el archivo.");
    // base64 ocupa ~4/3 del archivo: se corta antes de decodificar.
    if (data.fileBase64.length > Math.ceil((manualProvider_1.MAX_IMPORT_BYTES * 4) / 3) + 4) {
        throw new https_1.HttpsError("invalid-argument", "El archivo supera los 5 MB.");
    }
    const currency = data.currency === "ARS" || data.currency === "USD" ? data.currency : null;
    if (!currency)
        throw new https_1.HttpsError("invalid-argument", "Elegí la moneda del archivo (ARS o USD).");
    const sourceName = typeof data.sourceName === "string" ? data.sourceName.trim() : "";
    if (sourceName.length < 2 || sourceName.length > 80) {
        throw new https_1.HttpsError("invalid-argument", "Escribí el nombre de la fuente (entre 2 y 80 caracteres).");
    }
    const sourceDate = typeof data.sourceDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.sourceDate) ? new Date(`${data.sourceDate}T12:00:00Z`) : null;
    if (!sourceDate || Number.isNaN(sourceDate.getTime()))
        throw new https_1.HttpsError("invalid-argument", "Fecha de los datos inválida.");
    if (sourceDate.getTime() > Date.now() + 24 * 3600 * 1000)
        throw new https_1.HttpsError("invalid-argument", "La fecha de los datos no puede ser futura.");
    return {
        buffer: Buffer.from(data.fileBase64, "base64"),
        options: { fileName, currency, sourceName, sourceUpdatedAt: sourceDate },
    };
}
async function planFromFile(data) {
    const { buffer, options } = parseImportInput(data);
    const batch = await new manualProvider_1.ManualProvider(buffer, options).fetchPrices();
    const plan = await (0, apply_1.planPriceChanges)(batch, "manual");
    return { plan, fileName: options.fileName, sourceName: options.sourceName };
}
const importOptions = { region: REGION, memory: "1GiB", timeoutSeconds: 300, cors: true };
exports.previewPriceImport = (0, https_1.onCall)(importOptions, async (request) => {
    await requireAdmin(request);
    const { plan } = await planFromFile(request.data);
    return {
        summary: (0, apply_1.summarizePlan)(plan),
        planHash: plan.hash,
        changes: plan.changes.slice(0, PREVIEW_LIMIT),
        errors: plan.errors.slice(0, PREVIEW_LIMIT),
        warnings: plan.warnings.slice(0, PREVIEW_LIMIT),
    };
});
exports.commitPriceImport = (0, https_1.onCall)(importOptions, async (request) => {
    const actorUid = await requireAdmin(request);
    const input = request.data;
    if (typeof input.planHash !== "string" || !input.planHash) {
        throw new https_1.HttpsError("invalid-argument", "Falta la vista previa: previsualizá antes de confirmar.");
    }
    const startedAt = new Date();
    const { plan, fileName, sourceName } = await planFromFile(input);
    if (plan.hash !== input.planHash) {
        throw new https_1.HttpsError("failed-precondition", "Los datos cambiaron desde la vista previa. Volvé a previsualizar.");
    }
    const summary = (0, apply_1.summarizePlan)(plan);
    try {
        await (0, apply_1.applyPricePlan)(plan);
        await (0, apply_1.writeSyncLog)({ provider: "manual", trigger: "manual", status: "ok", startedAt, actorUid, fileName, sourceName, summary });
    }
    catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        logger.error("commitPriceImport falló", { error, fileName });
        await (0, apply_1.writeSyncLog)({ provider: "manual", trigger: "manual", status: "error", startedAt, actorUid, fileName, sourceName, summary, error });
        throw new https_1.HttpsError("internal", "No se pudo guardar la importación. Revisá el registro de sincronizaciones.");
    }
    return { summary };
});
// ─── Configuración ───────────────────────────────────────────────────────────
exports.savePriceSyncConfig = (0, https_1.onCall)({ region: REGION, cors: true }, async (request) => {
    var _a;
    await requireAdmin(request);
    const { frequency, infoautoEnabled } = ((_a = request.data) !== null && _a !== void 0 ? _a : {});
    if (frequency !== "weekly" && frequency !== "monthly")
        throw new https_1.HttpsError("invalid-argument", "Frecuencia inválida.");
    if (typeof infoautoEnabled !== "boolean")
        throw new https_1.HttpsError("invalid-argument", "Falta el estado de InfoAuto.");
    await (0, firestore_1.getFirestore)()
        .doc(PRICE_SYNC_CONFIG)
        .set({ frequency, providers: { infoauto: { enabled: infoautoEnabled } } }, { merge: true });
    return { frequency, infoautoEnabled };
});
// ─── Sincronización programada ───────────────────────────────────────────────
// Corre todos los lunes; con frecuencia mensual solo el primer lunes del mes.
// Es idempotente: el plan solo escribe lo que cambió respecto de Firestore.
function dayOfMonthInArgentina(date) {
    return Number(new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, day: "numeric" }).format(date));
}
exports.syncPriceProviders = (0, scheduler_1.onSchedule)({ schedule: "0 6 * * 1", timeZone: TIME_ZONE, region: REGION, memory: "1GiB", timeoutSeconds: 540 }, async () => {
    var _a;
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
    const provider = new infoautoProvider_1.InfoAutoProvider(config.providers.infoauto);
    const last = (_a = config.lastSuccess) === null || _a === void 0 ? void 0 : _a.infoauto;
    try {
        const batch = await provider.fetchPrices(last ? new Date(last) : undefined);
        const plan = await (0, apply_1.planPriceChanges)(batch, "infoauto");
        await (0, apply_1.applyPricePlan)(plan);
        await (0, apply_1.writeSyncLog)({
            provider: "infoauto",
            trigger: "scheduled",
            status: "ok",
            startedAt,
            sourceName: batch.sourceName,
            summary: (0, apply_1.summarizePlan)(plan),
        });
        await (0, firestore_1.getFirestore)()
            .doc(PRICE_SYNC_CONFIG)
            .set({ lastSuccess: { infoauto: startedAt.toISOString() } }, { merge: true });
    }
    catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        logger.error("syncPriceProviders: InfoAuto falló", { error });
        await (0, apply_1.writeSyncLog)({ provider: "infoauto", trigger: "scheduled", status: "error", startedAt, error });
    }
});
//# sourceMappingURL=index.js.map