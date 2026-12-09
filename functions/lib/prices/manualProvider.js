"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ManualProvider = exports.MAX_IMPORT_BYTES = void 0;
// functions/src/prices/manualProvider.ts
// Proveedor "manual": una planilla CSV o XLSX subida desde el panel admin del
// portal. Columnas (el orden no importa, mayúsculas y acentos tampoco):
//   marca | modelo | version | codigo externo (opcional) | 0km | 2025 | 2024 | …
// Celda vacía = no cambiar; "-" = borrar ese valor.
const papaparse_1 = __importDefault(require("papaparse"));
const node_1 = require("read-excel-file/node");
const https_1 = require("firebase-functions/v2/https");
const vehicle_catalog_1 = require("../shared/vehicle-catalog");
exports.MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 20000;
function headerKey(raw) {
    return String(raw !== null && raw !== void 0 ? raw : "")
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
}
const BRAND_HEADERS = ["marca", "brand"];
const MODEL_HEADERS = ["modelo", "model"];
const VERSION_HEADERS = ["version", "versiones"];
const CODE_HEADERS = ["codigoexterno", "codigo", "codia", "codigoinfoauto", "externalid"];
const ZERO_KM_HEADERS = ["0km", "0kms", "precio0km", "price0km", "cerokm"];
function decodeText(buffer) {
    const utf8 = buffer.toString("utf8");
    // Excel en Windows guarda CSV en Latin-1: si UTF-8 deja caracteres rotos, se relee.
    const text = utf8.includes("�") ? buffer.toString("latin1") : utf8;
    return text.replace(/^﻿/, "");
}
async function readRows(buffer, fileName) {
    const lower = fileName.toLowerCase();
    if (lower.endsWith(".xlsx")) {
        try {
            return (await (0, node_1.readSheet)(buffer));
        }
        catch (_a) {
            throw new https_1.HttpsError("invalid-argument", "No se pudo leer el Excel. Guardalo como .xlsx o exportalo a CSV.");
        }
    }
    if (lower.endsWith(".csv") || lower.endsWith(".txt")) {
        const parsed = papaparse_1.default.parse(decodeText(buffer), { skipEmptyLines: "greedy" });
        return parsed.data;
    }
    throw new https_1.HttpsError("invalid-argument", "Formato no soportado: subí un .csv o un .xlsx.");
}
class ManualProvider {
    constructor(buffer, options) {
        this.buffer = buffer;
        this.options = options;
        this.id = "manual";
        this.batch = null;
        if (buffer.length === 0)
            throw new https_1.HttpsError("invalid-argument", "El archivo está vacío.");
        if (buffer.length > exports.MAX_IMPORT_BYTES)
            throw new https_1.HttpsError("invalid-argument", "El archivo supera los 5 MB.");
    }
    async fetchCatalog() {
        const { prices } = await this.fetchPrices();
        return prices.map(({ brand, model, version, externalId }) => ({ brand, model, version, externalId }));
    }
    async fetchPrices() {
        if (!this.batch)
            this.batch = await this.parse();
        return this.batch;
    }
    async parse() {
        const rows = await readRows(this.buffer, this.options.fileName);
        if (rows.length < 2)
            throw new https_1.HttpsError("invalid-argument", "El archivo no tiene filas de datos.");
        if (rows.length > MAX_ROWS + 1)
            throw new https_1.HttpsError("invalid-argument", `Máximo ${MAX_ROWS} filas por archivo.`);
        const headers = rows[0].map(headerKey);
        const find = (names) => headers.findIndex((h) => names.includes(h));
        const col = {
            brand: find(BRAND_HEADERS),
            model: find(MODEL_HEADERS),
            version: find(VERSION_HEADERS),
            code: find(CODE_HEADERS),
            zeroKm: find(ZERO_KM_HEADERS),
        };
        const missing = [
            col.brand < 0 && "marca",
            col.model < 0 && "modelo",
            col.version < 0 && "versión",
        ].filter(Boolean);
        if (missing.length) {
            throw new https_1.HttpsError("invalid-argument", `Faltan columnas: ${missing.join(", ")}.`);
        }
        const maxYear = new Date().getFullYear() + 1;
        const yearCols = [];
        headers.forEach((h, index) => {
            const m = h.match(/^(?:usado)?((?:19|20)\d{2})$/);
            if (m && Number(m[1]) >= 1950 && Number(m[1]) <= maxYear)
                yearCols.push({ index, year: m[1] });
        });
        if (col.zeroKm < 0 && yearCols.length === 0) {
            throw new https_1.HttpsError("invalid-argument", "No hay columnas de precio: agregá \"0km\" o columnas por año (2024, 2023, …).");
        }
        const prices = [];
        const errors = [];
        const seen = new Map();
        const text = (cell) => (cell instanceof Date ? "" : String(cell !== null && cell !== void 0 ? cell : "").replace(/\s+/g, " ").trim());
        // Devuelve undefined = sin cambio, null = borrar, número = valor; o un error.
        const readPrice = (cell) => {
            const raw = text(cell);
            if (!raw)
                return {};
            if (raw === "-")
                return { value: null };
            const value = (0, vehicle_catalog_1.parsePriceInput)(typeof cell === "number" ? cell : raw);
            return value === null ? { error: `"${raw}" no es un precio válido` } : { value };
        };
        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            const rowNumber = i + 1; // como lo ve el usuario en la planilla
            const brand = text(row[col.brand]);
            const model = text(row[col.model]);
            const version = text(row[col.version]);
            if (!brand && !model && !version)
                continue;
            if (!brand || !model || !version) {
                errors.push({ row: rowNumber, message: "Falta marca, modelo o versión.", brand, model, version });
                continue;
            }
            const key = `${brand}|${model}|${version}`.toLowerCase();
            if (seen.has(key)) {
                errors.push({ row: rowNumber, message: `Repite la fila ${seen.get(key)}.`, brand, model, version });
                continue;
            }
            seen.set(key, rowNumber);
            const rowErrors = [];
            const entry = { brand, model, version, row: rowNumber, usedByYear: {} };
            const code = col.code >= 0 ? text(row[col.code]) : "";
            if (code)
                entry.externalId = code;
            if (col.zeroKm >= 0) {
                const { value, error } = readPrice(row[col.zeroKm]);
                if (error)
                    rowErrors.push(`0km: ${error}`);
                else if (value !== undefined)
                    entry.price0km = value;
            }
            for (const { index, year } of yearCols) {
                const { value, error } = readPrice(row[index]);
                if (error)
                    rowErrors.push(`${year}: ${error}`);
                else if (value !== undefined)
                    entry.usedByYear[year] = value;
            }
            if (rowErrors.length) {
                errors.push({ row: rowNumber, message: rowErrors.join(" · "), brand, model, version });
                continue;
            }
            prices.push(entry);
        }
        return {
            prices,
            errors,
            currency: this.options.currency,
            sourceName: this.options.sourceName,
            sourceUpdatedAt: this.options.sourceUpdatedAt,
        };
    }
}
exports.ManualProvider = ManualProvider;
//# sourceMappingURL=manualProvider.js.map