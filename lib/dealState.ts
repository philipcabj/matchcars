import type { Offer } from "@/types/commerce";
import { toMs } from "@/lib/when";

// En qué punto está el trato entre las dos personas de un chat.
export type DealStage = "offer" | "expired" | "rejected" | "agreed" | "delivery" | "sold";
export type DealRole = "seller" | "buyer";

export function dealStage(offer: (Offer & { vehicleSold?: boolean }) | null, carStatus: string | undefined, saleOfAnyone: any, me: string, peer: string, now = Date.now()): DealStage | null {
  // La venta se busca por auto: puede ser con otro comprador, y ahí este chat no tiene nada que confirmar ni calificar.
  const sale = ourSale(saleOfAnyone, me, peer);
  if (sale?.confirmedByBuyer === true) return "sold";
  if (sale && sale.confirmedByBuyer === null && carStatus === "reserved") return "delivery";
  if (!offer) return null;
  if (offer.status === "accepted") {
    if (saleOfAnyone && !sale && carStatus === "sold") return null;
    // Con sale.confirmedByBuyer en false el comprador dijo que no lo recibió: se vuelve al acuerdo.
    if (sale?.confirmedByBuyer !== false && (offer.vehicleSold || carStatus === "sold")) return "sold";
    return "agreed";
  }
  if (offer.status === "rejected") return "rejected";
  if (offer.status === "pending" && offer.expiresAt && toMs(offer.expiresAt) < now) return "expired";
  return offer.status === "pending" || offer.status === "countered" ? "offer" : null;
}

export function ourSale(sale: any, me: string, peer: string) {
  if (!sale) return null;
  const pair = [sale.sellerId, sale.buyerId];
  return pair.includes(me) && pair.includes(peer) ? sale : null;
}

// Si le toca hacer algo a quien mira (para mostrarle los botones sin que los busque).
export function isMyTurn(stage: DealStage, role: DealRole, offerStatus: string | undefined, rated: boolean): boolean {
  if (stage === "offer") return offerStatus === "countered" ? role === "buyer" : role === "seller";
  if (stage === "agreed") return role === "seller";
  if (stage === "delivery") return role === "buyer";
  return stage === "sold" && !rated;
}
