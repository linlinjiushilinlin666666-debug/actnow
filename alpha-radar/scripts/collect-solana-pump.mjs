// T45 Solana Pump.fun new-token collection.
// Default dry-run: real RPC signatures + memory ingest, rerun shows
// cursor increment (0 fresh) / duplicate handling. --run: real DB.
import { loadConfig, redactConfig } from "../src/config.js";
import { createMemoryRepository, createPostgrestRepository } from
  "../src/repository.js";
import { collectSolanaPump, DEFAULT_SOLANA_RPC_URL } from
  "../src/solana-pump.js";

const args = Object.fromEntries(process.argv.slice(2)
  .filter((a) => a.startsWith("--") && a.includes("="))
  .map((a) => { const [k, v] = a.slice(2).split("="); return [k, Number(v)]; }));
const run = process.argv.includes("--run");
const cfg = loadConfig(process.env);
const rpcUrl = cfg.values.SOLANA_RPC_URL || DEFAULT_SOLANA_RPC_URL;
const opts = { rpcUrl,
  signatureLimit: args.limit || Number(cfg.values.SOLANA_SIGNATURE_LIMIT) || 25,
  maxPages: args.pages || Number(cfg.values.SOLANA_MAX_PAGES) || 10 };
const endpointSource = cfg.values.SOLANA_RPC_URL
  ? "env SOLANA_RPC_URL" : "fallback solana-rpc.publicnode.com";

if (!run) {
  const repo = createMemoryRepository();
  const first = await collectSolanaPump(repo, opts);
  const second = first.status !== "blocked"
    ? await collectSolanaPump(repo, opts) : null;
  const dump = repo._dump();
  console.log(JSON.stringify({ mode: "dry-run",
    status: first.status === "blocked" ? "BLOCKED"
      : first.status === "ok" ? "PASS" : "FAIL",
    note: "real RPC + memory ingest; no DB writes",
    endpointSource, first,
    secondRun: second && { status: second.status,
      fetched: second.fetched, kept: second.kept,
      counts: second.counts, error: second.error },
    memory: { raw: dump.raw.length, events: dump.events.length,
      health: dump.health.map((h) => ({ component: h.component,
        status: h.status })), cursors: dump.cursors } }, null, 2));
  process.exit(first.status === "ok" ? 0 : 1);
}
const missing = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]
  .filter((k) => !cfg.values[k]);
if (missing.length) {
  console.log(JSON.stringify({ mode: "run", status: "BLOCKED", missing,
    config: redactConfig(cfg), endpointSource,
    note: "no DB writes without env; collection not run" }, null, 2));
  process.exit(0);
}
const repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
const r = await collectSolanaPump(repo, opts);
const pass = r.status === "ok" && r.counts.failed === 0;
console.log(JSON.stringify({ mode: "run",
  status: pass ? "PASS" : "FAIL", endpointSource, result: r }, null, 2));
process.exit(pass ? 0 : 1);
