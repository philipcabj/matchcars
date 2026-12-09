"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.InfoAutoProvider = exports.InfoAutoNotConfiguredError = exports.INFOAUTO_SOURCE_NAME = void 0;
exports.mapInfoAutoVersion = mapInfoAutoVersion;
exports.INFOAUTO_SOURCE_NAME = "InfoAuto";
class InfoAutoNotConfiguredError extends Error {
}
exports.InfoAutoNotConfiguredError = InfoAutoNotConfiguredError;
function mapInfoAutoVersion(v) {
    var _a;
    const usedByYear = {};
    for (const [year, price] of Object.entries((_a = v.usedPrices) !== null && _a !== void 0 ? _a : {})) {
        if (Number.isFinite(price) && price > 0)
            usedByYear[year] = Math.round(price);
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
class InfoAutoProvider {
    constructor(config) {
        this.config = config;
        this.id = "infoauto";
    }
    assertReady() {
        var _a, _b;
        if (!this.config.enabled)
            throw new InfoAutoNotConfiguredError("InfoAuto está apagado en config/priceSync.");
        if (!this.config.baseUrl)
            throw new InfoAutoNotConfiguredError("Falta baseUrl de InfoAuto en config/priceSync.");
        // Firebase expone los secretos declarados en la función como variables de entorno.
        const user = (_a = process.env.INFOAUTO_USER) !== null && _a !== void 0 ? _a : "";
        const password = (_b = process.env.INFOAUTO_PASSWORD) !== null && _b !== void 0 ? _b : "";
        if (!user || !password)
            throw new InfoAutoNotConfiguredError("Faltan las credenciales de InfoAuto en Secret Manager.");
        return { user, password, baseUrl: this.config.baseUrl };
    }
    async fetchCatalog() {
        const versions = await this.requestCatalog(this.assertReady());
        return versions.map(({ codia, brand, model, version }) => ({ brand, model, version, externalId: codia }));
    }
    async fetchPrices(since) {
        var _a;
        const versions = await this.requestPrices(this.assertReady(), since);
        const dates = versions.map((v) => (v.updatedAt ? Date.parse(v.updatedAt) : NaN)).filter(Number.isFinite);
        return {
            prices: versions.map(mapInfoAutoVersion),
            errors: [],
            currency: (_a = this.config.currency) !== null && _a !== void 0 ? _a : "ARS",
            sourceName: exports.INFOAUTO_SOURCE_NAME,
            sourceUpdatedAt: dates.length ? new Date(Math.max(...dates)) : new Date(),
        };
    }
    // ─── Pendiente del contrato ───────────────────────────────────────────────
    // No se inventan endpoints: se completan con la documentación que entregue
    // InfoAuto (autenticación, paginado, límites de uso).
    async requestCatalog(_auth) {
        throw new InfoAutoNotConfiguredError("Falta implementar el catálogo de InfoAuto con el contrato.");
    }
    async requestPrices(_auth, _since) {
        throw new InfoAutoNotConfiguredError("Falta implementar los precios de InfoAuto con el contrato.");
    }
}
exports.InfoAutoProvider = InfoAutoProvider;
//# sourceMappingURL=infoautoProvider.js.map