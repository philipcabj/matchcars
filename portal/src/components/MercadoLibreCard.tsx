// portal/src/components/MercadoLibreCard.tsx
// Tarjeta "Mercado Libre" de la pantalla de un auto (stock/[id]): publicarlo en
// ML o ver el aviso vinculado. La publicación la hacen las Cloud Functions de
// functions/src/mercadoLibre.ts (mlListingOptions, mlPublishVehicle) y la
// sincronización posterior mlPushVehicleChanges / mlProcessNotification.
"use client";

import type { AgencyMe } from "@/lib/agency";
import { app, db } from "@/lib/firebase-client";
import type { VehicleDetail } from "@/lib/vehicle";
import { doc, getDoc } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import Link from "next/link";
import { useEffect, useState } from "react";

type ListingType = { id: string; name: string; fee: { amount: number; currency: string } | null };
type PublishResult = { ok: boolean; errors?: string[]; itemId?: string; permalink?: string };

const ML_STATUS: Record<string, { label: string; className: string }> = {
  active: { label: "Activa en ML", className: "bg-green-100 text-green-700" },
  paused: { label: "Pausada en ML", className: "bg-gray-100 text-gray-600" },
  closed: { label: "Finalizada en ML", className: "bg-gray-100 text-gray-600" },
  under_review: { label: "En revisión en ML", className: "bg-amber-100 text-amber-800" },
};

function Logo() {
  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[11px] bg-[#ffe600]" aria-hidden>
      <svg width="28" height="19" viewBox="0 0 30 20">
        <ellipse cx="15" cy="10" rx="14" ry="9" fill="none" stroke="#2d3277" strokeWidth="2" />
        <path d="M6 11c3-1 5-4 9-4s6 3 9 4" fill="none" stroke="#2d3277" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </span>
  );
}

const mlButton = "rounded-lg bg-[#ffe600] px-4 py-2.5 text-sm font-bold text-[#2d3277] disabled:opacity-50";
const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export function MercadoLibreCard({
  vehicleId,
  vehicle,
  agency,
  onPublished,
}: {
  vehicleId: string;
  vehicle: VehicleDetail;
  agency: AgencyMe | null;
  onPublished: (ml: NonNullable<VehicleDetail["mercadoLibre"]>) => void;
}) {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(() => [vehicle.brand, vehicle.model, vehicle.version, vehicle.year].filter(Boolean).join(" ").slice(0, 60));
  const [trim, setTrim] = useState(vehicle.version || "");
  const [doors, setDoors] = useState(vehicle.doors ? String(vehicle.doors) : "");
  const [types, setTypes] = useState<ListingType[] | null>(null);
  const [typeId, setTypeId] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [check, setCheck] = useState<PublishResult | null>(null);
  const [busy, setBusy] = useState(false);

  const agencyId = agency?.agencyId;
  const canPublish = agency?.myRole === "owner" || agency?.myRole === "manager";
  const ml = vehicle.mercadoLibre;
  const linked = !!ml && ml.status !== "closed";

  useEffect(() => {
    if (!agencyId) return;
    getDoc(doc(db, "mlAccounts", agencyId))
      .then((s) => setConnected(s.data()?.status === "connected"))
      .catch(() => setConnected(false));
  }, [agencyId]);

  const openForm = async () => {
    setOpen(true);
    if (types) return;
    try {
      const fn = httpsCallable<{ vehicleId: string }, { listingTypes: ListingType[] }>(getFunctions(app), "mlListingOptions");
      const { data } = await fn({ vehicleId });
      setTypes(data.listingTypes);
      if (data.listingTypes[0]) setTypeId(data.listingTypes[0].id);
    } catch (e) {
      setLoadError(errText(e, "No pudimos leer los tipos de publicación de tu cuenta."));
    }
  };

  const send = async (validateOnly: boolean) => {
    setBusy(true);
    try {
      const fn = httpsCallable<object, PublishResult>(getFunctions(app), "mlPublishVehicle", { timeout: 120_000 });
      const { data } = await fn({ vehicleId, title, trim, doors: Number(doors), listingTypeId: typeId, validateOnly });
      if (!validateOnly && data.ok && data.itemId) {
        onPublished({ itemId: data.itemId, status: "active", permalink: data.permalink ?? null, listingType: typeId, pushError: null });
        setOpen(false);
      } else {
        setCheck(data);
      }
    } catch (e) {
      setCheck({ ok: false, errors: [errText(e, "No pudimos hablar con Mercado Libre.")] });
    } finally {
      setBusy(false);
    }
  };

  // Cualquier cambio en el formulario invalida la revisión anterior.
  const edit = (fn: () => void) => {
    fn();
    setCheck(null);
  };

  if (linked) {
    const st = ML_STATUS[ml.status ?? ""] ?? { label: "En Mercado Libre", className: "bg-gray-100 text-gray-600" };
    return (
      <section className="flex flex-col gap-3 rounded-xl border-2 border-[#ffe600] bg-card p-4">
        <div className="flex flex-wrap items-start gap-3">
          <Logo />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Mercado Libre</p>
            <p className="text-sm text-muted-foreground">Vinculado. Los cambios se sincronizan solos en los dos sentidos.</p>
          </div>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${st.className}`}>{st.label}</span>
        </div>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-5 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Aviso</dt>
          <dd className="font-mono">{ml.itemId}</dd>
          {ml.listingType && (
            <>
              <dt className="text-muted-foreground">Tipo</dt>
              <dd>{ml.listingType}</dd>
            </>
          )}
        </dl>
        <div className="grid gap-2 text-sm sm:grid-cols-3">
          {[
            ["Precio", "Si lo cambiás en MatchCars, se actualiza en ML, y al revés."],
            ["Pausa", "Si lo pausás en MatchCars, se pausa en ML, y al revés."],
            ["Venta o baja", "Si lo marcás vendido o lo eliminás, el aviso de ML se finaliza."],
          ].map(([t, d]) => (
            <div key={t} className="rounded-lg bg-background px-3 py-2">
              <p className="font-semibold">{t}</p>
              <p className="text-muted-foreground">{d}</p>
            </div>
          ))}
        </div>
        {ml.pushError && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            El último cambio no se pudo pasar a Mercado Libre: {ml.pushError}
          </p>
        )}
        {ml.permalink && (
          <a href={ml.permalink} target="_blank" rel="noreferrer" className="w-fit rounded-lg border border-border px-4 py-2 text-sm font-semibold">
            Ver en Mercado Libre
          </a>
        )}
      </section>
    );
  }

  const blocker =
    vehicle.status !== "available"
      ? "Cuando el auto esté aprobado en MatchCars vas a poder publicarlo en Mercado Libre."
      : !canPublish
        ? "Solo el dueño o un gerente de la agencia pueden publicar en Mercado Libre."
        : connected === false
          ? "connect"
          : null;

  return (
    <section className="flex flex-col gap-4 rounded-xl border-2 border-[#ffe600] bg-card p-4">
      <div className="flex flex-wrap items-start gap-3">
        <Logo />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{open ? "Publicar en Mercado Libre" : "Mercado Libre"}</p>
          <p className="text-sm text-muted-foreground">
            {open
              ? "Completamos todo con los datos del auto. Faltan solo los que pide Mercado Libre y MatchCars no tiene."
              : ml?.status === "closed"
                ? "El aviso anterior está finalizado. Podés volver a publicarlo."
                : "Este auto todavía no está en Mercado Libre. Publicalo desde acá con las mismas fotos, precio y datos."}
          </p>
        </div>
        {!open && <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold text-gray-600">No publicado</span>}
      </div>

      {!open &&
        (blocker === "connect" ? (
          <p className="text-sm">
            Primero conectá tu cuenta en{" "}
            <Link href="/dashboard/stock/mercadolibre" className="font-semibold text-accent hover:underline">
              Importar stock de ML
            </Link>
            .
          </p>
        ) : blocker ? (
          <p className="text-sm text-muted-foreground">{blocker}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button onClick={openForm} disabled={connected === null} className={mlButton}>
              Publicar también en ML
            </button>
            <span className="text-sm text-muted-foreground">La publicación la paga tu cuenta de Mercado Libre.</span>
          </div>
        ))}

      {open && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-semibold sm:col-span-2">
              <span>
                Título del aviso <span className="font-normal text-muted-foreground">{title.length} / 60 caracteres</span>
              </span>
              <input
                value={title}
                maxLength={60}
                onChange={(e) => edit(() => setTitle(e.target.value))}
                className="rounded-lg border border-border bg-white px-3 py-2 font-normal"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold">
              <span>
                Puertas <span className="font-normal text-muted-foreground">Mercado Libre lo exige</span>
              </span>
              <select
                value={doors}
                onChange={(e) => edit(() => setDoors(e.target.value))}
                className={`rounded-lg border px-3 py-2 font-normal ${doors ? "border-border bg-white" : "border-amber-400 bg-amber-50"}`}
              >
                <option value="">Elegí…</option>
                {["2", "3", "4", "5"].map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold">
              <span>
                Versión <span className="font-normal text-muted-foreground">Como figura en Mercado Libre</span>
              </span>
              <input
                value={trim}
                onChange={(e) => edit(() => setTrim(e.target.value))}
                className="rounded-lg border border-border bg-white px-3 py-2 font-normal"
              />
            </label>
          </div>

          <div>
            <p className="text-sm font-semibold">Tipo de publicación</p>
            <p className="mb-2 text-xs text-muted-foreground">Los tipos y precios los da tu cuenta de Mercado Libre.</p>
            {loadError ? (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{loadError}</p>
            ) : !types ? (
              <div className="h-14 animate-pulse rounded-lg bg-background" />
            ) : types.length === 0 ? (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                Tu cuenta de Mercado Libre no tiene tipos de publicación disponibles para autos. Revisá tu cuenta o tu plan en ML.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-3">
                {types.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => edit(() => setTypeId(t.id))}
                    className={`flex flex-col rounded-lg px-3 py-2 text-left text-sm ${
                      typeId === t.id ? "border-2 border-[#2d3277] bg-[#f5f6ff]" : "border border-border bg-white"
                    }`}
                  >
                    <b>{t.name}</b>
                    <span className="text-xs text-muted-foreground">
                      {t.fee ? (t.fee.amount > 0 ? `${t.fee.currency === "USD" ? "US$" : "$"} ${t.fee.amount.toLocaleString("es-AR")}` : "Sin cargo") : "Precio según ML"}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="mb-1.5 text-sm font-semibold">Lo que se manda a Mercado Libre</p>
            <dl className="grid grid-cols-2 gap-2 rounded-lg bg-background px-3 py-2.5 text-sm sm:grid-cols-3">
              {[
                ["Precio", `${vehicle.currency === "USD" ? "US$" : "$"} ${Number(vehicle.price).toLocaleString("es-AR")}`],
                ["Kilómetros", `${Number(vehicle.km || 0).toLocaleString("es-AR")} km`],
                ["Fotos", `${[vehicle.coverImage, ...vehicle.gallery].filter(Boolean).length} fotos`],
                ["Combustible", vehicle.fuelType || "—"],
                ["Caja", vehicle.gearbox || "—"],
                ["Ubicación", [vehicle.city, vehicle.province].filter(Boolean).join(", ") || "—"],
              ].map(([k, val]) => (
                <div key={k}>
                  <dt className="text-xs text-muted-foreground">{k}</dt>
                  <dd className="font-semibold">{val}</dd>
                </div>
              ))}
            </dl>
          </div>

          {check && (
            <div className={`rounded-lg px-3 py-2.5 text-sm ${check.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800"}`}>
              {check.ok ? (
                <>
                  <b>Mercado Libre lo aceptó.</b> Ya podés publicarlo.
                </>
              ) : (
                <>
                  <b>Mercado Libre marcó esto:</b>
                  <ul className="mt-1 list-disc pl-5">
                    {(check.errors ?? []).map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => send(true)}
              disabled={busy || !typeId}
              className="rounded-lg border border-border px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
            >
              {busy && !check?.ok ? "Revisando…" : "Revisar con Mercado Libre"}
            </button>
            <button onClick={() => send(false)} disabled={busy || !check?.ok} className={mlButton}>
              {busy && check?.ok ? "Publicando…" : "Publicar en Mercado Libre"}
            </button>
            <button
              onClick={() => {
                setOpen(false);
                setCheck(null);
              }}
              className="px-3 py-2 text-sm font-semibold text-muted-foreground"
            >
              Cancelar
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            &quot;Revisar&quot; le pregunta a Mercado Libre si el aviso está bien, sin publicarlo ni cobrar nada.
          </p>
        </>
      )}
    </section>
  );
}
