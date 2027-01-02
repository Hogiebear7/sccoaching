// Builds lib/nutrition-guide-sources.json from the CoFID 2021 workbook. Read-only on the datastore (it does not touch it).
//   node scripts/build-nutrition-guide-sources.mjs --cofid path/to/McCance_Widdowsons_..._2021..xlsx
import { writeFileSync } from "fs";
import { fileURLToPath } from "url";
import readXlsxFile from "read-excel-file/node";

import { COFID_CREDIT } from "./lib/cofid.mjs";
import { readCofidFoods } from "./lib/cofid-common.mjs";
import { buildAllSources, NOTES } from "./lib/nutrition-guide-sources.mjs";

const args = process.argv.slice(2);
const path = args[args.indexOf("--cofid") + 1];
if (!args.includes("--cofid") || !path) {
  console.error("Give the CoFID spreadsheet with --cofid path/to/file.xlsx");
  process.exit(1);
}
const foods = readCofidFoods(await readXlsxFile(path));
const out = { version: 1, credit: COFID_CREDIT, notes: NOTES, foods: buildAllSources(foods) };
const file = fileURLToPath(new URL("../lib/nutrition-guide-sources.json", import.meta.url));
writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
for (const [k, v] of Object.entries(out.foods)) console.log(k.padEnd(14), `plant ${v.plant.length}  animal ${v.animal.length}`);
