// T13 BNB Chain read-only RPC probe.
// Default (dry-run): real HTTPS/WSS probe, health+cursor into memory repo.
// --run (supervisor, real env): same probe, health+cursor into Supabase.
// Endpoints: BNB_RPC_HTTPS / BNB_RPC_WSS env, else public fallbacks.
// Never writes raw_items/Event/Project.
import { loadConfig, redactConfig } from "../src/config.js";
import { createMemoryRepository, createPostgrestRepository } from "../src/repository.js";
import { runChainProbe, DEFAULT_HTTPS_URL, DEFAULT_WSS_URL } from "../src/chain.js";

const run = process.argv.includes("--run");
const cfg = loadConfig(process.env);
const httpsUrl = cfg.values.BNB_RPC_HTTPS || DEFAULT_HTTPS_URL;
const wssUrl = cfg.values.BNB_RPC_WSS || DEFAULT_WSS_URL;
const endpointSource = {
  https: cfg.values.BNB_RPC_HTTPS ? "env BNB_RPC_HTTPS" : "fallback bsc-dataseed.binance.org",
  wss: cfg.values.BNB_RPC_WSS ? "env BNB_RPC_WSS" : "fallback bsc-rpc.publicnode.com",
};

if (!run) {
  const repo = createMemoryRepository();
  const r = await runChainProbe(repo, { httpsUrl, wssUrl });
  const dump = repo._dump();
  console.log(JSON.stringify({ mode: "dry-run",
    status: r.status === "blocked" ? "BLOCKED" : "PASS",
    note: "real RPC probe + memory health/cursor; no DB writes, no raw/Event/Project",
    endpointSource, result: r,
    memory: { health: dump.health.map((h) => ({ component: h.component, status: h.status, last_block: h.last_block })),
              cursors: dump.cursors, raw: dump.raw.length,
              events: dump.events.length, projects: dump.projects.length } }, null, 2));
  process.exit(r.status === "blocked" ? 1 : 0);
}

const needed = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const missing = needed.filter((k) => !cfg.values[k]);
if (missing.length) {
  const repo = createMemoryRepository();
  const r = await runChainProbe(repo, { httpsUrl, wssUrl });
  console.log(JSON.stringify({ mode: "run", status: "BLOCKED", missing,
    config: redactConfig(cfg), endpointSource,
    note: "probe ran read-only; health/cursor NOT written to DB without env",
    result: r }, null, 2));
  process.exit(0);
}
const repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
const r = await runChainProbe(repo, { httpsUrl, wssUrl });
const pass = r.status !== "blocked" && r.health?.component === "chain-probe";
console.log(JSON.stringify({ mode: "run", status: pass ? "PASS" : "FAIL",
  endpointSource, result: r }, null, 2));
process.exit(pass ? 0 : 1);
