// AI 机会雷达 · 价差真实数（只读）
// 数据源：Yahoo chart 接口（延迟行情），汇率 CNY=X / HKD=X（每美元兑本币数）。
// 口径：
//   BABA vs 9988.HK：1 ADS = 8 股普通股；港股折 USD/ADS = 9988价×8÷HKD汇率，
//     spreadPct = BABA ÷ 折算价 − 1（正 = 美股相对港股溢价）。
//   A/H（平安/招行）：H 股折 CNY = H价 × CNY汇率 ÷ HKD汇率，
//     spreadPct = A价 ÷ H折CNY − 1（正 = A 股溢价）。
//   SPY vs ^GSPC / QQQ vs ^NDX：ETF 与指数无固定换算（SPY 约指数/10 但会漂移），
//     给现价比 ratio，及 ratio 相对近 20 日中位比的偏离%（spreadPct）；
//     SPY 另给 ×10 对指数的偏离作参考。
// 各市场交易时段不重叠、Yahoo 为延迟行情，价差仅为指示性数值，非可套利报价。
// 单对失败标 ok:false；边缘缓存 15 分钟，源站失败回退 stale。无合并评分。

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
const round4 = (x) => (x == null || !isFinite(x) ? null : Math.round(x * 10000) / 10000);

async function fetchChart(symbol, range) {
  const r = await fetch(
    "https://query1.finance.yahoo.com/v8/finance/chart/" +
      encodeURIComponent(symbol) + "?range=" + (range || "3mo") + "&interval=1d",
    { headers: UA });
  if (!r.ok) throw new Error(symbol + " Yahoo http " + r.status);
  const data = await r.json();
  const res = data && data.chart && data.chart.result && data.chart.result[0];
  const meta = (res && res.meta) || {};
  const ts = (res && res.timestamp) || [];
  const q = res && res.indicators && res.indicators.quote && res.indicators.quote[0];
  const closesByDay = new Map();
  if (q) for (let i = 0; i < ts.length; i++) {
    const c = q.close[i];
    if (typeof c === "number" && isFinite(c) && c > 0)
      closesByDay.set(new Date(ts[i] * 1000).toISOString().slice(0, 10), c);
  }
  const closes = Array.from(closesByDay.values());
  const price = isFinite(meta.regularMarketPrice)
    ? meta.regularMarketPrice
    : (closes.length ? closes[closes.length - 1] : null);
  if (price == null) throw new Error(symbol + " 无价格");
  return {
    symbol,
    price,
    currency: meta.currency || null,
    asOf: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null,
    closesByDay,
  };
}

function median(a) {
  const s = [...a].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// ETF/指数：按交易日对齐收盘比，取近 20 日中位
function ratioStats(etf, index) {
  const ratios = [];
  for (const [day, c] of etf.closesByDay) {
    const ic = index.closesByDay.get(day);
    if (ic) ratios.push(c / ic);
  }
  const ratio = etf.price / index.price;
  const med20 = ratios.length >= 10 ? median(ratios.slice(-20)) : null;
  return {
    ratio: round4(ratio),
    ratioMedian20: med20 == null ? null : round4(med20),
    spreadPct: med20 ? round2((ratio / med20 - 1) * 100) : null,
    ratioDays: ratios.length,
  };
}

export async function onRequest(context) {
  let cache = null, cacheKey = null, hit = null;
  try {
    cache = caches.default;
    cacheKey = new Request("https://actnow-cache.local/radar-spread");
    hit = await cache.match(cacheKey);
    if (hit && Date.now() - Number(hit.headers.get("x-cached-at") || 0) < CACHE_MS) return hit;
  } catch (e) { cache = null; }

  try {
    const symbols = ["BABA", "9988.HK", "601318.SS", "2318.HK", "600036.SS", "3968.HK",
      "SPY", "^GSPC", "QQQ", "^NDX", "CNY=X", "HKD=X"];
    const got = {};
    const errors = {};
    await Promise.all(symbols.map((s) =>
      fetchChart(s, s.endsWith("=X") ? "5d" : "3mo")
        .then((d) => { got[s] = d; })
        .catch((e) => { errors[s] = String((e && e.message) || e); })));

    const cnyPerUsd = got["CNY=X"] ? got["CNY=X"].price : null;
    const hkdPerUsd = got["HKD=X"] ? got["HKD=X"].price : null;
    const fx = {
      cnyPerUsd, hkdPerUsd,
      cnyAsOf: got["CNY=X"] ? got["CNY=X"].asOf : null,
      hkdAsOf: got["HKD=X"] ? got["HKD=X"].asOf : null,
      note: "CNY=X/HKD=X 为每 1 美元兑本币数（Yahoo 延迟）",
    };
    const leg = (s) => got[s]
      ? { symbol: s, price: got[s].price, currency: got[s].currency, asOf: got[s].asOf }
      : { symbol: s, ok: false, error: errors[s] || "无数据" };

    const pairs = [];

    // BABA ADS vs 9988.HK（1 ADS = 8 股）
    if (got["BABA"] && got["9988.HK"] && hkdPerUsd) {
      const hkImpliedUsdPerAds = (got["9988.HK"].price * 8) / hkdPerUsd;
      pairs.push({
        ok: true, id: "baba-9988", label: "阿里巴巴 BABA(ADS) vs 9988.HK",
        legs: [leg("BABA"), leg("9988.HK")],
        converted: round2(hkImpliedUsdPerAds),
        convertedLabel: "9988.HK 折 USD/ADS（价×8÷HKD汇率，1 ADS=8 股）",
        spreadPct: round2((got["BABA"].price / hkImpliedUsdPerAds - 1) * 100),
        spreadLabel: "BABA 相对港股折算价溢价%（正=美股贵）",
      });
    } else pairs.push({ ok: false, id: "baba-9988", label: "阿里巴巴 BABA(ADS) vs 9988.HK",
      legs: [leg("BABA"), leg("9988.HK")], error: !hkdPerUsd ? "HKD 汇率缺失" : "腿部行情缺失" });

    // A/H 对
    for (const [id, label, a, h] of [
      ["pingan-ah", "中国平安 601318.SS vs 2318.HK", "601318.SS", "2318.HK"],
      ["cmb-ah", "招商银行 600036.SS vs 3968.HK", "600036.SS", "3968.HK"],
    ]) {
      if (got[a] && got[h] && cnyPerUsd && hkdPerUsd) {
        const hInCny = (got[h].price * cnyPerUsd) / hkdPerUsd;
        pairs.push({
          ok: true, id, label, legs: [leg(a), leg(h)],
          converted: round2(hInCny),
          convertedLabel: "H 股折 CNY（H价×CNY汇率÷HKD汇率）",
          spreadPct: round2((got[a].price / hInCny - 1) * 100),
          spreadLabel: "A 股相对 H 股折算价溢价%（正=A股贵）",
        });
      } else pairs.push({ ok: false, id, label, legs: [leg(a), leg(h)],
        error: !(cnyPerUsd && hkdPerUsd) ? "汇率缺失" : "腿部行情缺失" });
    }

    // ETF vs 指数
    for (const [id, label, etf, idx, mult] of [
      ["spy-gspc", "SPY vs 标普500指数 ^GSPC", "SPY", "^GSPC", 10],
      ["qqq-ndx", "QQQ vs 纳指100指数 ^NDX", "QQQ", "^NDX", null],
    ]) {
      if (got[etf] && got[idx]) {
        const rs = ratioStats(got[etf], got[idx]);
        const p = {
          ok: true, id, label, legs: [leg(etf), leg(idx)],
          ratio: rs.ratio, ratioMedian20: rs.ratioMedian20, ratioDays: rs.ratioDays,
          spreadPct: rs.spreadPct,
          spreadLabel: "现价比相对近20日中位比偏离%（ETF 与指数无固定换算）",
        };
        if (mult) p.timesMultSpreadPct = round2(((got[etf].price * mult) / got[idx].price - 1) * 100);
        if (mult) p.timesMultLabel = "SPY×10 对指数偏离%（约数参考，比值会漂移）";
        pairs.push(p);
      } else pairs.push({ ok: false, id, label, legs: [leg(etf), leg(idx)], error: "腿部行情缺失" });
    }

    if (!pairs.some((p) => p.ok)) throw new Error("全部价差对抓取失败");
    const body = {
      ok: true,
      source: "Yahoo 延迟行情 + Yahoo 汇率（CNY=X/HKD=X）",
      fetchedAt: new Date().toISOString(),
      fx,
      note: "Yahoo 为延迟行情且各市场交易时段不重叠（美股/港股/A股 asOf 各异），" +
        "价差为指示性数值、非可执行套利报价；汇率时点见 fx。无合并评分。",
      pairs,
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
    return json({ ok: false, error: String((e && e.message) || e), pairs: [] }, 502);
  }
}
