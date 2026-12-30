export function toMs(ts: any): number {
  if (!ts) return 0;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  return typeof ts.seconds === "number" ? ts.seconds * 1000 : 0;
}

const pad = (n: number) => String(n).padStart(2, "0");
const DAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export function hourLabel(ts: any): string {
  const ms = toMs(ts);
  if (!ms) return "";
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// "Hoy", "Ayer", "Lunes" (última semana), "12 dic" o "12 dic 2025".
export function dayLabel(ts: any, now = new Date()): string {
  const ms = toMs(ts);
  if (!ms) return "";
  const d = new Date(ms);
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(d)) / 86400000);
  if (days <= 0) return "Hoy";
  if (days === 1) return "Ayer";
  if (days < 7) return DAYS[d.getDay()];
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? "" : ` ${d.getFullYear()}`}`;
}

export const whenLabel = (ts: any) => (dayLabel(ts) === "Hoy" ? hourLabel(ts) : dayLabel(ts));

export const toDay = (ms: number) => { const d = new Date(ms); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };

// "31/12/2027" a fecha local. null si está incompleta o no existe (31/02).
export function parseDay(text: string): Date | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return toDay(d.getTime()) === text ? d : null;
}

// Pone las barras mientras se escribe.
export const maskDay = (text: string) => {
  const d = text.replace(/\D/g, "").slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join("/");
};
