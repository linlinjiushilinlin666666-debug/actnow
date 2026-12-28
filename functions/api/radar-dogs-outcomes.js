// 打狗 A/B 结果跟踪同步：前端浏览器直连路径把本轮 A/B 候选（只传
// chain/address/grade 声明）POST 过来，服务端一律用 DexScreener 主池
// （tokens/v1 流动性最高池）复核价格与硬门槛后才记触发价，客户端传的
// 价格不采信（防污染命中统计）。同时给未到期记录按 Dex 主池价采样回写
// 1/6/24h 最大涨/回撤。GET 只读汇总。存储 Supabase 快照为主、kvdb 兜底
// （2026-12-28 kvdb CF 出口 429；env SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY），
// 回 source/savedAt/stale/degraded 明示快照新鲜度；全不可达才 ok:false。
import { isStoppedOutRecord, outcomeKey, readOutcomeSnapshot, summarizeOutcomes, syncOutcomes }
  from "./_radar-dogs-outcomes-lib.js";

const CHAINS = ["solana", "bsc", "base", "ethereum"];
// partial 口径:价没抓全(prices<wanted)是降级;throttled>0 同样计 partial
// ——5分钟冷却内未写入新采样(sampled 不含 throttled),本轮采样不完整,
// hub steps 须 partial=1 并说明冷却,不被 prices 抓全掩盖成完整采样。
// sampled<wanted 且未被 added/throttled/carry 解释的缺口同样 partial。
export function outcomesPartialState({ wanted = 0, prices = 0, sampled = 0,
    added = 0, throttled = 0, carry = 0 } = {}) {
  const reasons = [];
  if (wanted > 0 && prices < wanted) reasons.push("prices_missing:" + prices + "/" + wanted);
  if (throttled > 0) reasons.push("throttled_cooldown:" + throttled +
    "条在5分钟采样冷却内未写入新采样");
  const accounted = sampled + added + throttled + carry;
  if (wanted > 0 && sampled < wanted && accounted < wanted)
    reasons.push("sampled_gap:sampled=" + sampled + "/wanted=" + wanted);
  return { partial: reasons.length > 0, partialReason: reasons.join(";") || null };
}
function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store" },
  });
}

// Dex 主池复核：返回 {priceUsd, grade|null, symbol, pairAddress}；
// grade 按与 radar-dogs 相同硬门槛服务端重算（liq≥30k/1h量≥10k/不追高/
// 市值流动性≤100x 才 B；A 再加无高危+1h量≥20k+买>卖），不过门只回价格采样。
// 429 攻坚（2026-12-28 12:01轮 wanted=10 fetched=0 dex_fallback_http_429）：
// CF 出口共享 IP 打 api.dexscreener.com 间歇 429，旧版批量一次+逐个备用
// 一次、无退避，同轮双 429 即 prices=0。现多端点轮换+批量+退避+限并发：
// tokens/v1 批量(10/批) -> 退避 -> latest/dex/tokens 批量 -> 退避 ->
// tokens/v1 半批(5/批,间隔) -> 退避 -> latest 逐个(并发2,上限12)。
// 429/5xx/网络错才重试轮换，尊重 Retry-After(封顶5s)；总预算18s不拖爆
// hub 25s 硬超时。stats 回 dexAttempts/dex429/endpointHits 供 steps 明示。
export function dexBackoffMs(attempt, retryAfterSec) {
  if (retryAfterSec > 0) return Math.min(5000, retryAfterSec * 1000);
  return [300, 700, 1200][Math.min(attempt, 2)] + // 短退避,预算内多轮换
    Math.floor(Math.random() * 400); // 指数退避+抖动,防同出口齐步重试
}
const DEX_BUDGET_MS = 16000; // 全局价源预算,hub硬超时20s留4s写库
export async function dexMainPools(chain, addrs, stats, opts) {
  const fetchImpl = (opts && opts.fetchImpl) || globalThis.fetch;
  const sleep = (opts && opts.sleepImpl) ||
    ((ms) => new Promise((r) => setTimeout(r, ms)));
  const deadline = (opts && opts.deadline) || Date.now() + ((opts && opts.budgetMs) || DEX_BUDGET_MS);
  const out = new Map();
  const wantedSet = new Set(addrs.map((a) =>
    chain === "solana" ? a : a.toLowerCase()));
  const ingest = (pairs) => {
    (pairs || []).forEach((p) => {
      if (!p || !p.baseToken || !p.baseToken.address) return;
      if (p.chainId && p.chainId !== chain) return; // latest无链路径,防串链
      const key = chain === "solana" ? p.baseToken.address
        : p.baseToken.address.toLowerCase();
      if (!wantedSet.has(key)) return;
      const orig = addrs.find((a) =>
        (chain === "solana" ? a : a.toLowerCase()) === key);
      const cur = out.get(orig);
      const liq = (p.liquidity && p.liquidity.usd) || 0;
      if (!cur || liq > cur._liq)
        out.set(orig, Object.assign({}, p, { _liq: liq }));
    });
  };
  // 单次请求: 成功 ingest 并回 true; 429/5xx/网络错记 stats 回 {retry,waitMs}
  const attempt = async (label, url, parse) => {
    if (stats) { stats.dexAttempts = (stats.dexAttempts || 0) + 1; }
    let r;
    try {
      r = await fetchImpl(url,
        { headers: { "user-agent": "ActNow-Radar/1.0", accept: "application/json" },
          signal: AbortSignal.timeout(Math.max(500, Math.min(4000, deadline - Date.now()))) });
    } catch (e) {
      if (stats) stats.dexErr = label + "_" + String(e && e.message || e);
      return { retry: true, waitMs: dexBackoffMs(0) };
    }
    if (!r.ok) {
      if (stats) {
        stats.dexErr = label + "_http_" + r.status;
        if (r.status === 429) stats.dex429 = (stats.dex429 || 0) + 1;
      }
      const ra = Number(r.headers && r.headers.get &&
        r.headers.get("retry-after"));
      return { retry: r.status >= 500, rateLimited: r.status === 429,
        waitMs: dexBackoffMs(0, ra > 0 ? ra : 0) }; // 首429停DEX不轮换自激
    }
    const data = await r.json().catch(() => null);
    ingest(parse(data));
    if (stats) {
      stats.endpointHits = stats.endpointHits || {};
      stats.endpointHits[label] = (stats.endpointHits[label] || 0) + 1;
    }
    return { retry: false, waitMs: 0 };
  };
  const wait = async (ms) => {
    if (ms > 0 && Date.now() + ms < deadline) await sleep(ms);
  };
  const missingOf = (batch) => batch.filter((a) => !out.has(a));
  for (let i = 0; i < addrs.length; i += 10) {
    const batch = addrs.slice(i, i + 10);
    // 1) tokens/v1 批量
    let r = await attempt("dex_tokens_v1",
      "https://api.dexscreener.com/tokens/v1/" + chain + "/" + batch.join(","),
      (d) => Array.isArray(d) ? d : []);
    // 2) latest/dex/tokens 批量轮换(同 pairs 形状,逗号多地址)
    if (!r.rateLimited && missingOf(batch).length && Date.now() < deadline) {
      await wait(r.retry ? r.waitMs : 150);
      r = await attempt("dex_latest_batch",
        "https://api.dexscreener.com/latest/dex/tokens/" +
          missingOf(batch).join(","),
        (d) => d && Array.isArray(d.pairs) ? d.pairs : []);
    }
    // 3) latest 逐个兜底:并发1+间隔400ms,上限12(13:15轮14次attempts自激429,砍半批阶段降频)
    const missing = r.rateLimited ? [] : missingOf(batch).slice(0, 12);
    if (missing.length && Date.now() < deadline) {
      await wait(dexBackoffMs(2));
      let idx = 0;
      const worker = async () => {
        while (idx < missing.length && Date.now() < deadline) {
          const addr = missing[idx++];
          const before = out.has(addr);
          await attempt("dex_fallback",
            "https://api.dexscreener.com/latest/dex/tokens/" + addr,
            (d) => d && Array.isArray(d.pairs) ? d.pairs : []);
          if (stats && !before && out.has(addr))
            stats.fallbackHit = (stats.fallbackHit || 0) + 1;
          await wait(250);
        }
      };
      await worker();
    }
  }
  const res = new Map();
  out.forEach((p, addr) => {
    const liq = p.liquidity && typeof p.liquidity.usd === "number" ? p.liquidity.usd : null;
    const volH1 = p.volume && typeof p.volume.h1 === "number" ? p.volume.h1 : 0;
    const tx = (p.txns && p.txns.h1) || { buys: 0, sells: 0 };
    const ageMs = p.pairCreatedAt ? Date.now() - p.pairCreatedAt : null;
    const chH1 = p.priceChange && typeof p.priceChange.h1 === "number" ? p.priceChange.h1 : null;
    const chH24 = p.priceChange && typeof p.priceChange.h24 === "number" ? p.priceChange.h24 : null;
    const chase = (chH24 != null && chH24 >= 200) ||
      (ageMs != null && ageMs < 3600000 && chH1 != null && chH1 >= 50);
    const chM5 = p.priceChange && typeof p.priceChange.m5 === "number" ? p.priceChange.m5 : null;
    const rugRisk = (chM5 != null && chM5 <= -50) || (chH1 != null && chH1 <= -70) ||
      (ageMs != null && ageMs < 600000) ||
      (tx.sells >= 30 && tx.sells >= tx.buys * 3 && chH1 != null && chH1 < 0);
    const mcap = p.marketCap != null ? p.marketCap : (p.fdv != null ? p.fdv : null);
    const anomaly = mcap != null && liq > 0 && mcap / liq > 100;
    const priceUsd = p.priceUsd != null && isFinite(Number(p.priceUsd)) ? Number(p.priceUsd) : null;
    let grade = null;
    if (priceUsd > 0 && liq >= 30000 && volH1 >= 10000 && !chase && !anomaly && !rugRisk)
      grade = liq >= 100000 && ageMs != null && ageMs >= 3600000 &&
        volH1 >= 20000 && tx.buys > tx.sells ? "A" : "B";
    res.set(addr, { priceUsd, grade, symbol: p.baseToken.symbol || "?",
      liquidityUsd: liq, pairAddress: p.pairAddress || null });
  });
  return res;
}

// 备用价源(2026-12-28 12:31轮多链串行各18s叠加超时):Dex缺价时
// Jupiter(solana lite-api v3批量)+GeckoTerminal simple批量并行打,谁先
// 回谁补;只补采样价不判grade(无池流动性/量不冒充A/B复核)。
const GT_NET = { solana: "solana", bsc: "bsc", base: "base", ethereum: "eth" };
export async function backupPrices(chain, addrs, stats, opts) {
  const fetchImpl = (opts && opts.fetchImpl) || globalThis.fetch;
  const sleep = (opts && opts.sleepImpl) ||
    ((ms) => new Promise((r) => setTimeout(r, ms)));
  const deadline = (opts && opts.deadline) || Date.now() + 6000;
  const out = new Map();
  if (!addrs.length || Date.now() >= deadline) return out;
  const timeout = () => AbortSignal.timeout(Math.max(500, Math.min(5000, deadline - Date.now())));
  const miss = (a, reason) => { if (stats) {
    stats.missReasons = stats.missReasons || {};
    const k = a.slice(0, 6);
    if (!stats.missReasons[k]) stats.missReasons[k] = reason;
    else if (!stats.missReasons[k].includes(reason)) stats.missReasons[k] += "+" + reason;
  } };
  const put = (a, price, src, liq) => {
    if (Number(price) > 0 && !out.has(a)) {
      out.set(a, { priceUsd: Number(price), grade: null, symbol: "?",
        liquidityUsd: liq ?? null, pairAddress: null, priceSource: src });
      if (stats) stats.backupHit = (stats.backupHit || 0) + 1;
      return true;
    } return false;
  };
  // 1) 活币:Jupiter 批量(5/批并行,防长URL/单批超时全丢;13:01 RUSH 漏采)
  //    + CoinGecko 批量并行。死池 Jupiter usdPrice=null 属天然无价,记原因。
  const jobs = [];
  if (chain === "solana") jobs.push((async () => {
    for (let i = 0; i < addrs.length; i += 5) {
    const chunk = addrs.slice(i, i + 5);
    if (i > 0) await sleep(300);
    await (async () => {
      try {
        const r = await fetchImpl("https://lite-api.jup.ag/price/v3?ids=" + chunk.join(","),
          { headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36" }, signal: timeout() });
        if (!r.ok) { chunk.forEach((a) => miss(a, "jupiter_http_" + r.status));
          throw new Error("http_" + r.status); }
        const d = await r.json();
        chunk.forEach((a) => { const v = d && d[a];
          if (!put(a, v && v.usdPrice, "jupiter", Number(v && v.liquidity) || null))
            miss(a, "jupiter_null_price"); });
      } catch (e) { chunk.forEach((a) => miss(a, "jupiter_" + String(e && e.message || e)));
        if (stats && !stats.dexErr) stats.dexErr = "jupiter_" + String(e && e.message || e); }
    })();
    }
  })());
  const CG_PLAT = { bsc: "binance-smart-chain", base: "base", ethereum: "ethereum" }; // solana实测400不打
  if (CG_PLAT[chain]) jobs.push((async () => {
    try {
      const r = await fetchImpl("https://api.coingecko.com/api/v3/simple/token_price/" +
        CG_PLAT[chain] + "?contract_addresses=" + addrs.join(",") + "&vs_currencies=usd",
        { headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36" }, signal: timeout() });
      if (!r.ok) { addrs.forEach((a) => miss(a, "cg_http_" + r.status));
        throw new Error("http_" + r.status); }
      const d = await r.json();
      addrs.forEach((a) => { const v = d && (d[a] || d[a.toLowerCase()]) && (d[a] || d[a.toLowerCase()]).usd;
        if (!put(a, v, "coingecko", null)) miss(a, "cg_null_price"); });
    } catch (e) { if (stats && !stats.dexErr) stats.dexErr = "cg_" + String(e && e.message || e); }
  })());
  await Promise.all(jobs);
  // 2) 死池/Base:GT 单发(批量逗号请求实测429,单发全200),并发2,
  //    429/5xx 退避重试一次;只补仍缺价的,不浪费配额打活币。
  const missing = addrs.filter((a) => !out.has(a));
  if (missing.length && GT_NET[chain] && Date.now() < deadline) {
    let idx = 0;
    const worker = async () => {
      while (idx < missing.length && Date.now() < deadline) {
        const a = missing[idx++];
        for (let attemptNo = 0; attemptNo < 2 && !out.has(a); attemptNo++) {
          try {
            const r = await fetchImpl("https://api.geckoterminal.com/api/v2/simple/networks/" +
              GT_NET[chain] + "/token_price/" + a,
              { headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36" }, signal: timeout() });
            if (!r.ok) { miss(a, "gt_http_" + r.status);
              if ((r.status === 429 || r.status >= 500) && attemptNo === 0 &&
                  Date.now() + 900 < deadline) { await sleep(900); continue; }
              break; }
            const d = await r.json();
            const tp = d && d.data && d.data.attributes && d.data.attributes.token_prices || {};
            const v = tp[a] != null ? tp[a] : tp[a.toLowerCase()];
            if (!put(a, v, "geckoterminal", null)) miss(a, "gt_null_price");
          } catch (e) { miss(a, "gt_" + String(e && e.message || e));
            if (attemptNo === 0 && Date.now() + 900 < deadline) await sleep(900); }
        }
      }
    };
    await Promise.all([worker(), worker()]);
  }
  // EVM RPC池价兜底(INFI Base: Dex/CG/GT在CF出口全429/403时):
  // pair getReserves+token0/decimals,quote为稳定币才折USD价。
  const RPCS = { base: ["https://mainnet.base.org", "https://base-rpc.publicnode.com", "https://base.drpc.org"],
    bsc: ["https://bsc-dataseed.binance.org"], ethereum: ["https://eth-rpc.publicnode.com"] };
  const STABLES = new Set(["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", // base USDC
    "0x55d398326f99059ff775485246999027b3197955", "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d",
    "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", "0xdac17f958d2ee523a2206206994597c13d831ec7"]);
  const stillMissing = addrs.filter((a) => !out.has(a));
  if (stillMissing.length && RPCS[chain] && opts && opts.pairByAddr && Date.now() < deadline) {
    const call = async (rpc, to, data) => {
      const r = await fetchImpl(rpc, { method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call",
          params: [{ to, data }, "latest"] }), signal: timeout() });
      if (!r.ok) throw new Error("rpc_http_" + r.status);
      const d = await r.json();
      if (!d || d.error || !d.result || d.result === "0x")
        throw new Error("rpc_" + ((d && d.error && d.error.message) || "empty"));
      return d.result;
    };
    for (const a of stillMissing) {
      const pair = opts.pairByAddr[a] || opts.pairByAddr[a.toLowerCase()];
      if (!pair) { miss(a, "rpc_no_pair"); continue; }
      let done = false;
      for (const rpc of RPCS[chain]) {
        if (done || Date.now() >= deadline) break;
        try {
          const t0hex = await call(rpc, pair, "0x0dfe1681");
          const resHex = await call(rpc, pair, "0x0902f1ac").catch(() => null);
          const token0 = "0x" + t0hex.slice(-40).toLowerCase();
          const is0 = token0 === a.toLowerCase();
          const quote = is0 ? null : token0;
          // quote地址需token1确认:token0不是目标则quote=token0;是目标则查token1
          const quoteAddr = is0
            ? "0x" + (await call(rpc, pair, "0xd21220a7")).slice(-40).toLowerCase()
            : quote;
          if (!STABLES.has(quoteAddr)) { miss(a, "rpc_quote_not_stable"); break; }
          const [decA, decQ] = await Promise.all([
            call(rpc, a, "0x313ce567"), call(rpc, quoteAddr, "0x313ce567")]);
          let price, liqUsd = null;
          if (resHex) {
            const r0 = Number(BigInt("0x" + resHex.slice(2, 66)));
            const r1 = Number(BigInt("0x" + resHex.slice(66, 130)));
            const reserveA = is0 ? r0 : r1, reserveQ = is0 ? r1 : r0;
            price = (reserveQ / 10 ** parseInt(decQ, 16)) /
              (reserveA / 10 ** parseInt(decA, 16));
            liqUsd = reserveQ / 10 ** parseInt(decQ, 16) * 2;
          } else {
            // Aerodrome/Uniswap CL池无getReserves:slot0 sqrtPriceX96折价
            const slot0 = await call(rpc, pair, "0x3850c7bd");
            const sqrt = Number(BigInt("0x" + slot0.slice(2, 66))) / 2 ** 96;
            const ratio = sqrt * sqrt; // raw token1/token0
            price = is0 ? ratio * 10 ** (parseInt(decA, 16) - parseInt(decQ, 16))
              : 1 / (ratio * 10 ** (parseInt(decQ, 16) - parseInt(decA, 16)));
          }
          if (put(a, price, "base-rpc", liqUsd)) done = true;
          else miss(a, "rpc_null_price");
        } catch (e) { miss(a, "rpc_" + String(e && e.message || e)); }
      }
    }
  }
  return out;
}

/* 定时采样入口（hub-ingest 每 15 分钟 cron 搭车调用 + 前端 POST 共用）：
   claimed 为本轮 A/B 候选声明（可空）；未到期记录一律按 Dex 主池价采样，
   与信号是否还在队列无关，保证 1/6/24h 样本持续回写不只写触发一次。 */
export async function syncOpenOutcomes(claimedIn, env, waitUntil, opts) {
  const claimed = (Array.isArray(claimedIn) ? claimedIn : [])
    .filter((x) => x && CHAINS.includes(x.chain) && outcomeKey(x.chain, x.address) &&
      (x.grade === "A" || x.grade === "B")).slice(0, 40);
  // 采样对象 = 本轮 A/B 候选 + 未到期记录（上限合计 60，按链分组查 Dex）
  let open = [], excludedStopped = 0;
  try {
    const snap = await readOutcomeSnapshot(env);
    const claimedKeys = new Set(claimed.map((x) => outcomeKey(x.chain, x.address)));
    open = Object.values(snap.records)
      .filter((r) => Date.now() - r.triggeredAt < 24 * 3600000)
      // 已止损即平仓,不进采样分母(死池 Hedwig/RUSHPAD 价源天然缺价);
      // 本轮新 claim 的同币仍采(可能新 episode)。
      .filter((r) => { const stopped = isStoppedOutRecord(r) &&
          !claimedKeys.has(outcomeKey(r.chain, r.address));
        if (stopped) excludedStopped++; return !stopped; })
      .map((r) => ({ chain: r.chain, address: r.address, pairAddress: r.pairAddress }));
  } catch (e) { /* 快照读失败 syncOutcomes 会如实回 ok:false */ }
  const wanted = new Map();
  claimed.concat(open).forEach((x) => {
    const k = outcomeKey(x.chain, x.address);
    if (k && wanted.size < 60) wanted.set(k, x);
  });
  const byChain = {};
  wanted.forEach((x) => { (byChain[x.chain] = byChain[x.chain] || []).push(x.address); });
  const claimedByKey = new Map(claimed.map((x) =>
    [outcomeKey(x.chain, x.address), x]));
  const triggers = [], prices = [], priceSources = {};
  const dexStats = { dexErr: null, fallbackHit: 0, dexAttempts: 0,
    dex429: 0, endpointHits: {} };
  const priceDeadline = Date.now() + DEX_BUDGET_MS;
  await Promise.all(Object.keys(byChain).map(async (chain) => {
    // Dex与备用价源并行抢跑(12:47轮Dex全429串行备用只补5/10):
    // Dex优先(带池复核判grade),备用只填缺价采样。
    const [pools, bak] = await Promise.all([
      dexMainPools(chain, byChain[chain], dexStats, { deadline: Math.min(priceDeadline, Date.now() + 8000) }),
      backupPrices(chain, byChain[chain], dexStats, { deadline: priceDeadline,
        pairByAddr: Object.fromEntries([...wanted.values()]
          .filter((x) => x.pairAddress).map((x) => [x.address, x.pairAddress])) }),
    ]);
    bak.forEach((v, k) => { const cur = pools.get(k);
      if (!cur || !(cur.priceUsd > 0)) pools.set(k, v); }); // Dex池在但价空也用备用价
    byChain[chain].forEach((addr) => {
      const p = pools.get(addr);
      if (!p || !(p.priceUsd > 0)) {
        const why = dexStats.missReasons && dexStats.missReasons[addr.slice(0, 6)];
        priceSources[addr.slice(0, 6)] = "missing" + (why ? "(" + why + ")" : "(dex_no_price)");
        return;
      }
      prices.push({ chain, address: addr, priceUsd: p.priceUsd,
        liquidityUsd: p.liquidityUsd, priceSource: p.priceSource || "dex" });
      priceSources[(p.symbol && p.symbol !== "?" ? p.symbol : addr.slice(0, 6))] =
        p.priceSource || "dex";
      if (p.grade) triggers.push({ chain, address: addr, symbol: p.symbol,
        pairAddress: p.pairAddress, grade: p.grade, priceUsd: p.priceUsd,
        liquidityUsd: p.liquidityUsd,
        promoted: !!(claimedByKey.get(outcomeKey(chain, addr)) || {}).promoted });
    });
  }));
  const res = await syncOutcomes(triggers, prices, { env, waitUntil, force: !!(opts && opts.force) });
  // prices<wanted(尤其=0)是采样降级,不得标健康:degraded/partial 明示,
  // hub steps 据此标 failed/degraded,不被 savedAt 心跳掩盖(12:01轮教训)。
  (res.carryKeys || []).forEach((k) => { const x = wanted.get(k); if (!x) return;
    const sym = Object.keys(priceSources).find((s2) =>
      priceSources[s2] && x.address.startsWith(s2)) || x.address.slice(0, 6);
    priceSources[sym] = (priceSources[sym] || "dex") + "_carry_stale"; });
  const { partial, partialReason } = outcomesPartialState({
    wanted: wanted.size, prices: prices.length, sampled: res.sampled ?? 0,
    added: res.added ?? 0, throttled: res.throttled ?? 0, carry: res.carry ?? 0 });
  return { ok: res.ok, added: res.added, skipped: !!res.skipped,
    claimed: claimed.length,
    verified: triggers.length, sampled: res.sampled ?? 0,
    throttled: res.throttled ?? 0, carry: res.carry ?? 0,
    wanted: wanted.size, fetched: prices.length, prices: prices.length,
    partial, partialReason, dexErr: dexStats.dexErr, fallbackHit: dexStats.fallbackHit,
    dexAttempts: dexStats.dexAttempts, dex429: dexStats.dex429, backupHit: dexStats.backupHit || 0,
    endpointHits: dexStats.endpointHits, priceSources, excludedStopped,
    missReasons: dexStats.missReasons || {},
    source: res.source || null, stale: !!res.stale,
    degraded: !!res.degraded || partial,
    savedAt: res.savedAt ? new Date(res.savedAt).toISOString() : null,
    snapshotAgeSec: res.snapshotAgeSec ?? null,
    error: res.error || null, summary: res.summary };
}

// Cache API镜像末级兜底:GET/POST成功把summary(含paperLedger)镜像进
// colo缓存;Supabase+kvdb双不可达时回stale镜像并明示cachedAt+error,
// 不编新命中率。镜像最长沿用6h,超期如实ok:false。
export const OUTCOMES_MIRROR_MAX_MS = 6 * 3600000;
const MIRROR_KEY = () => new Request("https://actnow-cache.local/radar-dogs-outcomes-summary");
function mirrorCache() { try { return caches.default; } catch (e) { return null; } }
async function mirrorPut(context, body) {
  const cache = mirrorCache(); if (!cache || !body || !body.summary) return;
  const resp = new Response(JSON.stringify(body), { headers: {
    "content-type": "application/json; charset=utf-8",
    "x-cached-at": String(Date.now()) } });
  const put = cache.put(MIRROR_KEY(), resp).catch(() => {});
  if (context && context.waitUntil) context.waitUntil(put); else await put;
}
async function mirrorGet() {
  const cache = mirrorCache(); if (!cache) return null;
  try {
    const hit = await cache.match(MIRROR_KEY()); if (!hit) return null;
    const at = Number(hit.headers.get("x-cached-at") || 0);
    if (!at || Date.now() - at > OUTCOMES_MIRROR_MAX_MS) return null;
    const body = await hit.clone().json().catch(() => null);
    return body && body.summary ? { body, at } : null;
  } catch (e) { return null; }
}

export async function onRequest(context) {
  const env = context.env || {};
  const waitUntil = context.waitUntil ? context.waitUntil.bind(context) : null;
  if (context.request.method === "GET") {
    try {
      // GET 绕 isolate 缓存直读 Supabase,连读 savedAt 一致(响应已 no-store)
      const snap = await readOutcomeSnapshot(env, { noCache: true });
      const body = { ok: true, source: snap.source,
        stale: snap.stale, degraded: snap.degraded,
        savedAt: snap.savedAt ? new Date(snap.savedAt).toISOString() : null,
        snapshotAgeSec: snap.snapshotAgeSec, error: snap.error,
        note: snap.stale
          ? "快照stale(保存时间见savedAt/降级兜底),非实时结算"
          : "Supabase快照为主、kvdb兜底;采样轮次口径见summary.note",
        summary: summarizeOutcomes(snap.records) };
      await mirrorPut(context, body);
      return json(body);
    } catch (e) {
      const err = String((e && e.message) || e);
      const mirror = await mirrorGet();
      if (mirror) return json({ ok: true, degraded: true, stale: true,
        source: "cache-mirror radar-dogs-outcomes-summary",
        cachedAt: new Date(mirror.at).toISOString(),
        savedAt: mirror.body.savedAt || null, error: err,
        note: "Supabase+kvdb限流/不可达,显示Cache镜像stale summary(含paperLedger),非实时结算",
        summary: mirror.body.summary });
      return json({ ok: false, stale: true, degraded: true,
        error: err, summary: null });
    }
  }
  if (context.request.method !== "POST")
    return json({ ok: false, error: "method-not-allowed" }, 405);
  let raw = null;
  try { raw = await context.request.json(); } catch (e) { /* 非 JSON 按空处理 */ }
  const res = await syncOpenOutcomes(
    raw && Array.isArray(raw.signals) ? raw.signals : [], env, waitUntil,
    { force: true }); // force绕isolate节流,逐条5min节流仍在,sampled只算实际写入
  if (res.summary) await mirrorPut(context,
    { ok: res.ok, source: res.source, savedAt: res.savedAt, summary: res.summary });
  return json(res);
}
