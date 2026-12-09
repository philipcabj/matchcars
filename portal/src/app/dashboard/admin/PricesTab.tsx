// portal/src/app/dashboard/admin/PricesTab.tsx
// Precios de referencia (0km + usados) — admin only. Importa una planilla
// CSV/XLSX con vista previa de diferencias y confirmación, configura la
// sincronización programada y muestra el registro de sincronizaciones.
// Toda la lógica y las escrituras viven en functions/src/prices (callables
// previewPriceImport / commitPriceImport / savePriceSyncConfig): acá solo se
// manda el archivo y se muestran los resultados.
"use client";

import { app, db } from "@/lib/firebase-client";
import { collection, doc, getDoc, getDocs, limit, orderBy, query, type Timestamp } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { useCallback, useEffect, useState } from "react";

type Currency = "ARS" | "USD";
type Frequency = "weekly" | "monthly";

interface FieldChange {
  field: string;
  before: number | null;
  after: number | null;
}
interface VersionChange {
  versionId: string;
  brand: string;
  model: string;
  version: string;
  kind: "new" | "changed";
  changes: FieldChange[];
  externalIdAdded?: string;
}
interface RowError {
  row: number;
  message: string;
  brand?: string;
  model?: string;
  version?: string;
}
interface PlanSummary {
  newVersions: number;
  changedVersions: number;
  unchanged: number;
  errors: number;
  warnings: number;
  writes: number;
}
interface PreviewResult {
  summary: PlanSummary;
  planHash: string;
  changes: VersionChange[];
  errors: RowError[];
  warnings: { versionId: string; label: string; message: string }[];
}
interface SyncLog {
  id: string;
  provider: string;
  trigger: string;
  status: "ok" | "error";
  fileName?: string;
  sourceName?: string;
  summary?: PlanSummary;
  error?: string;
  startedAt?: Timestamp;
}

const MAX_BYTES = 5 * 1024 * 1024;
const today = () => new Date().toISOString().slice(0, 10);
const fmt = (n: number | null) => (n === null ? "—" : n.toLocaleString("es-AR"));
const errorMessage = (e: unknown) => (e instanceof Error ? e.message.replace(/^.*?: /, "") : "Error desconocido");

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("No se pudo leer el archivo."));
    reader.readAsDataURL(file);
  });
}

function downloadTemplate() {
  const year = new Date().getFullYear();
  const years = Array.from({ length: 6 }, (_, i) => String(year - i));
  const header = ["Marca", "Modelo", "Versión", "Código externo", "0km", ...years].join(";");
  const example = ["Toyota", "Corolla", "4P 2,0 XEI CVT", "", "48500", "", "38000", "", "", "", ""].join(";");
  const blob = new Blob(["﻿" + header + "\n" + example + "\n"], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "plantilla-precios.csv";
  a.click();
  URL.revokeObjectURL(url);
}

export function PricesTab() {
  const functions = getFunctions(app, "us-central1");

  // ─── Importación ──────────────────────────────────────────────────────────
  const [file, setFile] = useState<File | null>(null);
  const [currency, setCurrency] = useState<Currency>("USD");
  const [sourceName, setSourceName] = useState("");
  const [sourceDate, setSourceDate] = useState(today());
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [busy, setBusy] = useState<"preview" | "commit" | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  // Cualquier cambio en el archivo u opciones invalida la vista previa.
  const resetPreview = () => {
    setPreview(null);
    setMessage(null);
  };

  const payload = async () => {
    if (!file) throw new Error("Elegí un archivo.");
    if (file.size > MAX_BYTES) throw new Error("El archivo supera los 5 MB.");
    return { fileBase64: await readAsBase64(file), fileName: file.name, currency, sourceName, sourceDate };
  };

  const handlePreview = async () => {
    setBusy("preview");
    setMessage(null);
    setPreview(null);
    try {
      const fn = httpsCallable<object, PreviewResult>(functions, "previewPriceImport", { timeout: 300_000 });
      const { data } = await fn(await payload());
      setPreview(data);
      if (data.summary.writes === 0) setMessage({ text: "No hay nada para cambiar: los precios ya están así." });
    } catch (e) {
      setMessage({ text: errorMessage(e), error: true });
    } finally {
      setBusy(null);
    }
  };

  const handleCommit = async () => {
    if (!preview) return;
    setBusy("commit");
    setMessage(null);
    try {
      const fn = httpsCallable<object, { summary: PlanSummary }>(functions, "commitPriceImport", { timeout: 300_000 });
      const { data } = await fn({ ...(await payload()), planHash: preview.planHash });
      setMessage({
        text: `Guardado: ${data.summary.newVersions} versiones nuevas y ${data.summary.changedVersions} actualizadas.`,
      });
      setPreview(null);
      setFile(null);
      void loadLogs();
    } catch (e) {
      setMessage({ text: errorMessage(e), error: true });
    } finally {
      setBusy(null);
    }
  };

  // ─── Configuración y registro ─────────────────────────────────────────────
  const [frequency, setFrequency] = useState<Frequency>("weekly");
  const [infoautoEnabled, setInfoautoEnabled] = useState(false);
  const [configMessage, setConfigMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [logs, setLogs] = useState<SyncLog[] | null>(null);

  const loadLogs = useCallback(async () => {
    try {
      const snap = await getDocs(query(collection(db, "price_sync_logs"), orderBy("startedAt", "desc"), limit(10)));
      setLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SyncLog, "id">) })));
    } catch {
      setLogs([]);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const snap = await getDoc(doc(db, "config", "priceSync"));
        const data = snap.data();
        if (data?.frequency === "monthly") setFrequency("monthly");
        setInfoautoEnabled(data?.providers?.infoauto?.enabled === true);
      } catch {
        // sin config: quedan los valores por defecto
      }
      await loadLogs();
    })();
  }, [loadLogs]);

  const saveConfig = async (next: { frequency: Frequency; infoautoEnabled: boolean }) => {
    setConfigMessage(null);
    try {
      await httpsCallable(functions, "savePriceSyncConfig")(next);
      setFrequency(next.frequency);
      setInfoautoEnabled(next.infoautoEnabled);
      setConfigMessage({ text: "Configuración guardada." });
    } catch (e) {
      setConfigMessage({ text: errorMessage(e), error: true });
    }
  };

  const canPreview = !!file && sourceName.trim().length >= 2 && !!sourceDate && !busy;

  return (
    <div className="flex flex-col gap-4">
      {/* Importar planilla */}
      <div className="rounded-2xl border border-border bg-card p-4">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-bold">Importar precios (CSV o Excel)</p>
            <p className="text-xs text-muted-foreground">
              Columnas: marca, modelo, versión, código externo (opcional), 0km y un año por columna. Celda vacía = no cambiar; &quot;-&quot; = borrar el valor.
            </p>
          </div>
          <button type="button" onClick={downloadTemplate} className="shrink-0 text-xs font-semibold text-accent underline">
            Descargar plantilla
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground sm:col-span-2">
            Archivo
            <input
              type="file"
              accept=".csv,.xlsx"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                resetPreview();
              }}
              className="text-sm text-foreground"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            Fuente (se muestra en el aviso legal)
            <input
              value={sourceName}
              onChange={(e) => {
                setSourceName(e.target.value);
                resetPreview();
              }}
              placeholder="Ej: Lista de precios Toyota"
              maxLength={80}
              className="rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-foreground outline-none focus:border-accent"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            Fecha de los datos
            <input
              type="date"
              value={sourceDate}
              max={today()}
              onChange={(e) => {
                setSourceDate(e.target.value);
                resetPreview();
              }}
              className="rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-foreground outline-none focus:border-accent"
            />
          </label>
          <div className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            Moneda de los precios
            <div className="flex gap-2">
              {(["USD", "ARS"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setCurrency(c);
                    resetPreview();
                  }}
                  className={`flex-1 rounded-lg border px-3 py-1.5 text-sm font-semibold ${
                    currency === c ? "border-accent bg-accent/10 text-accent" : "border-border text-muted-foreground"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handlePreview}
            disabled={!canPreview}
            className="rounded-lg border border-accent px-4 py-2 text-sm font-semibold text-accent disabled:opacity-50"
          >
            {busy === "preview" ? "Calculando…" : "Previsualizar cambios"}
          </button>
          {preview && preview.summary.writes > 0 && (
            <button
              type="button"
              onClick={handleCommit}
              disabled={!!busy}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-bold text-accent-foreground disabled:opacity-50"
            >
              {busy === "commit" ? "Guardando…" : "Confirmar y guardar"}
            </button>
          )}
        </div>
        {message && <p className={`mt-2 text-xs ${message.error ? "text-error" : "text-success"}`}>{message.text}</p>}

        {preview && <PreviewView preview={preview} />}
      </div>

      {/* Sincronización programada */}
      <div className="rounded-2xl border border-border bg-card p-4">
        <p className="text-sm font-bold">Sincronización automática</p>
        <p className="mb-3 text-xs text-muted-foreground">Corre los lunes a las 6 (hora de Argentina) para los proveedores conectados.</p>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            Frecuencia
            <select
              value={frequency}
              onChange={(e) => saveConfig({ frequency: e.target.value as Frequency, infoautoEnabled })}
              className="rounded-lg border border-border bg-background px-2 py-1.5 text-sm"
            >
              <option value="weekly">Semanal</option>
              <option value="monthly">Mensual (primer lunes)</option>
            </select>
          </label>
          <span className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
            InfoAuto: {infoautoEnabled ? "activo" : "apagado · esperando contrato"}
          </span>
        </div>
        {configMessage && (
          <p className={`mt-2 text-xs ${configMessage.error ? "text-error" : "text-success"}`}>{configMessage.text}</p>
        )}
      </div>

      {/* Registro */}
      <div className="rounded-2xl border border-border bg-card p-4">
        <p className="mb-3 text-sm font-bold">Últimas sincronizaciones</p>
        {!logs && <p className="text-xs text-muted-foreground">Cargando…</p>}
        {logs && logs.length === 0 && <p className="text-xs text-muted-foreground">Todavía no hay registros.</p>}
        {logs && logs.length > 0 && (
          <ul className="flex flex-col divide-y divide-border text-xs">
            {logs.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className={`font-semibold ${l.status === "ok" ? "text-success" : "text-error"}`}>{l.status === "ok" ? "OK" : "Error"}</span>
                <span>{l.startedAt?.toDate().toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}</span>
                <span className="text-muted-foreground">
                  {l.provider === "manual" ? `Archivo ${l.fileName ?? ""}` : l.provider} · {l.trigger === "scheduled" ? "automática" : "manual"}
                </span>
                {l.summary && (
                  <span className="text-muted-foreground">
                    {l.summary.newVersions} nuevas · {l.summary.changedVersions} actualizadas · {l.summary.errors} con error
                  </span>
                )}
                {l.error && <span className="w-full text-error">{l.error}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function PreviewView({ preview }: { preview: PreviewResult }) {
  const { summary } = preview;
  const pills = [
    { label: "Nuevas", value: summary.newVersions },
    { label: "Con cambios", value: summary.changedVersions },
    { label: "Sin cambios", value: summary.unchanged },
    { label: "Con error", value: summary.errors, tone: summary.errors ? "text-error" : "" },
    { label: "Avisos", value: summary.warnings, tone: summary.warnings ? "text-amber-600 dark:text-amber-400" : "" },
  ];
  const shown = (total: number, list: unknown[]) =>
    total > list.length ? <p className="mt-1 text-[11px] text-muted-foreground">Se muestran {list.length} de {total}.</p> : null;

  return (
    <div className="mt-4 flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {pills.map((p) => (
          <div key={p.label} className="rounded-xl border border-border p-2 text-center">
            <p className="text-[11px] text-muted-foreground">{p.label}</p>
            <p className={`text-base font-extrabold ${p.tone ?? ""}`}>{p.value.toLocaleString("es-AR")}</p>
          </div>
        ))}
      </div>

      {preview.errors.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-bold text-error">Filas que no se van a guardar</p>
          <ul className="max-h-48 overflow-auto rounded-lg border border-border text-xs">
            {preview.errors.map((e, i) => (
              <li key={i} className="border-b border-border px-3 py-1.5 last:border-0">
                <span className="font-semibold">Fila {e.row}</span>
                {e.brand && ` · ${e.brand} ${e.model ?? ""} ${e.version ?? ""}`} — {e.message}
              </li>
            ))}
          </ul>
          {shown(summary.errors, preview.errors)}
        </div>
      )}

      {preview.warnings.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-bold text-amber-600 dark:text-amber-400">Cambios grandes (más de 50%): revisalos antes de confirmar</p>
          <ul className="max-h-48 overflow-auto rounded-lg border border-border text-xs">
            {preview.warnings.map((w, i) => (
              <li key={i} className="border-b border-border px-3 py-1.5 last:border-0">
                {w.label} — {w.message}
              </li>
            ))}
          </ul>
          {shown(summary.warnings, preview.warnings)}
        </div>
      )}

      {preview.changes.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-bold">Cambios a guardar</p>
          <div className="max-h-96 overflow-auto rounded-lg border border-border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-card text-left text-muted-foreground">
                <tr>
                  <th className="px-3 py-1.5">Versión</th>
                  <th className="px-3 py-1.5">Campo</th>
                  <th className="px-3 py-1.5 text-right">Antes</th>
                  <th className="px-3 py-1.5 text-right">Después</th>
                </tr>
              </thead>
              <tbody>
                {preview.changes.flatMap((c) => {
                  const rows = c.changes.length ? c.changes : [{ field: "código", before: null, after: null }];
                  return rows.map((f, i) => (
                    <tr key={`${c.versionId}-${f.field}`} className="border-t border-border">
                      <td className="px-3 py-1.5">
                        {i === 0 && (
                          <>
                            {c.kind === "new" && <span className="mr-1 rounded bg-accent/10 px-1 font-semibold text-accent">Nueva</span>}
                            {c.brand} {c.model} <span className="text-muted-foreground">{c.version}</span>
                            {c.externalIdAdded && <span className="text-muted-foreground"> · código {c.externalIdAdded}</span>}
                          </>
                        )}
                      </td>
                      <td className="px-3 py-1.5">{f.field === "0km" ? "0km" : f.field === "código" ? "—" : `Usado ${f.field}`}</td>
                      <td className="px-3 py-1.5 text-right text-muted-foreground">{fmt(f.before)}</td>
                      <td className="px-3 py-1.5 text-right font-semibold">{fmt(f.after)}</td>
                    </tr>
                  ));
                })}
              </tbody>
            </table>
          </div>
          {shown(summary.newVersions + summary.changedVersions, preview.changes)}
        </div>
      )}
    </div>
  );
}
