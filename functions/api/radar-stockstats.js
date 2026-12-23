// AI 机会雷达 · 股票观察名单统计（只读）
// 数据源：Yahoo chart 接口（延迟行情，6 个月日线），与 radar-stock.js 同 UA/抓法。
// 每只输出原始统计量（价格/日涨跌/波动率/回撤/动量/成交额），
// 绝不输出任何合并分数（无「机会分」）；单只失败标 ok:false 不拖垮全部。
// 边缘缓存 15 分钟，源站失败回退 stale。

const WATCHLIST = [
  { symbol: "SPY", label: "SPY 标普500ETF", market: "us" },
  { symbol: "QQQ", label: "QQQ 纳指100ETF", market: "us" },
  { symbol: "NVDA", label: "NVDA 英伟达", market: "us" },
  { symbol: "TSLA", label: "TSLA 特斯拉", market: "us" },
  { symbol: "AAPL", label: "AAPL 苹果", market: "us" },
  { symbol: "000001.SS", label: "上证指数", market: "cn" },
  { symbol: "600519.SS", label: "贵州茅台", market: "cn" },
  { symbol: "^HSI", label: "恒生指数", market: "hk" },
  { symbol: "0700.HK", label: "腾讯控股", market: "hk" },
];
const UA = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  accept: "application/json",
};
const CACHE_MS = 15 * 60 * 1000;

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

const round2 = (x) => (x == null || !isFinite(x) ? null : Math.round(x * 100) / 100);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

async function fetchStats(meta0) {
  const r = await fetch(
    "https://query1.finance.yahoo.com/v8/finance/chart/" +
      encodeURIComponent(meta0.symbol) + "?range=6mo&interval=1d",
    { headers: UA });
  if (!r.ok) throw new Error("Yahoo http " + r.status);
  const data = await r.json();
  const res = data && data.chart && data.chart.result && data.chart.result[0];
  const ts = res && res.timestamp;
  const q = res && res.indicators && res.indicators.quote && res.indicators.quote[0];
  if (!Array.isArray(ts) || !q) throw new Error("Yahoo 无 K 线数据");
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const c = q.close[i];
    if (typeof c === "number" && isFinite(c) && c > 0)
      bars.push({ t: ts[i], c, v: typeof q.volume[i] === "number" && isFinite(q.volume[i]) ? q.volume[i] : null });
  }
  if (bars.length < 25) throw new Error("Yahoo K 线不足 25 根（" + bars.length + "）");
  const closes = bars.map((b) => b.c);
  const last = closes[closes.length - 1];
  const prev = closes[closes.length - 2];
  const meta = res.meta || {};

  // 近 20 日日收益（简单收益）样本标准差，年化 ×√252
  const rets = [];
  for (let i = closes.length - 20; i < closes.length; i++)
    rets.push(closes[i] / closes[i - 1] - 1);
  const m = mean(rets);
  const sd = Math.sqrt(rets.reduce((s, x) => s + (x - m) * (x - m), 0) / (rets.length - 1));

  const high60 = Math.max(...closes.slice(-60));
  // 成交额 = 收盘×量，只取有量（>0）的日；指数无真实成交额（点位×量无意义、
  // 且上证量序列有跳变），指数 amount 一律 null
  const isIndex = meta0.symbol.startsWith("^") || meta0.symbol === "000001.SS";
  const amounts = isIndex ? []
    : bars.filter((b) => b.v != null && b.v > 0).map((b) => b.c * b.v);
  const amount5 = amounts.length >= 5 ? mean(amounts.slice(-5)) : null;
  const amountPrev20 = amounts.length >= 25 ? mean(amounts.slice(-25, -5)) : null;

  return {
    ok: true,
    symbol: meta0.symbol,
    label: meta0.label,
    market: meta0.market,
    currency: meta.currency || null,
    price: isFinite(meta.regularMarketPrice) ? meta.regularMarketPrice : last,
    asOf: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null,
    changePct: round2((last / prev - 1) * 100),
    vol20: round2(sd * Math.sqrt(252) * 100),
    drawdown60: round2((last / high60 - 1) * 100),
    momentum5: round2((last / closes[closes.length - 6] - 1) * 100),
    amount5: amount5 == null ? null : Math.round(amount5),
    amountChg: amount5 != null && amountPrev20
      ? round2((amount5 / amountPrev20 - 1) * 100) : null,
    bars: bars.length,
    closes60: closes.slice(-60).map((c) => Math.round(c * 10000) / 10000),
  };
}

export async function onRequest(context) {
  let cache = null, cacheKey = null, hit = null;
  try {
    cache = caches.default;
    cacheKey = new Request("https://actnow-cache.local/radar-stockstats");
    hit = await cache.match(cacheKey);
    if (hit && Date.now() - Number(hit.headers.get("x-cached-at") || 0) < CACHE_MS) return hit;
  } catch (e) { cache = null; }

  try {
    const items = await Promise.all(WATCHLIST.map((w) =>
      fetchStats(w).catch((e) => ({
        ok: false, symbol: w.symbol, label: w.label, market: w.market,
        error: String((e && e.message) || e),
      }))));
    if (!items.some((x) => x.ok)) throw new Error("全部标的抓取失败");
    const body = {
      ok: true,
      source: "Yahoo 延迟行情（6 个月日线）",
      fetchedAt: new Date().toISOString(),
      note: "vol20=近20日简单收益样本标准差×√252（年化%）；drawdown60=距60日最高收盘回撤%；" +
        "momentum5=近5日涨跌%；amount5=近5个有量日收盘×量均值（本币；指数无真实成交额，amount 为 null）；" +
        "amountChg=近5日均额 vs 此前20日均额变化%。各市场交易时段不同，asOf 为各标的行情时点。无合并评分。",
      items,
    };
    if (cache && context.waitUntil) {
      const toCache = new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()) },
      });
      context.waitUntil(cache.put(cacheKey, toCache).catch(() => {}));
    }
    return json(body);
  } catch (e) {
    if (hit) {
      const stale = await hit.clone().json().catch(() => null);
      if (stale) { stale.stale = true; stale.note = (stale.note || "") + "（Yahoo 源站异常，显示缓存）"; return json(stale); }
    }
    return json({ ok: false, error: String((e && e.message) || e), items: [] }, 502);
  }
}
