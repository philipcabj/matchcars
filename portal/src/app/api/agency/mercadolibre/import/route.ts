// portal/src/app/api/agency/mercadolibre/import/route.ts
// POST -> importa autos de Mercado Libre al stock de la agencia.
//
// El cliente solo manda qué avisos importar (ids) y lo que la agencia completó
// a mano (carrocería, patente). Los datos del auto salen de
// mlAccounts/{agencyId}/items/{itemId}, la copia que escribe la Cloud Function
// mlListItems al leer la cuenta de ML conectada (functions/src/mercadoLibre.ts)
// — así nadie puede importar un aviso inventado o de otra cuenta.
//
// Cada auto se crea con las mismas reglas que el formulario (lib/vehicle-create):
// entra "En revisión", cuenta para el límite del plan, pasa por el análisis de
// riesgo. Las fotos quedan apuntando a ML hasta que mlCopyVehicleImages las
// copia a nuestro Storage (mercadoLibre.imagesPending).
import { requireUid } from "@/lib/api-auth";
import { withApiErrors } from "@/lib/api-handler";
import { adminDb } from "@/lib/firebase-admin";
import { PROVINCES } from "@/lib/locations";
import { BODY_TYPE_OPTIONS } from "@/lib/vehicle";
import {
  assertCapacity,
  createAgencyVehicle,
  loadVehicleCreateContext,
  VehicleCreateError,
} from "@/lib/vehicle-create";

const MAX_PER_REQUEST = 50;
const MAX_GALLERY = 24; // + portada = 25, igual que el máximo de ML

interface ImportRequestItem {
  itemId: string;
  bodyType?: string;
  licensePlate?: string;
}

interface MlDraft {
  mlItemId: string;
  mlStatus: string | null;
  mlPermalink: string | null;
  mlListingType: string | null;
  brand: string | null;
  model: string | null;
  version: string | null;
  year: number | null;
  km: number | null;
  price: number;
  currency: "ARS" | "USD";
  fuelType: string | null;
  gearbox: string | null;
  bodyType: string | null;
  licensePlate: string | null;
  province: string | null;
  city: string | null;
  pictures: string[];
  description: string | null;
  toggles: Record<string, boolean>;
}

export const POST = withApiErrors(async (request) => {
  const uid = await requireUid(request);
  const body = (await request.json()) as { items?: ImportRequestItem[] };
  const requested = (body.items ?? []).filter((i) => typeof i?.itemId === "string" && /^MLA\d+$/.test(i.itemId));
  if (!requested.length) return Response.json({ error: "No elegiste ningún auto." }, { status: 400 });
  if (requested.length > MAX_PER_REQUEST) {
    return Response.json({ error: `Podés importar hasta ${MAX_PER_REQUEST} autos por vez.` }, { status: 400 });
  }

  try {
    const ctx = await loadVehicleCreateContext(uid);
    const { agencyId, userData } = ctx;

    // Avisos que ya están en MatchCars (sin contar los borrados): no se duplican.
    const own = await adminDb.collection("vehicles").where("userId", "==", agencyId).get();
    const alreadyImported = new Set(
      own.docs.filter((d) => d.data().mercadoLibre?.itemId && d.data().status !== "deleted").map((d) => d.data().mercadoLibre.itemId as string)
    );

    const unique = [...new Map(requested.map((r) => [r.itemId, r])).values()].filter((r) => !alreadyImported.has(r.itemId));
    if (!unique.length) return Response.json({ results: [], message: "Esos autos ya estaban importados." });

    // Todo el lote tiene que entrar en el plan; si no, no se importa ninguno
    // (más claro que importar la mitad y que la agencia adivine cuáles).
    assertCapacity(ctx, unique.length);

    const draftSnaps = await adminDb.getAll(...unique.map((r) => adminDb.doc(`mlAccounts/${agencyId}/items/${r.itemId}`)));

    const results: { itemId: string; vehicleId?: string; error?: string }[] = [];
    for (let i = 0; i < unique.length; i++) {
      const req = unique[i];
      const snap = draftSnaps[i];
      if (!snap.exists) {
        results.push({ itemId: req.itemId, error: "No encontramos ese aviso. Volvé a leer tus publicaciones." });
        continue;
      }
      const d = snap.data() as MlDraft;

      const bodyType = (BODY_TYPE_OPTIONS as readonly string[]).includes(req.bodyType ?? "") ? req.bodyType! : d.bodyType;
      if (!bodyType) {
        results.push({ itemId: req.itemId, error: "Falta la carrocería." });
        continue;
      }
      if (!d.pictures?.length) {
        results.push({ itemId: req.itemId, error: "El aviso no tiene fotos." });
        continue;
      }
      // La ubicación de ML no siempre coincide con nuestra lista de provincias
      // (ML parte Buenos Aires en zonas): si no coincide, la de la agencia.
      const provinceOk = !!d.province && PROVINCES.includes(d.province);
      const province = provinceOk ? d.province! : userData.province || null;
      const city = provinceOk && d.city ? d.city : userData.city || d.city || null;

      try {
        const vehicleId = await createAgencyVehicle(
          ctx,
          {
            brand: d.brand ?? "",
            model: d.model ?? "",
            version: d.version ?? "",
            year: d.year ? String(d.year) : "",
            price: d.price ? String(d.price) : "",
            currency: d.currency,
            km: d.km ? String(d.km) : "",
            fuelType: d.fuelType ?? "",
            gearbox: d.gearbox ?? "",
            bodyType,
            licensePlate: (req.licensePlate || d.licensePlate || "").slice(0, 10),
            description: d.description ?? "",
            province: province ?? "",
            city: city ?? "",
            coverImage: d.pictures[0],
            gallery: d.pictures.slice(1, 1 + MAX_GALLERY),
            toggles: d.toggles ?? {},
          },
          {
            mercadoLibre: {
              itemId: d.mlItemId,
              permalink: d.mlPermalink ?? null,
              status: d.mlStatus ?? null,
              listingType: d.mlListingType ?? null,
              imagesPending: true,
            },
          }
        );
        ctx.activeCount += 1;
        results.push({ itemId: req.itemId, vehicleId });
      } catch (e) {
        if (!(e instanceof VehicleCreateError)) console.error("[ml-import]", req.itemId, e);
        results.push({ itemId: req.itemId, error: e instanceof VehicleCreateError ? e.message : "No se pudo importar." });
      }
    }

    return Response.json({ results });
  } catch (e) {
    if (e instanceof VehicleCreateError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
});
