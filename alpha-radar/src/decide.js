// T08: manual decision + execution order engine (stage 1 item 4).
// The system never holds keys, signs, or moves funds: a human records a
// decision, and only an ACTIONABLE event with a participate decision can
// produce an execution order (操作单) for manual confirmation in the
// owner's own wallet. Confirm tokens are returned once in plaintext and
// stored only as sha256 hashes; confirming consumes the token.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export class DecideError extends Error {
  constructor(reasons) {
    super(`decide: ${reasons.join(", ")}`);
    this.name = "DecideError";
    this.reasons = reasons;
  }
}

export const CHOICES = ["participate", "watch", "reject"];
export const ACTION_TYPES = ["subscribe", "mint", "claim", "swap", "stake", "bridge", "other"];
const TERMINAL = new Set(["EXPIRED", "CANCELLED", "REJECTED", "ARCHIVED"]);

export const hashToken = (token) =>
  createHash("sha256").update(String(token)).digest("hex");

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
  if (opts.deadlineAt && new Date(opts.deadlineAt) <= now)
    reasons.push("deadline_in_past");
  if (reasons.length) throw new DecideError(reasons);

  const confirmToken = randomBytes(24).toString("base64url");
  const execution = await repo.addExecution({
    event_id: eventId, decision_id: decision.id, action_type: actionType,
    chain: opts.chain ?? event.chain ?? null,
    contract_address: opts.contractAddress
      ? String(opts.contractAddress).toLowerCase() : event.contract_address ?? null,
    official_url: opts.officialUrl ?? null,
    amount_planned: opts.amountPlanned ?? null,
    amount_unit: opts.amountUnit ?? null,
    max_cost: opts.maxCost ?? null,
    deadline_at: opts.deadlineAt ?? event.deadline_at ?? null,
    status: "pending_confirm",
    confirm_token_hash: hashToken(confirmToken),
  });
  // Plaintext token leaves exactly once (into the owner's notification);
  // only its hash is stored.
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
    throw new DecideError(["execution_expired"]);
  }
  const given = Buffer.from(hashToken(token ?? ""));
  const stored = Buffer.from(ex.confirm_token_hash ?? "");
  if (given.length !== stored.length || !timingSafeEqual(given, stored))
    throw new DecideError(["bad_confirm_token"]);
  await repo.updateExecution(executionId, {
    status: "confirmed", confirmed_at: at.toISOString(), confirm_token_hash: null,
  });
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
  await repo.updateExecution(executionId, {
    status: failed ? "failed" : "executed",
    tx_hash: txHash ? String(txHash).toLowerCase() : null,
    result_note: resultNote, executed_at: at.toISOString(),
  });
  return repo.getExecution(executionId);
}

export async function cancelExecution(repo, executionId) {
  const ex = await repo.getExecution(executionId);
  if (!ex) throw new DecideError(["execution_not_found"]);
  if (!["draft", "pending_confirm"].includes(ex.status))
    throw new DecideError([`not_cancellable:${ex.status}`]);
  await repo.updateExecution(executionId, { status: "cancelled", confirm_token_hash: null });
  return repo.getExecution(executionId);
}

// Sweep draft/pending orders past deadline to expired. Returns count.
export async function expireExecutions(repo, eventId, { now } = {}) {
  const at = now ? new Date(now) : new Date();
  const rows = await repo.listExecutions(eventId);
  let expired = 0;
  for (const ex of rows) {
    if (["draft", "pending_confirm"].includes(ex.status) &&
        ex.deadline_at && new Date(ex.deadline_at) <= at) {
      await repo.updateExecution(ex.id, { status: "expired", confirm_token_hash: null });
      expired++;
    }
  }
  return expired;
}
