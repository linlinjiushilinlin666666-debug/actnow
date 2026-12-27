// T28 generic snapshot-diff engine (docs/24 gap 3, first half).
// No production target list is baked in: official URL/API inventory is
// unverified, so this module only normalizes + hashes + diffs content
// handed to it. Non-200 / empty / malformed input is BLOCKED/degraded,
// never "no change".
import { createHash } from "node:crypto";

export class SnapshotError extends Error {
  constructor(status, reason) {
    super(`snapshot: ${status}:${reason}`);
    this.name = "SnapshotError"; this.status = status; this.reason = reason;
  }
}
export const sha256 = (s) =>
  createHash("sha256").update(String(s)).digest("hex");

// Default noise rules: dynamic timestamps / counters / csrf-ish tokens.
export const DEFAULT_NOISE_PATTERNS = [
  /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?\b/g,
  /\b\d{10,13}\b/g,                       // epoch s/ms
  /\b(csrf|nonce|token|session)[-_]?[a-z0-9]*\s*[:=]\s*["']?[a-z0-9._-]{8,}["']?/gi,
  /\b\d[\d,]*\s*(views?|visitors?|online|likes?|followers?)\b/gi,
];
export const DEFAULT_VOLATILE_KEYS = [
  "timestamp", "time", "updated_at", "updatedAt", "created_at",
  "server_time", "serverTime", "nonce", "request_id", "requestId",
  "trace_id", "traceId",
];

function applyNoise(text, patterns) {
  let out = text;
  for (const re of patterns) out = out.replace(re, " ");
  return out;
}

export function normalizeHtml(html, { noisePatterns = DEFAULT_NOISE_PATTERNS } = {}) {
  if (typeof html !== "string" || !html.trim())
    throw new SnapshotError("BLOCKED", "empty_html");
  if (!/<[a-z][\s\S]*>/i.test(html))
    throw new SnapshotError("BLOCKED", "html_bad_shape");
  let s = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|nav|footer|header|noscript|svg|iframe)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'");
  s = applyNoise(s, noisePatterns);
  const paragraphs = s.split("\n").map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (!paragraphs.length) throw new SnapshotError("BLOCKED", "empty_after_normalize");
  return paragraphs;
}

export function normalizeJson(value, { volatileKeys = DEFAULT_VOLATILE_KEYS } = {}) {
  const drop = new Set(volatileKeys.map((k) => k.toLowerCase()));
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v).sort()) {
        if (drop.has(k.toLowerCase())) continue;
        out[k] = walk(v[k]);
      }
      return out;
    }
    return v;
  };
  let parsed = value;
  if (typeof value === "string") {
    if (!value.trim()) throw new SnapshotError("BLOCKED", "empty_json");
    try { parsed = JSON.parse(value); }
    catch { throw new SnapshotError("BLOCKED", "json_bad_shape"); }
  }
  if (parsed == null || typeof parsed !== "object")
    throw new SnapshotError("BLOCKED", "json_bad_shape");
  const normalized = walk(parsed);
  // Paragraph unit for JSON = top-level key (or array index) lines.
  const paragraphs = Array.isArray(normalized)
    ? normalized.map((v, i) => `[${i}] ${JSON.stringify(v)}`)
    : Object.keys(normalized).map((k) => `${k}: ${JSON.stringify(normalized[k])}`);
  if (!paragraphs.length) throw new SnapshotError("BLOCKED", "empty_after_normalize");
  return { normalized, paragraphs };
}

export function makeSnapshot(kind, content, opts = {}) {
  let paragraphs;
  if (kind === "html") paragraphs = normalizeHtml(content, opts);
  else if (kind === "json") paragraphs = normalizeJson(content, opts).paragraphs;
  else throw new SnapshotError("BLOCKED", `bad_kind:${kind}`);
  const text = paragraphs.join("\n");
  return { kind, paragraphs, text, hash: sha256(text),
    paragraphHashes: paragraphs.map(sha256) };
}

// Compare two snapshots: added/removed paragraph sets; a removed+added
// pair sharing a stable key prefix ("key: ..." for JSON, first words for
// HTML headings) is reported as modified. minChangeChars filters trivial
// paragraph edits; maxChanges caps COMBINED output across categories
// (priority modified -> added -> removed); truncated only when the cap
// actually dropped eligible entries, never for threshold filtering.
export function diffSnapshots(prev, next,
  { minChangeChars = 0, maxChanges = 50 } = {}) {
  if (!prev || !next) throw new SnapshotError("BLOCKED", "missing_snapshot");
  if (prev.hash === next.hash)
    return { status: "unchanged", hash: next.hash, added: [], removed: [],
      modified: [], truncated: false };
  const prevSet = new Map(prev.paragraphs.map((p) => [sha256(p), p]));
  const nextSet = new Map(next.paragraphs.map((p) => [sha256(p), p]));
  let removed = [...prevSet].filter(([h]) => !nextSet.has(h)).map(([, p]) => p);
  let added = [...nextSet].filter(([h]) => !prevSet.has(h)).map(([, p]) => p);
  const keyOf = (p) => {
    const m = p.match(/^([A-Za-z0-9_.-]{1,60}):\s/);
    return m ? m[1] : null;
  };
  const modified = [];
  const removedByKey = new Map();
  for (const p of removed) { const k = keyOf(p); if (k) removedByKey.set(k, p); }
  added = added.filter((p) => {
    const k = keyOf(p);
    if (k && removedByKey.has(k)) {
      modified.push({ key: k, before: removedByKey.get(k), after: p });
      removedByKey.delete(k);
      return false;
    }
    return true;
  });
  removed = removed.filter((p) => {
    const k = keyOf(p);
    return !(k && modified.some((m) => m.key === k && m.before === p));
  });
  const bigEnough = (p) => p.length >= minChangeChars;
  const total = added.length + removed.length + modified.length;
  // Threshold filtering is not truncation; only the maxChanges cap is.
  const eligible = {
    modified: modified.filter((m) =>
      Math.abs(m.after.length - m.before.length) >= minChangeChars ||
      m.after.length >= minChangeChars),
    added: added.filter(bigEnough),
    removed: removed.filter(bigEnough),
  };
  // Unified cap across categories, fixed priority modified -> added ->
  // removed; combined output never exceeds maxChanges.
  let budget = maxChanges;
  const filtered = {};
  for (const k of ["modified", "added", "removed"]) {
    filtered[k] = eligible[k].slice(0, Math.max(0, budget));
    budget -= filtered[k].length;
  }
  const eligibleTotal = eligible.modified.length + eligible.added.length +
    eligible.removed.length;
  const kept = filtered.added.length + filtered.removed.length +
    filtered.modified.length;
  return { status: kept ? "changed" : "below_threshold",
    hash: next.hash, prevHash: prev.hash, ...filtered,
    truncated: eligibleTotal > kept, totalChanges: total };
}

// Fetch + snapshot with honest status: non-200/empty/malformed = BLOCKED,
// never unchanged. fetchFn injectable for tests; no URL is baked in.
export async function fetchSnapshot(url, { kind = "html", fetchFn = fetch,
  timeoutMs = 15000, ...opts } = {}) {
  let res;
  try {
    res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: kind === "json" ? "application/json" : "text/html" } });
  } catch (e) {
    return { status: "BLOCKED", url, error: `fetch_failed:${e?.name || "error"}` };
  }
  if (!res.ok) return { status: "BLOCKED", url, http: res.status,
    error: `http_${res.status}` };
  const body = await res.text();
  if (!body || !body.trim())
    return { status: "BLOCKED", url, http: res.status, error: "empty_body" };
  try {
    return { status: "ok", url, http: res.status,
      snapshot: makeSnapshot(kind, body, opts) };
  } catch (e) {
    if (e instanceof SnapshotError)
      return { status: "BLOCKED", url, http: res.status, error: e.reason };
    throw e;
  }
}
