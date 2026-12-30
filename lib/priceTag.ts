import type { PriceSuggestion } from "@/hooks/usePriceSuggestion";

export type PriceTag = { good: boolean; text: string; icon: "arrow-down" | "checkmark" | "arrow-up"; position: number }; // position: 0 a 100, un tercio por zona

// "Precio alto" lo ve solamente el dueño del aviso (forOwner): al comprador se le
// muestran las dos etiquetas que ayudan a decidir, sin escrachar al vendedor.
export function getPriceTag(price: number, market: PriceSuggestion, forOwner: boolean): PriceTag | null {
  if (!price || market.loading || market.avg <= 0) return null;
  // La guía da un rango (versión más barata a más cara): dentro del rango está en
  // precio. Con avisos parecidos, se compara contra el del medio.
  const guide = market.source === "reference";
  const low = guide ? market.min : market.avg * 0.95;
  const high = guide ? market.max : market.avg * 1.05;
  const third = 100 / 3;
  const beyond = (gap: number) => Math.min(1, gap / 0.25) * (third - 5);
  // Tan por debajo suele ser un precio mal cargado, no una oportunidad.
  if (price < low * 0.6) return null;
  if (price < low) return { good: true, text: "Buen precio", icon: "arrow-down", position: third - beyond(1 - price / low) };
  if (price <= high) return { good: false, text: "En precio", icon: "checkmark", position: third + (high > low ? (price - low) / (high - low) : 0.5) * third };
  return forOwner ? { good: false, text: "Precio alto", icon: "arrow-up", position: 2 * third + beyond(price / high - 1) } : null;
}
