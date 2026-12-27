// T11/T12 real-source collection (binance/okx/tg/x).
// Default (dry-run): fetch the real Binance/OKX/TG sources, parse, and
// ingest into an in-memory repository. No DB writes, no keys needed.
// --run (supervisor, real env): same collection into Supabase alpha_radar
// via PostgREST; re-running is idempotent (content_hash duplicates).
// Options: --source=binance,okx,tg,x  --limit=N
import { loadConfig, redactConfig } from "../src/config.js";
import { createMemoryRepository, createPostgrestRepository } from "../src/repository.js";
import { collectSources, SOURCE_DEFS } from "../src/sources.js";

const args = process.argv.slice(2);
const run = args.includes("--run");
const sourceArg = args.find((a) => a.startsWith("--source="))?.split("=")[1];
const sourceIds = sourceArg ? sourceArg.split(",").map((s) => s.trim()).filter(Boolean) : null;
const limitArg = Number(args.find((a) => a.startsWith("--limit="))?.split("=")[1]);
const limit = Number.isInteger(limitArg) && limitArg > 0 ? Math.min(limitArg, 50) : 20;
const known = new Set(SOURCE_DEFS.map((d) => d.id));
if (sourceIds && sourceIds.some((id) => !known.has(id))) {
  console.log(JSON.stringify({ status: "FAIL", error: `unknown source: ${sourceIds.join(",")}`,
    known: [...known] }, null, 2));
  process.exit(1);
}

if (!run) {
  const repo = createMemoryRepository();
  const r = await collectSources(repo, { limit, sourceIds });
  const again = await collectSources(repo, { limit, sourceIds });
  const dump = repo._dump();
  console.log(JSON.stringify({
    mode: "dry-run", status: r.status === "blocked" ? "BLOCKED" : "PASS",
    note: "real external fetch + memory ingest; no DB writes",
    first: r, secondRunTotals: again.totals,
    memory: { raw: dump.raw.length, events: dump.events.length,
              projects: dump.projects.length, health: dump.health.length,
              cursors: dump.cursors.map((c) => c.source_name) },
  }, null, 2));
  process.exit(r.status === "blocked" ? 1 : 0);
}

const cfg = loadConfig(process.env);
const needed = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const missing = needed.filter((k) => !cfg.values[k]);
if (missing.length) {
  console.log(JSON.stringify({ mode: "run", status: "BLOCKED", missing,
    config: redactConfig(cfg),
    plan: ["collect binance/okx/tg/x real sources", "ingest raw_items->events->projects",
           "record collector health + cursors", "idempotent re-run = duplicates"] }, null, 2));
  process.exit(0);
}
const repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
const r = await collectSources(repo, { limit, sourceIds });
const pass = r.status !== "blocked" && r.totals.kept >= 1 && r.totals.counts.failed === 0;
console.log(JSON.stringify({ mode: "run", status: pass ? "PASS" : "FAIL", results: r }, null, 2));
process.exit(pass ? 0 : 1);
