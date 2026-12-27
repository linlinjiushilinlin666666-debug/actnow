// T10 stage-1 closing: end-to-end pipeline orchestration.
// ingest -> evaluate -> enqueue notifications -> record component health.
// Human decision/execution (T08) is deliberately NOT automated here:
// ACTIONABLE only means "ready for a human", never auto-participate.
// Duplicate raw and name-only manual_review short-circuit without
// re-evaluating or re-alerting (no duplicate notifications).
import { ingest } from "./ingest.js";
import { evaluateEvent } from "./lifecycle.js";
import { enqueueNotifications } from "./notify.js";
import { recordHealth } from "./health.js";

export const STAGE1_TASKS = ["T05", "T06", "T07", "T08", "T09", "T10"];

export class PipelineError extends Error {
  constructor(reasons) {
    super(`pipeline: ${reasons.join(",")}`);
    this.name = "PipelineError";
    this.reasons = reasons;
  }
}

export async function runPipeline(repo, { raw, evaluation = {}, notify = {},
  component = "alpha-pipeline", now } = {}) {
  if (!repo || typeof repo.getEvent !== "function")
    throw new PipelineError(["repo_required"]);
  if (!raw || typeof raw !== "object") throw new PipelineError(["raw_required"]);

  const ingested = await ingest(repo, raw);
  if (ingested.status === "duplicate_raw" || ingested.status === "manual_review") {
    return { status: ingested.status, ingested, evaluated: null,
      notifications: null, humanDecisionRequired: ingested.status === "manual_review",
      reasons: [ingested.status === "duplicate_raw"
        ? "duplicate_no_realert" : "name_only_manual_review"] };
  }
  if (!ingested.eventId) throw new PipelineError(["ingest_no_event"]);

  const evaluated = await evaluateEvent(repo, ingested.eventId,
    { ...evaluation, now: evaluation.now ?? now });
  const notifications = await enqueueNotifications(repo, ingested.eventId,
    { ...notify, now: notify.now ?? now });
  const health = await recordHealth(repo, {
    component,
    status: evaluated.stoppedAt ? "degraded" : "ok",
    ...(evaluated.stoppedAt
      ? { error: `stopped_at_${String(evaluated.stoppedAt).toLowerCase()}` } : {}),
    now,
  }).catch(() => null); // health write must not mask the pipeline result

  return {
    status: "processed",
    ingested,
    evaluated: { state: evaluated.state, transitions: evaluated.transitions,
      riskStatus: evaluated.riskStatus ?? null,
      stoppedAt: evaluated.stoppedAt ?? null,
      reasons: evaluated.reasons ?? [],
      scoreVersion: evaluated.scoreVersion ?? null },
    notifications: { priority: notifications.priority,
      template: notifications.template,
      rows: notifications.rows.map((r) => ({ channel: r.channel,
        status: r.status, inserted: r.inserted })) },
    health: health ? { component: health.component, status: health.status } : null,
    humanDecisionRequired: evaluated.state === "ACTIONABLE",
    stage1: STAGE1_TASKS,
  };
}
