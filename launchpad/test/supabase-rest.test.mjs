// Supabase REST 仓库单测：mock fetch，不连真实库、不需要任何密钥。
// 跑法：node --test launchpad/test/supabase-rest.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSupabaseRestRepository, resolveRepository, DbRestError } from "../src/supabase-rest.js";

const ENV = { SUPABASE_URL: "https://example.supabase.co/", SUPABASE_SERVICE_ROLE_KEY: "test-key-not-real" };

function mockFetch(handler) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts });
    const r = handler(url, opts, calls.length);
    return { ok: r.status >= 200 && r.status < 300, status: r.status,
             text: async () => (r.body == null ? "" : JSON.stringify(r.body)) };
  };
  fn.calls = calls;
  return fn;
}

test("rawItems.insert: REST 端点/鉴权/profile 头/on_conflict 忽略重复", async () => {
  const fetchImpl = mockFetch(() => ({ status: 201, body: [{ id: 42 }] }));
  const repo = createSupabaseRestRepository({ env: ENV, fetchImpl });
  const r = await repo.rawItems.insert({ source: "ms-a-conn-test", url: null, content: "x",
    content_hash: "abc", fetched_at: "2026-12-26T00:00:00Z" });
  assert.deepEqual(r, { id: 42 });
  const c = fetchImpl.calls[0];
  assert.equal(c.url, "https://example.supabase.co/rest/v1/raw_items?on_conflict=content_hash&select=id");
  assert.equal(c.opts.method, "POST");
  assert.equal(c.opts.headers.apikey, "test-key-not-real");
  assert.equal(c.opts.headers.Authorization, "Bearer test-key-not-real");
  assert.equal(c.opts.headers["Accept-Profile"], "launchpad");
  assert.equal(c.opts.headers["Content-Profile"], "launchpad");
  assert.match(c.opts.headers.Prefer, /resolution=ignore-duplicates/);
  assert.equal(JSON.parse(c.opts.body).content_hash, "abc");
});

test("rawItems.insert 重复（do nothing）返回 null；findByHash 字段映射且不带敏感列", async () => {
  const fetchImpl = mockFetch((url, opts) => opts.method === "POST"
    ? { status: 201, body: [] }
    : { status: 200, body: [{ id: 42, event_id: null, source: "ms-a-conn-test", url: null, fetched_at: "2026-12-26T00:00:00Z" }] });
  const repo = createSupabaseRestRepository({ env: ENV, fetchImpl });
  assert.equal(await repo.rawItems.insert({ source: "s", content: "x", content_hash: "abc", fetched_at: "t" }), null);
  const found = await repo.rawItems.findByHash("a/b c");
  assert.equal(found.id, 42);
  const url = fetchImpl.calls[1].url;
  assert.match(url, /content_hash=eq\.a%2Fb%20c/); // 参数编码，不拼裸字符串
  assert.match(url, /select=id,event_id,source,url,fetched_at/);
  assert.doesNotMatch(url, /resume_url|token_hash/);
});

test("tasks.get 不 select resume_url；listWaiting 走视图", async () => {
  const fetchImpl = mockFetch(() => ({ status: 200, body: [] }));
  const repo = createSupabaseRestRepository({ env: ENV, fetchImpl });
  await repo.tasks.get(7);
  await repo.tasks.listWaiting();
  assert.doesNotMatch(fetchImpl.calls[0].url, /resume_url/);
  assert.match(fetchImpl.calls[1].url, /waiting_reconcile_candidates\?select=task_id,event_id/);
});

test("RPC: transition_task / consume_action_token 参数名与返回", async () => {
  const fetchImpl = mockFetch((url) => url.includes("transition_task")
    ? { status: 200, body: true }
    : { status: 200, body: [{ task_id: 7, assessment_id: 9 }] });
  const repo = createSupabaseRestRepository({ env: ENV, fetchImpl });
  assert.equal(await repo.tasks.transition(7, "WAITING", 3, "VERIFYING", "reconciler", { a: 1 }), true);
  assert.deepEqual(JSON.parse(fetchImpl.calls[0].opts.body),
    { p_task_id: 7, p_from: "WAITING", p_from_version: 3, p_to: "VERIFYING", p_actor: "reconciler", p_payload: { a: 1 } });
  assert.deepEqual(await repo.actionTokens.consume("hashonly", 2), [{ task_id: 7, assessment_id: 9 }]);
  assert.deepEqual(JSON.parse(fetchImpl.calls[1].opts.body), { p_token_hash: "hashonly", p_event_version: 2 });
});

test("REST 错误结构化：带 status/pgCode，不回显密钥", async () => {
  const fetchImpl = mockFetch(() => ({ status: 406, body: { code: "PGRST106", message: "Invalid schema: launchpad" } }));
  const repo = createSupabaseRestRepository({ env: ENV, fetchImpl });
  await assert.rejects(() => repo.events.list(), (e) => {
    assert.ok(e instanceof DbRestError);
    assert.equal(e.code, "db_rest_error");
    assert.equal(e.status, 406);
    assert.equal(e.pgCode, "PGRST106");
    assert.doesNotMatch(e.message, /test-key-not-real/);
    return true;
  });
});

test("网络不可达结构化为 db_rest_unreachable", async () => {
  const repo = createSupabaseRestRepository({ env: ENV,
    fetchImpl: async () => { throw new Error("fetch failed"); } });
  await assert.rejects(() => repo.events.list(), (e) => e.code === "db_rest_unreachable");
});

test("resolveRepository: supabase→postgres/rest，DATABASE_URL→executor_missing，未配置→memory+DbNotConfigured", async () => {
  const a = resolveRepository({ env: ENV, fetchImpl: mockFetch(() => ({ status: 200, body: [] })) });
  assert.equal(a.wiring, "postgres"); assert.equal(a.transport, "rest"); assert.equal(a.repo.kind, "postgres");
  const b = resolveRepository({ env: { DATABASE_URL: "postgres://x" } });
  assert.equal(b.wiring, "executor_missing"); assert.equal(b.repo.kind, "memory");
  assert.equal(b.error.code, "db_executor_missing");
  const c = resolveRepository({ env: {} });
  assert.equal(c.wiring, "memory"); assert.equal(c.repo.kind, "memory");
  assert.equal(c.error.code, "db_not_configured");
  // 内存回退仓库可用（离线/单测），但 wiring 明确标注非 postgres，生产端点不得假成功
  const ins = await c.repo.rawItems.insert({ source: "s", content: "x", content_hash: "h", fetched_at: "t" });
  assert.equal(ins.inserted, true);
});

test("未配置时 REST 仓库方法抛 db_not_configured，不发请求", async () => {
  let called = 0;
  const repo = createSupabaseRestRepository({ env: {}, fetchImpl: async () => { called++; } });
  await assert.rejects(() => repo.events.list(), (e) => e.code === "db_not_configured");
  assert.equal(called, 0);
});
