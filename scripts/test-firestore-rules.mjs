// Prueba firestore.rules (chats, leads, roles, bloqueos, autos y perfiles ajenos, mails) contra el emulador, con los mismos pasos que hace la app.
// Uso: con el emulador de Firestore levantado con estas reglas,  node scripts/test-firestore-rules.mjs [host:puerto]
// En Windows en español, el emulador necesita java -Duser.language=en -Duser.country=US (si no, se cuelga).
import { initializeApp } from "firebase/app";
import { addDoc, arrayRemove, arrayUnion, collection, connectFirestoreEmulator, deleteDoc, deleteField, doc, getDoc, getDocs, getFirestore, increment, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp, setDoc, setLogLevel, updateDoc, where } from "firebase/firestore";

const [host, port] = (process.argv[2] || "127.0.0.1:8080").split(":");
const projectId = `demo-reglas-${Date.now()}`;
setLogLevel("silent");
const as = (uid) => {
  const db = getFirestore(initializeApp({ projectId, apiKey: "x" }, uid));
  connectFirestoreEmulator(db, host, Number(port), { mockUserToken: { sub: uid } });
  return db;
};
const ana = as("ana"), beto = as("beto"), intruso = as("intruso"), nora = as("nora");
const anon = getFirestore(initializeApp({ projectId, apiKey: "x" }, "anon"));
connectFirestoreEmulator(anon, host, Number(port));

// Escribe salteando las reglas (como el portal), para datos viejos.
const seed = async (path, fields) => {
  const res = await fetch(`http://${host}:${port}/v1/projects/${projectId}/databases/(default)/documents/${path}`, { method: "PATCH", headers: { Authorization: "Bearer owner", "Content-Type": "application/json" }, body: JSON.stringify({ fields }) });
  if (!res.ok) throw new Error(await res.text());
};
const str = (v) => ({ stringValue: v });
const list = (...v) => ({ arrayValue: { values: v.map(str) } });

let failed = 0;
const check = async (name, expected, fn) => {
  let result = "ok", detail = "";
  try { await fn(); } catch (e) { result = e.code === "permission-denied" ? "denied" : "error"; detail = e.message; }
  if (result !== expected) { failed++; console.log(`FALLA  ${name}: esperaba ${expected}, dio ${result} ${detail}`); } else console.log(`bien   ${name}`);
};
const ok = (n, f) => check(n, "ok", f);
const no = (n, f) => check(n, "denied", f);

const C = "ana_beto_auto1";
const L = "beto_ana_auto1";
const conv = (db, id = C) => doc(db, "conversations", id);
const msgs = (db, id = C) => collection(db, "conversations", id, "messages");

// Ana abre un chat nuevo: la app consulta y escucha antes de que exista.
let heard = 0, listenError = null;
await ok("consultar un chat que todavía no existe", () => getDoc(conv(ana)));
const stop = onSnapshot(query(msgs(ana), orderBy("createdAt", "asc")), (s) => { heard = s.size; }, (e) => { listenError = e.code; });
const stopConv = onSnapshot(conv(ana), () => {}, (e) => { listenError = e.code; });
await no("un intruso consulta ese chat antes de que exista", () => getDoc(conv(intruso)));
await no("un intruso crea el chat de otros", () => setDoc(conv(intruso), { members: ["ana", "beto", "intruso"] }));
await no("crear un chat metiendo a un tercero", () => setDoc(conv(ana), { members: ["ana", "beto", "intruso"] }));
await ok("crear el chat", () => setDoc(conv(ana), { members: ["ana", "beto"], createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
await ok("mandar un mensaje", () => addDoc(msgs(ana), { senderId: "ana", text: "Hola", createdAt: serverTimestamp() }));
await ok("actualizar la charla", () => updateDoc(conv(ana), { lastMessage: "Hola", lastSenderId: "ana", updatedAt: serverTimestamp(), readBy: ["ana"], deletedBy: [], "lastSeen.ana": serverTimestamp() }));
await new Promise((r) => setTimeout(r, 800));
await ok("la pantalla abierta recibe el mensaje sin errores", async () => { if (heard !== 1 || listenError) throw new Error(`${heard} mensajes, error ${listenError}`); });
stop(); stopConv();

// Beto la ve y contesta.
await ok("listar mis charlas", async () => { const s = await getDocs(query(collection(beto, "conversations"), where("members", "array-contains", "beto"), limit(50))); if (s.size !== 1) throw new Error(String(s.size)); });
await ok("listar mis charlas por fecha (app publicada)", () => getDocs(query(collection(beto, "conversations"), where("members", "array-contains", "beto"), orderBy("updatedAt", "desc"))));
await ok("leer los mensajes", () => getDocs(msgs(beto)));
await ok("marcar leído, escribiendo y miembros (app publicada)", () => updateDoc(conv(beto), { members: ["ana", "beto"], readBy: arrayUnion("beto"), typing: { beto: { seconds: 1 } }, vehicleData: { id: "auto1" } }));
await ok("ocultar la charla", () => updateDoc(conv(beto), { deletedBy: arrayUnion("beto") }));
await ok("mandar la guía", () => addDoc(msgs(beto), { senderId: "beto", text: "Guía", kind: "transfer_guide", guide: { price: 1 }, createdAt: serverTimestamp() }));

// Lo que hoy se podía y ya no.
for (const [who, db] of [["intruso", intruso], ["sin cuenta", anon]]) {
  await no(`${who}: leer la charla`, () => getDoc(conv(db)));
  await no(`${who}: leer los mensajes`, () => getDocs(msgs(db)));
  await no(`${who}: listar todas las charlas`, () => getDocs(collection(db, "conversations")));
  await no(`${who}: listar las charlas de Ana`, () => getDocs(query(collection(db, "conversations"), where("members", "array-contains", "ana"))));
  await no(`${who}: meterse en la charla`, () => updateDoc(conv(db), { members: ["ana", "beto", "intruso"] }));
  await no(`${who}: escribir en la charla`, () => addDoc(msgs(db), { senderId: "intruso", text: "x" }));
}
await no("hacerse pasar por el otro", () => addDoc(msgs(ana), { senderId: "beto", text: "x", createdAt: serverTimestamp() }));
await no("sumar a un tercero", () => updateDoc(conv(ana), { members: ["ana", "beto", "intruso"] }));
await no("sacar al otro y borrar", () => deleteDoc(conv(ana)));

// Charla general (sin auto) y charla vieja con un id que no sigue el formato.
await ok("charla general", () => setDoc(conv(ana, "ana_nora"), { members: ["ana", "nora"] }));
await seed("conversations/vieja123", { members: list("ana", "nora") });
await ok("charla vieja: leer y escribir", async () => { await getDoc(conv(nora, "vieja123")); await getDocs(msgs(nora, "vieja123")); await addDoc(msgs(nora, "vieja123"), { senderId: "nora", text: "x" }); await updateDoc(conv(nora, "vieja123"), { lastMessage: "x" }); });
await no("charla vieja: intruso", () => getDocs(msgs(intruso, "vieja123")));

// Leads: Beto vende, Ana compra.
const lead = (db, id = L) => doc(db, "leads", id);
await ok("consultar un lead que no existe", () => getDoc(lead(ana)));
await no("crear un lead ajeno", () => setDoc(lead(intruso), { sellerId: "beto", buyerId: "ana", vehicleId: "auto1" }));
await ok("crear el lead", () => setDoc(lead(ana), { sellerId: "beto", buyerId: "ana", vehicleId: "auto1", conversationId: C, status: "new", lastMessage: "Hola" }));
await ok("el vendedor lista sus leads", async () => { const s = await getDocs(query(collection(beto, "leads"), where("sellerId", "==", "beto"))); if (s.size !== 1) throw new Error(String(s.size)); });
await ok("el vendedor lo marca leído y contactado", () => updateDoc(lead(beto), { unreadCount: 0, status: "contacted" }));
await ok("el comprador retira la oferta", () => updateDoc(lead(ana), { "offer.status": "withdrawn" }));
await no("cambiar el vendedor de un lead", () => updateDoc(lead(ana), { sellerId: "intruso" }));
await no("intruso: leer un lead", () => getDoc(lead(intruso)));
await no("intruso: listar leads", () => getDocs(query(collection(intruso, "leads"), where("sellerId", "==", "beto"))));
await no("intruso: modificar un lead", () => updateDoc(lead(intruso), { status: "lost" }));
await seed("leads/manual1", { sellerId: str("beto"), buyerId: { nullValue: null }, status: str("new") });
await ok("lead cargado a mano en el portal: el vendedor lo ve y lo cambia", async () => { await getDoc(lead(beto, "manual1")); await updateDoc(lead(beto, "manual1"), { status: "lost" }); });
await no("lead cargado a mano: intruso", () => getDoc(lead(intruso, "manual1")));

// Usuarios: nadie se pone un rol a sí mismo; solo un admin lo cambia.
const user = (db, id) => doc(db, "users", id);
const jefe = as("jefe"), mod = as("mod"), nuevo = as("nuevo"), viejo = as("viejo"), trucho = as("trucho");
const person = (role) => ({ email: str("x@x.com"), firstName: str("X"), lastName: str("Y"), plan: str("free"), ...(role && { role: str(role) }) });
await seed("users/jefe", person("admin"));
await seed("users/mod", person("moderator"));
await seed("users/viejo", person());
await no("crear la cuenta ya como admin", () => setDoc(user(trucho, "trucho"), { role: "admin" }));
await no("crear la cuenta ya como moderador", () => setDoc(user(trucho, "trucho"), { role: "moderator" }));
await no("crear la cuenta de otro", () => setDoc(user(trucho, "otro"), { role: "user" }));
await ok("registrarse", () => setDoc(user(nuevo, "nuevo"), { id: "nuevo", firstName: "N", lastName: "V", email: "n@x.com", role: "user", plan: "free", acceptedTerms: false, createdAt: serverTimestamp() }));
await ok("aceptar los términos y editar el perfil", async () => { await setDoc(user(nuevo, "nuevo"), { acceptedTerms: true }, { merge: true }); await updateDoc(user(nuevo, "nuevo"), { firstName: "Nue", city: "Rosario", phone: "1" }); });
for (const role of ["admin", "moderator"]) await no(`ponerse ${role}`, () => updateDoc(user(nuevo, "nuevo"), { role }));
await no("ponerse admin pisando el documento entero", () => setDoc(user(nuevo, "nuevo"), { role: "admin" }));
await no("ponerse admin junto con otro cambio", () => updateDoc(user(nuevo, "nuevo"), { firstName: "N", role: "admin" }));
await ok("cuenta vieja sin rol: editar el perfil", () => updateDoc(user(viejo, "viejo"), { city: "Salta" }));
await no("cuenta vieja sin rol: ponerse admin", () => updateDoc(user(viejo, "viejo"), { role: "admin" }));
await no("un moderador se asciende", () => updateDoc(user(mod, "mod"), { role: "admin" }));
await no("un moderador asciende a otro", () => updateDoc(user(mod, "nuevo"), { role: "moderator" }));
await ok("un moderador bloquea una cuenta", () => updateDoc(user(mod, "viejo"), { isBlocked: true }));
await ok("un admin edita su perfil", () => updateDoc(user(jefe, "jefe"), { city: "CABA" }));
await ok("un admin cambia rol y plan", async () => { await updateDoc(user(jefe, "nuevo"), { role: "moderator", plan: "pro_dealer" }); await updateDoc(user(jefe, "nuevo"), { role: "user" }); });
await ok("una calificación ajena suma puntaje", () => updateDoc(user(ana, "nuevo"), { ratingSum: 5, ratingCount: 1 }));
await no("cambiarle el rol a otro", () => updateDoc(user(ana, "nuevo"), { role: "admin" }));
await ok("favoritos y bloqueados propios", async () => { for (const s of ["favorites", "blocked"]) { await setDoc(doc(nuevo, "users", "nuevo", s, "a"), { x: 1 }); await getDocs(collection(nuevo, "users", "nuevo", s)); await deleteDoc(doc(nuevo, "users", "nuevo", s, "a")); } });
await no("ver los favoritos de otro", () => getDocs(collection(ana, "users", "nuevo", "favorites")));
await ok("avisarle una oferta a otro", () => addDoc(collection(ana, "users", "nuevo", "offer_notifications"), { x: 1 }));
await ok("un moderador deja un aviso del sistema", () => addDoc(collection(mod, "users", "nuevo", "system_notifications"), { x: 1 }));
await ok("borrar la cuenta", () => deleteDoc(user(nuevo, "nuevo")));
await no("volver a crearla como admin", () => setDoc(user(nuevo, "nuevo"), { role: "admin" }));

// Cuentas bloqueadas por la administración.
const malo = as("malo");
const auto = (db, id) => doc(db, "vehicles", id);
const escribir = {
  "publicar un auto": () => setDoc(auto(malo, "malo2"), { userId: "malo", status: "available", published: true }),
  "volver a publicar el suyo": () => updateDoc(auto(malo, "malo1"), { status: "available", published: true }),
  "publicarlo sin tocar el estado": () => updateDoc(auto(malo, "malo1"), { published: true }),
  "abrir un chat": () => setDoc(conv(malo, "ana_malo"), { members: ["ana", "malo"] }, { merge: true }),
  "mandar un mensaje": () => addDoc(msgs(malo, "malo_nora"), { senderId: "malo", text: "x" }),
  "hacer una oferta": () => addDoc(collection(malo, "offers"), { buyerId: "malo", sellerId: "ana" }),
  "contestar una oferta": () => updateDoc(doc(malo, "offers", "of1"), { status: "accepted" }),
  "crear un lead": () => setDoc(lead(malo, "ana_malo_a1"), { sellerId: "ana", buyerId: "malo", vehicleId: "a1" }),
  "dejar una reseña": () => addDoc(collection(malo, "reviews"), { reviewerId: "malo", sellerId: "ana" }),
  "mandar un mail": () => addDoc(collection(malo, "mail"), { to: ["matchcarsinfo@gmail.com"], message: { subject: "x", html: "x" } }),
  "avisarle a otro": () => addDoc(collection(malo, "users", "ana", "offer_notifications"), { x: 1 }),
};
const armar = async (blocked, role) => {
  await seed("users/malo", { ...person(role), isBlocked: { booleanValue: blocked } });
  await seed("vehicles/malo1", { userId: str("malo"), status: str("blocked"), published: { booleanValue: false }, price: { integerValue: 1 }, currency: str("ARS") });
  await seed("offers/of1", { sellerId: str("malo"), buyerId: str("ana"), status: str("pending") });
};
await seed("conversations/malo_nora", { members: list("malo", "nora") });
await armar(true, "user");
for (const [n, f] of Object.entries(escribir)) await no(`bloqueado: ${n}`, f);
await ok("bloqueado: lee su perfil y sus chats", async () => { await getDoc(user(malo, "malo")); await getDocs(msgs(malo, "malo_nora")); });
await no("bloqueado: desbloquearse", () => updateDoc(user(malo, "malo"), { isBlocked: false }));
await no("bloqueado: quitarse el campo pisando el perfil", () => setDoc(user(malo, "malo"), { role: "user" }));
await no("bloqueado: borrar el perfil para crearlo de nuevo", () => deleteDoc(user(malo, "malo")));
await no("un usuario común bloquea a otro", () => updateDoc(user(ana, "malo"), { isBlocked: false }));
await ok("un moderador lo desbloquea", () => updateDoc(user(mod, "malo"), { isBlocked: false, blockedAt: null }));
await armar(false, "user");
for (const [n, f] of Object.entries(escribir)) await ok(`desbloqueado: ${n}`, f);
await armar(true, "moderator");
await no("moderador bloqueado: bloquear a otro", () => updateDoc(user(malo, "viejo"), { isBlocked: true }));
await no("moderador bloqueado: desbloquearse", () => updateDoc(user(malo, "malo"), { isBlocked: false }));
await armar(true, "admin");
await ok("a un admin el bloqueo no lo deja afuera", () => updateDoc(user(malo, "malo"), { isBlocked: false }));

// Autos y perfiles ajenos: solo contadores, el propio me gusta y la reputación.
const int = (v) => ({ integerValue: v }), bool = (v) => ({ booleanValue: v }), ago = (d) => ({ timestampValue: new Date(Date.now() - d * 864e5).toISOString() });
const car = (extra) => ({ userId: str("vende"), status: str("available"), published: bool(true), price: int(100), currency: str("ARS"), description: str("ok"), views: int(4), likedBy: list("nora"), likesCount: int(1), ...extra });
const sale = { sellerId: str("vende"), buyerId: str("ana"), vehicleId: str("r1") };
await seed("users/vende", { ...person("user"), plan: str("pro_monthly"), sellerRating: { doubleValue: 4.5 }, sellerReviewCount: int(2) });
await seed("vehicles/c1", car());
await seed("vehicles/c2", { userId: str("vende"), status: str("available"), price: int(1), currency: str("ARS") }); // viejo, sin contadores
const vende = as("vende");
await ok("contar una visita", () => updateDoc(auto(ana, "c1"), { views: increment(1) }));
await ok("contar una visita en un auto viejo sin contador", () => updateDoc(auto(ana, "c2"), { views: increment(1) }));
await ok("me gusta y sacarlo", async () => { await updateDoc(auto(ana, "c1"), { likedBy: arrayUnion("ana"), likesCount: increment(1) }); await updateDoc(auto(ana, "c1"), { likedBy: arrayRemove("ana"), likesCount: increment(-1) }); });
await ok("me gusta en un auto viejo sin lista", () => updateDoc(auto(ana, "c2"), { likedBy: arrayUnion("ana"), likesCount: increment(1) }));
await ok("solo la lista (plan B de la app)", async () => { await updateDoc(auto(ana, "c1"), { likedBy: arrayUnion("ana") }); await updateDoc(auto(ana, "c1"), { likedBy: arrayRemove("ana") }); });
await ok("contar una oferta", () => updateDoc(auto(ana, "c1"), { offerCount: increment(1) }));
await ok("copiar los datos del vendedor", () => updateDoc(auto(ana, "c1"), { sellerRating: 4.5, sellerReviewCount: 2, sellerTrustLevel: "new", userPlan: "pro_monthly" }));
for (const [n, d] of Object.entries({
  "la descripción": { description: "x" }, "las fotos": { coverImage: "x" }, "si está publicado": { published: false }, "el teléfono": { phone: "1" },
  "el precio": { price: 1 }, "el dueño": { userId: "ana" }, "el estado": { status: "sold" }, "inflar visitas": { views: 9999 }, "bajar visitas a cero": { views: 0 },
  "borrar me gusta de otros": { likedBy: [] }, "poner me gusta por otro": { likedBy: ["nora", "beto"] }, "inventar la calificación": { sellerRating: 1 },
  "inventar el plan": { userPlan: "pro_dealer" }, "destacarlo": { isFeatured: true }, "visita con otra cosa colada": { views: 6, description: "x" },
})) await no(`auto ajeno, cambiar ${n}`, () => updateDoc(auto(ana, "c1"), d));
await seed("offers/inventada", { sellerId: str("ana"), buyerId: str("ana"), vehicleId: str("c1"), status: str("accepted") });
await no("vender un auto ajeno con una oferta inventada", () => updateDoc(auto(ana, "c1"), { status: "sold", soldViaOfferId: "inventada" }));
await ok("el dueño edita, vende y vuelve a publicar", async () => { await updateDoc(auto(vende, "c1"), { description: "y", price: 90, published: false }); await updateDoc(auto(vende, "c1"), { status: "sold", published: false, soldViaOfferId: "o" }); await updateDoc(auto(vende, "c1"), { status: "available", published: true, soldViaOfferId: deleteField() }); });
await ok("un moderador rechaza un auto", () => updateDoc(auto(mod, "c1"), { status: "rejected", published: false }));
await seed("vehicles/d1", car({ isFeatured: bool(true), featuredAt: ago(8) }));
await seed("vehicles/d2", car({ isFeatured: bool(true), featuredAt: ago(2) }));
await ok("vencer un destacado de 8 días", () => updateDoc(auto(ana, "d1"), { isFeatured: false }));
await no("sacarle un destacado vigente a otro", () => updateDoc(auto(ana, "d2"), { isFeatured: false }));
const reservar = async () => { await seed("vehicles/r1", car({ status: str("reserved"), published: bool(false) })); await seed("sales/r1", sale); };
const cerrar = (db, v, s) => runTransaction(db, async (t) => { t.update(auto(db, "r1"), v); t.update(doc(db, "sales", "r1"), s); });
await reservar();
await no("confirmar una compra ajena", () => cerrar(beto, { status: "sold" }, { confirmedByBuyer: true }));
await no("el comprador cambia algo más al confirmar", () => cerrar(ana, { status: "sold", description: "x" }, { confirmedByBuyer: true }));
await ok("el comprador confirma que lo recibió", () => cerrar(ana, { status: "sold" }, { confirmedByBuyer: true }));
await reservar();
await ok("el comprador avisa que no lo recibió", () => cerrar(ana, { status: "available", published: true }, { confirmedByBuyer: false }));
await ok("calificar al vendedor", async () => { await updateDoc(user(ana, "vende"), { sellerRating: 4, sellerReviewCount: 3 }); await updateDoc(auto(ana, "d2"), { sellerRating: 4, sellerReviewCount: 3 }); });
await seed("users/beto2", person("user"));
await ok("perfil sin calificaciones (app publicada)", () => updateDoc(user(ana, "beto2"), { sellerRating: null, sellerReviewCount: 0 }));
await ok("sumar un reporte a una persona", () => updateDoc(user(ana, "vende"), { flags: increment(1) }));
for (const [n, d] of Object.entries({ "el teléfono": { phone: "1" }, "la foto": { photoURL: "x" }, "el mail": { email: "x" }, "la verificación": { kycStatus: "verified" }, "el plan": { plan: "free" }, "una calificación imposible": { sellerRating: 99 }, "muchos reportes juntos": { flags: 500 } })) await no(`perfil ajeno, cambiar ${n}`, () => updateDoc(user(ana, "vende"), d));

// Mails: desde la app, un usuario solo le puede escribir a MatchCars.
await seed("config/notifications", { adminEmails: list("aviso@matchcars.app") });
const mail = (to, extra = {}) => ({ to: [to], from: "MatchCars <noreply@matchcars.app>", message: { subject: "x", html: "x" }, createdAt: new Date(), ...extra });
const mandar = (db, m) => addDoc(collection(db, "mail"), m);
const NOS = "matchcarsinfo@gmail.com";
await ok("consultar por un plan", () => mandar(ana, mail(NOS, { message: { subject: "x", text: "x", html: "x" }, metadata: { userId: "ana" } })));
await ok("avisar una publicación nueva o un reporte", () => mandar(ana, mail("aviso@matchcars.app")));
await ok("un moderador avisa que aprobó un auto", () => mandar(mod, mail("ana@x.com", { toUids: ["ana"] })));
await no("sin cuenta, mandar un mail", () => mandar(anon, mail(NOS)));
for (const [n, m] of Object.entries({
  "a otra persona": mail("ana@x.com", { toUids: ["ana"] }), "a varios": { ...mail(NOS), to: [NOS, "ana@x.com"] }, "con copia": mail(NOS, { cc: ["ana@x.com"] }), "con copia oculta": mail(NOS, { bcc: "ana@x.com" }),
  "por uid": mail(NOS, { toUids: ["ana"] }), "con direcciones pegadas": mail(NOS + ",ana@x.com"), "como texto suelto": { ...mail(NOS), to: NOS + ",ana@x.com" }, "con adjuntos": mail(NOS, { message: { subject: "x", html: "x", attachments: [] } }),
})) await no(`mandar un mail ${n}`, () => mandar(beto, m));
await seed("mail/m1", { to: list("ana@x.com"), toUids: list("ana") });
await ok("leer un mail propio", () => getDoc(doc(ana, "mail", "m1")));
await no("leer un mail ajeno", () => getDoc(doc(beto, "mail", "m1")));
await no("reenviar a otro un mail recibido", () => updateDoc(doc(ana, "mail", "m1"), { to: ["beto@x.com"], "delivery.state": "RETRY" }));

console.log(failed ? `\n${failed} fallas` : "\nTodo bien");
process.exit(failed ? 1 : 0);
