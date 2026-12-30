// node scripts/test-phone.mjs
import assert from "node:assert";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../lib/phone.ts", import.meta.url), "utf8").replace("export function waNumber(phone: string): string", "return function waNumber(phone)");
const waNumber = new Function(src)();
for (const p of ["+54 9 341 555 0000", "+54 341 555-0000", "0341 15 555-0000", "341 5550000", "0341 5550000", "5493415550000", "54 9 0341 5550000"])
  assert.equal(waNumber(p), "5493415550000", p);
assert.equal(waNumber("11 15 5555-0000"), "5491155550000");
assert.equal(waNumber("02954 15 55-0000"), "5492954550000");
assert.equal(waNumber("+598 99 123 456"), "59899123456");
assert.equal(waNumber("123"), "123");
console.log("ok");
