// T06 real-DB smoke for the supervisor (real env injected there).
// Default dry-run touches nothing. --run writes marked smoke rows
// (source_name=t06-smoke) and verifies evaluateEvent walks an official
// event DETECTED->VERIFYING->CONFIRMED->SCORING->WATCHING (UNKNOWN risk,
// no manual review: must NOT reach ACTIONABLE), persisting one scores row.
// Secrets from process.env only, never printed.
import { loadConfig, redactConfig } from "../src/config.js";
import { createPostgrestRepository } from "../src/repository.js";
import { ingest } from "../src/ingest.js";
import { evaluateEvent } from "../src/lifecycle.js";

const run = process.argv.includes("--run");
const cfg = loadConfig(process.env);
const needed = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const missing = needed.filter((k) => !cfg.values[k]);
if (!run) {
  console.log(JSON.stringify({ mode: "dry-run",
    status: missing.length ? "BLOCKED" : "READY", missing,
    config: redactConfig(cfg),
    plan: ["ingest official smoke event", "evaluateEvent to WATCHING (UNKNOWN risk)",
           "scores row persisted score_version=1"] }, null, 2));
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
  sourceType: "official_api", sourceName: "t06-smoke", sourceGrade: "S",
  externalId: `smoke-${suffix}`, payload: { smoke: true, suffix },
  projectName: `T06 Smoke ${suffix}`, chain: "bnb", contractAddress: addr,
  module: "launch", eventType: "ido", title: `[T06 SMOKE] ${suffix}`,
});
const evaluated = await evaluateEvent(repo, created.eventId, {
  credibilityInputs: { officialSource: 100, onchainEvidence: null,
    codeEvidence: null, multiSource: null, timeliness: 90 },
  valueInputs: { safety: null, teamProject: 50, tokenomicsReward: null,
    participationCost: 80, heatCompetition: null },
  actionWindowOpen: true,
});
const scores = await repo.listScores(created.eventId);
const pass = created.status === "created" && evaluated.state === "WATCHING" &&
  evaluated.riskStatus === "UNKNOWN" && scores.length === 1 &&
  Number(scores[0].score_version) === 1;
console.log(JSON.stringify({ mode: "run", status: pass ? "PASS" : "FAIL",
  results: { created, evaluated, scores } }, null, 2));
process.exit(pass ? 0 : 1);
