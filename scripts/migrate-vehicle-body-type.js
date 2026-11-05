// scripts/migrate-vehicle-body-type.js
// Backfill de `bodyType` (Sedán/Hatchback/SUV/Pickup/Utilitario) para autos
// publicados antes de que existiera el campo — ver config/bodyTypes.ts para
// el filtro nuevo en la app/web.
//
// El mapeo marca+modelo → tipo de carrocería de abajo es un mejor-esfuerzo
// basado en config/carModelsAr.ts (catálogo AR). Autos con marca/modelo que
// no matchea ninguna entrada (versión libre, marca no catalogada, etc.)
// quedan SIN bodyType — no se adivina — para que se puedan revisar/completar
// a mano después (ver needsReview en el resumen final).
//
// Idempotente: cualquier doc que YA tenga bodyType se saltea, no se pisa.
// Por defecto corre en DRY RUN. Para aplicar de verdad:
//   node scripts/migrate-vehicle-body-type.js --apply
const admin = require("firebase-admin");
const serviceAccount = require("../credentials.json");

admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
const db = admin.firestore();

const APPLY = process.argv.includes("--apply");
const BATCH_SIZE = 400; // margen bajo el límite de 500 escrituras por batch de Firestore

// make -> model -> bodyType. Solo cubre los modelos de config/carModelsAr.ts
// (catálogo de sugerencias AR) — es el mismo universo que ya usan los
// formularios de carga, así que cubre la gran mayoría del stock real.
const MODEL_BODY_TYPE = {
  Volkswagen: {
    Gol: "Hatchback", "Gol Trend": "Hatchback", Fox: "Hatchback", "Up!": "Hatchback", Polo: "Hatchback",
    Virtus: "Sedán", Vento: "Sedán", Passat: "Sedán", Bora: "Sedán", Golf: "Hatchback", Surán: "Hatchback",
    Saveiro: "Pickup", Amarok: "Pickup", Nivus: "SUV", "T-Cross": "SUV", Taos: "SUV",
  },
  Toyota: {
    Etios: "Hatchback", Yaris: "Hatchback", Corolla: "Sedán", "Corolla Cross": "SUV", Camry: "Sedán",
    Prius: "Hatchback", Hilux: "Pickup", SW4: "SUV", RAV4: "SUV",
  },
  Fiat: {
    Uno: "Hatchback", Palio: "Hatchback", Siena: "Sedán", Argo: "Hatchback", Cronos: "Sedán", Linea: "Sedán",
    Punto: "Hatchback", Idea: "Hatchback", Mobi: "Hatchback", Strada: "Pickup", Toro: "Pickup", Fiorino: "Utilitario",
  },
  Chevrolet: {
    Corsa: "Hatchback", "Corsa Classic": "Sedán", Classic: "Sedán", Agile: "Hatchback", Aveo: "Sedán",
    Onix: "Hatchback", "Onix Plus": "Sedán", Prisma: "Sedán", Cruze: "Sedán", Astra: "Hatchback", Vectra: "Sedán",
    Tracker: "SUV", Spin: "Utilitario", Captiva: "SUV", S10: "Pickup", Montana: "Pickup",
  },
  Ford: {
    Ka: "Hatchback", Fiesta: "Hatchback", Focus: "Hatchback", "Focus Sedan": "Sedán", Mondeo: "Sedán",
    Ecosport: "SUV", Kuga: "SUV", Territory: "SUV", Ranger: "Pickup", "F-150": "Pickup",
  },
  Renault: {
    Clio: "Hatchback", "Clio Mio": "Hatchback", Sandero: "Hatchback", "Sandero Stepway": "SUV", Logan: "Sedán",
    Symbol: "Sedán", Megane: "Hatchback", "Megane II": "Hatchback", Fluence: "Sedán", Kangoo: "Utilitario",
    "Kangoo II": "Utilitario", Duster: "SUV", "Duster Oroch": "Pickup", Alaskan: "Pickup",
  },
  Peugeot: {
    "206": "Hatchback", "207 Compact": "Hatchback", "208": "Hatchback", "306": "Hatchback", "307": "Hatchback",
    "308": "Hatchback", "408": "Sedán", Partner: "Utilitario", Expert: "Utilitario", "3008": "SUV", "5008": "SUV",
  },
  "Citroën": {
    C3: "Hatchback", "C3 Aircross": "SUV", C4: "Hatchback", "C4 Lounge": "Sedán", "C4 Cactus": "SUV",
    Berlingo: "Utilitario", Jumpy: "Utilitario",
  },
  Honda: {
    Fit: "Hatchback", City: "Sedán", Civic: "Sedán", Accord: "Sedán", "HR-V": "SUV", "CR-V": "SUV",
  },
  Nissan: {
    March: "Hatchback", Versa: "Sedán", Sentra: "Sedán", Tiida: "Hatchback", Kicks: "SUV", "X-Trail": "SUV",
    Frontier: "Pickup",
  },
  Jeep: {
    Renegade: "SUV", Compass: "SUV", Cherokee: "SUV", Wrangler: "SUV",
  },
  Hyundai: {
    i10: "Hatchback", i20: "Hatchback", i30: "Hatchback", Accent: "Sedán", Elantra: "Sedán", Creta: "SUV",
    Tucson: "SUV", "Santa Fe": "SUV",
  },
  Kia: {
    Picanto: "Hatchback", Rio: "Hatchback", Cerato: "Sedán", Soul: "SUV", Sportage: "SUV", Sorento: "SUV",
  },
  BMW: {
    "Serie 1": "Hatchback", "Serie 3": "Sedán", "Serie 5": "Sedán", X1: "SUV", X3: "SUV", X5: "SUV",
  },
  "Mercedes-Benz": {
    "Clase A": "Hatchback", "Clase B": "Hatchback", "Clase C": "Sedán", "Clase E": "Sedán", GLA: "SUV",
    GLC: "SUV", Sprinter: "Utilitario",
  },
  Audi: {
    A1: "Hatchback", A3: "Hatchback", A4: "Sedán", A6: "Sedán", Q2: "SUV", Q3: "SUV", Q5: "SUV",
  },
  Chery: {
    QQ: "Hatchback", Tiggo: "SUV", "Tiggo 2": "SUV", "Tiggo 5": "SUV",
  },
  Haval: { H1: "SUV", H2: "SUV", H6: "SUV" },
  "Great Wall": { Wingle: "Pickup" },
  Geely: { LC: "Hatchback", "Emgrand 7": "Sedán" },
  Lifan: { X50: "SUV", X60: "SUV" },
  BYD: { Dolphin: "Hatchback", Yuan: "SUV", Han: "Sedán" },
  Dodge: { Journey: "SUV" },
  Suzuki: { Fun: "Hatchback", Vitara: "SUV" },
  Lexus: { IS: "Sedán" },
};

// Modelos que aparecieron en la base real y no estaban en el catálogo de
// arriba (agregados sueltos acá para no reordenar/duplicar los objetos de
// cada marca de nuevo).
Object.assign(MODEL_BODY_TYPE.Peugeot, { "2008": "SUV", "207": "Hatchback" });
Object.assign(MODEL_BODY_TYPE.Renault, { Scenic: "Hatchback", Kardian: "SUV", Koleos: "SUV" });
Object.assign(MODEL_BODY_TYPE.Volkswagen, { Tiguan: "SUV" });
// "Compass" es un Jeep — pero aparece cargado como Fiat en algún aviso
// (mismo concesionario Stellantis); da igual, el tipo de carrocería es el
// mismo (SUV) así que se cubre acá en vez de dejarlo sin especificar.
Object.assign(MODEL_BODY_TYPE.Fiat, { Pulse: "SUV", Compass: "SUV" });
Object.assign(MODEL_BODY_TYPE.Kia, { K3: "Sedán" });
Object.assign(MODEL_BODY_TYPE["Citroën"], { "Xsara Picasso": "Hatchback", "C4 Grand SpaceTourer": "Utilitario" });
Object.assign(MODEL_BODY_TYPE.BMW, { "328": "Sedán", "430i": "Sedán" });

// Sin acentos, minúscula, sin puntuación (guiones/paréntesis → espacio) —
// para poder comparar "PEUGEOT"/"Peugeot", "Citroën"/"Citroen",
// "T-CROSS"/"T-Cross", etc. sin escribir cada variante a mano.
function normalize(s) {
  return (s || "")
    .toString()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// brand normalizado -> { model normalizado -> bodyType }, armado una sola
// vez a partir de MODEL_BODY_TYPE.
const NORMALIZED_CATALOG = {};
for (const [brand, models] of Object.entries(MODEL_BODY_TYPE)) {
  const nBrand = normalize(brand);
  NORMALIZED_CATALOG[nBrand] = NORMALIZED_CATALOG[nBrand] || {};
  for (const [model, bodyType] of Object.entries(models)) {
    NORMALIZED_CATALOG[nBrand][normalize(model)] = bodyType;
  }
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// El modelo real en Firestore suele traer la versión pegada al nombre
// ("Alaskan Pick - Up", "Fiesta Kinetic Design Attraction") — 3 intentos,
// del más estricto al más laxo:
//   1) match exacto (normalizado)
//   2) el nombre de modelo del catálogo aparece como palabra completa
//      dentro del string real (se toma el más largo que matchee, para
//      preferir "Kangoo II" sobre "Kangoo" si ambos calzan)
//   3) comparación con TODOS los espacios sacados — cubre erratas de
//      tipeo ("F i T") y espaciados raros ("C 4" vs "C4")
function guessBodyType(brand, model) {
  if (!brand || !model) return null;
  const models = NORMALIZED_CATALOG[normalize(brand)];
  if (!models) return null;

  const nModel = normalize(model);
  if (models[nModel]) return models[nModel];

  let best = null;
  for (const catModel of Object.keys(models)) {
    const re = new RegExp(`(^|\\s)${escapeRegex(catModel)}(\\s|$)`);
    if (re.test(nModel) && (!best || catModel.length > best.length)) best = catModel;
  }
  if (best) return models[best];

  const collapsed = nModel.replace(/\s+/g, "");
  for (const [catModel, bodyType] of Object.entries(models)) {
    if (catModel.replace(/\s+/g, "") === collapsed) return bodyType;
  }
  return null;
}

async function run() {
  console.log(APPLY ? "Modo: APLICAR (va a escribir en Firestore)" : "Modo: DRY RUN (no escribe nada — usá --apply para aplicar)");

  const counts = {};
  const unmatchedPairs = new Map();
  let unmatched = 0;
  let alreadySet = 0;
  let batch = db.batch();
  let batchCount = 0;
  let scanned = 0;

  let lastDoc = null;
  for (;;) {
    let query = db.collection("vehicles").orderBy("__name__").limit(500);
    if (lastDoc) query = query.startAfter(lastDoc);
    const snap = await query.get();
    if (snap.empty) break;

    for (const doc of snap.docs) {
      scanned++;
      const data = doc.data();

      if (data.bodyType) {
        alreadySet++;
        continue;
      }

      const bodyType = guessBodyType(data.brand, data.model);
      if (!bodyType) {
        unmatched++;
        const key = `${data.brand || "(sin marca)"} | ${data.model || "(sin modelo)"}`;
        unmatchedPairs.set(key, (unmatchedPairs.get(key) || 0) + 1);
        continue;
      }

      counts[bodyType] = (counts[bodyType] || 0) + 1;

      if (APPLY) {
        batch.update(doc.ref, { bodyType });
        batchCount++;
        if (batchCount >= BATCH_SIZE) {
          await batch.commit();
          console.log(`  ...${scanned} documentos escaneados, batch de ${batchCount} aplicado`);
          batch = db.batch();
          batchCount = 0;
        }
      }
    }

    lastDoc = snap.docs[snap.docs.length - 1];
  }

  if (APPLY && batchCount > 0) {
    await batch.commit();
  }

  console.log(`\nEscaneados: ${scanned} — ya tenían bodyType: ${alreadySet} — sin match (quedan sin especificar): ${unmatched}`);
  console.log("\nAsignados por tipo:");
  for (const [bodyType, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(6)}  ${bodyType}`);
  }
  if (unmatchedPairs.size > 0) {
    console.log("\nSin match (marca/modelo no reconocido — revisar a mano o sumar al catálogo):");
    for (const [pair, n] of Array.from(unmatchedPairs.entries()).sort((a, b) => b[1] - a[1])) {
      console.log(`  ${String(n).padStart(6)}  ${pair}`);
    }
  }
  if (!APPLY) {
    console.log("\nEsto fue un dry run — nada se escribió. Corré con --apply para aplicar de verdad.");
  }
}

run()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("Error en la migración:", e);
    process.exit(1);
  });
