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
    { component: "collector-chain-pairs", status: "ok", error: null,
      checked_at: "2026-12-27T10:00:00Z" },
  ];
  const res = await handleHealth({ request: req("/api/alpha/health"),
    env: ENV, fetchImpl: stub(() => rows), now });
  assert.match(res.headers.get("cache-control"), /max-age=30/);
  const text = await res.text();
  const body = JSON.parse(text);
  const x = body.items.find((i) => i.component === "collector-x");
  assert.equal(x.status, "down");
  assert.equal(x.last_ok_at, "2026-12-27T10:00:00Z");
  assert.equal(x.last_checked_at, "2026-12-27T11:00:00Z");
  assert.equal(x.last_error, "network");
  // collector-x无cron步骤=manual,不判stale、不进prod分母
  assert.equal(x.kind, "manual");
  assert.equal(x.expected_sec, null);
  assert.equal(x.stale, false);
  assert.match(x.stale_reason, /manual_no_cron/);
  // collector-chain-pairs是旧Actions组件:移出prod分母kind=overdue,
  // stale/原因仍明示;prod分母只剩collector-y
  const pairs = body.items.find((i) => i.component === "collector-chain-pairs");
  assert.equal(pairs.kind, "overdue");
  assert.equal(pairs.runner, "github-actions");
  assert.equal(pairs.stale, true);
  assert.match(pairs.stale_reason, /actions_overdue/);
  assert.equal(body.summary.prod_total, 1);
  assert.equal(body.summary.manual, 1);
  assert.equal(body.summary.overdue_total, 1);
  assert.equal(body.summary.fresh_ok, 1);
  assert.equal(body.summary.fresh_rate, 1);
  assert.equal(body.summary.last_collect_at, "2026-12-27T11:59:00Z");
  assert.deepEqual(body.summary.stale_components, []);
  assert.deepEqual(body.summary.actions_overdue_components,
    ["collector-chain-pairs"]);
  assert.ok(!text.includes("secret detail"));
  const empty = await handleHealth({ request: req("/api/alpha/health"),
    env: ENV, fetchImpl: stub(() => []), now });
  assert.deepEqual((await empty.json()).items, []);
});

test("无cron三源manual不进分母:线上0/19同构 -> 0/16,不造新鲜", async () => {
  // 采集停2026-12-28T00:31Z、02:00Z查询:16个prod全超时,
  // collector-tg/x/solana-pump无workflow定时步骤只标manual。
  const at = "2026-12-28T00:31:00Z";
  const rows = [
    ...Array.from({ length: 16 }, (_, i) => ({
      component: `collector-prod-${i}`, status: "ok", error: null,
      checked_at: at })),
    ...["collector-tg", "collector-x", "collector-solana-pump"].map(
      (component) => ({ component, status: "ok", error: null,
        checked_at: at })),
  ];
  const res = await handleHealth({ request: req("/api/alpha/health"),
    env: ENV, fetchImpl: stub(() => rows),
    now: Date.parse("2026-12-28T02:00:00Z") });
  const body = await res.json();
  assert.equal(body.summary.total, 19);
  assert.equal(body.summary.prod_total, 16);
  assert.equal(body.summary.manual, 3);
  assert.equal(body.summary.fresh_ok, 0);
  assert.equal(body.summary.stale, 16);
  assert.equal(body.summary.last_collect_at, at);
  assert.equal(body.summary.last_collect_age_sec, 5340);
  assert.match(body.summary.stale_reason, /prod_overdue:16\/16/);
  assert.ok(body.summary.stale_reason.includes(at));
  for (const name of ["collector-tg", "collector-x", "collector-solana-pump"]) {
    const i = body.items.find((x) => x.component === name);
    assert.equal(i.kind, "manual", name);
    assert.equal(i.stale, false, name);
    assert.equal(i.last_checked_at, at, name);
  }
  // manual手跑更新也不能掩盖prod停采:last_collect_at仍取prod
  const rows2 = rows.map((r) => r.component === "collector-tg"
    ? { ...r, checked_at: "2026-12-28T01:59:00Z" } : r);
  const body2 = await (await handleHealth({
    request: req("/api/alpha/health"), env: ENV,
    fetchImpl: stub(() => rows2),
    now: Date.parse("2026-12-28T02:00:00Z") })).json();
  assert.equal(body2.summary.last_collect_at, at);
  assert.equal(body2.summary.fresh_ok, 0);
});

test("旧Actions移出分母:CF5新鲜fresh100%+Actions16标overdue明示不隐藏", async () => {
  // 线上同构2026-12-28:CF 5源02:16Z刚写health,Actions 16组件停在
  // 00:23-01:03Z。prod分母仅CF 5源fresh 5/5=100%(≥80),Actions 0/16
  // 移出分母标overdue,清单/原因保留明示。
  const cf = ["collector-cf-binance-cms", "collector-cf-alphacoinlab",
    "collector-cf-foresight", "collector-cf-marsbit", "collector-cf-panews"]
    .map((component) => ({ component, status: "ok", error: null,
      checked_at: "2026-12-28T02:16:25Z" }));
  const evm = ["collector-chain-launchpad", "collector-chain-launchpad-grad",
    "collector-chain-pairs", "collector-chain-v3-pools", "collector-base-pairs",
    "collector-base-v3-pools", "collector-eth-pairs", "collector-eth-v3-pools",
    "collector-base-clanker"].map((component) => ({ component, status: "ok",
      error: null, checked_at: "2026-12-28T00:28:00Z" }));
  const snap = ["bnb-chain-blog", "bnbchain-docs", "docs-base",
    "fourmeme-docs", "opbnb-docs", "venus-docs-v4"]
    .map((id) => ({ component: `collector-snapshot-${id}`, status: "ok",
      error: null, checked_at: "2026-12-27T22:57:00Z" }));
  const pump = [{ component: "collector-solana-pumpportal", status: "ok",
    error: null, checked_at: "2026-12-28T01:03:55Z" }];
  const res = await handleHealth({ request: req("/api/alpha/health"),
    env: ENV, fetchImpl: stub(() => [...cf, ...evm, ...snap, ...pump]),
    now: Date.parse("2026-12-28T02:20:00Z") });
  const body = await res.json(); const sum = body.summary;
  assert.equal(sum.prod_total, 5);
  assert.equal(sum.fresh_ok, 5);
  assert.equal(sum.fresh_rate, 1);
  assert.equal(sum.cf_total, 5); assert.equal(sum.cf_fresh_ok, 5);
  assert.equal(sum.cf_fresh_rate, 1);
  assert.equal(sum.actions_total, 16); assert.equal(sum.actions_fresh_ok, 0);
  assert.equal(sum.actions_fresh_rate, 0);
  assert.equal(sum.actions_overdue, 16);
  assert.equal(sum.actions_overdue_components.length, 16);
  assert.match(sum.actions_overdue_reason, /actions_stopped:16\/16/);
  assert.match(sum.actions_overdue_reason, /移出prod分母/);
  assert.equal(sum.overdue_total, 16);
  assert.equal(sum.stale, 0);
  assert.equal(sum.manual, 0);
  const pp = body.items.find((i) => i.component === "collector-solana-pumpportal");
  assert.equal(pp.kind, "overdue"); assert.equal(pp.runner, "github-actions");
  assert.equal(pp.workflow, "alpha-solana-ws.yml");
  assert.equal(pp.expected_sec, 300); assert.equal(pp.overdue, true);
  assert.match(pp.overdue_reason, /actions_overdue:alpha-solana-ws\.yml/);
  const cfItem = body.items.find((i) => i.component === "collector-cf-panews");
  assert.equal(cfItem.runner, "cf-hub-ingest"); assert.equal(cfItem.stale, false);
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

test("events stale对齐采集节奏:管道判stale,内容年龄单列", async () => {
  const old = { ...dirtyEvent, created_at: new Date(Date.now() - 3600e3).toISOString() };
  const healthFresh = [{ component: "collector-cf-panews", checked_at: new Date().toISOString() }];
  const res = await handleEvents({ request: req("/api/alpha/events"), env: ENV,
    fetchImpl: stub((url) => url.includes("/scores?") ? []
      : url.includes("system_health") ? healthFresh : [old]) });
  const body = await res.json();
  assert.equal(body.stale, false); // 采集在周期内,无新事件不恒stale
  assert.equal(body.content_stale, true); // 内容旧如实单列
  assert.ok(body.latest_age_sec >= 3590);
  const healthOld = [{ component: "collector-cf-panews",
    checked_at: new Date(Date.now() - 3600e3).toISOString() }];
  const res2 = await handleEvents({ request: req("/api/alpha/events"), env: ENV,
    fetchImpl: stub((url) => url.includes("/scores?") ? []
      : url.includes("system_health") ? healthOld : [old]) });
  assert.equal((await res2.json()).stale, true); // 采集超期望+grace才stale
});
