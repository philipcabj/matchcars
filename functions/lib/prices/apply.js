"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PRICE_SYNC_LOGS = void 0;
exports.planPriceChanges = planPriceChanges;
exports.summarizePlan = summarizePlan;
exports.applyPricePlan = applyPricePlan;
exports.writeSyncLog = writeSyncLog;
// functions/src/prices/apply.ts
// Motor único de escritura de catálogo y precios. Lo usan el importador manual
// (vista previa + confirmación) y la sincronización programada.
//
// 1. planPriceChanges: lee el estado actual y calcula qué cambia, sin escribir.
// 2. applyPricePlan: escribe solo lo que cambió (catalog_versions, prices,
//    prices/{id}/history/{aaaa-mm}, catalog_brands).
// El plan tiene una huella (hash): la confirmación del importador la compara
// para garantizar que se escribe exactamente lo que se vio en la vista previa.
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const vehicle_catalog_1 = require("../shared/vehicle-catalog");
exports.PRICE_SYNC_LOGS = "price_sync_logs";
/** Cambio de precio mayor a este porcentaje: se avisa en la vista previa. */
const BIG_CHANGE_RATIO = 0.5;
// ─── Utilidades ──────────────────────────────────────────────────────────────
/** JSON con claves ordenadas y fechas/Timestamps comparables; ignora updatedAt. */
function stable(value) {
    if (value instanceof firestore_1.Timestamp)
        return value.toDate().toISOString();
    if (value instanceof Date)
        return value.toISOString();
    if (Array.isArray(value))
        return value.map(stable);
    if (value && typeof value === "object") {
        const obj = value;
        return Object.fromEntries(Object.keys(obj)
            .filter((k) => k !== "updatedAt" && obj[k] !== undefined)
            .sort()
            .map((k) => [k, stable(obj[k])]));
    }
    return value;
}
const stableJson = (value) => JSON.stringify(stable(value));
function yearsOf(usedByYear) {
    return Object.keys(usedByYear)
        .map(Number)
        .sort((a, b) => b - a);
}
async function getAllDocs(db, collection, ids) {
    const out = new Map();
    for (let i = 0; i < ids.length; i += 300) {
        const chunk = ids.slice(i, i + 300);
        if (!chunk.length)
            continue;
        const snaps = await db.getAll(...chunk.map((id) => db.collection(collection).doc(id)));
        snaps.forEach((snap, k) => {
            if (snap.exists)
                out.set(chunk[k], snap.data());
        });
    }
    return out;
}
function buildBrandDoc(slug, versions) {
    var _a, _b;
    const models = new Map();
    for (const v of versions) {
        let m = models.get(v.modelSlug);
        if (!m) {
            m = { name: v.model, slug: v.modelSlug, versionCount: 0, pricedVersionCount: 0, minYear: null, maxYear: null, has0km: false };
            models.set(v.modelSlug, m);
        }
        m.versionCount++;
        if (v.active)
            m.pricedVersionCount++;
        if (v.has0km)
            m.has0km = true;
        for (const y of v.years) {
            m.minYear = m.minYear === null ? y : Math.min(m.minYear, y);
            m.maxYear = m.maxYear === null ? y : Math.max(m.maxYear, y);
        }
    }
    return {
        name: (_b = (_a = versions[0]) === null || _a === void 0 ? void 0 : _a.brand) !== null && _b !== void 0 ? _b : slug,
        slug,
        models: [...models.values()].sort((a, b) => a.name.localeCompare(b.name, "es")),
    };
}
// ─── Plan ────────────────────────────────────────────────────────────────────
async function planPriceChanges(batch, source, db = (0, firestore_1.getFirestore)()) {
    var _a, _b, _c, _d, _e, _f;
    const errors = [...batch.errors];
    const warnings = [];
    const changes = [];
    let unchanged = 0;
    // Catálogo completo en memoria (~6k docs): resuelve códigos externos y
    // permite reconstruir catalog_brands sin más lecturas.
    const catalogSnap = await db.collection(vehicle_catalog_1.CATALOG_VERSIONS).get();
    const catalog = new Map();
    const byExternalId = new Map();
    catalogSnap.forEach((d) => {
        var _a;
        const v = d.data();
        catalog.set(d.id, v);
        if ((_a = v.externalIds) === null || _a === void 0 ? void 0 : _a.infoauto)
            byExternalId.set(v.externalIds.infoauto, d.id);
    });
    // Resolver cada fila a un versionId.
    const resolved = [];
    const usedIds = new Map();
    batch.prices.forEach((entry, rowIndex) => {
        var _a, _b, _c, _d;
        const label = { brand: entry.brand, model: entry.model, version: entry.version };
        const byName = (0, vehicle_catalog_1.buildVersionId)(entry.brand, entry.model, entry.version);
        let versionId = byName;
        if (entry.externalId) {
            const byCode = byExternalId.get(entry.externalId);
            if (byCode) {
                versionId = byCode;
            }
            else {
                const otherCode = (_b = (_a = catalog.get(byName)) === null || _a === void 0 ? void 0 : _a.externalIds) === null || _b === void 0 ? void 0 : _b.infoauto;
                if (otherCode && otherCode !== entry.externalId) {
                    errors.push(Object.assign(Object.assign({ row: (_c = entry.row) !== null && _c !== void 0 ? _c : rowIndex + 1 }, label), { message: `La versión ya tiene el código ${otherCode}; el archivo trae ${entry.externalId}.` }));
                    return;
                }
            }
        }
        if (usedIds.has(versionId)) {
            errors.push(Object.assign(Object.assign({ row: (_d = entry.row) !== null && _d !== void 0 ? _d : rowIndex + 1 }, label), { message: "Otra fila del archivo apunta a la misma versión." }));
            return;
        }
        usedIds.set(versionId, rowIndex);
        resolved.push({ entry, versionId, rowIndex });
    });
    const existingPrices = await getAllDocs(db, vehicle_catalog_1.PRICES, resolved.map((r) => r.versionId));
    const catalogWrites = new Map();
    const priceWrites = new Map();
    const historyWrites = new Map();
    const period = (0, vehicle_catalog_1.periodKey)(batch.sourceUpdatedAt);
    for (const { entry, versionId, rowIndex } of resolved) {
        const cur = catalog.get(versionId);
        const ep = existingPrices.get(versionId);
        const label = `${entry.brand} ${entry.model} ${entry.version}`;
        const before0km = (_a = ep === null || ep === void 0 ? void 0 : ep.price0km) !== null && _a !== void 0 ? _a : null;
        const beforeUsed = Object.assign({}, ((_b = ep === null || ep === void 0 ? void 0 : ep.usedByYear) !== null && _b !== void 0 ? _b : {}));
        const hasExistingPrices = before0km !== null || Object.keys(beforeUsed).length > 0;
        const touchesPrices = entry.price0km !== undefined || Object.keys(entry.usedByYear).length > 0;
        if (touchesPrices && hasExistingPrices && (ep === null || ep === void 0 ? void 0 : ep.currency) && ep.currency !== batch.currency) {
            errors.push({
                row: (_c = entry.row) !== null && _c !== void 0 ? _c : rowIndex + 1,
                brand: entry.brand,
                model: entry.model,
                version: entry.version,
                message: `La versión tiene precios en ${ep.currency} y el archivo es ${batch.currency}.`,
            });
            continue;
        }
        const after0km = entry.price0km === undefined ? before0km : entry.price0km;
        const afterUsed = Object.assign({}, beforeUsed);
        for (const [year, value] of Object.entries(entry.usedByYear)) {
            if (value === null)
                delete afterUsed[year];
            else
                afterUsed[year] = value;
        }
        const fieldChanges = [];
        if (after0km !== before0km)
            fieldChanges.push({ field: "0km", before: before0km, after: after0km });
        const allYears = new Set([...Object.keys(beforeUsed), ...Object.keys(afterUsed)]);
        for (const year of [...allYears].sort((a, b) => Number(b) - Number(a))) {
            const b = (_d = beforeUsed[year]) !== null && _d !== void 0 ? _d : null;
            const a = (_e = afterUsed[year]) !== null && _e !== void 0 ? _e : null;
            if (a !== b)
                fieldChanges.push({ field: year, before: b, after: a });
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
        const externalIds = Object.assign({}, ((_f = cur === null || cur === void 0 ? void 0 : cur.externalIds) !== null && _f !== void 0 ? _f : {}));
        const externalIdAdded = entry.externalId && externalIds.infoauto !== entry.externalId ? entry.externalId : undefined;
        if (externalIdAdded)
            externalIds.infoauto = externalIdAdded;
        const nextCatalog = cur
            ? Object.assign(Object.assign({}, cur), { externalIds, years, has0km, active: has0km || years.length > 0 }) : {
            versionId,
            brand: (0, vehicle_catalog_1.brandDisplayName)(entry.brand),
            brandSlug: (0, vehicle_catalog_1.brandSlug)(entry.brand),
            model: (0, vehicle_catalog_1.modelDisplayName)(entry.model),
            modelSlug: (0, vehicle_catalog_1.modelSlug)(entry.model),
            version: (0, vehicle_catalog_1.versionDisplayName)(entry.version),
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
            const doc = {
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
            historyWrites.set(`${versionId}/${vehicle_catalog_1.PRICE_HISTORY}/${period}`, {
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
    const existingBrands = await getAllDocs(db, vehicle_catalog_1.CATALOG_BRANDS, [...touchedBrands]);
    const brandWrites = new Map();
    for (const slug of touchedBrands) {
        const doc = buildBrandDoc(slug, [...catalog.values()].filter((v) => v.brandSlug === slug));
        if (stableJson(existingBrands.get(slug)) !== stableJson(doc))
            brandWrites.set(slug, doc);
    }
    const hash = (0, node_crypto_1.createHash)("sha256")
        .update(stableJson({
        catalog: [...catalogWrites.entries()].sort(),
        prices: [...priceWrites.entries()].sort(),
        history: [...historyWrites.entries()].sort(),
        brands: [...brandWrites.entries()].sort(),
    }))
        .digest("hex");
    return { catalogWrites, priceWrites, historyWrites, brandWrites, changes, unchanged, errors, warnings, hash };
}
function summarizePlan(plan) {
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
async function applyPricePlan(plan, db = (0, firestore_1.getFirestore)()) {
    const writer = db.bulkWriter();
    const stamp = { updatedAt: firestore_1.FieldValue.serverTimestamp() };
    for (const [id, doc] of plan.catalogWrites)
        writer.set(db.collection(vehicle_catalog_1.CATALOG_VERSIONS).doc(id), Object.assign(Object.assign({}, doc), stamp));
    for (const [id, doc] of plan.priceWrites)
        writer.set(db.collection(vehicle_catalog_1.PRICES).doc(id), Object.assign(Object.assign({}, doc), stamp));
    for (const [path, doc] of plan.historyWrites)
        writer.set(db.collection(vehicle_catalog_1.PRICES).doc(path), Object.assign(Object.assign({}, doc), stamp));
    for (const [slug, doc] of plan.brandWrites)
        writer.set(db.collection(vehicle_catalog_1.CATALOG_BRANDS).doc(slug), Object.assign(Object.assign({}, doc), stamp));
    await writer.close();
}
async function writeSyncLog(entry, db = (0, firestore_1.getFirestore)()) {
    const clean = Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined));
    await db.collection(exports.PRICE_SYNC_LOGS).add(Object.assign(Object.assign({}, clean), { finishedAt: firestore_1.FieldValue.serverTimestamp() }));
}
//# sourceMappingURL=apply.js.map