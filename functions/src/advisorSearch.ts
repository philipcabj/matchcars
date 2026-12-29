// Qué autos encajan con lo que pidió la persona en el asesor (chatWithAdvisor).
// Sin Firestore, para poder probarlo: node scripts/test-advisor-search.mjs
export interface SearchVehiclesInput {
  brand?: string;
  model?: string;
  bodyType?: string;
  minPrice?: number;
  maxPrice?: number;
  currency?: string;
  minYear?: number;
  maxYear?: number;
  maxKm?: number;
  province?: string;
  fuelType?: string;
  acceptsSwap?: boolean;
  acceptsFinancing?: boolean;
}

export interface VehicleMiniCard {
  id: string;
  brand: string;
  model: string;
  year: number;
  price: number;
  currency: string;
  km: number;
  province: string;
  bodyType: string;
  coverImage: string;
}

type RawVehicle = { id: string } & Record<string, unknown>;

const norm = (value: unknown) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

const normProvince = (value: unknown) => {
  const p = norm(value);
  return ["capital federal", "ciudad autonoma de buenos aires", "ciudad de buenos aires"].includes(p) ? "caba" : p;
};

export function matchVehicles(raw: RawVehicle[], params: SearchVehiclesInput, usdRate: number): VehicleMiniCard[] {
  const inPesos = (price: number, currency: unknown) => (currency === "USD" ? price * usdRate : price);
  const wanted = norm(params.bodyType);

  return raw
    .map((v) => {
      const location = v.location as { province?: string } | undefined;
      const images = v.images as { cover?: string; gallery?: string[] } | undefined;
      return {
        id: v.id,
        brand: String(v.brand ?? ""),
        model: String(v.model ?? ""),
        year: Number(v.year ?? 0),
        price: Number(v.price ?? 0),
        currency: v.currency === "USD" ? "USD" : "ARS",
        km: Number(v.km ?? 0),
        province: String(location?.province ?? v.province ?? ""),
        bodyType: String(v.bodyType ?? ""),
        coverImage: String(v.coverImage ?? images?.cover ?? images?.gallery?.[0] ?? ""),
        raw: v,
      };
    })
    .filter((v) => {
      const price = inPesos(v.price, v.currency);
      if (params.brand && !norm(v.brand).includes(norm(params.brand))) return false;
      if (params.model && !norm(v.model).includes(norm(params.model))) return false;
      if (params.province && normProvince(v.province) !== normProvince(params.province)) return false;
      if (params.fuelType && norm(v.raw.fuelType ?? v.raw.fuel) !== norm(params.fuelType)) return false;
      // Muchos autos no tienen cargada la carrocería: esos quedan, pero al final.
      if (wanted && v.bodyType && norm(v.bodyType) !== wanted) return false;
      // Un auto sin precio ("Consultar") no se puede decir que entre en el presupuesto.
      if ((params.minPrice || params.maxPrice) && !price) return false;
      if (params.minPrice && price < inPesos(params.minPrice, params.currency)) return false;
      if (params.maxPrice && price > inPesos(params.maxPrice, params.currency)) return false;
      if (params.minYear && v.year < params.minYear) return false;
      if (params.maxYear && v.year > params.maxYear) return false;
      if (params.maxKm !== undefined && v.km > params.maxKm) return false;
      if (params.acceptsSwap && !v.raw.acceptsTradeIn) return false;
      if (params.acceptsFinancing && !v.raw.acceptsFinancing) return false;
      return true;
    })
    .sort((a, b) => (wanted ? Number(!a.bodyType) - Number(!b.bodyType) : 0))
    .slice(0, 5)
    .map(({ raw: _raw, ...card }) => card);
}
