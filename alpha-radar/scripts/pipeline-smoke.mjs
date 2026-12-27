// T10 stage-1 end-to-end smoke. Default dry-run touches nothing.
// --run (supervisor, real env): one marked raw item through
// ingest->evaluate->notify; notifications stay queued (no sender, no fake send).
import { loadConfig, redactConfig } from "../src/config.js";
import { createPostgrestRepository } from "../src/repository.js";
import { runPipeline } from "../src/pipeline.js";
const run = process.argv.includes("--run");
const cfg = loadConfig(process.env);
const needed = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const missing = needed.filter((k) => !cfg.values[k]);
if (!run) {
  console.log(JSON.stringify({ mode: "dry-run", status: missing.length ? "BLOCKED" : "READY",
    missing, config: redactConfig(cfg),
    plan: ["ingest t10-smoke official raw", "evaluate (UNKNOWN risk -> WATCHING)",
           "enqueue notifications queued, no send", "record pipeline health"] }, null, 2));
  process.exit(0);
}
if (missing.length) { console.log(JSON.stringify({ mode: "run", status: "BLOCKED", missing })); process.exit(0); }
const repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
const stamp = Math.floor(Date.now() / 1000);
const addr = `0x${stamp.toString(16).padStart(40, "0")}`;
const r = await runPipeline(repo, {
  raw: { sourceType: "official_api", sourceName: "t10-smoke", sourceGrade: "S",
    externalId: `t10-${stamp}`, payload: { smoke: true },
    projectName: `T10 Smoke ${stamp}`, chain: "bnb", contractAddress: addr,
    module: "launch", eventType: "ido", title: `T10 Smoke ${stamp} IDO` },
  evaluation: {
    credibilityInputs: { officialSource: 100, onchainEvidence: null, codeEvidence: null, multiSource: null, timeliness: 90 },
    valueInputs: { safety: null, teamProject: 50, tokenomicsReward: null, participationCost: 90, heatCompetition: null },
    actionWindowOpen: true },
  notify: { actionWindowOpen: true },
  component: "t10-smoke",
});
const pass = r.status === "processed" && r.evaluated.state === "WATCHING" &&
  r.evaluated.riskStatus === "UNKNOWN" && r.humanDecisionRequired === false &&
  r.notifications.rows.length >= 1 &&
  r.notifications.rows.every((x) => x.status === "queued" || x.status === "suppressed");
console.log(JSON.stringify({ mode: "run", status: pass ? "PASS" : "FAIL",
  results: { eventId: r.ingested.eventId, state: r.evaluated.state,
    riskStatus: r.evaluated.riskStatus, priority: r.notifications.priority,
    rows: r.notifications.rows, health: r.health } }, null, 2));
process.exit(pass ? 0 : 1);
