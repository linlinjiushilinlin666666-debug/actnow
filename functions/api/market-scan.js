// 市场触发扫描：真实公开数据，抓不到的源如实标注，不编造。
// 源：Hyperliquid（价格/K线/资金费率/持仓/溢价）、Cointelegraph+Decrypt RSS（加密新闻）、
// 金十数据快讯（公开 flash_newest.js，最新50条，只取标题摘要作触发信号并标注来源，不全文转载）、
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
// 金十快讯关键词：BTC/加密直接相关 + 高度影响 BTC 的宏观（美联储/利率/CPI/非农/ETF）
const JIN10_KEYWORDS = [
  ["比特币", "BTC 直接相关快讯"], ["BTC", "BTC 直接相关快讯"],
  ["以太坊", "ETH 相关快讯，加密市场情绪联动"], ["加密", "加密市场相关快讯"],
  ["数字货币", "数字货币相关快讯"], ["稳定币", "稳定币动向影响加密市场流动性"],
  ["爆仓", "大规模爆仓会放大单边波动"], ["清算", "清算数据反映杠杆拥挤度"],
  ["美联储", "美联储政策影响美元流动性，BTC 对流动性敏感"],
  ["鲍威尔", "美联储主席表态影响降息预期"], ["降息", "降息预期推升风险资产"],
  ["加息", "加息预期压制风险资产"], ["利率决议", "利率决议影响美元流动性"],
  ["CPI", "CPI 数据影响降息路径"], ["非农", "非农数据影响降息路径"],
  ["通胀", "通胀数据影响降息路径"], ["ETF", "ETF 资金流直接改变现货买盘"],
  ["美元指数", "美元强弱与 BTC 常呈反向"], ["美债收益率", "美债收益率上行压制风险资产估值"],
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
        draft: makeDraft(coin, "high", [
          pick(["$" + coin + " 摸到24小时新高了，现价 $" + fmt(px) + "，前高 $" + fmt(m.high24) + "，24小时 " + pct(m.chg24) + "。",
                "刚盯到 $" + coin + " 在冲24小时高点 $" + fmt(m.high24) + "，现价 $" + fmt(px) + "，这一天已经 " + pct(m.chg24) + "。",
                "$" + coin + " 把24小时高点顶穿了，现价 $" + fmt(px) + "。"], coin + "high"),
          "这种位置最容易两头打脸：真突破会逼空头止损加速，假突破回落也快。资金费率年化 " + m.fundingApr.toFixed(0) + "%，" + crowd(m) + "，费率越热追高越要小心。",
          pick(["我的观察位就一个：回踩 $" + fmt(m.high24) + " 守得住，突破才算数；跌回去站不稳，就当假突破处理，不恋战。",
                "先看回踩前高 $" + fmt(m.high24) + " 有没有承接，守住再谈延续，守不住立刻降预期。"], coin + "high2"),
        ]),
      });
      if (m.low24 && px <= m.low24 * 1.001) triggers.push({
        type: "breakout_low", coin, score: 75,
        title: coin + " 逼近/刷新24h新低 $" + fmt(m.low24),
        why: "跌破前低会触发多头止损与清算连锁，短线容易加速下探；抄底要等止跌结构，不接飞刀。",
        draft: makeDraft(coin, "low", [
          pick(["$" + coin + " 刷24小时新低了，现价 $" + fmt(px) + "，前低 $" + fmt(m.low24) + "，24小时 " + pct(m.chg24) + "。",
                "$" + coin + " 跌穿24小时低点 $" + fmt(m.low24) + "，现价 $" + fmt(px) + "，盘面有点难看。",
                "刚看到 $" + coin + " 在探24小时新低，现价 $" + fmt(px) + "。"], coin + "low"),
          "前低一破，多头止损和清算容易连成串，跌速会自己加速。资金费率年化 " + m.fundingApr.toFixed(0) + "%，" + crowd(m) + "。",
          pick(["这种位置我不接飞刀。止跌先看能不能收回 $" + fmt(m.low24) + " 上方，收不回就说明卖压还在，抄底往后放。",
                "观察位放前低 $" + fmt(m.low24) + "：收回去才有止跌的样子，继续在下面磨就别急着猜底。"], coin + "low2"),
        ]),
      });
      if (Math.abs(m.fundingApr) >= thFundingApr) triggers.push({
        type: "funding_extreme", coin, score: Math.min(95, 55 + Math.abs(m.fundingApr) / 5),
        title: coin + " 资金费率极端：年化 " + m.fundingApr.toFixed(0) + "%",
        why: m.fundingApr > 0 ? "多头付费过高说明多头拥挤，价格一旦回落，多头止损会放大跌幅（多头挤压反转）。"
                              : "空头付费过高说明空头拥挤，价格一旦反弹，空头回补会放大涨幅（轧空）。",
        draft: makeDraft(coin, "funding", [
          pick(["$" + coin + " 资金费率年化 " + m.fundingApr.toFixed(0) + "% 了，现价 $" + fmt(px) + "，24小时 " + pct(m.chg24) + "。这个费率，仓位已经很挤了。",
                "提醒一下 $" + coin + " 的费率：年化 " + m.fundingApr.toFixed(0) + "%，现价 $" + fmt(px) + "。",
                "$" + coin + " 费率热得有点过头，年化 " + m.fundingApr.toFixed(0) + "%。"], coin + "fund"),
          m.fundingApr > 0 ? "正费率这么高，等于多头每小时都在给空头交保护费。价格只要一回落，多头止损踩踏，跌幅会被自己人放大。"
                           : "负费率这么深，等于空头在给多头交保护费。价格只要一反弹，空头回补会把涨幅顶得更快，轧空就是这么来的。",
          pick(["费率极端时我先降仓位、不追单。等费率回到正常区间，或者价格给出明确失效位，再考虑动手。",
                "这种时候方向判断排第二，仓位和止损排第一。费率不降温，我宁可少赚也不站拥挤的那一边。"], coin + "fund2"),
        ]),
      });
      if (m.premium != null && Math.abs(m.premium) >= thPremium) triggers.push({
        type: "premium", coin, score: 60,
        title: coin + " 合约溢价 " + pct(m.premium) + "（标记价 vs 现货指数）",
        why: "溢价扩大说明合约买盘比现货激进，情绪偏热；溢价收敛时合约价格往往先回落。",
        draft: makeDraft(coin, "premium", [
          pick(["$" + coin + " 合约比现货贵了 " + pct(m.premium) + "，标记价 $" + fmt(px) + "，现货指数 $" + fmt(oracle) + "。",
                "有个细节：$" + coin + " 合约溢价 " + pct(m.premium) + "，标记价 $" + fmt(px) + " 已经跑在现货前面。"], coin + "prem"),
          m.premium > 0 ? "合约买盘比现货激进，说明短线情绪偏热、杠杆在追。溢价一旦收敛，合约价格往往先回落，现货跟不跟是关键。"
                        : "合约比现货便宜，说明杠杆资金偏谨慎甚至在对冲。折价收敛时，合约端容易先出现修复性反弹。",
          "观察点：溢价能不能维持。维持住说明情绪还在，快速收敛就先防短线回撤，别在情绪最热的时候加杠杆。",
        ]),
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
          draft: makeDraft(coin, "news" + title.slice(0, 20), [
            pick(["刚刷到一条消息（" + feed.name + "）：" + title.slice(0, 110),
                  feed.name + " 刚报了：" + title.slice(0, 110),
                  "这条值得留意（" + feed.name + "）：" + title.slice(0, 110)], "news" + title.slice(0, 12)),
            "为什么重要：" + kw[1] + "。消息先动情绪、后动价格，标题再劲爆，也要看 $" + coin + " 的价格和量能跟不跟。",
            pick(["我的处理很简单：先看 $" + coin + " 关键位有没有被有效突破或跌破，没确认就不追，确认了再想仓位。消息面交易，慢半拍比追错强。",
                  "先别急着下单。等 $" + coin + " 价格给出方向、费率别太挤，再决定跟不跟。"], "news2" + title.slice(0, 12)),
          ]),
        });
        if (hit >= 3) break;
      }
      sources.push({ name: feed.name + " 新闻 RSS", ok: true, note: "扫描" + items.length + "条，命中" + hit + "条" });
    } catch (e) {
      sources.push({ name: feed.name + " 新闻 RSS", ok: false, note: e.message });
    }
  }

  // ---- 金十数据快讯（公开 flash_newest.js，最新50条）----
  try {
    const res = await fetch("https://www.jin10.com/flash_newest.js", {
      headers: { "User-Agent": "Mozilla/5.0 ActNow", "Referer": "https://www.jin10.com/" },
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const text = await res.text();
    const arr = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1));
    let hit = 0;
    for (const item of arr) {
      const raw = ((item.data && item.data.title) || "") + " " + ((item.data && item.data.content) || "");
      const content = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (!content) continue;
      // 快讯时间为北京时间，近12小时内才算触发
      const pub = Date.parse(String(item.time || "").replace(" ", "T") + "+08:00");
      if (pub && now - pub > 12 * 3600e3) continue;
      const kw = JIN10_KEYWORDS.find(([k]) => content.toLowerCase().includes(k.toLowerCase()));
      if (!kw) continue;
      const coin = /以太坊|ETH/i.test(content) && coins.includes("ETH") ? "ETH" : (coins[0] || "BTC");
      // 只取标题/摘要作信号：优先【】标题，否则截取前60字，不全文转载
      const bracket = content.match(/【([^】]{4,60})】/);
      const headline = bracket ? bracket[1] : content.slice(0, 60);
      hit++;
      triggers.push({
        type: "news", coin, score: item.important ? 80 : 68, link: "https://www.jin10.com/",
        title: "金十快讯：" + headline,
        why: "命中「" + kw[0] + "」：" + kw[1] + (item.important ? "；金十标为重要快讯" : "") + "。快讯先动情绪、后动价格，看 $" + coin + " 关键位是否被有效突破/跌破再下结论。",
        draft: makeDraft(coin, "jin10" + headline.slice(0, 16), [
          pick(["金十刚报：" + headline,
                "刷到一条金十快讯：" + headline,
                "这条金十快讯值得留意：" + headline], "jin10" + headline.slice(0, 12)),
          "为什么重要：" + kw[1] + "。消息先动情绪、后动价格，标题再劲爆，也要看 $" + coin + " 的价格和量能跟不跟。",
          pick(["我的处理很简单：先看 $" + coin + " 关键位有没有被有效突破或跌破，没确认就不追，确认了再想仓位。消息面交易，慢半拍比追错强。",
                "先别急着下单。等 $" + coin + " 价格给出方向、费率别太挤，再决定跟不跟。"], "jin10b" + headline.slice(0, 12)),
        ]),
      });
      if (hit >= 3) break;
    }
    sources.push({ name: "金十数据快讯", ok: true, note: "扫描最新" + arr.length + "条，命中" + hit + "条" });
  } catch (e) {
    sources.push({ name: "金十数据快讯", ok: false, note: e.message });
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
        draft: makeDraft("BTC", "whale" + Math.round(btc), [
          pick(["链上刚动了一笔大的：" + btc.toFixed(1) + " 枚 $BTC 进了内存池，约 $" + fmt(btc * (metrics.BTC ? metrics.BTC.px : 0)) + "。",
                "盯到一笔链上大额转账：" + btc.toFixed(1) + " 枚 $BTC，价值约 $" + fmt(btc * (metrics.BTC ? metrics.BTC.px : 0)) + "。"], "whale" + Math.round(btc)),
          "大额转账本身不分多空，关键看去向：进交易所是潜在抛压，出交易所偏囤币。方向没确认之前，它只是预警，不是信号。",
          "先盯 $BTC 价格和交易所净流入有没有跟随异动。没跟随就当噪音，有跟随再调整仓位，别被一笔转账吓出单子。",
        ]),
      });
    }
    const fees = feeRes.ok ? await feeRes.json() : null;
    if (fees && fees.fastestFee >= 50) triggers.push({
      type: "onchain_fee", coin: "BTC", score: 55,
      title: "BTC 链上手续费飙升至 " + fees.fastestFee + " sat/vB",
      why: "手续费飙升说明链上转账需求激增，常伴随大额调仓或市场恐慌/亢奋，是情绪温度计。",
      draft: makeDraft("BTC", "fee", [
        pick(["$BTC 链上手续费冲到 " + fees.fastestFee + " sat/vB 了，链上明显堵起来了。",
              "链上温度计报警：$BTC 手续费 " + fees.fastestFee + " sat/vB。"], "fee"),
        "手续费飙升说明大家都在抢着转账，常伴随大额调仓。配合价格看才有意义：涨的时候堵，多半是追涨调仓；跌的时候堵，更像恐慌出逃。",
        "单看手续费不定方向。等价格方向和费率一起确认，再决定仓位，情绪最热的时候别上头。",
      ]),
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
    draft: makeDraft(coin, "move" + window + (up ? "up" : "down"), [
      pick(["$" + coin + " " + window + (up ? "拉了 " : "砸了 ") + pct(chg) + "，现价 $" + fmt(m.px) + "，24小时 " + pct(m.chg24) + "。",
            "刚盯盘看到 $" + coin + " " + window + (up ? "急涨 " : "急跌 ") + pct(chg) + "，现价 $" + fmt(m.px) + "。",
            "$" + coin + " 动起来了：" + window + " " + pct(chg) + "，现价 $" + fmt(m.px) + "。"], coin + "move" + window),
      (up ? "这种速度通常不只是现货买盘，空头止损回补也在推。资金费率年化 " + m.fundingApr.toFixed(0) + "%，" + crowd(m) + "，费率越热，追高的性价比越差。"
          : "这种速度通常有多头止损和清算在推，跌势会自己加速。资金费率年化 " + m.fundingApr.toFixed(0) + "%，" + crowd(m) + "。"),
      pick([up ? "我先不追。回踩启动位守得住再看延续，跌回去就说明这波突破失败，该认就认。"
               : "我先不抄。等止跌结构出来、价格收回跌破位再说，收不回就别接飞刀。",
            up ? "观察位放回踩：守住突破位才有第二段，守不住就降预期。仓位别在情绪最热时加满。"
               : "观察位放跌破位：收回去才谈止跌，继续在下面磨就耐心等。"], coin + "move2" + window),
    ]),
  };
}
function crowd(m) {
  if (m.fundingApr > 50) return "多头拥挤，防回落踩踏";
  if (m.fundingApr < -50) return "空头拥挤，防轧空";
  return "费率不极端，拥挤度中性";
}
// 帖子风格：合约高手口吻，三段式（异动+数字 / 为什么重要 / 观察位与失效条件），
// 多套开头结尾按币种+类型+小时轮换，避免每帖同句式（相似重复只计一篇）。
// 不喊单、不承诺收益；数字全部来自扫描数据。正文不带链接（QQ 推送与待发布队列共用同一份）。
const RISK_TAILS = [
  "个人盯盘记录，非投资建议，仓位自己管。",
  "以上只是我的观察，不构成投资建议，DYOR。",
  "行情随时变，做好止损。非投资建议。",
  "记录一下盘面，买卖自己决定，非投资建议。",
];
function pick(arr, seed) {
  const h = Math.floor(Date.now() / 3600e3); // 按小时轮换句式
  let x = h;
  for (const ch of String(seed)) x = (x * 31 + ch.charCodeAt(0)) >>> 0;
  return arr[x % arr.length];
}
function makeDraft(coin, seed, paras) {
  const tags = "$" + coin + (coin !== "BTC" ? " $BTC" : "") + " #加密货币 #合约";
  return paras.join("\n") + "\n" + pick(RISK_TAILS, seed + "risk") + " " + tags;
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
