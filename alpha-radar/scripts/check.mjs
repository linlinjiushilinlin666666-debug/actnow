// 第一阶段自检：文件齐全、DDL 十表齐、状态枚举齐。文本级校验，不连数据库。
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = ["README.md", ".env.example", "docs/01-architecture.md", "docs/02-data-sources.md",
  "docs/03-state-machine.md", "docs/04-acceptance.md", "db/migrations/0001_init.sql", "db/migrations/0002_execution_audit.sql",
  "db/migrations/0002_solana_contract_case.sql", "db/migrations/0003_snapshot_runs.sql", "db/migrations/0004_outcome_labels.sql",
  "src/state-machine.js", "src/scoring.js", "src/merge.js", "src/repository.js",
  "src/ingest.js", "src/lifecycle.js", "src/notify.js", "src/decide.js", "src/health.js", "src/pipeline.js", "src/sources.js", "src/chain.js", "src/pairs.js", "src/v3pools.js", "src/launchpad.js", "src/launchpad-grad.js", "src/testnet.js", "src/goplus.js", "src/senders.js", "src/orchestrate.js", "scripts/db-smoke.mjs", "scripts/lifecycle-smoke.mjs", "scripts/notify-smoke.mjs", "scripts/decide-smoke.mjs", "scripts/health-smoke.mjs", "scripts/pipeline-smoke.mjs", "scripts/collect-sources.mjs", "scripts/chain-probe.mjs", "scripts/collect-pairs.mjs", "scripts/collect-v3-pools.mjs", "scripts/collect-launchpad.mjs", "scripts/collect-launchpad-grad.mjs", "scripts/testnet-probe.mjs", "scripts/security-check.mjs", "scripts/notify-dispatch.mjs", "scripts/suppress-smoke-notifications.mjs", "scripts/orchestrate-pending.mjs",
  "test/alpha-radar.test.mjs", "test/ingest.test.mjs", "test/lifecycle.test.mjs", "test/notify.test.mjs", "test/decide.test.mjs", "test/health.test.mjs", "test/pipeline.test.mjs", "test/sources.test.mjs", "test/chain.test.mjs", "test/pairs.test.mjs", "test/v3pools.test.mjs", "test/launchpad.test.mjs", "test/launchpad-grad.test.mjs", "test/testnet.test.mjs", "test/goplus.test.mjs", "test/senders.test.mjs"];
let fail = 0;
for (const f of files) if (!existsSync(join(root, f))) { console.error("MISSING", f); fail++; }
const ddl = readFileSync(join(root, "db/migrations/0001_init.sql"), "utf8").toLowerCase();
for (const t of ["raw_items","events","event_sources","projects","contracts","risk_checks",
                 "scores","decisions","executions","system_health"])
  if (!ddl.includes(`create table if not exists ${t}`)) { console.error("MISSING TABLE", t); fail++; }
for (const s of ["detected","verifying","confirmed","scoring","watching","actionable",
                 "expired","cancelled","suspicious","rejected","archived"])
  if (!ddl.includes(`'${s}'`)) { console.error("MISSING STATE", s); fail++; }
const ddlCode = ddl.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n");
const opens = (ddlCode.match(/\(/g) || []).length, closes = (ddlCode.match(/\)/g) || []).length;
if (opens !== closes) { console.error("DDL PAREN MISMATCH", opens, closes); fail++; }
console.log(fail ? `CHECK FAILED (${fail})` : "CHECK OK: files/tables/states complete");
process.exit(fail ? 1 : 0);
