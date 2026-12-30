import type { Vehicle } from "@/types/vehicle";

export type MyCarGroup = "published" | "review" | "hidden" | "rejected" | "sold";

// En qué grupo de "Mis autos" va cada aviso. Todo auto cae en alguno: antes, uno
// oculto por una seña o por un cambio de plan no aparecía en ningún lado.
export function myCarGroup(v: Pick<Vehicle, "status" | "published">): MyCarGroup {
  const status = v.status || "available";
  if (status === "sold" || status === "reserved") return "sold";
  if (status === "rejected" || status === "rejected_limit" || status === "blocked") return "rejected";
  if (status === "pending" || status === "pending_review") return "review";
  return v.published ? "published" : "hidden";
}

const FEATURED_DAYS = 7;

export function featuredDaysLeft(featuredAt: any, now = Date.now()): number {
  if (!featuredAt) return 0;
  const start = featuredAt.toDate ? featuredAt.toDate().getTime() : featuredAt.seconds * 1000;
  return Math.max(0, Math.min(FEATURED_DAYS, Math.ceil(FEATURED_DAYS - (now - start) / 86400000)));
}
