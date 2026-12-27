// T53 Clanker v5 Launched collection (Base).
// Dry-run: real eth_getLogs + memory ingest, twice for idempotency.
// --run: real DB ingest (supervisor env). RPC: BASE_RPC_HTTPS env,
// else base-rpc.publicnode.com; chunk default 100 (drpc free cap).
import { loadConfig, redactConfig } from "../src/config.js";
import { createMemoryRepository,
  createPostgrestRepository } from "../src/repository.js";
import { collectClanker } from "../src/clanker.js";
import { DEFAULT_BASE_PAIRS_HTTPS_URL } from "../src/pairs.js";

const args = Object.fromEntries(process.argv.slice(2)
  .filter((a) => a.startsWith("--") && a.includes("="))
  .map((a) => { const [k, v] = a.slice(2).split("=");
    return [k, Number(v)]; }));
const run = process.argv.includes("--run");
const cfg = loadConfig(process.env);
const httpsUrl = cfg.values.BASE_RPC_HTTPS ||
  DEFAULT_BASE_PAIRS_HTTPS_URL;
const endpointSource = cfg.values.BASE_RPC_HTTPS
  ? "env BASE_RPC_HTTPS" : "fallback base-rpc.publicnode.com";
const opts = { httpsUrl,
  ...(args.lookback ? { lookbackBlocks: args.lookback } : {}),
  ...(args["from-block"] ? { fromBlock: args["from-block"] } : {}),
  ...(args["to-block"] ? { toBlock: args["to-block"] } : {}),
  ...(args.limit ? { limit: args.limit } : {}),
  ...(args.chunk ? { chunkBlocks: args.chunk } : {}) };

if (!run) {
  const repo = createMemoryRepository();
  const first = await collectClanker(repo, opts);
  const second = first.fromBlock != null
    ? await collectClanker(repo,
        { ...opts, fromBlock: first.fromBlock, toBlock: first.toBlock })
    : null;
  const dump = repo._dump();
  console.log(JSON.stringify({ mode: "dry-run",
    status: first.status === "blocked" ? "BLOCKED" : "PASS",
    note: "real eth_getLogs + memory ingest; no DB writes",
    endpointSource, first,
    secondRun: second && { status: second.status,
      fetched: second.fetched, kept: second.kept,
      counts: second.counts, error: second.error },
    memory: { raw: dump.raw.length, events: dump.events.length,
      projects: dump.projects.length,
      health: dump.health.map((h) =>
        ({ component: h.component, status: h.status })),
      cursors: dump.cursors } }, null, 2));
  process.exit(first.status === "blocked" ? 1 : 0);
}
const missing = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]
  .filter((k) => !cfg.values[k]);
if (missing.length) {
  console.log(JSON.stringify({ mode: "run", status: "BLOCKED",
    missing, config: redactConfig(cfg), endpointSource,
    note: "no DB writes without env" }, null, 2));
  process.exit(0);
}
const repo = createPostgrestRepository({
  url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
const r = await collectClanker(repo, opts);
const pass = r.status !== "blocked" && r.counts.failed === 0;
console.log(JSON.stringify({ mode: "run",
  status: pass ? "PASS" : "FAIL", endpointSource, result: r },
  null, 2));
process.exit(pass ? 0 : 1);
