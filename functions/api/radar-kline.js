// AI 机会雷达 · 打狗 K 线（只读）
// 数据源：GeckoTerminal 免费 OHLCV（免钥）。15 分钟线，最多 96 根。
// 失败如实返回 ok:false，前端显示「K线源暂不可用」，绝不画假图。
// 大户入场编号标记需聪明钱跟踪，未接入，不编标记。

const NETWORKS = { solana: "solana", bsc: "bsc" };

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
  if (!/^[A-Za-z0-9]{32,64}$/.test(pool)) return json({ ok: false, error: "pool 地址不合法", candles: [] }, 400);
  const cache = caches.default;
  const cacheKey = new Request("https://actnow-cache.local/radar-kline/" + chain + "/" + pool);
  const hit = await cache.match(cacheKey);
  if (hit && Date.now() - Number(hit.headers.get("x-cached-at") || 0) < 300000) return hit;
  try {
    const api = "https://api.geckoterminal.com/api/v2/networks/" + NETWORKS[chain] +
      "/pools/" + pool + "/ohlcv/minute?aggregate=15&limit=96";
    let r = null;
    for (let i = 0; i < 6; i++) {
      r = await fetch(api, { headers: { accept: "application/json;version=20230302", "user-agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36" } });
      if (r.ok || r.status !== 429) break;
      await new Promise((res) => setTimeout(res, 700 * (i + 1) + Math.random() * 600));
    }
    if (!r.ok) {
      if (hit) return hit;
      return json({ ok: false, error: "GeckoTerminal http " + r.status, candles: [] }, 502);
    }
    const data = await r.json();
    const list = data && data.data && data.data.attributes && data.data.attributes.ohlcv_list;
    if (!Array.isArray(list) || !list.length)
      return json({ ok: false, error: "GeckoTerminal 无该池 K 线（新池可能尚未收录）", candles: [] }, 502);
    const candles = list
      .filter((c) => Array.isArray(c) && c.length >= 6 && c.every((x) => isFinite(x)))
      .map((c) => ({ t: c[0], o: c[1], h: c[2], l: c[3], c: c[4], v: c[5] }))
      .sort((a, b) => a.t - b.t);
    const body = {
      ok: true, chain, pool, interval: "15m",
      source: "GeckoTerminal 免费 OHLCV",
      fetchedAt: new Date().toISOString(),
      note: "大户入场编号标记待聪明钱跟踪接入，现不标注。",
      candles,
    };
    const toCache = new Response(JSON.stringify(body), { headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()) } });
    context.waitUntil(cache.put(cacheKey, toCache));
    return json(body);
  } catch (e) {
    if (hit) return hit;
    return json({ ok: false, error: String(e && e.message || e), candles: [] }, 502);
  }
}
