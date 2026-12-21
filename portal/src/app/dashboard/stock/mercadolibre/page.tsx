// portal/src/app/dashboard/stock/mercadolibre/page.tsx
// Importar stock de Mercado Libre. Se llega desde el botón de Stock.
//
// - Conexión: OAuth en functions/src/mercadoLibre.ts (mlOAuthStart → ML →
//   mlOAuthCallback, que vuelve acá con ?ml=connected|cancelled|error). Esta
//   pantalla lee mlAccounts/{agencyId} (sin tokens). Solo el dueño conecta.
// - Lista: mlListItems lee los avisos de "Autos y Camionetas" ya traducidos.
// - Importar: POST /api/agency/mercadolibre/import con los ids elegidos.
"use client";

import { useAuth } from "@/contexts/AuthContext";
import { useAgencyMe } from "@/hooks/useAgencyMe";
import { parseJsonResponse } from "@/lib/api-client";
import { app, db } from "@/lib/firebase-client";
import { BODY_TYPE_OPTIONS } from "@/lib/vehicle";
import { doc, onSnapshot, Timestamp } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";

interface MlAccount {
  status: "connected" | "needs_reconnect";
  mlUserId: string;
  nickname: string | null;
  userType: string | null;
  connectedBy: string;
  connectedAt: Timestamp | null;
}

interface MlItem {
  mlItemId: string;
  mlStatus: string;
  mlPermalink: string;
  title: string;
  brand: string | null;
  model: string | null;
  version: string | null;
  year: number | null;
  km: number;
  price: number;
  currency: "ARS" | "USD";
  bodyType: string | null;
  licensePlate: string | null;
  pictures: string[];
  importedVehicleId: string | null;
  importedCode: number | null;
}

type Filter = "todo" | "faltan" | "ya" | "pausa";

const RETURN_MESSAGES: Record<string, { text: string; tone: "ok" | "warn" }> = {
  connected: { text: "Listo, tu cuenta de Mercado Libre quedó conectada.", tone: "ok" },
  cancelled: { text: "Cancelaste la conexión en Mercado Libre. Podés volver a intentarlo cuando quieras.", tone: "warn" },
  account_in_use: {
    text: "Esa cuenta de Mercado Libre ya está conectada a otra agencia de MatchCars. Usá otra cuenta o escribinos a soporte.",
    tone: "warn",
  },
  not_argentina: { text: "La cuenta de Mercado Libre tiene que ser de Argentina.", tone: "warn" },
  exchange_failed: { text: "No pudimos terminar la conexión con Mercado Libre. Probá de nuevo en unos minutos.", tone: "warn" },
};

const USER_TYPES: Record<string, string> = {
  car_dealer: "Concesionaria",
  normal: "Personal",
  brand: "Marca",
  real_estate_agency: "Inmobiliaria",
};

function returnMessage(params: URLSearchParams) {
  const ml = params.get("ml");
  if (!ml) return null;
  const key = ml === "error" ? params.get("reason") || "exchange_failed" : ml;
  return RETURN_MESSAGES[key] ?? RETURN_MESSAGES.exchange_failed;
}

function errText(e: unknown, fallback: string) {
  return e instanceof Error && e.message ? e.message : fallback;
}

const money = (v: number, c: string) => (c === "USD" ? "US$ " : "$ ") + v.toLocaleString("es-AR");

function MlLogo({ size = 46 }: { size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-[11px] bg-[#ffe600]"
      style={{ width: size, height: size }}
      aria-hidden
    >
      <svg width={size * 0.65} height={size * 0.43} viewBox="0 0 30 20">
        <ellipse cx="15" cy="10" rx="14" ry="9" fill="none" stroke="#2d3277" strokeWidth="2" />
        <path d="M6 11c3-1 5-4 9-4s6 3 9 4" fill="none" stroke="#2d3277" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function Chip({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${className}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}

const mlButtonClass =
  "inline-flex items-center gap-2 rounded-lg bg-[#ffe600] px-4 py-2.5 text-sm font-bold text-[#2d3277] disabled:opacity-60";

export default function MercadoLibreImportPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Cargando…</p>}>
      <MercadoLibreImport />
    </Suspense>
  );
}

function MercadoLibreImport() {
  const searchParams = useSearchParams();
  const { getIdToken } = useAuth();
  const { data: agency, loading: agencyLoading } = useAgencyMe();
  const [account, setAccount] = useState<MlAccount | null>(null);
  const [accountLoading, setAccountLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [message, setMessage] = useState(() => returnMessage(new URLSearchParams(searchParams.toString())));

  const [items, setItems] = useState<MlItem[] | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("todo");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bodyFix, setBodyFix] = useState<Record<string, string>>({});
  const [plateFix, setPlateFix] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const [importedNow, setImportedNow] = useState(0);
  const [result, setResult] = useState<{ ok: number; errors: { title: string; error: string }[] } | null>(null);

  const agencyId = agency?.agencyId;
  const isOwner = agency?.myRole === "owner";
  const canImport = !!agency?.myPermissions.manageStock && !!agency?.mySections.includes("stock");

  useEffect(() => {
    if (window.location.search.includes("ml=")) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  useEffect(() => {
    if (!agencyId) return;
    return onSnapshot(
      doc(db, "mlAccounts", agencyId),
      (snap) => {
        setAccount(snap.exists() ? (snap.data() as MlAccount) : null);
        setAccountLoading(false);
      },
      (err) => {
        console.error("mlAccounts", err);
        setAccountLoading(false);
      }
    );
  }, [agencyId]);

  const fetchItems = useCallback(async () => {
    const list = httpsCallable<object, { items: MlItem[] }>(getFunctions(app), "mlListItems", { timeout: 120_000 });
    return (await list({})).data.items;
  }, []);

  // "Volver a leer" / "Reintentar" (desde un click).
  const loadItems = async () => {
    setListLoading(true);
    setListError(null);
    try {
      setItems(await fetchItems());
      setSelected(new Set());
    } catch (e) {
      setListError(errText(e, "No pudimos leer tus publicaciones de Mercado Libre."));
    } finally {
      setListLoading(false);
    }
  };

  // Primera lectura apenas hay cuenta conectada: el estado solo cambia cuando
  // llega la respuesta; mientras tanto "cargando" se deduce de items === null.
  const connected = account?.status === "connected";
  const shouldAutoLoad = connected && canImport;
  useEffect(() => {
    if (!shouldAutoLoad) return;
    let cancelled = false;
    fetchItems()
      .then((list) => !cancelled && setItems(list))
      .catch((e) => !cancelled && setListError(errText(e, "No pudimos leer tus publicaciones de Mercado Libre.")));
    return () => {
      cancelled = true;
    };
  }, [shouldAutoLoad, fetchItems]);
  const firstLoad = items === null && !listError;

  const connect = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const start = httpsCallable<{ returnTo: string }, { url: string }>(getFunctions(app), "mlOAuthStart");
      const { data } = await start({ returnTo: "portal" });
      window.location.href = data.url;
    } catch (e) {
      setMessage({ text: errText(e, "No se pudo iniciar la conexión."), tone: "warn" });
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      await httpsCallable(getFunctions(app), "mlDisconnect")({});
      setConfirmDisconnect(false);
      setItems(null);
      setMessage({ text: "Mercado Libre desconectado. Los autos que ya importaste siguen en tu stock.", tone: "ok" });
    } catch (e) {
      setMessage({ text: errText(e, "No se pudo desconectar."), tone: "warn" });
    } finally {
      setBusy(false);
    }
  };

  const isDone = (i: MlItem) => !!i.importedVehicleId;
  const needsBody = (i: MlItem) => !i.bodyType && !bodyFix[i.mlItemId];

  const visible = useMemo(
    () =>
      (items ?? []).filter((i) =>
        filter === "todo" ? true : filter === "faltan" ? !isDone(i) : filter === "ya" ? isDone(i) : i.mlStatus === "paused"
      ),
    [items, filter]
  );
  const pending = (items ?? []).filter((i) => !isDone(i));
  const sel = pending.filter((i) => selected.has(i.mlItemId));
  const missingBody = sel.filter(needsBody).length;
  const limit = agency?.usage.vehicles.limit ?? null;
  const free = limit === null ? Infinity : Math.max(0, limit - (agency?.usage.vehicles.used ?? 0) - importedNow);
  const over = sel.length > free;

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const runImport = async () => {
    setImporting(true);
    setResult(null);
    try {
      const token = await getIdToken();
      const res = await fetch("/api/agency/mercadolibre/import", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          items: sel.map((i) => ({
            itemId: i.mlItemId,
            bodyType: bodyFix[i.mlItemId] || undefined,
            licensePlate: plateFix[i.mlItemId]?.trim() || undefined,
          })),
        }),
      });
      const data = await parseJsonResponse<{ results: { itemId: string; vehicleId?: string; error?: string }[] }>(res);
      const byId = new Map(data.results.map((r) => [r.itemId, r]));
      const ok = data.results.filter((r) => r.vehicleId).length;
      setItems((prev) =>
        (prev ?? []).map((i) => {
          const r = byId.get(i.mlItemId);
          return r?.vehicleId ? { ...i, importedVehicleId: r.vehicleId, bodyType: i.bodyType || bodyFix[i.mlItemId] || null } : i;
        })
      );
      setSelected(new Set());
      setImportedNow((n) => n + ok);
      setResult({
        ok,
        errors: data.results
          .filter((r) => r.error)
          .map((r) => ({ title: items?.find((i) => i.mlItemId === r.itemId)?.title ?? r.itemId, error: r.error! })),
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setResult({ ok: 0, errors: [{ title: "Importación", error: errText(e, "No se pudo importar.") }] });
    } finally {
      setImporting(false);
    }
  };

  const loading = agencyLoading || (!!agencyId && accountLoading);
  const connectedByName = account
    ? agency?.members.find((m) => m.uid === account.connectedBy)?.name ||
      agency?.members.find((m) => m.uid === account.connectedBy)?.email ||
      null
    : null;
  const connectedAt = account?.connectedAt?.toDate().toLocaleDateString("es-AR", { day: "numeric", month: "short", year: "numeric" });

  const dockText = (() => {
    const freeTxt = free === Infinity ? "" : ` Te quedan ${free} lugar${free === 1 ? "" : "es"} en tu plan.`;
    if (!sel.length) return <>Marcá los autos que querés traer.{freeTxt}</>;
    if (over)
      return (
        <span className="font-semibold text-error">
          Marcaste {sel.length} y tu plan solo tiene lugar para {free}. Desmarcá algunos o mejorá tu plan.
        </span>
      );
    if (missingBody)
      return (
        <>
          <b className="text-foreground">{sel.length}</b> marcados ·{" "}
          <span className="font-semibold text-error">{missingBody} sin carrocería</span>: completala para poder importar.
        </>
      );
    return (
      <>
        <b className="text-foreground">{sel.length}</b> marcados · entran como <b className="text-foreground">En revisión</b>.
      </>
    );
  })();

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 pb-28">
      <div>
        <Link href="/dashboard/stock" className="text-sm text-muted-foreground hover:underline">
          ← Volver a Stock
        </Link>
        <h1 className="mt-1 text-2xl font-bold">Importar stock de Mercado Libre</h1>
        <p className="mt-1 max-w-[62ch] text-sm text-muted-foreground">
          Traé tus autos publicados en Mercado Libre para tener todo tu stock en MatchCars. Los autos importados pasan por
          revisión antes de publicarse, como cualquier alta.
        </p>
      </div>

      {message && (
        <div
          className={`rounded-lg px-4 py-3 text-sm ${message.tone === "ok" ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-800"}`}
        >
          {message.text}
        </div>
      )}

      <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
        {loading ? (
          <div className="h-24 animate-pulse rounded-lg bg-background" />
        ) : !account ? (
          <>
            <div className="flex flex-wrap items-start gap-3.5">
              <MlLogo />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Cuenta de Mercado Libre</p>
                <p className="text-sm text-muted-foreground">
                  Todavía no conectaste tu cuenta.{!isOwner && " La conecta el dueño de la agencia."}
                </p>
              </div>
              <Chip className="bg-gray-100 text-gray-600">Sin conectar</Chip>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {[
                ["Conectás tu cuenta", "Entrás a Mercado Libre y autorizás a MatchCars. No vemos tu contraseña."],
                ["Elegís qué autos traer", "Te mostramos tus publicaciones activas y pausadas para que marques cuáles importar."],
                ["Entran a revisión", "Se cargan con fotos, precio y datos. Cuando se aprueban, se publican en MatchCars."],
              ].map(([title, text], i) => (
                <div key={title} className="border-t-2 border-border pt-2.5">
                  <span className="font-mono text-xs font-medium text-accent">{i + 1}</span>
                  <p className="text-sm font-semibold">{title}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{text}</p>
                </div>
              ))}
            </div>
            {isOwner ? (
              <div className="flex flex-wrap items-center gap-3">
                <button onClick={connect} disabled={busy} className={mlButtonClass}>
                  {busy ? "Abriendo Mercado Libre…" : "Conectar Mercado Libre"}
                </button>
                <span className="text-sm text-muted-foreground">Tarda menos de un minuto. Podés desconectarla cuando quieras.</span>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Avisale al dueño de la agencia para que la conecte.</p>
            )}
          </>
        ) : account.status === "needs_reconnect" ? (
          <>
            <div className="flex flex-wrap items-start gap-3.5">
              <MlLogo />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Cuenta de Mercado Libre</p>
                <p className="text-sm text-muted-foreground">{account.nickname}</p>
              </div>
              <Chip className="bg-amber-100 text-amber-800">Hay que reconectar</Chip>
            </div>
            <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
              La conexión con Mercado Libre venció o se revocó el acceso. Volvé a conectarla para seguir importando.
            </p>
            {isOwner ? (
              <div>
                <button onClick={connect} disabled={busy} className={mlButtonClass}>
                  Volver a conectar
                </button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Avisale al dueño de la agencia para que la vuelva a conectar.</p>
            )}
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-start gap-3.5">
              <MlLogo />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Cuenta de Mercado Libre</p>
                <p className="text-sm text-muted-foreground">Conectada.</p>
              </div>
              <Chip className="bg-green-100 text-green-700">Conectada</Chip>
            </div>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-5 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Usuario de ML</dt>
              <dd className="font-mono">{account.nickname || account.mlUserId}</dd>
              {account.userType && (
                <>
                  <dt className="text-muted-foreground">Tipo de cuenta</dt>
                  <dd>{USER_TYPES[account.userType] ?? account.userType}</dd>
                </>
              )}
              {connectedAt && (
                <>
                  <dt className="text-muted-foreground">Conectada</dt>
                  <dd>
                    {connectedAt}
                    {connectedByName && ` por ${connectedByName}`}
                  </dd>
                </>
              )}
            </dl>
            <div className="flex flex-wrap gap-2">
              {canImport && (
                <button
                  onClick={() => void loadItems()}
                  disabled={listLoading || firstLoad}
                  className="rounded-lg border border-border px-4 py-2 text-sm font-semibold disabled:opacity-60"
                >
                  {listLoading || firstLoad ? "Leyendo…" : "Volver a leer publicaciones"}
                </button>
              )}
              {isOwner &&
                (confirmDisconnect ? (
                  <div className="flex w-full flex-wrap items-center gap-2.5 rounded-lg bg-background p-3 text-sm">
                    <span className="min-w-0 flex-1">
                      ¿Desconectar Mercado Libre? Los autos ya importados quedan en tu stock.
                    </span>
                    <button
                      onClick={() => setConfirmDisconnect(false)}
                      disabled={busy}
                      className="rounded-lg border border-border px-4 py-2 font-semibold"
                    >
                      Cancelar
                    </button>
                    <button onClick={disconnect} disabled={busy} className="rounded-lg bg-error px-4 py-2 font-semibold text-white">
                      Desconectar
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => setConfirmDisconnect(true)}
                    className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-error"
                  >
                    Desconectar
                  </button>
                ))}
            </div>
          </>
        )}
      </section>

      {result && (
        <div className="flex flex-col gap-1.5">
          {result.ok > 0 && (
            <div className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
              <p className="font-semibold">
                Listo: importaste {result.ok} auto{result.ok === 1 ? "" : "s"}.
              </p>
              Quedaron en Stock como &quot;En revisión&quot;. Las fotos se copian a MatchCars en unos minutos.
            </div>
          )}
          {result.errors.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <p className="font-semibold">No se pudo importar:</p>
              <ul className="mt-1 list-disc pl-5">
                {result.errors.map((e) => (
                  <li key={e.title}>
                    {e.title}: {e.error}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {connected && canImport && (
        <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
          <div>
            <p className="font-semibold">Tus publicaciones de autos en Mercado Libre</p>
            <p className="text-sm text-muted-foreground">
              Solo &quot;Autos y Camionetas&quot;. Las publicaciones finalizadas no aparecen.
            </p>
          </div>

          {firstLoad || (listLoading && items === null) ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-muted-foreground">Leyendo tus publicaciones de Mercado Libre…</p>
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-16 animate-pulse rounded-lg bg-background" />
              ))}
            </div>
          ) : listError ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
              <span className="min-w-0 flex-1">{listError}</span>
              <button onClick={() => void loadItems()} className="rounded-lg border border-amber-300 px-3 py-1.5 font-semibold">
                Reintentar
              </button>
            </div>
          ) : items && items.length === 0 ? (
            <p className="rounded-lg bg-background px-3 py-4 text-sm text-muted-foreground">
              No encontramos autos activos ni pausados en tu cuenta de Mercado Libre.
            </p>
          ) : items ? (
            <>
              <div className="grid gap-2.5 sm:grid-cols-3">
                {[
                  [items.length, "autos en Mercado Libre", ""],
                  [items.length - pending.length, "ya están en MatchCars", ""],
                  [pending.length, "para importar", "text-accent"],
                ].map(([n, label, cls]) => (
                  <div key={label as string} className="rounded-lg bg-background px-3 py-2.5">
                    <b className={`block text-2xl leading-tight ${cls}`}>{n}</b>
                    <span className="text-sm text-muted-foreground">{label}</span>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ["todo", "Todos"],
                      ["faltan", "Para importar"],
                      ["ya", "Ya en MatchCars"],
                      ["pausa", "Pausados en ML"],
                    ] as [Filter, string][]
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      onClick={() => setFilter(k)}
                      className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                        filter === k ? "border-foreground bg-foreground text-white" : "border-border bg-card"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {pending.length > 0 && (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="h-5 w-5 accent-[var(--accent)]"
                      checked={pending.length > 0 && pending.every((i) => selected.has(i.mlItemId))}
                      onChange={(e) => setSelected(e.target.checked ? new Set(pending.map((i) => i.mlItemId)) : new Set())}
                    />
                    Marcar todos los que faltan
                  </label>
                )}
              </div>

              <div className="flex flex-col overflow-hidden rounded-xl border border-border">
                {visible.length === 0 && <p className="p-4 text-sm text-muted-foreground">No hay autos en este filtro.</p>}
                {visible.map((i) => {
                  const done = isDone(i);
                  const checked = selected.has(i.mlItemId);
                  const showFix = !done && checked && (!i.bodyType || !i.licensePlate);
                  const name = [i.brand, i.model, i.version].filter(Boolean).join(" ") || i.title;
                  return (
                    <div
                      key={i.mlItemId}
                      className={`grid grid-cols-[24px_72px_minmax(0,1fr)] items-center gap-3 border-t border-border px-3.5 py-3 first:border-t-0 sm:grid-cols-[24px_92px_minmax(0,1fr)_auto] ${
                        done ? "bg-gray-50/60" : ""
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="h-5 w-5 accent-[var(--accent)]"
                        checked={checked}
                        disabled={done}
                        onChange={(e) => toggle(i.mlItemId, e.target.checked)}
                        aria-label={`Importar ${name}`}
                      />
                      <div className={`h-[50px] w-[72px] overflow-hidden rounded-lg bg-background sm:h-[62px] sm:w-[92px] ${done ? "opacity-60" : ""}`}>
                        {i.pictures[0] && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={i.pictures[0]} alt="" className="h-full w-full object-cover" loading="lazy" />
                        )}
                      </div>
                      <div className={`min-w-0 ${done ? "opacity-70" : ""}`}>
                        <p className="truncate text-sm font-semibold">{name}</p>
                        <p className="text-xs text-muted-foreground">
                          {[i.year, `${i.km.toLocaleString("es-AR")} km`, i.bodyType || bodyFix[i.mlItemId] || "Carrocería sin definir"]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {i.mlStatus === "paused" ? (
                            <Chip className="bg-gray-100 text-gray-600">Pausada en ML</Chip>
                          ) : (
                            <Chip className="bg-green-100 text-green-700">Activa en ML</Chip>
                          )}
                          {done && (
                            <Chip className="bg-blue-100 text-blue-700">
                              Ya en MatchCars{i.importedCode ? ` · #${i.importedCode}` : ""}
                            </Chip>
                          )}
                          {!done && needsBody(i) && <Chip className="bg-amber-100 text-amber-800">Falta la carrocería</Chip>}
                        </div>
                      </div>
                      <div className="col-start-3 whitespace-nowrap text-sm font-bold sm:col-start-auto sm:text-right">
                        {money(i.price, i.currency)}
                        <a
                          href={i.mlPermalink}
                          target="_blank"
                          rel="noreferrer"
                          className="ml-2 text-xs font-medium text-muted-foreground hover:underline sm:ml-0 sm:block"
                        >
                          Ver en ML
                        </a>
                      </div>
                      {showFix && (
                        <div className="col-span-3 flex flex-wrap items-end gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 sm:col-span-2 sm:col-start-3">
                          {!i.bodyType && (
                            <label className="flex flex-col gap-1 text-xs font-semibold text-amber-900">
                              Carrocería
                              <select
                                value={bodyFix[i.mlItemId] ?? ""}
                                onChange={(e) => setBodyFix((p) => ({ ...p, [i.mlItemId]: e.target.value }))}
                                className="min-w-[150px] rounded-lg border border-border bg-white px-2.5 py-2 text-sm font-normal text-foreground"
                              >
                                <option value="">Elegí…</option>
                                {BODY_TYPE_OPTIONS.map((o) => (
                                  <option key={o}>{o}</option>
                                ))}
                              </select>
                            </label>
                          )}
                          {!i.licensePlate && (
                            <label className="flex flex-col gap-1 text-xs font-semibold text-amber-900">
                              Patente (opcional)
                              <input
                                value={plateFix[i.mlItemId] ?? ""}
                                onChange={(e) => setPlateFix((p) => ({ ...p, [i.mlItemId]: e.target.value.toUpperCase() }))}
                                placeholder="AB123CD"
                                maxLength={10}
                                className="w-[150px] rounded-lg border border-border bg-white px-2.5 py-2 text-sm font-normal text-foreground"
                              />
                            </label>
                          )}
                          <p className="basis-full text-xs text-amber-800">
                            {!i.bodyType
                              ? "En Mercado Libre figura como un tipo que MatchCars no tiene: elegí el más parecido."
                              : "Mercado Libre no trajo la patente. Es opcional y no se muestra en la publicación."}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </section>
      )}

      {connected && !canImport && (
        <p className="rounded-lg bg-background px-3 py-2.5 text-sm text-muted-foreground">
          Tu rol no tiene permiso para cargar autos. Pedile al dueño de la agencia que importe el stock.
        </p>
      )}

      {connected && canImport && items && pending.length > 0 && (
        <div className="fixed bottom-0 left-60 right-0 z-20 border-t border-border bg-card px-6 py-3 shadow-[0_-6px_20px_rgba(17,24,39,0.06)]">
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">{dockText}</p>
            <button
              onClick={runImport}
              disabled={!sel.length || over || missingBody > 0 || importing}
              className="rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-accent-foreground disabled:opacity-45"
            >
              {importing ? "Importando…" : sel.length ? `Importar ${sel.length} auto${sel.length === 1 ? "" : "s"}` : "Importar"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
