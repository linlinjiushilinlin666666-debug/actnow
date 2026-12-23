// AI 机会雷达 · 打狗 K 线（只读）
// 数据源：GeckoTerminal 免费 OHLCV（免钥）。周期 1m/5m/15m/1h/4h（?tf= 或 ?timeframe=），最多 500 根支持回看。
// 失败如实返回 ok:false，前端显示「K线源暂不可用」，绝不画假图。
// 大户入场编号标记需聪明钱跟踪，未接入，不编标记。

const NETWORKS = { solana: "solana", bsc: "bsc", base: "base", eth: "eth", ethereum: "eth" };
const TIMEFRAMES = { "1m": ["minute", 1], "5m": ["minute", 5], "15m": ["minute", 15], "1h": ["hour", 1], "4h": ["hour", 4] };

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const chain = url.searchParams.get("chain") || "";
  const pool = url.searchParams.get("pool") || "";
  if (!NETWORKS[chain]) return json({ ok: false, error: "不支持的链：" + chain, candles: [] }, 400);
  if (!/^[A-Za-z0-9]{32,80}$/.test(pool)) return json({ ok: false, error: "pool 地址不合法", candles: [] }, 400);
  const tf = url.searchParams.get("tf") || url.searchParams.get("timeframe") || "15m";
  if (!TIMEFRAMES[tf]) return json({ ok: false, error: "不支持的周期：" + tf + "（该周期待接入）", candles: [] }, 400);
  const cache = caches.default;
  const cacheKey = new Request("https://actnow-cache.local/radar-kline/" + chain + "/" + pool);
  const hit = await cache.match(cacheKey);
  const hitAge = hit ? Date.now() - Number(hit.headers.get("x-cached-at") || 0) : Infinity;
  const hitNeg = hit && hit.headers.get("x-neg-cache") === "1";
  if (hit && !hitNeg && hitAge < 300000) return hit;
  if (hitNeg && hitAge < 90000) return hit; // 负缓存 90s：期内直接 502 不打上游
  const negCache = (body) => {
    const resp = new Response(JSON.stringify(body), { status: 502, headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()), "x-neg-cache": "1" } });
    context.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  };
  try {
    const api = "https://api.geckoterminal.com/api/v2/networks/" + NETWORKS[chain] +
      "/pools/" + pool + "/ohlcv/" + TIMEFRAMES[tf][0] + "?aggregate=" + TIMEFRAMES[tf][1] + "&limit=500";
    let r = null;
    for (let i = 0; i < 2; i++) {
      r = await fetch(api, { headers: { accept: "application/json;version=20230302", "user-agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36" } });
      if (r.ok || (r.status !== 429 && r.status !== 503)) break;
      if (i === 0) await new Promise((res) => setTimeout(res, 600));
    }
    if (!r.ok) {
      if (hit && !hitNeg) return hit;
      return negCache({ ok: false, error: "GeckoTerminal http " + r.status, candles: [] });
    }
    const data = await r.json();
    const list = data && data.data && data.data.attributes && data.data.attributes.ohlcv_list;
    if (!Array.isArray(list) || !list.length)
      return negCache({ ok: false, error: "GeckoTerminal 无该池 K 线（新池可能尚未收录）", candles: [] });
    const candles = list
      .filter((c) => Array.isArray(c) && c.length >= 6 && c.every((x) => isFinite(x)))
      .map((c) => ({ t: c[0], o: c[1], h: c[2], l: c[3], c: c[4], v: c[5] }))
      .sort((a, b) => a.t - b.t);
    const body = {
      ok: true, chain, pool, interval: tf,
      source: "GeckoTerminal 免费 OHLCV",
      fetchedAt: new Date().toISOString(),
      note: "蜡烛标记由前端按 GT trades 钱包比对（大户/开发者/本地监控），有数据才标。",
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
