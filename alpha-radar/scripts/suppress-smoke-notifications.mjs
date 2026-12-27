// T21 smoke notification cleanup (T07 + T10 markers).
// Default dry-run: list queued rows matching payload.title prefix
// "[T07 SMOKE]" (notify-smoke.mjs) or "T10 Smoke" (pipeline-smoke.mjs;
// real DB ids 13/14 found T21). Exact known prefixes only.
// --run: update matched rows to status=suppressed (allowed by
// notifications status check queued|sent|failed|suppressed).
// Idempotent: second run matches 0. No DB env -> BLOCKED.
import { loadConfig, redactConfig } from "../src/config.js";
import { createPostgrestRepository } from "../src/repository.js";
import { suppressSmokeNotifications } from "../src/senders.js";

const run = process.argv.includes("--run");
const cfg = loadConfig(process.env);
const missing = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]
  .filter((k) => !cfg.values[k]);
if (missing.length) {
  console.log(JSON.stringify({ mode: run ? "run" : "dry-run",
    status: "BLOCKED", missing, config: redactConfig(cfg),
    note: "cannot query notifications without DB env; nothing changed" },
    null, 2));
  process.exit(0);
}
const repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
const result = await suppressSmokeNotifications(repo, { write: run });
console.log(JSON.stringify({ mode: run ? "run" : "dry-run",
  ...result,
  note: run ? "matched rows suppressed; rerun should match 0"
    : "dry-run only; rerun with --run to suppress" }, null, 2));
process.exit(result.status === "BLOCKED" ? 1 : 0);
