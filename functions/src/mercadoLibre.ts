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
import { onCall, onRequest, HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { onDocumentCreated, onDocumentUpdated } from "firebase-functions/v2/firestore";
import { assertNotBlocked } from "./accountStatus";
import { defineSecret, defineString } from "firebase-functions/params";
import * as admin from "firebase-admin";
import * as crypto from "crypto";
import { decryptMpToken, encryptMpToken } from "./mercadoPago";

const mlClientId = defineString("ML_CLIENT_ID");
const mlRedirectUri = defineString("ML_REDIRECT_URI");
const mlClientSecret = defineSecret("ML_CLIENT_SECRET");
const mpTokenKey = defineSecret("MP_TOKEN_KEY");

const ML_AUTH_URL = "https://auth.mercadolibre.com.ar/authorization";
const ML_API = "https://api.mercadolibre.com";
const CARS_CATEGORY = "MLA1744"; // Autos y Camionetas
const STATE_TTL_MS = 15 * 60 * 1000;
const ACCESS_SKEW_MS = 5 * 60 * 1000; // renovar si quedan < 5 min
const LEASE_MS = 20 * 1000;
const KEEPALIVE_IDLE_MS = 30 * 24 * 60 * 60 * 1000;

const RETURN_TARGETS = {
  portal: "https://portal.matchcars.app/dashboard/stock/mercadolibre",
} as const;
type ReturnTarget = keyof typeof RETURN_TARGETS;

// ─── Helpers ────────────────────────────────────────────────────────────────

// Igual que en MP: la cuenta de ML de la agencia la conecta solo el dueño.
// Particulares quedan afuera por ahora (la integración es para el portal).
async function resolveSellerUid(uid: string): Promise<string> {
  const membership = await admin.firestore().doc(`agencyMemberships/${uid}`).get();
  if (membership.exists) {
    const { agencyId, role } = membership.data()!;
    if (role !== "owner") {
      throw new HttpsError("permission-denied", "Solo el dueño de la agencia puede conectar Mercado Libre.");
    }
    return agencyId;
  }
  return uid;
}

// Para leer (listar publicaciones) alcanza con ser miembro de la agencia.
async function resolveAgencyId(uid: string): Promise<string> {
  const membership = await admin.firestore().doc(`agencyMemberships/${uid}`).get();
  return membership.exists ? membership.data()!.agencyId : uid;
}

interface MlTokenResponse {
  access_token: string;
  refresh_token: string;
  user_id: number;
  expires_in: number;
  scope?: string;
}

export class MlHttpError extends Error {
  constructor(public status: number, public path: string, public body: string) {
    super(`ML ${path} ${status}: ${body.slice(0, 500)}`);
  }
}

async function mlTokenRequest(params: Record<string, string>): Promise<MlTokenResponse> {
  // ML exige form-urlencoded en /oauth/token (no JSON, a diferencia de MP).
  const res = await fetch(`${ML_API}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: mlClientId.value(), client_secret: mlClientSecret.value(), ...params }),
  });
  if (!res.ok) throw new MlHttpError(res.status, "/oauth/token", await res.text());
  return (await res.json()) as MlTokenResponse;
}

function base64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function redirectTo(res: { redirect: (url: string) => void }, target: ReturnTarget, params: Record<string, string>) {
  res.redirect(`${RETURN_TARGETS[target]}?${new URLSearchParams(params).toString()}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ─── Access token a demanda ─────────────────────────────────────────────────

async function refreshWithLease(sellerUid: string): Promise<string> {
  const db = admin.firestore();
  const accountRef = db.doc(`mlAccounts/${sellerUid}`);
  const privateRef = accountRef.collection("private").doc("oauth");
  const leaseId = crypto.randomBytes(8).toString("hex");

  for (let attempt = 0; attempt < 8; attempt++) {
    const claim = await db.runTransaction(async (tx) => {
      const snap = await tx.get(privateRef);
      if (!snap.exists) throw new HttpsError("failed-precondition", "Mercado Libre no está conectado.");
      const p = snap.data()!;
      if (p.accessExpiresAtMs - ACCESS_SKEW_MS > Date.now()) return { token: p.accessToken as string };
      if (p.leaseUntilMs && p.leaseUntilMs > Date.now() && p.leaseId !== leaseId) return { wait: true };
      tx.update(privateRef, { leaseId, leaseUntilMs: Date.now() + LEASE_MS });
      return { refreshToken: p.refreshToken as string };
    });

    if ("token" in claim) return decryptMpToken(claim.token!);
    if ("wait" in claim) {
      // Otra llamada está renovando: esperar a que deje el token nuevo.
      await sleep(1500);
      continue;
    }

    try {
      const tokens = await mlTokenRequest({ grant_type: "refresh_token", refresh_token: decryptMpToken(claim.refreshToken!) });
      const now = admin.firestore.FieldValue.serverTimestamp();
      await privateRef.update({
        accessToken: encryptMpToken(tokens.access_token),
        refreshToken: encryptMpToken(tokens.refresh_token),
        accessExpiresAtMs: Date.now() + tokens.expires_in * 1000,
        leaseId: admin.firestore.FieldValue.delete(),
        leaseUntilMs: admin.firestore.FieldValue.delete(),
        updatedAt: now,
      });
      await accountRef.update({ lastRefreshAt: now, status: "connected", updatedAt: now });
      return tokens.access_token;
    } catch (err) {
      await privateRef.update({ leaseUntilMs: 0 }).catch(() => undefined);
      // 400/401 en el refresh = el vendedor revocó el acceso o el refresh
      // venció: hay que reconectar. Un error de red se reintenta la próxima vez.
      if (err instanceof MlHttpError && err.status >= 400 && err.status < 500) {
        await accountRef.update({ status: "needs_reconnect", updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        throw new HttpsError("failed-precondition", "La conexión con Mercado Libre venció. Volvé a conectarla.");
      }
      throw err;
    }
  }
  throw new HttpsError("unavailable", "Mercado Libre está ocupado, probá de nuevo en un momento.");
}

export async function getMlAccessToken(sellerUid: string): Promise<string> {
  return refreshWithLease(sellerUid);
}

export async function mlGet<T>(sellerUid: string, path: string): Promise<T> {
  return mlSend<T>(sellerUid, "GET", path);
}

// POST/PUT con JSON. Algunas respuestas vienen vacías (204, p. ej. /items/validate OK).
export async function mlSend<T>(sellerUid: string, method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> {
  const token = await getMlAccessToken(sellerUid);
  const res = await fetch(`${ML_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new MlHttpError(res.status, path.split("?")[0], text);
  return (text ? JSON.parse(text) : null) as T;
}

// ─── mlOAuthStart ───────────────────────────────────────────────────────────

export const mlOAuthStart = onCall({ region: "us-central1", cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Tenés que iniciar sesión.");
  const returnTo = (request.data?.returnTo ?? "portal") as ReturnTarget;
  if (!(returnTo in RETURN_TARGETS)) throw new HttpsError("invalid-argument", "returnTo inválido.");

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

export const mlOAuthCallback = onRequest(
  { region: "us-central1", cors: false, secrets: [mlClientSecret, mpTokenKey] },
  async (req, res) => {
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
      if (!snap.exists) return null;
      tx.delete(stateRef);
      return snap.data()!;
    });
    if (!stateData || stateData.expiresAtMs < Date.now()) {
      res.status(400).send("El enlace de conexión venció. Volvé a intentarlo desde MatchCars.");
      return;
    }
    const target = stateData.returnTo as ReturnTarget;
    const sellerUid: string = stateData.sellerUid;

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
      if (!meRes.ok) throw new MlHttpError(meRes.status, "/users/me", await meRes.text());
      const me = (await meRes.json()) as {
        id: number;
        nickname?: string;
        site_id?: string;
        user_type?: string; // "normal" | "car_dealer" | "real_estate_agency" | "brand" ...
        permalink?: string;
        seller_reputation?: { level_id?: string | null; power_seller_status?: string | null };
      };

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
        const idx = await tx.get(indexRef);
        // Una cuenta de ML no puede quedar atada a dos agencias: evita que
        // alguien importe (y publique como propio) el stock de otra agencia.
        if (idx.exists && idx.data()!.sellerUid !== sellerUid) return true;

        const prev = await tx.get(accountRef);
        const prevMlUserId = prev.data()?.mlUserId;
        if (prevMlUserId && prevMlUserId !== mlUserId) tx.delete(db.doc(`mlAccountIndex/${prevMlUserId}`));

        tx.set(indexRef, { sellerUid, updatedAt: now });
        tx.set(accountRef, {
          provider: "mercadolibre",
          status: "connected",
          mlUserId,
          nickname: me.nickname ?? null,
          userType: me.user_type ?? null,
          profileUrl: me.permalink ?? null,
          reputationLevel: me.seller_reputation?.level_id ?? null,
          scope: tokens.scope ?? null,
          connectedBy: stateData.connectedBy,
          connectedAt: now,
          lastRefreshAt: now,
          updatedAt: now,
        });
        tx.set(privateRef, {
          accessToken: encryptMpToken(tokens.access_token),
          refreshToken: encryptMpToken(tokens.refresh_token),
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
    } catch (err) {
      console.error("mlOAuthCallback", sellerUid, err);
      redirectTo(res, target, { ml: "error", reason: "exchange_failed" });
    }
  }
);

// ─── mlDisconnect ───────────────────────────────────────────────────────────
// Borra los tokens de MatchCars. Los autos ya importados quedan como están.
// El vendedor además puede revocar el acceso desde ML (Mi perfil → Seguridad).

export const mlDisconnect = onCall({ region: "us-central1", cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Tenés que iniciar sesión.");
  const sellerUid = await resolveSellerUid(uid);

  const db = admin.firestore();
  const accountRef = db.doc(`mlAccounts/${sellerUid}`);
  const account = await accountRef.get();
  if (!account.exists) return { ok: true };

  const batch = db.batch();
  const mlUserId = account.data()!.mlUserId;
  if (mlUserId) batch.delete(db.doc(`mlAccountIndex/${mlUserId}`));
  batch.delete(accountRef.collection("private").doc("oauth"));
  batch.delete(accountRef);
  await batch.commit();
  return { ok: true };
});

// ─── mlKeepAlive ────────────────────────────────────────────────────────────
// El refresh token vence a los 6 meses. Si una agencia conecta y no vuelve a
// usar la integración, la renovamos una vez por mes para que no se caiga.

export const mlKeepAlive = onSchedule(
  {
    schedule: "30 5 * * *",
    timeZone: "America/Argentina/Buenos_Aires",
    region: "us-central1",
    secrets: [mlClientSecret, mpTokenKey],
  },
  async () => {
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
      } catch (err) {
        console.error("mlKeepAlive", doc.id, err);
      }
    }
  }
);

// ─── Traducción de una publicación de ML a un vehículo de MatchCars ─────────

interface MlAttribute {
  id: string;
  value_id?: string | null;
  value_name?: string | null;
  value_struct?: { number?: number; unit?: string } | null;
}

export interface MlItem {
  id: string;
  title: string;
  category_id: string;
  price: number;
  currency_id: string;
  status: string; // active | paused | closed | under_review | inactive
  permalink: string;
  listing_type_id: string;
  date_created: string;
  last_updated: string;
  pictures?: { secure_url?: string; url?: string }[];
  attributes?: MlAttribute[];
  video_id?: string | null;
  seller_address?: { city?: { name?: string }; state?: { name?: string } };
  location?: { city?: { name?: string }; state?: { name?: string } };
}

function attr(item: MlItem, id: string): MlAttribute | undefined {
  return item.attributes?.find((a) => a.id === id);
}
function attrText(item: MlItem, id: string): string | null {
  return attr(item, id)?.value_name?.trim() || null;
}
function attrYes(item: MlItem, id: string): boolean {
  const a = attr(item, id);
  return a?.value_id === "242085" || a?.value_name === "Sí";
}
function attrNumber(item: MlItem, id: string): number | null {
  const a = attr(item, id);
  if (typeof a?.value_struct?.number === "number") return a.value_struct.number;
  const n = Number(String(a?.value_name ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Valores de FUEL_TYPE / TRANSMISSION / VEHICLE_BODY_TYPE de MLA1744
// (GET /categories/MLA1744/attributes) → listas de portal/src/lib/vehicle.ts.
function mapFuel(v: string | null): string | null {
  if (!v) return null;
  if (/h[ií]brid/i.test(v)) return "Híbrido";
  if (/el[eé]ctric/i.test(v)) return "Eléctrico";
  if (/gnc/i.test(v)) return "GNC";
  if (/di[eé]sel/i.test(v)) return "Diésel";
  if (/nafta/i.test(v)) return "Nafta";
  return null;
}
function mapGearbox(v: string | null): string | null {
  if (!v) return null;
  return /manual/i.test(v) ? "Manual" : "Automática";
}
function mapBodyType(v: string | null): string | null {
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
function mapProvince(v: string | null | undefined): string | null {
  if (!v) return null;
  if (/capital federal/i.test(v)) return "CABA";
  if (/^bs\.?\s*as|buenos aires/i.test(v)) return "Buenos Aires";
  return v;
}

export function mlItemToVehicleDraft(item: MlItem) {
  const addr = item.seller_address ?? item.location;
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
    km: attrNumber(item, "KILOMETERS") ?? 0,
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
    licensePlate: attrText(item, "LICENSE_PLATE")?.toUpperCase().replace(/\s+/g, "") ?? null,
    province: mapProvince(addr?.state?.name),
    city: addr?.city?.name ?? null,
    pictures: (item.pictures ?? []).map((p) => p.secure_url || p.url).filter((u): u is string => !!u),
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

export const mlListItems = onCall(
  { region: "us-central1", cors: true, secrets: [mlClientSecret, mpTokenKey], timeoutSeconds: 120 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Tenés que iniciar sesión.");
    const sellerUid = await resolveAgencyId(uid);
    const db = admin.firestore();

    const account = await db.doc(`mlAccounts/${sellerUid}`).get();
    if (!account.exists) throw new HttpsError("failed-precondition", "Mercado Libre no está conectado.");
    const mlUserId = account.data()!.mlUserId as string;

    // Ids de publicaciones activas y pausadas (las cerradas no se importan).
    const ids: string[] = [];
    for (const status of ["active", "paused"]) {
      for (let offset = 0; offset < 1000; offset += PAGE) {
        const page = await mlGet<{ results: string[]; paging: { total: number } }>(
          sellerUid,
          `/users/${mlUserId}/items/search?status=${status}&offset=${offset}&limit=${PAGE}`
        );
        ids.push(...page.results);
        if (offset + PAGE >= page.paging.total) break;
      }
    }

    const items: MlItem[] = [];
    for (let i = 0; i < ids.length; i += MULTIGET_MAX) {
      const chunk = ids.slice(i, i + MULTIGET_MAX);
      const res = await mlGet<{ code: number; body: MlItem }[]>(sellerUid, `/items?ids=${chunk.join(",")}`);
      for (const r of res) if (r.code === 200) items.push(r.body);
    }
    // Solo autos y camionetas: la cuenta puede tener otras cosas publicadas.
    const cars = items.filter((it) => it.category_id === CARS_CATEGORY);

    // Filtro en memoria (como GET /api/agency/vehicles) para no sumar un índice compuesto.
    // Un auto borrado en MatchCars no cuenta como importado: se puede volver a traer.
    const own = await db.collection("vehicles").where("userId", "==", sellerUid).get();
    const importedMap = new Map(
      own.docs
        .filter((d) => d.data().mercadoLibre?.itemId && d.data().status !== "deleted")
        .map((d) => [
          d.data().mercadoLibre.itemId as string,
          { id: d.id, code: typeof d.data().publicationCode === "number" ? (d.data().publicationCode as number) : null },
        ])
    );

    const drafts = cars.map(mlItemToVehicleDraft);

    // Descripción (endpoint aparte) solo de los que faltan importar, de a 5 en paralelo.
    const descriptions = new Map<string, string>();
    const pending = drafts.filter((d) => !importedMap.has(d.mlItemId));
    for (let i = 0; i < pending.length; i += 5) {
      await Promise.all(
        pending.slice(i, i + 5).map(async (d) => {
          try {
            const r = await mlGet<{ plain_text?: string }>(sellerUid, `/items/${d.mlItemId}/description`);
            if (r.plain_text?.trim()) descriptions.set(d.mlItemId, r.plain_text.trim().slice(0, 5000));
          } catch {
            // Sin descripción en ML (404) o error puntual: se importa sin descripción.
          }
        })
      );
    }

    // Copia de lo que leímos de ML: es la fuente que usa el portal al importar
    // (POST /api/agency/mercadolibre/import), así el cliente nunca puede
    // mandar datos de un aviso inventado o ajeno — solo elige ids de esta lista.
    const itemsCol = db.collection(`mlAccounts/${sellerUid}/items`);
    for (let i = 0; i < drafts.length; i += 400) {
      const batch = db.batch();
      for (const d of drafts.slice(i, i + 400)) {
        batch.set(itemsCol.doc(d.mlItemId), {
          ...d,
          description: descriptions.get(d.mlItemId) ?? null,
          readAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      }
      await batch.commit();
    }

    return {
      total: cars.length,
      skippedOtherCategories: items.length - cars.length,
      items: drafts.map((d) => ({
        ...d,
        importedVehicleId: importedMap.get(d.mlItemId)?.id ?? null,
        importedCode: importedMap.get(d.mlItemId)?.code ?? null,
      })),
    };
  }
);

// ─── mlCopyVehicleImages ────────────────────────────────────────────────────
// Los autos importados se crean con las URLs de las fotos de ML y
// mercadoLibre.imagesPending: true. Acá se copian a nuestro Storage porque:
//   - la web (next/image) solo acepta fotos de Firebase Storage;
//   - si la agencia borra el aviso en ML, sus fotos pueden desaparecer.
// Van bajo uploads/{agencyId}/ para que les pase lo mismo que a cualquier foto
// subida desde el portal (autoEnhancePhoto: mejora + marca de agua según plan).

const ML_PICTURE_HOST = /(^|\.)mlstatic\.com$/;

async function copyMlPicture(bucket: ReturnType<ReturnType<typeof admin.storage>["bucket"]>, url: string, dest: string): Promise<string> {
  const host = new URL(url).hostname;
  if (!ML_PICTURE_HOST.test(host)) throw new Error(`host no permitido: ${host}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`foto ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const token = crypto.randomUUID();
  const contentType = res.headers.get("content-type")?.startsWith("image/") ? res.headers.get("content-type")! : "image/jpeg";
  await bucket.file(dest).save(buf, {
    contentType,
    metadata: { contentType, metadata: { firebaseStorageDownloadTokens: token, source: "mercadolibre" } },
  });
  return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(dest)}?alt=media&token=${token}`;
}

export const mlCopyVehicleImages = onDocumentCreated(
  { document: "vehicles/{vehicleId}", region: "us-central1", timeoutSeconds: 300, memory: "512MiB" },
  async (event) => {
    const data = event.data?.data();
    if (!data?.mercadoLibre?.imagesPending) return;
    const vehicleId = event.params.vehicleId;
    const userId: string = data.userId;
    const bucket = admin.storage().bucket();

    const sources: string[] = [data.images?.cover, ...(data.images?.gallery ?? [])].filter(Boolean).slice(0, 25);
    const copied: string[] = [];
    for (let i = 0; i < sources.length; i++) {
      try {
        copied.push(await copyMlPicture(bucket, sources[i], `uploads/${userId}/ml/${vehicleId}_${i}.jpg`));
      } catch (err) {
        console.error("mlCopyVehicleImages", vehicleId, sources[i], err);
      }
    }

    const ref = event.data!.ref;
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
  }
);

// ─── mlWebhook ──────────────────────────────────────────────────────────────
// URL de notificaciones registrada en la app de ML (temas: items, items prices,
// questions, messages, price suggestion). ML exige contestar 200 rápido y deja
// de mandar si falla seguido, así que acá solo se guarda el aviso: procesarlo
// (sincronizar precio/estado, traer preguntas) es la Fase 3.
// Forma del aviso: { _id, resource: "/items/MLA123", user_id, topic, application_id, attempts, sent, received }

export const mlWebhook = onRequest({ region: "us-central1", cors: false }, async (req, res) => {
  if (req.method !== "POST") {
    res.status(200).send("ok");
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  // Solo avisos de nuestra app: cualquiera puede pegarle a esta URL.
  if (String(body.application_id ?? "") !== mlClientId.value()) {
    res.status(200).send("ignored");
    return;
  }
  try {
    const db = admin.firestore();
    const mlUserId = String(body.user_id ?? "");
    const idx = mlUserId ? await db.doc(`mlAccountIndex/${mlUserId}`).get() : null;
    await db.collection("mlNotifications").add({
      topic: String(body.topic ?? ""),
      resource: String(body.resource ?? ""),
      mlUserId,
      sellerUid: idx?.exists ? idx.data()!.sellerUid : null,
      attempts: typeof body.attempts === "number" ? body.attempts : null,
      sentAt: typeof body.sent === "string" ? body.sent : null,
      processed: false,
      receivedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  } catch (err) {
    console.error("mlWebhook", err);
  }
  res.status(200).send("ok");
});

// ─── mlProcessNotification ──────────────────────────────────────────────────
// Fase 3: cada aviso que guarda mlWebhook se procesa acá. Siempre se consulta
// el estado ACTUAL del aviso en ML (no se confía en el orden ni en la cantidad
// de notificaciones: ML las reintenta y pueden llegar desordenadas).
//   - Precio distinto en ML → se actualiza en MatchCars (+ priceHistory).
//   - Aviso pausado/finalizado en ML → se pausa en MatchCars (published:false,
//     igual que PATCH /api/agency/vehicles/[id]/visibility) con pausedBySync.
//   - Aviso activo de nuevo → se republica SOLO si la pausa la hizo ML, nunca
//     si la agencia lo pausó a mano.
// Solo toca autos ya aprobados (status "available"): uno en revisión sigue su curso.

const ITEM_TOPICS = new Set(["items", "items_prices"]);

// Decide qué cambiar en el auto según el estado actual del aviso de ML (sin tocar la base).
export function planMlSync(v: admin.firestore.DocumentData, item: Pick<MlItem, "price" | "currency_id" | "status">) {
  const activity: string[] = [];
  const label = `${v.brand ?? ""} ${v.model ?? ""}`.trim() || "un auto";
  const updates: Record<string, unknown> = {
    "mercadoLibre.status": item.status,
    "mercadoLibre.syncedAt": admin.firestore.FieldValue.serverTimestamp(),
  };

  const currency = item.currency_id === "USD" ? "USD" : "ARS";
  if (item.price > 0 && (item.price !== v.price || currency !== v.currency)) {
    updates.price = item.price;
    updates.currency = currency;
    updates.priceHistory = admin.firestore.FieldValue.arrayUnion({ price: item.price, currency, changedAt: new Date() });
    activity.push(
      `Precio de ${label} actualizado desde Mercado Libre: ${v.currency ?? "ARS"} ${Number(v.price ?? 0).toLocaleString("es-AR")} → ${currency} ${item.price.toLocaleString("es-AR")}`
    );
  }

  if (v.status === "available") {
    const mlActive = item.status === "active";
    if (!mlActive && v.published === true) {
      updates.published = false;
      updates["mercadoLibre.pausedBySync"] = true;
      activity.push(`Se pausó ${label} porque el aviso de Mercado Libre está ${item.status === "closed" ? "finalizado" : "pausado"}`);
    } else if (mlActive && v.published !== true && v.mercadoLibre?.pausedBySync === true) {
      updates.published = true;
      updates["mercadoLibre.pausedBySync"] = false;
      activity.push(`Se republicó ${label} porque el aviso de Mercado Libre volvió a estar activo`);
    }
  }

  if (Object.keys(updates).length > 2) updates.updatedAt = admin.firestore.FieldValue.serverTimestamp();
  return { updates, activity };
}

export const mlProcessNotification = onDocumentCreated(
  { document: "mlNotifications/{notificationId}", region: "us-central1", secrets: [mlClientSecret, mpTokenKey] },
  async (event) => {
    const n = event.data?.data();
    if (!n) return;
    const ref = event.data!.ref;
    const db = admin.firestore();
    const finish = (result: string, extra: Record<string, unknown> = {}) =>
      ref.update({ processed: true, result, processedAt: admin.firestore.FieldValue.serverTimestamp(), ...extra });

    const sellerUid: string | null = n.sellerUid ?? null;
    if (n.topic === "questions" || n.topic === "vis_leads") {
      if (!sellerUid) return finish("no_seller");
      try {
        const out = n.topic === "questions"
          ? await syncMlQuestion(sellerUid, String(n.resource ?? ""))
          : await syncMlVisLead(sellerUid, String(n.resource ?? ""));
        return finish(out.result, out.extra ?? {});
      } catch (err) {
        console.error("mlProcessNotification", n.topic, n.resource, err);
        return finish("error", { error: String(err instanceof Error ? err.message : err).slice(0, 500) });
      }
    }
    if (!ITEM_TOPICS.has(n.topic)) return finish("ignored_topic");
    const itemId = /MLA\d+/.exec(String(n.resource ?? ""))?.[0];
    if (!itemId || !sellerUid) return finish("no_item_or_seller");

    const matches = await db.collection("vehicles").where("mercadoLibre.itemId", "==", itemId).get();
    const vehicleDoc = matches.docs.find((d) => d.data().userId === sellerUid && d.data().status !== "deleted");
    if (!vehicleDoc) return finish("not_imported");

    let item: MlItem;
    try {
      item = await mlGet<MlItem>(sellerUid, `/items/${itemId}`);
    } catch (err) {
      if (err instanceof MlHttpError && err.status === 404) return finish("item_not_found");
      console.error("mlProcessNotification", itemId, err);
      return finish("error", { error: String(err instanceof Error ? err.message : err).slice(0, 500) });
    }

    let activity: string[] = [];
    await db.runTransaction(async (tx) => {
      const v = (await tx.get(vehicleDoc.ref)).data();
      if (!v) return;
      const plan = planMlSync(v, item);
      activity = plan.activity; // reasignar (no acumular): la transacción puede reintentarse
      tx.update(vehicleDoc.ref, plan.updates);
    });

    // Mismo formato que portal/src/lib/activity-log.ts, con "Mercado Libre" como autor.
    for (const summary of activity) {
      await db.collection(`agencies/${sellerUid}/activity`).add({
        actorUid: "mercadolibre",
        actorName: "Mercado Libre",
        entityType: "vehicle",
        entityId: vehicleDoc.id,
        summary,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
    return finish(activity.length ? "synced" : "no_changes", { vehicleId: vehicleDoc.id });
  }
);

// ─── Fase 4: publicar en ML desde MatchCars ─────────────────────────────────

// Publicar cuesta plata de la cuenta de ML de la agencia: solo dueño y gerente.
async function resolvePublisherAgency(uid: string): Promise<string> {
  const membership = await admin.firestore().doc(`agencyMemberships/${uid}`).get();
  if (!membership.exists) return uid;
  const { agencyId, role } = membership.data()!;
  if (role !== "owner" && role !== "manager") {
    throw new HttpsError("permission-denied", "Solo el dueño o un gerente de la agencia pueden publicar en Mercado Libre.");
  }
  return agencyId;
}

async function loadPublishableVehicle(agencyId: string, vehicleId: unknown) {
  if (typeof vehicleId !== "string" || !vehicleId) throw new HttpsError("invalid-argument", "Falta el auto.");
  const snap = await admin.firestore().doc(`vehicles/${vehicleId}`).get();
  const v = snap.data();
  if (!v || v.userId !== agencyId) throw new HttpsError("not-found", "No encontramos ese auto.");
  if (v.status !== "available") throw new HttpsError("failed-precondition", "Solo se pueden publicar en Mercado Libre autos ya aprobados.");
  if (v.mercadoLibre?.itemId && v.mercadoLibre.status !== "closed") {
    throw new HttpsError("already-exists", "Este auto ya está publicado en Mercado Libre.");
  }
  return { ref: snap.ref, v };
}

// Nuestros valores (portal/src/lib/vehicle.ts) → valores de MLA1744.
const FUEL_TO_ML: Record<string, string> = { Nafta: "Nafta", "Diésel": "Diésel", GNC: "Nafta/GNC", "Híbrido": "Híbrido/Nafta", "Eléctrico": "Eléctrico" };
const BODY_TO_ML: Record<string, string> = { "Sedán": "Sedán", Hatchback: "Hatchback", SUV: "SUV", Pickup: "Pick-Up", Utilitario: "Furgón" };
const PROVINCE_TO_ML: Record<string, string> = { CABA: "Capital Federal" };

export function buildMlItem(
  v: admin.firestore.DocumentData,
  input: { title: string; doors: number; trim: string; listingTypeId: string }
) {
  const attrs: { id: string; value_name: string }[] = [
    { id: "BRAND", value_name: v.brand },
    { id: "MODEL", value_name: v.model },
    { id: "TRIM", value_name: input.trim },
    { id: "VEHICLE_YEAR", value_name: String(v.year) },
    { id: "KILOMETERS", value_name: `${Number(v.km) || 0} km` },
    { id: "DOORS", value_name: String(input.doors) },
  ];
  if (FUEL_TO_ML[v.fuelType]) attrs.push({ id: "FUEL_TYPE", value_name: FUEL_TO_ML[v.fuelType] });
  if (v.gearbox) attrs.push({ id: "TRANSMISSION", value_name: v.gearbox });
  if (BODY_TO_ML[v.bodyType]) attrs.push({ id: "VEHICLE_BODY_TYPE", value_name: BODY_TO_ML[v.bodyType] });
  if (v.singleOwner) attrs.push({ id: "SINGLE_OWNER", value_name: "Sí" });
  if (v.negotiablePrice) attrs.push({ id: "WITH_NEGOTIABLE_PRICE", value_name: "Sí" });
  if (v.flags?.tradeIn) attrs.push({ id: "SALE_WITH_EXCHANGE", value_name: "Sí" });

  const pictures = [v.images?.cover, ...(v.images?.gallery ?? [])].filter(Boolean).slice(0, 25).map((source: string) => ({ source }));
  const province = v.location?.province;
  return {
    title: input.title.trim().slice(0, 60),
    category_id: CARS_CATEGORY,
    price: v.price,
    currency_id: v.currency === "USD" ? "USD" : "ARS",
    available_quantity: 1,
    buying_mode: "classified",
    listing_type_id: input.listingTypeId,
    condition: Number(v.km) === 0 ? "new" : "used",
    pictures,
    attributes: attrs,
    ...(v.description ? { description: { plain_text: String(v.description).slice(0, 50000) } } : {}),
    ...(province
      ? { location: { city: { name: v.location?.city ?? "" }, state: { name: PROVINCE_TO_ML[province] ?? province }, country: { id: "AR" } } }
      : {}),
  };
}

// Errores de ML ({ message, cause: [{ type, message }] }) → lista legible.
function mlErrorMessages(err: unknown): string[] {
  if (!(err instanceof MlHttpError)) return ["No pudimos hablar con Mercado Libre. Probá de nuevo en un momento."];
  try {
    const j = JSON.parse(err.body) as { message?: string; cause?: { type?: string; message?: string }[] };
    const causes = (j.cause ?? []).filter((c) => c.type !== "warning" && c.message).map((c) => c.message!);
    return causes.length ? causes : [j.message || `Mercado Libre respondió ${err.status}.`];
  } catch {
    return [`Mercado Libre respondió ${err.status}.`];
  }
}

export const mlListingOptions = onCall(
  { region: "us-central1", cors: true, secrets: [mlClientSecret, mpTokenKey] },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Tenés que iniciar sesión.");
    const agencyId = await resolvePublisherAgency(uid);
    const { v } = await loadPublishableVehicle(agencyId, request.data?.vehicleId);
    const account = await admin.firestore().doc(`mlAccounts/${agencyId}`).get();
    if (account.data()?.status !== "connected") throw new HttpsError("failed-precondition", "Mercado Libre no está conectado.");

    const avail = await mlGet<{ available?: { id: string; name: string }[] }>(
      agencyId,
      `/users/${account.data()!.mlUserId}/available_listing_types?category_id=${CARS_CATEGORY}`
    );
    // El precio de cada tipo es informativo: si ML no lo da, se muestra sin precio.
    let fees = new Map<string, { amount: number; currency: string }>();
    try {
      const prices = await mlGet<{ listing_type_id: string; listing_fee_amount?: number; currency_id?: string }[]>(
        agencyId,
        `/sites/MLA/listing_prices?category_id=${CARS_CATEGORY}&price=${encodeURIComponent(String(v.price))}`
      );
      fees = new Map(prices.map((p) => [p.listing_type_id, { amount: p.listing_fee_amount ?? 0, currency: p.currency_id ?? "ARS" }]));
    } catch (err) {
      console.warn("mlListingOptions listing_prices", err);
    }
    return {
      listingTypes: (avail.available ?? []).map((t) => ({ id: t.id, name: t.name, fee: fees.get(t.id) ?? null })),
    };
  }
);

export const mlPublishVehicle = onCall(
  { region: "us-central1", cors: true, secrets: [mlClientSecret, mpTokenKey], timeoutSeconds: 120 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Tenés que iniciar sesión.");
    const agencyId = await resolvePublisherAgency(uid);
    await assertNotBlocked(uid, agencyId);
    const { ref, v } = await loadPublishableVehicle(agencyId, request.data?.vehicleId);

    const title = String(request.data?.title ?? "").trim();
    const trim = String(request.data?.trim ?? "").trim();
    const doors = Number(request.data?.doors);
    const listingTypeId = String(request.data?.listingTypeId ?? "");
    const validateOnly = request.data?.validateOnly === true;
    const problems = [
      title.length < 10 || title.length > 60 ? "El título tiene que tener entre 10 y 60 caracteres." : null,
      !trim ? "Falta la versión." : null,
      !(doors >= 2 && doors <= 5) ? "Falta la cantidad de puertas." : null,
      !/^[a-z_]+$/.test(listingTypeId) ? "Elegí el tipo de publicación." : null,
    ].filter((p): p is string => !!p);
    if (problems.length) return { ok: false, errors: problems };

    const payload = buildMlItem(v, { title, doors, trim, listingTypeId });
    try {
      if (validateOnly) {
        await mlSend(agencyId, "POST", "/items/validate", payload);
        return { ok: true };
      }
      const created = await mlSend<{ id: string; permalink: string; status: string }>(agencyId, "POST", "/items", payload);
      await ref.update({
        doors,
        mercadoLibre: {
          itemId: created.id,
          permalink: created.permalink ?? null,
          status: created.status ?? "active",
          listingType: listingTypeId,
          publishedFromMatchCars: true,
          publishedAt: admin.firestore.FieldValue.serverTimestamp(),
          publishedBy: uid,
          imagesPending: false,
        },
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      await admin.firestore().collection(`agencies/${agencyId}/activity`).add({
        actorUid: uid,
        actorName: "Mercado Libre",
        entityType: "vehicle",
        entityId: ref.id,
        summary: `Publicó ${`${v.brand ?? ""} ${v.model ?? ""}`.trim()} en Mercado Libre (${created.id})`,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      return { ok: true, itemId: created.id, permalink: created.permalink };
    } catch (err) {
      console.error("mlPublishVehicle", ref.id, err);
      return { ok: false, errors: mlErrorMessages(err) };
    }
  }
);

// ─── mlPushVehicleChanges ───────────────────────────────────────────────────
// MatchCars → ML: precio, pausa/republicación, venta o baja de un auto
// vinculado a un aviso (importado o publicado desde acá). Los cambios que
// vienen de ML (mlProcessNotification) se reconocen porque tocan
// mercadoLibre.syncedAt, y no se devuelven a ML.

const CLOSING_STATUSES = new Set(["sold", "deleted", "reserved", "blocked"]);

export function planMlPush(before: admin.firestore.DocumentData, after: admin.firestore.DocumentData) {
  const ml = after.mercadoLibre;
  if (!ml?.itemId || ml.status === "closed") return null;
  if (String(ml.syncedAt?.toMillis?.() ?? ml.syncedAt ?? "") !== String(before.mercadoLibre?.syncedAt?.toMillis?.() ?? before.mercadoLibre?.syncedAt ?? "")) return null;

  if (CLOSING_STATUSES.has(after.status) && !CLOSING_STATUSES.has(before.status)) return { status: "closed" };
  const body: Record<string, unknown> = {};
  // ML no deja cambiar la moneda de un aviso: solo se sincroniza el precio en la misma moneda.
  if (after.price !== before.price && after.currency === before.currency && after.price > 0) body.price = after.price;
  if (after.status === "available" && before.status === "available" && after.published !== before.published) {
    body.status = after.published ? "active" : "paused";
  }
  return Object.keys(body).length ? body : null;
}

export const mlPushVehicleChanges = onDocumentUpdated(
  { document: "vehicles/{vehicleId}", region: "us-central1", secrets: [mlClientSecret, mpTokenKey] },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after) return;
    const body = planMlPush(before, after);
    if (!body) return;
    const itemId = after.mercadoLibre.itemId as string;
    try {
      await mlSend(after.userId, "PUT", `/items/${itemId}`, body);
      if (body.status) await event.data!.after.ref.update({ "mercadoLibre.status": body.status });
    } catch (err) {
      console.error("mlPushVehicleChanges", event.params.vehicleId, itemId, body, err);
      await event.data!.after.ref.update({ "mercadoLibre.pushError": mlErrorMessages(err).join(" · ").slice(0, 500) });
    }
  }
);

// ─── Fase 5: preguntas y contactos de ML → Leads del portal ─────────────────
// Todo lo que entra desde ML termina en la colección `leads` (source
// "mercadolibre"), así la agencia lo asigna, avanza y cierra como cualquier lead.
//   - Preguntas (tema "questions"): un lead por comprador y aviso; cada pregunta
//     en leads/{id}/mlQuestions/{questionId}. Se responden con mlAnswerQuestion.
//   - Contactos (tema "vis_leads": WhatsApp, llamada, visita…): un lead con
//     manualContact (nombre/teléfono/mail que pasa ML). Las preguntas que llegan
//     también por vis_leads se ignoran ahí: ya entran por "questions".
// Solo autos (MLA1744): un aviso de otra categoría no crea leads.

interface MlQuestion {
  id: number;
  item_id: string;
  status: string; // UNANSWERED | ANSWERED | CLOSED_UNANSWERED | UNDER_REVIEW | BANNED | DELETED
  text: string;
  date_created: string;
  from?: { id?: number };
  answer?: { text?: string; date_created?: string } | null;
}

const UNANSWERED = "UNANSWERED";
const ML_LEAD_COLOR = "#ca8a04";

const VIS_CHANNEL_LABELS: Record<string, string> = {
  whatsapp: "Contactar por WhatsApp",
  call: "Llamar",
  visit_request: "Pedir una visita",
  contact_request: "Contactar",
  reservation: "Reservar",
};

function hashKey(s: string): string {
  return crypto.createHash("sha1").update(s).digest("hex").slice(0, 16);
}

function mlDate(s: string | undefined | null): admin.firestore.Timestamp | null {
  const d = s ? new Date(s) : null;
  return d && !isNaN(d.getTime()) ? admin.firestore.Timestamp.fromDate(d) : null;
}

// Auto de MatchCars vinculado al aviso; si no se importó, datos mínimos del aviso.
// null = el aviso no es de autos.
async function mlLeadVehicle(sellerUid: string, itemId: string) {
  const matches = await admin.firestore().collection("vehicles").where("mercadoLibre.itemId", "==", itemId).get();
  const doc = matches.docs.find((d) => d.data().userId === sellerUid && d.data().status !== "deleted");
  if (doc) {
    const v = doc.data();
    return {
      vehicleId: doc.id as string | null,
      permalink: (v.mercadoLibre?.permalink ?? null) as string | null,
      snapshot: {
        brand: v.brand ?? null,
        model: v.model ?? null,
        year: v.year ?? null,
        price: v.price ?? null,
        currency: v.currency ?? null,
        coverUrl: v.images?.cover ?? null,
      },
    };
  }
  const item = await mlGet<MlItem>(sellerUid, `/items/${itemId}`);
  if (item.category_id !== CARS_CATEGORY) return null;
  return {
    vehicleId: null,
    permalink: item.permalink ?? null,
    snapshot: { brand: null, model: item.title, year: null, price: item.price, currency: item.currency_id === "USD" ? "USD" : "ARS", coverUrl: null },
  };
}

function initials(name: string): string {
  return name.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "ML";
}

export interface MlQuestionRow {
  text: string;
  status: string;
  createdAtMs: number;
  answerText?: string | null;
  answeredAtMs?: number | null;
}

// Campos del lead que salen de sus preguntas (pura, para poder probarla).
export function summarizeMlQuestions(rows: MlQuestionRow[]) {
  const sorted = rows.slice().sort((a, b) => a.createdAtMs - b.createdAtMs);
  const pending = sorted.filter((r) => r.status === UNANSWERED);
  const events: { text: string; at: number }[] = [];
  for (const r of sorted) {
    events.push({ text: r.text, at: r.createdAtMs });
    if (r.answerText) events.push({ text: r.answerText, at: r.answeredAtMs ?? r.createdAtMs });
  }
  const last = events.reduce<{ text: string; at: number } | null>((acc, e) => (!acc || e.at >= acc.at ? e : acc), null);
  return {
    pendingCount: pending.length,
    oldestPendingAtMs: pending.length ? pending[0].createdAtMs : null,
    lastMessage: last?.text ?? null,
    lastMessageAtMs: last?.at ?? null,
    messageCount: events.length,
    anyAnswered: sorted.some((r) => !!r.answerText),
  };
}

async function refreshMlQuestionLead(leadRef: admin.firestore.DocumentReference) {
  const [leadSnap, qs] = await Promise.all([leadRef.get(), leadRef.collection("mlQuestions").get()]);
  const lead = leadSnap.data();
  if (!lead) return;
  const s = summarizeMlQuestions(
    qs.docs.map((d) => {
      const q = d.data();
      return {
        text: q.text ?? "",
        status: q.status ?? "",
        createdAtMs: q.createdAt?.toMillis?.() ?? 0,
        answerText: q.answerText ?? null,
        answeredAtMs: q.answeredAt?.toMillis?.() ?? null,
      };
    })
  );
  const updates: Record<string, unknown> = {
    unreadCount: s.pendingCount,
    messageCount: s.messageCount,
    lastMessage: s.lastMessage,
    "mercadoLibre.pendingCount": s.pendingCount,
    "mercadoLibre.oldestPendingAt": s.oldestPendingAtMs ? admin.firestore.Timestamp.fromMillis(s.oldestPendingAtMs) : null,
  };
  if (s.lastMessageAtMs) updates.lastMessageAt = admin.firestore.Timestamp.fromMillis(s.lastMessageAtMs);
  // Respondida (desde el portal o desde ML): igual que responder un chat en la app.
  if (lead.status === "new" && s.anyAnswered) {
    updates.status = "contacted";
    if (!lead.contactedAt) updates.contactedAt = admin.firestore.FieldValue.serverTimestamp();
  }
  await leadRef.update(updates);
}

async function syncMlQuestion(sellerUid: string, resource: string): Promise<{ result: string; extra?: Record<string, unknown> }> {
  const qid = /(\d+)\s*$/.exec(resource)?.[1];
  if (!qid) return { result: "bad_resource" };
  let q: MlQuestion;
  try {
    q = await mlGet<MlQuestion>(sellerUid, `/questions/${qid}?api_version=4`);
  } catch (err) {
    if (err instanceof MlHttpError && err.status === 404) return { result: "question_not_found" };
    throw err;
  }
  if (!q.item_id) return { result: "no_item" };
  const buyerMlId = String(q.from?.id ?? "anon");
  const leadRef = admin.firestore().doc(`leads/ml_${sellerUid}_${q.item_id}_${hashKey(buyerMlId)}`);

  if (!(await leadRef.get()).exists) {
    const ctx = await mlLeadVehicle(sellerUid, q.item_id);
    if (!ctx) return { result: "not_a_car" };
    let nickname = "Comprador de ML";
    if (q.from?.id) {
      nickname = await fetch(`${ML_API}/users/${q.from.id}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((u: { nickname?: string } | null) => u?.nickname || nickname)
        .catch(() => nickname);
    }
    try {
      await leadRef.create({
        sellerId: sellerUid,
        buyerId: "",
        vehicleId: ctx.vehicleId,
        conversationId: "",
        status: "new",
        source: "mercadolibre",
        assignedTo: null,
        vehicleSnapshot: ctx.snapshot,
        buyerSnapshot: { firstName: nickname, initials: initials(nickname), avatarColor: ML_LEAD_COLOR },
        mercadoLibre: { kind: "question", itemId: q.item_id, permalink: ctx.permalink, buyerMlId, buyerNickname: nickname, pendingCount: 0 },
        unreadCount: 0,
        messageCount: 0,
        createdAt: mlDate(q.date_created) ?? admin.firestore.FieldValue.serverTimestamp(),
        lastMessageAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    } catch (err) {
      // Dos avisos del mismo comprador a la vez: el otro ya lo creó.
      if ((err as { code?: number }).code !== 6) throw err;
    }
  }

  await leadRef.collection("mlQuestions").doc(qid).set(
    {
      text: q.text ?? "",
      status: q.status ?? "",
      createdAt: mlDate(q.date_created),
      answerText: q.answer?.text ?? null,
      answeredAt: mlDate(q.answer?.date_created),
    },
    { merge: true }
  );
  await refreshMlQuestionLead(leadRef);
  return { result: "question_synced", extra: { leadId: leadRef.id } };
}

// La forma exacta de /vis/leads no está bien documentada: se lee a la defensiva.
export function parseVisLead(d: any) {
  const buyer = d?.buyer ?? d?.user ?? d?.contact ?? d?.client ?? {};
  const name =
    [buyer.first_name, buyer.last_name].filter(Boolean).join(" ").trim() || buyer.name || buyer.full_name || buyer.nickname || "";
  const p = buyer.phone ?? buyer.phone_number ?? d?.phone;
  const phone =
    typeof p === "string" ? p : p ? [p.country_code, p.area_code, p.number].filter(Boolean).join(" ") : "";
  return {
    channel: String(d?.channel ?? d?.type ?? d?.lead_type ?? "").toLowerCase(),
    itemId: String(d?.item_id ?? d?.item?.id ?? ""),
    buyerKey: String(buyer.id ?? d?.buyer_id ?? (phone.replace(/\D/g, "") || buyer.email || "")),
    name: String(name).trim(),
    phone: String(phone).trim(),
    email: String(buyer.email ?? d?.email ?? "").trim(),
  };
}

async function syncMlVisLead(sellerUid: string, resource: string): Promise<{ result: string; extra?: Record<string, unknown> }> {
  const visId = resource.split("/").filter(Boolean).pop() ?? "";
  if (!/^[\w-]+$/.test(visId)) return { result: "bad_resource" };
  let raw: unknown;
  try {
    raw = await mlGet(sellerUid, `/vis/leads/${visId}`);
  } catch (err) {
    // contact_request y reservation van por otro recurso.
    if (!(err instanceof MlHttpError) || err.status >= 500) throw err;
    raw = await mlGet(sellerUid, `/leads/${visId}/details`);
  }
  // shortcut: guarda la respuesta cruda para confirmar el formato con el primer caso real; sacarlo cuando esté confirmado.
  const debug = { raw: JSON.stringify(raw).slice(0, 3000) };
  const lead = parseVisLead(raw);
  if (lead.channel === "question") return { result: "question_via_questions_topic" };
  if (!/^MLA\d+$/.test(lead.itemId)) return { result: "no_item", extra: debug };

  const label = VIS_CHANNEL_LABELS[lead.channel] ?? "Contactar";
  const text = `Tocó "${label}" en tu aviso de Mercado Libre`;
  const leadRef = admin.firestore().doc(`leads/ml_${sellerUid}_${lead.itemId}_c${hashKey(lead.buyerKey || visId)}`);
  const db = admin.firestore();
  const now = admin.firestore.FieldValue.serverTimestamp();

  if ((await leadRef.get()).exists) {
    const result = await db.runTransaction(async (tx) => {
      const cur = (await tx.get(leadRef)).data()!;
      if ((cur.mercadoLibre?.visLeadIds ?? []).includes(visId)) return "duplicate";
      tx.update(leadRef, {
        lastMessage: text,
        lastMessageAt: now,
        unreadCount: admin.firestore.FieldValue.increment(1),
        "mercadoLibre.lastChannel": lead.channel,
        "mercadoLibre.visLeadIds": admin.firestore.FieldValue.arrayUnion(visId),
      });
      return "contact_repeated";
    });
    return { result, extra: { leadId: leadRef.id, ...debug } };
  }

  const ctx = await mlLeadVehicle(sellerUid, lead.itemId);
  if (!ctx) return { result: "not_a_car", extra: debug };
  const name = lead.name || "Comprador de ML";
  await leadRef.set({
    sellerId: sellerUid,
    buyerId: "",
    vehicleId: ctx.vehicleId,
    conversationId: "",
    status: "new",
    source: "mercadolibre",
    assignedTo: null,
    vehicleSnapshot: ctx.snapshot,
    buyerSnapshot: { firstName: name, initials: initials(name), avatarColor: ML_LEAD_COLOR },
    manualContact: { name, phone: lead.phone || null, email: lead.email || null, instagramHandle: null, notes: null, contactSource: "mercadolibre" },
    mercadoLibre: { kind: "contact", itemId: lead.itemId, permalink: ctx.permalink, lastChannel: lead.channel, visLeadIds: [visId] },
    lastMessage: text,
    unreadCount: 1,
    messageCount: 0,
    createdAt: now,
    lastMessageAt: now,
  });
  return { result: "contact_created", extra: { leadId: leadRef.id, ...debug } };
}

// Responder una pregunta de ML desde la ficha del lead en el portal. Mismo
// alcance que ver los leads: cualquier miembro con la sección Leads.
export const mlAnswerQuestion = onCall(
  { region: "us-central1", cors: true, secrets: [mlClientSecret, mpTokenKey] },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Tenés que iniciar sesión.");
    const { leadId, questionId } = request.data ?? {};
    const text = typeof request.data?.text === "string" ? request.data.text.trim() : "";
    if (typeof leadId !== "string" || !/^[\w-]+$/.test(leadId) || !/^\d+$/.test(String(questionId ?? ""))) {
      throw new HttpsError("invalid-argument", "Faltan datos de la pregunta.");
    }
    if (!text) throw new HttpsError("invalid-argument", "La respuesta no puede estar vacía.");
    if (text.length > 2000) throw new HttpsError("invalid-argument", "La respuesta puede tener hasta 2000 caracteres.");

    const db = admin.firestore();
    const membership = await db.doc(`agencyMemberships/${uid}`).get();
    const m = membership.data();
    const agencyId: string = m?.agencyId ?? uid;
    // Mismo criterio que hasSection(…, "leads") del portal (sin `sections` guardado = acceso de siempre).
    if (m && m.role !== "owner" && Array.isArray(m.sections) && !m.sections.includes("leads")) {
      throw new HttpsError("permission-denied", "No tenés acceso a la sección Leads.");
    }

    const leadRef = db.doc(`leads/${leadId}`);
    const lead = (await leadRef.get()).data();
    if (!lead || lead.sellerId !== agencyId) throw new HttpsError("not-found", "No encontramos ese lead.");
    if (lead.mercadoLibre?.kind !== "question") throw new HttpsError("failed-precondition", "Este lead no es una pregunta de Mercado Libre.");
    const qRef = leadRef.collection("mlQuestions").doc(String(questionId));
    const q = (await qRef.get()).data();
    if (!q) throw new HttpsError("not-found", "No encontramos esa pregunta.");
    if (q.status !== UNANSWERED) throw new HttpsError("failed-precondition", "Esa pregunta ya fue respondida o cerrada en Mercado Libre.");

    try {
      await mlSend(agencyId, "POST", "/answers", { question_id: Number(questionId), text });
    } catch (err) {
      console.error("mlAnswerQuestion", leadId, questionId, err);
      return { ok: false, errors: mlErrorMessages(err) };
    }
    await qRef.update({
      status: "ANSWERED",
      answerText: text,
      answeredAt: admin.firestore.FieldValue.serverTimestamp(),
      answeredBy: uid,
    });
    await refreshMlQuestionLead(leadRef);
    return { ok: true };
  }
);
