"use client";

import { useEffect, useState } from "react";

const APPLE_URL = "https://apps.apple.com/app/id6757968664";
const PLAY_URL = "https://play.google.com/store/apps/details?id=com.matchcars.app";
const PACKAGE = "com.matchcars.app";

type Platform = "android" | "ios" | "desktop" | null;

export function AbrirApp({ appPath, webPath }: { appPath: string; webPath: string }) {
  const [platform, setPlatform] = useState<Platform>(null);
  const schemeUrl = `matchcars://${appPath}`;

  useEffect(() => {
    const ua = navigator.userAgent;
    const p: Platform = /android/i.test(ua) ? "android" : /iphone|ipad|ipod/i.test(ua) ? "ios" : "desktop";
    setPlatform(p);

    if (p === "desktop") {
      window.location.replace(webPath);
      return;
    }
    if (p === "android") {
      // Chrome (y el navegador de Gmail) abre la app si está instalada; si no, va a la tienda.
      window.location.replace(
        `intent://${appPath}#Intent;scheme=matchcars;package=${PACKAGE};S.browser_fallback_url=${encodeURIComponent(PLAY_URL)};end`,
      );
      return;
    }
    // iOS: intentar abrir la app; si a los 1,6 s seguimos acá es que no está instalada.
    const timer = window.setTimeout(() => {
      if (!document.hidden) window.location.replace(APPLE_URL);
    }, 1600);
    const onHide = () => document.hidden && window.clearTimeout(timer);
    document.addEventListener("visibilitychange", onHide);
    window.location.href = schemeUrl;
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [appPath, webPath, schemeUrl]);

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center gap-5 px-6 py-16 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo-icon.png" alt="MatchCars" width={88} height={88} className="rounded-2xl" />
      <h1 className="text-2xl font-extrabold">Abriendo MatchCars…</h1>
      <p className="text-muted-foreground">Si la app no se abre sola, elegí una opción:</p>
      <div className="flex w-full flex-col gap-3">
        <a href={schemeUrl} className="rounded-full bg-accent px-6 py-3 font-bold text-accent-foreground">
          Abrir la app
        </a>
        {platform !== "android" && (
          <a href={APPLE_URL} className="rounded-full border border-border px-6 py-3 font-semibold">
            Descargar en App Store
          </a>
        )}
        {platform !== "ios" && (
          <a href={PLAY_URL} className="rounded-full border border-border px-6 py-3 font-semibold">
            Descargar en Google Play
          </a>
        )}
        <a href={webPath} className="text-sm font-semibold text-accent">
          Seguir en la web
        </a>
      </div>
    </main>
  );
}
