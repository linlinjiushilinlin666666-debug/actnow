// 边缘出口自测：白名单固定目标只读探测状态码/时延/错误。
// 不接受任意 URL、不读不回传密钥；单项 6 秒超时。
const TARGETS = {
  "telegram": { label: "Telegram 公开频道页", url: "https://t.me/s/binance_announcements" },
  "telegram-rocky": { label: "Telegram Rocky 社区通知频道", url: "https://t.me/s/ROCKYSCRYPTO", tgBlocks: true },
  "telegram-ron": { label: "Telegram Ron 交流群(群聊预览)", url: "https://t.me/s/Ronjiaoliuqun", tgBlocks: true },
  "telegram-api": { label: "Telegram Bot API", url: "https://api.telegram.org" },
  "gate": { label: "Gate 合约接口", url: "https://api.gateio.ws/api/v4/futures/usdt/contracts/BTC_USDT" },
  "okx": { label: "OKX rubik 多空比", url: "https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=BTC&period=5m" },
  "dexscreener": { label: "DexScreener profiles", url: "https://api.dexscreener.com/token-profiles/latest/v1" },
  "geckoterminal": { label: "GeckoTerminal new_pools", url: "https://api.geckoterminal.com/api/v2/networks/solana/new_pools?page=1" },
  "smzdm": { label: "什么值得买 feed", url: "https://post.smzdm.com/feed/" },
  "yahoo": { label: "Yahoo chart", url: "https://query1.finance.yahoo.com/v8/finance/chart/BTC-USD?range=5d&interval=1d" },
  "hyperliquid": { label: "Hyperliquid info", url: "https://api.hyperliquid.xyz/info", method: "POST", body: JSON.stringify({ type: "meta" }) },
  "manmanbuy": { label: "慢慢买", url: "https://cu.manmanbuy.com" },
  "coingecko": { label: "CoinGecko search", url: "https://api.coingecko.com/api/v3/search?query=BTC" },
  "panews": { label: "PANews", url: "https://www.panewslab.com" },
  "airdrop99": { label: "99airdrops 聚合", url: "https://99airdrops.com" },
};
const UA = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36" };

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function probe(key) {
  const t = TARGETS[key];
  const started = Date.now();
  try {
    const r = await fetch(t.url, {
      method: t.method || "GET",
      headers: t.method === "POST" ? { ...UA, "content-type": "application/json" } : UA,
      body: t.body,
      signal: AbortSignal.timeout(6000),
    });
    let blocks = null;
    if (t.tgBlocks) {
      const html = await r.text();
      blocks = (html.match(/tgme_widget_message[^"]*"[^>]*data-post=/g) || []).length;
    }
    return { key, label: t.label, ok: r.ok, status: r.status, ms: Date.now() - started, blocks, error: null };
  } catch (e) {
    return { key, label: t.label, ok: false, status: null, ms: Date.now() - started,
      error: String(e && e.message || e) };
  }
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const host = url.searchParams.get("host");
  if (host && !TARGETS[host]) return json({ ok: false, error: "未知 host：" + host }, 400);
  const keys = host ? [host] : Object.keys(TARGETS);
  const results = await Promise.all(keys.map(probe));
  return json({ ok: true, probedAt: new Date().toISOString(), results });
}
