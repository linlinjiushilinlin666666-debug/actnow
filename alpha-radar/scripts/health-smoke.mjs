// T09 real-DB smoke for the supervisor. Default dry-run touches nothing.
// --run writes marked rows (component/source t09-smoke): health ok,
// cursor advance (monotonic), evaluate fresh=ok / missing=down.
import { loadConfig, redactConfig } from "../src/config.js";
import { createPostgrestRepository } from "../src/repository.js";
import { recordHealth, evaluateComponents, advanceCursor, planBackfill } from "../src/health.js";
const run = process.argv.includes("--run");
const cfg = loadConfig(process.env);
const needed = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const missing = needed.filter((k) => !cfg.values[k]);
if (!run) {
  console.log(JSON.stringify({ mode: "dry-run", status: missing.length ? "BLOCKED" : "READY",
    missing, config: redactConfig(cfg),
    plan: ["record t09-smoke health ok", "advance t09-smoke cursor",
           "evaluate fresh ok + never-reported down", "plan backfill"] }, null, 2));
  process.exit(0);
}
if (missing.length) { console.log(JSON.stringify({ mode: "run", status: "BLOCKED", missing })); process.exit(0); }
const repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
const block = Math.floor(Date.now() / 1000);
const health = await recordHealth(repo, { component: "t09-smoke", status: "ok", lastBlock: block, lagSeconds: 0 });
const cursor = await advanceCursor(repo, { sourceName: "t09-smoke", chain: "bnb", lastBlock: block });
const verdict = await evaluateComponents(repo, [
  { component: "t09-smoke", maxAgeSec: 300 },
  { component: "t09-never-reported", maxAgeSec: 300 },
]);
const plan = planBackfill(block, block + 2500, 2000);
const pass = health.status === "ok" && Number(cursor.last_block) === block &&
  verdict.components[0].status === "ok" && verdict.components[1].status === "down" &&
  plan.ranges.length === 2;
console.log(JSON.stringify({ mode: "run", status: pass ? "PASS" : "FAIL",
  results: { healthId: health.id, cursorBlock: cursor.last_block,
    verdict: verdict.components.map((c) => ({ component: c.component, status: c.status, reasons: c.reasons })),
    backfillRanges: plan.ranges.length } }, null, 2));
process.exit(pass ? 0 : 1);
