export const money = (amount: number | string | null | undefined, currency?: string | null) =>
  Number(amount) ? `${currency === "USD" ? "US$" : "$"} ${Number(amount).toLocaleString("es-AR")}` : "Consultar";

// Los precios de guía son una estimación: mostrar hasta el último peso daría una precisión que no tienen.
export const roundPrice = (amount: number, currency?: string | null) => {
  const step = currency === "USD" ? 100 : 100000;
  return Math.max(step, Math.round(amount / step) * step);
};
