// functions/src/prices/infoautoProvider.ts
// Adaptador de InfoAuto: listo para conectar, APAGADO hasta tener el contrato.
//
// Para activarlo:
// 1. Cargar las credenciales en Secret Manager:
//      firebase functions:secrets:set INFOAUTO_USER
//      firebase functions:secrets:set INFOAUTO_PASSWORD
// 2. Declararlos en syncPriceProviders (prices/index.ts):
//      secrets: [defineSecret("INFOAUTO_USER"), defineSecret("INFOAUTO_PASSWORD")]
//    No se declaran antes porque el deploy exige que el secreto ya exista.
// 3. Implementar requestCatalog/requestPrices con los endpoints del contrato:
//    solo tienen que devolver InfoAutoVersion[]; el mapeo a nuestro formato y
//    la escritura ya están hechos.
// 4. Prender config/priceSync.providers.infoauto.enabled desde el panel admin.
//
// La versión se identifica por el código de InfoAuto (codia), que se guarda en
// catalog_versions.externalIds.infoauto: si InfoAuto renombra una versión, se
// actualiza la misma en vez de crear otra.
import type { PriceCurrency } from "../shared/vehicle-catalog";
import type { NormalizedPrice, NormalizedVersion, PriceProvider, ProviderBatch } from "./types";


export const INFOAUTO_SOURCE_NAME = "InfoAuto";

export interface InfoAutoConfig {
  enabled: boolean;
  /** URL base de la API según el contrato. */
  baseUrl?: string;
  /** Moneda en la que InfoAuto entrega los precios contratados. */
  currency?: PriceCurrency;
}

/** Forma mínima que tienen que devolver los requests una vez implementados. */
export interface InfoAutoVersion {
  codia: string;
  brand: string;
  model: string;
  version: string;
  /** Precio de lista 0km, si la versión está a la venta. */
  listPrice?: number | null;
  /** Valor de usado por año de fabricación. */
  usedPrices?: Record<string, number>;
  /** Fecha de actualización informada por InfoAuto. */
  updatedAt?: string;
}

export class InfoAutoNotConfiguredError extends Error {}

export function mapInfoAutoVersion(v: InfoAutoVersion): NormalizedPrice {
  const usedByYear: Record<string, number> = {};
  for (const [year, price] of Object.entries(v.usedPrices ?? {})) {
    if (Number.isFinite(price) && price > 0) usedByYear[year] = Math.round(price);
  }
  return {
    brand: v.brand,
    model: v.model,
    version: v.version,
    externalId: v.codia,
    // InfoAuto informa el 0km completo: si no lo trae, la versión ya no se vende.
    price0km: v.listPrice && v.listPrice > 0 ? Math.round(v.listPrice) : null,
    usedByYear,
  };
}

export class InfoAutoProvider implements PriceProvider {
  readonly id = "infoauto" as const;

  constructor(private readonly config: InfoAutoConfig) {}

  private assertReady(): { user: string; password: string; baseUrl: string } {
    if (!this.config.enabled) throw new InfoAutoNotConfiguredError("InfoAuto está apagado en config/priceSync.");
    if (!this.config.baseUrl) throw new InfoAutoNotConfiguredError("Falta baseUrl de InfoAuto en config/priceSync.");
    // Firebase expone los secretos declarados en la función como variables de entorno.
    const user = process.env.INFOAUTO_USER ?? "";
    const password = process.env.INFOAUTO_PASSWORD ?? "";
    if (!user || !password) throw new InfoAutoNotConfiguredError("Faltan las credenciales de InfoAuto en Secret Manager.");
    return { user, password, baseUrl: this.config.baseUrl };
  }

  async fetchCatalog(): Promise<NormalizedVersion[]> {
    const versions = await this.requestCatalog(this.assertReady());
    return versions.map(({ codia, brand, model, version }) => ({ brand, model, version, externalId: codia }));
  }

  async fetchPrices(since?: Date): Promise<ProviderBatch> {
    const versions = await this.requestPrices(this.assertReady(), since);
    const dates = versions.map((v) => (v.updatedAt ? Date.parse(v.updatedAt) : NaN)).filter(Number.isFinite);
    return {
      prices: versions.map(mapInfoAutoVersion),
      errors: [],
      currency: this.config.currency ?? "ARS",
      sourceName: INFOAUTO_SOURCE_NAME,
      sourceUpdatedAt: dates.length ? new Date(Math.max(...dates)) : new Date(),
    };
  }

  // ─── Pendiente del contrato ───────────────────────────────────────────────
  // No se inventan endpoints: se completan con la documentación que entregue
  // InfoAuto (autenticación, paginado, límites de uso).

  private async requestCatalog(_auth: { user: string; password: string; baseUrl: string }): Promise<InfoAutoVersion[]> {
    throw new InfoAutoNotConfiguredError("Falta implementar el catálogo de InfoAuto con el contrato.");
  }

  private async requestPrices(
    _auth: { user: string; password: string; baseUrl: string },
    _since?: Date,
  ): Promise<InfoAutoVersion[]> {
    throw new InfoAutoNotConfiguredError("Falta implementar los precios de InfoAuto con el contrato.");
  }
}
