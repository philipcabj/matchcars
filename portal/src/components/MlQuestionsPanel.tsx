// portal/src/components/MlQuestionsPanel.tsx
// Preguntas de Mercado Libre de un lead + responder (la respuesta se publica en
// el aviso de ML vía la callable mlAnswerQuestion de functions/src/mercadoLibre.ts).
"use client";

import { useAuth } from "@/contexts/AuthContext";
import { parseJsonResponse } from "@/lib/api-client";
import { app } from "@/lib/firebase-client";
import type { MlQuestionItem } from "@/lib/leads";
import { getFunctions, httpsCallable } from "firebase/functions";
import { useEffect, useState } from "react";

const MAX_ANSWER = 2000;

const CLOSED_LABELS: Record<string, string> = {
  CLOSED_UNANSWERED: "Cerrada sin respuesta (el aviso se finalizó)",
  UNDER_REVIEW: "En revisión de Mercado Libre",
  BANNED: "Eliminada por Mercado Libre",
  DELETED: "Eliminada",
};

function fmtDateTime(iso: string | null | undefined) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function waitingLabel(iso: string | null) {
  if (!iso) return "Sin responder";
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `Sin responder · hace ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Sin responder · hace ${hours} h`;
  const days = Math.floor(hours / 24);
  return `Sin responder · hace ${days} día${days === 1 ? "" : "s"}`;
}

export function MlQuestionsPanel({ leadId, onAnswered }: { leadId: string; onAnswered: () => void }) {
  const { getIdToken } = useAuth();
  const [questions, setQuestions] = useState<MlQuestionItem[] | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    (async () => {
      try {
        const token = await getIdToken();
        const res = await fetch(`/api/agency/leads/${leadId}/ml-questions`, { headers: { Authorization: `Bearer ${token}` } });
        const data = await parseJsonResponse<{ questions: MlQuestionItem[] }>(res);
        setQuestions(data.questions);
      } catch (e) {
        setErrors([e instanceof Error ? e.message : "Error desconocido"]);
        setQuestions([]);
      }
    })();
  }, [leadId, getIdToken, reloadKey]);

  const pending = (questions ?? []).filter((q) => q.status === "UNANSWERED");
  // Por defecto se responde la última pregunta sin responder; se puede elegir otra.
  const targetId = target && pending.some((q) => q.id === target) ? target : (pending[pending.length - 1]?.id ?? null);

  const send = async () => {
    const answer = text.trim();
    if (!answer || !targetId) return;
    setSending(true);
    setErrors([]);
    try {
      const fn = httpsCallable<{ leadId: string; questionId: string; text: string }, { ok: boolean; errors?: string[] }>(
        getFunctions(app),
        "mlAnswerQuestion"
      );
      const { data } = await fn({ leadId, questionId: targetId, text: answer });
      if (!data.ok) {
        setErrors(data.errors?.length ? data.errors : ["Mercado Libre no aceptó la respuesta."]);
        return;
      }
      setText("");
      setTarget(null);
      setReloadKey((k) => k + 1);
      onAnswered();
    } catch (e) {
      setErrors([e instanceof Error ? e.message : "No pudimos enviar la respuesta."]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
      <p className="text-sm font-semibold">Preguntas en Mercado Libre</p>
      <div className="flex flex-col gap-2">
        {!questions && <p className="text-sm text-muted-foreground">Cargando preguntas…</p>}
        {questions?.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay preguntas.</p>}
        {questions?.map((q) => {
          const isPending = q.status === "UNANSWERED";
          const isTarget = q.id === targetId;
          return (
            <div key={q.id} className="flex flex-col gap-2">
              <button
                type="button"
                disabled={!isPending}
                onClick={() => setTarget(q.id)}
                className={`max-w-[80%] rounded-2xl rounded-bl-sm border px-3 py-2 text-left text-sm ${
                  isTarget && pending.length > 1 ? "border-[#2d3277] bg-[#f5f6ff]" : "border-border bg-background"
                } disabled:cursor-default`}
              >
                <p>{q.text}</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground">{fmtDateTime(q.createdAt)}</p>
                {isPending && <p className="mt-0.5 text-[11px] font-semibold text-error">{waitingLabel(q.createdAt)}</p>}
                {!isPending && !q.answerText && CLOSED_LABELS[q.status] && (
                  <p className="mt-0.5 text-[11px] text-muted-foreground">{CLOSED_LABELS[q.status]}</p>
                )}
              </button>
              {q.answerText && (
                <div className="max-w-[80%] self-end rounded-2xl rounded-br-sm bg-[#2d3277] px-3 py-2 text-sm text-white">
                  <p>{q.answerText}</p>
                  <p className="mt-0.5 text-[10px] text-white/70">Respondida · {fmtDateTime(q.answeredAt)}</p>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {targetId && (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          {pending.length > 1 && (
            <p className="text-xs text-muted-foreground">
              Hay {pending.length} preguntas sin responder. Tocá una para elegir cuál responder (está marcada la elegida).
            </p>
          )}
          <textarea
            value={text}
            maxLength={MAX_ANSWER}
            onChange={(e) => setText(e.target.value)}
            placeholder="Escribí tu respuesta…"
            className="min-h-24 rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-accent"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="max-w-md text-xs text-muted-foreground">
              La respuesta se publica en Mercado Libre y la ve cualquiera que mire el aviso. No incluyas teléfonos, mails ni
              links: Mercado Libre la rechaza.
            </p>
            <button
              onClick={send}
              disabled={sending || !text.trim()}
              className="rounded-lg bg-[#ffe600] px-4 py-2 text-sm font-bold text-[#2d3277] disabled:opacity-50"
            >
              {sending ? "Enviando…" : "Responder en Mercado Libre"}
            </button>
          </div>
        </div>
      )}
      {errors.length > 0 && (
        <div className="rounded-lg bg-error/10 px-3 py-2 text-sm text-error">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
    </div>
  );
}
