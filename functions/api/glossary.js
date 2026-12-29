// 百科词条：服务端调用 Keenable 搜索做科普，返回摘要片段与来源，不编释义。
// 无 key 走 public 端点（X-Keenable-Title 命名应用）；配 KEENABLE_API_KEY 后走 keyed 端点（每月10万免费）。
// 内存缓存 6 小时防刷；限流/错误如实返回暂不可用。

const CONTEXT = {
  "打狗": "加密货币 链上 Meme 新币",
  "土狗": "加密货币 Meme币",
  "Alpha": "币安 Binance Alpha 空投",
  "Launchpool": "币安 Binance 新币挖矿",
  "Megadrop": "币安 Binance",
  "HODLer": "币安 Binance HODLer 空投",
  "铭文": "加密货币 比特币 BRC20",
  "Agent ID": "币安 Binance Agentic Wallet",
  "套利": "金融 交易",
  "伽马": "期权 Gamma",
  "多空比": "加密货币 合约",
  "资金费率": "加密货币 永续合约",
  "流动性": "加密货币 交易池",
  "空投": "加密货币",
  "打新": "加密货币 新币发行",
  "羊毛": "互联网 优惠活动",
};

const cache = new Map(); // term -> {at, payload}
const TTL = 6 * 3600e3;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300" },
  });
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const term = (url.searchParams.get("term") || "").trim().slice(0, 40);
  if (!term) return json({ ok: false, message: "缺少词条" }, 400);

  const hit = cache.get(term);
  if (hit && Date.now() - hit.at < TTL) return json({ ...hit.payload, cached: true });

  const ctx = CONTEXT[term] || "加密货币 金融";
  const query = `${term} ${ctx} 是什么意思 科普`;
  const key = (env.KEENABLE_API_KEY || "").trim();
  const endpoint = key ? "https://api.keenable.ai/v1/search" : "https://api.keenable.ai/v1/search/public";
  const headers = { "content-type": "application/json", "x-keenable-title": "ActNow Glossary" };
  if (key) headers.authorization = `Bearer ${key}`;

  let data;
  try {
    const r = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ query, max_results: 5, snippet_max_length: 600, mode: "realtime" }),
    });
    if (r.status === 429) return json({ ok: false, term, message: "科普搜索限流，稍后再试" }, 429);
    if (!r.ok) return json({ ok: false, term, message: "科普暂不可用" }, 502);
    data = await r.json();
  } catch {
    return json({ ok: false, term, message: "科普暂不可用" }, 502);
  }

  const results = (Array.isArray(data.results) ? data.results : []).slice(0, 5).map((x) => ({
    title: String(x.title || "").slice(0, 160),
    url: String(x.url || ""),
    snippet: String(x.snippet || "").replace(/\s+/g, " ").slice(0, 600),
    publishedAt: x.published_at || null,
    acquiredAt: x.acquired_at || null,
  })).filter((x) => x.title && /^https?:\/\//.test(x.url));

  if (!results.length) return json({ ok: false, term, message: "暂未搜到科普来源" }, 404);

  const payload = { ok: true, term, query, source: "Keenable 搜索", results };
  cache.set(term, { at: Date.now(), payload });
  return json(payload);
}
