// T37 backtest calibration tooling (gap 11 first half): pure replay
// report over events + scores + outcome labels. Report bands only —
// never adjusts scoring thresholds. n<30: observation only.
export const OUTCOMES = ["official_confirmed", "launched", "rug_or_zero",
  "no_followup", "unknown"];
export const POSITIVE_OUTCOMES = ["official_confirmed", "launched"];
export const MIN_CONCLUSION_SAMPLE = 30;

export function validateLabel(label) {
  const reasons = [];
  if (!label || typeof label !== "object") return { valid: false,
    reasons: ["not_an_object"] };
  if (!Number.isInteger(label.eventId) || label.eventId <= 0)
    reasons.push("bad_event_id");
  if (!OUTCOMES.includes(label.outcome)) reasons.push("bad_outcome");
  if (typeof label.source !== "string" || !label.source.trim())
    reasons.push("missing_source");
  const at = typeof label.labeledAt === "string"
    ? Date.parse(label.labeledAt) : NaN;
  if (!Number.isFinite(at)) reasons.push("bad_labeled_at");
  return { valid: reasons.length === 0, reasons };
}

export function validateLabels(labels) {
  const valid = [], invalid = [], seen = new Set();
  for (const label of Array.isArray(labels) ? labels : []) {
    const { valid: ok, reasons } = validateLabel(label);
    if (ok && seen.has(label.eventId)) {
      invalid.push({ label, reasons: ["duplicate_event_id"] });
      continue;
    }
    if (ok) { seen.add(label.eventId); valid.push(label); }
    else invalid.push({ label, reasons });
  }
  return { valid, invalid };
}

export function wilsonInterval(successes, n, z = 1.96) {
  if (!Number.isInteger(successes) || !Number.isInteger(n) ||
      n <= 0 || successes < 0 || successes > n ||
      !Number.isFinite(z) || z <= 0) return null;
  const p = successes / n, z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  const clamp = (x) => Math.min(1, Math.max(0, x));
  return { successes, n, rate: p, low: clamp(center - margin),
    high: clamp(center + margin) };
}

export function scoreBands(score) {
  const band = (v, hi, mid) => v == null || !Number.isFinite(Number(v))
    ? "missing" : Number(v) >= hi ? "high" : Number(v) >= mid ? "mid" : "low";
  return {
    credibilityBand: band(score?.credibility_score ??
      score?.credibilityScore, 70, 50),
    valueBand: band(score?.value_score ?? score?.valueScore, 60, 40),
  };
}

const emptyOutcomes = () =>
  Object.fromEntries(OUTCOMES.map((o) => [o, 0]));

function summarize(rows, labelByEvent) {
  const outcomes = emptyOutcomes();
  let nPositive = 0, nNegative = 0, nUnknown = 0, nUnlabeled = 0;
  for (const row of rows) {
    const label = labelByEvent.get(row.event_id);
    if (!label) { nUnlabeled++; continue; }
    outcomes[label.outcome]++;
    if (label.outcome === "unknown") nUnknown++;
    else if (POSITIVE_OUTCOMES.includes(label.outcome)) nPositive++;
    else nNegative++;
  }
  const nLabeled = nPositive + nNegative;
  return {
    nScored: rows.length, nLabeled, nPositive, nNegative, nUnknown,
    nUnlabeled,
    hitRate: nLabeled > 0 ? nPositive / nLabeled : null,
    wilson95: wilsonInterval(nPositive, nLabeled),
    outcomes,
    conclusionAllowed: nLabeled >= MIN_CONCLUSION_SAMPLE,
    warning: nLabeled < MIN_CONCLUSION_SAMPLE
      ? "insufficient_sample_no_conclusion" : null,
  };
}

export function buildReplayReport({ events = [], scores = [],
  labels = [] } = {}, _opts = {}) {
  const eventIds = new Set(events.map((e) => e.id));
  // Latest score per (eventId, scoreVersion): scored_at desc, id desc.
  const latest = new Map();
  let orphanScores = 0;
  for (const s of scores) {
    if (!eventIds.has(s.event_id)) { orphanScores++; continue; }
    const key = `${s.event_id}:${s.score_version}`;
    const prev = latest.get(key);
    const newer = !prev ||
      String(s.scored_at || "") > String(prev.scored_at || "") ||
      (String(s.scored_at || "") === String(prev.scored_at || "") &&
        (s.id ?? 0) > (prev.id ?? 0));
    if (newer) latest.set(key, s);
  }
  const rows = [...latest.values()];
  const { valid, invalid } = validateLabels(labels);
  const labelByEvent = new Map(valid.map((l) => [l.eventId, l]));

  const groupMap = new Map();
  for (const row of rows) {
    const { credibilityBand, valueBand } = scoreBands(row);
    const key = `${row.score_version}|${credibilityBand}|${valueBand}`;
    if (!groupMap.has(key)) groupMap.set(key, {
      scoreVersion: row.score_version, credibilityBand, valueBand,
      rows: [] });
    groupMap.get(key).rows.push(row);
  }
  const groups = [...groupMap.values()]
    .sort((a, b) => a.scoreVersion - b.scoreVersion ||
      a.credibilityBand.localeCompare(b.credibilityBand) ||
      a.valueBand.localeCompare(b.valueBand))
    .map(({ rows: groupRows, ...meta }) =>
      ({ ...meta, ...summarize(groupRows, labelByEvent) }));

  const versionMap = new Map();
  for (const row of rows) {
    if (!versionMap.has(row.score_version))
      versionMap.set(row.score_version, []);
    versionMap.get(row.score_version).push(row);
  }
  const versions = [...versionMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([scoreVersion, vRows]) =>
      ({ scoreVersion, ...summarize(vRows, labelByEvent) }));

  const dataWarnings = [];
  if (!events.length) dataWarnings.push("no_events");
  if (!rows.length) dataWarnings.push("no_scores");
  if (!valid.length) dataWarnings.push("no_valid_labels");
  if (orphanScores) dataWarnings.push("orphan_scores_present");

  return {
    totalEvents: events.length,
    totalScores: rows.length,
    versions, groups,
    labels: { validCount: valid.length, invalid },
    orphanScores, dataWarnings,
    note: "n<30只报观察,不下结论,不构成收益承诺",
  };
}
