// node scripts/test-financing.mjs
import assert from "node:assert/strict";
import { toCarEdit, toFinancing } from "../lib/carEdit.ts";

const form = { acceptsFinancing: true, finDownPayment: "4000000", finType: "banco", finEntity: " Nación ", finRate: "", finMonths: "24" };
assert.equal(toFinancing({ ...form, acceptsFinancing: false }, 10000000), null);
assert.equal(toFinancing({ ...form, finDownPayment: "", finType: "", finMonths: "" }, 10000000), null);
assert.deepEqual(toFinancing(form, 10000000), { downPayment: 4000000, type: "banco", entity: "Nación", months: 24, rate: null, monthlyPayment: null });
assert.equal(toFinancing({ ...form, finType: "sin_interes" }, 10000000).monthlyPayment, 250000);
assert.equal(toFinancing({ ...form, finRate: "60" }, 10000000).monthlyPayment, 434825);
assert.equal(toFinancing({ ...form, finRate: "60" }, 3000000).monthlyPayment, null);
assert.equal(toFinancing({ ...form, finRate: "1.2.3" }, 10000000).rate, 0);
// Un auto viejo con solo anticipo no lo pierde al editarlo.
assert.equal(toCarEdit({ financing: { downPayment: 500000 } }).acceptsFinancing, true);
console.log("ok");
