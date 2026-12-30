// lib/cameraHandoff.ts
// Las 8 tomas que se le piden a un vendedor (la primera es la portada) y el
// traspaso de las fotos sacadas en la cámara guiada (app/(screens)/camera-guiada)
// de vuelta a la pantalla de publicar (app/(screens)/add-car). expo-router no
// pasa arrays por params de forma cómoda, así que se usa este singleton: la
// cámara guarda las fotos y add-car las consume al recuperar el foco.
export const SHOTS: { key: string; label: string; tip: string }[] = [
  { key: "frente", label: "Frente", tip: "De frente, el auto centrado y completo." },
  { key: "34-del", label: "3/4 delantero", tip: "Desde una esquina delantera, para ver frente y lateral." },
  { key: "lateral", label: "Lateral", tip: "De costado, todo el auto en el cuadro." },
  { key: "34-tras", label: "3/4 trasero", tip: "Desde una esquina trasera." },
  { key: "interior", label: "Interior", tip: "Butacas delanteras y tablero desde la puerta." },
  { key: "tablero", label: "Tablero", tip: "El tablero con el cuentakilómetros visible." },
  { key: "motor", label: "Motor", tip: "Capó abierto, motor completo." },
  { key: "baul", label: "Baúl", tip: "Baúl abierto y vacío si se puede." },
];

export type GuidedPhoto = { uri: string; shot: string };

let pending: GuidedPhoto[] | null = null;

export function setGuidedPhotos(photos: GuidedPhoto[]) {
  pending = photos;
}

export function takeGuidedPhotos(): GuidedPhoto[] | null {
  const p = pending;
  pending = null;
  return p;
}
