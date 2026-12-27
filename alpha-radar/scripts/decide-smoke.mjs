// T08 real-DB smoke for the supervisor (real env injected there).
// Default dry-run touches nothing. --run writes marked smoke rows
// (source_name=t08-smoke): ingest official event, evaluate ACTIONABLE
// (manual risk facts), record participate decision, create execution
// order, confirm with the one-time token, record a (fake-marked) result.
// No funds move; the tx hash is a synthetic all-zero smoke marker.
import { loadConfig, redactConfig } from "../src/config.js";
import { createPostgrestRepository } from "../src/repository.js";
import { ingest } from "../src/ingest.js";
import { evaluateEvent } from "../src/lifecycle.js";
import { recordDecision, createExecution, confirmExecution,
         recordExecutionResult } from "../src/decide.js";

const run = process.argv.includes("--run");
const cfg = loadConfig(process.env);
const needed = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const missing = needed.filter((k) => !cfg.values[k]);
if (!run) {
  console.log(JSON.stringify({ mode: "dry-run",
    status: missing.length ? "BLOCKED" : "READY", missing,
    config: redactConfig(cfg),
    plan: ["ingest official smoke event", "evaluate ACTIONABLE",
           "participate decision", "execution pending_confirm",
           "confirm with one-time token", "record smoke result"] }, null, 2));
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
const created = await ingest(repo, {
  sourceType: "official_api", sourceName: "t08-smoke", sourceGrade: "S",
  externalId: `smoke-${suffix}`, payload: { smoke: true, suffix },
  projectName: `T08 Smoke ${suffix}`, chain: "bnb", contractAddress: addr,
  module: "launch", eventType: "ido", title: `[T08 SMOKE] ${suffix}`,
  officialDomain: "example.com",
});
const evaluated = await evaluateEvent(repo, created.eventId, {
  credibilityInputs: { officialSource: 100, timeliness: 90 },
  valueInputs: { safety: 80, participationCost: 90 },
  risk: { checker: "manual", positiveIndicators: ["a", "b", "c"], evidenceCount: 3 },
  actionWindowOpen: true,
});
const decision = await recordDecision(repo, created.eventId,
  { choice: "participate", note: "t08 smoke" });
const { execution, confirmToken } = await createExecution(repo, created.eventId, {
  decisionId: decision.id, actionType: "subscribe", amountPlanned: 1,
  amountUnit: "USDT", maxCost: 2, officialUrl: "https://app.example.com/join",
});
const confirmed = await confirmExecution(repo, execution.id, confirmToken);
const resulted = await recordExecutionResult(repo, execution.id, {
  txHash: `0x${"0".repeat(64)}`, resultNote: "t08 smoke, no funds moved",
});
const pass = created.status === "created" && evaluated.state === "ACTIONABLE" &&
  decision.choice === "participate" && execution.status === "pending_confirm" &&
  confirmed.status === "confirmed" && resulted.status === "executed";
console.log(JSON.stringify({ mode: "run", status: pass ? "PASS" : "FAIL",
  results: { created, evaluated: { state: evaluated.state },
             decisionId: decision.id, executionId: execution.id,
             confirmed: confirmed.status, resulted: resulted.status } }, null, 2));
process.exit(pass ? 0 : 1);
