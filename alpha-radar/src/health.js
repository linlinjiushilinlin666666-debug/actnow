// T09: system health + source cursor engine (stage 1 item 5).
// Persists component health (system_health) and collector cursors
// (source_cursors) so a dead/stale source is BLOCKED/down, never mistaken
// for "no new messages". Cursors only move forward; backfill planning is
// deterministic ranges from cursor+1 to head.
export class HealthError extends Error {
  constructor(reasons) {
    super(`health: ${reasons.join(", ")}`);
    this.name = "HealthError";
    this.reasons = reasons;
  }
}
export const HEALTH_STATUSES = ["ok", "degraded", "down"];
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function nonNegInt(v) { return v == null || (Number.isInteger(Number(v)) && Number(v) >= 0); }

export async function recordHealth(repo, opts = {}) {
  const reasons = [];
  if (!NAME.test(String(opts.component ?? ""))) reasons.push("bad_component");
  if (!HEALTH_STATUSES.includes(opts.status)) reasons.push(`bad_status:${opts.status}`);
  for (const k of ["lastBlock", "collectLatencyMs", "processLatencyMs", "pushLatencyMs"])
    if (!nonNegInt(opts[k])) reasons.push(`bad_number:${k}`);
  if (opts.lagSeconds != null && !(Number.isFinite(Number(opts.lagSeconds)) && Number(opts.lagSeconds) >= 0))
    reasons.push("bad_number:lagSeconds");
  if (opts.status === "ok" && opts.error) reasons.push("ok_with_error");
  if (reasons.length) throw new HealthError(reasons);
  const at = opts.now ? new Date(opts.now) : new Date();
  return repo.addHealth({
    component: opts.component, status: opts.status,
    last_block: opts.lastBlock ?? null, lag_seconds: opts.lagSeconds ?? null,
    collect_latency_ms: opts.collectLatencyMs ?? null,
    process_latency_ms: opts.processLatencyMs ?? null,
    push_latency_ms: opts.pushLatencyMs ?? null,
    error: opts.error ? String(opts.error).slice(0, 500) : null,
    checked_at: at.toISOString(),
  });
}

// expectations: [{component, maxAgeSec}] -> per-component verdict.
// Missing or stale report = down (BLOCKED), never ok.
export async function evaluateComponents(repo, expectations = [], { now } = {}) {
  const at = now ? new Date(now) : new Date();
  const out = [];
  for (const exp of expectations) {
    if (!NAME.test(String(exp.component ?? ""))) throw new HealthError(["bad_component"]);
    const maxAgeSec = Number(exp.maxAgeSec ?? 300);
    const rows = await repo.listHealth(exp.component);
    const latest = rows.length ? rows[rows.length - 1] : null;
    if (!latest) {
      out.push({ component: exp.component, status: "down", blocked: true,
                 reasons: ["never_reported"], latest: null, ageSec: null });
      continue;
    }
    const ageSec = Math.max(0, (at - new Date(latest.checked_at)) / 1000);
    if (ageSec > maxAgeSec) {
      out.push({ component: exp.component, status: "down", blocked: true,
                 reasons: ["stale_report"], latest, ageSec });
    } else {
      out.push({ component: exp.component, status: latest.status,
                 blocked: latest.status === "down",
                 reasons: latest.status === "ok" ? [] : [`reported_${latest.status}`],
                 latest, ageSec });
    }
  }
  return { status: out.some((x) => x.status === "down") ? "down"
           : out.some((x) => x.status === "degraded") ? "degraded" : "ok",
           components: out };
}

export async function advanceCursor(repo, opts = {}) {
  const reasons = [];
  if (!NAME.test(String(opts.sourceName ?? ""))) reasons.push("bad_source_name");
  if (opts.lastBlock != null && !nonNegInt(opts.lastBlock)) reasons.push("bad_number:lastBlock");
  if (opts.lastBlock == null && !opts.lastCursor) reasons.push("cursor_value_required");
  if (reasons.length) throw new HealthError(reasons);
  const existing = await repo.getCursor(opts.sourceName);
  if (existing && existing.last_block != null && opts.lastBlock != null &&
      Number(opts.lastBlock) < Number(existing.last_block))
    throw new HealthError(["cursor_regression"]);
  const at = opts.now ? new Date(opts.now) : new Date();
  return repo.upsertCursor({
    source_name: opts.sourceName, chain: opts.chain ?? existing?.chain ?? null,
    last_block: opts.lastBlock ?? existing?.last_block ?? null,
    last_cursor: opts.lastCursor ?? existing?.last_cursor ?? null,
    updated_at: at.toISOString(),
  });
}

// Deterministic backfill ranges (cursor, head] in batches. No cursor = BLOCKED
// by caller (cannot invent a start block); here null cursor throws.
export function planBackfill(cursorBlock, headBlock, batchSize = 2000) {
  if (cursorBlock == null || headBlock == null) throw new HealthError(["backfill_bounds_required"]);
  const from = Number(cursorBlock), head = Number(headBlock), batch = Number(batchSize);
  if (![from, head, batch].every((n) => Number.isInteger(n) && n >= 0) || batch === 0)
    throw new HealthError(["bad_backfill_bounds"]);
  const ranges = [];
  for (let s = from + 1; s <= head; s += batch)
    ranges.push({ fromBlock: s, toBlock: Math.min(head, s + batch - 1) });
  return { ranges, totalBlocks: Math.max(0, head - from), upToDate: head <= from };
}
