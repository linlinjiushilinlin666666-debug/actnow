// 市场触发扫描：真实公开数据，抓不到的源如实标注，不编造。
// 源：Hyperliquid（价格/K线/资金费率/持仓/溢价）、Cointelegraph+Decrypt RSS（加密新闻）、
// mempool.space（BTC 链上大额转账/手续费拥堵）。CoinDesk RSS 实测 429，未接入；
// Whale Alert/Etherscan 无免费无 key 接口，链上异动以 mempool.space 为准，标注待接入项。
const NEWS_FEEDS = [
  { name: "Cointelegraph", url: "https://cointelegraph.com/rss" },
  { name: "Decrypt", url: "https://decrypt.co/feed" },
];
const KEYWORDS = [
  ["ETF", "ETF 资金流直接改变现货买盘"], ["SEC", "监管动作影响合规预期"],
  ["Federal Reserve", "美联储政策影响美元流动性"], ["rate cut", "降息预期推升风险资产"],
  ["rate hike", "加息预期压制风险资产"], ["inflation", "通胀数据影响降息路径"],
  ["CPI", "CPI 数据影响降息路径"], ["hack", "安全事件打击市场信心"],
  ["exploit", "安全事件打击市场信心"], ["stolen", "被盗事件可能带来抛压"],
  ["liquidat", "大规模清算会放大单边波动"], ["unlock", "代币解锁带来潜在抛压"],
  ["listing", "上所消息带来增量买盘预期"], ["delist", "下架消息带来抛压"],
  ["ban", "监管禁令冲击市场情绪"], ["lawsuit", "诉讼消息影响合规预期"],
  ["approval", "获批消息提振预期"], ["BlackRock", "机构资金动向影响现货买盘"],
  ["whale", "巨鲸动向可能预示大额买卖"], ["outflow", "资金流出交易所通常偏囤币"],
  ["inflow", "资金流入交易所可能预示抛压"],
  ["sanction", "制裁消息影响交易所与资金通道"], ["interest rate", "利率变化影响美元流动性与风险资产"],
  ["breach", "安全事件打击市场信心"], ["theft", "盗窃事件可能带来抛压与信心冲击"],
  ["license", "牌照消息影响合规与增量资金预期"], ["treasury", "机构/项目金库动向影响供需预期"],
];
const COIN_NAMES = { BTC: ["bitcoin", "btc"], ETH: ["ethereum", "eth"], SOL: ["solana", "sol"],
  XRP: ["xrp", "ripple"], DOGE: ["dogecoin", "doge"], BNB: ["bnb", "binance coin"],
  ADA: ["cardano", "ada"], LINK: ["chainlink", "link"], AVAX: ["avalanche", "avax"] };

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const coins = (u.searchParams.get("coins") || "BTC,ETH,SOL").split(",")
    .map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 8);
  const th15 = num(u.searchParams.get("th15"), 0.8);
  const th60 = num(u.searchParams.get("th60"), 1.5);
  const thFundingApr = num(u.searchParams.get("thFundingApr"), 50);
  const thPremium = num(u.searchParams.get("thPremium"), 0.3);
  const thWhaleBtc = num(u.searchParams.get("thWhaleBtc"), 50);
  const sources = [], triggers = [], metrics = {};
  const now = Date.now();

  // ---- Hyperliquid ----
  try {
    const res = await fetch("https://api.hyperliquid.xyz/info", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "metaAndAssetCtxs" }),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    const universe = data[0].universe, ctxs = data[1];
    for (const coin of coins) {
      const i = universe.findIndex((x) => x.name === coin);
      if (i < 0 || !ctxs[i]) { sources.push({ name: "Hyperliquid " + coin, ok: false, note: "无此合约" }); continue; }
      const c = ctxs[i];
      const px = parseFloat(c.markPx), oracle = parseFloat(c.oraclePx);
      const fundingHr = parseFloat(c.funding);
      const m = {
        px, oracle, fundingHr, fundingApr: fundingHr * 24 * 365 * 100,
        oi: parseFloat(c.openInterest), oiUsd: parseFloat(c.openInterest) * px,
        premium: oracle ? (px / oracle - 1) * 100 : null,
        chg24: parseFloat(c.prevDayPx) ? (px / parseFloat(c.prevDayPx) - 1) * 100 : null,
        dayVolUsd: parseFloat(c.dayNtlVlm),
      };
      // 15m K线 24h
      try {
        const cr = await fetch("https://api.hyperliquid.xyz/info", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval: "15m", startTime: now - 25 * 3600e3, endTime: now } }),
        });
        const candles = await cr.json();
        if (Array.isArray(candles) && candles.length > 5) {
          const closes = candles.map((k) => parseFloat(k.c));
          const last = closes[closes.length - 1];
          m.chg15 = (last / closes[closes.length - 2] - 1) * 100;
          m.chg60 = (last / closes[Math.max(0, closes.length - 5)] - 1) * 100;
          m.high24 = Math.max(...candles.map((k) => parseFloat(k.h)));
          m.low24 = Math.min(...candles.map((k) => parseFloat(k.l)));
        }
      } catch (e) { /* K线失败只丢价格异动，指标仍在 */ }
      metrics[coin] = m;

      if (m.chg15 != null && Math.abs(m.chg15) >= th15) triggers.push(priceTrigger(coin, m, "15分钟", m.chg15, th15));
      else if (m.chg60 != null && Math.abs(m.chg60) >= th60) triggers.push(priceTrigger(coin, m, "1小时", m.chg60, th60));
      if (m.high24 && px >= m.high24 * 0.999) triggers.push({
        type: "breakout_high", coin, score: 75,
        title: coin + " 逼近/刷新24h新高 $" + fmt(m.high24),
        why: "突破前高会触发空头止损和追涨买盘，短线容易加速；假突破则回落也快，看回踩是否守住前高。",
        draft: draft(coin, "$" + coin + " 冲到24h新高附近 $" + fmt(px) + "（24h高 $" + fmt(m.high24) + "），24h " + pct(m.chg24) + "。突破成立看回踩守不守得住前高，守不住就是假突破。资金费率年化 " + m.fundingApr.toFixed(0) + "%，" + crowd(m) + "。"),
      });
      if (m.low24 && px <= m.low24 * 1.001) triggers.push({
        type: "breakout_low", coin, score: 75,
        title: coin + " 逼近/刷新24h新低 $" + fmt(m.low24),
        why: "跌破前低会触发多头止损与清算连锁，短线容易加速下探；抄底要等止跌结构，不接飞刀。",
        draft: draft(coin, "$" + coin + " 跌到24h新低附近 $" + fmt(px) + "（24h低 $" + fmt(m.low24) + "），24h " + pct(m.chg24) + "。跌破前低先防清算连锁，止跌要看能不能收回前低上方。资金费率年化 " + m.fundingApr.toFixed(0) + "%，" + crowd(m) + "。"),
      });
      if (Math.abs(m.fundingApr) >= thFundingApr) triggers.push({
        type: "funding_extreme", coin, score: Math.min(95, 55 + Math.abs(m.fundingApr) / 5),
        title: coin + " 资金费率极端：年化 " + m.fundingApr.toFixed(0) + "%",
        why: m.fundingApr > 0 ? "多头付费过高说明多头拥挤，价格一旦回落，多头止损会放大跌幅（多头挤压反转）。"
                              : "空头付费过高说明空头拥挤，价格一旦反弹，空头回补会放大涨幅（轧空）。",
        draft: draft(coin, "$" + coin + " 资金费率年化冲到 " + m.fundingApr.toFixed(0) + "%（现价 $" + fmt(px) + "，24h " + pct(m.chg24) + "）。" +
          (m.fundingApr > 0 ? "多头太挤，追高等于给空头付费，回落时止损会踩踏。" : "空头太挤，追空等于给多头付费，反弹时回补会轧空。") +
          "拥挤度极端时方向不重要，仓位和止损才重要。"),
      });
      if (m.premium != null && Math.abs(m.premium) >= thPremium) triggers.push({
        type: "premium", coin, score: 60,
        title: coin + " 合约溢价 " + pct(m.premium) + "（标记价 vs 现货指数）",
        why: "溢价扩大说明合约买盘比现货激进，情绪偏热；溢价收敛时合约价格往往先回落。",
        draft: draft(coin, "$" + coin + " 合约标记价 $" + fmt(px) + "，比现货指数溢价 " + pct(m.premium) + "。合约比现货热，短线情绪偏亢奋，溢价收敛就是回调信号之一。"),
      });
    }
    sources.push({ name: "Hyperliquid 行情/费率/持仓", ok: true, note: coins.join("/") });
  } catch (e) {
    sources.push({ name: "Hyperliquid 行情/费率/持仓", ok: false, note: e.message });
  }

  // ---- 加密新闻 RSS ----
  for (const feed of NEWS_FEEDS) {
    try {
      const res = await fetch(feed.url, { headers: { "User-Agent": "Mozilla/5.0 ActNow" } });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const xml = await res.text();
      const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 30);
      let hit = 0;
      for (const [, block] of items) {
        const title = clean(tag(block, "title"));
        const link = clean(tag(block, "link"));
        const pub = Date.parse(tag(block, "pubDate") || "");
        if (!title || (pub && now - pub > 24 * 3600e3)) continue;
        const low = title.toLowerCase();
        const kw = KEYWORDS.find(([k]) => low.includes(k.toLowerCase()));
        if (!kw) continue;
        const coin = coins.find((c) => (COIN_NAMES[c] || [c.toLowerCase()]).some((n) => low.includes(n))) || coins[0] || "BTC";
        hit++;
        triggers.push({
          type: "news", coin, score: 65, link,
          title: "新闻触发：" + title,
          why: "命中「" + kw[0] + "」：" + kw[1] + "。新闻先动情绪、后动价格，看 $ " + coin + " 关键位是否被有效突破/跌破再下结论。",
          draft: draft(coin, "刚出消息：" + title + "（" + feed.name + "）。这类消息的根本影响是" + kw[1] + "。先看 $" + coin + " 价格有没有跟随、量能跟不跟得上，没确认前不追。原文：" + link),
        });
        if (hit >= 3) break;
      }
      sources.push({ name: feed.name + " 新闻 RSS", ok: true, note: "扫描" + items.length + "条，命中" + hit + "条" });
    } catch (e) {
      sources.push({ name: feed.name + " 新闻 RSS", ok: false, note: e.message });
    }
  }

  // ---- 链上：mempool.space ----
  try {
    const [recentRes, feeRes] = await Promise.all([
      fetch("https://mempool.space/api/mempool/recent"),
      fetch("https://mempool.space/api/v1/fees/recommended"),
    ]);
    if (!recentRes.ok) throw new Error("HTTP " + recentRes.status);
    const recent = await recentRes.json();
    const big = (Array.isArray(recent) ? recent : []).filter((t) => t.value / 1e8 >= thWhaleBtc);
    for (const t of big.slice(0, 2)) {
      const btc = t.value / 1e8;
      triggers.push({
        type: "onchain_whale", coin: "BTC", score: 70,
        title: "链上大额转账 " + btc.toFixed(1) + " BTC 待确认",
        why: "大额转账若转入交易所可能预示抛压，转出则偏囤币；方向未确认前只是预警，不单独作为交易依据。",
        draft: draft("BTC", "链上异动：刚有一笔 " + btc.toFixed(1) + " BTC（约 $" + fmt(btc * (metrics.BTC ? metrics.BTC.px : 0)) + "）转账进内存池。进所是抛压预警、出所是囤币信号，方向确认前先盯盘不下单。tx: " + t.txid.slice(0, 16) + "…"),
      });
    }
    const fees = feeRes.ok ? await feeRes.json() : null;
    if (fees && fees.fastestFee >= 50) triggers.push({
      type: "onchain_fee", coin: "BTC", score: 55,
      title: "BTC 链上手续费飙升至 " + fees.fastestFee + " sat/vB",
      why: "手续费飙升说明链上转账需求激增，常伴随大额调仓或市场恐慌/亢奋，是情绪温度计。",
      draft: draft("BTC", "$BTC 链上手续费冲到 " + fees.fastestFee + " sat/vB，链上明显拥堵。手续费是情绪温度计，配合价格方向看：涨+拥堵是追涨调仓，跌+拥堵是恐慌出逃。"),
    });
    sources.push({ name: "mempool.space 链上扫描", ok: true, note: "大额阈值 " + thWhaleBtc + " BTC，本次命中 " + big.length + " 笔" });
  } catch (e) {
    sources.push({ name: "mempool.space 链上扫描", ok: false, note: e.message });
  }
  sources.push({ name: "Whale Alert / Etherscan 巨鲸监控", ok: false, note: "待接入：无免费无 key 接口" });
  sources.push({ name: "宏观日历 CPI/FOMC", ok: false, note: "待接入：需日历数据源" });
  sources.push({ name: "CoinDesk 新闻 RSS", ok: false, note: "实测 429 限流，未接入" });

  triggers.sort((a, b) => b.score - a.score);
  return json({ ok: true, scannedAt: new Date(now).toISOString(), coins, metrics, triggers, sources });
}

function priceTrigger(coin, m, window, chg, th) {
  const up = chg >= 0;
  return {
    type: "price_move_" + (window === "15分钟" ? "15m" : "1h"), coin,
    score: Math.min(98, 60 + Math.abs(chg) * 12),
    title: coin + " " + window + (up ? "急涨 " : "急跌 ") + pct(chg) + "（阈值 " + th + "%）",
    why: up ? "短时急涨常由空头止损/回补推动，追涨成本高；看回踩守不守住突破位、费率是否过热。"
            : "短时急跌常由多头止损/清算推动，抄底要等止跌；看能否收回跌破位、费率是否转负过头。",
    draft: draft(coin, "$" + coin + " " + window + (up ? "急涨 " : "急跌 ") + pct(chg) + "，现价 $" + fmt(m.px) +
      "，24h " + pct(m.chg24) + "，资金费率年化 " + m.fundingApr.toFixed(0) + "%。" +
      (up ? "这种速度多半有空头回补，追高先想好失效位：跌回启动位就说明突破失败。" : "这种速度多半有多头清算，抄底先等止跌：收不回跌破位就别接。") +
      crowd(m) + "。"),
  };
}
function crowd(m) {
  if (m.fundingApr > 50) return "多头拥挤，防回落踩踏";
  if (m.fundingApr < -50) return "空头拥挤，防轧空";
  return "费率不极端，拥挤度中性";
}
function draft(coin, body) {
  return body + " 非投资建议，DYOR。#加密货币 $" + coin;
}
function tag(block, name) {
  const m = block.match(new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">"));
  return m ? m[1] : "";
}
function clean(s) {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
}
function num(v, d) { const n = parseFloat(v); return isFinite(n) && n > 0 ? n : d; }
function fmt(n) { return n >= 100 ? Math.round(n).toLocaleString("en-US") : (+n).toFixed(2); }
function pct(n) { return (n >= 0 ? "+" : "") + (+n).toFixed(2) + "%"; }
function json(obj) {
  return new Response(JSON.stringify(obj), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
