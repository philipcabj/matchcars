"use client";

import type { GuideBrand, NamedVersion } from "@/lib/pricing-admin";
import { summarize } from "@/shared/guide-math";
import Link from "next/link";
import { useEffect, useState } from "react";

// La app transaccional (Expo web, publicar auto) vive bajo /app.
const APP_BASE_URL = "https://matchcars.app/app";

async function apiGet<T>(action: string, params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams({ action, ...params });
  const res = await fetch(`/api/tasador?${qs.toString()}`);
  if (!res.ok) throw new Error("Error de red");
  return res.json();
}

const selectClass = "min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground disabled:opacity-60";

export function TasadorForm() {
  const [brands, setBrands] = useState<GuideBrand[]>([]);
  const [rate, setRate] = useState(0);
  const [versions, setVersions] = useState<NamedVersion[] | null>(null);
  const [car, setCar] = useState({ brand: "", model: "", year: "", version: "" });
  const [currency, setCurrency] = useState<"ARS" | "USD">("ARS");
  const [failed, setFailed] = useState(false);
  const { brand, model, year, version } = car;

  useEffect(() => {
    apiGet<{ brands: GuideBrand[]; rate: number }>("brands", {})
      .then((d) => {
        setBrands(d.brands);
        setRate(d.rate);
      })
      .catch(() => setFailed(true));
  }, []);

  const models = brands.find((b) => b.slug === brand)?.models ?? [];
  const slugs = models.find((m) => m.name === model)?.slugs.join(",");

  useEffect(() => {
    if (!brand || !slugs) return;
    let cancelled = false;
    apiGet<{ versions: NamedVersion[] }>("versions", { brand, models: slugs })
      .then((d) => {
        if (!cancelled) setVersions(d.versions);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [brand, slugs]);

  const years = [...new Set((versions ?? []).flatMap((v) => Object.keys(v.prices)))].sort((a, b) => Number(b) - Number(a));
  const ofYear = (versions ?? []).filter((v) => v.prices[year] > 0);
  const versionNames = [...new Set(ofYear.map((v) => v.name).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
  const unit = currency === "USD" ? 1 / rate : 1;
  const result = summarize(ofYear.filter((v) => !version || v.name === version).map((v) => v.prices[year] * unit));
  const spread = result.max > result.min;

  // Es una estimación: se redondea para no dar una precisión que no tiene.
  const step = currency === "USD" ? 100 : 100000;
  const fmt = (n: number) => `${currency === "USD" ? "US$" : "$"} ${(Math.max(1, Math.round(n / step)) * step).toLocaleString("es-AR")}`;

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5 px-6 py-10">
      <div>
        <h1 className="text-2xl font-extrabold">¿Cuánto vale tu auto?</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Elegí marca, modelo y año para ver el precio estimado según una guía de precios de mercado.
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Esta estimación es gratis y no requiere cuenta. Para publicar tu auto necesitás la app de MatchCars.
        </p>
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            Marca
            <select
              value={brand}
              onChange={(e) => {
                setVersions(null);
                setCar({ brand: e.target.value, model: "", year: "", version: "" });
              }}
              className={selectClass}
            >
              <option value="">{brands.length ? "Seleccionar" : "Cargando…"}</option>
              {brands.map((b) => (
                <option key={b.slug} value={b.slug}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            Modelo
            <select
              value={model}
              disabled={!brand}
              onChange={(e) => {
                setVersions(null);
                setCar({ ...car, model: e.target.value, year: "", version: "" });
              }}
              className={selectClass}
            >
              <option value="">{brand ? "Seleccionar" : "Elegí primero una marca"}</option>
              {models.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Año
          <select
            value={year}
            disabled={!versions}
            onChange={(e) => setCar({ ...car, year: e.target.value, version: "" })}
            className={selectClass}
          >
            <option value="">{!model ? "Elegí primero un modelo" : versions ? "Seleccionar" : "Buscando años…"}</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
          Versión
          <select value={version} disabled={!year} onChange={(e) => setCar({ ...car, version: e.target.value })} className={selectClass}>
            <option value="">{year ? "No sé cuál es" : "Elegí primero un año"}</option>
            {versionNames.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>

        <div className="flex gap-2">
          {(["ARS", "USD"] as const).map((cur) => (
            <button
              key={cur}
              type="button"
              aria-pressed={currency === cur}
              onClick={() => setCurrency(cur)}
              className={`flex-1 rounded-full border px-3 py-2 text-sm font-semibold ${
                currency === cur ? "border-accent bg-accent/10 text-accent" : "border-border text-muted-foreground"
              }`}
            >
              {cur === "ARS" ? "En pesos" : "En dólares"}
            </button>
          ))}
        </div>

      </div>

      {failed && (
        <p role="alert" className="text-center text-sm font-semibold">
          No pudimos cargar los precios. Recargá la página para probar de nuevo.
        </p>
      )}

      {result.count > 0 && (currency === "ARS" || rate > 0) && (
        <div aria-live="polite" className="flex flex-col gap-3">
          <div className="rounded-2xl border border-accent bg-accent/10 p-4 text-center">
            <p className="text-sm text-muted-foreground">Tu {model} vale cerca de</p>
            <p className="mt-1 text-3xl font-extrabold">{fmt(result.avg)}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {brands.find((b) => b.slug === brand)?.name} {model} · {year}
              {version ? ` · ${version}` : ""}
            </p>
          </div>
          {spread && (
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-border bg-card p-3 text-center">
                <p className="text-xs text-muted-foreground">La versión más simple</p>
                <p className="mt-1 text-sm font-bold">{fmt(result.min)}</p>
              </div>
              <div className="rounded-xl border border-border bg-card p-3 text-center">
                <p className="text-xs text-muted-foreground">La más completa</p>
                <p className="mt-1 text-sm font-bold">{fmt(result.max)}</p>
              </div>
            </div>
          )}
          <p className="text-center text-xs text-muted-foreground">
            {spread ? "El precio cambia mucho según la versión: elegí la tuya arriba. " : ""}
            Guía de precios de enero de 2026. Los kilómetros y el estado del auto pueden cambiarlo.
            {currency === "USD" ? ` Pasado a dólares a $ ${Math.round(rate).toLocaleString("es-AR")}.` : ""}
          </p>
          <a href={APP_BASE_URL} className="mt-2 rounded-lg border border-accent px-4 py-2.5 text-center text-sm font-semibold text-accent">
            Publicá tu auto gratis
          </a>
        </div>
      )}

      <Link href="/" className="text-center text-xs font-semibold text-muted-foreground underline">
        Volver a la búsqueda
      </Link>
    </div>
  );
}
