// AI 机会雷达 · 打狗信号（只读）
// 数据源：DexScreener 公开 API（免钥）。token-profiles/latest + token-boosts/latest
// 给出最新代币地址，再用 tokens/v1/{chain}/{addrs} 拿价格/流动性/成交量。
// 分级口径（规则先筛，单源异动最高 A；S 需 ≥2 独立来源共振，本接口只有
// DexScreener 一个来源，永不给 S）：
//   风险检查未过（流动性 < $10k 或无流动性数据）→ C，只记录不推送
//   A：流动性 ≥ $50k 且 1h 成交量 ≥ $20k 且 1h 买单 > 卖单
//   B：其余通过风险检查者（观察池）
// 风险标签独立于等级：流动性 < $100k 或链上年龄 < 1h → 高危；< $300k → 中；其余低。
// 绝不输出任何合并分数（无「机会分」）。

const CHAINS = ["solana", "bsc", "base", "ethereum"];
const UA = { "user-agent": "ActNow-Radar/1.0", accept: "application/json" };

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function getJson(url) {
  for (let i = 0; i < 2; i++) {
    const r = await fetch(url, { headers: UA });
    if (r.ok) return r.json();
    if ((r.status !== 429 && r.status !== 503) || i === 1) throw new Error(url + " http " + r.status);
    await new Promise((res) => setTimeout(res, 600));
  }
}

function gradeSignal(p) {
  const liq = p.liquidity && typeof p.liquidity.usd === "number" ? p.liquidity.usd : null;
  const volH1 = p.volume && typeof p.volume.h1 === "number" ? p.volume.h1 : 0;
  const txH1 = (p.txns && p.txns.h1) || { buys: 0, sells: 0 };
  const ageMs = p.pairCreatedAt ? Date.now() - p.pairCreatedAt : null;
  const reasons = [];
  let grade;
  if (liq == null || liq < 10000) {
    grade = "C";
    reasons.push("流动性过低或缺失，风险检查未过，只记录不推送");
  } else if (liq >= 50000 && volH1 >= 20000 && txH1.buys > txH1.sells) {
    grade = "A";
    reasons.push("单源异动：流动性与 1h 量能达标、买单占优（S 需多源共振，本源最高 A）");
  } else {
    grade = "B";
    reasons.push("通过流动性检查，量能或买卖比未达 A 档，进观察池");
  }
  let risk = "低";
  if (liq == null || liq < 100000 || (ageMs != null && ageMs < 3600000)) risk = "高危";
  else if (liq < 300000) risk = "中";
  return { grade, risk, reasons, liq, volH1, ageMs };
}

export async function onRequest(context) {
  const cache = caches.default;
  const cacheKey = new Request("https://actnow-cache.local/radar-dogs");
  const hit = await cache.match(cacheKey);
  if (hit) {
    const age = Date.now() - Number(hit.headers.get("x-cached-at") || 0);
    if (age < 90000) return hit;
  }
  try {
    const [profiles, boosts] = await Promise.all([
      getJson("https://api.dexscreener.com/token-profiles/latest/v1"),
      getJson("https://api.dexscreener.com/token-boosts/latest/v1").catch(() => []),
    ]);
    const byChain = {}; CHAINS.forEach((c) => byChain[c] = new Map());
    const add = (item, source) => {
      if (!item || !CHAINS.includes(item.chainId) || !item.tokenAddress) return;
      const m = byChain[item.chainId];
      if (!m.has(item.tokenAddress)) m.set(item.tokenAddress, { sources: new Set(), icon: item.icon || null, links: item.links || [] });
      m.get(item.tokenAddress).sources.add(source);
    };
    (Array.isArray(profiles) ? profiles : []).forEach((x) => add(x, "DexScreener 最新代币资料"));
    (Array.isArray(boosts) ? boosts : []).forEach((x) => add(x, "DexScreener Boost 推广位（付费曝光，非信号背书）"));

    const signals = [];
    for (const chain of CHAINS) {
      const addrs = Array.from(byChain[chain].keys()).slice(0, 30);
      if (!addrs.length) continue;
      let pairs = [];
      try {
        pairs = await getJson("https://api.dexscreener.com/tokens/v1/" + chain + "/" + addrs.join(","));
      } catch (e) { pairs = []; }
      const best = new Map();
      (Array.isArray(pairs) ? pairs : []).forEach((p) => {
        if (!p.baseToken || !p.baseToken.address) return;
        const cur = best.get(p.baseToken.address);
        const liq = (p.liquidity && p.liquidity.usd) || 0;
        if (!cur || liq > ((cur.liquidity && cur.liquidity.usd) || 0)) best.set(p.baseToken.address, p);
      });
      best.forEach((p, addr) => {
        const meta = byChain[chain].get(addr) || { sources: new Set(), icon: null, links: [] };
        const g = gradeSignal(p);
        signals.push({
          chain,
          address: addr,
          symbol: p.baseToken.symbol || "?",
          name: p.baseToken.name || "",
          icon: (p.info && p.info.imageUrl) || meta.icon || null,
        socials: [].concat(
          ((p.info && p.info.websites) || []).map((w) => ["官网", w.url || w]),
          ((p.info && p.info.socials) || []).map((x) => [x.type === "twitter" ? "X" : x.type === "telegram" ? "Telegram" : x.type, x.url]),
          (meta.links || []).map((l) => [l.type === "twitter" ? "X" : l.type === "telegram" ? "Telegram" : l.type === "website" ? "官网" : l.type, l.url])),
          priceUsd: p.priceUsd != null ? Number(p.priceUsd) : null,
          liquidityUsd: g.liq,
          marketCap: p.marketCap != null ? p.marketCap : (p.fdv != null ? p.fdv : null),
          volumeH1: g.volH1,
          volumeH24: p.volume && typeof p.volume.h24 === "number" ? p.volume.h24 : null,
          changeH1: p.priceChange && typeof p.priceChange.h1 === "number" ? p.priceChange.h1 : null,
          changeM5: p.priceChange && typeof p.priceChange.m5 === "number" ? p.priceChange.m5 : null,
          changeH24: p.priceChange && typeof p.priceChange.h24 === "number" ? p.priceChange.h24 : null,
          buysH24: p.txns && p.txns.h24 ? p.txns.h24.buys : null,
          sellsH24: p.txns && p.txns.h24 ? p.txns.h24.sells : null,
          buysH1: p.txns && p.txns.h1 ? p.txns.h1.buys : null,
          sellsH1: p.txns && p.txns.h1 ? p.txns.h1.sells : null,
          pairCreatedAt: p.pairCreatedAt || null,
          dexId: p.dexId || null,
          pairAddress: p.pairAddress || null,
          url: p.url || null,
          sources: Array.from(meta.sources),
          grade: g.grade,
          risk: g.risk,
          reasons: g.reasons,
        });
      });
    }
    const order = { S: 0, A: 1, B: 2, C: 3 };
    signals.sort((a, b) => order[a.grade] - order[b.grade] || (b.liquidityUsd || 0) - (a.liquidityUsd || 0));
    const body = { ok: true,
      source: "DexScreener 公开 API（SOL/BSC/Base/ETH，站内代理兜底；新池流为浏览器直连 GT）",
      fetchedAt: new Date().toISOString(),
      note: "单源异动最高 A；S 需聪明钱/博主等独立来源共振（人工录入待接入）。C 级只记录不推送。",
      signals: signals.slice(0, 80),
    };
    const resp = json(body);
    const toCache = new Response(JSON.stringify(body), { headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()) } });
    context.waitUntil(cache.put(cacheKey, toCache));
    return resp;
  } catch (e) {
    if (hit) {
      const stale = await hit.clone().json().catch(() => null);
      if (stale) { stale.stale = true; stale.note = (stale.note || "") + "（源站限流，显示缓存信号）"; return json(stale); }
    }
    return json({ ok: false, error: String(e && e.message || e), signals: [] }, 502);
  }
}
