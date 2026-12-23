// AI 机会雷达 · 顶部行情条（只读）
// BTC/ETH：Kraken 公开价（币安公开接口有地区限制，实测 451，不用）。
// SPX/恒指/沪指：Yahoo chart 接口服务端代理（延迟行情，带 UA）。
// 任一项失败该项 ok:false，前端显示 -- 并标源，不编数。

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

async function kraken() {
  const r = await fetch("https://api.kraken.com/0/public/Ticker?pair=XBTUSD,ETHUSD", { headers: UA });
  if (!r.ok) throw new Error("kraken http " + r.status);
  const data = await r.json();
  const res = data && data.result;
  if (!res) throw new Error("kraken 无数据");
  const pick = (key, label, pairKey) => {
    const t = res[pairKey];
    if (!t) return { key, label, ok: false, source: "Kraken 公开价" };
    const price = Number(t.c && t.c[0]);
    const open = Number(t.o);
    return {
      key, label, ok: isFinite(price), price,
      changePct: isFinite(price) && open > 0 ? (price / open - 1) * 100 : null,
      source: "Kraken 公开价（当日开盘对比）",
    };
  };
  return [pick("BTC", "BTC", "XXBTZUSD"), pick("ETH", "ETH", "XETHZUSD")];
}

async function yahooIndex(key, label, symbol) {
  try {
    const r = await fetch(
      "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(symbol) + "?range=5d&interval=1d",
      { headers: UA });
    if (!r.ok) throw new Error("yahoo http " + r.status);
    const data = await r.json();
    const res = data && data.chart && data.chart.result && data.chart.result[0];
    const meta = res && res.meta;
    const price = meta && Number(meta.regularMarketPrice);
    // 昨收取日线收盘序列倒数第二根（chartPreviousClose 是区间起点前收盘，不能用）
    const closes = (res && res.indicators && res.indicators.quote && res.indicators.quote[0] &&
      res.indicators.quote[0].close || []).filter((x) => typeof x === "number" && isFinite(x));
    const prev = closes.length >= 2 ? closes[closes.length - 2] : NaN;
    if (!isFinite(price)) throw new Error("yahoo 无价格");
    return {
      key, label, ok: true, price,
      changePct: isFinite(prev) && prev > 0 ? (price / prev - 1) * 100 : null,
      source: "Yahoo 延迟行情",
    };
  } catch (e) {
    return { key, label, ok: false, error: String(e && e.message || e), source: "Yahoo 延迟行情" };
  }
}

async function longShort() {
  // Binance 多空账户比：前端直连 fapi 跨域必挂，走服务端代理；
  // 服务端若被地区限制（451）如实报 ok:false，前端保留待接入文案，不编数。
  try {
    const r = await fetch(
      "https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=BTCUSDT&period=5m&limit=1",
      { headers: UA });
    if (!r.ok) throw new Error("binance fapi http " + r.status);
    const data = await r.json();
    const row = Array.isArray(data) ? data[data.length - 1] : null;
    if (!row || !isFinite(parseFloat(row.longAccount))) throw new Error("binance fapi 无数据");
    return { ok: true, symbol: "BTCUSDT", period: "5m",
      longAccount: row.longAccount, shortAccount: row.shortAccount,
      longShortRatio: row.longShortRatio, timestamp: row.timestamp,
      source: "Binance fapi globalLongShortAccountRatio（服务端代理）" };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e), source: "Binance fapi（服务端代理）" };
  }
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.searchParams.get("ls") === "1") {
    return json({ ok: true, fetchedAt: new Date().toISOString(), longShort: await longShort() });
  }
  const items = [];
  try { items.push.apply(items, await kraken()); }
  catch (e) {
    items.push({ key: "BTC", label: "BTC", ok: false, error: String(e && e.message || e), source: "Kraken 公开价" });
    items.push({ key: "ETH", label: "ETH", ok: false, error: String(e && e.message || e), source: "Kraken 公开价" });
  }
  const idx = await Promise.all([
    yahooIndex("SPX", "SPX", "^GSPC"),
    yahooIndex("HSI", "恒指", "^HSI"),
    yahooIndex("SSE", "沪指", "000001.SS"),
  ]);
  items.push.apply(items, idx);
  return json({ ok: true, fetchedAt: new Date().toISOString(), items });
}
