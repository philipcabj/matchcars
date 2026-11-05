// config/bodyTypes.ts
// Tipos de carrocería para el filtro de búsqueda (feed) y el selector al
// publicar un auto. Los valores se guardan tal cual en Firestore (mismo
// criterio que FUEL_OPTIONS/GEARBOX_OPTIONS: el string ya es el label).
export const BODY_TYPE_OPTIONS = ["Sedán", "Hatchback", "SUV", "Pickup", "Utilitario"] as const;

export type BodyType = (typeof BODY_TYPE_OPTIONS)[number];

// Ilustraciones a color con fondo transparente (720x360, todas 2:1) para el
// chip de tipo de carrocería. Van sobre una placa clara (ver index.tsx).
// require() tiene que ser estático para que Metro las empaquete.
export const BODY_TYPE_IMAGES: Record<BodyType, number> = {
  Sedán: require("../assets/images/body-types/sedan.png"),
  Hatchback: require("../assets/images/body-types/hatchback.png"),
  SUV: require("../assets/images/body-types/suv.png"),
  Pickup: require("../assets/images/body-types/pickup.png"),
  Utilitario: require("../assets/images/body-types/utilitario.png"),
};

// Ancho/alto de las ilustraciones — para escalarlas sin distorsión.
export const BODY_TYPE_ASPECT_RATIOS: Record<BodyType, number> = {
  Sedán: 2,
  Hatchback: 2,
  SUV: 2,
  Pickup: 2,
  Utilitario: 2,
};

// "Eléctrico" va en la misma fila de chips pero NO es una carrocería: filtra
// por combustible (un eléctrico puede ser sedán o SUV). Incluye híbridos.
export const ELECTRIC_CHIP_LABEL = "Eléctrico";
export const ELECTRIC_CHIP_IMAGE: number = require("../assets/images/body-types/electrico.png");
export const ELECTRIC_FUELS = ["eléctrico", "electrico", "híbrido", "hibrido"];
