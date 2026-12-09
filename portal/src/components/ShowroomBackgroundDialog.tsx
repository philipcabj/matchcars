"use client";

// "Fondo de concesionaria": pone el auto de una foto dentro del showroom fijo
// de la agencia (función showroomBackground, functions/src/showroom.ts).
// Primero muestra una vista previa; recién al aplicar se guarda una foto
// nueva, que reemplaza a la elegida en el aviso. La original queda guardada.
// El showroom que se elige acá queda como el de la agencia para todas sus fotos.

import { useEffect, useState } from "react";
import { getFunctions, httpsCallable } from "firebase/functions";
import { app } from "@/lib/firebase-client";
import { cdnImage } from "@/lib/cloudinary";

type Showroom = { id: string; label: string; thumbUrl: string };
type PreviewRes = { previewUrl: string; showroomId: string; showrooms: Showroom[] };
type ApplyRes = { url: string; showroomId: string };

const call = <Req, Res>(name: string) => httpsCallable<Req, Res>(getFunctions(app, "us-central1"), name, { timeout: 180_000 });

function errorText(e: unknown): string {
  const msg = (e as { message?: string })?.message || "";
  return msg && !/^internal$/i.test(msg) ? msg : "No se pudo procesar la foto. Probá de nuevo en un rato.";
}

export function ShowroomBackgroundDialog({
  photos,
  onApply,
  onClose,
}: {
  /** Fotos del aviso (portada primero). */
  photos: string[];
  /** Se llama con la foto elegida y la nueva, para reemplazarla en el formulario. */
  onApply: (oldUrl: string, newUrl: string) => void;
  onClose: () => void;
}) {
  const [photo, setPhoto] = useState(photos[0]);
  // choice = lo que eligió la agencia en esta ventana (dispara una vista
  // previa nueva); showroomId = el que confirmó el servidor (su fijo actual).
  const [choice, setChoice] = useState<string | undefined>();
  const [showroomId, setShowroomId] = useState<string | undefined>();
  const [showrooms, setShowrooms] = useState<Showroom[]>([]);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<"preview" | "apply" | null>("preview");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    call<{ photoUrl: string; showroomId?: string; action: "preview" }, PreviewRes>("showroomBackground")({
      photoUrl: photo,
      showroomId: choice,
      action: "preview",
    })
      .then(({ data }) => {
        if (cancelled) return;
        setPreview(data.previewUrl);
        setShowrooms(data.showrooms);
        setShowroomId(data.showroomId);
      })
      .catch((e) => !cancelled && setError(errorText(e)))
      .finally(() => !cancelled && setBusy(null));
    return () => {
      cancelled = true;
    };
  }, [photo, choice]);

  // Cambiar de foto o de showroom pide una vista previa nueva (el efecto de
  // arriba); acá se limpia la anterior.
  function select(next: { photo?: string; choice?: string }) {
    setBusy("preview");
    setError(null);
    setPreview(null);
    if (next.photo) setPhoto(next.photo);
    if (next.choice) setChoice(next.choice);
  }

  async function apply() {
    setBusy("apply");
    setError(null);
    try {
      const { data } = await call<{ photoUrl: string; showroomId?: string; action: "apply" }, ApplyRes>(
        "showroomBackground"
      )({ photoUrl: photo, showroomId, action: "apply" });
      onApply(photo, data.url);
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={busy ? undefined : onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="showroom-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-full w-full max-w-2xl flex-col gap-4 overflow-auto rounded-2xl bg-card p-6 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p id="showroom-title" className="text-base font-bold">Fondo de concesionaria</p>
            <p className="text-xs text-muted-foreground">
              El auto se pone en el showroom de tu agencia, con tu logo si tenés la marca de agua activada. La foto original no se borra.
            </p>
          </div>
          <button onClick={onClose} disabled={!!busy} aria-label="Cerrar" className="text-xl leading-none text-muted-foreground">
            ×
          </button>
        </div>

        {photos.length > 1 && (
          <div>
            <p className="mb-1.5 text-xs font-semibold">Foto</p>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {photos.map((url) => (
                <button
                  key={url}
                  type="button"
                  disabled={!!busy}
                  onClick={() => url !== photo && select({ photo: url })}
                  className={`h-14 w-20 shrink-0 overflow-hidden rounded-lg border-2 ${url === photo ? "border-accent" : "border-transparent"}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={cdnImage(url, 200)} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-background">
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="Vista previa con fondo de concesionaria" className="h-full w-full object-cover" />
          )}
          {busy === "preview" && (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
              Recortando el auto… puede tardar unos segundos.
            </div>
          )}
        </div>

        {showrooms.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-semibold">Showroom de tu agencia</p>
            <div className="grid grid-cols-3 gap-2">
              {showrooms.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  disabled={!!busy}
                  onClick={() => s.id !== showroomId && select({ choice: s.id })}
                  className={`overflow-hidden rounded-lg border-2 text-left ${s.id === showroomId ? "border-accent" : "border-border"}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={s.thumbUrl} alt="" className="aspect-[4/3] w-full object-cover" />
                  <span className="block px-2 py-1 text-xs">{s.label}</span>
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">El que elijas queda para todas las fotos de tu agencia.</p>
          </div>
        )}

        {error && <p className="text-sm text-error">{error}</p>}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={!!busy} className="rounded-lg border border-border px-4 py-2.5 text-sm font-semibold">
            Cancelar
          </button>
          <button
            type="button"
            onClick={apply}
            disabled={!preview || !!busy}
            className="rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-foreground transition disabled:opacity-60"
          >
            {busy === "apply" ? "Guardando…" : "Usar esta foto"}
          </button>
        </div>
      </div>
    </div>
  );
}
