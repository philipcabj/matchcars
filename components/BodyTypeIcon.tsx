// components/BodyTypeIcon.tsx
// Foto real recortada (sin fondo) por tipo de carrocería — ver
// config/bodyTypes.ts. Va sobre una placa oscura (el padre define esa
// placa, ver el chip en index.tsx) para tener contraste real: el auto es
// blanco y se pierde contra un fondo crema/blanco.
import { BODY_TYPE_IMAGES, BodyType } from "@/config/bodyTypes";
import React from "react";
import { Image } from "react-native";

export function BodyTypeIcon({ type }: { type: BodyType }) {
  const source = BODY_TYPE_IMAGES[type];
  if (!source) return null;

  return <Image source={source} style={{ width: "100%", height: "100%" }} resizeMode="contain" />;
}
