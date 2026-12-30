import { app } from "@/lib/firebase";
import { getFunctions, httpsCallable } from "firebase/functions";

// Mails de estas cuentas, solo para el equipo (functions/src/userEmail.ts). No están en el perfil porque es público.
export async function staffUserEmails(uids: string[]): Promise<Record<string, string>> {
  if (!uids.length) return {};
  return (await httpsCallable<object, { emails: Record<string, string> }>(getFunctions(app), "staffUserEmails")({ uids })).data.emails;
}
