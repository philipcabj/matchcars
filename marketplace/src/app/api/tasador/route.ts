// marketplace/src/app/api/tasador/route.ts
// Único endpoint del tasador, de solo lectura: devuelve la guía y la página hace
// la cuenta. ?action=brands | versions&brand=<slug>&models=<slug,slug>
import { getGuideBrands, getGuideVersions, getUsdToArsRate } from "@/lib/pricing-admin";
import { NextRequest } from "next/server";

// La guía cambia pocas veces al año.
const headers = { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" };

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const action = searchParams.get("action");

  try {
    if (action === "brands") {
      const [brands, { rate }] = await Promise.all([getGuideBrands(), getUsdToArsRate()]);
      return Response.json({ brands, rate }, { headers });
    }

    if (action === "versions") {
      const brand = searchParams.get("brand") || "";
      const models = (searchParams.get("models") || "").split(",").filter(Boolean);
      // Firestore admite hasta 30 valores en un "in".
      if (!brand || !models.length || models.length > 30) return Response.json({ error: "Falta la marca o el modelo." }, { status: 400 });
      return Response.json({ versions: await getGuideVersions(brand, models) }, { headers });
    }

    return Response.json({ error: "Acción inválida." }, { status: 400 });
  } catch (e) {
    console.error("[api/tasador] error:", e);
    return Response.json({ error: "Error interno del servidor." }, { status: 500 });
  }
}
