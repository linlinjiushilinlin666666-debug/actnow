// T07 real-DB smoke for the supervisor (real env injected there).
// Default dry-run touches nothing. --run writes marked smoke rows
// (source_name=t07-smoke): ingest official event, evaluate to WATCHING
// (UNKNOWN risk), enqueue notifications (expect A dual-channel queued,
// dedup re-enqueue no-op), dispatch with NO senders (expect
// blocked_no_sender, rows stay queued - nothing is actually sent).
// Secrets from process.env only, never printed.
import { loadConfig, redactConfig } from "../src/config.js";
import { createPostgrestRepository } from "../src/repository.js";
import { ingest } from "../src/ingest.js";
import { evaluateEvent } from "../src/lifecycle.js";
import { enqueueNotifications, dispatchNotifications } from "../src/notify.js";

const run = process.argv.includes("--run");
const cfg = loadConfig(process.env);
const needed = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const missing = needed.filter((k) => !cfg.values[k]);
if (!run) {
  console.log(JSON.stringify({ mode: "dry-run",
    status: missing.length ? "BLOCKED" : "READY", missing,
    config: redactConfig(cfg),
    plan: ["ingest official smoke event", "evaluateEvent to WATCHING",
           "enqueue A telegram+wxpusher queued", "re-enqueue dedup no-op",
           "dispatch without senders -> blocked_no_sender, stays queued"] }, null, 2));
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
  sourceType: "official_api", sourceName: "t07-smoke", sourceGrade: "S",
  externalId: `smoke-${suffix}`, payload: { smoke: true, suffix },
  projectName: `T07 Smoke ${suffix}`, chain: "bnb", contractAddress: addr,
  module: "launch", eventType: "ido", title: `[T07 SMOKE] ${suffix}`,
});
const evaluated = await evaluateEvent(repo, created.eventId, {
  credibilityInputs: { officialSource: 100, onchainEvidence: null,
    codeEvidence: null, multiSource: null, timeliness: 90 },
  valueInputs: { safety: null, teamProject: 50, tokenomicsReward: null,
    participationCost: 80, heatCompetition: null },
  actionWindowOpen: true,
});
const enqueued = await enqueueNotifications(repo, created.eventId,
  { actionWindowOpen: true });
const reenqueued = await enqueueNotifications(repo, created.eventId,
  { actionWindowOpen: true });
const dispatched = await dispatchNotifications(repo, { senders: {}, limit: 5 });
const mine = dispatched.results.filter((x) =>
  enqueued.rows.some((r) => r.notificationId === x.notificationId));
const rows = await repo.listNotifications(created.eventId);
const pass = created.status === "created" && evaluated.state === "WATCHING" &&
  enqueued.priority === "A" && enqueued.rows.length === 2 &&
  enqueued.rows.every((r) => r.inserted && r.status === "queued") &&
  reenqueued.rows.every((r) => !r.inserted) &&
  mine.length === 2 && mine.every((x) => x.outcome === "blocked_no_sender") &&
  rows.length === 2 && rows.every((r) => r.status === "queued");
console.log(JSON.stringify({ mode: "run", status: pass ? "PASS" : "FAIL",
  results: { created, evaluated: { state: evaluated.state },
             enqueued, reenqueued, dispatchedMine: mine, rows } }, null, 2));
process.exit(pass ? 0 : 1);
