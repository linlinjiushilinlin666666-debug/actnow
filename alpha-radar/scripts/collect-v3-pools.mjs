// T15 PancakeSwap V3 PoolCreated collection.
// Default (dry-run): real eth_getLogs + memory ingest, run twice to show
// txHash+logIndex idempotency. --run (supervisor): real DB ingest.
// Options: --lookback=N (default 100) --from-block=N --to-block=N --limit=N
// Endpoint: BNB_RPC_HTTPS env, else https://bsc-rpc.publicnode.com
// (bsc-dataseed rejects eth_getLogs, see docs/17).
import { loadConfig, redactConfig } from "../src/config.js";
import { createMemoryRepository, createPostgrestRepository } from "../src/repository.js";
import { collectV3Pools } from "../src/v3pools.js";
import { DEFAULT_PAIRS_HTTPS_URL, DEFAULT_ETH_PAIRS_HTTPS_URL,
  DEFAULT_BASE_PAIRS_HTTPS_URL } from "../src/pairs.js";

const args = Object.fromEntries(process.argv.slice(2)
  .filter((a) => a.startsWith("--") && a.includes("=") && !a.startsWith("--chain="))
  .map((a) => { const [k, v] = a.slice(2).split("="); return [k, Number(v)]; }));
const run = process.argv.includes("--run");
const chainArg = (process.argv.find((a) => a.startsWith("--chain=")) || "")
  .slice(8) || "bnb";
if (!["bnb", "eth", "base"].includes(chainArg)) {
  console.log(JSON.stringify({ status: "BLOCKED",
    error: `bad_chain ${chainArg}` }, null, 2));
  process.exit(2);
}
const cfg = loadConfig(process.env);
const httpsUrl = chainArg === "eth"
  ? cfg.values.ETH_RPC_HTTPS || DEFAULT_ETH_PAIRS_HTTPS_URL
  : chainArg === "base"
    ? cfg.values.BASE_RPC_HTTPS || DEFAULT_BASE_PAIRS_HTTPS_URL
    : cfg.values.BNB_RPC_HTTPS || DEFAULT_PAIRS_HTTPS_URL;
const opts = { chain: chainArg, httpsUrl,
  ...(args.lookback ? { lookbackBlocks: args.lookback } : {}),
  ...(args["from-block"] ? { fromBlock: args["from-block"] } : {}),
  ...(args["to-block"] ? { toBlock: args["to-block"] } : {}),
  ...(args.limit ? { limit: args.limit } : {}),
  ...(args.chunk ? { chunkBlocks: args.chunk } : {}) };
const endpointSource = chainArg === "eth"
  ? (cfg.values.ETH_RPC_HTTPS ? "env ETH_RPC_HTTPS"
    : "fallback ethereum-rpc.publicnode.com")
  : chainArg === "base"
    ? (cfg.values.BASE_RPC_HTTPS ? "env BASE_RPC_HTTPS"
      : "fallback base-rpc.publicnode.com")
    : (cfg.values.BNB_RPC_HTTPS ? "env BNB_RPC_HTTPS"
      : "fallback bsc-rpc.publicnode.com");

if (!run) {
  const repo = createMemoryRepository();
  const first = await collectV3Pools(repo, opts);
  // Same explicit range again: duplicates must not create twice.
  const second = first.fromBlock != null
    ? await collectV3Pools(repo, { ...opts, fromBlock: first.fromBlock, toBlock: first.toBlock })
    : null;
  const dump = repo._dump();
  console.log(JSON.stringify({ mode: "dry-run",
    status: first.status === "blocked" ? "BLOCKED" : "PASS",
    note: "real eth_getLogs + memory ingest; no DB writes",
    endpointSource, first,
    secondRun: second && { status: second.status, fetched: second.fetched,
      kept: second.kept, counts: second.counts, error: second.error },
    memory: { raw: dump.raw.length, events: dump.events.length,
      projects: dump.projects.length,
      health: dump.health.map((h) => ({ component: h.component, status: h.status })),
      cursors: dump.cursors } }, null, 2));
  process.exit(first.status === "blocked" ? 1 : 0);
}

const needed = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const missing = needed.filter((k) => !cfg.values[k]);
if (missing.length) {
  console.log(JSON.stringify({ mode: "run", status: "BLOCKED", missing,
    config: redactConfig(cfg), endpointSource,
    note: "no DB writes without env; collection not run" }, null, 2));
  process.exit(0);
}
const repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
const r = await collectV3Pools(repo, opts);
const pass = r.status !== "blocked" && r.counts.failed === 0;
console.log(JSON.stringify({ mode: "run", status: pass ? "PASS" : "FAIL",
  endpointSource, result: r }, null, 2));
process.exit(pass ? 0 : 1);
