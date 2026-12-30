// functions/src/userEmail.ts
// El perfil (users/{uid}) lo puede leer cualquiera, así que el mail no va ahí:
// vive solo en Firebase Auth y se lee desde el servidor.
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import * as admin from "firebase-admin";
import { assertNotBlocked } from "./accountStatus";

export async function userEmail(uid: string): Promise<string | null> {
  try {
    return (await admin.auth().getUser(uid)).email ?? null;
  } catch (e) {
    if ((e as { code?: string }).code === "auth/user-not-found") return null;
    throw e;
  }
}

// Las versiones viejas de la app lo escriben al crear la cuenta: se saca enseguida.
export const hideUserEmail = onDocumentWritten("users/{uid}", async (event) => {
  const after = event.data?.after;
  if (after?.data()?.email === undefined) return;
  await after.ref.update({ email: admin.firestore.FieldValue.delete() });
});

// "Marcar como vendido" en la app: encuentra al comprador por su mail exacto,
// que el vendedor ya conoce. Devuelve solo lo que el perfil muestra igual.
export const findUserByEmail = onCall({ region: "us-central1", cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Tenés que iniciar sesión.");
  await assertNotBlocked(uid);
  const email = String(request.data?.email ?? "").trim().toLowerCase();
  if (!email.includes("@")) return { user: null };
  let found: string;
  try {
    found = (await admin.auth().getUserByEmail(email)).uid;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "auth/user-not-found" || code === "auth/invalid-email") return { user: null };
    throw e;
  }
  const u = (await admin.firestore().doc(`users/${found}`).get()).data();
  if (!u) return { user: null };
  return { user: { id: found, firstName: u.firstName ?? "", lastName: u.lastName ?? "", displayName: u.displayName ?? "", initials: u.initials ?? "", avatarColor: u.avatarColor ?? null, photoURL: u.photoURL ?? null } };
});

// Panel de administración de la app: los mails de estas cuentas.
export const staffUserEmails = onCall({ region: "us-central1", cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Tenés que iniciar sesión.");
  await assertNotBlocked(uid);
  const role = (await admin.firestore().doc(`users/${uid}`).get()).data()?.role;
  if (role !== "admin" && role !== "moderator") throw new HttpsError("permission-denied", "Solo para el equipo de MatchCars.");
  const uids: string[] = Array.isArray(request.data?.uids) ? request.data.uids.filter((id: unknown) => typeof id === "string" && id).slice(0, 5000) : [];
  const emails: Record<string, string> = {};
  for (let i = 0; i < uids.length; i += 100) {
    const { users } = await admin.auth().getUsers(uids.slice(i, i + 100).map((id) => ({ uid: id })));
    for (const u of users) if (u.email) emails[u.uid] = u.email;
  }
  return { emails };
});
