import { test } from "node:test";
import assert from "node:assert/strict";
import { handleEvents, handleEventById, handleHealth, handleCursors,
  EVENT_FIELDS } from "../../functions/api/_alpha-read-lib.js";

const ENV = { SUPABASE_URL: "https://db.example",
  SUPABASE_SERVICE_ROLE_KEY: "SECRET-KEY-XYZ" };
const req = (path, method = "GET") =>
  new Request(`https://site.example${path}`, { method });
const stub = (handler) => async (url, init) => {
  const body = handler(String(url), init);
  return { ok: true, status: 200, json: async () => body };
};
const dirtyEvent = { id: 9, title: "T", event_type: "ido", state: "WATCHING",
  chain: "bnb", contract_address: "0xabc", official_domain: "example.com",
  deadline_at: null, created_at: "2026-12-27T00:00:00Z",
  confirm_token_hash: "HASHLEAK", note: "NOTELEAK", payload: { x: 1 },
  participation: { kyc: true } };
const dirtyScore = { event_id: 9, credibility_score: 55, value_score: 10,
  score_version: 2, scored_at: "2026-12-27T01:00:00Z",
  credibility_inputs: { secret: 1 }, model_explanation: "EXPLEAK",
  veto: true, veto_reasons: ["VETOLEAK"] };

test("events whitelist per-key, no private leakage, cache 60", async () => {
  const fetchImpl = stub((url) => url.includes("/scores?")
    ? [dirtyScore] : [dirtyEvent]);
  const res = await handleEvents({ request: req("/api/alpha/events"),
    env: ENV, fetchImpl });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control"), /max-age=60/);
  const text = await res.text();
  const body = JSON.parse(text);
  assert.deepEqual(Object.keys(body.items[0]), EVENT_FIELDS);
  assert.equal(body.items[0].official_url, "https://example.com");
  assert.deepEqual(Object.keys(body.items[0].score),
    ["credibility", "value", "score_version"]);
  for (const leak of ["HASHLEAK", "NOTELEAK", "EXPLEAK", "VETOLEAK",
      "SECRET-KEY-XYZ", "official_domain", "payload"])
    assert.ok(!text.includes(leak), leak);
});

test("limit/cursor validation and paging", async () => {
  const fetchImpl = stub((url) => {
    if (url.includes("/scores?")) return [];
    assert.match(url, /id=lt\.50/);
    return [{ ...dirtyEvent, id: 49 }, { ...dirtyEvent, id: 48 },
      { ...dirtyEvent, id: 47 }];
  });
  const res = await handleEvents({
    request: req("/api/alpha/events?limit=2&cursor=50"),
    env: ENV, fetchImpl });
  const body = await res.json();
  assert.equal(body.items.length, 2);
  assert.equal(body.next_cursor, 48);
  assert.equal(body.items[0].score, null);
  for (const bad of ["limit=0", "limit=101", "limit=abc", "cursor=x"]) {
    const r = await handleEvents({
      request: req(`/api/alpha/events?${bad}`), env: ENV, fetchImpl });
    assert.equal(r.status, 400, bad);
  }
});

test("detail 400/404 and whitelist", async () => {
  const fetchImpl = stub((url) => url.includes("/scores?")
    ? [] : (url.includes("id=eq.9") ? [dirtyEvent] : []));
  const bad = await handleEventById({ request: req("/api/alpha/events/x"),
    env: ENV, params: { id: "x" }, fetchImpl });
  assert.equal(bad.status, 400);
  const nf = await handleEventById({ request: req("/api/alpha/events/404"),
    env: ENV, params: { id: "404" }, fetchImpl });
  assert.equal(nf.status, 404);
  assert.equal((await nf.json()).status, "NOT_FOUND");
  const ok = await handleEventById({ request: req("/api/alpha/events/9"),
    env: ENV, params: { id: "9" }, fetchImpl });
  assert.deepEqual(Object.keys((await ok.json()).item), EVENT_FIELDS);
});

test("missing env 503, db failure 503, never empty list", async () => {
  const noEnv = await handleEvents({ request: req("/api/alpha/events"),
    env: {}, fetchImpl: stub(() => []) });
  assert.equal(noEnv.status, 503);
  assert.equal((await noEnv.json()).error, "db_not_configured");
  assert.equal(noEnv.headers.get("cache-control"), "no-store");
  const down = await handleHealth({ request: req("/api/alpha/health"),
    env: ENV, fetchImpl: async () => { throw new Error("boom SECRET-KEY-XYZ"); } });
  assert.equal(down.status, 503);
  const text = await down.text();
  assert.equal(JSON.parse(text).error, "db_unreachable");
  assert.ok(!text.includes("SECRET-KEY-XYZ"));
});

test("health latest per component, error category, stale", async () => {
  const now = Date.parse("2026-12-27T12:00:00Z");
  const rows = [
    { component: "collector-x", status: "down",
      error: "fetch failed ECONNRESET secret detail",
      checked_at: "2026-12-27T11:00:00Z" },
    { component: "collector-x", status: "ok", error: null,
      checked_at: "2026-12-27T10:00:00Z" },
    { component: "collector-y", status: "ok", error: null,
      checked_at: "2026-12-27T11:59:00Z" },
  ];
  const res = await handleHealth({ request: req("/api/alpha/health"),
    env: ENV, fetchImpl: stub(() => rows), now });
  assert.match(res.headers.get("cache-control"), /max-age=30/);
  const text = await res.text();
  const body = JSON.parse(text);
  const x = body.items.find((i) => i.component === "collector-x");
  assert.equal(x.status, "down");
  assert.equal(x.last_ok_at, "2026-12-27T10:00:00Z");
  assert.equal(x.last_error, "network");
  assert.equal(x.stale, true);
  assert.ok(!text.includes("secret detail"));
  const empty = await handleHealth({ request: req("/api/alpha/health"),
    env: ENV, fetchImpl: stub(() => []), now });
  assert.deepEqual((await empty.json()).items, []);
});

test("cursors whitelist and non-GET 405 / OPTIONS", async () => {
  const res = await handleCursors({ request: req("/api/alpha/cursors"),
    env: ENV, fetchImpl: stub(() => [{ source_name: "chain-bnb",
      last_block: 123, updated_at: "2026-12-27T00:00:00Z",
      last_cursor: "CURSORLEAK", chain: "bnb" }]) });
  const text = await res.text();
  assert.deepEqual(Object.keys(JSON.parse(text).items[0]),
    ["source_name", "last_block", "updated_at"]);
  assert.ok(!text.includes("CURSORLEAK"));
  const post = await handleEvents({ request: req("/api/alpha/events", "POST"),
    env: ENV, fetchImpl: stub(() => []) });
  assert.equal(post.status, 405);
  const opt = await handleEvents({
    request: req("/api/alpha/events", "OPTIONS"), env: ENV,
    fetchImpl: stub(() => []) });
  assert.equal(opt.status, 204);
});

test("events stale按最新事件年龄算,不写死false", async () => {
  const old = { ...dirtyEvent, created_at: new Date(Date.now() - 3600e3).toISOString() };
  const res = await handleEvents({ request: req("/api/alpha/events"), env: ENV,
    fetchImpl: stub((url) => url.includes("/scores?") ? [] : [old]) });
  const body = await res.json();
  assert.equal(body.stale, true);
  assert.ok(body.latest_age_sec >= 3590);
  const fresh = { ...dirtyEvent, created_at: new Date().toISOString() };
  const res2 = await handleEvents({ request: req("/api/alpha/events"), env: ENV,
    fetchImpl: stub((url) => url.includes("/scores?") ? [] : [fresh]) });
  assert.equal((await res2.json()).stale, false);
});
