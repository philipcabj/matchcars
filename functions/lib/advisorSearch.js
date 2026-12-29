"use strict";
var __rest = (this && this.__rest) || function (s, e) {
    var t = {};
    for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
        t[p] = s[p];
    if (s != null && typeof Object.getOwnPropertySymbols === "function")
        for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
            if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                t[p[i]] = s[p[i]];
        }
    return t;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.matchVehicles = matchVehicles;
const norm = (value) => String(value !== null && value !== void 0 ? value : "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const normProvince = (value) => {
    const p = norm(value);
    return ["capital federal", "ciudad autonoma de buenos aires", "ciudad de buenos aires"].includes(p) ? "caba" : p;
};
function matchVehicles(raw, params, usdRate) {
    const inPesos = (price, currency) => (currency === "USD" ? price * usdRate : price);
    const wanted = norm(params.bodyType);
    return raw
        .map((v) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m;
        const location = v.location;
        const images = v.images;
        return {
            id: v.id,
            brand: String((_a = v.brand) !== null && _a !== void 0 ? _a : ""),
            model: String((_b = v.model) !== null && _b !== void 0 ? _b : ""),
            year: Number((_c = v.year) !== null && _c !== void 0 ? _c : 0),
            price: Number((_d = v.price) !== null && _d !== void 0 ? _d : 0),
            currency: v.currency === "USD" ? "USD" : "ARS",
            km: Number((_e = v.km) !== null && _e !== void 0 ? _e : 0),
            province: String((_g = (_f = location === null || location === void 0 ? void 0 : location.province) !== null && _f !== void 0 ? _f : v.province) !== null && _g !== void 0 ? _g : ""),
            bodyType: String((_h = v.bodyType) !== null && _h !== void 0 ? _h : ""),
            coverImage: String((_m = (_k = (_j = v.coverImage) !== null && _j !== void 0 ? _j : images === null || images === void 0 ? void 0 : images.cover) !== null && _k !== void 0 ? _k : (_l = images === null || images === void 0 ? void 0 : images.gallery) === null || _l === void 0 ? void 0 : _l[0]) !== null && _m !== void 0 ? _m : ""),
            raw: v,
        };
    })
        .filter((v) => {
        var _a;
        const price = inPesos(v.price, v.currency);
        if (params.brand && !norm(v.brand).includes(norm(params.brand)))
            return false;
        if (params.model && !norm(v.model).includes(norm(params.model)))
            return false;
        if (params.province && normProvince(v.province) !== normProvince(params.province))
            return false;
        if (params.fuelType && norm((_a = v.raw.fuelType) !== null && _a !== void 0 ? _a : v.raw.fuel) !== norm(params.fuelType))
            return false;
        // Muchos autos no tienen cargada la carrocería: esos quedan, pero al final.
        if (wanted && v.bodyType && norm(v.bodyType) !== wanted)
            return false;
        // Un auto sin precio ("Consultar") no se puede decir que entre en el presupuesto.
        if ((params.minPrice || params.maxPrice) && !price)
            return false;
        if (params.minPrice && price < inPesos(params.minPrice, params.currency))
            return false;
        if (params.maxPrice && price > inPesos(params.maxPrice, params.currency))
            return false;
        if (params.minYear && v.year < params.minYear)
            return false;
        if (params.maxYear && v.year > params.maxYear)
            return false;
        if (params.maxKm !== undefined && v.km > params.maxKm)
            return false;
        if (params.acceptsSwap && !v.raw.acceptsTradeIn)
            return false;
        if (params.acceptsFinancing && !v.raw.acceptsFinancing)
            return false;
        return true;
    })
        .sort((a, b) => (wanted ? Number(!a.bodyType) - Number(!b.bodyType) : 0))
        .slice(0, 5)
        .map((_a) => {
        var { raw: _raw } = _a, card = __rest(_a, ["raw"]);
        return card;
    });
}
//# sourceMappingURL=advisorSearch.js.map