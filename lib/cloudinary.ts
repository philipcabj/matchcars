// Fotos servidas por Cloudinary en modo "fetch": las fotos siguen guardadas en
// Firebase Storage y Cloudinary las toma de ahí, las achica al tamaño de cada
// pantalla, las pasa a WebP/AVIF y les aplica el retoque automático
// (e_improve). Cloudinary guarda cada versión procesada, así que el retoque se
// cobra una sola vez por foto y tamaño.
//
// Los tamaños se redondean a unos pocos escalones (WIDTHS) para no generar una
// versión distinta por cada pantalla: cada versión nueva consume cuota.
//
// Interruptor de emergencia: config/media { cloudinary: false } en Firestore
// hace que todas las fotos vuelvan a cargarse directo de Firebase (sin
// publicar una versión nueva de la app). Se lee una vez al abrir la app.
import { PixelRatio } from "react-native";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";

const CLOUD_NAME = "ix2cfale";
const FIREBASE_HOST = /^https:\/\/(firebasestorage|storage)\.googleapis\.com\//;
const WIDTHS = [200, 400, 600, 800, 1200, 1600];

let enabled = true;
let configLoaded = false;

export async function loadMediaConfig(): Promise<void> {
  if (configLoaded) return;
  configLoaded = true;
  try {
    const snap = await getDoc(doc(db, "config", "media"));
    if (snap.exists() && snap.data()?.cloudinary === false) enabled = false;
  } catch {
    // Sin conexión o sin permiso: se mantiene el valor por defecto.
  }
}

export type CdnOptions = {
  /** Ancho en puntos en que se va a mostrar (se multiplica por la densidad de pantalla). */
  width: number;
  /** Recorta a esta proporción centrando en el auto (ej. "4:3", "1:1"). Sin esto se respeta la foto entera. */
  aspect?: string;
  /** Retoque automático de luz y color. Por defecto sí. */
  improve?: boolean;
};

function pickWidth(px: number): number {
  return WIDTHS.find((w) => w >= px) ?? WIDTHS[WIDTHS.length - 1];
}

/**
 * Devuelve la URL de Cloudinary para una foto de Firebase Storage. Cualquier
 * otra URL (logos externos, avatares de Google, archivos locales) vuelve sin
 * cambios.
 */
export function cdnImage<T extends string | null | undefined>(url: T, opts: CdnOptions): T | string {
  if (!enabled || !url || typeof url !== "string" || !FIREBASE_HOST.test(url)) return url;
  // Densidad tope 2x: en pantallas 3x no se nota la diferencia y pesa más del doble.
  const w = pickWidth(Math.round(opts.width * Math.min(2, PixelRatio.get())));
  const size = opts.aspect ? `c_fill,ar_${opts.aspect},g_auto,w_${w}` : `c_limit,w_${w}`;
  const parts = [size];
  if (opts.improve !== false) parts.push("e_improve");
  parts.push("f_auto,q_auto");
  return `https://res.cloudinary.com/${CLOUD_NAME}/image/fetch/${parts.join("/")}/${encodeURIComponent(url)}`;
}
