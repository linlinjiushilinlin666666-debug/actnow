// AI 机会雷达 · 股票 K 线（只读）
// 数据源：Yahoo chart 接口服务端代理（延迟行情，带 UA）。周期 ?tf=1m/5m/15m/1h/1d（1h 映射 Yahoo 60m）。
// 标的白名单：美股与伽马共用选择；A股/港股为示例名单，待用户定观察名单。
// 失败如实 ok:false，前端标待接入，不画假 K 线。

const SYMBOLS = {
  SPY: { market: "us", label: "SPY 标普500ETF" },
  QQQ: { market: "us", label: "QQQ 纳指100ETF" },
  NVDA: { market: "us", label: "NVDA 英伟达" },
  TSLA: { market: "us", label: "TSLA 特斯拉" },
  AAPL: { market: "us", label: "AAPL 苹果" },
  "000001.SS": { market: "cn", label: "上证指数（示例名单）" },
  "600519.SS": { market: "cn", label: "贵州茅台（示例名单）" },
  "^HSI": { market: "hk", label: "恒生指数（示例名单）" },
  "0700.HK": { market: "hk", label: "腾讯控股（示例名单）" },
  "300750.SZ": { market: "cn", label: "宁德时代" },
  "002594.SZ": { market: "cn", label: "比亚迪" },
  "3690.HK": { market: "hk", label: "美团-W" },
  "9988.HK": { market: "hk", label: "阿里巴巴-W" },
};
const TIMEFRAMES = {
  "1m": { interval: "1m", range: "1d", ttl: 60000 },
  "5m": { interval: "5m", range: "5d", ttl: 120000 },
  "15m": { interval: "15m", range: "5d", ttl: 180000 },
  "1h": { interval: "60m", range: "1mo", ttl: 300000 },
  "1d": { interval: "1d", range: "6mo", ttl: 600000 },
};
const UA = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  accept: "application/json",
};

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const symbol = url.searchParams.get("symbol") || "SPY";
  const meta0 = SYMBOLS[symbol];
  if (!meta0) return json({ ok: false, error: "标的不在白名单：" + symbol, candles: [] }, 400);
  const tf = url.searchParams.get("tf") || url.searchParams.get("timeframe") || "1d";
  const tfSpec = TIMEFRAMES[tf];
  if (!tfSpec) return json({ ok: false, error: "不支持的周期：" + tf + "（该周期待接入）", candles: [] }, 400);
  const cache = caches.default;
  const cacheKey = new Request("https://actnow-cache.local/radar-stock/" + encodeURIComponent(symbol) + "/" + tf);
  const hit = await cache.match(cacheKey);
  const hitAge = hit ? Date.now() - Number(hit.headers.get("x-cached-at") || 0) : Infinity;
  const hitNeg = hit && hit.headers.get("x-neg-cache") === "1";
  if (hit && !hitNeg && hitAge < tfSpec.ttl) return hit;
  if (hitNeg && hitAge < 90000) return hit;
  const negCache = (body) => {
    const resp = new Response(JSON.stringify(body), { status: 502, headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()), "x-neg-cache": "1" } });
    context.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  };
  try {
    const r = await fetch(
      "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(symbol) + "?range=" + tfSpec.range + "&interval=" + tfSpec.interval,
      { headers: UA });
    if (!r.ok) { if (hit && !hitNeg) return hit; return negCache({ ok: false, error: "Yahoo http " + r.status, candles: [] }); }
    const data = await r.json();
    const res = data && data.chart && data.chart.result && data.chart.result[0];
    const ts = res && res.timestamp;
    const q = res && res.indicators && res.indicators.quote && res.indicators.quote[0];
    if (!Array.isArray(ts) || !q) return negCache({ ok: false, error: "Yahoo 无 K 线数据（该周期可能待接入）", candles: [] });
    const candles = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i], v = q.volume[i];
      if ([o, h, l, c].every((x) => typeof x === "number" && isFinite(x)))
        candles.push({ t: ts[i], o, h, l, c, v: typeof v === "number" && isFinite(v) ? v : 0 });
    }
    if (!candles.length) return negCache({ ok: false, error: "Yahoo K 线为空（该周期可能待接入）", candles: [] });
    const meta = res.meta || {};
    const body = {
      ok: true, symbol, market: meta0.market, label: meta0.label, interval: tf,
      currency: meta.currency || null,
      price: isFinite(meta.regularMarketPrice) ? meta.regularMarketPrice : candles[candles.length - 1].c,
      // previousClose=真前收；chartPreviousClose 是区间起点前收，不能冒充前收
      previousClose: isFinite(meta.previousClose) ? meta.previousClose : null,
      source: "Yahoo 延迟行情（" + (tf === "1d" ? "日线" : tf) + "）",
      fetchedAt: new Date().toISOString(),
      candles,
    };
    const toCache = new Response(JSON.stringify(body), { headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()) } });
    context.waitUntil(cache.put(cacheKey, toCache));
    return json(body);
  } catch (e) {
    if (hit && !hitNeg) return hit;
    return negCache({ ok: false, error: String(e && e.message || e), candles: [] });
  }
}
