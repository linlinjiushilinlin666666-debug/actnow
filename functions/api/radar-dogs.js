// AI 机会雷达 · 打狗信号（只读，站内兜底；前端优先浏览器直连）
// 数据源：DexScreener 公开 API（免钥）token-profiles/latest + token-boosts/latest
// 给出最新代币地址，再 tokens/v1/{chain}/{addrs}（15/批、失败重试2次）取
// 价格/流动性/成交量；GeckoTerminal new_pools 四链新池流补齐（单链失败不拖垮其他链）。
// 分级口径（与前端 radarGradeDog 完全一致，2026-12-25 加严；单源最高 A，
// S 需 ≥2 独立来源共振，本接口永不给 S）：
//   流动性不足（<$30k 含缺失）/ 成交量不足·防假流动性（1h 量 <$10k）/ 双低才标
//   「薄池双低」→ C，只记录不进 A/B 推荐位（阈值不变，只拆理由标签）
//   推广位 promoted（sources 含 DexScreener Boost）：卡面标「付费推广」，排序降权
//   （自然队列含 C 之后），不作自然信号背书、不进首屏 A/B。
//   追高（24h ≥ +200%，或池龄 <1h 且 1h ≥ +50%）→ 标「追高风险·短期急涨」，
//     降 C 只记录、不进首屏 A/B，不预测回落
//   A：流动性 ≥ $50k 且 1h 量 ≥ $20k 且买>卖，且无高危标签
//     （高危=池龄<1h 或流动性<$100k，故 A 实际须流动性≥$100k、池龄≥1h）
//   B：其余通过薄池/追高过滤者（观察池）
// 风险标签独立于等级：流动性 < $100k 或池龄 < 1h → 高危；< $300k → 中；其余低。
// 持有人无源标 null 待接入，不作正面信号；<100 标 watch。
// 回传 sourcesStatus / chainStatus（每源/每链 ok、HTTP、条目数、错误、抓取时间），
// 缓存兜底标 stale/cachedAt 不与新数据混排。绝不输出合并分数（无「机会分」）。

import { annotateFirstSeen, saveDogsSnapshot, readDogsSnapshot } from "./_radar-firstseen-lib.js";
import { trackDogOutcomes } from "./_radar-dogs-outcomes-lib.js";

const CHAINS = ["solana", "bsc", "base", "ethereum"];
const GT_NET = { solana: "solana", bsc: "bsc", base: "base", ethereum: "eth" };
const UA = { "user-agent": "ActNow-Radar/1.0", accept: "application/json" };
// 2026-12-28 429攻坚:CF出口共享限流+Cache API按colo不共享,成功缓存180s->600s降频;
// 全源失败写120s负缓存,窗口内不再打上游(回stale/降级),防429自我维持。
export const DOGS_CACHE_TTL_MS = 600000;
export const DOGS_NEG_TTL_MS = 120000;

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

// 带状态回传的抓取：失败重试 retries 次（429/503/网络错），最终结果含 HTTP 与错误，
// 供 sourcesStatus/chainStatus 如实展示，不把失败伪装成空数据。
async function fetchJsonStatus(url, retries, headers) {
  let last = { ok: false, status: null, data: null, error: "unknown" };
  for (let i = 0; i <= (retries || 0); i++) {
    try {
      const r = await fetch(url, { headers: headers || UA });
      if (r.ok) return { ok: true, status: r.status, data: await r.json(), error: null };
      last = { ok: false, status: r.status, data: null,
        error: "http " + r.status + (r.status === 429 ? "（限流）" : "") };
      if (r.status !== 503) break; // 429不重试:重试延长限流(2026-12-28攻坚)
    } catch (e) {
      last = { ok: false, status: null, data: null, error: String((e && e.message) || e) };
    }
    if (i < (retries || 0)) await new Promise((res) => setTimeout(res, 2000 * (i + 1) + Math.random() * 500));
  }
  return last;
}

function gradeSignal(p, opts) {
  const liq = p.liquidity && typeof p.liquidity.usd === "number" ? p.liquidity.usd : null;
  const volH1 = p.volume && typeof p.volume.h1 === "number" ? p.volume.h1 : 0;
  const txH1 = (p.txns && p.txns.h1) || { buys: 0, sells: 0 };
  const ageMs = p.pairCreatedAt ? Date.now() - p.pairCreatedAt : null;
  const changeH1 = p.priceChange && typeof p.priceChange.h1 === "number" ? p.priceChange.h1 : null;
  const changeH24 = p.priceChange && typeof p.priceChange.h24 === "number" ? p.priceChange.h24 : null;
  const chase = (changeH24 != null && changeH24 >= 200) ||
    (ageMs != null && ageMs < 3600000 && changeH1 != null && changeH1 >= 50);
  const liqLow = liq == null || liq < 30000;
  const volLow = volH1 < 10000;
  const thin = liqLow || volLow;
  const thinLabel = !thin ? null : liqLow && volLow ? "薄池双低" : liqLow ? "流动性不足" : "成交量不足·防假流动性";
  const highRisk = liq == null || liq < 100000 || ageMs == null || ageMs < 3600000;
  // FCR 2026-12-28 复核:GT单池新池 reserve/涨幅是池内口径,非代币主池口径
  // (GT池Fod6 liq$367k/change+0.4% vs Dex主池AYxn liq$29.9k/+18660%),
  // 单源新池(<1h)未跨源复核不得进A/B;市值/流动性>100x 数据异常同样降C。
  const mcap = p.marketCap != null ? p.marketCap : (p.fdv != null ? p.fdv : null);
  const anomaly = mcap != null && liq > 0 && mcap / liq > 100;
  const unverified = !!(opts && opts.gtNewPool) && (ageMs == null || ageMs < 3600000);
  // RUSHPAD -100%复盘(2026-12-28):价归零/短时崩盘(疑似撤池流动性骤降)/
  // 池龄<10分钟/卖单洪流一律降C只记录;只加严过滤,不降A/B硬门槛。
  const changeM5 = p.priceChange && typeof p.priceChange.m5 === "number" ? p.priceChange.m5 : null;
  const priceZero = p.priceUsd != null && !(Number(p.priceUsd) > 0);
  const crash = priceZero || (changeM5 != null && changeM5 <= -50) ||
    (changeH1 != null && changeH1 <= -70);
  const tooNew = ageMs != null && ageMs < 600000;
  const sellFlood = txH1.sells >= 30 && txH1.sells >= txH1.buys * 3 &&
    changeH1 != null && changeH1 < 0;
  const drawdownRisk = changeH1 != null && changeH1 <= -50 && !crash;
  const trueRug = crash || sellFlood;
  const rugRisk = trueRug;
  const newPoolWatch = tooNew && !trueRug && !drawdownRisk;
  const recheckAt = newPoolWatch && p.pairCreatedAt ? p.pairCreatedAt + 600000 : null;
  const rugLabel = priceZero ? "价归零" : crash ? "短时崩盘·疑似撤池/流动性骤降"
    : sellFlood ? "卖单洪流" : drawdownRisk ? "1h大跌≤-50%·回撤风险"
    : newPoolWatch ? "池龄<10分钟·新池观察" : null;
  const reasons = [];
  let grade;
  const bRelaxed = thin && !trueRug && !drawdownRisk && !tooNew && !chase &&
    !anomaly && !unverified && liq != null &&
    ((liq >= 20000 && volH1 >= 10000) || (liq >= 30000 && volH1 >= 5000)) &&
    txH1.buys >= txH1.sells * 0.5;
  if (newPoolWatch) {
    grade = "C";
    reasons.push("新池观察（池龄<10分钟）：不判崩盘/撤池，进10分钟复核队列，复核时刻 " +
      new Date(recheckAt).toISOString() + " 后按当时流动性/量/涨跌自动重评，只记录不进 A/B");
  } else if (drawdownRisk && !rugRisk) {
    grade = "C";
    reasons.push("短时大跌·回撤风险（1h " + changeH1.toFixed(0) + "%）：流动性/量达标也不进 A/B，待回撤企稳复核，不预测反弹");
  } else if (bRelaxed) {
    grade = "B";
    reasons.push("B观察（跨源放宽口径：流动性 $" + Math.round(liq) + " / 1h量 $" + Math.round(volH1) +
      "，无真撤池/卖单洪流/追高，池龄≥10分钟；标准门为流动性≥$30k且1h量≥$10k）");
  } else if (rugRisk) {
    grade = "C";
    reasons.push("崩盘/撤池风险（" + rugLabel + "）：只记录不进 A/B，待价格/流动性/池龄复核稳定后再评，不预测反弹");
  } else if (thin) {
    grade = "C";
    reasons.push(thinLabel + "（流动性 " + (liq == null ? "待接入" : "$" + Math.round(liq)) +
      (liqLow ? "，未达 $30k" : "，已达 $30k") + " / 1h量 $" + Math.round(volH1) +
      (volLow ? "，未达 $10k" : "，已达 $10k") + "），只记录不进 A/B 推荐位");
  } else if (anomaly || unverified) {
    grade = "C";
    reasons.push((anomaly ? "数据异常·市值/流动性>" + "100x（" + Math.round(mcap / liq) + "x）" : "单源新池未跨源复核") +
      "：池内流动性/涨幅口径不可复核，待 DexScreener 同代币主池复核（地址/流动性≥$30k/1h量≥$10k/不追高）后才可进 A/B，只记录");
  } else if (chase) {
    grade = "C";
    reasons.push("追高风险·短期急涨（" +
      (changeH24 != null && changeH24 >= 200 ? "24h " + changeH24.toFixed(0) + "%" : "池龄<1h 且 1h " + (changeH1 || 0).toFixed(0) + "%") +
      "），不进首屏 A/B，只记录观察，不预测回落");
  } else if (liq >= 50000 && volH1 >= 20000 && txH1.buys > txH1.sells && !highRisk) {
    grade = "A";
    reasons.push("单源异动：流动性≥$100k（无高危）、1h 量≥$20k、买单占优、池龄≥1h（S 需多源共振，本源最高 A）");
  } else {
    grade = "B";
    const miss = [];
    if (liq < 100000) miss.push("流动性<$100k 带高危标签");
    if (ageMs == null) miss.push("池龄待接入");
    else if (ageMs < 3600000) miss.push("池龄<1h 带高危标签");
    if (volH1 < 20000) miss.push("1h量<$20k");
    if (txH1.buys <= txH1.sells) miss.push("买单未占优");
    reasons.push("通过薄池/追高过滤，未达 A：" + (miss.join(" · ") || "—") + "，进观察池");
  }
  if (chase && thin) reasons.push("追高风险·短期急涨（同上口径），不进首屏 A/B");
  let risk = "低";
  if (liq == null || liq < 100000 || (ageMs != null && ageMs < 3600000)) risk = "高危";
  else if (liq < 300000) risk = "中";
  // 观察池接近达标（不降 A/B 硬门槛、等级不变）：五门逐条标差哪条。
  // B 硬门=流动性≥$30k/1h量≥$10k/不追高/跨源复核；无高危是 A 门
  // （B 本就允许高危观察，故不计入 B 差项，避免流动性<30k 与高危重复计数）。
  // near=C 且只差一条 B 门，且量/流动性已达阈值 50%（追高/未复核差项本身即接近）。
  const gates = [
    { key: "liquidity", ok: !liqLow, label: "流动性≥$30k", current: liq, threshold: 30000 },
    { key: "volume", ok: !volLow, label: "1h量≥$10k", current: volH1, threshold: 10000 },
    { key: "noChase", ok: !chase, label: "不追高" },
    { key: "noRug", ok: !trueRug && !drawdownRisk && !newPoolWatch, label: newPoolWatch ? "新池观察·待10分钟复核" : "无真崩盘/撤池/卖单洪流/1h大跌" },
    { key: "noHighRisk", ok: !highRisk, label: "无高危（流动性≥$100k且池龄≥1h）" },
    { key: "crossSource", ok: !anomaly && !unverified,
      label: anomaly && opts && opts.crossVerified ? "市值/流动性>100x需人工复核（已Dex主池复核）"
        : anomaly ? "跨源复核（数据异常·市值/流动性>100x）" : "跨源复核（Dex主池）" },
  ];
  const missing = gates.filter((x) => !x.ok);
  const bMissing = missing.filter((x) => x.key !== "noHighRisk");
  const near = grade === "C" && (newPoolWatch ? bMissing.length <= 2 : bMissing.length === 1) &&
    (bMissing[0].key === "liquidity" ? liq != null && liq >= 15000
      : bMissing[0].key === "volume" ? volH1 >= 5000 : true);
  const nearLabel = !near ? null : "观察池·接近达标 差" + (
    bMissing[0].key === "liquidity" ? "流动性（$" + Math.round(liq) + "/$30k）"
    : bMissing[0].key === "volume" ? "1h量（$" + Math.round(volH1) + "/$10k）"
    : bMissing[0].key === "noChase" ? "不追高（等急涨窗口过去再复核）"
    : newPoolWatch ? "10分钟复核（复核时刻后自动重评）"
    : bMissing[0].key === "noRug" ? "无真崩盘/撤池/大跌（等价格/流动性稳定再复核）"
    : anomaly && opts && opts.crossVerified ? "市值/流动性>100x需人工复核（已Dex主池复核）"
    : anomaly ? "跨源复核（数据异常·市值/流动性>100x，待Dex主池值）" : "跨源复核（待Dex主池值）");
  const watch = { gates, missing: missing.map((x) => x.label),
    bMissing: bMissing.map((x) => x.key), near, nearLabel };
  const primaryReason = newPoolWatch ? "新池观察·待10分钟复核" : rugRisk ? "崩盘/撤池风险"
    : drawdownRisk ? "短时大跌·回撤风险" : bRelaxed ? "B观察·跨源放宽" : thin ? thinLabel : anomaly ? "数据异常·待复核"
    : unverified ? "单源新池未跨源复核" : chase ? "追高" : grade === "A" ? "A达标" : "B观察";
  const metricsMasked = !!(opts && opts.gtNewPool) && (anomaly || unverified);
  return { grade, risk, reasons, liq, volH1, ageMs, chase, thin, thinLabel, liqLow, volLow,
    anomaly, unverified, highRisk, watch, primaryReason, metricsMasked,
    rugRisk, trueRug, crash, tooNew, sellFlood, rugLabel, newPoolWatch, recheckAt,
    drawdownRisk, bRelaxed };
}

const num = (v) => (v != null && isFinite(Number(v)) ? Number(v) : null);

// 漏斗审计：raw 原始拉取 → independent 去重后新鲜独立机会 → returned 返回队列。
// primaryReasons 为主拦截原因（互斥、合计=independent）；interceptions 为
// 各拦截条件命中数（可重叠，如追高+薄池双计），两口径分开不混。
function dogsFunnel(signals, rawCount, returnedCount) {
  const fresh = (signals || []).filter((x) => !x.stale);
  const grades = { A: 0, B: 0, C: 0 };
  const primaryReasons = {};
  const interceptions = { liquidityLow: 0, liquidityMissing: 0, volumeLow: 0,
    thinDoubleLow: 0, chase: 0, rugRisk: 0, trueRug: 0, newPoolWatch: 0, drawdownRisk: 0,
    bRelaxed: 0, anomalyOrUnverified: 0, metricsMasked: 0,
    promoted: 0, highRisk: 0 };
  let nearWatch = 0, blockedFromAB = 0;
  fresh.forEach((x) => {
    if (grades[x.grade] != null) grades[x.grade]++;
    const pr = x.primaryReason || (x.thinLabel || (x.chase ? "追高" : x.grade === "A" ? "A达标" : "B观察"));
    primaryReasons[pr] = (primaryReasons[pr] || 0) + 1;
    if (x.liquidityUsd == null && !x.metricsMasked) interceptions.liquidityMissing++;
    if (x.liqLow || x.thinLabel === "流动性不足" || x.thinLabel === "薄池双低") interceptions.liquidityLow++;
    if (x.volLow || x.thinLabel === "成交量不足·防假流动性" || x.thinLabel === "薄池双低") interceptions.volumeLow++;
    if (x.thinLabel === "薄池双低") interceptions.thinDoubleLow++;
    if (x.chase) interceptions.chase++;
    if (x.rugRisk || x.primaryReason === "崩盘/撤池风险") interceptions.rugRisk++;
    if (x.trueRug || x.rugRisk) interceptions.trueRug++;
    if (x.newPoolWatch || x.primaryReason === "新池观察·待10分钟复核") interceptions.newPoolWatch++;
    if (x.drawdownRisk) interceptions.drawdownRisk++;
    if (x.bRelaxed) interceptions.bRelaxed++;
    if (x.anomaly || x.unverified) interceptions.anomalyOrUnverified++;
    if (x.metricsMasked) interceptions.metricsMasked++;
    if (x.promoted) interceptions.promoted++;
    if (x.risk === "高危") interceptions.highRisk++;
    if (x.watch && x.watch.near && !x.promoted) nearWatch++;
    if (x.grade === "C" || x.promoted) blockedFromAB++;
  });
  return { raw: rawCount != null ? rawCount : null, independent: fresh.length,
    returned: returnedCount != null ? returnedCount : (signals || []).length,
    stale: (signals || []).length - fresh.length, grades, primaryReasons,
    interceptions, nearWatch, blockedFromAB,
    note: "primaryReasons互斥合计=independent；interceptions可重叠。接近达标只标注差哪条，不降A/B硬门槛、等级不变。" };
}

// GT 单池未跨源复核/数据异常：大数隐藏（流动性/市值/量/涨跌/价一律置空标
// 待复核），不拿池内口径冒充主池值；查到 Dex 主池则整卡换主池值（见 GT 段）。
function maskUnverifiedMetrics(signal) {
  signal.metricsMasked = true;
  signal.metricsNote = "单池大数待复核·已隐藏（GT池内口径不可复核，待DexScreener同代币主池值）";
  signal.priceUsd = null; signal.liquidityUsd = null; signal.marketCap = null;
  signal.volumeH1 = null; signal.volumeH24 = null;
  signal.changeH1 = null; signal.changeH24 = null; signal.changeM5 = null;
  signal.buysH1 = null; signal.sellsH1 = null; signal.buysH24 = null; signal.sellsH24 = null;
  return signal;
}

// Dex 主池信号构造（profiles/boosts 队列与 GT 跨源复核共用同一口径）
function dexDogSignal(chain, p, meta, fetchedAt, extraSources, opts) {
  const g = gradeSignal(p, opts);
  const sources = Array.from((meta && meta.sources) || []).concat(extraSources || []);
  return {
    chain, address: p.baseToken.address,
    symbol: p.baseToken.symbol || "?", name: p.baseToken.name || "",
    icon: (p.info && p.info.imageUrl) || (meta && meta.icon) || null,
    socials: [].concat(
      ((p.info && p.info.websites) || []).map((w) => ["官网", w.url || w]),
      ((p.info && p.info.socials) || []).map((x) => [x.type === "twitter" ? "X" : x.type === "telegram" ? "Telegram" : x.type, x.url]),
      ((meta && meta.links) || []).map((l) => [l.type === "twitter" ? "X" : l.type === "telegram" ? "Telegram" : l.type === "website" ? "官网" : l.type, l.url])),
    priceUsd: num(p.priceUsd),
    priceSource: "DexScreener 单池（pairAddress）",
    liquidityUsd: g.liq,
    marketCap: p.marketCap != null ? p.marketCap : (p.fdv != null ? p.fdv : null),
    volumeH1: g.volH1,
    volumeH24: p.volume && typeof p.volume.h24 === "number" ? p.volume.h24 : null,
    changeH1: p.priceChange && typeof p.priceChange.h1 === "number" ? p.priceChange.h1 : null,
    changeM5: p.priceChange && typeof p.priceChange.m5 === "number" ? p.priceChange.m5 : null,
    changeH24: p.priceChange && typeof p.priceChange.h24 === "number" ? p.priceChange.h24 : null,
    buysH24: p.txns && p.txns.h24 ? p.txns.h24.buys : null,
    sellsH24: p.txns && p.txns.h24 ? p.txns.h24.sells : null,
    buysH1: p.txns && p.txns.h1 ? p.txns.h1.buys : null,
    sellsH1: p.txns && p.txns.h1 ? p.txns.h1.sells : null,
    pairCreatedAt: p.pairCreatedAt || null,
    dexId: p.dexId || null, pairAddress: p.pairAddress || null, url: p.url || null,
    holdersCount: null,
    holdersNote: "持有人数据待接入（新池/无源）",
    chase: g.chase, rugRisk: g.rugRisk, trueRug: g.trueRug, rugLabel: g.rugLabel,
    newPoolWatch: g.newPoolWatch, recheckAt: g.recheckAt, drawdownRisk: g.drawdownRisk, bRelaxed: g.bRelaxed,
    thinPool: g.thin, thinLabel: g.thinLabel, fetchedAt, stale: false,
    liqLow: g.liqLow, volLow: g.volLow, anomaly: g.anomaly, unverified: g.unverified,
    watch: g.watch, primaryReason: g.primaryReason, metricsMasked: false,
    promoted: sources.some((x) => /Boost/.test(x)),
    sources, grade: g.grade, risk: g.risk, reasons: g.reasons,
  };
}

export async function onRequest(context) {
  // Cache API 兜底（对齐 deals.js）：不可用时 cache=null，跳过缓存读写，不抛错。
  let cache = null;
  try { cache = caches.default; } catch (e) { /* 本地测试无 Cache API */ }
  const cacheKey = new Request("https://actnow-cache.local/radar-dogs");
  let hit = null;
  if (cache) { try { hit = await cache.match(cacheKey); } catch (e) { hit = null; } }
  let prevBody = null, prevCachedAt = 0;
  if (hit) {
    prevCachedAt = Number(hit.headers.get("x-cached-at") || 0);
    prevBody = await hit.clone().json().catch(() => null);
    if (prevBody && Date.now() - prevCachedAt < DOGS_CACHE_TTL_MS) {
      // 快路径直接返回旧 body（其 chainStatus 已带 count）；只按截断后队列
      // 在旧 chainStatus 上重算 count 对齐，不引用下方尚未声明的 chainStatus（TDZ）。
      prevBody.cached = true; prevBody.cachedAt = new Date(prevCachedAt).toISOString();
      prevBody.signals = (prevBody.signals || []).slice(0, 80);
      (prevBody.chainStatus || []).forEach((cs) => {
        cs.count = prevBody.signals.filter((x) => x.chain === cs.chain).length;
      });
      return json(prevBody);
    }
  }
  const negKey = new Request("https://actnow-cache.local/radar-dogs-neg");
  if (cache) {
    try {
      const neg = await cache.match(negKey);
      const negAt = neg ? Number(neg.headers.get("x-neg-at") || 0) : 0;
      if (negAt && Date.now() - negAt < DOGS_NEG_TTL_MS) {
        const retryAfterSec = Math.ceil((DOGS_NEG_TTL_MS - (Date.now() - negAt)) / 1000);
        if (prevBody && Date.now() - prevCachedAt <= 3600000) {
          prevBody.stale = true; prevBody.negativeCache = true; prevBody.retryAfterSec = retryAfterSec;
          prevBody.cachedAt = new Date(prevCachedAt).toISOString();
          (prevBody.signals || []).forEach((x) => (x.stale = true));
          prevBody.signals = (prevBody.signals || []).slice(0, 80);
          prevBody.note = (prevBody.note || "") + "（上游限流负缓存中，显示缓存信号标stale，" + retryAfterSec + "s后重试上游）";
          return json(prevBody);
        }
        return json({ ok: false, degraded: true, negativeCache: true, retryAfterSec,
          error: "upstream-rate-limited-negative-cache", signals: [],
          fetchedAt: new Date().toISOString() }, 200);
      }
    } catch (e) { /* 负缓存读失败不阻断正常抓取 */ }
  }
  const bjHm = (ms) => { const d = new Date(ms + 8 * 3600 * 1000), p = (x) => String(x).padStart(2, "0");
    return p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()); };
  const fetchedAt = new Date().toISOString();
  const sourcesStatus = [];
  const chainStatus = CHAINS.map((chain) => ({ chain, ok: false, source: "", count: 0, error: null, fetchedAt }));
  const csOf = (chain) => chainStatus.find((x) => x.chain === chain);
  const failedChains = new Set(); let gtRawCount = 0;
  try {
    const [profR, boostR] = await Promise.all([
      fetchJsonStatus("https://api.dexscreener.com/token-profiles/latest/v1", 1),
      fetchJsonStatus("https://api.dexscreener.com/token-boosts/latest/v1", 1),
    ]);
    const profiles = profR.ok && Array.isArray(profR.data) ? profR.data : [];
    const boosts = boostR.ok && Array.isArray(boostR.data) ? boostR.data : [];
    sourcesStatus.push(
      { source: "DexScreener token-profiles", ok: profR.ok, status: profR.status, count: profiles.length, error: profR.error, fetchedAt },
      { source: "DexScreener token-boosts", ok: boostR.ok, status: boostR.status, count: boosts.length, error: boostR.error, fetchedAt });
    const byChain = {}; CHAINS.forEach((c) => (byChain[c] = new Map()));
    const add = (item, source) => {
      if (!item || !CHAINS.includes(item.chainId) || !item.tokenAddress) return;
      const m = byChain[item.chainId];
      if (!m.has(item.tokenAddress)) m.set(item.tokenAddress, { sources: new Set(), icon: item.icon || null, links: item.links || [] });
      m.get(item.tokenAddress).sources.add(source);
    };
    profiles.forEach((x) => add(x, "DexScreener 最新代币资料"));
    boosts.forEach((x) => add(x, "DexScreener Boost 推广位（付费曝光，非信号背书）"));

    const signals = [];
    // 按链独立容错 + tokens/v1 拆 30/批(官方上限)、单批失败重试 2 次(429不重试)
    for (const chain of CHAINS) {
      const cs = csOf(chain);
      const addrs = Array.from(byChain[chain].keys()).slice(0, 30);
      const best = new Map();
      const batchErrors = [];
      for (let i = 0; i < addrs.length; i += 30) {
        const batch = addrs.slice(i, i + 30);
        const r = await fetchJsonStatus(
          "https://api.dexscreener.com/tokens/v1/" + chain + "/" + batch.join(","), 2);
        if (!r.ok) { batchErrors.push(r.error); continue; }
        (Array.isArray(r.data) ? r.data : []).forEach((p) => {
          if (!p.baseToken || !p.baseToken.address) return;
          const cur = best.get(p.baseToken.address); // 同地址多池只取流动性最高池
          const liq = (p.liquidity && p.liquidity.usd) || 0;
          if (!cur || liq > ((cur.liquidity && cur.liquidity.usd) || 0)) best.set(p.baseToken.address, p);
        });
      }
      if (addrs.length) {
        cs.source = "DexScreener tokens/v1";
        cs.ok = batchErrors.length === 0;
        cs.error = batchErrors.length ? batchErrors.join("；") : null;
        if (batchErrors.length) failedChains.add(chain);
      } else if (!profR.ok && !boostR.ok) {
        // profiles/boosts 双失败时本链无地址不是「无新币」，是源失败，进兜底
        failedChains.add(chain);
      }
      best.forEach((p, addr) => {
        signals.push(dexDogSignal(chain, p,
          byChain[chain].get(addr) || { sources: new Set(), icon: null, links: [] }, fetchedAt));
      });
      cs.count = signals.filter((s) => s.chain === chain).length;
      if (!addrs.length) { cs.ok = profR.ok || boostR.ok; cs.source = "DexScreener（本链本轮无新地址）"; }
    }

    // GeckoTerminal new_pools 全网 1 次调用(2026-12-28攻坚:原四链并行各重试1
    // =8次/轮,GT免费限额30/min总量且与kline/trades/deals共用出口,自我维持429;
    // 全网端点1次按pool id网络前缀分链,失败只记源状态不拖垮Dex信号)
    const seenKey = new Set(signals.map((s) => s.chain + ":" + String(s.address).toLowerCase()));
    const NET_CHAIN = { solana: "solana", bsc: "bsc", base: "base", eth: "ethereum" };
    const gtHead = { "user-agent": "ActNow-Radar/1.0", accept: "application/json;version=20230302" };
    const [gtNewR, gtTrendR] = await Promise.all([
      fetchJsonStatus("https://api.geckoterminal.com/api/v2/networks/new_pools?include=base_token&page=1", 0, gtHead),
      fetchJsonStatus("https://api.geckoterminal.com/api/v2/networks/trending_pools?include=base_token&page=1", 0, gtHead)]);
    let gtR = gtNewR.ok ? gtNewR : gtTrendR;
    let gtLabel = "GeckoTerminal new_pools 新池流";
    sourcesStatus.push(
      { source: "GeckoTerminal new_pools·全网", ok: gtNewR.ok, status: gtNewR.status,
        count: gtNewR.ok && gtNewR.data && Array.isArray(gtNewR.data.data) ? gtNewR.data.data.length : 0,
        error: gtNewR.error, fetchedAt },
      { source: "GeckoTerminal trending_pools·热门池", ok: gtTrendR.ok, status: gtTrendR.status,
        count: gtTrendR.ok && gtTrendR.data && Array.isArray(gtTrendR.data.data) ? gtTrendR.data.data.length : 0,
        error: gtTrendR.error, fetchedAt });
    // trending 常态接入(2026-12-28误杀拆分):热门池跨源复核后才可A/B,
    // 池龄>72h的成熟币不进打狗队列(见候选过滤),不拿老币冒充新信号。
    const gtExtraPools = gtNewR.ok && gtTrendR.ok && gtTrendR.data && Array.isArray(gtTrendR.data.data)
      ? gtTrendR.data.data.map((pool) => ({ pool, label: "GeckoTerminal trending_pools 热门池",
          included: gtTrendR.data.included || [] })) : [];
    const gtPools = (gtR.ok && gtR.data && Array.isArray(gtR.data.data)
      ? gtR.data.data.map((pool) => ({ pool, label: gtLabel, included: gtR.data.included || [] })) : [])
      .concat(gtExtraPools);
    gtRawCount += gtPools.length;
    if (!gtR.ok) {
      CHAINS.forEach((chain) => { const cs = csOf(chain);
        cs.error = [cs.error, "GT new_pools " + gtR.error].filter(Boolean).join("；");
        if (!cs.count) { cs.ok = false; failedChains.add(chain); } });
    } else {
      const gtCandidates = [];
      gtPools.slice(0, 60).forEach(({ pool, label: poolLabel, included }) => {
        const inc = {};
        (included || []).forEach((x) => (inc[x.id] = x.attributes || {}));
        const net = String(pool.id || "").split("_")[0];
        const chain = NET_CHAIN[net]; if (!chain) return;
        const a = pool.attributes || {}, rel = pool.relationships || {};
        const btId = rel.base_token && rel.base_token.data && rel.base_token.data.id;
        const bt = inc[btId] || {};
        const addr = bt.address || (btId ? btId.split("_").slice(1).join("_") : null);
        if (!addr || seenKey.has(chain + ":" + String(addr).toLowerCase())) return;
        const poolAgeMs = a.pool_created_at ? Date.now() - Date.parse(a.pool_created_at) : null;
        if (/trending/.test(poolLabel) && poolAgeMs != null && poolAgeMs > 72 * 3600000) return;
        seenKey.add(chain + ":" + String(addr).toLowerCase());
        const tx = (a.transactions && a.transactions.h1) || {};
        const fakePair = {
          liquidity: { usd: num(a.reserve_in_usd) },
          volume: { h1: num(a.volume_usd && a.volume_usd.h1) || 0 },
          txns: { h1: { buys: tx.buys || 0, sells: tx.sells || 0 } },
          priceChange: {
            h1: num(a.price_change_percentage && a.price_change_percentage.h1),
            h24: num(a.price_change_percentage && a.price_change_percentage.h24),
          },
          pairCreatedAt: a.pool_created_at ? Date.parse(a.pool_created_at) : null,
          marketCap: num(a.market_cap_usd) != null ? num(a.market_cap_usd) : num(a.fdv_usd),
        };
        const g = gradeSignal(fakePair, { gtNewPool: true });
        const cand = {
          chain, address: addr, symbol: bt.symbol || (a.name || "?").split(" / ")[0],
          name: bt.name || "", icon: bt.image_url || null, socials: [],
          priceUsd: num(a.base_token_price_usd), priceSource: "GeckoTerminal 单池（pairAddress）",
          liquidityUsd: g.liq,
          marketCap: num(a.market_cap_usd) != null ? num(a.market_cap_usd) : num(a.fdv_usd),
          volumeH1: g.volH1, volumeH24: num(a.volume_usd && a.volume_usd.h24),
          changeH1: fakePair.priceChange.h1, changeH24: fakePair.priceChange.h24,
          changeM5: num(a.price_change_percentage && a.price_change_percentage.m5),
          buysH1: tx.buys != null ? tx.buys : null, sellsH1: tx.sells != null ? tx.sells : null,
          buysH24: a.transactions && a.transactions.h24 ? a.transactions.h24.buys : null,
          sellsH24: a.transactions && a.transactions.h24 ? a.transactions.h24.sells : null,
          pairCreatedAt: fakePair.pairCreatedAt,
          dexId: rel.dex && rel.dex.data ? rel.dex.data.id : null,
          pairAddress: a.address || null, url: null, fromNewPools: true,
          holdersCount: null, holdersNote: "持有人数据待接入（新池/无源）",
          chase: g.chase, rugRisk: g.rugRisk, trueRug: g.trueRug, rugLabel: g.rugLabel,
    newPoolWatch: g.newPoolWatch, recheckAt: g.recheckAt, drawdownRisk: g.drawdownRisk, bRelaxed: g.bRelaxed, thinPool: g.thin, thinLabel: g.thinLabel, fetchedAt, stale: false,
          liqLow: g.liqLow, volLow: g.volLow, anomaly: g.anomaly, unverified: g.unverified,
          watch: g.watch, primaryReason: g.primaryReason, metricsMasked: g.metricsMasked,
          promoted: false,
          sources: [poolLabel], grade: g.grade, fromTrending: /trending/.test(poolLabel), risk: g.risk, reasons: g.reasons,
        };
        gtCandidates.push(cand);
      });
      // 跨源复核：GT 未复核/异常候选查 Dex 同代币主池，查到整卡换主池值重分级
      // （FCR 大数不再上屏）；查不到/源失败隐藏大数标待复核，等级保持 C。
      const needCheck = gtCandidates.filter((x) => x.metricsMasked || x.fromTrending);
      if (needCheck.length) {
        const byChainCheck = {};
        needCheck.forEach((x) => { (byChainCheck[x.chain] = byChainCheck[x.chain] || []).push(x.address); });
        const dexBest = new Map();
        for (const chain of Object.keys(byChainCheck)) {
          const addrs = byChainCheck[chain].slice(0, 30);
          const r = await fetchJsonStatus(
            "https://api.dexscreener.com/tokens/v1/" + chain + "/" + addrs.join(","), 1);
          sourcesStatus.push({ source: "DexScreener 主池复核·" + chain, ok: r.ok,
            status: r.status, count: r.ok && Array.isArray(r.data) ? r.data.length : 0,
            error: r.error, fetchedAt });
          if (!r.ok) continue;
          (Array.isArray(r.data) ? r.data : []).forEach((pair) => {
            if (!pair.baseToken || !pair.baseToken.address) return;
            const k = chain + ":" + String(pair.baseToken.address).toLowerCase();
            const cur = dexBest.get(k);
            const liq = (pair.liquidity && pair.liquidity.usd) || 0;
            if (!cur || liq > ((cur.liquidity && cur.liquidity.usd) || 0)) dexBest.set(k, pair);
          });
        }
        for (let i = 0; i < gtCandidates.length; i++) {
          const cand = gtCandidates[i];
          if (!cand.metricsMasked && !cand.fromTrending) continue;
          const pair = dexBest.get(cand.chain + ":" + String(cand.address).toLowerCase());
          if (pair) {
            const replaced = dexDogSignal(cand.chain, pair,
              { sources: new Set(cand.sources || [gtLabel]), icon: cand.icon, links: [] },
              fetchedAt, ["DexScreener 主池复核"], { crossVerified: true });
            replaced.fromNewPools = true; replaced.crossVerified = true;
            gtCandidates[i] = replaced;
          } else {
            maskUnverifiedMetrics(cand);
            if (cand.fromTrending) { cand.grade = "C";
              cand.reasons = (cand.reasons || []).concat(
                ["trending备用端点单池未获Dex主池复核，降C只记录不进A/B"]); }
          }
        }
      }
      gtCandidates.forEach((cand) => {
        signals.push(cand);
        const cs = csOf(cand.chain); cs.count++;
        if (!/GT new_pools/.test(cs.source || "")) cs.source = [cs.source, "GT new_pools"].filter(Boolean).join(" + ");
      });
    }

    // 丢链缓存兜底：失败链按链沿用上一轮信号（≤60 分钟），标 stale+cachedAt，
    // 排序沉底不与新数据混排；无缓存/超 60 分钟则如实空缺，chainStatus 记 error。
    CHAINS.forEach((chain) => {
      const cs = csOf(chain);
      // 只对本链源失败的链兜底（Dex 批次/GT/profiles+boosts 双失败均已记
      // failedChains）；本链源正常但本轮 0 条是真实空缺，不拿旧值冒充。
      // 旧版 freshN===0 && 任一源错误 会给正常链也塞 stale，且掩盖真空缺。
      if (!failedChains.has(chain)) return;
      const prev = (prevBody && prevBody.signals) || [];
      const curKeys = new Set(signals.map((s) => s.chain + ":" + String(s.address).toLowerCase()));
      let added = 0;
      prev.filter((s) => s.chain === chain).forEach((s) => {
        const origAt = s.cachedAt ? Date.parse(s.cachedAt) : prevCachedAt;
        if (!origAt || Date.now() - origAt > 3600000) return; // 缓存超约 60 分钟不再沿用
        if (curKeys.has(chain + ":" + String(s.address).toLowerCase()) || added >= 20) return;
        signals.push(Object.assign({}, s, { stale: true,
          cachedAt: new Date(origAt).toISOString(),
          promoted: !!s.promoted || (s.sources || []).some((x) => /Boost/.test(x)) }));
        added++;
      });
      if (added) {
        cs.stale = true; cs.cachedAt = new Date(prevCachedAt).toISOString();
        cs.staleNote = "本轮缺席·沿用缓存 " + bjHm(prevCachedAt) + "（北京时间，stale " + added + " 条沉底）";
      } else if (prev.length && Date.now() - prevCachedAt > 3600000) {
        cs.error = [cs.error, "缓存超 60 分钟不再沿用"].filter(Boolean).join("；");
      }
    });

    if (!signals.length) throw new Error("各源本轮均无信号（" +
      sourcesStatus.filter((x) => !x.ok).map((x) => x.source + " " + x.error).join("；") + "）");

    // 同名聚合：跨地址同 symbol（大小写不敏感）列全，卡面标「同名 N 个地址」
    const bySymbol = new Map();
    signals.forEach((s) => {
      const k = String(s.symbol || "").toLowerCase();
      if (!bySymbol.has(k)) bySymbol.set(k, []);
      bySymbol.get(k).push(s);
    });
    signals.forEach((s) => {
      const group = bySymbol.get(String(s.symbol || "").toLowerCase()) || [];
      const distinct = group.filter((x, i) =>
        group.findIndex((y) => y.chain === x.chain &&
          String(y.address).toLowerCase() === String(x.address).toLowerCase()) === i);
      s.sameName = distinct.length > 1
        ? distinct.map((x) => ({ chain: x.chain, address: x.address, pairAddress: x.pairAddress || null }))
        : [];
      s.sameNameCount = s.sameName.length;
      s.sameNameNoSource = s.sameNameCount > 1 && !(s.socials || []).length && s.holdersCount == null;
      const nn = "同名无源·自行核验合约（无官网/社交、持有人无源）";
      if (s.sameNameNoSource && !(s.reasons || []).includes(nn)) s.reasons = s.reasons.concat([nn]);
    });

    // Round4 GMGN式三列+聪明钱榜占位+信号验证:无免费源字段标null待接入不编
    signals.forEach((s) => {
      const ageH = s.pairCreatedAt ? (Date.now() - s.pairCreatedAt) / 3600000 : null;
      s.trench = s.stale ? "stale" : ageH != null && ageH < 1 ? "new_created"
        : (s.liquidityUsd || 0) >= 50000 ? "migrated_or_established" : "near_graduation_unknown";
      s.trenchNote = "毕业进度无免费源,按池龄/流动性近似分列,非GMGN内盘进度";
      s.smartMoney = null; s.smartMoneyNote = "聪明钱/KOL榜无免费源待接入,不编条目";
      s.validation = { grade: s.grade, risk: s.risk, thinPool: !!s.thinPool,
        chase: !!s.chase, promoted: !!s.promoted,
        entryEligible: !s.stale && !s.chase && !s.promoted &&
          (s.liquidityUsd || 0) >= 50000 && (s.volumeH1 || 0) >= 20000,
        note: "entryEligible仅模拟盘确认档初筛,非买入建议" };
    });
    // 排序：stale 沉底不混排；推广位降权（自然 A/B 之后、C 之前），不进首屏 A/B
    const rank = (s) => (s.stale ? 100 : 0) +
      (s.promoted ? (s.grade === "C" ? 5 : 4) : { S: 0, A: 1, B: 2, C: 3 }[s.grade]);
    signals.sort((a, b) => rank(a) - rank(b) ||
      (a.chase ? 1 : 0) - (b.chase ? 1 : 0) || (b.liquidityUsd || 0) - (a.liquidityUsd || 0));
    // P6-1 firstSeenAt 跨会话落 KV（失败不阻断，信号无 firstSeenAt，
    // 前端回退会话内并标「首次捕获时间待接入」）
    const fsRes = await annotateFirstSeen(signals);
    // A/B 结果跟踪回写（Supabase快照为主、kvdb兜底，失败不阻断队列）
    const outcomeRes = await trackDogOutcomes(signals, context.env || {},
      context.waitUntil ? context.waitUntil.bind(context) : null);
    if (outcomeRes.summary) {
      const recByKey = {};
      (outcomeRes.summary.recent || []).forEach((r) => { recByKey[r.key] = r; });
      signals.forEach((x) => {
        const k = x.chain + ":" + (x.chain === "solana" ? x.address : String(x.address).toLowerCase());
        if (recByKey[k]) x.outcome = recByKey[k];
      });
    }
    const freshSignals = signals.filter((s) => !s.stale);
    const rawCount = profiles.length + boosts.length + gtRawCount;
    const body = { ok: true,
      source: "DexScreener 公开 API + GeckoTerminal new_pools（SOL/BSC/Base/ETH，站内代理兜底）",
      fetchedAt, sourcesStatus, chainStatus, stale: freshSignals.length === 0 && signals.length > 0,
      note: "流动性不足（<$30k）/成交量不足·防假流动性（1h量<$10k）/双低才标薄池双低，与追高（24h≥+200% 或池龄<1h 且 1h≥+50%）降 C 只记录、不进首屏 A/B；A 须无高危标签。DexScreener Boost 为付费推广（promoted），卡面明示、排序降权、不作背书。单源最高 A，S 需独立来源共振。聪明钱/KOL 无免费源待接入，不编条目。观察池接近达标只标差哪条（流动性≥$30k/1h量≥$10k/不追高/无高危/跨源复核），不降硬门槛；GT单池未复核大数隐藏标待复核或换Dex主池值。A/B结果跟踪记触发价与1/6/24h采样最大涨/回撤（Supabase快照回写、kvdb兜底，stale明示）。",
      firstSeen: { ok: fsRes.ok, added: fsRes.added, error: fsRes.error,
        source: "kvdb radar-dogs-firstseen-v1" },
      independentCount: freshSignals.length,
      staleCount: signals.length - freshSignals.length,
      rawCount,
      funnel: dogsFunnel(signals, rawCount, Math.min(80, signals.length)),
      recheckQueue: freshSignals.filter((x) => x.newPoolWatch).map((x) => ({
        chain: x.chain, address: x.address, symbol: x.symbol, pairAddress: x.pairAddress,
        liquidityUsd: x.liquidityUsd, volumeH1: x.volumeH1, changeH1: x.changeH1,
        pairCreatedAt: x.pairCreatedAt, recheckAt: x.recheckAt,
        note: "池龄满10分钟后下一轮自动重评,不永久判死" })),
      outcomes: { ok: !!outcomeRes.ok, added: outcomeRes.added || 0,
        source: outcomeRes.source || null, stale: !!outcomeRes.stale,
        degraded: !!outcomeRes.degraded, error: outcomeRes.error || null,
        savedAt: outcomeRes.savedAt ? new Date(outcomeRes.savedAt).toISOString() : null,
        snapshotAgeSec: outcomeRes.snapshotAgeSec ?? null,
        summary: outcomeRes.summary || null },
      signals: signals.slice(0, 80),
    };
    // 链状态条目数与实际返回队列对齐（截断前计数会与前端筛选计数对不上）
    chainStatus.forEach((cs) => { cs.count = body.signals.filter((x) => x.chain === cs.chain).length; });
    const resp = json(body);
    // 缓存存截断前全量信号：旧版只缓存 slice(0,80) 后的队列，base/eth 等
    // 排名靠后的链信号常被截掉，丢链时 prevBody 里根本没有该链可兜底（0 条根因之一）
    const cacheBody = Object.assign({}, body, { signals });
    const toCache = new Response(JSON.stringify(cacheBody), { headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()) } });
    if (cache) context.waitUntil(cache.put(cacheKey, toCache).catch(() => {}));
    if (freshSignals.length) context.waitUntil(saveDogsSnapshot(body).catch(() => {}));
    return resp;
  } catch (e) {
    if (cache) context.waitUntil(cache.put(negKey, new Response("neg",
      { headers: { "x-neg-at": String(Date.now()) } })).catch(() => {}));
    if (hit && Date.now() - prevCachedAt <= 3600000) {
      const stale = prevBody;
      if (stale) {
        const cachedAt = prevCachedAt;
        stale.stale = true;
        stale.cachedAt = cachedAt ? new Date(cachedAt).toISOString() : null;
        (stale.signals || []).forEach((s) => (s.stale = true));
        stale.signals = (stale.signals || []).slice(0, 80);
        stale.note = (stale.note || "") + "（源站限流/不可达，显示缓存信号，已标 stale 与缓存时间，不与新数据混排）";
        return json(stale);
      }
    }
    const snap = await readDogsSnapshot(6 * 3600000);
    if (snap) {
      const sigs = snap.signals.map((x) => Object.assign({}, x, { stale: true,
        cachedAt: new Date(snap.cachedAt).toISOString() }));
      return json({ ok: true, degraded: true, stale: true,
        cachedAt: new Date(snap.cachedAt).toISOString(), fetchedAt: new Date(snap.cachedAt).toISOString(), scanAt: fetchedAt,
        error: String((e && e.message) || e), sourcesStatus, chainStatus,
        independentCount: 0, staleCount: sigs.length, signals: sigs,
        funnel: dogsFunnel(sigs, null, sigs.length),
        outcomes: { ok: false, error: "degraded-snapshot", summary: null },
        note: "三源本轮限流/不可达,显示kvdb持久快照(标stale与缓存时间,不与新数据混排,不作入场信号)" });
    }
    return json({ ok: false, degraded: true, retryAfterSec: 120,
      error: String((e && e.message) || e), signals: [], sourcesStatus, chainStatus, fetchedAt }, 200);
  }
}
