// T18 testnet RPC read-only probes (BSC Testnet 97 + opBNB Testnet 5611).
// Default (dry-run): real RPC probes, health+cursor into memory repo.
// --run (supervisor, real env): same probes, health+cursor into Supabase.
// Endpoints: BSC_TESTNET_RPC_HTTPS / OPBNB_TESTNET_RPC_HTTPS env, else
// publicnode defaults. Never writes raw_items/Event/Project.
import { loadConfig, redactConfig } from "../src/config.js";
import { createMemoryRepository, createPostgrestRepository } from "../src/repository.js";
import { runTestnetProbe, TESTNETS } from "../src/testnet.js";

const run = process.argv.includes("--run");
const cfg = loadConfig(process.env);
const urls = {}, endpointSource = {};
for (const net of TESTNETS) {
  urls[net.id] = process.env[net.envKey] || net.defaultUrl;
  endpointSource[net.id] = process.env[net.envKey]
    ? `env ${net.envKey}` : `default ${new URL(net.defaultUrl).host}`;
}

if (!run) {
  const repo = createMemoryRepository();
  const r = await runTestnetProbe(repo, { urls });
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
  const r = await runTestnetProbe(repo, { urls });
  console.log(JSON.stringify({ mode: "run", status: "BLOCKED", missing,
    config: redactConfig(cfg), endpointSource,
    note: "probe ran read-only; health/cursor NOT written to DB without env",
    result: r }, null, 2));
  process.exit(0);
}
const repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
const r = await runTestnetProbe(repo, { urls });
const pass = r.status !== "blocked" && r.networks.every((n) => n.health?.component);
console.log(JSON.stringify({ mode: "run", status: pass ? "PASS" : "FAIL",
  endpointSource, result: r }, null, 2));
process.exit(pass ? 0 : 1);
