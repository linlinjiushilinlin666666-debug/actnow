// T30 snapshot collect core: fetch signed target -> compare with latest
// ok run -> append snapshot_runs row. No raw_items, no notifications.
// detail stores paragraph hashes/lengths/keys only — never body/HTML.
import { fetchSnapshot, sha256 } from "./snapshot-diff.js";
import { recordHealth } from "./health.js";
import { ingest as defaultIngest } from "./ingest.js";

const keyOf = (p) => {
  const m = String(p).match(/^([A-Za-z0-9_.-]{1,60}):\s/);
  return m ? m[1] : null;
};
export const snapshotDetail = (snap) => ({
  paragraphs: snap.paragraphs.length,
  paragraph_hashes: snap.paragraphHashes,
  paragraph_lengths: snap.paragraphs.map((p) => p.length),
  paragraph_keys: snap.paragraphs.map(keyOf),
});

// Counts vs previous ok run using stored hashes (T28 threshold/cap
// semantics: unified cap modified->added->removed, truncated only when
// cap drops eligible entries).
export function countChanges(prevDetail, snap,
  { minChangeChars = 20, maxChanges = 50 } = {}) {
  const prevHashes = prevDetail?.paragraph_hashes ?? [];
  const prevLens = prevDetail?.paragraph_lengths ?? [];
  const prevKeys = prevDetail?.paragraph_keys ?? [];
  const nextSet = new Set(snap.paragraphHashes);
  const prevSet = new Set(prevHashes);
  let added = snap.paragraphs.filter((p, i) =>
    !prevSet.has(snap.paragraphHashes[i]));
  let removed = prevHashes.map((h, i) => ({ h, len: prevLens[i] ?? 0,
    key: prevKeys[i] ?? null })).filter((r) => !nextSet.has(r.h));
  const removedByKey = new Map(removed.filter((r) => r.key)
    .map((r) => [r.key, r]));
  let modified = 0;
  added = added.filter((p) => {
    const k = keyOf(p);
    if (k && removedByKey.has(k)) {
      if (p.length >= minChangeChars) modified++;
      removedByKey.delete(k);
      return false;
    }
    return true;
  });
  removed = removed.filter((r) => !r.key || removedByKey.has(r.key));
  const eligible = {
    modified,
    added: added.filter((p) => p.length >= minChangeChars).length,
    removed: removed.filter((r) => r.len >= minChangeChars).length,
  };
  let budget = maxChanges;
  const kept = {};
  for (const k of ["modified", "added", "removed"]) {
    kept[k] = Math.min(eligible[k], Math.max(0, budget));
    budget -= kept[k];
  }
  const eligibleTotal = eligible.modified + eligible.added + eligible.removed;
  const keptTotal = kept.modified + kept.added + kept.removed;
  return { ...kept, total: eligibleTotal,
    truncated: eligibleTotal > keptTotal };
}

export async function collectTarget(repo, target,
  { fetchFn, ingestFn = defaultIngest, nowFn = Date.now } = {}) {
  const component = `collector-snapshot-${target.id}`;
  const started = nowFn();
  const latency = () => Math.max(0, Math.round(nowFn() - started));
  const health = (status, error = null) => recordHealth(repo,
    { component, status, error, collectLatencyMs: latency() });
  const r = await fetchSnapshot(target.url,
    { kind: target.kind, ...(fetchFn ? { fetchFn } : {}) });
  if (r.status !== "ok") {
    const row = await repo.insertSnapshotRun({
      target_id: target.id, url: target.url, kind: target.kind,
      status: "blocked", http: r.http ?? null, hash: null, prev_hash: null,
      changed: false, baseline: false,
      changed_counts: { added: 0, removed: 0, modified: 0, total: 0,
        truncated: false },
      detail: { error: r.error ?? "blocked" },
    });
    await health("down", String(r.error ?? "blocked").slice(0, 80));
    return { target_id: target.id, status: "blocked", http: r.http ?? null,
      error: r.error, run_id: row?.id ?? null, ingest: null };
  }
  const snap = r.snapshot;
  const prev = await repo.getLatestOkSnapshotRun(target.id);
  if (!prev) {
    const row = await repo.insertSnapshotRun({
      target_id: target.id, url: target.url, kind: target.kind,
      status: "ok", http: r.http, hash: snap.hash, prev_hash: null,
      changed: false, baseline: true,
      changed_counts: { added: 0, removed: 0, modified: 0, total: 0,
        truncated: false },
      detail: snapshotDetail(snap),
    });
    await health("ok");
    return { target_id: target.id, status: "ok", http: r.http,
      hash: snap.hash, paragraphs: snap.paragraphs.length,
      baseline: true, changed: false, run_id: row?.id ?? null,
      ingest: null };
  }
  const changed = prev.hash !== snap.hash;
  const counts = changed
    ? countChanges(prev.detail, snap,
        { minChangeChars: target.min_change_chars,
          maxChanges: target.max_changes })
    : { added: 0, removed: 0, modified: 0, total: 0, truncated: false };
  const row = await repo.insertSnapshotRun({
    target_id: target.id, url: target.url, kind: target.kind,
    status: "ok", http: r.http, hash: snap.hash, prev_hash: prev.hash,
    changed, baseline: false, changed_counts: counts,
    detail: snapshotDetail(snap),
  });
  const result = { target_id: target.id, status: "ok", http: r.http,
    hash: snap.hash, prev_hash: prev.hash,
    paragraphs: snap.paragraphs.length, baseline: false, changed,
    changed_counts: counts, run_id: row?.id ?? null, ingest: null };
  if (changed && counts.total === 0) {
    result.below_threshold = true; // hash moved, below threshold: no raw
    await health("ok");
    return result;
  }
  if (changed && counts.total > 0) {
    try {
      const ing = await ingestFn(repo, {
        sourceType: "official_api",
        sourceName: `snapshot:${target.id}`,
        externalId: `${target.id}:${snap.hash}`,
        sourceUrl: target.url, officialUrl: target.url,
        module: "launch", eventType: "other", // no projectName: name_only would manual_review on 2nd change
        roundId: `snapshot-${snap.hash.slice(0, 16)}`,
        title: `${target.name} 官方页面变更 ` +
          `(+${counts.added}/~${counts.modified}/-${counts.removed})`,
        payload: { target_id: target.id, target_name: target.name,
          url: target.url, prev_hash: prev.hash, hash: snap.hash,
          changed_counts: counts, truncated: counts.truncated,
          paragraphs: snap.paragraphs.length },
        confirmation: "PENDING",
      });
      result.ingest = { status: ing.status, rawItemId: ing.rawItemId,
        eventId: ing.eventId };
    } catch (e) {
      result.ingest_error =
        String(e?.name || "ingest_error").slice(0, 80);
      await health("degraded", `ingest_error:${result.ingest_error}`);
      return result;
    }
  }
  await health("ok");
  return result;
}
export { sha256 };
