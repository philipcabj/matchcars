// portal/src/lib/vehicle-create.ts
// Alta de vehículos de una agencia — compartido por POST /api/agency/vehicles
// (formulario) y POST /api/agency/mercadolibre/import (importación de ML), para
// que las dos entradas apliquen exactamente las mismas reglas: permisos, límite
// del plan, análisis de riesgo, "En revisión" y catálogo.
import "server-only";

import { AgencyMembership, resolveMembership } from "@/lib/agency-server";
import { ensureCatalogEntry } from "@/lib/catalog-server";
import { adminDb } from "@/lib/firebase-admin";
import { AGENCY_ROLE_PERMISSIONS, canUploadVideo, getMaxCars } from "@/lib/plans";
import { evaluateVehicleRiskServer } from "@/lib/risk-scoring";
import { hasSection } from "@/lib/sections";
import { EXCLUDED_STATUSES, VehicleFormValues } from "@/lib/vehicle";
import { FieldValue } from "firebase-admin/firestore";

export class VehicleCreateError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export interface VehicleCreateContext {
  uid: string;
  membership: AgencyMembership;
  agencyId: string;
  userData: Record<string, unknown> & {
    plan?: string;
    agencyName?: string;
    displayName?: string;
    email?: string;
    trustLevel?: string;
    province?: string;
    city?: string;
  };
  plan: string;
  maxCars: number;
  activeCount: number;
}

export async function loadVehicleCreateContext(uid: string): Promise<VehicleCreateContext> {
  const membership = await resolveMembership(uid);
  const { agencyId, role } = membership;
  if (!AGENCY_ROLE_PERMISSIONS[role].manageStock || !hasSection(membership, "stock")) {
    throw new VehicleCreateError("Tu rol no tiene permiso para publicar autos.", 403);
  }
  const userSnap = await adminDb.doc(`users/${agencyId}`).get();
  if (!userSnap.exists) throw new VehicleCreateError("Agencia no encontrada", 404);
  const userData = (userSnap.data() ?? {}) as VehicleCreateContext["userData"];
  const plan: string = userData.plan || "free";
  const maxCars = getMaxCars(plan);

  let activeCount = 0;
  if (Number.isFinite(maxCars)) {
    const existingSnap = await adminDb.collection("vehicles").where("userId", "==", agencyId).get();
    activeCount = existingSnap.docs.filter((d) => !EXCLUDED_STATUSES.includes(d.data().status || "available")).length;
  }
  return { uid, membership, agencyId, userData, plan, maxCars, activeCount };
}

/** Lugares libres en el plan (Infinity si no tiene límite). */
export function freeSlots(ctx: VehicleCreateContext): number {
  return Number.isFinite(ctx.maxCars) ? Math.max(0, ctx.maxCars - ctx.activeCount) : Infinity;
}

export function assertCapacity(ctx: VehicleCreateContext, count: number) {
  if (!Number.isFinite(ctx.maxCars) || ctx.activeCount + count <= ctx.maxCars) return;
  const max = ctx.maxCars;
  throw new VehicleCreateError(
    `Tu plan actual permite hasta ${max} auto${max === 1 ? "" : "s"} activo${max === 1 ? "" : "s"}. Tenés ${ctx.activeCount}. Actualizá tu plan para publicar más.`
  );
}

/** Lo que guarda cada auto según de dónde vino (hoy: Mercado Libre). */
export interface VehicleSourceExtras {
  mercadoLibre?: {
    itemId: string;
    permalink: string | null;
    status: string | null;
    listingType: string | null;
    imagesPending: boolean;
  };
}

/**
 * Valida y crea el auto. No vuelve a chequear el límite del plan: el que llama
 * hace assertCapacity antes (una vez por lote) y actualiza ctx.activeCount.
 */
export async function createAgencyVehicle(
  ctx: VehicleCreateContext,
  body: Partial<VehicleFormValues>,
  extras: VehicleSourceExtras = {}
): Promise<string> {
  if (!body.brand?.trim() || !body.model?.trim() || !body.year || !body.price) {
    throw new VehicleCreateError("Marca, modelo, año y precio son obligatorios.");
  }
  if (!body.province || !body.city) throw new VehicleCreateError("Provincia y ciudad son obligatorias.");
  if (!body.coverImage) throw new VehicleCreateError("Falta la foto de portada.");

  const { agencyId, userData, plan } = ctx;
  const yearNum = Number(body.year);
  const priceNum = Number(body.price);
  const kmNum = body.km ? Number(body.km) : 0;
  const currency = body.currency === "USD" ? "USD" : "ARS";
  const toggles = body.toggles ?? {};
  const isDealer = /pro_dealer/.test(plan);
  const userName = isDealer && userData.agencyName ? userData.agencyName : userData.displayName || userData.email || "Agencia";

  // Igual que en la app: análisis adicional, no bloqueante — si falla, se publica igual sin flags.
  let risk = { flags: [] as string[], score: 0 };
  try {
    risk = await evaluateVehicleRiskServer({
      brand: body.brand.trim(),
      model: body.model.trim(),
      year: yearNum,
      price: priceNum,
      currency,
      description: body.description || "",
      userId: agencyId,
      trustLevel: userData.trustLevel || "new",
      coverImage: body.coverImage,
    });
  } catch (e) {
    console.error("Error evaluando riesgo (no bloqueante):", e);
  }

  const vehicleData = {
    userId: agencyId,
    // uid real que publica — puede ser un vendedor invitado (agencyId ya es
    // el dueño, no la persona). Lo usa logVehicleCreatedActivity
    // (functions/src/index.ts) para atribuir la actividad a quien publicó,
    // no solo a la agencia.
    createdByUid: ctx.uid,
    userName,
    userPlan: plan,
    sellerTrustLevel: userData.trustLevel || "new",
    brand: body.brand.trim(),
    model: body.model.trim(),
    version: body.version || null,
    year: yearNum,
    price: priceNum,
    currency,
    km: kmNum,
    fuelType: body.fuelType || null,
    gearbox: body.gearbox || null,
    bodyType: body.bodyType || null,
    licensePlate: body.licensePlate ? body.licensePlate.trim().toUpperCase() : null,
    description: body.description || null,

    singleOwner: !!toggles.singleOwner,
    serviceRecords: !!toggles.serviceRecords,
    vtvValid: !!toggles.vtvValid,
    papersUpToDate: !!toggles.papersUpToDate,
    warranty: !!toggles.warranty,

    location: {
      province: body.province || userData.province || null,
      city: body.city || userData.city || null,
    },
    images: {
      cover: body.coverImage,
      gallery: body.gallery ?? [],
    },
    // El form ya oculta este campo si el plan no incluye video (VehicleForm.tsx),
    // pero eso es solo UI — sin este chequeo, un POST directo lo podía saltear.
    video: canUploadVideo(plan) ? body.video || null : null,
    acceptsFinancing: !!toggles.acceptsFinancing,
    negotiablePrice: !!toggles.negotiablePrice,
    immediateDelivery: !!toggles.immediateDelivery,
    originalPrice: priceNum,
    priceHistory: [{ price: priceNum, currency, changedAt: new Date() }],
    updatedAt: FieldValue.serverTimestamp(),
    published: false,
    status: "pending_review",
    likedBy: [],
    isFeatured: isDealer,
    featuredAt: isDealer ? FieldValue.serverTimestamp() : null,
    views: 0,
    likesCount: 0,
    flags: { forSale: true, tradeIn: !!toggles.acceptsTradeIn },
    riskFlags: risk.flags,
    riskScore: risk.score,
    createdAt: FieldValue.serverTimestamp(),
    ...(extras.mercadoLibre ? { mercadoLibre: { ...extras.mercadoLibre, importedAt: FieldValue.serverTimestamp() } } : {}),
  };

  const docRef = await adminDb.collection("vehicles").add(vehicleData);
  await ensureCatalogEntry(vehicleData.brand, vehicleData.model, vehicleData.version);
  // La actividad de "publicó un auto" la registra logVehicleCreatedActivity
  // (Cloud Function, trigger onDocumentCreated en vehicles/{id}) — un solo
  // punto que ve tanto esta alta como la de la app (add-car.tsx).
  return docRef.id;
}
