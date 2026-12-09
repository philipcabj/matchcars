"use client";

// Loader de next/image: las fotos de Firebase Storage se sirven por
// Cloudinary en modo "fetch" (siguen guardadas en Firebase; Cloudinary las
// toma de ahí, las achica, las pasa a WebP/AVIF y les aplica el retoque
// automático). Mismo criterio que la app: lib/cloudinary.ts en la raíz.
//
// next/image pide muchos anchos distintos para el srcset; se redondean a unos
// pocos escalones porque cada versión nueva consume cuota de Cloudinary.
//
// Para apagarlo (cuota agotada, caída de Cloudinary): NEXT_PUBLIC_CLOUDINARY=off
// en apphosting.yaml y volver a publicar; las fotos vuelven a salir directo de
// Firebase, sin optimizar.

const CLOUD_NAME = "ix2cfale";
const FIREBASE_HOST = /^https:\/\/(firebasestorage|storage)\.googleapis\.com\//;
const WIDTHS = [200, 400, 800, 1200, 1600];

export default function cloudinaryLoader({ src, width }: { src: string; width: number; quality?: number }): string {
  if (process.env.NEXT_PUBLIC_CLOUDINARY === "off" || !FIREBASE_HOST.test(src)) {
    // Archivos propios (/brand, /body-types) y cualquier otra URL: tal cual.
    // El parámetro evita el aviso de next/image de "loader que ignora el ancho".
    return src.startsWith("/") ? `${src}?w=${width}` : src;
  }
  const w = WIDTHS.find((x) => x >= width) ?? WIDTHS[WIDTHS.length - 1];
  return `https://res.cloudinary.com/${CLOUD_NAME}/image/fetch/c_limit,w_${w}/e_improve/f_auto,q_auto/${encodeURIComponent(src)}`;
}
