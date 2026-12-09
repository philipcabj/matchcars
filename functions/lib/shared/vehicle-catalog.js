"use strict";
// ARCHIVO GENERADO por scripts/sync-shared.mjs — NO EDITAR.
// El original es shared/vehicle-catalog.ts: editalo ahí y corré el script.
Object.defineProperty(exports, "__esModule", { value: true });
exports.MIN_VALID_PRICE = exports.PRICE_HISTORY = exports.PRICES = exports.CATALOG_BRANDS = exports.CATALOG_VERSIONS = void 0;
exports.cleanName = cleanName;
exports.slugify = slugify;
exports.compactKey = compactKey;
exports.brandDisplayName = brandDisplayName;
exports.modelDisplayName = modelDisplayName;
exports.versionDisplayName = versionDisplayName;
exports.brandSlug = brandSlug;
exports.modelSlug = modelSlug;
exports.buildVersionId = buildVersionId;
exports.parsePriceInput = parsePriceInput;
exports.periodKey = periodKey;
// shared/vehicle-catalog.ts
// Única fuente de la lógica pura del catálogo de versiones y precios de
// referencia: tipos de Firestore, armado de IDs y normalización de nombres.
// No importa Firebase ni nada de React: lo usan la app (Expo), los scripts de
// Node y, copiado, functions/portal/marketplace (el portal fija su raíz de
// compilación en su carpeta y no puede importar desde acá).
//
// Solo sintaxis de TypeScript "borrable" (sin enum ni namespace) para que Node
// lo pueda ejecutar directo con type stripping (scripts/seed-catalog-prices.mjs).
// ─── Colecciones ─────────────────────────────────────────────────────────────
exports.CATALOG_VERSIONS = "catalog_versions";
exports.CATALOG_BRANDS = "catalog_brands";
exports.PRICES = "prices";
exports.PRICE_HISTORY = "history";
// ─── Normalización de texto ──────────────────────────────────────────────────
function stripAccents(s) {
    return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}
/** Espacios simples y guiones sin espacios alrededor ("PICK - UP" → "PICK-UP"). */
function cleanName(raw) {
    return String(raw !== null && raw !== void 0 ? raw : "")
        .replace(/\s+/g, " ")
        .replace(/\s*-\s*/g, "-")
        .trim();
}
/**
 * "Citroën C4 Cactus" → "citroen-c4-cactus". "2,0" queda "2-0". El "+" se
 * conserva como "plus": "LTZ +" es otra versión que "LTZ".
 */
function slugify(raw) {
    return stripAccents(cleanName(raw))
        .replace(/\+/g, " plus ")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}
/**
 * Clave para comparar sin importar espacios, guiones ni acentos:
 * "RAV - 4", "Rav4" y "RAV-4" dan "rav4". Es para el matching, no para IDs.
 */
function compactKey(raw) {
    return slugify(raw).replace(/-/g, "");
}
// ─── Nombres para mostrar ────────────────────────────────────────────────────
// Clave: compactKey del nombre. Marcas que no se escriben en Title Case.
const BRAND_DISPLAY = {
    baic: "BAIC",
    bmw: "BMW",
    byd: "BYD",
    citroen: "Citroën",
    dfsk: "DFSK",
    dsautomobiles: "DS Automobiles",
    faw: "FAW",
    gwm: "GWM",
    jac: "JAC",
    jmc: "JMC",
    jmev: "JMEV",
    kyc: "KYC",
    mclaren: "McLaren",
    mercedesbenz: "Mercedes-Benz",
    mg: "MG",
    minicooper: "Mini",
    mini: "Mini",
    ram: "RAM",
    vw: "Volkswagen",
};
// Clave: compactKey del modelo. Modelos que la regla general escribe mal.
const MODEL_DISPLAY = {
    ka: "Ka",
    up: "Up!",
    rav4: "RAV4",
    ix35: "ix35",
    i10: "i10",
    i30: "i30",
    grandi10: "Grand i10",
};
// Palabras sueltas que la regla de siglas escribiría mal ("PICK-UP" → "Pick-UP").
const WORD_DISPLAY = {
    "pick-up": "Pick-Up",
    ka: "Ka",
    "up!": "Up!",
};
function titleWord(word) {
    const fixed = WORD_DISPLAY[word.toLowerCase()];
    if (fixed)
        return fixed;
    return word
        .split("-")
        .map((part) => {
        if (!part)
            return part;
        // Con números o de 1–2 letras: sigla ("SW4", "HR", "T200", "C-HR").
        if (/\d/.test(part) || part.replace(/[^A-Za-z]/g, "").length <= 2)
            return part.toUpperCase();
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    })
        .join("-");
}
function titleCase(raw) {
    return cleanName(raw).split(" ").map(titleWord).join(" ");
}
/** "MERCEDES BENZ" → "Mercedes-Benz", "TOYOTA" → "Toyota", "VW" → "Volkswagen". */
function brandDisplayName(raw) {
    var _a;
    return (_a = BRAND_DISPLAY[compactKey(raw)]) !== null && _a !== void 0 ? _a : titleCase(raw);
}
/** "HILUX PICK - UP" → "Hilux Pick-Up", "COROLLA CROSS" → "Corolla Cross", "RAV - 4" → "RAV4". */
function modelDisplayName(raw) {
    var _a;
    return (_a = MODEL_DISPLAY[compactKey(raw)]) !== null && _a !== void 0 ? _a : titleCase(raw);
}
/** La versión se respeta como la escribe la fuente; solo se limpian espacios. */
function versionDisplayName(raw) {
    return String(raw !== null && raw !== void 0 ? raw : "").replace(/\s+/g, " ").trim();
}
/** Slug de marca: siempre a partir del nombre para mostrar, así "VW" y "Volkswagen" coinciden. */
function brandSlug(raw) {
    return slugify(brandDisplayName(raw));
}
/** Slug de modelo: a partir del nombre para mostrar, así "RAV - 4" y "RAV4" coinciden. */
function modelSlug(raw) {
    return slugify(modelDisplayName(raw));
}
/** ID de documento estable: reimportar la misma versión pisa el mismo doc. */
function buildVersionId(brand, model, version) {
    return `${brandSlug(brand)}__${modelSlug(model)}__${slugify(version)}`;
}
// ─── Precios ─────────────────────────────────────────────────────────────────
/** Ningún auto vale menos que esto: debajo es un dato mal cargado. */
exports.MIN_VALID_PRICE = 1000;
/**
 * Lee un precio escrito a mano o exportado de Excel. Devuelve null si está vacío
 * o no es válido. Acepta "26353", "26.353", "1.234.567", "26353,50" y el formato
 * con coma de miles al que Excel le recortó los ceros: "111,66" = 111.660.
 */
function parsePriceInput(raw) {
    if (typeof raw === "number")
        return Number.isFinite(raw) && raw >= exports.MIN_VALID_PRICE ? Math.round(raw) : null;
    const s = String(raw !== null && raw !== void 0 ? raw : "").replace(/\s|US\$|\$|ARS|USD/gi, "");
    if (!s || s.toLowerCase() === "null")
        return null;
    let value;
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
        // Puntos de miles y coma decimal: "1.234.567" o "1.234,50".
        value = Number(s.replace(/\./g, "").replace(",", "."));
    }
    else if (/^\d+,\d{1,3}$/.test(s) && Number(s.split(",")[0]) < 1000) {
        // Coma como separador de miles: "111,66" → 111.660 (miles truncados por Excel).
        const [thousands, rest] = s.split(",");
        value = Number(thousands) * 1000 + Number(rest.padEnd(3, "0"));
    }
    else if (/^\d+(,\d{1,2})?$/.test(s)) {
        // Entero, o con centavos: "26353" / "26353,50".
        value = Number(s.replace(",", "."));
    }
    else if (/^\d+(\.\d{1,2})?$/.test(s)) {
        value = Number(s);
    }
    else {
        return null;
    }
    return Number.isFinite(value) && value >= exports.MIN_VALID_PRICE ? Math.round(value) : null;
}
/** "2026-07" para el doc de historial. */
function periodKey(date) {
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}
//# sourceMappingURL=vehicle-catalog.js.map