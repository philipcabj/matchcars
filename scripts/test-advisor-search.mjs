// node scripts/test-advisor-search.mjs
import assert from "node:assert/strict";
import { matchVehicles } from "../functions/src/advisorSearch.ts";

const cars = [
  { id: "sinTipo", brand: "Ford", model: "Territory", price: 19000000, location: { province: "Córdoba" }, fuelType: "Nafta" },
  { id: "pesos", brand: "Ford", model: "EcoSport", price: 18000000, currency: "ARS", km: 90000, location: { province: "Córdoba" }, fuelType: "Nafta", bodyType: "SUV" },
  { id: "dolares", brand: "Jeep", model: "Compass", price: 30000, currency: "USD", province: "CABA", fuelType: "Diésel", bodyType: "SUV", acceptsFinancing: true },
  { id: "dolaresBarato", brand: "Citroën", model: "C3", price: 9000, currency: "USD", location: { province: "Santa Fe" }, bodyType: "Hatchback" },
  { id: "consultar", brand: "Fiat", model: "Toro", bodyType: "Pickup", location: { province: "Salta" } },
];
const find = (params) => matchVehicles(cars, params, 1500).map((v) => v.id);

assert.deepEqual(find({ province: "cordoba" }), ["sinTipo", "pesos"]);
assert.deepEqual(find({ province: "Capital Federal" }), ["dolares"]);
assert.deepEqual(find({ maxPrice: 20000000 }), ["sinTipo", "pesos", "dolaresBarato"]);
assert.deepEqual(find({ maxPrice: 13000, currency: "USD" }), ["sinTipo", "pesos", "dolaresBarato"]);
assert.deepEqual(find({ minPrice: 20000, currency: "USD" }), ["dolares"]);
assert.deepEqual(find({ bodyType: "SUV", maxPrice: 20000000 }), ["pesos", "sinTipo"]);
assert.deepEqual(find({ fuelType: "diesel" }), ["dolares"]);
assert.deepEqual(find({ brand: "citroen" }), ["dolaresBarato"]);
assert.deepEqual(find({ acceptsFinancing: true }), ["dolares"]);
assert.equal(matchVehicles(cars, { brand: "jeep" }, 1500)[0].raw, undefined);
console.log("ok");
