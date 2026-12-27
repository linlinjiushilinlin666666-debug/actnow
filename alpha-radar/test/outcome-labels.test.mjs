// T50 outcome_labels helpers: mock fetch, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { importOutcomeLabels, fetchDbLabels, labelToRow, rowToLabel }
  from "../src/outcome-labels.js";

const LABEL = { eventId: 7, outcome: "launched", source: "manual-check",
  labeledAt: "2026-12-28T00:00:00Z" };

test("row mapping roundtrip", () => {
  const row = labelToRow(LABEL);
  assert.equal(row.event_id, 7);
  assert.equal(row.labeled_by, "manual");
  assert.equal(rowToLabel(row).eventId, 7);
});

test("import: ignore-duplicates headers, invalid counted", async () => {
  let seen;
  const fetchImpl = async (url, opts) => {
    seen = { url, opts };
    return { ok: true, status: 201,
      json: async () => [{ event_id: 7 }] };
  };
  const r = await importOutcomeLabels({ url: "https://x.supabase.co",
    key: "k", fetchImpl,
    labels: [LABEL, { eventId: -1, outcome: "nope" }] });
  assert.equal(r.valid, 1);
  assert.equal(r.invalid.length, 1);
  assert.equal(r.inserted, 1);
  assert.match(seen.url, /outcome_labels\?on_conflict=event_id/);
  assert.match(seen.opts.headers.prefer, /ignore-duplicates/);
  assert.equal(seen.opts.headers["Content-Profile"], "alpha_radar");
});

test("fetch db labels; 404 is explicit blocked error", async () => {
  const ok = async () => ({ ok: true, status: 200,
    json: async () => [{ event_id: 7, outcome: "launched",
      source: "s", evidence_url: null, labeled_by: "manual",
      labeled_at: "2026-12-28T00:00:00Z" }] });
  const labels = await fetchDbLabels({ url: "https://x", key: "k",
    fetchImpl: ok });
  assert.equal(labels[0].eventId, 7);
  const notFound = async () => ({ ok: false, status: 404,
    json: async () => ({}) });
  await assert.rejects(fetchDbLabels({ url: "https://x", key: "k",
    fetchImpl: notFound }), /table_not_found_apply_0004/);
});
