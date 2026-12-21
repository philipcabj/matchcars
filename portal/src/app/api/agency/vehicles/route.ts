// portal/src/app/api/agency/vehicles/route.ts
// GET  -> lista los vehículos del usuario autenticado (cualquier estado).
// POST -> alta de un vehículo nuevo. Reemplaza la escritura directa a Firestore
//         que hacía WebDealerAddCarForm.tsx: ahora la valida el backend.
//
// Nota: el límite de autos por plan también lo sigue aplicando la Cloud Function
// enforceVehicleLimit (functions/src/index.ts, sin tocar) como red de seguridad
// final — acá lo chequeamos antes para poder devolver un error claro y
// sincrónico en vez de que el auto se cree y quede marcado "rejected_limit".
import { requireUid } from "@/lib/api-auth";
import { withApiErrors } from "@/lib/api-handler";
import { resolveMembership } from "@/lib/agency-server";
import { adminDb } from "@/lib/firebase-admin";
import { hasSection } from "@/lib/sections";
import { VehicleFormValues } from "@/lib/vehicle";
import { assertCapacity, createAgencyVehicle, loadVehicleCreateContext, VehicleCreateError } from "@/lib/vehicle-create";

export const GET = withApiErrors(async (request) => {
  const uid = await requireUid(request);
  const membership = await resolveMembership(uid);
  const { agencyId } = membership;
  // Lo usan tanto Stock como la pestaña "Por auto" de Costos — alcanza con
  // tener acceso a cualquiera de las dos secciones.
  if (!hasSection(membership, "stock") && !hasSection(membership, "costos")) {
    return Response.json({ error: "No tenés acceso a esta sección." }, { status: 403 });
  }
  const snap = await adminDb.collection("vehicles").where("userId", "==", agencyId).get();
  const vehicles = snap.docs
    .map((d) => {
      const data = d.data();
      const margin = typeof data.purchasePrice === "number" ? (data.price ?? 0) - data.purchasePrice - (data.expensesTotal || 0) : null;
      return {
        id: d.id,
        brand: data.brand ?? null,
        model: data.model ?? null,
        version: data.version ?? null,
        licensePlate: data.licensePlate ?? null,
        year: data.year ?? null,
        price: data.price ?? null,
        currency: data.currency ?? null,
        km: data.km ?? null,
        status: data.status ?? "available",
        published: data.published === true,
        coverImage: data.images?.cover ?? data.coverImage ?? null,
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : null,
        publicationCode: typeof data.publicationCode === "number" ? data.publicationCode : null,
        margin,
        purchasePrice: typeof data.purchasePrice === "number" ? data.purchasePrice : null,
        purchasePriceOriginal: typeof data.purchasePriceOriginal === "number" ? data.purchasePriceOriginal : null,
        purchasePriceOriginalCurrency: data.purchasePriceOriginalCurrency ?? null,
        expensesTotal: data.expensesTotal || 0,
        mlItemId: data.mercadoLibre?.itemId ?? null,
      };
    })
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));

  return Response.json({ vehicles });
});

export const POST = withApiErrors(async (request) => {
  const uid = await requireUid(request);
  try {
    const ctx = await loadVehicleCreateContext(uid);
    assertCapacity(ctx, 1);
    const body = (await request.json()) as Partial<VehicleFormValues>;
    const id = await createAgencyVehicle(ctx, body);
    return Response.json({ id }, { status: 201 });
  } catch (e) {
    if (e instanceof VehicleCreateError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
});
