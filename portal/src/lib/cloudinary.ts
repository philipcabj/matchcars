// Fotos servidas por Cloudinary en modo "fetch": siguen guardadas en Firebase
// Storage y Cloudinary las achica, las pasa a WebP/AVIF y (salvo improve:false)
// les aplica el retoque automático. Mismo criterio que la app
// (lib/cloudinary.ts en la raíz) y el marketplace (src/lib/cloudinary-loader.ts).
//
// Para apagarlo: NEXT_PUBLIC_CLOUDINARY=off en apphosting.yaml y volver a
// publicar; las fotos vuelven a salir directo de Firebase.

const CLOUD_NAME = "ix2cfale";
const FIREBASE_HOST = /^https:\/\/(firebasestorage|storage)\.googleapis\.com\//;
const WIDTHS = [200, 400, 800, 1200, 1600];

/**
 * URL de Cloudinary para una foto de Firebase Storage; cualquier otra URL
 * (blob: de una foto recién elegida, logos, avatares) vuelve sin cambios.
 * `width` es el ancho en píxeles de pantalla que se va a mostrar (ya contando
 * pantallas 2x). Moderación usa improve:false para ver la foto tal cual.
 */
export function cdnImage(url: string, width: number, opts?: { improve?: boolean }): string;
export function cdnImage(url: string | null | undefined, width: number, opts?: { improve?: boolean }): string | undefined;
export function cdnImage(url: string | null | undefined, width: number, opts: { improve?: boolean } = {}) {
  if (!url) return undefined;
  if (process.env.NEXT_PUBLIC_CLOUDINARY === "off" || !FIREBASE_HOST.test(url)) return url;
  const w = WIDTHS.find((x) => x >= width) ?? WIDTHS[WIDTHS.length - 1];
  const parts = [`c_limit,w_${w}`];
  if (opts.improve !== false) parts.push("e_improve");
  parts.push("f_auto,q_auto");
  return `https://res.cloudinary.com/${CLOUD_NAME}/image/fetch/${parts.join("/")}/${encodeURIComponent(url)}`;
}
