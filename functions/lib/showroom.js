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
exports.showroomBackground = exports.SHOWROOMS = void 0;
exports.composeUrl = composeUrl;
// functions/src/showroom.ts
// "Fondo de concesionaria": pone el auto de una foto dentro del showroom
// fijo de la agencia, con sombra y reflejo en el piso. Solo planes pagos.
//
// Cómo funciona (todo en Cloudinary, cuenta ix2cfale):
//   1. La foto original (Firebase Storage) se sube a Cloudinary una sola vez:
//      matchcars/originals/{hash}.
//   2. Se recorta el auto (e_background_removal, el único paso con IA y el
//      que consume cuota) y el recorte se guarda como asset propio:
//      matchcars/cutouts/{hash}. Vista previa y versión final reusan ese
//      recorte, así que cada foto se procesa con IA una sola vez.
//   3. El auto se compone sobre el showroom elegido (matchcars/showrooms/*,
//      salones vacíos generados una vez) — composición común, sin IA.
//   4. Al aplicar, el resultado se guarda en Storage en uploads/{agencyId}/,
//      donde el trigger autoEnhancePhoto le pone el logo de la agencia igual
//      que a cualquier otra foto suya (si tiene la marca de agua activada).
//
// "Showroom fijo por agencia": la agencia elige uno de los SHOWROOMS y queda
// guardado en users/{agencyId}.showroomPresetId; todas sus fotos van ahí.
//
// Secretos (una vez): firebase functions:secrets:set CLOUDINARY_API_KEY
//                     firebase functions:secrets:set CLOUDINARY_API_SECRET
const https_1 = require("firebase-functions/v2/https");
const params_1 = require("firebase-functions/params");
const admin = __importStar(require("firebase-admin"));
const crypto = __importStar(require("crypto"));
const cloudinaryKey = (0, params_1.defineSecret)("CLOUDINARY_API_KEY");
const cloudinarySecret = (0, params_1.defineSecret)("CLOUDINARY_API_SECRET");
const CLOUD_NAME = "ix2cfale";
const CLD = `https://res.cloudinary.com/${CLOUD_NAME}/image/upload`;
// Salones vacíos, todos de 1000x1000. floorY = altura (px) donde apoyan las
// ruedas; el auto se centra a lo ancho. Calibrados a ojo con autos reales.
exports.SHOWROOMS = {
    vidrio: { publicId: "matchcars/showrooms/vidrio", label: "Salón con vidrios", floorY: 835 },
    estudio: { publicId: "matchcars/showrooms/estudio", label: "Estudio", floorY: 830 },
    loft: { publicId: "matchcars/showrooms/loft", label: "Loft", floorY: 840 },
};
const DEFAULT_SHOWROOM = "vidrio";
// Fotos nuevas por mes (cada una pasa una vez por la IA de recorte).
function monthlyLimit(plan, isStaff) {
    if (isStaff || plan === "pro_internal" || plan.includes("pro_dealer"))
        return 300;
    if (plan.includes("pro_plus"))
        return 60;
    if (plan !== "free")
        return 20;
    return 0;
}
exports.showroomBackground = (0, https_1.onCall)({ region: "us-central1", cors: true, secrets: [cloudinaryKey, cloudinarySecret], memory: "512MiB", timeoutSeconds: 180 }, async (request) => {
    if (!request.auth)
        throw new https_1.HttpsError("unauthenticated", "Necesitás iniciar sesión.");
    const uid = request.auth.uid;
    const { photoUrl, showroomId, action = "preview" } = (request.data || {});
    if (!photoUrl)
        throw new https_1.HttpsError("invalid-argument", "Falta la foto.");
    if (action !== "preview" && action !== "apply")
        throw new https_1.HttpsError("invalid-argument", "Acción inválida.");
    const db = admin.firestore();
    // Agencia del usuario: un miembro invitado opera sobre la agencia del
    // dueño (agencyId = uid del dueño), igual que en el portal.
    const membership = await db.doc(`agencyMemberships/${uid}`).get();
    const agencyId = membership.exists ? membership.data().agencyId : uid;
    const ownerRef = db.doc(`users/${agencyId}`);
    const owner = (await ownerRef.get()).data() || {};
    const plan = String(owner.plan || "free");
    const callerRole = membership.exists ? null : owner.role;
    const isStaff = callerRole === "admin" || callerRole === "moderator";
    const limit = monthlyLimit(plan, isStaff);
    if (limit === 0) {
        throw new https_1.HttpsError("permission-denied", "El fondo de concesionaria es para agencias con plan pago.");
    }
    const storagePath = await assertOwnPhoto(photoUrl, [uid, agencyId]);
    // Showroom: el que pide ahora (y queda como el fijo de la agencia), o el
    // que ya tenía guardado.
    let sid = owner.showroomPresetId && exports.SHOWROOMS[owner.showroomPresetId] ? owner.showroomPresetId : DEFAULT_SHOWROOM;
    if (showroomId && exports.SHOWROOMS[showroomId] && showroomId !== owner.showroomPresetId) {
        sid = showroomId;
        await ownerRef.set({ showroomPresetId: sid }, { merge: true });
    }
    const showroom = exports.SHOWROOMS[sid];
    const auth = { key: cloudinaryKey.value(), secret: cloudinarySecret.value() };
    const hash = crypto.createHash("sha1").update(storagePath).digest("hex").slice(0, 24);
    const cutoutId = `matchcars/cutouts/${hash}`;
    let cutout = await getResource(auth, cutoutId);
    if (!cutout) {
        // Foto nueva: cuenta para el cupo del mes.
        // El cupo vive en showroomUsage/{agencyId}: sin reglas en firestore.rules,
        // así que solo lo escribe el servidor (users/ lo puede editar el dueño).
        const period = new Date().toISOString().slice(0, 7);
        const usageRef = db.doc(`showroomUsage/${agencyId}`);
        const usageDoc = (await usageRef.get()).data();
        const usage = (usageDoc === null || usageDoc === void 0 ? void 0 : usageDoc.period) === period ? Number(usageDoc.count || 0) : 0;
        if (usage >= limit) {
            throw new https_1.HttpsError("resource-exhausted", `Llegaste al límite de ${limit} fotos con fondo de concesionaria de este mes.`);
        }
        const originalId = `matchcars/originals/${hash}`;
        await upload(auth, photoUrl, originalId);
        // El recorte se genera la primera vez que se pide; mientras la IA
        // trabaja Cloudinary responde 423, así que se reintenta.
        const derived = `${CLD}/e_background_removal/e_trim/c_limit,w_1600/f_png/${originalId}`;
        await waitForDerived(derived);
        cutout = await upload(auth, derived, cutoutId);
        await usageRef.set({ period, count: usage + 1, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    }
    const url = composeUrl(cutoutId, cutout.width, cutout.height, showroom, action === "apply" ? 1600 : 800);
    if (action === "preview") {
        return { previewUrl: url, showroomId: sid, showrooms: listShowrooms() };
    }
    // Versión final: se guarda en Storage como foto nueva (la original no se
    // toca) en la carpeta de la agencia, para que lleve su logo.
    await waitForDerived(url);
    const res = await fetch(url);
    if (!res.ok)
        throw new https_1.HttpsError("internal", "No se pudo generar la foto.");
    const buffer = Buffer.from(await res.arrayBuffer());
    const token = crypto.randomUUID();
    const dest = `uploads/${agencyId}/showroom_${Date.now()}_${hash.slice(0, 8)}.jpg`;
    const bucket = admin.storage().bucket();
    await bucket.file(dest).save(buffer, {
        contentType: "image/jpeg",
        metadata: { metadata: { firebaseStorageDownloadTokens: token, showroomOf: storagePath, showroomId: sid } },
    });
    const downloadUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(dest)}?alt=media&token=${token}`;
    return { url: downloadUrl, showroomId: sid };
});
function listShowrooms() {
    return Object.entries(exports.SHOWROOMS).map(([id, s]) => ({
        id,
        label: s.label,
        thumbUrl: `${CLD}/c_fill,w_240,h_180,g_south/f_auto,q_auto/${s.publicId}`,
    }));
}
// Auto centrado, apoyado en el piso del salón, con sombra de contacto y un
// reflejo tenue; recorte final 4:3 (como las tarjetas) y escalado al ancho
// pedido. La sombra es una cápsula suave pre-armada
// (matchcars/showrooms/sombra-capsula, PNG con alpha real) estirada al auto: e_dropshadow y e_blur de
// Cloudinary sobre una capa transparente dibujaban un rectángulo gris.
function composeUrl(cutoutId, cw, ch, showroom, outWidth) {
    const layer = cutoutId.split("/").join(":");
    const ratio = ch / cw;
    const carW = Math.round(Math.min(720, 500 / ratio)); // autos de frente o altos no copan la foto
    const carH = Math.round(carW * ratio);
    const x = Math.round((1000 - carW) / 2);
    const top = showroom.floorY - carH;
    // Sombra en forma de cápsula (pareja de punta a punta, para que la rueda
    // de atrás —más arriba en vista 3/4— también apoye): casi toda queda tapada
    // por el auto y asoma solo alrededor de las ruedas.
    const shadowW = Math.round(carW * 1.04);
    const shadowT = Math.max(30, Math.round(carH * 0.48));
    const shadowX = Math.round((1000 - shadowW) / 2);
    const shadowY = top + Math.round(carH * 0.87) - Math.round(shadowT / 2);
    // Marco 4:3 de 1000x750 que contiene el auto con aire arriba.
    const cropY = Math.max(0, Math.min(250, top - 110));
    return [
        CLD,
        `l_matchcars:showrooms:sombra-capsula/c_scale,w_${shadowW},h_${shadowT}/o_70/fl_layer_apply,g_north_west,x_${shadowX},y_${shadowY}`,
        `l_${layer}/c_scale,w_${carW}/a_vflip/o_12/fl_layer_apply,g_north_west,x_${x},y_${showroom.floorY}`,
        `l_${layer}/c_scale,w_${carW}/fl_layer_apply,g_north_west,x_${x},y_${top}`,
        `c_crop,w_1000,h_750,x_0,y_${cropY},g_north_west`,
        `c_scale,w_${outWidth}`,
        "f_jpg,q_auto:good",
        showroom.publicId,
    ].join("/");
}
// La foto tiene que ser de Firebase Storage de este proyecto y estar en la
// carpeta del usuario o de su agencia (uploads/{uid}/...), o ser de un auto
// suyo (vehicles/{vehicleId}/...). Devuelve la ruta dentro del bucket.
async function assertOwnPhoto(photoUrl, owners) {
    const bucketName = admin.storage().bucket().name;
    let path = "";
    try {
        const u = new URL(photoUrl);
        const m = u.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
        if (u.hostname !== "firebasestorage.googleapis.com" || !m || m[1] !== bucketName)
            throw new Error();
        path = decodeURIComponent(m[2]);
    }
    catch (_a) {
        throw new https_1.HttpsError("invalid-argument", "La foto no es de MatchCars.");
    }
    const [root, owner] = path.split("/");
    if (root === "uploads" && owners.includes(owner))
        return path;
    if (root === "vehicles") {
        const v = (await admin.firestore().doc(`vehicles/${owner}`).get()).data();
        if (v && owners.includes(v.userId))
            return path;
    }
    throw new https_1.HttpsError("permission-denied", "Solo podés usar fotos tuyas o de tu agencia.");
}
async function upload(auth, file, publicId) {
    var _a;
    const params = {
        overwrite: "true",
        public_id: publicId,
        timestamp: String(Math.floor(Date.now() / 1000)),
    };
    const toSign = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&");
    const signature = crypto.createHash("sha1").update(toSign + auth.secret).digest("hex");
    const form = new FormData();
    form.append("file", file);
    for (const [k, v] of Object.entries(params))
        form.append(k, v);
    form.append("api_key", auth.key);
    form.append("signature", signature);
    const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`, { method: "POST", body: form });
    const json = (await res.json());
    if (!res.ok || !json.width || !json.height) {
        console.error("[showroom] upload failed", publicId, res.status, (_a = json.error) === null || _a === void 0 ? void 0 : _a.message);
        throw new https_1.HttpsError("internal", "No se pudo procesar la foto.");
    }
    return { width: json.width, height: json.height };
}
async function getResource(auth, publicId) {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD_NAME}/resources/image/upload/${publicId}`, { headers: { Authorization: "Basic " + Buffer.from(`${auth.key}:${auth.secret}`).toString("base64") } });
    if (res.status === 404)
        return null;
    if (!res.ok)
        throw new https_1.HttpsError("internal", "No se pudo consultar Cloudinary.");
    const json = (await res.json());
    return { width: json.width, height: json.height };
}
// Cloudinary devuelve 423 mientras genera algo pesado (IA); se espera.
async function waitForDerived(url) {
    for (let i = 0; i < 20; i++) {
        const res = await fetch(url);
        if (res.ok)
            return;
        if (res.status !== 423) {
            console.error("[showroom] derived failed", res.status, res.headers.get("x-cld-error"));
            throw new https_1.HttpsError("internal", "No se pudo recortar el auto de la foto.");
        }
        await new Promise((r) => setTimeout(r, 6000));
    }
    throw new https_1.HttpsError("deadline-exceeded", "La foto tardó demasiado. Probá de nuevo en un rato.");
}
//# sourceMappingURL=showroom.js.map