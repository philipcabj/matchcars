// Prueba los mails que manda el servidor (functions/src/eventMails.ts) contra el emulador de Firestore.
// Uso: npm --prefix functions run build; con el emulador levantado,  node scripts/test-event-mails.mjs [host:puerto]
import { createRequire } from "node:module";

process.env.FIRESTORE_EMULATOR_HOST = process.argv[2] || "127.0.0.1:8080";
process.env.GCLOUD_PROJECT = `demo-mails-${Date.now()}`;
const require = createRequire(new URL("../functions/package.json", import.meta.url));
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const mails = require(process.env.EVENT_MAILS || "./lib/eventMails.js");
const db = admin.firestore();
const set = (path, data) => db.doc(path).set(data);
const now = admin.firestore.Timestamp.now();

let failed = 0, seen = new Set();
// Corre el aviso y compara los mails nuevos: [[destinatario, pedazos de texto que tienen que estar...], ...]
const check = async (name, expected, run) => {
  let detail = "";
  try { await run(); } catch (e) { detail = e.stack; }
  const fresh = (await db.collection("mail").get()).docs.filter((d) => !seen.has(d.id)).map((d) => d.data());
  (await db.collection("mail").get()).docs.forEach((d) => seen.add(d.id));
  const text = (m) => `${m.message.subject} ${m.message.html}`;
  const good = !detail && fresh.length === expected.length && expected.every(([to, ...parts]) => fresh.some((m) => m.to.length === 1 && m.to[0] === `${to}@x.com` && m.toUids[0] === to && parts.every((p) => text(m).includes(p))));
  if (good) return console.log(`bien   ${name}`);
  failed++;
  console.log(`FALLA  ${name}: ${detail || JSON.stringify(fresh.map((m) => [m.to, m.message.subject]))}`);
};
const created = async (fn, path, params, data) => { await set(path, data); await fn.run({ id: `e${Math.random()}`, params, data: await db.doc(path).get() }); };

for (const [uid, firstName] of [["ana", "Ana <b>"], ["vende", "Vera"], ["otro", "Otto"]]) await set(`users/${uid}`, { email: `${uid}@x.com`, firstName, lastName: "Paz" });
await set("vehicles/a1", { userId: "vende", brand: "Fiat", model: "Cronos", price: 100, currency: "USD", likedBy: [] });

let n = 0;
const message = (convId, data) => { const messageId = `m${n++}`; return created(mails.mailOnMessage, `conversations/${convId}/messages/${messageId}`, { convId, messageId }, data); };
await set("conversations/ana_vende_a1", { members: ["ana", "vende"], vehicleId: "a1", vehicleData: { brand: "FALSO" } });
await set("conversations/ana_otro", { members: ["ana", "otro"] });
await check("mensaje sobre un auto", [["vende", "Consulta por Fiat Cronos", "Ana &lt;b&gt; Paz", "Hola &lt;a href=x&gt;"]], () => message("ana_vende_a1", { senderId: "ana", text: "Hola <a href=x>" }));
await check("mensaje sin auto", [["otro", "Nuevo mensaje de Ana"]], () => message("ana_otro", { senderId: "ana", text: "Hola" }));
await check("mensajes automáticos de la oferta y guía: sin mail", [], async () => {
  for (const text of ["Oferta aceptada: USD 90", "Oferta rechazada", "Contraoferta: USD 95", "Contraoferta rechazada"]) await message("ana_vende_a1", { senderId: "ana", text });
  await message("ana_vende_a1", { senderId: "ana", text: "Oferta por Fiat", type: "offer" });
  await message("ana_vende_a1", { senderId: "ana", text: "Te mandé la guía", kind: "transfer_guide" });
});
await check("un mensaje repetido por Firebase sale una sola vez", [["vende"]], async () => {
  const e = { params: { convId: "ana_vende_a1", messageId: "rep" } };
  await set("conversations/ana_vende_a1/messages/rep", { senderId: "ana", text: "Hola" });
  e.data = await db.doc("conversations/ana_vende_a1/messages/rep").get();
  await mails.mailOnMessage.run(e); await mails.mailOnMessage.run(e);
});

const like = (userId, vehicleId) => created(mails.mailOnFavorite, `users/${userId}/favorites/${vehicleId}`, { userId, vehicleId }, { vehicleOwnerId: "otro" });
await check("me gusta: al dueño real, una sola vez", [["vende", "le gustó tu auto", "Fiat Cronos"]], async () => { await like("ana", "a1"); await like("ana", "a1"); });
await check("me gusta a un auto propio: sin mail", [], () => like("vende", "a1"));
await set("vehicles/o1", { userId: "otro", brand: "VW", model: "Gol", likedBy: ["vende"] });
await check("match", [["vende", "nuevo Match con Otto Paz"]], () => like("otro", "a1"));

const offer = { sellerId: "vende", buyerId: "ana", vehicleId: "a1", amount: 90, currency: "USD", status: "pending", vehicleSnapshot: { brand: "FALSO" } };
const notify = (userId, type, offerId = "of1", extra = {}) => { const notificationId = `n${n++}`; return created(mails.mailOnOfferNotification, `users/${userId}/offer_notifications/${notificationId}`, { userId, notificationId }, { type, offerId, amount: 1, title: "FALSO", ...extra }); };
await set("offers/of1", offer);
await check("oferta recibida, con el monto real", [["vende", "ofertó por tu Fiat Cronos", "USD 90"]], () => notify("vende", "offer_received"));
await check("avisos inventados: sin mail", [], async () => {
  await notify("vende", "offer_received"); // repetido
  await notify("otro", "offer_received"); // no es parte
  await notify("ana", "offer_accepted"); // no está aceptada
  await notify("ana", "counter_received");
  await notify("ana", "deal_canceled");
  await notify("ana", "vehicle_sold");
  await notify("vende", "offer_received", "noexiste");
  await notify("vende", "offer_received", "a/b");
  await notify("vende", "cualquiera");
  await set("offers/trucha", { ...offer, sellerId: "otro" }); // el auto no es de ese vendedor
  await notify("otro", "offer_received", "trucha");
});
await set("offers/of1", { ...offer, status: "countered", counterAmount: 95, counterCurrency: "USD" });
await check("contraoferta", [["ana", "contraoferta por Fiat Cronos", "USD 95", "Vera Paz"]], () => notify("ana", "counter_received"));
await set("offers/of1", { ...offer, status: "accepted", counterAmount: 95, counterCurrency: "USD" });
await check("contraoferta aceptada", [["vende", "contraoferta por Fiat Cronos fue aceptada", "USD 95"]], () => notify("vende", "counter_accepted"));
await set("offers/of1", { ...offer, status: "accepted" });
await check("oferta aceptada", [["ana", "oferta por Fiat Cronos fue aceptada", "USD 90"]], () => notify("ana", "offer_accepted"));

const sale = { sellerId: "vende", buyerId: "ana", vehicleId: "a1", confirmedByBuyer: null, soldAt: now };
await set("sales/a1", sale);
await check("auto entregado: que el comprador confirme", [["ana", "Confirmá la recepción de tu Fiat Cronos"]], () => notify("ana", "vehicle_sold"));
const answer = async (change, base = sale) => {
  await set("sales/a1", base); const before = await db.doc("sales/a1").get();
  await set("sales/a1", { ...base, ...change }); const after = await db.doc("sales/a1").get();
  await mails.mailOnSaleAnswer.run({ id: `s/${n++}`, params: { vehicleId: "a1" }, data: { before, after } });
};
await check("el comprador confirma", [["vende", "¡Venta confirmada! Fiat Cronos"]], () => answer({ confirmedByBuyer: true }));
await check("el comprador dice que no lo recibió", [["vende", "no lo recibió"]], () => answer({ confirmedByBuyer: false }));
await check("confirmación automática, calificación y venta de un auto ajeno: sin mail", [], async () => {
  await answer({ confirmedByBuyer: true, confirmedAutomatically: true });
  await answer({ rating: 5 }, { ...sale, confirmedByBuyer: true });
  await answer({ confirmedByBuyer: true }, { ...sale, sellerId: "otro" });
});
await set("offers/of1", { ...offer, status: "withdrawn" });
await check("acuerdo cancelado", [["vende", "fue cancelado"]], () => notify("vende", "deal_canceled"));

const drop = (userId, price) => { const notificationId = `p${n++}`; return created(mails.mailOnPriceDrop, `users/${userId}/price_alert_notifications/${notificationId}`, { userId, notificationId }, { vehicleId: "a1", message: "FALSO", vehicleData: { price } }); };
await set("vehicles/a1/price_alerts/ana", { userId: "ana" });
await check("baja de precio, aunque el aviso llegue antes que el precio", [["ana", "Fiat Cronos", "USD 80", "https://matchcars.app/car/a1"]], async () => {
  const waiting = drop("ana", 80);
  await new Promise((r) => setTimeout(r, 1000));
  await db.doc("vehicles/a1").update({ price: 80 });
  await waiting;
});
await check("baja de precio inventada, o a quien no la pidió: sin mail", [], () => Promise.all([drop("ana", 1), drop("otro", 80)]));
await check("a quien no tiene mail no se le manda", [], async () => { await set("users/ana", { firstName: "Ana" }); await message("ana_vende_a1", { senderId: "vende", text: "Hola" }); });

const all = (await db.collection("mail").get()).docs.map((d) => JSON.stringify(d.data()));
if (all.some((m) => m.includes("FALSO") || m.includes("undefined"))) { failed++; console.log("FALLA  algún mail usa datos escritos por el teléfono, o sale con huecos"); } else console.log("bien   ningún mail usa datos inventados");
console.log(failed ? `\n${failed} fallas` : "\nTodo bien");
process.exit(failed ? 1 : 0);
