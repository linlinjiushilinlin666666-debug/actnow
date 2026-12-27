// T22: unified orchestration for already-collected events.
// pending (DETECTED/VERIFYING/CONFIRMED, no score yet)
//   -> evaluateEvent (existing lifecycle + dual score persistence)
//   -> enqueueNotifications (existing priority/dedup; queue only)
// Never sends: dispatch stays with notify-dispatch + credentials (T21).
// ACTIONABLE means human decision required, never auto-executed.
// Inputs are derived only from stored evidence facts; anything not
// evidenced stays null and is reported in missing[] - never invented.
// Callers/tests may inject verified inputs per event via inputsFor.
import { evaluateEvent, evidenceContext } from "./lifecycle.js";
import { enqueueNotifications } from "./notify.js";
import { credibilityScore, valueScore } from "./scoring.js";

export function deriveInputs(evidence) {
  const credibilityInputs = {
    officialSource: evidence.hasOfficialSource ? 100 : null,
    onchainEvidence: evidence.hasOnchainEvidence ? 100 : null,
    codeEvidence: null,
    multiSource: (evidence.sourceCount ?? 0) >= 2 ? 100 : null,
    timeliness: null,
  };
  const valueInputs = {
    safety: null, teamProject: null, tokenomicsReward: null,
    participationCost: null, heatCompetition: null,
  };
  return { credibilityInputs, valueInputs };
}

export async function orchestratePending(repo, {
  limit = 20, source = null, write = false, inputsFor = null,
  senderMissing = null, now,
} = {}) {
  const pending = await repo.listPendingEvents({ limit, source });
  const results = [];
  for (const event of pending) {
    const prior = await repo.listScores(event.id);
    if (prior.length) {
      results.push({ eventId: event.id, title: event.title, state: event.state,
        action: "skipped_already_scored",
        scoreVersions: prior.map((s) => s.score_version) });
      continue;
    }
    const sources = await repo.listEventSources(event.id);
    const evidence = evidenceContext(sources);
    const injected = inputsFor ? await inputsFor(event, evidence) : null;
    const derived = deriveInputs(evidence);
    const credibilityInputs = { ...derived.credibilityInputs,
      ...(injected?.credibilityInputs ?? {}) };
    const valueInputs = { ...derived.valueInputs,
      ...(injected?.valueInputs ?? {}) };
    const missing = {
      credibility: credibilityScore(credibilityInputs).missing,
      value: valueScore(valueInputs).missing,
    };
    if (!write) {
      results.push({ eventId: event.id, title: event.title, state: event.state,
        action: "would_evaluate", evidence, missing });
      continue;
    }
    const actionWindowOpen = injected?.actionWindowOpen === true;
    const evaluated = await evaluateEvent(repo, event.id, {
      credibilityInputs, valueInputs,
      vetoFlags: injected?.vetoFlags ?? {},
      risk: injected?.risk ?? undefined,
      manualReview: injected?.manualReview === true,
      actionWindowOpen,
      now, actor: "orchestrate",
    });
    let notifications = null;
    if (evaluated.scoreVersion != null) {
      // Same actionWindowOpen as evaluate: official ACTIONABLE + short
      // window must classify S, not A (T22 priority routing fix).
      const enq = await enqueueNotifications(repo, event.id,
        { now, actionWindowOpen });
      notifications = { priority: enq.priority, template: enq.template,
        rows: enq.rows.map((r) => ({ channel: r.channel, status: r.status,
          inserted: r.inserted })) };
    }
    results.push({ eventId: event.id, title: event.title,
      action: evaluated.scoreVersion != null ? "evaluated" : "stopped",
      state: evaluated.state, transitions: evaluated.transitions,
      stoppedAt: evaluated.stoppedAt ?? null,
      reasons: evaluated.reasons ?? [],
      credibilityScore: evaluated.credibility?.score ?? null,
      valueScore: evaluated.value?.score ?? null,
      scoreVersion: evaluated.scoreVersion ?? null,
      riskStatus: evaluated.riskStatus ?? null, missing,
      notifications,
      humanDecisionRequired: evaluated.state === "ACTIONABLE" });
  }
  return {
    mode: write ? "run" : "dry-run",
    scanned: pending.length,
    evaluated: results.filter((r) => r.action === "evaluated").length,
    skipped: results.filter((r) => r.action === "skipped_already_scored").length,
    stopped: results.filter((r) => r.action === "stopped").length,
    notificationsInserted: results.reduce((n, r) =>
      n + (r.notifications?.rows.filter((x) => x.inserted).length ?? 0), 0),
    // Sending is out of scope here; report credential state honestly.
    send: senderMissing && Object.keys(senderMissing).length
      ? { status: "BLOCKED", missing: senderMissing }
      : { status: "not_attempted_queue_only" },
    results,
  };
}
