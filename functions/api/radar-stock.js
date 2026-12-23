// AI 机会雷达 · 股票日线 K 线（只读）
// 数据源：Yahoo chart 接口服务端代理（延迟行情，带 UA），6 个月日线。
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
  try {
    const r = await fetch(
      "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(symbol) + "?range=6mo&interval=1d",
      { headers: UA });
    if (!r.ok) return json({ ok: false, error: "Yahoo http " + r.status, candles: [] }, 502);
    const data = await r.json();
    const res = data && data.chart && data.chart.result && data.chart.result[0];
    const ts = res && res.timestamp;
    const q = res && res.indicators && res.indicators.quote && res.indicators.quote[0];
    if (!Array.isArray(ts) || !q) return json({ ok: false, error: "Yahoo 无 K 线数据", candles: [] }, 502);
    const candles = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i], v = q.volume[i];
      if ([o, h, l, c].every((x) => typeof x === "number" && isFinite(x)))
        candles.push({ t: ts[i], o, h, l, c, v: typeof v === "number" && isFinite(v) ? v : 0 });
    }
    if (!candles.length) return json({ ok: false, error: "Yahoo K 线为空", candles: [] }, 502);
    const meta = res.meta || {};
    return json({
      ok: true, symbol, market: meta0.market, label: meta0.label,
      currency: meta.currency || null,
      price: isFinite(meta.regularMarketPrice) ? meta.regularMarketPrice : candles[candles.length - 1].c,
      source: "Yahoo 延迟行情（日线）",
      fetchedAt: new Date().toISOString(),
      candles,
    });
  } catch (e) {
    return json({ ok: false, error: String(e && e.message || e), candles: [] }, 502);
  }
}
