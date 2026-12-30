// Saca el mail de los perfiles públicos (users/{uid}.email). Queda en Firebase Auth, de donde lo lee el servidor.
// Uso: node scripts/hide-user-emails.mjs [--apply]     (sin --apply solo cuenta, no toca nada)
// Correrlo DESPUÉS de publicar functions, portal y web. Solo saca los que coinciden con la cuenta; el resto se informa.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const admin = require("firebase-admin");
admin.initializeApp(process.env.FIRESTORE_EMULATOR_HOST
  ? { projectId: process.env.GCLOUD_PROJECT }
  : { credential: admin.credential.cert(JSON.parse(readFileSync(new URL("../credentials.json", import.meta.url), "utf8"))) });
const db = admin.firestore();

const accounts = new Map();
let pageToken;
do {
  const page = await admin.auth().listUsers(1000, pageToken);
  for (const u of page.users) accounts.set(u.uid, (u.email ?? "").toLowerCase());
  pageToken = page.pageToken;
} while (pageToken);

const profiles = (await db.collection("users").select("email").get()).docs.filter((d) => d.get("email") !== undefined);
const clean = (d) => String(d.get("email") ?? "").trim().toLowerCase();
const same = profiles.filter((d) => !clean(d) || clean(d) === accounts.get(d.id));
console.log({ conMailEnElPerfil: profiles.length, coinciden: same.length, noCoinciden: profiles.length - same.length });

if (process.argv.includes("--apply")) {
  for (let i = 0; i < same.length; i += 400) {
    const batch = db.batch();
    for (const d of same.slice(i, i + 400)) batch.update(d.ref, { email: admin.firestore.FieldValue.delete() });
    await batch.commit();
  }
  console.log(`Listo: ${same.length} perfiles sin mail.`);
}
process.exit(0);
