// T19 GoPlus token security check (BSC).
// Default dry-run: real GoPlus request, print mapping, no DB writes.
//   --address=0x...          check explicit contract (dry-run sample)
//   (no address)             dry-run sample = BSC USDT, labeled as sample
// --run: candidates = recent events with contract_address (limit 5),
//   write risk_checks (checker=goplus, idempotent per event).
//   --run --address=0x... --event-id=N   write for one explicit event
//   --batch=<key>            T25 explicit recheck batch (^[A-Za-z0-9_-]{1,40}$);
//                            same batch duplicate, new batch appends a row
// No anomaly found != safe. API failure = UNKNOWN, nothing written.
import { loadConfig, redactConfig } from "../src/config.js";
import { createMemoryRepository, createPostgrestRepository } from "../src/repository.js";
import { runSecurityChecks, BATCH_KEY_RE, candidatesFromEvents } from "../src/goplus.js";

const args = process.argv.slice(2);
const run = args.includes("--run");
const arg = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const address = arg("address");
const eventId = arg("event-id") ? Number(arg("event-id")) : null;
const limit = Math.min(20, Math.max(1, Number(arg("limit") || 5)));
const batchKey = arg("batch") ?? null;
const paceMs = arg("pace-ms") == null ? 0 : Number(arg("pace-ms"));
const retries = arg("retries") == null ? 2 : Number(arg("retries"));
if (!Number.isInteger(paceMs) || paceMs < 0 || paceMs > 60000 ||
    !Number.isInteger(retries) || retries < 0 || retries > 5) {
  console.log(JSON.stringify({ mode: run ? "run" : "dry-run",
    status: "BLOCKED", paceMs: arg("pace-ms"), retries: arg("retries"),
    note: "pace-ms must be int 0..60000, retries int 0..5" }, null, 2));
  process.exit(1);
}
const chainArg = (arg("chain") || "bnb").toLowerCase();
const CHAINS = { bnb: ["bnb"], base: ["base"], eth: ["eth"],
  all: ["bnb", "base", "eth"] };
if (!CHAINS[chainArg]) {
  console.log(JSON.stringify({ mode: run ? "run" : "dry-run",
    status: "BLOCKED", chain: chainArg,
    note: "chain must be bnb|base|eth|all" }, null, 2));
  process.exit(1);
}
if (batchKey != null && !BATCH_KEY_RE.test(batchKey)) {
  console.log(JSON.stringify({ mode: run ? "run" : "dry-run",
    status: "BLOCKED", batchKey,
    note: "bad batch key: must match ^[A-Za-z0-9_-]{1,40}$" }, null, 2));
  process.exit(1); // BLOCKED must not look like success to scripts/CI
}
const cfg = loadConfig(process.env);
const USDT = "0x55d398326f99059ff775485246999027b3197955";

if (!run) {
  const repo = createMemoryRepository();
  const candidates = [{ eventId, contractAddress: address || USDT,
    chain: chainArg === "all" ? "bnb" : chainArg }];
  const results = await runSecurityChecks(repo, candidates, { write: false, batchKey });
  console.log(JSON.stringify({ mode: "dry-run",
    status: results[0].status === "failed" ? "BLOCKED" : "PASS",
    note: address ? "explicit address, no DB writes"
      : "sample address BSC USDT (API parse verification), no DB writes",
    results }, null, 2));
  process.exit(results[0].status === "failed" ? 1 : 0);
}

const needed = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const missing = needed.filter((k) => !cfg.values[k]);
if (missing.length) {
  console.log(JSON.stringify({ mode: "run", status: "BLOCKED", missing,
    config: redactConfig(cfg),
    note: "risk_checks NOT written without env" }, null, 2));
  process.exit(0);
}
const repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });

let candidates;
if (address) {
  if (eventId == null) {
    console.log(JSON.stringify({ mode: "run", status: "BLOCKED",
      note: "risk_checks schema requires event_id or contract_id; pass --event-id=N with --address, or omit --address to use recent contract events" }, null, 2));
    process.exit(0);
  }
  candidates = [{ eventId, contractAddress: address,
    chain: chainArg === "all" ? "bnb" : chainArg }];
} else {
  const events = await repo.listRecentContractEvents(limit, CHAINS[chainArg]);
  candidates = candidatesFromEvents(events);
}
const results = await runSecurityChecks(repo, candidates,
  { write: true, batchKey, paceMs, retries });
const written = results.filter((r) => r.status === "written" || r.status === "duplicate");
console.log(JSON.stringify({ mode: "run",
  status: candidates.length && written.length ? "PASS" : "FAIL",
  candidates: candidates.length, results }, null, 2));
process.exit(candidates.length && written.length ? 0 : 1);
