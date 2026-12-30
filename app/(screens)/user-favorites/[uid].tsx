import { Redirect, useLocalSearchParams } from "expo-router";
import React from "react";

// Mostraba los autos de una persona, no sus favoritos: eso ya está en su perfil.
export default function UserFavoritesRedirect() {
  const { uid } = useLocalSearchParams<{ uid: string }>();
  return <Redirect href={{ pathname: "/(screens)/user-profile/[uid]", params: { uid } }} />;
}
