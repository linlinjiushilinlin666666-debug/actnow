// T07: notification engine (stage 1 item 3). Classifies an evaluated event
// into S/A/B/C priority, builds a no-hype payload, enqueues one row per
// channel (telegram + wxpusher dual-send for S/A, site for B, suppressed
// archive row for C) with the DDL dedup_key convention, and dispatches
// queued rows through caller-injected senders. No sender is built here and
// nothing is sent without one: a missing sender leaves the row queued and
// reports BLOCKED for that channel, never "sent". One channel failing
// never blocks the other. Payload never carries return promises, target
// prices, or an official link whose domain does not match the event.
import { evidenceContext } from "./lifecycle.js";

export class NotifyError extends Error {
  constructor(reasons) {
    super(`notify: ${reasons.join(", ")}`);
    this.name = "NotifyError";
    this.reasons = reasons;
  }
}

export const CHANNELS = ["telegram", "wxpusher", "site"];
export const TEMPLATES = ["new_actionable", "deadline_soon", "risk_alert",
                          "state_change", "system_alert"];
export const ALERT_REASONS = ["initial", "rescore", "risk_escalation",
  "rule_new_version", "deadline", "state_change", "system"];
const ARCHIVE_STATES = new Set(["DETECTED", "EXPIRED", "CANCELLED", "REJECTED", "ARCHIVED"]);

// Deterministic priority. S: ACTIONABLE + official evidence + short window
// (deadline <=72h or caller-confirmed window open), no veto/danger.
// A: ACTIONABLE, or SUSPICIOUS risk alert, or confirmed/watching with
// official or multi-source evidence. B: single-source still verifying/
// watching. C: archive states (duplicate/expired/low-evidence), suppressed.
export function classifyPriority({ event, evidence = {}, score = null,
                                   actionWindowOpen = false, now = new Date() } = {}) {
  if (!event || !event.state) throw new NotifyError(["event_required"]);
  const reasons = [];
  if (ARCHIVE_STATES.has(event.state))
    return { priority: "C", reasons: [`archive_state:${event.state}`] };
  if (score?.veto || event.state === "SUSPICIOUS")
    return { priority: "A", template: "risk_alert",
             reasons: [score?.veto ? "hard_veto" : "suspicious_state"] };
  const deadlineMs = event.deadline_at ? Date.parse(event.deadline_at) : NaN;
  const shortWindow = actionWindowOpen === true ||
    (Number.isFinite(deadlineMs) && deadlineMs - now.getTime() <= 72 * 3600e3 &&
     deadlineMs >= now.getTime());
  // T52: grade-A onchain alone is not an official channel.
  const official = evidence.hasOfficialChannel ??
    evidence.hasOfficialSource;
  if (event.state === "ACTIONABLE") {
    if (official && shortWindow)
      return { priority: "S", template: "new_actionable",
               reasons: ["actionable", "official_source", "short_window"] };
    reasons.push("actionable");
    if (!official) reasons.push("no_official_source");
    if (!shortWindow) reasons.push("window_not_short");
    return { priority: "A", template: "new_actionable", reasons };
  }
  if ((event.state === "CONFIRMED" || event.state === "WATCHING" ||
       event.state === "SCORING") &&
      (official || (evidence.sourceCount ?? 0) >= 2))
    return { priority: "A", template: "state_change",
             reasons: [`state:${event.state}`,
                       official ? "official_source" : "multi_source"] };
  // onchain-only / single weak source: B -> site queue only,
  // no telegram+wxpusher dual push, no ntfy trigger.
  return { priority: "B", template: "state_change",
           reasons: [`state:${event.state}`, "single_or_weak_source"] };
}

function officialLink(event, url) {
  if (!url) return { url: null, linkVerified: false };
  try {
    const host = new URL(url).hostname.toLowerCase();
    const domain = (event.official_domain || "").toLowerCase();
    if (domain && (host === domain || host.endsWith(`.${domain}`)))
      return { url, linkVerified: true };
    return { url: null, linkVerified: false, droppedHost: host };
  } catch { return { url: null, linkVerified: false }; }
}

export function buildPayload({ event, priority, score = null, evidence = {},
                               officialUrl = null, evidenceUrls = [] } = {}) {
  const link = officialLink(event, officialUrl);
  return {
    title: event.title, priority, state: event.state,
    module: event.module, eventType: event.event_type,
    chain: event.chain ?? null, contractAddress: event.contract_address ?? null,
    credibilityScore: score?.credibility_score ?? null,
    valueScore: score?.value_score ?? null,
    veto: score?.veto ?? null,
    riskStatus: score?.risk_status ?? null,
    participation: event.participation ?? null,
    reward: event.reward ?? null,
    startsAt: event.starts_at ?? null, deadlineAt: event.deadline_at ?? null,
    detectedAt: event.detected_at ?? null,
    officialUrl: link.url, officialLinkVerified: link.linkVerified,
    evidenceUrls: Array.isArray(evidenceUrls) ? evidenceUrls.slice(0, 10) : [],
    sourceCount: evidence.sourceCount ?? null,
    hasOfficialSource: evidence.hasOfficialSource ?? null,
    disclaimer: "情报提醒，不构成投资建议；参与前人工核查官方原文与合约。",
  };
}

export function dedupKey({ eventId, template, channel, alertReason,
                           eventVersion, scoreVersion }) {
  return [eventId, template, channel, alertReason,
          eventVersion ?? 1, scoreVersion ?? 0].join(":");
}

// Enqueue per priority: S/A -> telegram+wxpusher queued (dual-send),
// B -> site queued, C -> site suppressed (archive, never dispatched).
// Same dedup_key re-enqueue is a no-op (inserted=false), so rescore /
// risk escalation / rule new version must pass a new alertReason/version.
export async function enqueueNotifications(repo, eventId, opts = {}) {
  const event = await repo.getEvent(eventId);
  if (!event) throw new NotifyError(["event_not_found"]);
  const alertReason = opts.alertReason ?? "initial";
  if (!ALERT_REASONS.includes(alertReason))
    throw new NotifyError([`bad_alert_reason:${alertReason}`]);
  const sources = await repo.listEventSources(eventId);
  const evidence = evidenceContext(sources);
  const scores = await repo.listScores(eventId);
  const score = scores.length ? scores[scores.length - 1] : null;
  const { priority, template, reasons } = classifyPriority({
    event, evidence, score,
    actionWindowOpen: opts.actionWindowOpen, now: opts.now ?? new Date(),
  });
  const tpl = opts.template ?? template ?? "state_change";
  if (!TEMPLATES.includes(tpl)) throw new NotifyError([`bad_template:${tpl}`]);
  const payload = buildPayload({ event, priority, score, evidence,
    officialUrl: opts.officialUrl, evidenceUrls: opts.evidenceUrls });
  const channels = opts.channels ??
    (priority === "S" || priority === "A" ? ["telegram", "wxpusher"] : ["site"]);
  for (const c of channels)
    if (!CHANNELS.includes(c)) throw new NotifyError([`bad_channel:${c}`]);
  const rows = [];
  for (const channel of channels) {
    const key = dedupKey({ eventId, template: tpl, channel, alertReason,
      eventVersion: event.version ?? 1, scoreVersion: score?.score_version ?? 0 });
    const { row, inserted } = await repo.addNotification({
      event_id: eventId, channel, template: tpl, payload,
      status: priority === "C" ? "suppressed" : "queued",
      alert_reason: alertReason, event_version: event.version ?? 1,
      score_id: score?.id ?? null, dedup_key: key,
    });
    rows.push({ channel, dedupKey: key, inserted, status: row?.status ?? null,
                notificationId: row?.id ?? null });
  }
  return { eventId, priority, template: tpl, reasons, rows };
}

// Dispatch queued rows through injected senders { telegram: fn, ... }.
// Missing sender -> row stays queued, channel reported blocked (not sent,
// not failed). Sender throw -> that row failed with truncated error; other
// channels/rows continue. Returns per-row outcomes + latency anchor.
export async function dispatchNotifications(repo, { senders = {}, limit = 500,
                                                   now = new Date() } = {}) {
  const cap = Math.min(500, Math.max(1, Number(limit) || 500));
  // Site rows never occupy external dispatch slots / never sent.
  const fetched = await repo.listQueuedNotifications(cap + 1,
    ["telegram", "wxpusher"]);
  const queued = (fetched || []).filter((r) => r.channel !== "site")
    .slice(0, cap);
  const overflow = Math.max(0,
    (fetched || []).filter((r) => r.channel !== "site").length - cap);
  const results = [];
  for (const row of queued) {
    const send = senders[row.channel];
    if (typeof send !== "function") {
      results.push({ notificationId: row.id, channel: row.channel,
                     outcome: "blocked_no_sender" });
      continue;
    }
    try {
      await send(row.payload, row);
      await repo.updateNotification(row.id,
        { status: "sent", sent_at: now.toISOString(), error: null });
      results.push({ notificationId: row.id, channel: row.channel, outcome: "sent" });
    } catch (err) {
      const error = String(err?.message ?? err).slice(0, 300);
      await repo.updateNotification(row.id, { status: "failed", error });
      results.push({ notificationId: row.id, channel: row.channel,
                     outcome: "failed", error });
    }
  }
  const processed = results.filter((r) => r.outcome !== "blocked_no_sender").length;
  const blocked = results.length - processed;
  return { dispatchedAt: now.toISOString(),
    total: processed + blocked + overflow,
    processed, remaining: blocked + overflow, results };
}
