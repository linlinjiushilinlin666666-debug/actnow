// AI 机会雷达 · 打狗 K 线（只读）
// 数据源：GeckoTerminal 免费 OHLCV（免钥，单池口径）优先；GT 从 Functions 出口
// 429/503 时，若请求带 token+chain，服务端兜底 OKX DEX candles（免钥，代币聚合
// 口径，source 字段明示，不与单池口径混）。周期 1m/5m/15m/1h/4h，最多 500 根。
// 两源都失败如实 ok:false，前端标「K线待接入·退避重试」，绝不画假图。
// 大户入场编号标记需聪明钱跟踪，未接入，不编标记。

const NETWORKS = { solana: "solana", bsc: "bsc", base: "base", eth: "eth", ethereum: "eth" };
const TIMEFRAMES = { "1m": ["minute", 1], "5m": ["minute", 5], "15m": ["minute", 15], "1h": ["hour", 1], "4h": ["hour", 4] };
// OKX DEX candles 实测（2026-12-24 本地）：bar 取值 1m/5m/15m/1H/4H（小写 1h 报 51000），
// limit 500 可用；data=[[tsMs,o,h,l,c,volToken,volUsd,confirm]]，四链 chainIndex 如下。
const OKX_CHAIN = { solana: "501", bsc: "56", base: "8453", eth: "1", ethereum: "1" };
const OKX_BAR = { "1m": "1m", "5m": "5m", "15m": "15m", "1h": "1H", "4h": "4H" };
async function fetchOkxCandles(chain, token, tf) {
  const api = "https://web3.okx.com/api/v5/dex/market/candles?chainIndex=" + OKX_CHAIN[chain] +
    "&tokenContractAddress=" + encodeURIComponent(token) + "&bar=" + OKX_BAR[tf] + "&limit=500";
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
  try {
    const r = await fetch(api, { headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36" },
      signal: ctrl ? ctrl.signal : undefined });
    if (!r.ok) throw new Error("OKX DEX http " + r.status);
    const d = await r.json();
    if (!d || String(d.code) !== "0" || !Array.isArray(d.data) || !d.data.length)
      throw new Error("OKX DEX 无该代币 K 线（code " + (d && d.code) + (d && d.msg ? " " + d.msg : "") + "）");
    const candles = d.data
      .map((c) => Array.isArray(c) ? { t: Math.floor(Number(c[0]) / 1000), o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[6]) } : null)
      .filter((c) => c && [c.t, c.o, c.h, c.l, c.c].every((x) => isFinite(x) && x > 0) && isFinite(c.v))
      .sort((a, b) => a.t - b.t);
    if (!candles.length) throw new Error("OKX DEX K 线数据为空");
    return candles;
  } finally { if (timer) clearTimeout(timer); }
}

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
  const token = url.searchParams.get("token") || "";
  const tf = url.searchParams.get("tf") || url.searchParams.get("timeframe") || "15m";
  if (!TIMEFRAMES[tf]) return json({ ok: false, error: "不支持的周期：" + tf + "（该周期待接入）", candles: [] }, 400);
  const cache = caches.default;
  const cacheKey = new Request("https://actnow-cache.local/radar-kline/" + chain + "/" + pool + "/" + tf + "/" + (token || "-"));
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
  const okxFallback = async (gtErr) => {
    if (!/^[A-Za-z0-9]{32,80}$/.test(token) || !OKX_CHAIN[chain]) return null;
    try {
      const candles = await fetchOkxCandles(chain, token, tf);
      const body = { ok: true, chain, pool, token, interval: tf,
        source: "OKX DEX·代币聚合口径", fetchedAt: new Date().toISOString(),
        note: "GT 单池不可达（" + gtErr + "），本图为 OKX DEX 代币聚合 OHLCV（跨池聚合，非单池），口径与 GT 不同。",
        candles };
      const toCache = new Response(JSON.stringify(body), { headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()) } });
      context.waitUntil(cache.put(cacheKey, toCache));
      return json(body);
    } catch (e) { return { error: gtErr + "；OKX DEX 兜底 " + String(e && e.message || e) }; }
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
      const fb = await okxFallback("GeckoTerminal http " + r.status);
      if (fb && !fb.error) return fb;
      if (hit && !hitNeg) return hit;
      return negCache({ ok: false, error: (fb && fb.error) || ("GeckoTerminal http " + r.status), candles: [] });
    }
    const data = await r.json();
    const list = data && data.data && data.data.attributes && data.data.attributes.ohlcv_list;
    if (!Array.isArray(list) || !list.length) {
      const fb = await okxFallback("GeckoTerminal 无该池 K 线（新池可能尚未收录）");
      if (fb && !fb.error) return fb;
      return negCache({ ok: false, error: (fb && fb.error) || "GeckoTerminal 无该池 K 线（新池可能尚未收录）", candles: [] });
    }
    const candles = list
      .filter((c) => Array.isArray(c) && c.length >= 6 && c.every((x) => isFinite(x)))
      .map((c) => ({ t: c[0], o: c[1], h: c[2], l: c[3], c: c[4], v: c[5] }))
      .sort((a, b) => a.t - b.t);
    const body = {
      ok: true, chain, pool, interval: tf,
      source: "GeckoTerminal·单池口径",
      fetchedAt: new Date().toISOString(),
      note: "蜡烛标记由前端按 GT trades 钱包比对（大户/开发者/本地监控），有数据才标。",
      candles,
    };
    const toCache = new Response(JSON.stringify(body), { headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()) } });
    context.waitUntil(cache.put(cacheKey, toCache));
    return json(body);
  } catch (e) {
    const fb = await okxFallback(String(e && e.message || e));
    if (fb && !fb.error) return fb;
    if (hit && !hitNeg) return hit;
    return negCache({ ok: false, error: (fb && fb.error) || String(e && e.message || e), candles: [] });
  }
}
