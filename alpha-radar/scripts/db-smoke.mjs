// T05 real-DB smoke for the supervisor to run where real env is injected.
// Default is a dry run (prints plan, touches nothing). With --run it writes
// clearly-marked smoke rows (source_name=t05-smoke, unique suffix) into the
// alpha_radar schema via the Data API and verifies, end to end:
//   1) first ingest creates project+event(DETECTED)
//   2) identical re-delivery is duplicate_raw, no second event
//   3) second source with same chain_contract strong key merges
//   4) transition_event DETECTED->VERIFYING succeeds once, stale retry false
//   5) illegal transition VERIFYING->ACTIONABLE is rejected by the DB
// Rows are append-only by design (raw_items cannot be deleted); smoke rows
// stay as audit evidence and are identifiable by source_name/title prefix.
// Secrets come from process.env only and are never printed.
import { loadConfig, redactConfig } from "../src/config.js";
import { createPostgrestRepository } from "../src/repository.js";
import { ingest } from "../src/ingest.js";

const run = process.argv.includes("--run");
const cfg = loadConfig(process.env);
const needed = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const missing = needed.filter((k) => !cfg.values[k]);

if (!run) {
  console.log(JSON.stringify({ mode: "dry-run", status: missing.length ? "BLOCKED" : "READY",
    missing, config: redactConfig(cfg),
    plan: ["ingest create", "ingest duplicate_raw", "ingest strong-key merge",
           "transition DETECTED->VERIFYING", "stale transition false",
           "illegal VERIFYING->ACTIONABLE rejected"] }, null, 2));
  process.exit(0);
}
if (missing.length) {
  console.log(JSON.stringify({ mode: "run", status: "BLOCKED", missing }));
  process.exit(0);
}

const repo = createPostgrestRepository({
  url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar",
});
const suffix = Date.now().toString(16);
const addr = `0x${suffix.padStart(40, "0").slice(-40)}`;
const common = {
  projectName: `T05 Smoke ${suffix}`, chain: "bnb", contractAddress: addr,
  module: "onchain_radar", eventType: "token_create",
  title: `[T05 SMOKE] ${suffix}`,
};
const results = {};
const first = await ingest(repo, { ...common, sourceType: "official_api",
  sourceName: "t05-smoke", externalId: `smoke-${suffix}-1`,
  payload: { smoke: true, suffix, step: 1 } });
results.create = first;
const dup = await ingest(repo, { ...common, sourceType: "official_api",
  sourceName: "t05-smoke", externalId: `smoke-${suffix}-1`,
  payload: { smoke: true, suffix, step: 1 } });
results.duplicate = dup;
const merged = await ingest(repo, { ...common, sourceType: "onchain",
  sourceName: "t05-smoke-chain", externalId: `smoke-${suffix}-2`,
  payload: { smoke: true, suffix, step: 2 } });
results.merge = merged;
results.transition = await repo.transitionEvent({ eventId: first.eventId,
  from: "DETECTED", to: "VERIFYING", stateVersion: 1, reason: "t05_smoke" });
results.staleTransition = await repo.transitionEvent({ eventId: first.eventId,
  from: "DETECTED", to: "VERIFYING", stateVersion: 1, reason: "t05_smoke_stale" });
try {
  await repo.transitionEvent({ eventId: first.eventId, from: "VERIFYING",
    to: "ACTIONABLE", stateVersion: 2, reason: "t05_smoke_illegal" });
  results.illegalTransition = "NOT_REJECTED";
} catch (e) {
  results.illegalTransition = `rejected status=${e.status} code=${e.code}`;
}
const pass = first.status === "created" && dup.status === "duplicate_raw" &&
  dup.eventId === first.eventId && merged.status === "merged" &&
  merged.eventId === first.eventId && results.transition === true &&
  results.staleTransition === false &&
  String(results.illegalTransition).startsWith("rejected");
console.log(JSON.stringify({ mode: "run", status: pass ? "PASS" : "FAIL", results }, null, 2));
process.exit(pass ? 0 : 1);
