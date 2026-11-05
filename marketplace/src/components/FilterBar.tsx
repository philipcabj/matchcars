// Formulario GET simple — el navegador arma la URL con los filtros
// (?brand=...&province=...) y Next.js la resuelve server-side en page.tsx.
// Es client component solo por el selector de tipo de carrocería, que
// auto-envía el form al tocar un chip (los demás campos siguen requiriendo
// el botón "Buscar", igual que antes).
//
// En mobile (<sm) los campos ocupan todo el ancho, apilados como un
// formulario prolijo; desde sm para arriba vuelve al layout original de una
// fila con wrap. Los pares año/precio usan `sm:contents` para que el div que
// los agrupa (necesario para que se vean lado a lado en mobile) desaparezca
// del layout en pantallas grandes, sin duplicar el resto del componente.
"use client";

import { BodyTypeIcon } from "@/components/BodyTypeIcon";
import { BODY_TYPE_OPTIONS, ELECTRIC_CHIP_IMAGE_PATH, ELECTRIC_CHIP_LABEL } from "@/lib/bodyTypes";
import Link from "next/link";
import { useRef, useState } from "react";

const FUEL_OPTIONS = ["Nafta", "Diésel", "Híbrido", "Eléctrico", "GNC"];

export function FilterBar({
  brands,
  provinces,
  cities,
  current,
  action,
}: {
  brands: string[];
  provinces: string[];
  // No encadenada a la provincia elegida (ver getFilterOptions en
  // lib/vehicles.ts) — lista plana de todas las ciudades/barrios con algún
  // auto publicado, sin importar la provincia.
  cities: string[];
  // Adónde envía el form. Por defecto la URL actual (home). Las landings por
  // faceta pasan "/" para que al filtrar el usuario caiga en la búsqueda
  // completa por querystring en vez de mezclar path + query.
  action?: string;
  current: {
    q?: string;
    brand?: string;
    province?: string;
    city?: string;
    fuelType?: string;
    bodyType?: string;
    electric?: string;
    minPrice?: string;
    maxPrice?: string;
    minYear?: string;
    maxYear?: string;
    financing?: string;
    tradeIn?: string;
  };
}) {
  // Cada tipo se prende/apaga individualmente (tocar el que ya está
  // seleccionado lo deselecciona) — mismo comportamiento que la app. Un
  // <input type="radio"> nativo no soporta "destildarse a sí mismo", por
  // eso el valor real que viaja en el form es un input oculto controlado
  // por este estado, y los botones son solo la UI.
  const [bodyType, setBodyType] = useState(current.bodyType ?? "");
  // Placa "Eléctrico": filtro aparte (eléctricos + híbridos), combinable con un tipo.
  const [electric, setElectric] = useState(current.electric === "1");
  const formRef = useRef<HTMLFormElement>(null);

  function submitNextFrame() {
    // El input oculto recién toma el nuevo value en el próximo render;
    // requestSubmit ya en ese mismo tick vería el valor viejo.
    requestAnimationFrame(() => formRef.current?.requestSubmit());
  }

  function toggleBodyType(bt: string) {
    setBodyType(bodyType === bt ? "" : bt);
    submitNextFrame();
  }

  function toggleElectric() {
    setElectric(!electric);
    submitNextFrame();
  }

  const plate = (selected: boolean) =>
    `flex aspect-[2] w-full items-center justify-center rounded-lg border-2 p-1 shadow-sm ${
      selected ? "border-accent bg-[#fff4ea]" : "border-transparent bg-white"
    }`;

  return (
    <form ref={formRef} method="get" action={action} className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
        Tipo de carrocería
        <input type="hidden" name="bodyType" value={bodyType} />
        <input type="hidden" name="electric" value={electric ? "1" : ""} />
        <div className="grid w-full grid-cols-3 gap-2 sm:grid-cols-6">
          {BODY_TYPE_OPTIONS.map((bt) => {
            const selected = bodyType === bt;
            return (
              <button
                type="button"
                key={bt}
                onClick={() => toggleBodyType(bt)}
                className={`flex flex-col items-center gap-1 rounded-lg px-1 py-1 ${selected ? "text-accent" : "text-foreground"}`}
              >
                <span className={plate(selected)}>
                  <BodyTypeIcon type={bt} />
                </span>
                <span className="text-[11px] font-semibold">{bt}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={toggleElectric}
            className={`flex flex-col items-center gap-1 rounded-lg px-1 py-1 ${electric ? "text-accent" : "text-foreground"}`}
          >
            <span className={plate(electric)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ELECTRIC_CHIP_IMAGE_PATH} alt={ELECTRIC_CHIP_LABEL} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
            </span>
            <span className="text-[11px] font-semibold">{ELECTRIC_CHIP_LABEL}</span>
          </button>
        </div>
      </div>

      <div className="h-px bg-border" />

      <div className="flex flex-wrap items-end gap-3">
      <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted-foreground">
        Buscar
        <input
          type="text"
          name="q"
          defaultValue={current.q ?? ""}
          placeholder="Marca, modelo, versión…"
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
        />
      </label>

      <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted-foreground sm:w-auto">
        Marca
        <select
          name="brand"
          defaultValue={current.brand ?? ""}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground sm:w-auto"
        >
          <option value="">Todas</option>
          {brands.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
      </label>

      <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted-foreground sm:w-auto">
        Provincia
        <select
          name="province"
          defaultValue={current.province ?? ""}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground sm:w-auto"
        >
          <option value="">Todas</option>
          {provinces.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </label>

      <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted-foreground sm:w-auto">
        Ciudad/Barrio
        <select
          name="city"
          defaultValue={current.city ?? ""}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground sm:w-auto"
        >
          <option value="">Todas</option>
          {cities.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>

      <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted-foreground sm:w-auto">
        Combustible
        <select
          name="fuelType"
          defaultValue={current.fuelType ?? ""}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground sm:w-auto"
        >
          <option value="">Todos</option>
          {FUEL_OPTIONS.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </label>

      <div className="flex w-full gap-2 sm:contents">
        <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-muted-foreground sm:flex-none">
          Año desde
          <input
            type="number"
            name="minYear"
            defaultValue={current.minYear ?? ""}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground sm:w-24"
          />
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-muted-foreground sm:flex-none">
          Año hasta
          <input
            type="number"
            name="maxYear"
            defaultValue={current.maxYear ?? ""}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground sm:w-24"
          />
        </label>
      </div>

      <div className="flex w-full gap-2 sm:contents">
        <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-muted-foreground sm:flex-none">
          Precio min
          <input
            type="number"
            name="minPrice"
            defaultValue={current.minPrice ?? ""}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground sm:w-28"
          />
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-muted-foreground sm:flex-none">
          Precio max
          <input
            type="number"
            name="maxPrice"
            defaultValue={current.maxPrice ?? ""}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground sm:w-28"
          />
        </label>
      </div>

      <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
        <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <input type="checkbox" name="financing" value="1" defaultChecked={current.financing === "1"} className="h-4 w-4 rounded border-border" />
          Con financiación
        </label>
        <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <input type="checkbox" name="tradeIn" value="1" defaultChecked={current.tradeIn === "1"} className="h-4 w-4 rounded border-border" />
          Acepta permuta
        </label>
      </div>

      <button type="submit" className="w-full rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground sm:w-auto">
        Buscar
      </button>
      {(current.q ||
        current.brand ||
        current.province ||
        current.city ||
        current.fuelType ||
        current.bodyType ||
        current.electric ||
        current.minPrice ||
        current.maxPrice ||
        current.minYear ||
        current.maxYear ||
        current.financing ||
        current.tradeIn) && (
        <Link href="/" className="text-xs font-semibold text-muted-foreground underline">
          Limpiar filtros
        </Link>
      )}
      </div>
    </form>
  );
}
