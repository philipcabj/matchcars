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
exports.reengagementUnsubscribe = exports.sendReengagementEmails = void 0;
exports.unsubscribeUrl = unsubscribeUrl;
exports.pickGroup = pickGroup;
exports.findPriceDrops = findPriceDrops;
exports.dropsFor = dropsFor;
exports.htmlToText = htmlToText;
exports.buildMail = buildMail;
// functions/src/reengagement.ts
// Mails para traer de vuelta a usuarios que dejaron de usar la app. Corre todos
// los días y a cada usuario inactivo (+30 días) le manda a lo sumo un mail por
// semana, según su grupo:
//   A · entró una sola vez            → "¿qué auto estás buscando?"
//   B · sin entrar hace 30–90 días    → autos que bajaron de precio
//   C · sin entrar hace más de 90     → "¿seguís buscando?" (último intento)
//   D · nunca publicó un auto         → tasador, una semana después de A/B/C
// Cada grupo se manda una sola vez por usuario (users/{uid}.reengagement.{A..D}).
//
// Interruptor: no manda nada salvo que exista config/reengagement con
// enabled: true. dailyCap (default 150) limita los mails por día — el SMTP de
// la extensión Trigger Email es una cuenta de Google con límite diario.
// Opt-out: users/{uid}.marketingEmails === false, vía reengagementUnsubscribe.
const scheduler_1 = require("firebase-functions/v2/scheduler");
const https_1 = require("firebase-functions/v2/https");
const admin = __importStar(require("firebase-admin"));
const crypto = __importStar(require("crypto"));
// admin.initializeApp() lo hace index.ts — ver comentario en digest.ts.
const APP_URL = "https://matchcars.app";
const APPLE_URL = "https://apps.apple.com/app/id6757968664";
const PLAY_URL = "https://play.google.com/store/apps/details?id=com.matchcars.app";
const UNSUB_URL = "https://us-central1-matchcars-a7847.cloudfunctions.net/reengagementUnsubscribe";
const ACCENT = "#F97316";
const FROM = "MatchCars <noreply@matchcars.app>";
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAILY_CAP = 150;
function millis(ts) {
    return ts && typeof ts === "object" && "toMillis" in ts ? ts.toMillis() : 0;
}
function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
// "PEUGEOT 208" → "Peugeot 208": hay marcas y modelos cargados todo en mayúsculas.
function tidy(s) {
    return s
        .split(" ")
        .map((w) => (w.length > 3 && w === w.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(w) ? w[0] + w.slice(1).toLowerCase() : w))
        .join(" ");
}
function money(currency, n) {
    return `${currency} ${Math.round(n).toLocaleString("es-AR")}`;
}
function utm(url, group) {
    return `${url}${url.includes("?") ? "&" : "?"}utm_source=email&utm_medium=reactivacion&utm_campaign=grupo_${group.toLowerCase()}`;
}
// Link que abre la app en el celular (o la tienda) y la web en la compu, vía matchcars.app/abrir.
function openApp(group, appPath, web) {
    return utm(`${APP_URL}/abrir?p=${encodeURIComponent(appPath)}&web=${encodeURIComponent(web)}`, group);
}
function unsubscribeUrl(uid, token, reason = "baja") {
    return `${UNSUB_URL}?u=${encodeURIComponent(uid)}&t=${encodeURIComponent(token)}&r=${reason}`;
}
// ─── Grupo de cada usuario ───────────────────────────────────────────────────
// Devuelve qué mail le toca hoy a un usuario, o null si no le toca ninguno.
function pickGroup(u, isSeller, now) {
    if (u.isTestAccount || u.role === "admin" || !u.email || u.marketingEmails === false)
        return null;
    const idle = now - (millis(u.lastLoginAt) || millis(u.createdAt));
    if (!idle || idle < 30 * DAY_MS)
        return null;
    const re = u.reengagement || {};
    if (millis(re.lastSentAt) && now - millis(re.lastSentAt) < 7 * DAY_MS)
        return null;
    if (!re.A && !re.B && !re.C) {
        if ((u.loginCount || 0) <= 1)
            return "A";
        return idle < 90 * DAY_MS ? "B" : "C";
    }
    if (!re.D && !isSeller)
        return "D";
    return null;
}
// ─── Autos que bajaron de precio ─────────────────────────────────────────────
function findPriceDrops(vehicles) {
    var _a, _b, _c, _d;
    const drops = [];
    for (const doc of vehicles) {
        const v = doc.data();
        const h = Array.isArray(v.priceHistory) ? v.priceHistory : [];
        const cover = (_a = v.images) === null || _a === void 0 ? void 0 : _a.cover;
        if (h.length < 2 || !cover)
            continue;
        const from = Number((_b = h[h.length - 2]) === null || _b === void 0 ? void 0 : _b.price);
        const to = Number((_c = h[h.length - 1]) === null || _c === void 0 ? void 0 : _c.price);
        if (!from || !to || to >= from)
            continue;
        const province = v.province || ((_d = v.location) === null || _d === void 0 ? void 0 : _d.province) || "";
        drops.push({
            id: doc.id,
            title: tidy(`${v.brand || ""} ${v.model || ""} ${v.year || ""}`.trim()),
            detail: [v.km ? `${Number(v.km).toLocaleString("es-AR")} km` : "", province].filter(Boolean).join(" · "),
            cover,
            currency: v.currency || "ARS",
            from,
            to,
            pct: Math.round(((from - to) / from) * 100),
            province,
            price: to,
        });
    }
    return drops.sort((a, b) => b.pct - a.pct);
}
// Primero las que encajan con lo que busca el usuario (provincia y presupuesto).
function dropsFor(u, drops) {
    const p = u.buyerPreferences || {};
    const fits = (d) => (!p.province || d.province.toLowerCase() === String(p.province).toLowerCase()) &&
        (p.budgetMax === undefined || d.price <= Number(p.budgetMax));
    return [...drops.filter(fits), ...drops.filter((d) => !fits(d))].slice(0, 3);
}
// ─── HTML de los mails ───────────────────────────────────────────────────────
function shell(title, inner, unsub) {
    return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#f0f2f5;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;color:#333;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0f2f5;padding:32px 16px;"><tr><td align="center">
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
      <tr><td style="background:#0E1117;padding:22px 32px;text-align:center;">
        <span style="font-size:26px;font-weight:800;color:#fff;letter-spacing:-0.5px;">Match<span style="color:${ACCENT};">Cars</span></span>
      </td></tr>
      ${inner}
      <tr><td style="background:#f8f9fa;padding:18px 36px;text-align:center;border-top:1px solid #eee;">
        <p style="margin:0;font-size:12px;color:#aaa;line-height:1.6;">
          Recibís este mail porque tenés una cuenta en MatchCars.<br/>
          <a href="${unsub}" style="color:#aaa;text-decoration:underline;">Dejar de recibir novedades</a>
        </p>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}
const p = (text) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#444;">${text}</p>`;
const h1 = (text) => `<h1 style="margin:0 0 12px;font-size:23px;font-weight:800;color:#0E1117;letter-spacing:-0.3px;">${text}</h1>`;
const btn = (href, label, ghost = false) => ghost
    ? `<a href="${href}" style="display:inline-block;margin:4px;background:#fff;color:#0E1117;border:2px solid #d9dce3;text-decoration:none;padding:12px 28px;border-radius:50px;font-weight:700;font-size:15px;">${label}</a>`
    : `<a href="${href}" style="display:inline-block;margin:4px;background:${ACCENT};color:#fff;text-decoration:none;padding:14px 30px;border-radius:50px;font-weight:700;font-size:15px;">${label}</a>`;
const body = (html) => `<tr><td style="padding:30px 36px 6px;">${html}</td></tr>`;
const buttons = (html) => `<tr><td style="padding:8px 32px 18px;text-align:center;">${html}</td></tr>`;
const stores = (lead) => `<tr><td style="padding:0 36px 20px;text-align:center;font-size:13px;color:#888;">${lead} <a href="${APPLE_URL}" style="color:${ACCENT};font-weight:600;text-decoration:none;">App Store</a> · <a href="${PLAY_URL}" style="color:${ACCENT};font-weight:600;text-decoration:none;">Google Play</a></td></tr>`;
function hello(name) {
    return name ? `Hola, ${escapeHtml(name)} 👋` : "Hola 👋";
}
// Versión en texto plano del mail (los mails solo en HTML suman puntos de spam).
function htmlToText(html) {
    return html
        .replace(/<head[\s\S]*?<\/head>/i, "")
        .replace(/<img[^>]*>/gi, "")
        .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href, label) => `${label.replace(/<[^>]+>/g, "").trim()}: ${href.replace(/&amp;/g, "&")}\n`)
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(p|h1|tr|div)>/gi, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
        .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n\n");
}
function buildMail(group, ctx) {
    const unsub = unsubscribeUrl(ctx.uid, ctx.token);
    const name = ctx.name ? escapeHtml(ctx.name) : "";
    if (group === "A") {
        const step = (n, t) => `<tr><td style="padding:5px 0;"><table width="100%" cellpadding="0" cellspacing="0" style="background:#f7f8fa;border-radius:12px;"><tr>
        <td style="width:44px;padding:12px 0 12px 14px;"><span style="display:inline-block;width:28px;height:28px;line-height:28px;border-radius:14px;background:${ACCENT};color:#fff;font-weight:800;font-size:14px;text-align:center;">${n}</span></td>
        <td style="padding:12px 14px 12px 0;font-size:15px;color:#333;">${t}</td></tr></table></td></tr>`;
        return {
            subject: name ? `${ctx.name}, ¿qué auto estás buscando?` : "¿Qué auto estás buscando?",
            html: shell("¿Qué auto estás buscando?", body(h1(hello(ctx.name)) +
                p("Te registraste en MatchCars pero todavía no nos contaste qué auto buscás. Con tres datos te ordenamos las publicaciones según cuánto coinciden con vos:") +
                `<table width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 16px;">${step(1, "Tu presupuesto")}${step(2, "Tu provincia")}${step(3, "Año y kilómetros que aceptás")}</table>` +
                `<p style="margin:0 0 16px;padding:12px 14px;border:2px solid #fde3cc;background:#fff8f2;border-radius:12px;font-size:14.5px;color:#333;">✨ <strong style="color:${ACCENT};">100% para vos</strong> · Así ves en cada auto cuánto encaja con lo que pediste.</p>`) +
                buttons(btn(openApp("A", "", "/autos"), "Armar mi búsqueda")) +
                stores("¿No tenés la app?"), unsub),
        };
    }
    if (group === "B") {
        const first = ctx.drops[0];
        const car = (d) => `<tr><td style="padding:6px 0;">
      <a href="${openApp("B", `car/${d.id}`, `/car/${d.id}`)}" style="text-decoration:none;color:inherit;">
      <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #eceef2;border-radius:12px;overflow:hidden;"><tr>
        <td style="width:120px;padding:0;"><img src="${escapeHtml(d.cover)}" width="120" height="100" alt="${escapeHtml(d.title)}" style="display:block;width:120px;height:100px;object-fit:cover;border:0;" /></td>
        <td style="padding:10px 14px;vertical-align:top;">
          <div style="font-weight:800;font-size:15px;color:#0E1117;">${escapeHtml(d.title)}</div>
          <div style="font-size:13px;color:#888;margin:2px 0 6px;">${escapeHtml(d.detail)}</div>
          <span style="font-size:13px;color:#999;text-decoration:line-through;white-space:nowrap;">${money(d.currency, d.from)}</span><br/>
          <span style="font-size:17px;font-weight:800;color:#16a34a;white-space:nowrap;">${money(d.currency, d.to)}</span>
          <span style="display:inline-block;margin-left:4px;background:#dcfce7;color:#15803d;font-size:12px;font-weight:800;border-radius:999px;padding:1px 8px;">−${d.pct}%</span>
        </td></tr></table></a></td></tr>`;
        const more = ctx.drops.length - 1;
        return {
            subject: `Bajó de precio: ${first.title}${more > 0 ? ` y ${more} auto${more > 1 ? "s" : ""} más` : ""}`,
            html: shell("Bajaron de precio", body(h1(name ? `${name}, estos autos bajaron de precio` : "Estos autos bajaron de precio") +
                p(`Hay ${ctx.publishedCount} autos publicados en MatchCars y algunos ahora están más baratos:`) +
                `<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px;">${ctx.drops.map(car).join("")}</table>`) +
                buttons(btn(openApp("B", "", "/autos"), `Ver los ${ctx.publishedCount} autos`)) +
                stores("Escribile al vendedor desde la app:"), unsub),
        };
    }
    if (group === "C") {
        return {
            subject: name ? `¿Seguís buscando auto, ${ctx.name}?` : "¿Seguís buscando auto?",
            html: shell("¿Seguís buscando auto?", body(h1("¿Seguís buscando auto?") +
                p(`Hace un tiempo que no pasás por MatchCars. Si todavía estás buscando, hay ${ctx.publishedCount} autos publicados de particulares y agencias verificadas, y la app te dice cuánto coincide cada uno con lo que querés.`) +
                p("Si ya lo encontraste, avisanos y no te escribimos más.")) +
                buttons(btn(openApp("C", "", "/autos"), "Sí, mostrame autos") + btn(unsubscribeUrl(ctx.uid, ctx.token, "compre"), "Ya compré, gracias", true)) +
                `<tr><td style="padding:0 36px 20px;text-align:center;font-size:13px;color:#888;">¿Y el que tenías? <a href="${utm(`${APP_URL}/tasador`, "C")}" style="color:${ACCENT};font-weight:600;text-decoration:none;">Fijate cuánto vale gratis</a></td></tr>`, unsub),
        };
    }
    // D
    const cell = (label, value, mid = false) => `<td style="width:33%;padding:0 4px;"><div style="text-align:center;border:1px solid ${mid ? ACCENT : "#e6e8ee"};background:${mid ? "#fff3e9" : "#fff"};border-radius:12px;padding:10px 4px;"><div style="font-size:12px;color:#999;">${label}</div><div style="font-size:14px;font-weight:800;color:#0E1117;">${value}</div></div></td>`;
    return {
        subject: name ? `${ctx.name}, ¿sabés cuánto vale tu auto hoy?` : "¿Sabés cuánto vale tu auto hoy?",
        html: shell("¿Cuánto vale tu auto?", body(h1("¿Sabés cuánto vale tu auto hoy?") +
            p("Elegí marca, modelo y año y te mostramos un rango de precio basado en el mercado y en las publicaciones de MatchCars. Por ejemplo, para un Fiat Cronos 2023:") +
            `<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;"><tr>${cell("Mínimo", "USD 18.305")}${cell("Promedio", "USD 21.171", true)}${cell("Máximo", "USD 23.911")}</tr></table>` +
            p("Si lo querés vender, publicarlo es gratis y lo ven compradores en la app y en matchcars.app.") +
            `<p style="margin:0 0 6px;font-size:12px;color:#aaa;">Es una estimación, no una tasación oficial.</p>`) + buttons(btn(utm(`${APP_URL}/tasador`, "D"), "Tasar mi auto") + btn(openApp("D", "add-car", "/"), "Publicar gratis", true)), unsub),
    };
}
// ─── Envío diario ────────────────────────────────────────────────────────────
exports.sendReengagementEmails = (0, scheduler_1.onSchedule)({ schedule: "0 10 * * *", timeZone: "America/Argentina/Buenos_Aires", region: "us-central1" }, async () => {
    var _a;
    const db = admin.firestore();
    const cfg = (await db.doc("config/reengagement").get()).data() || {};
    if (cfg.enabled !== true) {
        console.log("[reengagement] apagado (config/reengagement.enabled != true)");
        return;
    }
    const cap = Number(cfg.dailyCap) > 0 ? Number(cfg.dailyCap) : DEFAULT_DAILY_CAP;
    const now = Date.now();
    const [usersSnap, vehiclesSnap, publishedSnap] = await Promise.all([
        db.collection("users").get(),
        db.collection("vehicles").select("userId").get(),
        db.collection("vehicles").where("published", "==", true).get(),
    ]);
    const sellers = new Set(vehiclesSnap.docs.map((d) => d.get("userId")).filter(Boolean));
    const drops = findPriceDrops(publishedSnap.docs);
    const publishedCount = publishedSnap.size;
    let sent = 0;
    const counts = {};
    for (const userDoc of usersSnap.docs) {
        if (sent >= cap)
            break;
        const u = userDoc.data();
        const group = pickGroup(u, sellers.has(userDoc.id), now);
        if (!group)
            continue;
        const userDrops = group === "B" ? dropsFor(u, drops) : [];
        if (group === "B" && userDrops.length === 0)
            continue; // sin bajas de precio no hay nada que contar
        try {
            const token = ((_a = u.reengagement) === null || _a === void 0 ? void 0 : _a.unsubToken) || crypto.randomBytes(16).toString("hex");
            const mail = buildMail(group, { name: u.firstName || "", uid: userDoc.id, token, publishedCount, drops: userDrops });
            const unsub = unsubscribeUrl(userDoc.id, token);
            await db.collection("mail").add({
                to: [u.email],
                toUids: [userDoc.id],
                from: FROM,
                message: {
                    subject: mail.subject,
                    html: mail.html,
                    text: htmlToText(mail.html),
                    headers: { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
                },
                reengagementGroup: group,
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
            });
            await userDoc.ref.set({ reengagement: { [group]: admin.firestore.FieldValue.serverTimestamp(), lastSentAt: admin.firestore.FieldValue.serverTimestamp(), unsubToken: token } }, { merge: true });
            sent++;
            counts[group] = (counts[group] || 0) + 1;
        }
        catch (e) {
            console.error("[reengagement] error con", userDoc.id, e);
        }
    }
    console.log(`[reengagement] enviados ${sent} (tope ${cap})`, counts);
});
// ─── Darse de baja ───────────────────────────────────────────────────────────
function page(title, text, form = "") {
    return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${title}</title></head>
<body style="margin:0;background:#f0f2f5;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;color:#333;">
  <div style="max-width:480px;margin:60px auto;background:#fff;border-radius:16px;padding:36px 32px;text-align:center;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
    <div style="font-size:24px;font-weight:800;color:#0E1117;margin-bottom:18px;">Match<span style="color:${ACCENT};">Cars</span></div>
    <h1 style="font-size:20px;margin:0 0 10px;color:#0E1117;">${title}</h1>
    <p style="font-size:15px;line-height:1.6;color:#555;margin:0 0 22px;">${text}</p>
    ${form}
    <a href="${APP_URL}" style="color:${ACCENT};font-weight:700;text-decoration:none;">Ir a matchcars.app</a>
  </div>
</body></html>`;
}
// GET (link del mail) solo muestra un botón de confirmación: algunos filtros de
// seguridad abren los links solos y no queremos dar de baja a nadie por eso.
// La baja se hace con POST: el botón de esa página o el "Desuscribirse" de
// Gmail (List-Unsubscribe-Post, un clic).
exports.reengagementUnsubscribe = (0, https_1.onRequest)({ region: "us-central1" }, async (req, res) => {
    var _a, _b;
    const uid = String(req.query.u || "");
    const token = String(req.query.t || "");
    const bought = req.query.r === "compre";
    const ref = uid ? admin.firestore().doc(`users/${uid}`) : null;
    const snap = ref ? await ref.get() : null;
    const saved = (_b = (_a = snap === null || snap === void 0 ? void 0 : snap.data()) === null || _a === void 0 ? void 0 : _a.reengagement) === null || _b === void 0 ? void 0 : _b.unsubToken;
    if (!ref || !(snap === null || snap === void 0 ? void 0 : snap.exists) || !token || !saved || token !== saved) {
        res.status(400).send(page("No pudimos procesar el pedido", "El link no es válido o ya venció. Si querés dejar de recibir mails, respondé cualquiera de nuestros mails y te damos de baja."));
        return;
    }
    if (req.method !== "POST") {
        const action = escapeHtml(unsubscribeUrl(uid, token, bought ? "compre" : "baja"));
        res.status(200).send(page(bought ? "¿Ya conseguiste tu auto?" : "¿Dejar de recibir novedades?", bought ? "Confirmá y no te mandamos más mails de novedades." : "Confirmá y no te mandamos más mails de novedades de MatchCars.", `<form method="POST" action="${action}" style="margin:0 0 18px;"><button type="submit" style="background:${ACCENT};color:#fff;border:0;border-radius:50px;padding:13px 28px;font-weight:700;font-size:15px;cursor:pointer;">Confirmar</button></form>`));
        return;
    }
    await ref.set(Object.assign({ marketingEmails: false, marketingEmailsChangedAt: admin.firestore.FieldValue.serverTimestamp() }, (bought ? { reengagement: { boughtAt: admin.firestore.FieldValue.serverTimestamp() } } : {})), { merge: true });
    res.status(200).send(bought
        ? page("¡Felicitaciones por tu auto! 🚗", "No te vamos a mandar más mails de novedades. Si algún día lo querés vender, en MatchCars podés tasarlo y publicarlo gratis.")
        : page("Listo, no te escribimos más", "Ya no vas a recibir mails de novedades de MatchCars. Los avisos de tu cuenta (mensajes, ventas) siguen llegando."));
});
//# sourceMappingURL=reengagement.js.map