// Si alguien toca "Publicar" sin sesión, lo mandamos a ingresar y recordamos la
// intención, para llevarlo derecho a publicar cuando termine. Vence a los 10
// minutos por si abandona el ingreso y vuelve a entrar por otro motivo.
const TTL_MS = 10 * 60 * 1000;
let requestedAt = 0;

export const requestPublishAfterLogin = () => {
  requestedAt = Date.now();
};

export const cancelPendingPublish = () => {
  requestedAt = 0;
  prefill = null;
};

export const consumePendingPublish = () => {
  const pending = requestedAt > 0 && Date.now() - requestedAt < TTL_MS;
  requestedAt = 0;
  return pending;
};

// El auto elegido en el tasador, para no volver a cargarlo al publicar.
export type PublishPrefill = { brand: string; model: string; year: string; version: string };
let prefill: { car: PublishPrefill; at: number } | null = null;

export const setPublishPrefill = (car: PublishPrefill) => {
  prefill = { car, at: Date.now() };
};

export const takePublishPrefill = () => {
  const car = prefill && Date.now() - prefill.at < TTL_MS ? prefill.car : null;
  prefill = null;
  return car;
};
