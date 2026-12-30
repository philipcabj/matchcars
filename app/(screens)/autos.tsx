import { Redirect } from "expo-router";
import React from "react";

// El listado de autos es Inicio. La ruta queda por si algún link viejo la usa.
export default function AutosRedirect() {
  return <Redirect href="/(tabs)" />;
}
