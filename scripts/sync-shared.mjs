// scripts/sync-shared.mjs
// Copia los módulos de shared/ a los proyectos que no pueden importarlos
// directo: functions (rootDir: src) y el portal/marketplace (turbopack.root
// fijado en su carpeta). La app Expo los importa directo con "@/shared/...".
//
//   node scripts/sync-shared.mjs           # copia
//   node scripts/sync-shared.mjs --check   # falla si alguna copia quedó vieja
//
// Las copias llevan un encabezado de "no editar": el original es shared/.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// archivo de shared/ → carpetas destino (se agregan a medida que una fase los necesita)
const TARGETS = {
  "vehicle-catalog.ts": ["functions/src/shared", "portal/src/shared", "marketplace/src/shared"],
  "guide-math.ts": ["portal/src/shared", "marketplace/src/shared"],
};

const CHECK = process.argv.includes("--check");
let stale = 0;

for (const [file, dirs] of Object.entries(TARGETS)) {
  const source = fs.readFileSync(path.join(ROOT, "shared", file), "utf8");
  const content =
    `// ARCHIVO GENERADO por scripts/sync-shared.mjs — NO EDITAR.\n` +
    `// El original es shared/${file}: editalo ahí y corré el script.\n\n` +
    source;
  for (const dir of dirs) {
    const dest = path.join(ROOT, dir, file);
    const current = fs.existsSync(dest) ? fs.readFileSync(dest, "utf8") : null;
    if (current === content) continue;
    if (CHECK) {
      console.error(`Desactualizado: ${path.relative(ROOT, dest)}`);
      stale++;
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, "utf8");
    console.log(`Copiado: ${path.relative(ROOT, dest)}`);
  }
}

if (CHECK && stale > 0) {
  console.error("Corré: node scripts/sync-shared.mjs");
  process.exit(1);
}
