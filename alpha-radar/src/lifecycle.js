// T06: lifecycle engine (stage 1 item 2). Advances an event through
// DETECTED -> VERIFYING -> CONFIRMED -> SCORING -> WATCHING/ACTIONABLE/
// SUSPICIOUS using only stored evidence + caller-supplied verified facts.
// Deterministic code scores (src/scoring.js); a model never scores here.
// Guards come from src/state-machine.js validateTransition; every move
// goes through repo.transitionEvent (DB optimistic lock + state log).
// Missing evidence stops the walk with machine-readable reasons - it is
// never treated as "safe" or "no news". UNKNOWN risk cannot reach
// ACTIONABLE without manualReview; a hard veto can never be outweighed.
import { validateTransition } from "./state-machine.js";
import { credibilityScore, valueScore, hardVeto, classifyRisk } from "./scoring.js";

export class LifecycleError extends Error {
  constructor(reasons) {
    super(`lifecycle: ${reasons.join(", ")}`);
    this.name = "LifecycleError";
    this.reasons = reasons;
  }
}

const OFFICIAL_TYPES = new Set(["official_api", "exchange", "launchpad"]);

// Derive confirmation context from stored event_sources + raw_items.
export function evidenceContext(sources = []) {
  const raws = sources.map((s) => s.raw).filter(Boolean);
  const distinctSources = new Set(raws.map((r) => `${r.source_type}:${r.source_name}`));
  return {
    hasRawEvidence: raws.length > 0,
    sourceCount: distinctSources.size,
    hasOfficialSource: sources.some((s) =>
      s.source_grade === "S" || s.source_grade === "A" ||
      (s.raw && OFFICIAL_TYPES.has(s.raw.source_type))),
    // T52: true official channel only (grade A onchain is not).
    hasOfficialChannel: raws.some((r) => OFFICIAL_TYPES.has(r.source_type)),
    sourceTypes: [...new Set(raws.map((r) => r.source_type))],
    hasOnchainEvidence: raws.some((r) =>
      r.source_type === "onchain" && r.confirmation !== "PENDING"),
    withdrawn: raws.some((r) => r.payload && r.payload.withdrawn === true),
  };
}

async function step(repo, event, to, ctx, reason, actor, trail) {
  const check = validateTransition(event.state, to, ctx);
  if (!check.ok) return { moved: false, reasons: check.reasons };
  const from = event.state;
  const ok = await repo.transitionEvent({
    eventId: event.id, from, to,
    stateVersion: event.state_version, reason, actor,
  });
  if (!ok) return { moved: false, reasons: ["stale_state_version"] };
  trail.push(`${from}->${to}`);
  const fresh = await repo.getEvent(event.id);
  return { moved: true, event: fresh ?? { ...event, state: to, state_version: event.state_version + 1 } };
}

// opts: { credibilityInputs, valueInputs, vetoFlags, risk:{dangerFlags,
//   warningFlags, positiveIndicators, evidenceCount, checker, flags, evidence},
//   manualReview, actionWindowOpen, now, actor, modelExplanation }
export async function evaluateEvent(repo, eventId, opts = {}) {
  let event = await repo.getEvent(eventId);
  if (!event) throw new LifecycleError(["event_not_found"]);
  const sources = await repo.listEventSources(eventId);
  const ev = evidenceContext(sources);
  const actor = opts.actor ?? "system";
  const trail = [];
  const base = {
    ...ev, deadlineAt: event.deadline_at ?? null, now: opts.now,
    manualReview: opts.manualReview === true,
    actionWindowOpen: opts.actionWindowOpen === true,
  };
  const done = (extra = {}) => ({
    eventId, state: event.state, stateVersion: event.state_version,
    transitions: trail, evidence: ev, ...extra,
  });

  if (event.state === "DETECTED") {
    const r = await step(repo, event, "VERIFYING", base, "lifecycle_verify", actor, trail);
    if (!r.moved) return done({ stoppedAt: "VERIFYING", reasons: r.reasons });
    event = r.event;
  }
  if (event.state === "VERIFYING") {
    const r = await step(repo, event, "CONFIRMED", base, "lifecycle_confirm", actor, trail);
    if (!r.moved) return done({ stoppedAt: "CONFIRMED", reasons: r.reasons });
    event = r.event;
  }
  if (event.state === "CONFIRMED" || event.state === "WATCHING" || event.state === "ACTIONABLE") {
    const ready = opts.credibilityInputs &&
      Object.values(opts.credibilityInputs).some((v) => v != null);
    const r = await step(repo, event, "SCORING",
      { ...base, credibilityInputsReady: ready === true },
      "lifecycle_scoring", actor, trail);
    if (!r.moved) return done({ stoppedAt: "SCORING", reasons: r.reasons });
    event = r.event;
  }
  if (event.state !== "SCORING")
    return done({ stoppedAt: event.state, reasons: [`not_evaluable:${event.state}`] });

  // SCORING: deterministic dual score + veto + risk, persisted as a new
  // score_version (history never overwritten), risk check row if supplied.
  const cred = credibilityScore(opts.credibilityInputs ?? {});
  const val = valueScore(opts.valueInputs ?? {});
  const veto = hardVeto(opts.vetoFlags ?? {});
  const riskStatus = classifyRisk(opts.risk ?? {});
  if (opts.risk) {
    await repo.addRiskCheck({
      event_id: eventId, checker: opts.risk.checker ?? "manual",
      risk_status: riskStatus, flags: opts.risk.flags ?? {},
      evidence: opts.risk.evidence ?? null,
    });
  }
  const prior = await repo.listScores(eventId);
  const sameVersion = prior.filter((s) => s.event_version === (event.version ?? 1));
  const scoreVersion = sameVersion.length
    ? Math.max(...sameVersion.map((s) => s.score_version)) + 1 : 1;
  const scoreRow = await repo.addScore({
    event_id: eventId, event_version: event.version ?? 1,
    credibility_score: cred.score, value_score: val.score,
    credibility_inputs: opts.credibilityInputs ?? null,
    value_inputs: opts.valueInputs ?? null,
    veto: veto.veto, veto_reasons: veto.reasons,
    model_explanation: opts.modelExplanation ?? null,
    score_version: scoreVersion,
  });
  const scored = {
    credibility: cred, value: val, veto, riskStatus,
    scoreId: scoreRow?.id ?? null, scoreVersion,
  };
  const ctx = { ...base, credibilityScore: cred.score, valueScore: val.score,
                veto: veto.veto, riskStatus };

  if (veto.veto || riskStatus === "DANGEROUS") {
    const reason = veto.veto ? `hard_veto:${veto.reasons.join("|")}` : "risk_dangerous";
    const r = await step(repo, event, "SUSPICIOUS",
      { ...ctx, suspicionReason: reason }, reason, actor, trail);
    if (r.moved) event = r.event;
    return done({ ...scored, stoppedAt: event.state, reasons: r.moved ? [reason] : r.reasons });
  }
  const act = await step(repo, event, "ACTIONABLE", ctx, "lifecycle_actionable", actor, trail);
  if (act.moved) { event = act.event; return done({ ...scored, reasons: [] }); }
  const watch = await step(repo, event, "WATCHING", ctx, "lifecycle_watching", actor, trail);
  if (watch.moved) event = watch.event;
  return done({ ...scored, stoppedAt: event.state,
                reasons: watch.moved ? act.reasons : watch.reasons });
}
