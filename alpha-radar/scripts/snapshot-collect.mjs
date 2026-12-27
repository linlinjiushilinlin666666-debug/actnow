// T30 snapshot collect CLI. Default dry-run fetches signed targets and
// reports status/http/hash/paragraphs, writes nothing. --run appends
// snapshot_runs rows (env SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY).
// Never writes raw_items, never notifies. Any blocked -> exit 1.
import { pathToFileURL } from "node:url";
import { loadConfig, redactConfig } from "../src/config.js";
import { createPostgrestRepository } from "../src/repository.js";
import { SNAPSHOT_TARGETS } from "../src/snapshot-targets.js";
import { fetchSnapshot } from "../src/snapshot-diff.js";
import { collectTarget } from "../src/snapshot-collect.js";

export function parseArgs(argv) {
  const opts = { run: argv.includes("--run") };
  for (const a of argv) {
    if (a === "--run") continue;
    const m = a.match(/^--([a-z-]+)=(.*)$/);
    if (!m) return { error: `bad_arg:${a}` };
    opts[m[1]] = m[2];
  }
  if (opts.target && !SNAPSHOT_TARGETS.some((t) => t.id === opts.target))
    return { error: `unknown_target:${opts.target}` };
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.error) {
    console.log(JSON.stringify({ status: "FAIL", error: opts.error,
      usage: "snapshot-collect.mjs [--target=id] [--run]" }, null, 2));
    process.exit(2);
  }
  const targets = SNAPSHOT_TARGETS.filter((t) => t.enabled &&
    (!opts.target || t.id === opts.target));
  if (!opts.run) {
    const results = [];
    for (const t of targets) {
      const r = await fetchSnapshot(t.url, { kind: t.kind });
      results.push(r.status === "ok"
        ? { target_id: t.id, status: "ok", http: r.http,
            hash: r.snapshot.hash,
            paragraphs: r.snapshot.paragraphs.length }
        : { target_id: t.id, status: "blocked", http: r.http ?? null,
            error: r.error });
    }
    console.log(JSON.stringify({ mode: "dry-run", results,
      note: "nothing written" }, null, 2));
    process.exit(results.some((r) => r.status === "blocked") ? 1 : 0);
  }
  const cfg = loadConfig(process.env);
  const missing = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]
    .filter((k) => !cfg.values[k]);
  if (missing.length) {
    console.log(JSON.stringify({ mode: "run", status: "BLOCKED", missing,
      config: redactConfig(cfg), note: "nothing written without env" },
      null, 2));
    process.exit(1);
  }
  const repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
    serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
    schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
  const results = [];
  for (const t of targets) { // one target failing never stops the rest
    try { results.push(await collectTarget(repo, t)); }
    catch (e) { results.push({ target_id: t.id, status: "blocked",
      error: String(e?.name || "collect_error").slice(0, 80) }); }
  }
  console.log(JSON.stringify({ mode: "run", results }, null, 2));
  process.exit(results.some((r) =>
    r.status === "blocked" || r.ingest_error) ? 1 : 0);
}

if (process.argv[1] &&
    import.meta.url === pathToFileURL(process.argv[1]).href) await main();
