import * as admin from "firebase-admin";
import { HttpsError } from "firebase-functions/v2/https";

/** Corta si alguna de estas cuentas está bloqueada por la administración. Mismo criterio que isActive() en firestore.rules. */
export async function assertNotBlocked(...uids: string[]): Promise<void> {
  const db = admin.firestore();
  const snaps = await db.getAll(...[...new Set(uids)].map((uid) => db.doc(`users/${uid}`)));
  if (snaps.some((s) => s.data()?.isBlocked === true && s.data()?.role !== "admin")) {
    throw new HttpsError("permission-denied", "Esta cuenta está suspendida. Escribinos a matchcarsinfo@gmail.com.");
  }
}
