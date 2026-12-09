// functions/src/prices/types.ts
// Contrato común de los proveedores de precios. Cada proveedor (manual por
// archivo, InfoAuto, …) traduce su fuente a este formato normalizado y el
// motor de escritura (apply.ts) es el único que toca Firestore.
import type { PriceCurrency, PriceSource } from "../shared/vehicle-catalog";

/** Identifica una versión tal como la nombra la fuente. */
export interface NormalizedVersion {
  brand: string;
  model: string;
  version: string;
  /** Código de la versión en InfoAuto (codia), si la fuente lo trae. */
  externalId?: string;
  /** Fila de la planilla de origen, para los mensajes de error. */
  row?: number;
}

/**
 * Precios de una versión. Semántica de los campos:
 * - price0km: undefined = no cambiar, null = borrar, número = nuevo valor.
 * - usedByYear: solo los años presentes se cambian; null en un año = borrarlo.
 */
export interface NormalizedPrice extends NormalizedVersion {
  price0km?: number | null;
  usedByYear: Record<string, number | null>;
}

/** Problema de una fila de la fuente: se muestra en la vista previa y no se escribe. */
export interface ProviderRowError {
  row: number;
  message: string;
  brand?: string;
  model?: string;
  version?: string;
}

export interface ProviderBatch {
  prices: NormalizedPrice[];
  errors: ProviderRowError[];
  currency: PriceCurrency;
  sourceName: string;
  sourceUpdatedAt: Date;
}

export interface PriceProvider {
  readonly id: PriceSource;
  /** Versiones que publica la fuente (sin precios). */
  fetchCatalog(): Promise<NormalizedVersion[]>;
  /** Precios; `since` permite a las fuentes remotas traer solo lo que cambió. */
  fetchPrices(since?: Date): Promise<ProviderBatch>;
}
