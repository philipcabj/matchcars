// marketplace/src/lib/bodyTypes.ts
// Mismo contrato que config/bodyTypes.ts de la app — duplicado a propósito
// (mismo criterio que FUEL_OPTIONS/carModelsAr.ts, sin paquete compartido
// entre app/portal/marketplace todavía).
export const BODY_TYPE_OPTIONS = ["Sedán", "Hatchback", "SUV", "Pickup", "Utilitario"] as const;

export type BodyType = (typeof BODY_TYPE_OPTIONS)[number];

export function isBodyType(v: string | undefined): v is BodyType {
  return !!v && (BODY_TYPE_OPTIONS as readonly string[]).includes(v);
}

// Ilustraciones a color con fondo transparente (360x180) servidas desde
// /public/body-types — van sobre una placa clara (ver FilterBar.tsx).
export const BODY_TYPE_IMAGE_PATHS: Record<BodyType, string> = {
  Sedán: "/body-types/sedan.png",
  Hatchback: "/body-types/hatchback.png",
  SUV: "/body-types/suv.png",
  Pickup: "/body-types/pickup.png",
  Utilitario: "/body-types/utilitario.png",
};

// "Eléctrico" va en la misma fila de placas pero NO es una carrocería: filtra
// por combustible (un eléctrico puede ser sedán o SUV). Incluye híbridos.
export const ELECTRIC_CHIP_LABEL = "Eléctrico";
export const ELECTRIC_CHIP_IMAGE_PATH = "/body-types/electrico.png";
export const ELECTRIC_FUELS = ["eléctrico", "electrico", "híbrido", "hibrido"];
