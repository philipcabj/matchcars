// Prueba firestore.rules (chats, leads y roles) contra el emulador, con los mismos pasos que hace la app.
// Uso: con el emulador de Firestore levantado con estas reglas,  node scripts/test-firestore-rules.mjs [host:puerto]
// En Windows en español, el emulador necesita java -Duser.language=en -Duser.country=US (si no, se cuelga).
import { initializeApp } from "firebase/app";
import { addDoc, arrayUnion, collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs, getFirestore, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, setLogLevel, updateDoc, where } from "firebase/firestore";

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

console.log(failed ? `\n${failed} fallas` : "\nTodo bien");
process.exit(failed ? 1 : 0);
