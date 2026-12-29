// portal/src/app/api/agency/leads/route.ts
// GET  -> lista de leads de la agencia + KPIs (mismo cálculo que dealerStats
//         en app/(screens)/leads.tsx).
// POST -> crea un lead a mano (llamada, local, WhatsApp fuera de la app). Esto
//         no existe en la app hoy: ahí los leads son 100% automáticos (primer
//         mensaje de chat u oferta formal), y el portal no tiene chat, así que
//         sin esto la pantalla de Leads nunca se llenaría sola.
//
// Gap conocido a propósito: acá no se replica la negociación de ofertas
// (aceptar/rechazar/contraofertar) del chat de la app — no aplica a un lead
// manual porque no hay una cuenta de comprador del otro lado con quien
// negociar in-app. Cerrar con precio acordado sí está cubierto para
// cualquier lead (manual u orgánico): ver acción "mark_won" en
// leads/[id]/route.ts, que guarda dealPrice/dealCurrency igual para los dos.
import { requireUid } from "@/lib/api-auth";
import { withApiErrors } from "@/lib/api-handler";
import { logActivity } from "@/lib/activity-log";
import { requireCRMAccess, resolveMembership } from "@/lib/agency-server";
import { adminDb } from "@/lib/firebase-admin";
import { AGENCY_ROLE_PERMISSIONS } from "@/lib/plans";
import { CreateManualLeadInput, MANUAL_CONTACT_SOURCE_LABELS, ManualContactSource, SalesByMonth } from "@/lib/leads";
import { hasSection } from "@/lib/sections";
import { FieldValue } from "firebase-admin/firestore";

const MANUAL_CONTACT_SOURCES = Object.keys(MANUAL_CONTACT_SOURCE_LABELS) as ManualContactSource[];

function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// Últimos 6 meses (incluido el actual), en orden cronológico, arrancando en 0
// para que los meses sin ventas también aparezcan en el gráfico.
function buildSalesByMonth(wonDocs: { wonAt: unknown; dealPrice?: number; dealCurrency?: string }[]): SalesByMonth[] {
  const now = new Date();
  const months: SalesByMonth[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ month: monthKey(d), count: 0, ars: 0, usd: 0 });
  }
  const byMonth = new Map(months.map((m) => [m.month, m]));

  for (const doc of wonDocs) {
    const ts = doc.wonAt as { toDate?: () => Date } | undefined;
    const wonAt = ts?.toDate ? ts.toDate() : null;
    if (!wonAt) continue;
    const bucket = byMonth.get(monthKey(wonAt));
    if (!bucket) continue; // fuera de la ventana de 6 meses
    bucket.count += 1;
    if ((doc.dealCurrency || "ARS") === "USD") bucket.usd += doc.dealPrice || 0;
    else bucket.ars += doc.dealPrice || 0;
  }

  return months;
}

function toIso(ts: unknown): string | null {
  if (ts && typeof ts === "object" && "toDate" in ts) return (ts as { toDate: () => Date }).toDate().toISOString();
  return null;
}

function toDate(ts: unknown): Date | null {
  if (ts && typeof ts === "object" && "toDate" in ts) return (ts as { toDate: () => Date }).toDate();
  return null;
}

// Cuenta docs cuyo `field` (timestamp) cae en el mes de `monthDate` — mismo
// criterio de "mes calendario" que buildSalesByMonth de acá abajo.
function countInMonth(docs: FirebaseFirestore.DocumentData[], field: string, monthDate: Date): number {
  const y = monthDate.getFullYear();
  const m = monthDate.getMonth();
  return docs.filter((d) => {
    const date = toDate(d[field]);
    return date && date.getFullYear() === y && date.getMonth() === m;
  }).length;
}

export const GET = withApiErrors(async (request) => {
  const uid = await requireUid(request);
  const membership = await resolveMembership(uid);
  const { agencyId, role } = membership;
  if (!AGENCY_ROLE_PERMISSIONS[role].manageLeads || !hasSection(membership, "leads")) {
    return Response.json({ error: "Tu rol no tiene permiso para ver los leads." }, { status: 403 });
  }
  await requireCRMAccess(agencyId);

  const snap = await adminDb.collection("leads").where("sellerId", "==", agencyId).get();
  // Los eliminados (soft-delete, ver DELETE en [id]/route.ts) no cuentan acá
  // ni en las estadísticas de abajo — solo quedan accesibles por su URL directa.
  const activeDocs = snap.docs.filter((d) => !d.data().deletedAt);

  const leads = activeDocs
    .map((d) => {
      const data = d.data();
      return {
        id: d.id,
        status: data.status || "new",
        vehicleSnapshot: data.vehicleSnapshot ?? null,
        buyerSnapshot: data.buyerSnapshot ?? null,
        manualContact: data.manualContact ?? null,
        source: data.source ?? null,
        webLead: data.webLead ?? null,
        mercadoLibre: data.mercadoLibre
          ? {
              kind: data.mercadoLibre.kind,
              itemId: data.mercadoLibre.itemId,
              permalink: data.mercadoLibre.permalink ?? null,
              buyerNickname: data.mercadoLibre.buyerNickname ?? null,
              pendingCount: data.mercadoLibre.pendingCount ?? 0,
              oldestPendingAt: toIso(data.mercadoLibre.oldestPendingAt),
              lastChannel: data.mercadoLibre.lastChannel ?? null,
            }
          : null,
        lastMessage: data.lastMessage ?? null,
        lastMessageAt: toIso(data.lastMessageAt),
        unreadCount: data.unreadCount ?? 0,
        dealPrice: data.dealPrice ?? null,
        dealCurrency: data.dealCurrency ?? null,
        createdAt: toIso(data.createdAt),
        assignedTo: data.assignedTo ?? null,
      };
    })
    .sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));

  const total = leads.length;
  const newCount = leads.filter((l) => l.status === "new").length;
  const contactedCount = leads.filter((l) => l.status === "contacted").length;
  const negotiationCount = leads.filter((l) => l.status === "negotiation").length;
  const wonLeads = leads.filter((l) => l.status === "won");
  const wonCount = wonLeads.length;
  const lostCount = leads.filter((l) => l.status === "lost").length;
  const arsTotal = wonLeads.filter((l) => (l.dealCurrency || "ARS") !== "USD").reduce((s, l) => s + (l.dealPrice || 0), 0);
  const usdTotal = wonLeads.filter((l) => l.dealCurrency === "USD").reduce((s, l) => s + (l.dealPrice || 0), 0);
  const mlPendingCount = leads.reduce((s, l) => s + (l.mercadoLibre?.pendingCount ?? 0), 0);
  const conversionRate = total > 0 ? Math.round((wonCount / total) * 100) : 0;

  const allDocsData = activeDocs.map((d) => d.data());
  const wonDocsData = allDocsData.filter((d) => d.status === "won");
  const salesByMonth = buildSalesByMonth(wonDocsData as { wonAt: unknown; dealPrice?: number; dealCurrency?: string }[]);

  const now = new Date();
  const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const leadsThisMonth = countInMonth(allDocsData, "createdAt", thisMonth);
  const leadsLastMonth = countInMonth(allDocsData, "createdAt", lastMonth);
  const salesThisMonth = countInMonth(wonDocsData, "wonAt", thisMonth);
  const salesLastMonth = countInMonth(wonDocsData, "wonAt", lastMonth);

  return Response.json({
    leads,
    stats: {
      total,
      newCount,
      contactedCount,
      negotiationCount,
      wonCount,
      lostCount,
      conversionRate,
      arsTotal,
      usdTotal,
      leadsThisMonth,
      leadsLastMonth,
      salesThisMonth,
      salesLastMonth,
      mlPendingCount,
    },
    salesByMonth,
  });
});

export const POST = withApiErrors(async (request) => {
  const uid = await requireUid(request);
  const membership = await resolveMembership(uid);
  const { agencyId, role } = membership;
  if (!AGENCY_ROLE_PERMISSIONS[role].manageLeads || !hasSection(membership, "leads")) {
    return Response.json({ error: "Tu rol no tiene permiso para gestionar leads." }, { status: 403 });
  }
  await requireCRMAccess(agencyId);

  const body = (await request.json()) as Partial<CreateManualLeadInput>;
  const name = body.name?.trim();
  if (!name) return Response.json({ error: "Falta el nombre del contacto." }, { status: 400 });

  let vehicleSnapshot = null;
  if (body.vehicleId) {
    const vehicleSnap = await adminDb.doc(`vehicles/${body.vehicleId}`).get();
    const vehicleData = vehicleSnap.data();
    if (vehicleSnap.exists && vehicleData?.userId === agencyId) {
      vehicleSnapshot = {
        brand: vehicleData.brand ?? null,
        model: vehicleData.model ?? null,
        year: vehicleData.year ?? null,
        price: vehicleData.price ?? null,
        currency: vehicleData.currency ?? null,
        coverUrl: vehicleData.images?.cover ?? null,
      };
    }
  }

  const contactSource: ManualContactSource = MANUAL_CONTACT_SOURCES.includes(body.contactSource as ManualContactSource)
    ? (body.contactSource as ManualContactSource)
    : "other";

  const leadData = {
    sellerId: agencyId,
    buyerId: "",
    vehicleId: body.vehicleId || null,
    conversationId: "",
    status: "new",
    source: contactSource,
    // Quien carga el lead manual es, en la enorme mayoría de los casos,
    // quien lo está llevando (recibió el WhatsApp/llamada) — sin esto,
    // los leads manuales quedaban sin vendedor asignado salvo que alguien
    // lo hiciera a mano, y mark_vehicle_sold no calcula comisión sin
    // assignedTo (ver leads/[id]/route.ts). Sigue siendo reasignable desde
    // el selector "Asignado a" en la ficha del lead.
    assignedTo: uid,
    manualContact: {
      name,
      phone: body.phone?.trim() || null,
      email: body.email?.trim() || null,
      instagramHandle: body.instagramHandle?.trim() || null,
      notes: body.notes?.trim() || null,
      contactSource,
    },
    vehicleSnapshot,
    unreadCount: 0,
    messageCount: 0,
    createdBy: uid,
    createdAt: FieldValue.serverTimestamp(),
    lastMessageAt: FieldValue.serverTimestamp(),
  };

  const docRef = await adminDb.collection("leads").add(leadData);

  const carLabel = vehicleSnapshot ? `${vehicleSnapshot.brand ?? ""} ${vehicleSnapshot.model ?? ""}`.trim() : "";
  await logActivity({
    agencyId,
    actorUid: uid,
    entityType: "lead",
    entityId: docRef.id,
    summary: `Cargó un lead manual (${MANUAL_CONTACT_SOURCE_LABELS[contactSource]})${carLabel ? ` — ${carLabel}` : " — consulta general"}`,
  });

  return Response.json({ id: docRef.id }, { status: 201 });
});
