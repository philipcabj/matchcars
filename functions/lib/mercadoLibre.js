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
exports.mlWebhook = exports.mlCopyVehicleImages = exports.mlListItems = exports.mlKeepAlive = exports.mlDisconnect = exports.mlOAuthCallback = exports.mlOAuthStart = exports.MlHttpError = void 0;
exports.getMlAccessToken = getMlAccessToken;
exports.mlGet = mlGet;
exports.mlItemToVehicleDraft = mlItemToVehicleDraft;
// functions/src/mercadoLibre.ts
// Integración con Mercado Libre — Fase 1: conexión de la cuenta de ML de la
// agencia vía OAuth + lectura de sus publicaciones de autos (MLA1744) ya
// traducidas al formato de vehículo de MatchCars, para la pantalla de
// importación del portal. No crea ni modifica nada en ML todavía.
//
// Modelo (mismo esquema que mercadoPago.ts):
//   mlAccounts/{sellerUid}               → estado visible (sin secretos)
//   mlAccounts/{sellerUid}/private/oauth → tokens cifrados (AES-GCM, MP_TOKEN_KEY)
//   mlAccountIndex/{mlUserId}            → una cuenta de ML = una agencia
//   mlOAuthStates/{state}                → nonce de un solo uso, 15 min (+ PKCE verifier)
// sellerUid es el agencyId (= uid del dueño) — ver resolveSellerUid.
//
// Diferencias con Mercado Pago que importan:
//   - El access token de ML dura 6 HORAS (no 180 días): se renueva a demanda,
//     justo antes de usarlo (getMlAccessToken), no solo con un cron.
//   - El refresh token es de UN SOLO USO y rota en cada renovación: si dos
//     llamadas renuevan a la vez, la segunda usa uno ya quemado y ML lo
//     rechaza. Por eso la renovación toma un "lease" en Firestore.
//   - El refresh token vence a los 6 meses: mlKeepAlive renueva todas las
//     cuentas que no se usaron en 30 días para que no se caigan solas.
//
// Configuración (una vez, en developers.mercadolibre.com.ar → Mis aplicaciones):
//   ML_CLIENT_ID      (param)  — App ID de la app de MatchCars en ML
//   ML_REDIRECT_URI   (param)  — URL pública de mlOAuthCallback, registrada en la app
//   ML_CLIENT_SECRET  (secret)
//   (reusa MP_TOKEN_KEY para cifrar, ver mercadoPago.ts)
const https_1 = require("firebase-functions/v2/https");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const firestore_1 = require("firebase-functions/v2/firestore");
const params_1 = require("firebase-functions/params");
const admin = __importStar(require("firebase-admin"));
const crypto = __importStar(require("crypto"));
const mercadoPago_1 = require("./mercadoPago");
const mlClientId = (0, params_1.defineString)("ML_CLIENT_ID");
const mlRedirectUri = (0, params_1.defineString)("ML_REDIRECT_URI");
const mlClientSecret = (0, params_1.defineSecret)("ML_CLIENT_SECRET");
const mpTokenKey = (0, params_1.defineSecret)("MP_TOKEN_KEY");
const ML_AUTH_URL = "https://auth.mercadolibre.com.ar/authorization";
const ML_API = "https://api.mercadolibre.com";
const CARS_CATEGORY = "MLA1744"; // Autos y Camionetas
const STATE_TTL_MS = 15 * 60 * 1000;
const ACCESS_SKEW_MS = 5 * 60 * 1000; // renovar si quedan < 5 min
const LEASE_MS = 20 * 1000;
const KEEPALIVE_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
const RETURN_TARGETS = {
    portal: "https://portal.matchcars.app/dashboard/stock/mercadolibre",
};
// ─── Helpers ────────────────────────────────────────────────────────────────
// Igual que en MP: la cuenta de ML de la agencia la conecta solo el dueño.
// Particulares quedan afuera por ahora (la integración es para el portal).
async function resolveSellerUid(uid) {
    const membership = await admin.firestore().doc(`agencyMemberships/${uid}`).get();
    if (membership.exists) {
        const { agencyId, role } = membership.data();
        if (role !== "owner") {
            throw new https_1.HttpsError("permission-denied", "Solo el dueño de la agencia puede conectar Mercado Libre.");
        }
        return agencyId;
    }
    return uid;
}
// Para leer (listar publicaciones) alcanza con ser miembro de la agencia.
async function resolveAgencyId(uid) {
    const membership = await admin.firestore().doc(`agencyMemberships/${uid}`).get();
    return membership.exists ? membership.data().agencyId : uid;
}
class MlHttpError extends Error {
    constructor(status, path, body) {
        super(`ML ${path} ${status}: ${body.slice(0, 500)}`);
        this.status = status;
        this.path = path;
    }
}
exports.MlHttpError = MlHttpError;
async function mlTokenRequest(params) {
    // ML exige form-urlencoded en /oauth/token (no JSON, a diferencia de MP).
    const res = await fetch(`${ML_API}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams(Object.assign({ client_id: mlClientId.value(), client_secret: mlClientSecret.value() }, params)),
    });
    if (!res.ok)
        throw new MlHttpError(res.status, "/oauth/token", await res.text());
    return (await res.json());
}
function base64url(buf) {
    return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function redirectTo(res, target, params) {
    res.redirect(`${RETURN_TARGETS[target]}?${new URLSearchParams(params).toString()}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// ─── Access token a demanda ─────────────────────────────────────────────────
async function refreshWithLease(sellerUid) {
    const db = admin.firestore();
    const accountRef = db.doc(`mlAccounts/${sellerUid}`);
    const privateRef = accountRef.collection("private").doc("oauth");
    const leaseId = crypto.randomBytes(8).toString("hex");
    for (let attempt = 0; attempt < 8; attempt++) {
        const claim = await db.runTransaction(async (tx) => {
            const snap = await tx.get(privateRef);
            if (!snap.exists)
                throw new https_1.HttpsError("failed-precondition", "Mercado Libre no está conectado.");
            const p = snap.data();
            if (p.accessExpiresAtMs - ACCESS_SKEW_MS > Date.now())
                return { token: p.accessToken };
            if (p.leaseUntilMs && p.leaseUntilMs > Date.now() && p.leaseId !== leaseId)
                return { wait: true };
            tx.update(privateRef, { leaseId, leaseUntilMs: Date.now() + LEASE_MS });
            return { refreshToken: p.refreshToken };
        });
        if ("token" in claim)
            return (0, mercadoPago_1.decryptMpToken)(claim.token);
        if ("wait" in claim) {
            // Otra llamada está renovando: esperar a que deje el token nuevo.
            await sleep(1500);
            continue;
        }
        try {
            const tokens = await mlTokenRequest({ grant_type: "refresh_token", refresh_token: (0, mercadoPago_1.decryptMpToken)(claim.refreshToken) });
            const now = admin.firestore.FieldValue.serverTimestamp();
            await privateRef.update({
                accessToken: (0, mercadoPago_1.encryptMpToken)(tokens.access_token),
                refreshToken: (0, mercadoPago_1.encryptMpToken)(tokens.refresh_token),
                accessExpiresAtMs: Date.now() + tokens.expires_in * 1000,
                leaseId: admin.firestore.FieldValue.delete(),
                leaseUntilMs: admin.firestore.FieldValue.delete(),
                updatedAt: now,
            });
            await accountRef.update({ lastRefreshAt: now, status: "connected", updatedAt: now });
            return tokens.access_token;
        }
        catch (err) {
            await privateRef.update({ leaseUntilMs: 0 }).catch(() => undefined);
            // 400/401 en el refresh = el vendedor revocó el acceso o el refresh
            // venció: hay que reconectar. Un error de red se reintenta la próxima vez.
            if (err instanceof MlHttpError && err.status >= 400 && err.status < 500) {
                await accountRef.update({ status: "needs_reconnect", updatedAt: admin.firestore.FieldValue.serverTimestamp() });
                throw new https_1.HttpsError("failed-precondition", "La conexión con Mercado Libre venció. Volvé a conectarla.");
            }
            throw err;
        }
    }
    throw new https_1.HttpsError("unavailable", "Mercado Libre está ocupado, probá de nuevo en un momento.");
}
async function getMlAccessToken(sellerUid) {
    return refreshWithLease(sellerUid);
}
async function mlGet(sellerUid, path) {
    const token = await getMlAccessToken(sellerUid);
    const res = await fetch(`${ML_API}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    if (!res.ok)
        throw new MlHttpError(res.status, path.split("?")[0], await res.text());
    return (await res.json());
}
// ─── mlOAuthStart ───────────────────────────────────────────────────────────
exports.mlOAuthStart = (0, https_1.onCall)({ region: "us-central1", cors: true }, async (request) => {
    var _a, _b, _c;
    const uid = (_a = request.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid)
        throw new https_1.HttpsError("unauthenticated", "Tenés que iniciar sesión.");
    const returnTo = ((_c = (_b = request.data) === null || _b === void 0 ? void 0 : _b.returnTo) !== null && _c !== void 0 ? _c : "portal");
    if (!(returnTo in RETURN_TARGETS))
        throw new https_1.HttpsError("invalid-argument", "returnTo inválido.");
    const sellerUid = await resolveSellerUid(uid);
    const state = crypto.randomBytes(24).toString("hex");
    // PKCE: si la app de ML tiene PKCE activado es obligatorio; si no, ML lo ignora.
    const codeVerifier = base64url(crypto.randomBytes(48));
    const codeChallenge = base64url(crypto.createHash("sha256").update(codeVerifier).digest());
    await admin.firestore().doc(`mlOAuthStates/${state}`).set({
        sellerUid,
        connectedBy: uid,
        returnTo,
        codeVerifier,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        expiresAtMs: Date.now() + STATE_TTL_MS,
    });
    const url = new URL(ML_AUTH_URL);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", mlClientId.value());
    url.searchParams.set("redirect_uri", mlRedirectUri.value());
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    return { url: url.toString() };
});
// ─── mlOAuthCallback ────────────────────────────────────────────────────────
exports.mlOAuthCallback = (0, https_1.onRequest)({ region: "us-central1", cors: false, secrets: [mlClientSecret, mpTokenKey] }, async (req, res) => {
    const db = admin.firestore();
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    if (!state) {
        res.status(400).send("Falta state.");
        return;
    }
    const stateRef = db.doc(`mlOAuthStates/${state}`);
    const stateData = await db.runTransaction(async (tx) => {
        const snap = await tx.get(stateRef);
        if (!snap.exists)
            return null;
        tx.delete(stateRef);
        return snap.data();
    });
    if (!stateData || stateData.expiresAtMs < Date.now()) {
        res.status(400).send("El enlace de conexión venció. Volvé a intentarlo desde MatchCars.");
        return;
    }
    const target = stateData.returnTo;
    const sellerUid = stateData.sellerUid;
    if (!code) {
        redirectTo(res, target, { ml: "cancelled" });
        return;
    }
    try {
        const tokens = await mlTokenRequest({
            grant_type: "authorization_code",
            code,
            redirect_uri: mlRedirectUri.value(),
            code_verifier: stateData.codeVerifier,
        });
        const meRes = await fetch(`${ML_API}/users/me`, { headers: { Authorization: `Bearer ${tokens.access_token}` } });
        if (!meRes.ok)
            throw new MlHttpError(meRes.status, "/users/me", await meRes.text());
        const me = (await meRes.json());
        if (me.site_id && me.site_id !== "MLA") {
            redirectTo(res, target, { ml: "error", reason: "not_argentina" });
            return;
        }
        const mlUserId = String(me.id);
        const indexRef = db.doc(`mlAccountIndex/${mlUserId}`);
        const accountRef = db.doc(`mlAccounts/${sellerUid}`);
        const privateRef = accountRef.collection("private").doc("oauth");
        const now = admin.firestore.FieldValue.serverTimestamp();
        const conflict = await db.runTransaction(async (tx) => {
            var _a, _b, _c, _d, _e, _f, _g;
            const idx = await tx.get(indexRef);
            // Una cuenta de ML no puede quedar atada a dos agencias: evita que
            // alguien importe (y publique como propio) el stock de otra agencia.
            if (idx.exists && idx.data().sellerUid !== sellerUid)
                return true;
            const prev = await tx.get(accountRef);
            const prevMlUserId = (_a = prev.data()) === null || _a === void 0 ? void 0 : _a.mlUserId;
            if (prevMlUserId && prevMlUserId !== mlUserId)
                tx.delete(db.doc(`mlAccountIndex/${prevMlUserId}`));
            tx.set(indexRef, { sellerUid, updatedAt: now });
            tx.set(accountRef, {
                provider: "mercadolibre",
                status: "connected",
                mlUserId,
                nickname: (_b = me.nickname) !== null && _b !== void 0 ? _b : null,
                userType: (_c = me.user_type) !== null && _c !== void 0 ? _c : null,
                profileUrl: (_d = me.permalink) !== null && _d !== void 0 ? _d : null,
                reputationLevel: (_f = (_e = me.seller_reputation) === null || _e === void 0 ? void 0 : _e.level_id) !== null && _f !== void 0 ? _f : null,
                scope: (_g = tokens.scope) !== null && _g !== void 0 ? _g : null,
                connectedBy: stateData.connectedBy,
                connectedAt: now,
                lastRefreshAt: now,
                updatedAt: now,
            });
            tx.set(privateRef, {
                accessToken: (0, mercadoPago_1.encryptMpToken)(tokens.access_token),
                refreshToken: (0, mercadoPago_1.encryptMpToken)(tokens.refresh_token),
                accessExpiresAtMs: Date.now() + tokens.expires_in * 1000,
                updatedAt: now,
            });
            return false;
        });
        if (conflict) {
            redirectTo(res, target, { ml: "error", reason: "account_in_use" });
            return;
        }
        redirectTo(res, target, { ml: "connected" });
    }
    catch (err) {
        console.error("mlOAuthCallback", sellerUid, err);
        redirectTo(res, target, { ml: "error", reason: "exchange_failed" });
    }
});
// ─── mlDisconnect ───────────────────────────────────────────────────────────
// Borra los tokens de MatchCars. Los autos ya importados quedan como están.
// El vendedor además puede revocar el acceso desde ML (Mi perfil → Seguridad).
exports.mlDisconnect = (0, https_1.onCall)({ region: "us-central1", cors: true }, async (request) => {
    var _a;
    const uid = (_a = request.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid)
        throw new https_1.HttpsError("unauthenticated", "Tenés que iniciar sesión.");
    const sellerUid = await resolveSellerUid(uid);
    const db = admin.firestore();
    const accountRef = db.doc(`mlAccounts/${sellerUid}`);
    const account = await accountRef.get();
    if (!account.exists)
        return { ok: true };
    const batch = db.batch();
    const mlUserId = account.data().mlUserId;
    if (mlUserId)
        batch.delete(db.doc(`mlAccountIndex/${mlUserId}`));
    batch.delete(accountRef.collection("private").doc("oauth"));
    batch.delete(accountRef);
    await batch.commit();
    return { ok: true };
});
// ─── mlKeepAlive ────────────────────────────────────────────────────────────
// El refresh token vence a los 6 meses. Si una agencia conecta y no vuelve a
// usar la integración, la renovamos una vez por mes para que no se caiga.
exports.mlKeepAlive = (0, scheduler_1.onSchedule)({
    schedule: "30 5 * * *",
    timeZone: "America/Argentina/Buenos_Aires",
    region: "us-central1",
    secrets: [mlClientSecret, mpTokenKey],
}, async () => {
    const db = admin.firestore();
    const idle = await db
        .collection("mlAccounts")
        .where("status", "==", "connected")
        .where("lastRefreshAt", "<", admin.firestore.Timestamp.fromMillis(Date.now() - KEEPALIVE_IDLE_MS))
        .get();
    for (const doc of idle.docs) {
        try {
            // Forzar renovación aunque el access token siga vigente.
            await doc.ref.collection("private").doc("oauth").update({ accessExpiresAtMs: 0 });
            await getMlAccessToken(doc.id);
        }
        catch (err) {
            console.error("mlKeepAlive", doc.id, err);
        }
    }
});
function attr(item, id) {
    var _a;
    return (_a = item.attributes) === null || _a === void 0 ? void 0 : _a.find((a) => a.id === id);
}
function attrText(item, id) {
    var _a, _b;
    return ((_b = (_a = attr(item, id)) === null || _a === void 0 ? void 0 : _a.value_name) === null || _b === void 0 ? void 0 : _b.trim()) || null;
}
function attrYes(item, id) {
    const a = attr(item, id);
    return (a === null || a === void 0 ? void 0 : a.value_id) === "242085" || (a === null || a === void 0 ? void 0 : a.value_name) === "Sí";
}
function attrNumber(item, id) {
    var _a, _b;
    const a = attr(item, id);
    if (typeof ((_a = a === null || a === void 0 ? void 0 : a.value_struct) === null || _a === void 0 ? void 0 : _a.number) === "number")
        return a.value_struct.number;
    const n = Number(String((_b = a === null || a === void 0 ? void 0 : a.value_name) !== null && _b !== void 0 ? _b : "").replace(/[^\d.]/g, ""));
    return Number.isFinite(n) && n > 0 ? n : null;
}
// Valores de FUEL_TYPE / TRANSMISSION / VEHICLE_BODY_TYPE de MLA1744
// (GET /categories/MLA1744/attributes) → listas de portal/src/lib/vehicle.ts.
function mapFuel(v) {
    if (!v)
        return null;
    if (/h[ií]brid/i.test(v))
        return "Híbrido";
    if (/el[eé]ctric/i.test(v))
        return "Eléctrico";
    if (/gnc/i.test(v))
        return "GNC";
    if (/di[eé]sel/i.test(v))
        return "Diésel";
    if (/nafta/i.test(v))
        return "Nafta";
    return null;
}
function mapGearbox(v) {
    if (!v)
        return null;
    return /manual/i.test(v) ? "Manual" : "Automática";
}
function mapBodyType(v) {
    switch (v) {
        case "Sedán":
            return "Sedán";
        case "Hatchback":
            return "Hatchback";
        case "SUV":
        case "Crossover":
        case "Off-Road":
            return "SUV";
        case "Pick-Up":
            return "Pickup";
        case "Furgón":
        case "Van":
        case "Light Truck":
        case "Minivan":
        case "Monovolumen":
            return "Utilitario";
        default:
            return null; // Coupé, Cabriolet, Roadster, Rural: que lo elija la agencia
    }
}
// ML parte la provincia de Buenos Aires en zonas ("Bs.As. G.B.A. Norte", etc.).
function mapProvince(v) {
    if (!v)
        return null;
    if (/capital federal/i.test(v))
        return "CABA";
    if (/^bs\.?\s*as|buenos aires/i.test(v))
        return "Buenos Aires";
    return v;
}
function mlItemToVehicleDraft(item) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    const addr = (_a = item.seller_address) !== null && _a !== void 0 ? _a : item.location;
    return {
        mlItemId: item.id,
        mlStatus: item.status,
        mlPermalink: item.permalink,
        mlListingType: item.listing_type_id,
        title: item.title,
        brand: attrText(item, "BRAND"),
        model: attrText(item, "MODEL"),
        version: attrText(item, "TRIM"),
        year: attrNumber(item, "VEHICLE_YEAR"),
        km: (_b = attrNumber(item, "KILOMETERS")) !== null && _b !== void 0 ? _b : 0,
        price: item.price,
        currency: item.currency_id === "USD" ? "USD" : "ARS",
        fuelType: mapFuel(attrText(item, "FUEL_TYPE")),
        gearbox: mapGearbox(attrText(item, "TRANSMISSION")),
        bodyType: mapBodyType(attrText(item, "VEHICLE_BODY_TYPE")),
        doors: attrNumber(item, "DOORS"),
        color: attrText(item, "COLOR"),
        engine: attrText(item, "ENGINE"),
        // LICENSE_PLATE es un atributo oculto: viene solo si la agencia lo cargó en
        // ML. Si falta, la pantalla de importación permite cargarlo (es opcional).
        licensePlate: (_d = (_c = attrText(item, "LICENSE_PLATE")) === null || _c === void 0 ? void 0 : _c.toUpperCase().replace(/\s+/g, "")) !== null && _d !== void 0 ? _d : null,
        province: mapProvince((_e = addr === null || addr === void 0 ? void 0 : addr.state) === null || _e === void 0 ? void 0 : _e.name),
        city: (_g = (_f = addr === null || addr === void 0 ? void 0 : addr.city) === null || _f === void 0 ? void 0 : _f.name) !== null && _g !== void 0 ? _g : null,
        pictures: ((_h = item.pictures) !== null && _h !== void 0 ? _h : []).map((p) => p.secure_url || p.url).filter((u) => !!u),
        toggles: {
            singleOwner: attrYes(item, "SINGLE_OWNER"),
            acceptsTradeIn: attrYes(item, "SALE_WITH_EXCHANGE"),
            negotiablePrice: attrYes(item, "WITH_NEGOTIABLE_PRICE"),
            warranty: attrYes(item, "WITH_FACTORY_WARRANTY") || attrYes(item, "WITH_MECHANICAL_WARRANTY"),
        },
        updatedAt: item.last_updated,
    };
}
// ─── mlListItems ────────────────────────────────────────────────────────────
// Lista las publicaciones de autos de la cuenta de ML conectada, traducidas.
// Marca cuáles ya están importadas (vehicles.mercadoLibre.itemId).
const MULTIGET_MAX = 20;
const PAGE = 50;
exports.mlListItems = (0, https_1.onCall)({ region: "us-central1", cors: true, secrets: [mlClientSecret, mpTokenKey], timeoutSeconds: 120 }, async (request) => {
    var _a, _b;
    const uid = (_a = request.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid)
        throw new https_1.HttpsError("unauthenticated", "Tenés que iniciar sesión.");
    const sellerUid = await resolveAgencyId(uid);
    const db = admin.firestore();
    const account = await db.doc(`mlAccounts/${sellerUid}`).get();
    if (!account.exists)
        throw new https_1.HttpsError("failed-precondition", "Mercado Libre no está conectado.");
    const mlUserId = account.data().mlUserId;
    // Ids de publicaciones activas y pausadas (las cerradas no se importan).
    const ids = [];
    for (const status of ["active", "paused"]) {
        for (let offset = 0; offset < 1000; offset += PAGE) {
            const page = await mlGet(sellerUid, `/users/${mlUserId}/items/search?status=${status}&offset=${offset}&limit=${PAGE}`);
            ids.push(...page.results);
            if (offset + PAGE >= page.paging.total)
                break;
        }
    }
    const items = [];
    for (let i = 0; i < ids.length; i += MULTIGET_MAX) {
        const chunk = ids.slice(i, i + MULTIGET_MAX);
        const res = await mlGet(sellerUid, `/items?ids=${chunk.join(",")}`);
        for (const r of res)
            if (r.code === 200)
                items.push(r.body);
    }
    // Solo autos y camionetas: la cuenta puede tener otras cosas publicadas.
    const cars = items.filter((it) => it.category_id === CARS_CATEGORY);
    // Filtro en memoria (como GET /api/agency/vehicles) para no sumar un índice compuesto.
    // Un auto borrado en MatchCars no cuenta como importado: se puede volver a traer.
    const own = await db.collection("vehicles").where("userId", "==", sellerUid).get();
    const importedMap = new Map(own.docs
        .filter((d) => { var _a; return ((_a = d.data().mercadoLibre) === null || _a === void 0 ? void 0 : _a.itemId) && d.data().status !== "deleted"; })
        .map((d) => [
        d.data().mercadoLibre.itemId,
        { id: d.id, code: typeof d.data().publicationCode === "number" ? d.data().publicationCode : null },
    ]));
    const drafts = cars.map(mlItemToVehicleDraft);
    // Descripción (endpoint aparte) solo de los que faltan importar, de a 5 en paralelo.
    const descriptions = new Map();
    const pending = drafts.filter((d) => !importedMap.has(d.mlItemId));
    for (let i = 0; i < pending.length; i += 5) {
        await Promise.all(pending.slice(i, i + 5).map(async (d) => {
            var _a;
            try {
                const r = await mlGet(sellerUid, `/items/${d.mlItemId}/description`);
                if ((_a = r.plain_text) === null || _a === void 0 ? void 0 : _a.trim())
                    descriptions.set(d.mlItemId, r.plain_text.trim().slice(0, 5000));
            }
            catch (_b) {
                // Sin descripción en ML (404) o error puntual: se importa sin descripción.
            }
        }));
    }
    // Copia de lo que leímos de ML: es la fuente que usa el portal al importar
    // (POST /api/agency/mercadolibre/import), así el cliente nunca puede
    // mandar datos de un aviso inventado o ajeno — solo elige ids de esta lista.
    const itemsCol = db.collection(`mlAccounts/${sellerUid}/items`);
    for (let i = 0; i < drafts.length; i += 400) {
        const batch = db.batch();
        for (const d of drafts.slice(i, i + 400)) {
            batch.set(itemsCol.doc(d.mlItemId), Object.assign(Object.assign({}, d), { description: (_b = descriptions.get(d.mlItemId)) !== null && _b !== void 0 ? _b : null, readAt: admin.firestore.FieldValue.serverTimestamp() }));
        }
        await batch.commit();
    }
    return {
        total: cars.length,
        skippedOtherCategories: items.length - cars.length,
        items: drafts.map((d) => {
            var _a, _b, _c, _d;
            return (Object.assign(Object.assign({}, d), { importedVehicleId: (_b = (_a = importedMap.get(d.mlItemId)) === null || _a === void 0 ? void 0 : _a.id) !== null && _b !== void 0 ? _b : null, importedCode: (_d = (_c = importedMap.get(d.mlItemId)) === null || _c === void 0 ? void 0 : _c.code) !== null && _d !== void 0 ? _d : null }));
        }),
    };
});
// ─── mlCopyVehicleImages ────────────────────────────────────────────────────
// Los autos importados se crean con las URLs de las fotos de ML y
// mercadoLibre.imagesPending: true. Acá se copian a nuestro Storage porque:
//   - la web (next/image) solo acepta fotos de Firebase Storage;
//   - si la agencia borra el aviso en ML, sus fotos pueden desaparecer.
// Van bajo uploads/{agencyId}/ para que les pase lo mismo que a cualquier foto
// subida desde el portal (autoEnhancePhoto: mejora + marca de agua según plan).
const ML_PICTURE_HOST = /(^|\.)mlstatic\.com$/;
async function copyMlPicture(bucket, url, dest) {
    var _a;
    const host = new URL(url).hostname;
    if (!ML_PICTURE_HOST.test(host))
        throw new Error(`host no permitido: ${host}`);
    const res = await fetch(url);
    if (!res.ok)
        throw new Error(`foto ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const token = crypto.randomUUID();
    const contentType = ((_a = res.headers.get("content-type")) === null || _a === void 0 ? void 0 : _a.startsWith("image/")) ? res.headers.get("content-type") : "image/jpeg";
    await bucket.file(dest).save(buf, {
        contentType,
        metadata: { contentType, metadata: { firebaseStorageDownloadTokens: token, source: "mercadolibre" } },
    });
    return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(dest)}?alt=media&token=${token}`;
}
exports.mlCopyVehicleImages = (0, firestore_1.onDocumentCreated)({ document: "vehicles/{vehicleId}", region: "us-central1", timeoutSeconds: 300, memory: "512MiB" }, async (event) => {
    var _a, _b, _c, _d, _e;
    const data = (_a = event.data) === null || _a === void 0 ? void 0 : _a.data();
    if (!((_b = data === null || data === void 0 ? void 0 : data.mercadoLibre) === null || _b === void 0 ? void 0 : _b.imagesPending))
        return;
    const vehicleId = event.params.vehicleId;
    const userId = data.userId;
    const bucket = admin.storage().bucket();
    const sources = [(_c = data.images) === null || _c === void 0 ? void 0 : _c.cover, ...((_e = (_d = data.images) === null || _d === void 0 ? void 0 : _d.gallery) !== null && _e !== void 0 ? _e : [])].filter(Boolean).slice(0, 25);
    const copied = [];
    for (let i = 0; i < sources.length; i++) {
        try {
            copied.push(await copyMlPicture(bucket, sources[i], `uploads/${userId}/ml/${vehicleId}_${i}.jpg`));
        }
        catch (err) {
            console.error("mlCopyVehicleImages", vehicleId, sources[i], err);
        }
    }
    const ref = event.data.ref;
    if (!copied.length) {
        // No se pudo copiar ninguna: quedan las de ML y lo ve el moderador.
        await ref.update({ "mercadoLibre.imagesPending": false, "mercadoLibre.imagesCopyFailed": true });
        return;
    }
    await ref.update({
        "images.cover": copied[0],
        "images.gallery": copied.slice(1),
        "mercadoLibre.imagesPending": false,
        "mercadoLibre.imagesCopiedAt": admin.firestore.FieldValue.serverTimestamp(),
    });
});
// ─── mlWebhook ──────────────────────────────────────────────────────────────
// URL de notificaciones registrada en la app de ML (temas: items, items prices,
// questions, messages, price suggestion). ML exige contestar 200 rápido y deja
// de mandar si falla seguido, así que acá solo se guarda el aviso: procesarlo
// (sincronizar precio/estado, traer preguntas) es la Fase 3.
// Forma del aviso: { _id, resource: "/items/MLA123", user_id, topic, application_id, attempts, sent, received }
exports.mlWebhook = (0, https_1.onRequest)({ region: "us-central1", cors: false }, async (req, res) => {
    var _a, _b, _c, _d, _e;
    if (req.method !== "POST") {
        res.status(200).send("ok");
        return;
    }
    const body = ((_a = req.body) !== null && _a !== void 0 ? _a : {});
    // Solo avisos de nuestra app: cualquiera puede pegarle a esta URL.
    if (String((_b = body.application_id) !== null && _b !== void 0 ? _b : "") !== mlClientId.value()) {
        res.status(200).send("ignored");
        return;
    }
    try {
        const db = admin.firestore();
        const mlUserId = String((_c = body.user_id) !== null && _c !== void 0 ? _c : "");
        const idx = mlUserId ? await db.doc(`mlAccountIndex/${mlUserId}`).get() : null;
        await db.collection("mlNotifications").add({
            topic: String((_d = body.topic) !== null && _d !== void 0 ? _d : ""),
            resource: String((_e = body.resource) !== null && _e !== void 0 ? _e : ""),
            mlUserId,
            sellerUid: (idx === null || idx === void 0 ? void 0 : idx.exists) ? idx.data().sellerUid : null,
            attempts: typeof body.attempts === "number" ? body.attempts : null,
            sentAt: typeof body.sent === "string" ? body.sent : null,
            processed: false,
            receivedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
    }
    catch (err) {
        console.error("mlWebhook", err);
    }
    res.status(200).send("ok");
});
//# sourceMappingURL=mercadoLibre.js.map