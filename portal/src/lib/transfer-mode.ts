// portal/src/lib/transfer-mode.ts
// Cómo se hace la transferencia de una operación: "runa" (RUNA Ciudadano,
// 100% online, presentado por el Ministerio de Justicia el 18/12/2026, arranca
// el 4/1/2027) o "presencial" (Registro Seccional, como siempre). Las 7 claves
// del checklist son las MISMAS en los dos casos — lo que cambia es el texto,
// la guía y los links de cada paso, para no romper contadores, la seña por
// QR (functions/src/senaPayments.ts) ni el PDF de registro.
//
// Lo que se sabe de RUNA sale de notas de prensa (Infobae, Los Andes, Mega
// Autos, dic 2026), no de un instructivo oficial — revisar estos textos
// cuando el sistema esté andando de verdad (ver TODO más abajo).
export type TransferMode = "runa" | "presencial";

export const RUNA_CIUDADANO_URL = "https://runa-ciudadano.jus.gob.ar";

// Fecha de inicio anunciada. Antes de esa fecha se puede elegir RUNA igual
// (para planificar), pero se muestra un aviso.
export const RUNA_START_DATE = new Date("2027-01-04T00:00:00-03:00");

export function runaAvailable(now = new Date()): boolean {
  return now.getTime() >= RUNA_START_DATE.getTime();
}

// Arancel registral de transferencia (Res. 586/2026 Min. Justicia): 0,8%
// digital vs 1% presencial. Es un estimado: el Registro puede calcularlo
// sobre la tabla de valuación de la DNRPA si es mayor que el precio
// declarado, hay mínimos en MRPA y aparte pueden correr sellos provinciales.
export const TRANSFER_FEE_RATE: Record<TransferMode, number> = {
  runa: 0.008,
  presencial: 0.01,
};

export const TRANSFER_FEE_MIN_MRPA_AUTO: Record<TransferMode, number> = {
  runa: 26,
  presencial: 32,
};

export function estimateTransferFee(price: number, mode: TransferMode): number {
  if (!price || price <= 0) return 0;
  return Math.round(price * TRANSFER_FEE_RATE[mode]);
}

export const TRANSFER_MODE_LABELS: Record<TransferMode, string> = {
  runa: "Digital (RUNA)",
  presencial: "Presencial (Registro)",
};

// Texto y guía de cada paso según la modalidad. label = lo que se muestra en
// vez del label guardado; hint = una línea de "qué hay que hacer". Pasos sin
// entrada se muestran como siempre.
// TODO(4/1/2027): confirmar en RUNA real si la verificación policial es
// opcional (Sturzenegger dijo que sí, las notas la listan como dato a cargar)
// y si el sistema bloquea autos con deudas/prendas.
export const STEP_COPY: Record<TransferMode, Partial<Record<string, { label?: string; hint: string }>>> = {
  runa: {
    verificacion_policial: {
      label: "Verificación policial (opcional en RUNA)",
      hint: "En RUNA se carga solo si la pide el comprador. Si no se hace, tildala para cerrar la fase.",
    },
    formulario_08: {
      label: "08 digital firmado en RUNA",
      hint: "1) El titular inicia en RUNA, elige el auto y carga precio y datos del comprador. 2) El comprador se valida con su DNI y carga su documentación. 3) Firma el titular, después el comprador, los dos con firma digital.",
    },
    informe_dominio: {
      hint: "Pedilo antes de iniciar en RUNA, así ves si hay prendas, embargos o inhibiciones que traben la transferencia.",
    },
    transferencia: {
      label: "Arancel pagado y título digital a nombre del comprador",
      hint: "El comprador paga el 0,8% desde RUNA. Cuando se acredita, ve el título y la cédula digital en su perfil. Adjuntá una captura como constancia.",
    },
  },
  presencial: {
    formulario_08: {
      hint: "Precarga online del 08 y firma certificada (Registro o escribano).",
    },
    transferencia: {
      hint: "En el Registro Seccional del auto, con turno. Arancel del 1%.",
    },
  },
};

// Lo que ve el comprador en /mi-operacion — solo pasos que cambian de
// sentido para él.
export const BUYER_STEP_LABELS: Record<TransferMode, Partial<Record<string, string>>> = {
  runa: {
    verificacion_policial: "Verificación policial (opcional)",
    formulario_08: "08 digital firmado en RUNA",
    transferencia: "Título digital a tu nombre",
  },
  presencial: {},
};

export function parseTransferMode(v: unknown): TransferMode | null {
  return v === "runa" || v === "presencial" ? v : null;
}
