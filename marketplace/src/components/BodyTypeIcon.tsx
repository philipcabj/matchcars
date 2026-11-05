import { BODY_TYPE_IMAGE_PATHS, BodyType } from "@/lib/bodyTypes";

// Ilustración a color (fondo transparente) por tipo de carrocería. Va sobre una
// placa clara (el padre define esa placa, ver el chip en FilterBar.tsx).
export function BodyTypeIcon({ type, className }: { type: BodyType; className?: string }) {
  const src = BODY_TYPE_IMAGE_PATHS[type];
  if (!src) return null;

  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={type} className={className} style={{ width: "100%", height: "100%", objectFit: "contain" }} />;
}
