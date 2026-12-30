// portal/src/lib/user-email.ts
// El perfil (users/{uid}) lo puede leer cualquiera, así que el mail no va ahí:
// vive solo en Firebase Auth y se lee desde el servidor.
import "server-only";

import { adminAuth } from "@/lib/firebase-admin";

const orNull = <T>(promise: Promise<T>) =>
  promise.catch((e: { code?: string }) => {
    if (e?.code === "auth/user-not-found" || e?.code === "auth/invalid-email") return null;
    throw e;
  });

export async function getUserEmail(uid: string): Promise<string | null> {
  return (await orNull(adminAuth.getUser(uid)))?.email?.toLowerCase() ?? null;
}

export async function getUidByEmail(email: string): Promise<string | null> {
  return (await orNull(adminAuth.getUserByEmail(email)))?.uid ?? null;
}

/** Todos, para el listado de usuarios de administración. */
export async function getAllUserEmails(): Promise<Map<string, string>> {
  const emails = new Map<string, string>();
  let pageToken: string | undefined;
  do {
    const page = await adminAuth.listUsers(1000, pageToken);
    for (const u of page.users) if (u.email) emails.set(u.uid, u.email);
    pageToken = page.pageToken;
  } while (pageToken);
  return emails;
}
