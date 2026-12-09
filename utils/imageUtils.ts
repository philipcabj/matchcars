import { cdnImage, type CdnOptions } from "@/lib/cloudinary";
export type { CdnOptions };

/** Tarjeta de auto en listados: ancho de pantalla, recortada a 4:3 centrada en el auto. */
export const CARD_IMAGE: CdnOptions = { width: 400, aspect: "4:3" };
/** Miniatura chica (chats, matches, alertas). */
export const THUMB_IMAGE: CdnOptions = { width: 100 };
/** Foto a pantalla completa: entera, sin recortar. */
export const FULL_IMAGE: CdnOptions = { width: 800 };

/**
 * URL lista para mostrar: las fotos de Firebase Storage pasan por Cloudinary
 * (tamaño justo, WebP/AVIF, retoque automático). Sin `opts` se usa la foto
 * entera a ancho de pantalla.
 */
export const getOptimizedImageUrl = (url: string | null | undefined, opts: CdnOptions = FULL_IMAGE): string => {
  if (!url) return "https://placehold.co/800x600?text=No+Image";
  return cdnImage(url, opts) as string;
};
