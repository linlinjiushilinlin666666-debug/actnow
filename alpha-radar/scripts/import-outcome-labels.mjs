// T50 import outcome labels from JSON file.
// Default dry-run: validate + counts, no writes.
// --run: POST outcome_labels ignore-duplicates (never overwrite).
// Missing env = BLOCKED exit 1. Never prints keys.
import fs from "node:fs";
import { validateLabels } from "../src/backtest.js";
import { importOutcomeLabels } from "../src/outcome-labels.js";

const arg = (name) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const run = process.argv.includes("--run");
const file = arg("file");
if (!file) {
  console.log(JSON.stringify({ status: "BLOCKED",
    error: "missing --file=<json>" }, null, 2));
  process.exit(1);
}
let parsed;
try { parsed = JSON.parse(fs.readFileSync(file, "utf8")); }
catch (e) {
  console.log(JSON.stringify({ status: "FAIL",
    error: `bad_labels_file: ${String(e.message).slice(0, 120)}` },
    null, 2));
  process.exit(1);
}
if (!Array.isArray(parsed)) {
  console.log(JSON.stringify({ status: "FAIL",
    error: "labels_not_array" }, null, 2));
  process.exit(1);
}
const { valid, invalid } = validateLabels(parsed);
if (!run) {
  console.log(JSON.stringify({ status: invalid.length ? "FAIL" : "PASS",
    mode: "dry-run", valid: valid.length, invalid,
    note: "nothing written" }, null, 2));
  process.exit(invalid.length ? 1 : 0);
}
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const missing = [!url && "SUPABASE_URL",
  !key && "SUPABASE_SERVICE_ROLE_KEY"].filter(Boolean);
if (missing.length) {
  console.log(JSON.stringify({ status: "BLOCKED", mode: "run",
    missing, note: "nothing written without DB env" }, null, 2));
  process.exit(1);
}
try {
  const r = await importOutcomeLabels({ url, key, labels: parsed });
  console.log(JSON.stringify({ status: r.invalid.length ? "FAIL" : "PASS",
    mode: "run", valid: r.valid, inserted: r.inserted,
    invalid: r.invalid,
    note: "event_id conflicts ignored, old labels kept" }, null, 2));
  process.exit(r.invalid.length ? 1 : 0);
} catch (e) {
  console.log(JSON.stringify({ status: "BLOCKED", mode: "run",
    error: String(e.message || e).slice(0, 160) }, null, 2));
  process.exit(1);
}
