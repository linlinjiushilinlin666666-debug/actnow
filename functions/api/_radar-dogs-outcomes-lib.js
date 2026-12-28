// 打狗信号结果跟踪（A/B 命中记录）：复用 kvdb.io 同 bucket（与 firstseen/
// snapshot 同一 bucket），新 key radar-dogs-outcomes-v1，不新绑 Cloudflare KV。
// 设计口径（写死、前端同文案）：
// - 触发：信号首次以 A/B（非 stale、Dex 主池价源）出现记触发价/时间/等级；
//   GT 单池未跨源复核不触发（价源口径不一致，FCR 教训），复核成 Dex 主池后才记。
//   cron claim 含付费推广 A/B（如 INFI Boost B）但 record.promoted=true 明示、
//   summary 单列 promotedTriggered，复盘可剔除，不与自然信号混算。
// - 采样：后续每轮（后端 radar-dogs 或前端 POST /api/radar-dogs-outcomes，
//   服务端用 Dex 主池价复核）同合约价格回写；单记录采样间隔 ≥5 分钟，
//   是轮次采样不是逐笔/K线极值，最大涨/回撤为「采样口径」如实标注。
// - 窗口：1h/6h/24h 各记窗口内采样最大涨幅 maxGainPct、最大回撤
//   maxDrawdownPct（相对触发价的最低采样涨跌，负数）、末值、采样数；
//   窗口到期标 complete。hit20=窗口内采样曾达 +20%，drawdown20=曾跌 -20%
//   （复盘阈值，非收益承诺/非喊单）。
// - 汇总只统计已到期窗口（complete），未到期不进命中率分母；样本数明示。
// - 记录上限 300 条、保留 7 天（到期且超 7 天淘汰）；读写失败不阻断信号队列，
//   返回 ok:false，前端标「结果跟踪待接入」不编命中率。
const KV_BASE = "https://kvdb.io/ECbA2cUeQ6NNwHRrKN7ezo";
const OUTCOMES_URL = KV_BASE + "/radar-dogs-outcomes-v1";
const TTL_SEC = 30 * 24 * 3600;
const MAX_RECORDS = 300;
const KEEP_MS = 7 * 24 * 3600000;
export const OUTCOME_HORIZONS = [["h1", 3600000], ["h6", 6 * 3600000], ["h24", 24 * 3600000]];
export const OUTCOME_CHAINS = ["solana", "bsc", "base", "ethereum"];

export function outcomeKey(chain, address) {
  if (!OUTCOME_CHAINS.includes(chain) || !address) return null;
  const addr = String(address).trim();
  if (!/^[A-Za-z0-9]{20,64}$/.test(addr)) return null;
  return chain + ":" + (chain === "solana" ? addr : addr.toLowerCase());
}

function blankHorizons() {
  const h = {};
  OUTCOME_HORIZONS.forEach(([k]) => {
    h[k] = { maxGainPct: 0, maxDrawdownPct: 0, lastPct: 0, samples: 1,
      complete: false, hit20: false, drawdown20: false };
  });
  return h;
}

/* 纯函数（单测覆盖）：records 为 {key: record}；triggers 为本轮 A/B 触发候选
   [{chain,address,symbol,pairAddress,grade,priceUsd}]（调用方已过滤推广/stale/
   价源并服务端复核）；prices 为同合约最新价 [{chain,address,priceUsd}]
   （含已降 C 的，仍回写结果）。返回 {records, changed, added}，不改入参。 */
export function applyOutcomeSamples(recordsIn, triggers, prices, nowMs) {
  const now = nowMs || Date.now();
  const records = {};
  Object.entries(recordsIn || {}).forEach(([k, v]) => {
    if (v && typeof v === "object" && v.triggerPrice > 0 && isFinite(v.triggeredAt))
      records[k] = JSON.parse(JSON.stringify(v));
  });
  let changed = false, added = 0;
  (triggers || []).forEach((t) => {
    const k = outcomeKey(t.chain, t.address);
    if (!k || !(t.priceUsd > 0) || (t.grade !== "A" && t.grade !== "B")) return;
    const cur = records[k];
    // 已有未到期记录不重置触发价；到期（>24h）后再次 A/B 记新一轮 episode
    if (cur && now - cur.triggeredAt <= 24 * 3600000) return;
    records[k] = { key: k, chain: t.chain, address: t.address,
      symbol: t.symbol || "?", pairAddress: t.pairAddress || null,
      grade: t.grade, promoted: !!t.promoted,
      triggerPrice: t.priceUsd, triggeredAt: now,
      lastPrice: t.priceUsd, lastSampledAt: now, samples: 1,
      episode: cur ? (cur.episode || 1) + 1 : 1, horizons: blankHorizons() };
    changed = true; added++;
  });
  (prices || []).forEach((p) => {
    const k = outcomeKey(p.chain, p.address);
    const r = k && records[k];
    if (!r || !(p.priceUsd > 0)) return;
    if (now - r.triggeredAt > 24 * 3600000) return; // 24h 后不再采样
    if (now - (r.lastSampledAt || 0) < 5 * 60000 && p.priceUsd === r.lastPrice) return;
    if (now - (r.lastSampledAt || 0) < 5 * 60000) return; // 采样节流 ≥5 分钟
    const pct = (p.priceUsd / r.triggerPrice - 1) * 100;
    r.lastPrice = p.priceUsd; r.lastSampledAt = now; r.samples = (r.samples || 1) + 1;
    OUTCOME_HORIZONS.forEach(([hk, ms]) => {
      if (now - r.triggeredAt > ms) return; // 窗口外采样不进该窗口极值
      const h = r.horizons[hk];
      h.maxGainPct = Math.max(h.maxGainPct, pct);
      h.maxDrawdownPct = Math.min(h.maxDrawdownPct, pct);
      h.lastPct = pct; h.samples = (h.samples || 1) + 1;
      h.hit20 = h.maxGainPct >= 20; h.drawdown20 = h.maxDrawdownPct <= -20;
    });
    changed = true;
  });
  // 到期标记 + 淘汰（>7 天）；到期标记变化也需写回
  Object.keys(records).forEach((k) => {
    const r = records[k];
    if (now - r.triggeredAt > KEEP_MS) { delete records[k]; changed = true; return; }
    OUTCOME_HORIZONS.forEach(([hk, ms]) => {
      const done = now - r.triggeredAt >= ms;
      if (r.horizons[hk].complete !== done) { r.horizons[hk].complete = done; changed = true; }
    });
  });
  const keys = Object.keys(records).sort((a, b) => records[b].triggeredAt - records[a].triggeredAt);
  keys.slice(MAX_RECORDS).forEach((k) => { delete records[k]; changed = true; });
  return { records, changed, added };
}

/* 纯函数：汇总只算已到期窗口；命中率分母明示，未到期单列 open。
   付费推广触发（promoted，如 INFI Boost B）单列 promotedTriggered，
   不计入自然 A/B 的 triggered/byGrade/open/horizons 命中统计。 */
export function summarizeOutcomes(recordsIn, nowMs) {
  const now = nowMs || Date.now();
  const all = Object.values(recordsIn || {})
    .filter((r) => r && r.triggerPrice > 0)
    .sort((a, b) => b.triggeredAt - a.triggeredAt);
  const list = all.filter((r) => !r.promoted);
  const byGrade = {};
  ["A", "B"].forEach((g) => { byGrade[g] = { triggered: 0 }; });
  const horizons = {};
  OUTCOME_HORIZONS.forEach(([hk, ms]) => {
    const done = list.filter((r) => now - r.triggeredAt >= ms && r.horizons && r.horizons[hk]);
    const med = (vals) => {
      if (!vals.length) return null;
      const v = vals.slice().sort((a, b) => a - b);
      return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
    };
    horizons[hk] = { complete: done.length,
      hit20: done.filter((r) => r.horizons[hk].hit20).length,
      hit20Rate: done.length ? done.filter((r) => r.horizons[hk].hit20).length / done.length : null,
      drawdown20: done.filter((r) => r.horizons[hk].drawdown20).length,
      medianMaxGainPct: med(done.map((r) => r.horizons[hk].maxGainPct)),
      medianMaxDrawdownPct: med(done.map((r) => r.horizons[hk].maxDrawdownPct)) };
  });
  list.forEach((r) => { if (byGrade[r.grade]) byGrade[r.grade].triggered++; });
  // 模拟盘逐笔扣成本账本:自然A/B每笔固定10U,触发价入场,
  // h24到期按窗口末采样价结算,未到期盯市;往返成本2%(费+滑点假设,明示非实测)。
  const PAPER_STAKE = 10, PAPER_COST_PCT = 2;
  const paperTrades = list.map((r) => {
    const settled = now - r.triggeredAt >= 24 * 3600000;
    const exitPct = settled && r.horizons && r.horizons.h24
      ? r.horizons.h24.lastPct
      : (r.lastPrice > 0 ? (r.lastPrice / r.triggerPrice - 1) * 100 : 0);
    const netPct = exitPct - PAPER_COST_PCT;
    return { symbol: r.symbol, grade: r.grade, triggeredAt: r.triggeredAt,
      stakeUsd: PAPER_STAKE, exitPct: +exitPct.toFixed(2),
      costPct: PAPER_COST_PCT, netPct: +netPct.toFixed(2),
      pnlUsd: +(PAPER_STAKE * netPct / 100).toFixed(4), settled };
  });
  const paperSettled = paperTrades.filter((t) => t.settled);
  const paperLedger = { stakeUsd: PAPER_STAKE, costPct: PAPER_COST_PCT,
    trades: paperTrades.length, settled: paperSettled.length,
    open: paperTrades.length - paperSettled.length,
    settledPnlUsd: +paperSettled.reduce((s, t) => s + t.pnlUsd, 0).toFixed(4),
    markToMarketPnlUsd: +paperTrades.reduce((s, t) => s + t.pnlUsd, 0).toFixed(4),
    settledWinRate: paperSettled.length
      ? paperSettled.filter((t) => t.pnlUsd > 0).length / paperSettled.length : null,
    note: "模拟账本:每笔10U触发价入场,h24末采样价结算,往返成本2%假设(费+滑点,非实测);未到期为盯市不算已实现;样本<100不谈策略正收益",
    recentTrades: paperTrades.slice(0, 20) };
  return { triggered: list.length, paperLedger,
    totalTriggered: all.length,
    promotedTriggered: all.filter((r) => r.promoted).length,
    promotedOpen: all.filter((r) => r.promoted &&
      now - r.triggeredAt < 24 * 3600000).length,
    open: list.filter((r) => now - r.triggeredAt < 24 * 3600000).length,
    byGrade, horizons,
    note: "触发价为首次 A/B（Dex主池价源）采样价；triggered/byGrade/horizons 只计自然 A/B，付费推广单列 promotedTriggered 不计入；1/6/24h 最大涨/回撤为≥5分钟轮次采样口径，非逐笔极值；hit20=窗口内采样曾达+20%，只统计已到期窗口，未到期不进分母。复盘用，非收益承诺。",
    recent: all.slice(0, 20) };
}

async function kvFetch(url, init) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal,
      headers: { "User-Agent": "Mozilla/5.0 ActNow", "Cache-Control": "no-cache" } });
  } finally { clearTimeout(timer); }
}

let cacheRecords = null, cacheAt = 0, lastTrackAt = 0, lastKvFailAt = 0;
// 2026-12-28 kvdb 429攻坚:isolate缓存60s->240s降频;失败120s负缓存内
// 有旧记录回旧记录、无则快速失败,不再每请求打kvdb延长限流。
export const OUTCOMES_CACHE_MS = 240000;
export const OUTCOMES_NEG_MS = 120000;

export async function readOutcomeRecords() {
  if (cacheRecords && Date.now() - cacheAt < OUTCOMES_CACHE_MS) return cacheRecords;
  if (Date.now() - lastKvFailAt < OUTCOMES_NEG_MS) {
    if (cacheRecords) return cacheRecords;
    throw new Error("kvdb-negative-cache");
  }
  let r;
  try { r = await kvFetch(OUTCOMES_URL + "?t=" + Date.now()); }
  catch (e) { lastKvFailAt = Date.now();
    if (cacheRecords) return cacheRecords; throw e; }
  if (r.status === 404) { cacheRecords = {}; cacheAt = Date.now(); return cacheRecords; }
  if (!r.ok) { lastKvFailAt = Date.now();
    if (cacheRecords) return cacheRecords;
    throw new Error("kvdb-http-" + r.status); }
  const d = JSON.parse(await r.text());
  cacheRecords = (d && typeof d === "object" && !Array.isArray(d)) ? d : {};
  cacheAt = Date.now();
  return cacheRecords;
}

export async function writeOutcomeRecords(records) {
  const w = await kvFetch(OUTCOMES_URL + "?ttl=" + TTL_SEC,
    { method: "PUT", body: JSON.stringify(records) });
  if (!w.ok) throw new Error("kvdb-put-http-" + w.status);
  cacheRecords = records; cacheAt = Date.now();
}

/* 通用回写：triggers/prices 已由调用方服务端复核价源。节流：isolate 内
   4 分钟内重复调用只回缓存汇总（新触发除外由调用方 force）。 */
export async function syncOutcomes(triggers, prices, opts) {
  const now = Date.now();
  try {
    const before = await readOutcomeRecords();
    const hasNew = (triggers || []).some((t) => {
      const k = outcomeKey(t.chain, t.address);
      return k && (!before[k] || now - before[k].triggeredAt > 24 * 3600000);
    });
    if (!hasNew && !(opts && opts.force) && now - lastTrackAt < 4 * 60000)
      return { ok: true, added: 0, skipped: true, source: "kvdb radar-dogs-outcomes-v1",
        summary: summarizeOutcomes(before, now) };
    const { records, changed, added } = applyOutcomeSamples(before, triggers, prices, now);
    if (changed) await writeOutcomeRecords(records);
    lastTrackAt = now;
    return { ok: true, added, skipped: false, source: "kvdb radar-dogs-outcomes-v1",
      summary: summarizeOutcomes(records, now) };
  } catch (e) {
    return { ok: false, added: 0, error: String((e && e.message) || e),
      summary: null };
  }
}

/* 纯函数（单测覆盖）：cron 每轮从当前信号队列选 A/B claim 候选。
   含付费推广（promoted 明示透传），排除 stale/metricsMasked/无价/C 级；
   按 outcomeKey 去重（同合约多池只 claim 一次）。价格仅作声明，
   服务端 Dex 主池复核后才记触发价（syncOpenOutcomes）。 */
export function selectOutcomeClaims(signals) {
  const seen = new Set(), out = [];
  (signals || []).forEach((s) => {
    if (!s || s.stale || s.metricsMasked || !(s.priceUsd > 0)) return;
    if (s.grade !== "A" && s.grade !== "B") return;
    const k = outcomeKey(s.chain, s.address);
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push({ chain: s.chain, address: s.address, grade: s.grade,
      promoted: !!s.promoted });
  });
  return out;
}

/* 后端 radar-dogs 直用：只认 Dex 主池价源信号触发/采样（GT 单池不记，
   跨源复核替换为 Dex 信号后 sources 含 DexScreener 才记）。 */
export async function trackDogOutcomes(signals) {
  const fresh = (signals || []).filter((s) => !s.stale && !s.promoted && !s.metricsMasked &&
    s.priceUsd > 0 && (s.sources || []).some((x) => /DexScreener/.test(x) && !/Boost/.test(x)));
  const triggers = fresh.filter((s) => s.grade === "A" || s.grade === "B")
    .map((s) => ({ chain: s.chain, address: s.address, symbol: s.symbol,
      pairAddress: s.pairAddress, grade: s.grade, priceUsd: s.priceUsd }));
  const prices = fresh.map((s) => ({ chain: s.chain, address: s.address, priceUsd: s.priceUsd }));
  return syncOutcomes(triggers, prices);
}
