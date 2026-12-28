// outcomes 存储迁移单测（2026-12-28）：Supabase 快照真持久化为主存，
// kvdb 降兜底。覆盖专用表 hub.snapshots、DDL 未跑时 alpha_radar.
// snapshot_runs 过渡、空快照+kvdb429 采样恢复、kvdb 历史合并、
// 双故障退避负缓存、endpoint GET/POST ok。全部 mock fetch，无真库/真密钥。
import test from "node:test";
import assert from "node:assert/strict";
import {
  applyOutcomeSamples, outcomeBackoffMs, parseOutcomeSnapshot,
  mergeOutcomeRecords, isMissingTableError, readOutcomeSnapshot,
  syncOutcomes, _resetOutcomesStoreForTest, _setOutcomesSeedForTest,
} from "../../functions/api/_radar-dogs-outcomes-lib.js";

const ENV = { SUPABASE_URL: "https://db.example",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-key" };
const ADDR = "A".repeat(32), OLD = "B".repeat(32);
const trig = (address = ADDR) => [{ chain: "solana", address,
  symbol: "X", grade: "B", priceUsd: 1, pairAddress: "P" }];
const jsonRes = (body, status = 200) => new Response(
  typeof body === "string" ? body : JSON.stringify(body),
  { status, headers: { "content-type": "application/json" } });
const profile = (init) => (init && init.headers &&
  (init.headers["Accept-Profile"] || init.headers["accept-profile"])) || "";

test("退避/解析/合并/表缺失判定纯函数", () => {
  assert.equal(outcomeBackoffMs(1), 120000);
  assert.equal(outcomeBackoffMs(2), 240000);
  assert.equal(outcomeBackoffMs(99), 900000);
  assert.deepEqual(parseOutcomeSnapshot({ a: 1 }),
    { records: { a: 1 }, savedAt: 0, mergePending: false });
  assert.equal(parseOutcomeSnapshot(
    { records: {}, savedAt: 5, kvdbMergePending: true }).mergePending, true);
  assert.equal(parseOutcomeSnapshot(null), null);
  assert.equal(isMissingTableError(404, "PGRST205"), true);
  assert.equal(isMissingTableError(500, null), false);
  const t0 = 1000000;
  const mk = (triggeredAt, episode) => ({ triggeredAt, episode });
  const merged = mergeOutcomeRecords(
    { k1: mk(t0, 1), k2: mk(t0, 2) },
    { k1: mk(t0 - 1000, 1), k3: mk(t0, 1) });
  assert.equal(merged.k1.triggeredAt, t0 - 1000); // 同episode保留原始触发
  assert.equal(merged.k2.episode, 2);
  assert.ok(merged.k3);
});

test("专用表 hub.snapshots 主存读写, kvdb 不参与读", async () => {
  _resetOutcomesStoreForTest();
  const now = Date.now();
  const calls = [];
  let stored = null;
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET",
      profile: profile(init), headers: init.headers || {},
      body: init.body ? JSON.parse(init.body) : null });
    if (String(url).includes("kvdb.io")) return jsonRes("rate", 429);
    if (String(url).includes("/rest/v1/snapshots")) {
      if ((init.method || "GET") === "GET")
        return jsonRes(stored ? [{ payload: stored,
          updated_at: new Date(stored.savedAt).toISOString() }] : []);
      stored = init.body ? JSON.parse(init.body)[0].payload : null;
      return jsonRes("", 201);
    }
    throw new Error("unexpected " + url);
  };
  // 空主存 + kvdb429: 以空起步 degraded, 不卡死
  const snap0 = await readOutcomeSnapshot(ENV, { fetchImpl, now });
  assert.equal(snap0.source, "supabase hub.snapshots(empty)");
  assert.equal(snap0.degraded, true);
  assert.equal(snap0.mergePending, true);
  // POST 采样等价路径: 触发写入主存 ok
  const waits = [];
  const res = await syncOutcomes(trig(), [], { env: ENV, fetchImpl, now,
    waitUntil: (p) => waits.push(p) });
  assert.equal(res.ok, true);
  assert.equal(res.added, 1);
  assert.equal(res.source, "supabase hub.snapshots");
  assert.equal(res.stale, false);
  assert.equal(res.summary.triggered, 1);
  assert.ok(stored && stored.records["solana:" + ADDR]);
  assert.equal(stored.kvdbMergePending, true); // kvdb 历史待合并标记落库
  await Promise.all(waits); // kvdb 镜像 429 被吞, 不影响主存 ok
  const post = calls.find((c) => c.method === "POST");
  assert.equal(post.profile, "hub");
  assert.equal(post.headers.apikey, "test-service-key");
  assert.ok(!post.url.includes("test-service-key"));
  // 新 isolate 读回真持久化快照, 不打 kvdb
  _resetOutcomesStoreForTest();
  const kvBefore = calls.filter((c) => c.url.includes("kvdb")).length;
  const snap = await readOutcomeSnapshot(ENV,
    { fetchImpl, now: now + 60000 });
  assert.equal(snap.source, "supabase hub.snapshots");
  assert.equal(Object.keys(snap.records).length, 1);
  assert.equal(snap.stale, false);
  assert.equal(snap.mergePending, true);
  // mergePending 期间每轮读探一次 kvdb 合并历史(负缓存节流), 主存数据不受影响
  assert.equal(calls.filter((c) => c.url.includes("kvdb")).length, kvBefore + 1);
});

test("DDL未跑降 alpha snapshot_runs, 空+kvdb429采样恢复, kvdb恢复后合并历史", async () => {
  _resetOutcomesStoreForTest();
  const t0 = Date.now();
  let alphaDetail = null, kvMode = "429";
  const oldRec = applyOutcomeSamples({}, trig(OLD), [], t0 - 3600000).records;
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = String(url), method = init.method || "GET";
    calls.push({ url: u, method, profile: profile(init) });
    if (u.includes("kvdb.io")) {
      if (kvMode === "429") return jsonRes("rate", 429);
      if (method === "PUT") return jsonRes("ok");
      return jsonRes(oldRec); // kvdb 旧裸 records 格式
    }
    if (u.includes("/rest/v1/snapshots"))
      return jsonRes({ code: "PGRST205", message: "table missing" }, 404);
    if (u.includes("/rest/v1/snapshot_runs")) {
      assert.equal(profile(init), "alpha_radar");
      if (method === "GET") return jsonRes(alphaDetail
        ? [{ detail: alphaDetail,
             created_at: new Date(alphaDetail.savedAt).toISOString() }] : []);
      alphaDetail = JSON.parse(init.body)[0].detail;
      return jsonRes("", 201);
    }
    throw new Error("unexpected " + u);
  };
  const res = await syncOutcomes(trig(), [],
    { env: ENV, fetchImpl, now: t0 });
  assert.equal(res.ok, true); // kvdb429 不再卡死采样
  assert.equal(res.source, "supabase alpha_radar.snapshot_runs");
  assert.ok(alphaDetail.records["solana:" + ADDR]);
  assert.equal(alphaDetail.kvdbMergePending, true);
  // 5 分钟后 kvdb 仍 429: 读回 alpha 快照 degraded+mergePending
  const snap1 = await readOutcomeSnapshot(ENV,
    { fetchImpl, now: t0 + 300000 });
  assert.equal(snap1.source, "supabase alpha_radar.snapshot_runs");
  assert.equal(snap1.mergePending, true);
  assert.equal(snap1.degraded, true);
  // mergePending 探针节流: 10 分钟时不打 kvdb, 不合并也不加重 429
  kvMode = "ok";
  const kvBefore = calls.filter((c) => c.url.includes("kvdb")).length;
  const snapT = await readOutcomeSnapshot(ENV,
    { fetchImpl, now: t0 + 600000 });
  assert.equal(snapT.merged, false);
  assert.equal(snapT.mergePending, true);
  assert.equal(calls.filter((c) => c.url.includes("kvdb")).length, kvBefore);
  // 30 分钟探针窗后 kvdb 恢复: 历史合并, 下次写清标记并持久化两条
  const snap2 = await readOutcomeSnapshot(ENV,
    { fetchImpl, now: t0 + 31 * 60000 });
  assert.equal(snap2.merged, true);
  assert.equal(Object.keys(snap2.records).length, 2);
  const res2 = await syncOutcomes([], [],
    { env: ENV, fetchImpl, now: t0 + 31 * 60000, force: true });
  assert.equal(res2.ok, true);
  assert.equal(alphaDetail.kvdbMergePending, undefined);
  assert.equal(Object.keys(alphaDetail.records).length, 2);
  assert.equal(res2.summary.triggered, 2);
  // 专用表 30min 负缓存: 窗内只探一次, 31min 后才 reprobe 一次
  assert.equal(calls.filter((c) => c.url.includes("/snapshots")).length, 2);
});

test("Supabase故障降kvdb种子/直写, 退避内不重试主存", async () => {
  _resetOutcomesStoreForTest();
  const now = Date.now();
  const seed = applyOutcomeSamples({}, trig(OLD), [], now - 60000).records;
  let supaCalls = 0, kvPut = null;
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("kvdb.io")) {
      if ((init.method || "GET") === "PUT") {
        kvPut = JSON.parse(init.body); return jsonRes("ok");
      }
      return jsonRes(seed);
    }
    supaCalls++; return jsonRes({ code: "XX000" }, 500);
  };
  const snap = await readOutcomeSnapshot(ENV, { fetchImpl, now });
  assert.equal(snap.source, "kvdb radar-dogs-outcomes-v1");
  assert.equal(snap.degraded, true);
  const res = await syncOutcomes(trig(), [], { env: ENV, fetchImpl, now });
  assert.equal(res.ok, true);
  assert.equal(res.degraded, true);
  assert.equal(res.source, "kvdb radar-dogs-outcomes-v1");
  assert.equal(Object.keys(kvPut.records).length, 2);
  assert.equal(supaCalls, 1); // 写时主存退避中, 未重试
});

test("双故障无缓存 ok:false, 负缓存窗口内零上游调用", async () => {
  _resetOutcomesStoreForTest();
  const now = Date.now();
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    return String(url).includes("kvdb")
      ? jsonRes("rate", 429) : jsonRes({ code: "XX000" }, 500);
  };
  const r1 = await syncOutcomes(trig(), [], { env: ENV, fetchImpl, now });
  assert.equal(r1.ok, false);
  assert.equal(r1.summary, null);
  const afterFirst = calls;
  const r2 = await syncOutcomes(trig(), [],
    { env: ENV, fetchImpl, now: now + 1000 });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /negative-cache/);
  assert.equal(calls, afterFirst);
});

test("endpoint GET/POST ok: 主存专用表, kvdb429不影响, stale明示", async () => {
  _resetOutcomesStoreForTest();
  const oldFetch = globalThis.fetch, oldCaches = globalThis.caches;
  let stored = null, kvGets = 0;
  globalThis.caches = { default: { match: async () => null, put: async () => {} } };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url), method = init.method || "GET";
    if (u.includes("api.dexscreener.com")) return jsonRes([{
      baseToken: { address: ADDR, symbol: "X" }, pairAddress: "P",
      priceUsd: "1", liquidity: { usd: 50000 },
      volume: { h1: 15000 }, txns: { h1: { buys: 10, sells: 5 } },
      pairCreatedAt: Date.now() - 7200000,
      priceChange: { h1: 1, h24: 2 }, marketCap: 500000 }]);
    if (u.includes("kvdb.io")) {
      if (method === "GET") kvGets++;
      return jsonRes("rate", 429);
    }
    if (u.includes("/rest/v1/snapshots")) {
      if (method === "GET") return jsonRes(stored
        ? [{ payload: stored,
             updated_at: new Date(stored.savedAt).toISOString() }] : []);
      stored = JSON.parse(init.body)[0].payload;
      return jsonRes("", 201);
    }
    throw new Error("unexpected " + u);
  };
  try {
    const { onRequest } = await import(
      "../../functions/api/radar-dogs-outcomes.js");
    const waits = [];
    const ctx = (req) => ({ request: req, env: ENV,
      waitUntil: (p) => waits.push(Promise.resolve(p)) });
    const post = await onRequest(ctx(new Request(
      "https://x/api/radar-dogs-outcomes", { method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ signals: [{ chain: "solana",
          address: ADDR, grade: "B" }] }) })));
    const pd = await post.json();
    await Promise.all(waits);
    assert.equal(pd.ok, true);
    assert.equal(pd.source, "supabase hub.snapshots");
    assert.equal(pd.stale, false);
    assert.equal(pd.summary.triggered, 1);
    assert.ok(pd.savedAt);
    const get = await onRequest(ctx(
      new Request("https://x/api/radar-dogs-outcomes")));
    const gd = await get.json();
    assert.equal(gd.ok, true);
    assert.equal(gd.summary.triggered, 1);
    assert.equal(gd.summary.paperLedger.trades, 1);
    assert.equal(kvGets, 1); // 仅首次空主存探种子一次, 后续主存直读
    // 快照保存超30min: GET 仍 ok 但 stale+age 明示
    _resetOutcomesStoreForTest();
    stored = { ...stored, savedAt: Date.now() - 7200000,
      kvdbMergePending: false };
    const get2 = await onRequest(ctx(
      new Request("https://x/api/radar-dogs-outcomes")));
    const gd2 = await get2.json();
    assert.equal(gd2.ok, true);
    assert.equal(gd2.stale, true);
    assert.ok(gd2.snapshotAgeSec >= 7000);
  } finally {
    globalThis.fetch = oldFetch; globalThis.caches = oldCaches;
    _resetOutcomesStoreForTest();
  }
});

test("前端 app.js outcomes stale 展示接线", async () => {
  const fs = await import("node:fs");
  const app = fs.readFileSync(new URL("../../app.js", import.meta.url), "utf8");
  assert.match(app, /stale快照/);
  assert.match(app, /oc\.savedAt/);
  assert.match(app, /stale: !!d\.stale/);
  assert.match(app, /paperLedger/);
});

test("空snapshot_runs+无A/B: POST强制落空快照, 空+待合并标degraded stale", async () => {
  _resetOutcomesStoreForTest();
  const t0 = Date.now();
  let alphaDetail = null, alphaPosts = 0;
  const fetchImpl = async (url, init = {}) => {
    const u = String(url), method = init.method || "GET";
    if (u.includes("kvdb.io")) return jsonRes("rate", 429);
    if (u.includes("/rest/v1/snapshots"))
      return jsonRes({ code: "PGRST205", message: "table missing" }, 404);
    if (u.includes("/rest/v1/snapshot_runs")) {
      if (method === "GET") return jsonRes(alphaDetail
        ? [{ detail: alphaDetail,
             created_at: new Date(alphaDetail.savedAt).toISOString() }] : []);
      alphaPosts++;
      alphaDetail = JSON.parse(init.body)[0].detail;
      return jsonRes("", 201);
    }
    throw new Error("unexpected " + u);
  };
  // 旧版 bug: 空主存 + 无触发/无采样 changed=false 且 needSeed=false,
  // 永不写 snapshot_runs, GET 恒 stale=true。
  const res = await syncOutcomes([], [], { env: ENV, fetchImpl, now: t0 });
  assert.equal(res.ok, true);
  assert.equal(res.added, 0);
  assert.equal(res.source, "supabase alpha_radar.snapshot_runs");
  // 空 records 且旧账本待合并: 如实 degraded+stale, 不冒充新鲜空账本
  assert.equal(res.stale, true);
  assert.equal(res.degraded, true);
  assert.equal(res.savedAt, t0);
  assert.equal(res.summary.triggered, 0); // 空集如实, 不编触发
  assert.equal(alphaPosts, 1);
  assert.deepEqual(alphaDetail.records, {});
  assert.equal(alphaDetail.kvdbMergePending, true);
  // 新 isolate GET 等价读: 真快照行存在, 但空+待合并仍 degraded+stale
  _resetOutcomesStoreForTest();
  const snap = await readOutcomeSnapshot(ENV,
    { fetchImpl, now: t0 + 60000 });
  assert.equal(snap.source, "supabase alpha_radar.snapshot_runs");
  assert.equal(snap.stale, true);
  assert.equal(snap.degraded, true);
  assert.equal(snap.savedAt, t0);
  assert.equal(Object.keys(snap.records).length, 0);
  // 快照新鲜时无变化不重复 append
  const res2 = await syncOutcomes([], [],
    { env: ENV, fetchImpl, now: t0 + 300000 });
  assert.equal(res2.ok, true);
  assert.equal(alphaPosts, 1);
});

test("快照龄>20min无变化心跳回写, 4min节流不挡", async () => {
  _resetOutcomesStoreForTest();
  const t0 = Date.now();
  let alphaDetail = { v: 1, key: "radar-dogs-outcomes-v1",
    savedAt: t0 - 19 * 60000, records: {} };
  let alphaPosts = 0;
  const fetchImpl = async (url, init = {}) => {
    const u = String(url), method = init.method || "GET";
    if (u.includes("kvdb.io")) return jsonRes("rate", 429);
    if (u.includes("/rest/v1/snapshots"))
      return jsonRes({ code: "PGRST205", message: "table missing" }, 404);
    if (u.includes("/rest/v1/snapshot_runs")) {
      if (method === "GET") return jsonRes([{ detail: alphaDetail,
        created_at: new Date(alphaDetail.savedAt).toISOString() }]);
      alphaPosts++;
      alphaDetail = JSON.parse(init.body)[0].detail;
      return jsonRes("", 201);
    }
    throw new Error("unexpected " + u);
  };
  const r1 = await syncOutcomes([], [], { env: ENV, fetchImpl, now: t0 });
  assert.equal(r1.ok, true);
  assert.equal(alphaPosts, 0); // 19min 未到心跳线, 不无谓 append
  // 2 分钟后龄 21min: 在 4min 节流窗内也必须心跳, 不能 skipped 回 stale
  const r2 = await syncOutcomes([], [],
    { env: ENV, fetchImpl, now: t0 + 120000 });
  assert.equal(r2.ok, true);
  assert.equal(r2.skipped, false);
  assert.equal(r2.stale, false);
  assert.equal(r2.savedAt, t0 + 120000);
  assert.equal(alphaPosts, 1);
  assert.equal(alphaDetail.savedAt, t0 + 120000);
});

test("旧kvdb 9条种子迁移: mergePending并入保留账本, sync写回Supabase", async () => {
  const { OUTCOMES_KVDB_SEED } = await import(
    "../../functions/api/_radar-dogs-outcomes-seed.js");
  assert.equal(Object.keys(OUTCOMES_KVDB_SEED).length, 9);
  assert.deepEqual(Object.values(OUTCOMES_KVDB_SEED)
    .map((r) => r.symbol).sort(),
    ["Chndrg", "HAVSTOP", "Hedwig", "INFI", "PERC", "RUSH",
     "RUSHPAD", "SOL", "USFF"]);
  _resetOutcomesStoreForTest();
  _setOutcomesSeedForTest(undefined); // 生产真种子
  const t0 = Date.now();
  // 线上现状等价: Supabase 只有新触发 FCR 一条, mergePending, kvdb 429
  const fcr = applyOutcomeSamples({}, [{ chain: "solana", address: ADDR,
    symbol: "FCR", grade: "A", priceUsd: 0.04092, pairAddress: "P" }],
    [], t0 - 600000).records;
  let alphaDetail = { v: 1, key: "radar-dogs-outcomes-v1",
    savedAt: t0 - 600000, records: fcr, kvdbMergePending: true };
  let alphaPosts = 0, kvPuts = 0, kvGets = 0;
  const fetchImpl = async (url, init = {}) => {
    const u = String(url), method = init.method || "GET";
    if (u.includes("kvdb.io")) {
      if (method === "PUT") kvPuts++; else kvGets++;
      return jsonRes("rate", 429);
    }
    if (u.includes("/rest/v1/snapshots"))
      return jsonRes({ code: "PGRST205", message: "table missing" }, 404);
    if (u.includes("/rest/v1/snapshot_runs")) {
      if (method === "GET") return jsonRes([{ detail: alphaDetail,
        created_at: new Date(alphaDetail.savedAt).toISOString() }]);
      alphaPosts++;
      alphaDetail = JSON.parse(init.body)[0].detail;
      return jsonRes("", 201);
    }
    throw new Error("unexpected " + u);
  };
  const snap = await readOutcomeSnapshot(ENV, { fetchImpl, now: t0 });
  assert.equal(Object.keys(snap.records).length, 10); // FCR + 旧9
  assert.equal(snap.seeded, true);
  assert.equal(snap.stale, false); // 非空且快照新鲜
  assert.equal(snap.degraded, true); // mergePending 未清, 如实降级
  const waits = [];
  const res = await syncOutcomes([], [], { env: ENV, fetchImpl, now: t0,
    waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.equal(res.ok, true);
  assert.equal(alphaPosts, 1); // seeded 强制写回, 不等心跳
  assert.equal(Object.keys(alphaDetail.records).length, 10);
  assert.equal(alphaDetail.kvdbMergePending, true); // 待 kvdb 更新采样合并
  assert.equal(res.summary.totalTriggered, 10);
  assert.equal(res.summary.triggered, 9); // 自然: 旧8 + FCR
  assert.equal(res.summary.promotedTriggered, 1); // INFI 单列
  assert.equal(res.summary.paperLedger.trades, 9); // 账本保留
  assert.equal(kvPuts, 0); // mergePending 禁止镜像覆盖 kvdb 旧账本
  // 探针节流: 本 isolate 内重复读不打 kvdb
  const getsBefore = kvGets;
  await readOutcomeSnapshot(ENV, { fetchImpl, now: t0 + 600000 });
  assert.equal(kvGets, getsBefore);
  _resetOutcomesStoreForTest();
});

test("mergePending且Supabase写失败: 不直写kvdb覆盖旧账本", async () => {
  _resetOutcomesStoreForTest();
  const t0 = Date.now();
  let kvPuts = 0;
  const fetchImpl = async (url, init = {}) => {
    const u = String(url), method = init.method || "GET";
    if (u.includes("kvdb.io")) {
      if (method === "PUT") { kvPuts++; return jsonRes("ok"); }
      return jsonRes("rate", 429);
    }
    if (u.includes("/rest/v1/snapshots"))
      return jsonRes({ code: "PGRST205", message: "table missing" }, 404);
    if (u.includes("/rest/v1/snapshot_runs")) {
      if (method === "GET") return jsonRes([{ detail: { v: 1,
        savedAt: t0 - 60000, records: {}, kvdbMergePending: true },
        created_at: new Date(t0 - 60000).toISOString() }]);
      return jsonRes({ code: "XX000" }, 500);
    }
    throw new Error("unexpected " + u);
  };
  const res = await syncOutcomes(trig(), [],
    { env: ENV, fetchImpl, now: t0 });
  assert.equal(res.ok, false);
  assert.match(res.error, /kvdb-write-skipped-merge-pending/);
  assert.equal(kvPuts, 0);
});

test("GET noCache绕isolate缓存: 主存更新后连读同savedAt", async () => {
  _resetOutcomesStoreForTest(); _setOutcomesSeedForTest(null);
  const t0 = Date.now();
  let savedAt = t0 - 60000;
  const rec = applyOutcomeSamples({}, trig(), [], t0 - 3600000).records;
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("kvdb.io")) return jsonRes("rate", 429);
    if (u.includes("/rest/v1/snapshots"))
      return jsonRes([{ payload: { v: 1, savedAt, records: rec },
        updated_at: new Date(savedAt).toISOString() }]);
    throw new Error("unexpected " + u);
  };
  const s1 = await readOutcomeSnapshot(ENV, { fetchImpl, now: t0 });
  assert.equal(s1.savedAt, savedAt);
  savedAt = t0 - 1000; // cron 落新快照
  const sCached = await readOutcomeSnapshot(ENV, { fetchImpl, now: t0 + 5000 });
  assert.equal(sCached.savedAt, t0 - 60000); // 内部读仍走240s缓存
  const s2 = await readOutcomeSnapshot(ENV,
    { fetchImpl, now: t0 + 5000, noCache: true });
  assert.equal(s2.savedAt, t0 - 1000); // GET绕缓存拿最新
  const s3 = await readOutcomeSnapshot(ENV,
    { fetchImpl, now: t0 + 6000, cacheTtlMs: 0 });
  assert.equal(s3.savedAt, t0 - 1000);
  _resetOutcomesStoreForTest();
});
