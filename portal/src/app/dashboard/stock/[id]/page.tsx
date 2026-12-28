// portal/src/app/dashboard/stock/[id]/page.tsx
// Detalle de solo lectura de un auto — antes esta ruta ERA el formulario de
// edición (no existía forma de solo "ver" un auto). Ahora edición vive en
// /stock/[id]/edit.
"use client";

import { cdnImage } from "@/lib/cloudinary";
import { FlyerButton } from "@/components/FlyerButton";
import { MercadoLibreCard } from "@/components/MercadoLibreCard";
import { useAuth } from "@/contexts/AuthContext";
import { useAgencyMe } from "@/hooks/useAgencyMe";
import { parseJsonResponse } from "@/lib/api-client";
import { canTrackExpenses } from "@/lib/plans";
import { STATUS_LABELS, TOGGLE_FIELDS, VehicleDetail } from "@/lib/vehicle";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

interface TimelineEvent {
  at: string;
  icon: string;
  label: string;
  detail?: string;
}

// Timeline derivado 100% de campos que ya existían (createdAt, approvedAt,
// rejectedAt, deletedAt, soldAt, priceHistory, sales/{id}) — no se persiste
// nada nuevo, así que la app no tiene que escribir un solo evento extra
// para que esto funcione.
function buildTimeline(vehicle: VehicleDetail): TimelineEvent[] {
  const events: TimelineEvent[] = [];

  if (vehicle.createdAt) {
    events.push({ at: vehicle.createdAt, icon: "＋", label: "Publicación cargada" });
  }
  for (const h of vehicle.priceHistory) {
    if (!h.changedAt) continue;
    events.push({ at: h.changedAt, icon: "$", label: "Precio actualizado", detail: `${h.currency} ${Number(h.price).toLocaleString("es-AR")}` });
  }
  if (vehicle.approvedAt) {
    events.push({ at: vehicle.approvedAt, icon: "✓", label: "Aprobada por moderación — publicada" });
  }
  if (vehicle.rejectedAt) {
    events.push({ at: vehicle.rejectedAt, icon: "✕", label: "Rechazada", detail: vehicle.rejectionReason ?? undefined });
  }
  if (vehicle.soldAt) {
    events.push({
      at: vehicle.soldAt,
      icon: "🤝",
      label: vehicle.status === "reserved" ? "Venta iniciada — esperando confirmación" : "Vendida",
    });
  }
  if (vehicle.sale?.confirmedAt) {
    events.push({
      at: vehicle.sale.confirmedAt,
      icon: "🚗",
      label: vehicle.sale.confirmedAutomatically ? "Entrega confirmada automáticamente (sin respuesta del comprador)" : "Entrega confirmada por el comprador",
    });
  }
  if (vehicle.deletedAt) {
    events.push({ at: vehicle.deletedAt, icon: "🗑", label: "Eliminada" });
  }

  return events.sort((a, b) => a.at.localeCompare(b.at));
}

function Lightbox({ photos, index, onClose, onNavigate }: { photos: string[]; index: number; onClose: () => void; onNavigate: (i: number) => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft") onNavigate((index - 1 + photos.length) % photos.length);
      if (e.key === "ArrowRight") onNavigate((index + 1) % photos.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, photos.length, onClose, onNavigate]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4" onClick={onClose}>
      <button
        type="button"
        onClick={onClose}
        className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-lg text-white"
      >
        ×
      </button>
      {photos.length > 1 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onNavigate((index - 1 + photos.length) % photos.length);
          }}
          className="absolute left-2 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-xl text-white sm:left-4"
        >
          ‹
        </button>
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={cdnImage(photos[index], 1600)}
        alt=""
        className="max-h-[85vh] max-w-full rounded-lg object-contain"
        onClick={(e) => e.stopPropagation()}
      />
      {photos.length > 1 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onNavigate((index + 1) % photos.length);
          }}
          className="absolute right-2 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-xl text-white sm:right-4"
        >
          ›
        </button>
      )}
      {photos.length > 1 && (
        <p className="absolute bottom-4 text-xs font-semibold text-white/80">
          {index + 1} / {photos.length}
        </p>
      )}
    </div>
  );
}

export default function VehicleDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { getIdToken } = useAuth();
  const { data: agency } = useAgencyMe();
  const [vehicle, setVehicle] = useState<VehicleDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [togglingVisibility, setTogglingVisibility] = useState(false);

  const toggleVisibility = async () => {
    if (!vehicle) return;
    setTogglingVisibility(true);
    try {
      const token = await getIdToken();
      const nextPublished = vehicle.published === false;
      const res = await fetch(`/api/agency/vehicles/${id}/visibility`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ published: nextPublished }),
      });
      await parseJsonResponse(res);
      setVehicle((prev) => (prev ? { ...prev, published: nextPublished } : prev));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error desconocido");
    } finally {
      setTogglingVisibility(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setError(null);
    try {
      const token = await getIdToken();
      const res = await fetch(`/api/agency/vehicles/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
      await parseJsonResponse(res);
      router.replace("/dashboard/stock");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error desconocido");
      setDeleting(false);
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const token = await getIdToken();
        const res = await fetch(`/api/agency/vehicles/${id}`, { headers: { Authorization: `Bearer ${token}` } });
        setVehicle(await parseJsonResponse<VehicleDetail>(res));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Error desconocido");
      }
    })();
  }, [id, getIdToken]);

  if (error) return <p className="text-sm text-error">No pudimos abrir este auto: {error}</p>;
  if (!vehicle) return <p className="text-sm text-muted-foreground">Cargando…</p>;

  const isPaused = vehicle.status === "available" && vehicle.published === false;
  const statusInfo = isPaused
    ? { label: "Pausado", className: "bg-amber-500/15 text-amber-600" }
    : STATUS_LABELS[vehicle.status] ?? { label: vehicle.status, className: "bg-muted/20 text-muted-foreground" };
  const activeToggles = TOGGLE_FIELDS.filter((t) => vehicle.toggles[t.key]);
  const isRejected = ["rejected", "rejected_limit", "blocked", "deleted"].includes(vehicle.status);
  const photos = [vehicle.coverImage, ...vehicle.gallery].filter(Boolean) as string[];
  const timeline = buildTimeline(vehicle);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <div className="flex items-center justify-between">
        <Link href="/dashboard/stock" className="text-xs font-semibold text-accent">
          ← Volver a Stock
        </Link>
        <div className="flex gap-2">
          <FlyerButton vehicle={vehicle} />
          <Link
            href={`/ficha/${id}`}
            target="_blank"
            className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-foreground"
          >
            Ficha PDF
          </Link>
          <Link
            href={`/dashboard/stock/${id}/edit`}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground"
          >
            Editar
          </Link>
          {vehicle.status === "available" && (
            <button
              type="button"
              onClick={toggleVisibility}
              disabled={togglingVisibility}
              className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-foreground disabled:opacity-50"
            >
              {vehicle.published === false ? "Republicar" : "Pausar"}
            </button>
          )}
          {vehicle.status !== "deleted" && (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="rounded-lg border border-error/40 px-4 py-2 text-sm font-semibold text-error"
            >
              Eliminar
            </button>
          )}
        </div>
      </div>

      {confirmingDelete && (
        <div className="rounded-xl border border-error/40 bg-error/5 p-4">
          <p className="text-sm font-semibold text-error">¿Eliminar esta publicación?</p>
          <p className="mt-1 text-xs text-muted-foreground">Esta acción no se puede deshacer.</p>
          <div className="mt-3 flex justify-end gap-2">
            <button
              onClick={() => setConfirmingDelete(false)}
              className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground"
            >
              Cancelar
            </button>
            <button
              onClick={handleDelete}
              disabled={deleting}
              className="rounded-lg bg-error px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              {deleting ? "Eliminando…" : "Sí, eliminar"}
            </button>
          </div>
        </div>
      )}

      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-bold">
            {vehicle.brand} {vehicle.model} {vehicle.year}
          </h1>
          {vehicle.publicationCode && <span className="font-mono text-xs text-muted-foreground">#{vehicle.publicationCode}</span>}
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusInfo.className}`}>{statusInfo.label}</span>
        </div>
        {vehicle.version && <p className="text-sm text-muted-foreground">{vehicle.version}</p>}
      </div>

      {isRejected && vehicle.rejectionReason && (
        <div className="rounded-xl border border-error/30 bg-error/10 p-4">
          <p className="text-sm font-semibold text-error">{vehicle.status === "deleted" ? "Motivo de la eliminación" : "Motivo del rechazo"}</p>
          <p className="mt-1 text-sm text-error">{vehicle.rejectionReason}</p>
        </div>
      )}

      {vehicle.status === "a_preparar" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
          <div>
            <p className="text-sm font-semibold text-amber-700">Falta completarlo para publicar</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Este auto entró como parte de pago de una venta — todavía no está en revisión ni visible para compradores.
              Completá los datos que falten (combustible, caja, ubicación, más fotos) y guardá para mandarlo a revisión.
            </p>
          </div>
          <Link
            href={`/dashboard/stock/${id}/edit`}
            className="shrink-0 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground"
          >
            Completar y publicar
          </Link>
        </div>
      )}

      {vehicle.coverImage && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={cdnImage(vehicle.coverImage, 1200)}
          alt=""
          onClick={() => setLightboxIndex(0)}
          className="h-64 w-full cursor-zoom-in rounded-2xl object-cover"
        />
      )}
      {vehicle.gallery.length > 0 && (
        <div className="flex gap-2 overflow-x-auto">
          {vehicle.gallery.map((url, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={url}
              src={cdnImage(url, 400)}
              alt=""
              onClick={() => setLightboxIndex(i + 1)}
              className="h-20 w-28 shrink-0 cursor-zoom-in rounded-lg object-cover"
            />
          ))}
        </div>
      )}
      {lightboxIndex !== null && (
        <Lightbox photos={photos} index={lightboxIndex} onClose={() => setLightboxIndex(null)} onNavigate={setLightboxIndex} />
      )}
      {vehicle.video && (
        <video src={vehicle.video} controls className="h-56 w-full rounded-2xl bg-black object-contain" />
      )}

      {vehicle.status !== "deleted" && (
        <MercadoLibreCard
          vehicleId={id}
          vehicle={vehicle}
          agency={agency}
          onPublished={(ml) => setVehicle((prev) => (prev ? { ...prev, mercadoLibre: ml } : prev))}
        />
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-3">
          <p className="text-xs text-muted-foreground">Precio</p>
          <p className="text-base font-bold">
            {vehicle.currency} {Number(vehicle.price).toLocaleString("es-AR")}
          </p>
        </div>
        <div className="rounded-xl border border-border bg-card p-3">
          <p className="text-xs text-muted-foreground">Kilómetros</p>
          <p className="text-base font-bold">{vehicle.km ? Number(vehicle.km).toLocaleString("es-AR") : "—"}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-3">
          <p className="text-xs text-muted-foreground">Vistas</p>
          <p className="text-base font-bold">{vehicle.views}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-3">
          <p className="text-xs text-muted-foreground">Me gusta</p>
          <p className="text-base font-bold">{vehicle.likesCount}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-3">
        <div>
          <p className="text-xs text-muted-foreground">Combustible</p>
          <p className="text-sm font-semibold">{vehicle.fuelType || "—"}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Caja</p>
          <p className="text-sm font-semibold">{vehicle.gearbox || "—"}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Ubicación</p>
          <p className="text-sm font-semibold">{[vehicle.city, vehicle.province].filter(Boolean).join(", ") || "—"}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Patente / Dominio</p>
          <p className="font-mono text-sm font-semibold">{vehicle.licensePlate || "—"}</p>
        </div>
      </div>

      {vehicle.description && (
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="mb-1 text-xs font-semibold text-muted-foreground">Descripción</p>
          <p className="text-sm">{vehicle.description}</p>
        </div>
      )}

      {activeToggles.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="mb-2 text-xs font-semibold text-muted-foreground">Características</p>
          <div className="flex flex-wrap gap-2">
            {activeToggles.map((t) => (
              <span key={t.key} className="rounded-full bg-background px-3 py-1 text-xs">
                ✓ {t.label}
              </span>
            ))}
          </div>
        </div>
      )}

      {agency && canTrackExpenses(agency.plan) && agency.mySections.includes("costos") && (
        <Link
          href="/dashboard/costos"
          className="flex items-center justify-between rounded-xl border border-border bg-card p-4 text-sm transition hover:border-accent"
        >
          <div>
            <p className="font-semibold">Costos y margen</p>
            <p className="text-xs text-muted-foreground">
              {vehicle.purchasePrice != null
                ? `Costo cargado: ${vehicle.currency} ${(vehicle.purchasePrice + vehicle.expensesTotal).toLocaleString("es-AR")}`
                : "Sin costo cargado todavía"}
            </p>
          </div>
          <span className="text-accent">Gestionar en Costos →</span>
        </Link>
      )}

      {timeline.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="mb-3 text-xs font-semibold text-muted-foreground">Historial de la unidad</p>
          <div className="flex flex-col gap-3">
            {timeline.map((ev, i) => (
              <div key={i} className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-background text-xs">{ev.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="text-sm font-semibold">{ev.label}</p>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {new Date(ev.at).toLocaleDateString("es-AR", { day: "2-digit", month: "short", year: "numeric" })}
                    </span>
                  </div>
                  {ev.detail && <p className="text-xs text-muted-foreground">{ev.detail}</p>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
