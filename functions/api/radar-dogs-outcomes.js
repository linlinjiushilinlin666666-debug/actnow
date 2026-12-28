// 打狗 A/B 结果跟踪同步：前端浏览器直连路径把本轮 A/B 候选（只传
// chain/address/grade 声明）POST 过来，服务端一律用 DexScreener 主池
// （tokens/v1 流动性最高池）复核价格与硬门槛后才记触发价，客户端传的
// 价格不采信（防污染命中统计）。同时给未到期记录按 Dex 主池价采样回写
// 1/6/24h 最大涨/回撤。GET 只读汇总。存储 Supabase 快照为主、kvdb 兜底
// （2026-12-28 kvdb CF 出口 429；env SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY），
// 回 source/savedAt/stale/degraded 明示快照新鲜度；全不可达才 ok:false。
import { outcomeKey, readOutcomeSnapshot, summarizeOutcomes, syncOutcomes }
  from "./_radar-dogs-outcomes-lib.js";

const CHAINS = ["solana", "bsc", "base", "ethereum"];
function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store" },
  });
}

// Dex 主池复核：返回 {priceUsd, grade|null, symbol, pairAddress}；
// grade 按与 radar-dogs 相同硬门槛服务端重算（liq≥30k/1h量≥10k/不追高/
// 市值流动性≤100x 才 B；A 再加无高危+1h量≥20k+买>卖），不过门只回价格采样。
async function dexMainPools(chain, addrs, stats) {
  const out = new Map();
  for (let i = 0; i < addrs.length; i += 30) {
    const batch = addrs.slice(i, i + 30);
    let r;
    try {
      r = await fetch("https://api.dexscreener.com/tokens/v1/" + chain + "/" + batch.join(","),
        { headers: { "user-agent": "ActNow-Radar/1.0", accept: "application/json" },
          signal: AbortSignal.timeout(8000) });
    } catch (e) { if (stats) stats.dexErr = String(e && e.message || e); continue; }
    if (!r.ok) { if (stats) stats.dexErr = "dex_http_" + r.status; continue; }
    const data = await r.json().catch(() => null);
    (Array.isArray(data) ? data : []).forEach((p) => {
      if (!p.baseToken || !p.baseToken.address) return;
      const cur = out.get(p.baseToken.address);
      const liq = (p.liquidity && p.liquidity.usd) || 0;
      if (!cur || liq > cur._liq) out.set(p.baseToken.address, Object.assign({}, p, { _liq: liq }));
    });
  }
  // 备用端点:批量 tokens/v1 在 CF 出口 429 时 prices=0,samples 不增长
  // (2026-12-28 11:32轮 savedAt 心跳但 FCR samples 停4)。缺价地址逐个
  // 走 latest/dex/tokens(同 pairs 形状),上限12防子请求爆炸。
  const missing = addrs.filter((a) => !out.has(a)).slice(0, 12);
  for (const addr of missing) {
    try {
      const r = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + addr,
        { headers: { "user-agent": "ActNow-Radar/1.0", accept: "application/json" },
          signal: AbortSignal.timeout(6000) });
      if (!r.ok) { if (stats) stats.dexErr = "dex_fallback_http_" + r.status; continue; }
      const data = await r.json().catch(() => null);
      (data && Array.isArray(data.pairs) ? data.pairs : []).forEach((pp) => {
        if (!pp.baseToken || pp.baseToken.address !== addr) return;
        const cur = out.get(addr);
        const liq = (pp.liquidity && pp.liquidity.usd) || 0;
        if (!cur || liq > cur._liq) out.set(addr, Object.assign({}, pp, { _liq: liq }));
      });
      if (stats && out.has(addr)) stats.fallbackHit = (stats.fallbackHit || 0) + 1;
    } catch (e) { if (stats) stats.dexErr = String(e && e.message || e); }
  }
  const res = new Map();
  out.forEach((p, addr) => {
    const liq = p.liquidity && typeof p.liquidity.usd === "number" ? p.liquidity.usd : null;
    const volH1 = p.volume && typeof p.volume.h1 === "number" ? p.volume.h1 : 0;
    const tx = (p.txns && p.txns.h1) || { buys: 0, sells: 0 };
    const ageMs = p.pairCreatedAt ? Date.now() - p.pairCreatedAt : null;
    const chH1 = p.priceChange && typeof p.priceChange.h1 === "number" ? p.priceChange.h1 : null;
    const chH24 = p.priceChange && typeof p.priceChange.h24 === "number" ? p.priceChange.h24 : null;
    const chase = (chH24 != null && chH24 >= 200) ||
      (ageMs != null && ageMs < 3600000 && chH1 != null && chH1 >= 50);
    const chM5 = p.priceChange && typeof p.priceChange.m5 === "number" ? p.priceChange.m5 : null;
    const rugRisk = (chM5 != null && chM5 <= -50) || (chH1 != null && chH1 <= -70) ||
      (ageMs != null && ageMs < 600000) ||
      (tx.sells >= 30 && tx.sells >= tx.buys * 3 && chH1 != null && chH1 < 0);
    const mcap = p.marketCap != null ? p.marketCap : (p.fdv != null ? p.fdv : null);
    const anomaly = mcap != null && liq > 0 && mcap / liq > 100;
    const priceUsd = p.priceUsd != null && isFinite(Number(p.priceUsd)) ? Number(p.priceUsd) : null;
    let grade = null;
    if (priceUsd > 0 && liq >= 30000 && volH1 >= 10000 && !chase && !anomaly && !rugRisk)
      grade = liq >= 100000 && ageMs != null && ageMs >= 3600000 &&
        volH1 >= 20000 && tx.buys > tx.sells ? "A" : "B";
    res.set(addr, { priceUsd, grade, symbol: p.baseToken.symbol || "?",
      liquidityUsd: liq, pairAddress: p.pairAddress || null });
  });
  return res;
}

/* 定时采样入口（hub-ingest 每 15 分钟 cron 搭车调用 + 前端 POST 共用）：
   claimed 为本轮 A/B 候选声明（可空）；未到期记录一律按 Dex 主池价采样，
   与信号是否还在队列无关，保证 1/6/24h 样本持续回写不只写触发一次。 */
export async function syncOpenOutcomes(claimedIn, env, waitUntil, opts) {
  const claimed = (Array.isArray(claimedIn) ? claimedIn : [])
    .filter((x) => x && CHAINS.includes(x.chain) && outcomeKey(x.chain, x.address) &&
      (x.grade === "A" || x.grade === "B")).slice(0, 40);
  // 采样对象 = 本轮 A/B 候选 + 未到期记录（上限合计 60，按链分组查 Dex）
  let open = [];
  try {
    const snap = await readOutcomeSnapshot(env);
    open = Object.values(snap.records)
      .filter((r) => Date.now() - r.triggeredAt < 24 * 3600000)
      .map((r) => ({ chain: r.chain, address: r.address }));
  } catch (e) { /* 快照读失败 syncOutcomes 会如实回 ok:false */ }
  const wanted = new Map();
  claimed.concat(open).forEach((x) => {
    const k = outcomeKey(x.chain, x.address);
    if (k && wanted.size < 60) wanted.set(k, x);
  });
  const byChain = {};
  wanted.forEach((x) => { (byChain[x.chain] = byChain[x.chain] || []).push(x.address); });
  const claimedByKey = new Map(claimed.map((x) =>
    [outcomeKey(x.chain, x.address), x]));
  const triggers = [], prices = [];
  const dexStats = { dexErr: null, fallbackHit: 0 };
  for (const chain of Object.keys(byChain)) {
    const pools = await dexMainPools(chain, byChain[chain], dexStats);
    byChain[chain].forEach((addr) => {
      const p = pools.get(addr);
      if (!p || p.priceUsd == null || !(p.priceUsd >= 0)) return;
      prices.push({ chain, address: addr, priceUsd: p.priceUsd,
        liquidityUsd: p.liquidityUsd });
      if (p.grade) triggers.push({ chain, address: addr, symbol: p.symbol,
        pairAddress: p.pairAddress, grade: p.grade, priceUsd: p.priceUsd,
        liquidityUsd: p.liquidityUsd,
        promoted: !!(claimedByKey.get(outcomeKey(chain, addr)) || {}).promoted });
    });
  }
  const res = await syncOutcomes(triggers, prices, { env, waitUntil, force: !!(opts && opts.force) });
  return { ok: res.ok, added: res.added, skipped: !!res.skipped,
    claimed: claimed.length,
    verified: triggers.length, sampled: prices.length,
    wanted: wanted.size, fetched: prices.length, prices: prices.length,
    dexErr: dexStats.dexErr, fallbackHit: dexStats.fallbackHit,
    source: res.source || null, stale: !!res.stale, degraded: !!res.degraded,
    savedAt: res.savedAt ? new Date(res.savedAt).toISOString() : null,
    snapshotAgeSec: res.snapshotAgeSec ?? null,
    error: res.error || null, summary: res.summary };
}

// Cache API镜像末级兜底:GET/POST成功把summary(含paperLedger)镜像进
// colo缓存;Supabase+kvdb双不可达时回stale镜像并明示cachedAt+error,
// 不编新命中率。镜像最长沿用6h,超期如实ok:false。
export const OUTCOMES_MIRROR_MAX_MS = 6 * 3600000;
const MIRROR_KEY = () => new Request("https://actnow-cache.local/radar-dogs-outcomes-summary");
function mirrorCache() { try { return caches.default; } catch (e) { return null; } }
async function mirrorPut(context, body) {
  const cache = mirrorCache(); if (!cache || !body || !body.summary) return;
  const resp = new Response(JSON.stringify(body), { headers: {
    "content-type": "application/json; charset=utf-8",
    "x-cached-at": String(Date.now()) } });
  const put = cache.put(MIRROR_KEY(), resp).catch(() => {});
  if (context && context.waitUntil) context.waitUntil(put); else await put;
}
async function mirrorGet() {
  const cache = mirrorCache(); if (!cache) return null;
  try {
    const hit = await cache.match(MIRROR_KEY()); if (!hit) return null;
    const at = Number(hit.headers.get("x-cached-at") || 0);
    if (!at || Date.now() - at > OUTCOMES_MIRROR_MAX_MS) return null;
    const body = await hit.clone().json().catch(() => null);
    return body && body.summary ? { body, at } : null;
  } catch (e) { return null; }
}

export async function onRequest(context) {
  const env = context.env || {};
  const waitUntil = context.waitUntil ? context.waitUntil.bind(context) : null;
  if (context.request.method === "GET") {
    try {
      const snap = await readOutcomeSnapshot(env);
      const body = { ok: true, source: snap.source,
        stale: snap.stale, degraded: snap.degraded,
        savedAt: snap.savedAt ? new Date(snap.savedAt).toISOString() : null,
        snapshotAgeSec: snap.snapshotAgeSec, error: snap.error,
        note: snap.stale
          ? "快照stale(保存时间见savedAt/降级兜底),非实时结算"
          : "Supabase快照为主、kvdb兜底;采样轮次口径见summary.note",
        summary: summarizeOutcomes(snap.records) };
      await mirrorPut(context, body);
      return json(body);
    } catch (e) {
      const err = String((e && e.message) || e);
      const mirror = await mirrorGet();
      if (mirror) return json({ ok: true, degraded: true, stale: true,
        source: "cache-mirror radar-dogs-outcomes-summary",
        cachedAt: new Date(mirror.at).toISOString(),
        savedAt: mirror.body.savedAt || null, error: err,
        note: "Supabase+kvdb限流/不可达,显示Cache镜像stale summary(含paperLedger),非实时结算",
        summary: mirror.body.summary });
      return json({ ok: false, stale: true, degraded: true,
        error: err, summary: null });
    }
  }
  if (context.request.method !== "POST")
    return json({ ok: false, error: "method-not-allowed" }, 405);
  let raw = null;
  try { raw = await context.request.json(); } catch (e) { /* 非 JSON 按空处理 */ }
  const res = await syncOpenOutcomes(
    raw && Array.isArray(raw.signals) ? raw.signals : [], env, waitUntil);
  if (res.summary) await mirrorPut(context,
    { ok: res.ok, source: res.source, savedAt: res.savedAt, summary: res.summary });
  return json(res);
}
