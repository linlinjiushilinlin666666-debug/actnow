// T27 execution-order CLI (docs/30 §4.1). System never holds keys or
// signs: create order -> owner confirms with one-time token -> owner
// executes in own wallet -> result backfilled manually.
// Default dry-run validates only, writes nothing, create returns NO
// plaintext token. --run writes via PostgREST (env service key only).
// confirm token: prefer env EXECUTION_CONFIRM_TOKEN; --token= works but
// leaks into shell history/process list — avoid. create --run prints
// confirmToken exactly once on stdout; never logged or persisted.
// Exit: 0 ok, 1 BLOCKED/DecideError, 2 bad arguments.
import { pathToFileURL } from "node:url";
import { loadConfig, redactConfig } from "../src/config.js";
import { createMemoryRepository, createPostgrestRepository }
  from "../src/repository.js";
import { createExecution, confirmExecution, recordExecutionResult,
  cancelExecution, expireExecutions, DecideError, ACTION_TYPES }
  from "../src/decide.js";

// Dry-run create validation (no DB): same shape rules as decide.js.
export function validateCreateDryRun(opts, now = Date.now()) {
  const reasons = [];
  const actionType = opts["action-type"] ?? "other";
  if (!ACTION_TYPES.includes(actionType))
    reasons.push(`bad_action_type:${actionType}`);
  for (const k of ["amount", "max-cost"])
    if (opts[k] != null && !(Number.isFinite(Number(opts[k])) &&
        Number(opts[k]) >= 0)) reasons.push(`bad_amount:${k}`);
  if (opts.amount != null && opts["max-cost"] != null &&
      Number(opts.amount) > Number(opts["max-cost"]))
    reasons.push("amount_exceeds_max_cost");
  if (opts.contract != null &&
      !/^0x[0-9a-f]{40}$/.test(String(opts.contract).toLowerCase()))
    reasons.push("bad_contract_address");
  if (opts["official-url"] != null) {
    try { new URL(opts["official-url"]); }
    catch { reasons.push("bad_official_url"); }
  }
  if (opts.deadline != null) {
    const t = Date.parse(opts.deadline);
    if (!Number.isFinite(t)) reasons.push("bad_deadline");
    else if (t <= now) reasons.push("deadline_in_past");
  }
  return reasons;
}

export const LIST_FIELDS = ["id", "event_id", "decision_id", "action_type",
  "chain", "contract_address", "official_url", "amount_planned",
  "amount_unit", "max_cost", "deadline_at", "status", "confirmed_at",
  "executed_at", "tx_hash", "result_note", "created_at", "updated_at"];
export const pickListFields = (row) => Object.fromEntries(
  LIST_FIELDS.map((k) => [k, row?.[k] ?? null]));

const SUBS = ["create", "confirm", "result", "cancel", "expire", "list"];
export function parseArgs(argv) {
  const [sub, ...rest] = argv;
  if (!SUBS.includes(sub)) return { error: `unknown_subcommand:${sub ?? ""}` };
  const opts = { sub, run: rest.includes("--run"),
    failed: rest.includes("--failed") };
  for (const a of rest) {
    if (a === "--run" || a === "--failed") continue;
    const m = a.match(/^--([a-z-]+)=(.*)$/);
    if (!m) return { error: `bad_arg:${a}` };
    opts[m[1]] = m[2];
  }
  const num = (k, required) => {
    if (opts[k] == null) return required ? `missing:--${k}` : null;
    if (!/^\d+$/.test(opts[k])) return `bad_number:--${k}`;
    opts[k] = Number(opts[k]); return null;
  };
  let err = null;
  if (sub === "create") err = num("event-id", true) || num("decision-id");
  if (["confirm", "result", "cancel"].includes(sub))
    err = num("execution-id", true);
  if (sub === "expire" || sub === "list")
    err = num("event-id") || num("limit");
  if (err) return { error: err };
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.error) {
    console.log(JSON.stringify({ status: "FAIL", error: opts.error,
      usage: "execution.mjs create|confirm|result|cancel|expire|list [--run] [--event-id=N] [--execution-id=N] ..." }, null, 2));
    process.exit(2);
  }
  const cfg = loadConfig(process.env);
  let repo;
  if (opts.run || opts.sub === "list") { // list is read-only: always real DB
    const missing = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]
      .filter((k) => !cfg.values[k]);
    if (missing.length) {
      console.log(JSON.stringify({ mode: "run", status: "BLOCKED", missing,
        config: redactConfig(cfg), note: "nothing written without env" },
        null, 2));
      process.exit(1);
    }
    repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
      serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
      schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
  } else {
    repo = createMemoryRepository(); // write dry-run: validate shape only
  }
  try {
    if (opts.sub === "create") {
      if (!opts.run) {
        const reasons = validateCreateDryRun(opts);
        if (reasons.length) {
          console.log(JSON.stringify({ mode: "dry-run", status: "FAIL",
            reasons }, null, 2));
          process.exit(1);
        }
        console.log(JSON.stringify({ mode: "dry-run", status: "PASS",
          note: "validation only; no row written, no token issued",
          wouldCreate: { event_id: opts["event-id"],
            action_type: opts["action-type"] ?? "other" } }, null, 2));
        return;
      }
      const { execution, confirmToken } = await createExecution(
        repo, opts["event-id"], {
          decisionId: opts["decision-id"] ?? null,
          actionType: opts["action-type"] ?? "other",
          amountPlanned: opts.amount ?? null, amountUnit: opts.unit ?? null,
          maxCost: opts["max-cost"] ?? null,
          contractAddress: opts.contract ?? null,
          officialUrl: opts["official-url"] ?? null,
          deadlineAt: opts.deadline ?? null });
      console.log(JSON.stringify({ mode: "run", status: "created",
        execution: pickListFields(execution), confirmToken }, null, 2));
      return;
    }
    if (!opts.run && opts.sub !== "list") {
      if (opts.sub === "confirm" &&
          !(process.env.EXECUTION_CONFIRM_TOKEN || opts.token)) {
        console.log(JSON.stringify({ mode: "dry-run", status: "BLOCKED",
          note: "confirm token missing: set EXECUTION_CONFIRM_TOKEN env" },
          null, 2));
        process.exit(1);
      }
      console.log(JSON.stringify({ mode: "dry-run", status: "PASS",
        note: "validation only; nothing written", sub: opts.sub,
        execution_id: opts["execution-id"] ?? null }, null, 2));
      return;
    }
    if (opts.sub === "confirm") {
      const token = process.env.EXECUTION_CONFIRM_TOKEN || opts.token;
      if (!token) {
        console.log(JSON.stringify({ status: "BLOCKED",
          note: "confirm token missing: set EXECUTION_CONFIRM_TOKEN env" },
          null, 2));
        process.exit(1);
      }
      const ex = await confirmExecution(repo, opts["execution-id"], token);
      console.log(JSON.stringify({ status: "confirmed",
        execution: pickListFields(ex) }, null, 2));
    } else if (opts.sub === "result") {
      const ex = await recordExecutionResult(repo, opts["execution-id"], {
        txHash: opts["tx-hash"] ?? null, failed: opts.failed,
        resultNote: opts.note ?? null });
      console.log(JSON.stringify({ status: ex.status,
        execution: pickListFields(ex) }, null, 2));
    } else if (opts.sub === "cancel") {
      const ex = await cancelExecution(repo, opts["execution-id"]);
      console.log(JSON.stringify({ status: "cancelled",
        execution: pickListFields(ex) }, null, 2));
    } else if (opts.sub === "expire") {
      const expired = await expireExecutions(repo, opts["event-id"] ?? null);
      console.log(JSON.stringify({ status: "ok", expired }, null, 2));
    } else if (opts.sub === "list") {
      const limit = Math.min(100, Math.max(1, opts.limit || 20));
      const rows = opts["event-id"] != null
        ? await repo.listExecutions(opts["event-id"])
        : await repo.listAllExecutions({ status: opts.status ?? null, limit });
      console.log(JSON.stringify({ status: "ok",
        executions: rows.slice(0, limit).map(pickListFields) }, null, 2));
    }
  } catch (e) {
    if (e instanceof DecideError) {
      console.log(JSON.stringify({ status: "FAIL", reasons: e.reasons },
        null, 2));
      process.exit(1);
    }
    console.log(JSON.stringify({ status: "FAIL",
      error: String(e?.message || e).slice(0, 300) }, null, 2));
    process.exit(1);
  }
}

if (process.argv[1] &&
    import.meta.url === pathToFileURL(process.argv[1]).href) await main();
