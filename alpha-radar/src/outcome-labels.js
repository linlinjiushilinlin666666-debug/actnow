// T50 outcome_labels import/read helpers. Labels are never
// invented here; validation reuses backtest rules.
import { validateLabels } from "./backtest.js";

export function labelToRow(label) {
  return { event_id: label.eventId, outcome: label.outcome,
    source: label.source,
    evidence_url: label.evidenceUrl ?? label.evidence_url ?? null,
    labeled_by: label.labeledBy ?? label.labeled_by ?? "manual",
    labeled_at: new Date(label.labeledAt).toISOString() };
}
export function rowToLabel(row) {
  return { eventId: row.event_id, outcome: row.outcome,
    source: row.source, evidenceUrl: row.evidence_url ?? null,
    labeledBy: row.labeled_by ?? "manual",
    labeledAt: row.labeled_at };
}
function headers(key, extra = {}) {
  return { apikey: key, authorization: `Bearer ${key}`,
    "Accept-Profile": "alpha_radar",
    "Content-Profile": "alpha_radar",
    accept: "application/json", ...extra };
}
export async function importOutcomeLabels({ url, key, labels,
  fetchImpl = globalThis.fetch }) {
  const { valid, invalid } = validateLabels(labels);
  if (!valid.length) return { valid: 0, invalid, inserted: 0 };
  const res = await fetchImpl(
    `${url.replace(/\/$/, "")}/rest/v1/outcome_labels?on_conflict=event_id`,
    { method: "POST",
      headers: headers(key, { "content-type": "application/json",
        prefer: "resolution=ignore-duplicates,return=representation" }),
      body: JSON.stringify(valid.map(labelToRow)) });
  if (!res.ok) throw new Error(
    `outcome_labels_post_http_${res.status}`);
  const rows = await res.json().catch(() => []);
  return { valid: valid.length, invalid,
    inserted: Array.isArray(rows) ? rows.length : 0 };
}
export async function fetchDbLabels({ url, key,
  fetchImpl = globalThis.fetch }) {
  const res = await fetchImpl(
    `${url.replace(/\/$/, "")}/rest/v1/outcome_labels?select=event_id,outcome,source,evidence_url,labeled_by,labeled_at&order=event_id.asc&limit=5000`,
    { headers: headers(key) });
  if (!res.ok) throw new Error(
    `outcome_labels_get_http_${res.status}` +
    (res.status === 404 ? " table_not_found_apply_0004" : ""));
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error("outcome_labels_bad_shape");
  return rows.map(rowToLabel);
}
