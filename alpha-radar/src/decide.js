// T08: manual decision + execution order engine (stage 1 item 4).
// The system never holds keys, signs, or moves funds: a human records a
// decision, and only an ACTIONABLE event with a participate decision can
// produce an execution order (操作单) for manual confirmation in the
// owner's own wallet. Confirm tokens are returned once in plaintext and
// stored only as sha256 hashes; confirming consumes the token.
// WebCrypto only (T44): runs in Node >=19 and CF Pages Functions
// without nodejs_compat. No node:crypto import.

export class DecideError extends Error {
  constructor(reasons) {
    super(`decide: ${reasons.join(", ")}`);
    this.name = "DecideError";
    this.reasons = reasons;
  }
}

export const CHOICES = ["participate", "watch", "reject"];
export const DEFAULT_CONFIRM_TTL_MS = 24 * 3600 * 1000; // supervisor: plan A

async function audit(repo, ex, action, fromStatus, toStatus, detail = {}) {
  if (typeof repo.addExecutionAudit !== "function") return;
  await repo.addExecutionAudit({ execution_id: ex.id, event_id: ex.event_id,
    action, actor: "owner", from_status: fromStatus, to_status: toStatus,
    detail });
}
export const ACTION_TYPES = ["subscribe", "mint", "claim", "swap", "stake", "bridge", "other"];
const TERMINAL = new Set(["EXPIRED", "CANCELLED", "REJECTED", "ARCHIVED"]);

export async function hashToken(token) {
  const buf = await crypto.subtle.digest("SHA-256",
    new TextEncoder().encode(String(token)));
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_")
    .replace(/=+$/, "");
}
function timingSafeEqualStr(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function domainMatches(url, officialDomain) {
  if (!officialDomain) return false;
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    const dom = String(officialDomain).toLowerCase().replace(/^www\./, "");
    return host === dom || host.endsWith(`.${dom}`);
  } catch { return false; }
}

export async function recordDecision(repo, eventId, { choice, note = null, decidedBy = "owner" } = {}) {
  if (!CHOICES.includes(choice)) throw new DecideError([`bad_choice:${choice}`]);
  const event = await repo.getEvent(eventId);
  if (!event) throw new DecideError(["event_not_found"]);
  if (TERMINAL.has(event.state)) throw new DecideError([`event_terminal:${event.state}`]);
  if (choice === "participate" && event.state !== "ACTIONABLE")
    throw new DecideError([`participate_requires_actionable:${event.state}`]);
  return repo.addDecision({
    event_id: eventId, choice, note, decided_by: decidedBy,
  });
}

export async function createExecution(repo, eventId, opts = {}) {
  const reasons = [];
  const event = await repo.getEvent(eventId);
  if (!event) throw new DecideError(["event_not_found"]);
  if (event.state !== "ACTIONABLE") reasons.push(`event_not_actionable:${event.state}`);
  const decisions = await repo.listDecisions(eventId);
  const decision = opts.decisionId
    ? decisions.find((d) => d.id === opts.decisionId)
    : [...decisions].reverse().find((d) => d.choice === "participate");
  if (!decision || decision.choice !== "participate")
    reasons.push("participate_decision_required");
  const actionType = opts.actionType ?? "other";
  if (!ACTION_TYPES.includes(actionType)) reasons.push(`bad_action_type:${actionType}`);
  for (const [k, v] of [["amountPlanned", opts.amountPlanned], ["maxCost", opts.maxCost]])
    if (v != null && !(Number.isFinite(Number(v)) && Number(v) >= 0))
      reasons.push(`bad_amount:${k}`);
  if (opts.amountPlanned != null && opts.maxCost != null &&
      Number(opts.amountPlanned) > Number(opts.maxCost))
    reasons.push("amount_exceeds_max_cost");
  if (opts.contractAddress != null &&
      !/^0x[0-9a-f]{40}$/.test(String(opts.contractAddress).toLowerCase()))
    reasons.push("bad_contract_address");
  // Money path: a non-official entry URL is rejected, not silently kept.
  if (opts.officialUrl != null && !domainMatches(opts.officialUrl, event.official_domain))
    reasons.push("official_url_domain_mismatch");
  const now = opts.now ? new Date(opts.now) : new Date();
  // TTL priority: opts.deadlineAt > event.deadline_at > now+24h.
  const deadlineAt = opts.deadlineAt ?? event.deadline_at ??
    new Date(now.getTime() + DEFAULT_CONFIRM_TTL_MS).toISOString();
  if (!(new Date(deadlineAt) > now)) reasons.push("deadline_in_past");
  if (reasons.length) throw new DecideError(reasons);

  const confirmToken = randomToken();
  const execution = await repo.addExecution({
    event_id: eventId, decision_id: decision.id, action_type: actionType,
    chain: opts.chain ?? event.chain ?? null,
    contract_address: opts.contractAddress
      ? String(opts.contractAddress).toLowerCase() : event.contract_address ?? null,
    official_url: opts.officialUrl ?? null,
    amount_planned: opts.amountPlanned ?? null,
    amount_unit: opts.amountUnit ?? null,
    max_cost: opts.maxCost ?? null,
    deadline_at: new Date(deadlineAt).toISOString(),
    status: "pending_confirm",
    confirm_token_hash: await hashToken(confirmToken),
  });
  await audit(repo, execution, "created", null, "pending_confirm",
    { action_type: actionType, deadline_at: execution.deadline_at });
  // Plaintext token leaves exactly once (CLI stdout); only hash stored.
  return { execution, confirmToken };
}

export async function confirmExecution(repo, executionId, token, { now } = {}) {
  const ex = await repo.getExecution(executionId);
  if (!ex) throw new DecideError(["execution_not_found"]);
  if (ex.status !== "pending_confirm")
    throw new DecideError([`not_pending_confirm:${ex.status}`]);
  const at = now ? new Date(now) : new Date();
  if (ex.deadline_at && new Date(ex.deadline_at) <= at) {
    await repo.updateExecution(executionId, { status: "expired", confirm_token_hash: null });
    await audit(repo, ex, "expired", ex.status, "expired",
      { reason: "deadline_passed_at_confirm" });
    throw new DecideError(["execution_expired"]);
  }
  const given = await hashToken(token ?? "");
  const stored = ex.confirm_token_hash ?? "";
  if (!timingSafeEqualStr(given, stored)) {
    await audit(repo, ex, "confirm_rejected", ex.status, ex.status,
      { reason: "bad_confirm_token" }); // never token plaintext/hash
    throw new DecideError(["bad_confirm_token"]);
  }
  await repo.updateExecution(executionId, {
    status: "confirmed", confirmed_at: at.toISOString(), confirm_token_hash: null,
  });
  await audit(repo, ex, "confirmed", "pending_confirm", "confirmed", {});
  return repo.getExecution(executionId);
}

export async function recordExecutionResult(repo, executionId,
  { txHash = null, resultNote = null, failed = false, now } = {}) {
  const ex = await repo.getExecution(executionId);
  if (!ex) throw new DecideError(["execution_not_found"]);
  if (ex.status !== "confirmed")
    throw new DecideError([`not_confirmed:${ex.status}`]);
  if (txHash != null && !/^0x[0-9a-f]{64}$/.test(String(txHash).toLowerCase()))
    throw new DecideError(["bad_tx_hash"]);
  const at = now ? new Date(now) : new Date();
  const toStatus = failed ? "failed" : "executed";
  await repo.updateExecution(executionId, {
    status: toStatus,
    tx_hash: txHash ? String(txHash).toLowerCase() : null,
    result_note: resultNote, executed_at: at.toISOString(),
  });
  await audit(repo, ex, failed ? "result_failed" : "result_executed",
    "confirmed", toStatus,
    { tx_hash: txHash ? String(txHash).toLowerCase() : null });
  return repo.getExecution(executionId);
}

export async function cancelExecution(repo, executionId) {
  const ex = await repo.getExecution(executionId);
  if (!ex) throw new DecideError(["execution_not_found"]);
  if (!["draft", "pending_confirm"].includes(ex.status))
    throw new DecideError([`not_cancellable:${ex.status}`]);
  await repo.updateExecution(executionId, { status: "cancelled", confirm_token_hash: null });
  await audit(repo, ex, "cancelled", ex.status, "cancelled", {});
  return repo.getExecution(executionId);
}

// Sweep draft/pending orders past deadline to expired. Returns count.
export async function expireExecutions(repo, eventId = null, { now } = {}) {
  const at = now ? new Date(now) : new Date();
  const rows = eventId != null ? await repo.listExecutions(eventId)
    : await repo.listExpiredCandidates(at.toISOString());
  let expired = 0;
  for (const ex of rows) {
    if (["draft", "pending_confirm"].includes(ex.status) &&
        ex.deadline_at && new Date(ex.deadline_at) <= at) {
      await repo.updateExecution(ex.id, { status: "expired", confirm_token_hash: null });
      await audit(repo, ex, "expired", ex.status, "expired",
        { reason: "deadline_passed_sweep" });
      expired++;
    }
  }
  return expired;
}
