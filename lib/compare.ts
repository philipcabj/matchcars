import type { Vehicle } from "@/types/vehicle";

type Car = Pick<Vehicle, "price" | "currency" | "year" | "km">;
export type CompareKey = "price" | "year" | "km";

const read = (car: Car, key: CompareKey) => {
  const raw = car[key];
  const n = raw === null || raw === undefined || raw === "" ? NaN : Number(raw);
  return key === "km" ? (n >= 0 ? n : NaN) : n > 0 ? n : NaN;
};

// Índices de los autos con el mejor valor. Vacío si no se puede comparar: falta
// el dato en alguno, las monedas son distintas o están todos iguales.
export function bestIndexes(cars: Car[], key: CompareKey): number[] {
  const values = cars.map((c) => read(c, key));
  if (cars.length < 2 || values.some(Number.isNaN)) return [];
  if (key === "price" && new Set(cars.map((c) => c.currency || "ARS")).size > 1) return [];
  const best = key === "year" ? Math.max(...values) : Math.min(...values);
  const winners = values.flatMap((v, i) => (v === best ? [i] : []));
  return winners.length === cars.length ? [] : winners;
}

const LABELS: Record<CompareKey, string> = { price: "precio", year: "año", km: "kilómetros" };

// En qué gana cada auto él solo; los empates no se cuentan.
export function winsByCar(cars: Car[]): string[] {
  const wins: string[][] = cars.map(() => []);
  for (const key of ["price", "year", "km"] as const) {
    const best = bestIndexes(cars, key);
    if (best.length === 1) wins[best[0]].push(LABELS[key]);
  }
  return wins.map((w) => (w.length > 1 ? `${w.slice(0, -1).join(", ")} y ${w[w.length - 1]}` : w[0] ?? ""));
}

// "$ 13,5 M": entra en una columna angosta.
export function shortMoney(amount?: number | string | null, currency?: string | null) {
  const n = Number(amount);
  if (!n) return "Consultar";
  const sign = currency === "USD" ? "US$" : "$";
  return n >= 1e6
    ? `${sign} ${(n / 1e6).toLocaleString("es-AR", { maximumFractionDigits: 2 })} M`
    : `${sign} ${n.toLocaleString("es-AR")}`;
}
