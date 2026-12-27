// T22: unified orchestration dry-run / run for pending events.
// Default dry-run: read-only scan, zero writes, no network notification.
// --run: evaluateEvent (dual score persisted) + enqueueNotifications
// (queue only, never sends; dispatch needs T21 credentials separately).
// Idempotent: already-scored events skipped, notification dedup kept,
// old score_version rows never overwritten. No DB env -> BLOCKED.
import { loadConfig, redactConfig } from "../src/config.js";
import { createPostgrestRepository } from "../src/repository.js";
import { orchestratePending } from "../src/orchestrate.js";
import { createSenders } from "../src/senders.js";

const run = process.argv.includes("--run");
const arg = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const limit = Math.max(1, Math.min(200, Number(arg("limit", "20")) || 20));
const source = arg("source", null);
const cfg = loadConfig(process.env);
const missing = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]
  .filter((k) => !cfg.values[k]);
if (missing.length) {
  console.log(JSON.stringify({ mode: run ? "run" : "dry-run",
    status: "BLOCKED", missing, config: redactConfig(cfg),
    note: "cannot scan pending events without DB env; nothing changed" },
    null, 2));
  process.exit(0);
}
const repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
const { missing: senderMissing } = createSenders(process.env);
const result = await orchestratePending(repo,
  { limit, source, write: run, senderMissing });
console.log(JSON.stringify({ status: "PASS", ...result,
  note: run
    ? "scores persisted + notifications queued only; no message sent"
    : "dry-run only; zero writes; rerun with --run to evaluate+enqueue" },
  null, 2));
