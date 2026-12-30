import type { BoundingBox } from "./ai";

type Size = { width: number; height: number };

// La foto dibujada dentro del recuadro, llenándolo sin dejar bordes.
export function coverSize(frame: Size, ratio: number): Size {
  return ratio > frame.width / frame.height
    ? { width: frame.height * ratio, height: frame.height }
    : { width: frame.width, height: frame.width / ratio };
}

// Qué parte de la foto original se ve en el recuadro, según cuánto se la movió y agrandó.
export function visibleCrop(frame: Size, image: Size, scale: number, moveX: number, moveY: number) {
  const drawn = coverSize(frame, image.width / image.height);
  const pixels = image.width / drawn.width / scale;
  const width = Math.min(image.width, Math.round(frame.width * pixels));
  const height = Math.min(image.height, Math.round(frame.height * pixels));
  const clamp = (value: number, max: number) => Math.max(0, Math.min(Math.round(value), max));
  return {
    originX: clamp(((drawn.width * scale - frame.width) / 2 - moveX) * pixels, image.width - width),
    originY: clamp(((drawn.height * scale - frame.height) / 2 - moveY) * pixels, image.height - height),
    width,
    height,
  };
}

// Reencuadra al ratio pedido SIN acercar: el rectángulo más grande que entra en
// la foto. La caja del auto solo decide qué franja conservar; recortar a la caja
// dejaba fotos con un zoom inservible. Devuelve null si ya está en ese ratio.
export function computeReframeCrop(box: BoundingBox | null, width: number, height: number, targetRatio: number) {
  const currentRatio = width / height;
  if (Math.abs(currentRatio - targetRatio) <= 0.02) return null;
  const cropW = currentRatio > targetRatio ? Math.round(height * targetRatio) : width;
  const cropH = currentRatio > targetRatio ? height : Math.round(width / targetRatio);
  // Centrado, salvo que la caja sea confiable (al menos 15% del ancho y del alto).
  const trusted = box && box.xmax - box.xmin >= 0.15 && box.ymax - box.ymin >= 0.15;
  const cx = trusted ? ((box.xmin + box.xmax) / 2) * width : width / 2;
  const cy = trusted ? ((box.ymin + box.ymax) / 2) * height : height / 2;
  const originX = Math.max(0, Math.min(Math.round(cx - cropW / 2), width - cropW));
  const originY = Math.max(0, Math.min(Math.round(cy - cropH / 2), height - cropH));
  return { originX, originY, width: cropW, height: cropH };
}
