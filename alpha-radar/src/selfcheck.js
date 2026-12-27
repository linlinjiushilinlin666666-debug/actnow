// T04: stage-0 closing self-check. Pure/local only: no network, no DB,
// no real secrets. Aggregates T01 config, T02 logger/backoff and T03
// source-health into one verdict. Missing config or a blocked/stale
// source => BLOCKED (never "no news"); an internal probe failure => FAIL.
import { loadConfig, redactConfig } from "./config.js";
import { logLine, classifyError, BlockedError, backoffMs } from "./logger.js";

export const STAGE0_TASKS = ["T00", "T01", "T02", "T03", "T04"];

export function runSelfCheck({ env = {}, registry = null, now = new Date() } = {}) {
  const checks = [];

  const cfg = loadConfig(env);
  checks.push({
    id: "config",
    status: cfg.ready ? "PASS" : "BLOCKED",
    detail: cfg.ready ? "required config present" : `blocked: ${cfg.blocked.map((b) => b.key).join(",")}`,
  });

  // Logger probe: a secret-looking field must never survive into output.
  const probe = logLine("info", "selfcheck.probe", { api_key: "probe-value", ok: true }, now);
  const redactionOk = !probe.includes("probe-value") && probe.includes('"***"');
  checks.push({ id: "logger_redaction", status: redactionOk ? "PASS" : "FAIL", detail: redactionOk ? "secret field redacted" : "secret leaked into log line" });

  const taxonomyOk =
    classifyError(new BlockedError("missing_key")).status === "BLOCKED" &&
    classifyError({ status: 429 }).status === "BLOCKED" &&
    classifyError(new Error("boom")).status === "FAIL";
  checks.push({ id: "error_taxonomy", status: taxonomyOk ? "PASS" : "FAIL", detail: taxonomyOk ? "BLOCKED distinct from FAIL" : "taxonomy mismatch" });

  const backoffOk = backoffMs(0) === 1000 && backoffMs(1) === 2000 && backoffMs(99) === 60000;
  checks.push({ id: "backoff", status: backoffOk ? "PASS" : "FAIL", detail: backoffOk ? "exponential, capped at 60000ms" : "backoff mismatch" });

  let sources = [];
  if (registry) {
    sources = registry.snapshot(now);
    const blocked = sources.filter((s) => s.status !== "PASS");
    checks.push({
      id: "source_health",
      status: sources.length === 0 ? "BLOCKED" : blocked.length ? "BLOCKED" : "PASS",
      detail: sources.length === 0 ? "no sources registered" : blocked.length ? `blocked: ${blocked.map((s) => s.id).join(",")}` : `${sources.length} source(s) fresh`,
    });
  } else {
    checks.push({ id: "source_health", status: "BLOCKED", detail: "no registry supplied (collection starts T05+)" });
  }

  const status = checks.some((c) => c.status === "FAIL") ? "FAIL"
    : checks.some((c) => c.status === "BLOCKED") ? "BLOCKED" : "PASS";
  return {
    service: "alpha-radar", task: "T04", stage: 0, stage0Tasks: STAGE0_TASKS,
    checkedAt: now.toISOString(), status, checks, sources,
    config: redactConfig(cfg), missingOptional: cfg.missingOptional,
  };
}
