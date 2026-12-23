// AI 机会雷达 · 大户成交代理（只读）
// 前端直连 GeckoTerminal trades 跨域被拦时的兜底，与前端直连同构：
// >$200 成交、方向按 to_token_address 对目标代币判断（买入=目标在 to 侧）、按金额降序前 12。
// 成功边缘缓存 60s；失败负缓存 90s（期内直接 502 不打上游）；429/503 只重试 1 次快速失败。

const NETWORKS = { solana: "solana", bsc: "bsc", eth: "eth", ethereum: "eth", base: "base" };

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
  const tokenAddress = url.searchParams.get("tokenAddress") || "";
  if (!NETWORKS[chain]) return json({ ok: false, error: "不支持的链：" + chain, items: [] }, 400);
  if (!/^[A-Za-z0-9]{32,80}$/.test(pool)) return json({ ok: false, error: "pool 地址不合法", items: [] }, 400);

  const cache = caches.default;
  const cacheKey = new Request("https://actnow-cache.local/radar-trades/" + chain + "/" + pool + "/" + tokenAddress.toLowerCase());
  const hit = await cache.match(cacheKey);
  const hitAge = hit ? Date.now() - Number(hit.headers.get("x-cached-at") || 0) : Infinity;
  const hitNeg = hit && hit.headers.get("x-neg-cache") === "1";
  if (hit && !hitNeg && hitAge < 60000) return hit;
  if (hitNeg && hitAge < 90000) return hit;
  const negCache = (body) => {
    const resp = new Response(JSON.stringify(body), {
      status: 502,
      headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()), "x-neg-cache": "1" },
    });
    context.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  };

  try {
    const api = "https://api.geckoterminal.com/api/v2/networks/" + NETWORKS[chain] +
      "/pools/" + pool + "/trades?trade_volume_in_usd_greater_than=200";
    let r = null;
    for (let i = 0; i < 2; i++) {
      r = await fetch(api, {
        headers: { accept: "application/json;version=20230302", "user-agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36" },
      });
      if (r.ok || (r.status !== 429 && r.status !== 503)) break;
      if (i === 0) await new Promise((res) => setTimeout(res, 600));
    }
    if (!r.ok) {
      if (hit && !hitNeg) return hit;
      return negCache({ ok: false, error: "GeckoTerminal http " + r.status, items: [] });
    }
    const d = await r.json();
    const rows = (d && d.data) || [];
    const items = rows.map((x) => {
      const a = x.attributes || {};
      return {
        t: Date.parse(a.block_timestamp || "") / 1000,
        usd: parseFloat(a.volume_in_usd),
        buy: String(a.to_token_address || "").toLowerCase() === String(tokenAddress || "").toLowerCase(),
        wallet: a.tx_from_address || "",
      };
    }).filter((x) => isFinite(x.t) && isFinite(x.usd)).sort((a, b) => b.usd - a.usd).slice(0, 30);
    const body = {
      ok: true, chain, pool,
      source: "GeckoTerminal trades（站内代理）",
      fetchedAt: new Date().toISOString(),
      items,
    };
    const toCache = new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()) },
    });
    context.waitUntil(cache.put(cacheKey, toCache));
    return json(body);
  } catch (e) {
    if (hit && !hitNeg) return hit;
    return negCache({ ok: false, error: String(e && e.message || e), items: [] });
  }
}
