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

async function okxLongShort() {
  // OKX rubik 多空账户比（公开免钥，实测可达）；口径为 OKX 合约账户比，≠币安账户比
  const r = await fetch(
    "https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=BTC&period=5m",
    { headers: UA });
  if (!r.ok) throw new Error("okx http " + r.status);
  const d = await r.json();
  const rows = (d && d.data) || [];
  if (!rows.length) throw new Error("okx 无数据");
  const series = rows.slice(0, 48).map((x) => [Number(x[0]), parseFloat(x[1])])
    .filter((x) => isFinite(x[0]) && isFinite(x[1]) && x[1] > 0).reverse();
  const ratio = series.length ? series[series.length - 1][1] : parseFloat(rows[0][1]);
  if (!isFinite(ratio) || ratio <= 0) throw new Error("okx 比值异常");
  return { ok: true, symbol: "BTC", period: "5m", longShortRatio: ratio,
    longAccount: ratio / (1 + ratio), shortAccount: 1 / (1 + ratio),
    timestamp: series.length ? series[series.length - 1][0] : Number(rows[0][0]),
    series, source: "OKX rubik 多空账户比（公开接口，口径≠币安账户比）" };
}

async function gateLongShort() {
  // Gate 合约多空用户数（公开免钥）；口径为 Gate 用户比，≠币安账户比
  const r = await fetch("https://api.gateio.ws/api/v4/futures/usdt/contracts/BTC_USDT", { headers: UA });
  if (!r.ok) throw new Error("gate http " + r.status);
  const d = await r.json();
  const L = parseInt(d && d.long_users, 10), S = parseInt(d && d.short_users, 10);
  if (!isFinite(L) || !isFinite(S) || L + S <= 0 || S <= 0) throw new Error("gate 用户数异常");
  return { ok: true, symbol: "BTC", period: "5m",
    longAccount: L / (L + S), shortAccount: S / (L + S), longShortRatio: L / S,
    timestamp: Date.now(),
    source: "Gate 合约多空用户比（公开接口，口径≠币安账户比）" };
}

async function longShort() {
  // Binance 多空账户比：fapi 出口常被 403/451，失败自动回退 OKX 并标明口径差异，不编数。
  try {
    const r = await fetch(
      "https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=BTCUSDT&period=5m&limit=1",
      { headers: UA });
    if (!r.ok) throw new Error("binance fapi http " + r.status);
    const data = await r.json();
    const row = Array.isArray(data) ? data[data.length - 1] : null;
    if (!row || !isFinite(parseFloat(row.longAccount))) throw new Error("binance fapi 无数据");
    return { ok: true, symbol: "BTCUSDT", period: "5m",
      longAccount: parseFloat(row.longAccount), shortAccount: parseFloat(row.shortAccount),
      longShortRatio: parseFloat(row.longShortRatio), timestamp: row.timestamp,
      source: "Binance fapi globalLongShortAccountRatio（服务端代理）" };
  } catch (eBn) {
    try {
      const okx = await okxLongShort();
      okx.note = "币安 fapi 不可达（" + String(eBn && eBn.message || eBn) + "），已切 OKX 口径";
      return okx;
    } catch (eOkx) {
      try {
        const gate = await gateLongShort();
        gate.note = "币安 fapi 不可达（" + String(eBn && eBn.message || eBn) + "）；OKX 不可达（" +
          String(eOkx && eOkx.message || eOkx) + "），已切 Gate 口径";
        return gate;
      } catch (eGate) {
        return { ok: false, error: "币安 " + String(eBn && eBn.message || eBn) + "；OKX " +
          String(eOkx && eOkx.message || eOkx) + "；Gate " + String(eGate && eGate.message || eGate),
          source: "Binance fapi / OKX rubik / Gate（服务端代理）" };
      }
    }
  }
}

async function trend() {
  // 多空页趋势：HL 资金费率历史 + OKX OI/成交额/多空比历史，单项失败标 error 不编历史
  const out = { ok: true, fetchedAt: new Date().toISOString() };
  try {
    const start = Date.now() - 72 * 3600 * 1000;
    const r = await fetch("https://api.hyperliquid.xyz/info", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "fundingHistory", coin: "BTC", startTime: start }) });
    if (!r.ok) throw new Error("hyperliquid http " + r.status);
    const rows = await r.json();
    out.fundingSeries = (Array.isArray(rows) ? rows : [])
      .map((x) => [x.time, parseFloat(x.fundingRate) * 100])
      .filter((x) => isFinite(x[0]) && isFinite(x[1])).slice(-72);
    out.fundingSource = "Hyperliquid fundingHistory（每小时费率%）";
  } catch (e) { out.fundingSeries = []; out.fundingError = String(e && e.message || e); }
  try {
    const r = await fetch("https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-volume?ccy=BTC&period=1H",
      { headers: UA });
    if (!r.ok) throw new Error("okx http " + r.status);
    const rows = ((await r.json()).data) || [];
    const pts = rows.slice(0, 72).map((x) => [Number(x[0]), parseFloat(x[1]), parseFloat(x[2])])
      .filter((x) => isFinite(x[0])).reverse();
    out.oiSeries = pts.map((x) => [x[0], x[1]]).filter((x) => isFinite(x[1]));
    out.volSeries = pts.map((x) => [x[0], x[2]]).filter((x) => isFinite(x[1]));
    out.oiSource = "OKX rubik 合约未平仓量/成交额（USD，1H，口径为 OKX）";
  } catch (e) { out.oiSeries = []; out.volSeries = []; out.oiError = String(e && e.message || e); }
  try {
    const ls = await okxLongShort();
    out.ratioSeries = ls.series || [];
    out.ratioSource = ls.source;
  } catch (e) { out.ratioSeries = []; out.ratioError = String(e && e.message || e); }
  return out;
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.searchParams.get("ls") === "1") {
    return json({ ok: true, fetchedAt: new Date().toISOString(), longShort: await longShort() });
  }
  if (url.searchParams.get("trend") === "1") return json(await trend());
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
