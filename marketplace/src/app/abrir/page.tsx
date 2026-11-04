import type { Metadata } from "next";
import { AbrirApp } from "./AbrirApp";

// Puente para los links de los mails: en el celular abre la app (o la tienda si
// no la tiene) y en la compu sigue a la web. Los mails no pueden linkear
// directo a matchcars:// (Gmail no abre esquemas propios) y los Universal
// Links de iOS no se disparan desde el navegador interno de Gmail.
//   /abrir?p=<ruta en la app>&web=<ruta en matchcars.app>
export const metadata: Metadata = {
  title: "Abriendo MatchCars",
  robots: { index: false, follow: false },
};

// Solo rutas conocidas de la app, para no abrir cualquier cosa desde un link.
function appPath(p: string | undefined): string {
  if (!p) return "";
  if (p === "add-car") return p;
  if (/^car\/[A-Za-z0-9]{10,40}$/.test(p)) return p;
  return "";
}

// Solo rutas de matchcars.app (nada de redirigir a otros sitios).
function webPath(w: string | undefined): string {
  return w && w.startsWith("/") && !w.startsWith("//") ? w : "/autos";
}

export default async function AbrirPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return <AbrirApp appPath={appPath(sp.p)} webPath={webPath(sp.web)} />;
}
