// node scripts/test-day.mjs
import assert from "node:assert/strict";
import { maskDay, parseDay, toDay } from "../lib/when.ts";

assert.equal(maskDay("3112"), "31/12");
assert.equal(maskDay("31/12/2027"), "31/12/2027");
assert.equal(maskDay("31/"), "31");
assert.equal(toDay(parseDay("29/02/2028").getTime()), "29/02/2028");
for (const bad of ["", "31/12", "31/02/2027", "00/01/2027", "2027-12-31"]) assert.equal(parseDay(bad), null, bad);
console.log("ok");
