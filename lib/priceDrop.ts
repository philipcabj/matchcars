import type { Vehicle } from "@/types/vehicle";

// Cuánto bajó (en %) desde que se publicó; 0 si no bajó.
export function priceDropPercent(v: Pick<Vehicle, "price" | "currency" | "originalPrice" | "priceHistory">): number {
  const price = Number(v.price) || 0;
  const original = Number(v.originalPrice) || 0;
  if (!price || price >= original) return 0;
  // Si pasó de pesos a dólares (o al revés) los números no se pueden comparar.
  if ((v.priceHistory ?? []).some((h) => h.currency && h.currency !== v.currency)) return 0;
  const drop = Math.round((1 - price / original) * 100);
  // Más de 60% suele ser una corrección de un precio mal cargado.
  return drop > 60 ? 0 : drop;
}
