// node scripts/test-photo-crop.mjs
import assert from "node:assert/strict";
import { computeReframeCrop, visibleCrop } from "../lib/photoCrop.ts";

const photo = { width: 4000, height: 3000 };
const square = { width: 300, height: 300 };
assert.deepEqual(visibleCrop({ width: 400, height: 300 }, photo, 1, 0, 0), { originX: 0, originY: 0, width: 4000, height: 3000 });
assert.deepEqual(visibleCrop(square, photo, 1, 0, 0), { originX: 500, originY: 0, width: 3000, height: 3000 });
assert.deepEqual(visibleCrop(square, photo, 1, 50, 0), { originX: 0, originY: 0, width: 3000, height: 3000 }); // hacia la derecha se ve la izquierda
assert.deepEqual(visibleCrop(square, photo, 2, 0, 0), { originX: 1250, originY: 750, width: 1500, height: 1500 });
assert.deepEqual(visibleCrop(square, photo, 1, 9999, 9999), { originX: 0, originY: 0, width: 3000, height: 3000 }); // nunca afuera de la foto
assert.equal(computeReframeCrop(null, 4000, 3000, 4 / 3), null);
assert.deepEqual(computeReframeCrop({ xmin: 0.7, xmax: 1, ymin: 0.2, ymax: 0.8 }, 1600, 900, 4 / 3), { originX: 400, originY: 0, width: 1200, height: 900 });
console.log("recorte de fotos OK");
