// config/transfer.ts
// Guía "Cómo transferir" de la app (app/(screens)/como-transferir.tsx).
// RUNA Ciudadano: transferencia 100% online de usados entre personas físicas,
// presentada por el Ministerio de Justicia el 18/12/2026, arranca el
// 4/1/2027. Los mismos números viven en portal/src/lib/transfer-mode.ts
// (la app y el portal no comparten código): si cambia uno, cambiar el otro.
//
// Lo que se sabe sale de notas de prensa (dic 2026), no de un instructivo
// oficial. TODO(4/1/2027): confirmar el flujo real en RUNA y ajustar textos.
export type TransferMode = "runa" | "registro";
export type TransferRole = "vendedor" | "comprador";

export const RUNA_CIUDADANO_URL = "https://runa-ciudadano.jus.gob.ar";
export const REGISTRO_TRAMITE_URL = "https://www.argentina.gob.ar/servicio/hacer-la-transferencia-de-dominio-de-un-auto-moto-o-maquinaria";

export const RUNA_START_DATE = new Date("2027-01-04T00:00:00-03:00");
export const runaAvailable = (now = new Date()) => now.getTime() >= RUNA_START_DATE.getTime();

// Arancel registral: 0,8% digital vs 1% presencial (Res. 586/2026). Es un
// estimado: el Registro puede usar la tabla de valuación si es mayor, hay un
// mínimo en MRPA y pueden sumarse sellos provinciales.
export const TRANSFER_FEE_RATE: Record<TransferMode, number> = { runa: 0.008, registro: 0.01 };

export function estimateTransferFee(price: number, mode: TransferMode): number {
  if (!price || price <= 0) return 0;
  return Math.round(price * TRANSFER_FEE_RATE[mode]);
}

// "v" = vendedor, "c" = comprador, "a" = los dos.
type StepRole = "v" | "c" | "a";
export interface TransferStep { role: StepRole; text: string }
export interface PrepItem { title: string; sub: string }

export const TRANSFER_PREP: Record<TransferMode, PrepItem[]> = {
  runa: [
    { title: "Firma digital habilitada, los dos", sub: "Es lo que más demora: sacala antes de arrancar." },
    { title: "DNI a mano y el celular", sub: "RUNA te valida con foto del DNI y una selfie." },
    { title: "Informe de dominio (recomendado)", sub: "Confirma que el auto no tenga prendas ni embargos." },
  ],
  registro: [
    { title: "DNI de los dos", sub: "Y el título y la cédula del auto." },
    { title: "Turno en el Registro del auto", sub: "Y otro en la planta para la verificación policial." },
    { title: "Informe de dominio (recomendado)", sub: "Confirma que el auto no tenga prendas ni embargos." },
  ],
};

const DELIVERY_STEP: TransferStep = {
  role: "a",
  text: "Entrega del auto. El vendedor toca Marcar vendido y el comprador confirma que lo recibió.",
};

export const TRANSFER_STEPS: Record<TransferMode, TransferStep[]> = {
  runa: [
    { role: "v", text: "Inicia en RUNA: elige el auto, declara el precio y carga los datos del comprador." },
    { role: "c", text: "Se valida con DNI y selfie, y carga sus datos." },
    { role: "v", text: "Firma el 08 digital." },
    { role: "c", text: "Firma el 08 y paga el arancel desde RUNA." },
    { role: "c", text: "Ve el título digital a su nombre en su perfil." },
    DELIVERY_STEP,
  ],
  registro: [
    { role: "v", text: "Hace la verificación policial en la planta." },
    { role: "v", text: "Hace la precarga del 08 online." },
    { role: "a", text: "Firman el 08 con firma certificada, en el Registro o con escribano." },
    { role: "c", text: "Presenta todo en el Registro del auto y paga el arancel." },
    DELIVERY_STEP,
  ],
};

export function stepIsMine(role: StepRole, viewer: TransferRole): boolean {
  return role === "a" || (role === "v" && viewer === "vendedor") || (role === "c" && viewer === "comprador");
}

export function stepWho(role: StepRole, viewer: TransferRole): string {
  if (role === "a") return "Los dos";
  if (stepIsMine(role, viewer)) return "Vos";
  return role === "v" ? "Vendedor" : "Comprador";
}

// Mensaje del chat que lleva la guía (kind "transfer_guide"): cada uno la abre
// con su propio rol, que sale de comparar su uid con sellerId.
export interface TransferGuideMessage {
  sellerId: string;
  price: number;
  currency: string;
  car: string;
  vehicleId: string | null;
}
