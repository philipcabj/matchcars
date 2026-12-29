// portal/src/app/api/agency/leads/[id]/ml-questions/route.ts
// GET -> preguntas de Mercado Libre de un lead (leads/{id}/mlQuestions, las
//        escribe mlProcessNotification en functions/src/mercadoLibre.ts).
// Responder no pasa por acá: hace falta el token de ML de la agencia, que solo
// tienen las Cloud Functions → el portal llama a la callable mlAnswerQuestion.
import { requireUid } from "@/lib/api-auth";
import { withApiErrors } from "@/lib/api-handler";
import { requireCRMAccess, resolveMembership } from "@/lib/agency-server";
import { adminDb } from "@/lib/firebase-admin";
import type { MlQuestionItem } from "@/lib/leads";
import { AGENCY_ROLE_PERMISSIONS } from "@/lib/plans";
import { hasSection } from "@/lib/sections";

function toIso(ts: unknown): string | null {
  if (ts && typeof ts === "object" && "toDate" in ts) return (ts as { toDate: () => Date }).toDate().toISOString();
  return null;
}

export const GET = withApiErrors(async (request, ctx: RouteContext<"/api/agency/leads/[id]/ml-questions">) => {
  const uid = await requireUid(request);
  const membership = await resolveMembership(uid);
  const { agencyId, role } = membership;
  if (!AGENCY_ROLE_PERMISSIONS[role].manageLeads || !hasSection(membership, "leads")) {
    return Response.json({ error: "Tu rol no tiene permiso para ver los leads." }, { status: 403 });
  }
  await requireCRMAccess(agencyId);

  const { id } = await ctx.params;
  const leadRef = adminDb.doc(`leads/${id}`);
  const lead = (await leadRef.get()).data();
  if (!lead || lead.sellerId !== agencyId) return Response.json({ error: "No encontrado" }, { status: 404 });

  const snap = await leadRef.collection("mlQuestions").get();
  const questions: MlQuestionItem[] = snap.docs
    .map((d) => {
      const q = d.data();
      return {
        id: d.id,
        text: q.text ?? "",
        status: q.status ?? "",
        createdAt: toIso(q.createdAt),
        answerText: q.answerText ?? null,
        answeredAt: toIso(q.answeredAt),
      };
    })
    .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));

  return Response.json({ questions });
});
