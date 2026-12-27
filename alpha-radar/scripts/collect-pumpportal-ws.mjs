// T54 PumpPortal WS new-token collection (free relay, grade B).
// Dry-run: memory repo, no DB writes. --run: real DB (supervisor).
import { loadConfig, redactConfig } from "../src/config.js";
import { createMemoryRepository,
  createPostgrestRepository } from "../src/repository.js";
import { collectPumpPortal } from "../src/pumpportal-ws.js";

const arg = (k) => {
  const a = process.argv.find((x) => x.startsWith(`--${k}=`));
  return a ? Number(a.slice(k.length + 3)) : null;
};
const seconds = arg("seconds") ?? 30;
const limit = arg("limit") ?? 300;
if (!Number.isFinite(seconds) || seconds < 1 || seconds > 600 ||
    !Number.isInteger(limit) || limit < 1 || limit > 1000) {
  console.log(JSON.stringify({ status: "BLOCKED",
    note: "seconds 1..600, limit int 1..1000" }, null, 2));
  process.exit(1);
}
const run = process.argv.includes("--run");
const cfg = loadConfig(process.env);
if (!run) {
  const repo = createMemoryRepository();
  const r = await collectPumpPortal(repo, { seconds, limit });
  const dump = repo._dump();
  console.log(JSON.stringify({ mode: "dry-run",
    status: r.status === "down" ? "BLOCKED" : "PASS",
    note: "memory ingest; no DB writes", result: r,
    memory: { raw: dump.raw.length, events: dump.events.length,
      health: dump.health.map((h) =>
        ({ component: h.component, status: h.status })) } },
    null, 2));
  process.exit(r.status === "down" ? 1 : 0);
}
const missing = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]
  .filter((k) => !cfg.values[k]);
if (missing.length) {
  console.log(JSON.stringify({ mode: "run", status: "BLOCKED",
    missing, config: redactConfig(cfg) }, null, 2));
  process.exit(0);
}
const repo = createPostgrestRepository({
  url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
const r = await collectPumpPortal(repo, { seconds, limit });
console.log(JSON.stringify({ mode: "run",
  status: r.status === "ok" ? "PASS" : "FAIL", result: r },
  null, 2));
process.exit(r.status === "ok" ? 0 : 1);
