// 市场触发扫描：真实公开数据，抓不到的源如实标注，不编造。
// 发文规则 定稿版 v2026-12-20（骨架：发生时间→上次同类事件及后果→本质原因→
// 这很可能预示什么→对现在市场的影响带数据→我的应对；排版见 layoutParas 注释）：优先级 P1 新闻（金十/名人/英文加密新闻）> P2 链上与价格异动
// > P3 数据分析补足（多空比/乖离率/拥挤度，每日目标 5 篇，新闻不够用数据补）。
// 草稿 IP 化：第一人称、明确观点+真实数据+观察位/失效条件；消息先核实溯源，
// 文中不写「据XX报道」式溯源，只讲观点；不喊单不承诺收益，保留一句合规底线。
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
// 歧义词教训（2026-12-20 误推「重庆江龙高速建成通车 加密三峡库区高速路网」）：
// 「加密」在基建语境是「加密集」（加密路网/加密布局/加密巡查），数据加密也是
// 另一回事；「清算」有银行清算/资金清算，「ETF」有黄金/科创 ETF。歧义词一律
// 要求加密语境共现才命中，无歧义的强词（比特币/数字货币/稳定币/爆仓/宏观）直达。
// __NEWS_FILTER_START__
const JIN10_KEYWORDS = [
  ["比特币", "BTC 直接相关快讯"], ["BTC", "BTC 直接相关快讯"],
  ["以太坊", "ETH 相关快讯，加密市场情绪联动"],
  ["数字货币", "数字货币相关快讯"], ["稳定币", "稳定币动向影响加密市场流动性"],
  ["爆仓", "大规模爆仓会放大单边波动"],
  ["美联储", "美联储政策影响美元流动性，BTC 对流动性敏感"],
  ["鲍威尔", "美联储主席表态影响降息预期"], ["降息", "降息预期推升风险资产"],
  ["加息", "加息预期压制风险资产"], ["利率决议", "利率决议影响美元流动性"],
  ["CPI", "CPI 数据影响降息路径"], ["非农", "非农数据影响降息路径"],
  ["通胀", "通胀数据影响降息路径"],
  ["美元指数", "美元强弱与 BTC 常呈反向"], ["美债收益率", "美债收益率上行压制风险资产估值"],
];
// 「加密」须共现的加密语境（货币/资产/市场/BTC 等）
const CRYPTO_CONTEXT = /货币|资产|市场|行业|领域|交易|交易所|区块链|代币|币圈|挖矿|矿工|钱包|稳定币|比特币|以太坊|BTC|ETH|ETF|合约|杠杆|爆仓|清算|托管|储备/i;
// 基建搭配：加密+路网/高速/库区/交通等（中间可隔地名，如「加密三峡库区高速路网」）；
// 紧跟加密语境词的不算基建（「加密资产市场高速增长」不能误剔）
const JIN10_INFRA = /加密(?!货币|资产|市场|行业|领域|交易|区块链|代币|ETF)[^，。；：、]{0,10}?(路网|高速|公路|铁路|航线|库区|交通|巡查|巡逻|防控|排查|网点|站点|班次|布局)/g;
function jin10Match(content) {
  const low = content.toLowerCase();
  const strong = JIN10_KEYWORDS.find(([k]) => low.includes(k.toLowerCase()));
  if (strong) return strong;
  // 歧义词：先剔基建搭配，再要求语境共现
  const cleaned = content.replace(JIN10_INFRA, " ");
  if (cleaned.includes("加密") && CRYPTO_CONTEXT.test(cleaned))
    return ["加密", "加密市场相关快讯"];
  if (cleaned.includes("清算") && /爆仓|合约|杠杆|多头|空头|BTC|比特币|加密|交易所|期货|永续|币圈/i.test(cleaned))
    return ["清算", "清算数据反映杠杆拥挤度"];
  if (/ETF/i.test(cleaned) && /比特币|以太坊|BTC|ETH|加密|数字货币|稳定币/i.test(cleaned))
    return ["ETF", "ETF 资金流直接改变现货买盘"];
  return null;
}
// X 名人关键词：英文按词边界匹配（防 generate 含 rate、method 含 eth 子串误命中），
// 中文不用裸「币」（人民币）和裸「加密」（加密路网），只用无歧义说法。
const CELEB_KEYWORDS_EN = ["bitcoin", "btc", "crypto", "ethereum", "eth", "bnb", "doge", "solana", "etf", "fed", "rate", "tariff", "dollar", "treasury", "stablecoin", "blockchain", "market", "stock", "inflation"];
const CELEB_KEYWORDS_ZH = ["比特币", "加密货币", "加密资产", "加密市场", "稳定币", "区块链"];
function celebMatch(title) {
  const low = title.toLowerCase();
  return CELEB_KEYWORDS_EN.some((k) => new RegExp("\\b" + k + "\\b").test(low)) ||
    CELEB_KEYWORDS_ZH.some((k) => title.includes(k));
}
// __NEWS_FILTER_END__
// X 名人监控：公开 Nitter RSS 镜像（实测 2026-12-20 xcopy.uk 可抓，镜像随时可能失效，
// 抓不到如实标注待接入；替代信号是新闻源转述名人言论的关键词命中）。
// 只抓能左右市场的人，关键词过滤加密/市场相关，日常闲聊不触发。
const X_INSTANCES = ["https://xcopy.uk"];
const CELEBS = [
  { name: "赵长鹏 CZ", handle: "cz_binance" },
  { name: "马斯克", handle: "elonmusk" },
  { name: "特朗普", handle: "realDonaldTrump" },
  { name: "Vitalik", handle: "VitalikButerin" },
  { name: "孙宇晨", handle: "justinsuntron" },
  { name: "Saylor", handle: "saylor" },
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
  const sources = [], metrics = {};
  let triggers = [];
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
      if (coin === "BTC") {
        try {
          const hr = await fetch("https://api.hyperliquid.xyz/info", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval: "1h", startTime: now - 8 * 24 * 3600e3, endTime: now } }),
          });
          const hc = await hr.json();
          if (Array.isArray(hc) && hc.length > 80) {
            const closes = hc.map((k) => parseFloat(k.c));
            const ma = (n) => closes.slice(-n).reduce((a, b) => a + b, 0) / n;
            m.ma24 = ma(24); m.ma72 = ma(72);
            m.bias24 = (px / m.ma24 - 1) * 100; // 乖离率：现价偏离24h均线
            m.bias72 = (px / m.ma72 - 1) * 100;
          }
        } catch (e) { /* 乖离率失败只丢该数据帖 */ }
      }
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
        const desc = clean(tag(block, "description")).replace(/<[^>]+>/g, " ");
        const link = clean(tag(block, "link"));
        const pub = Date.parse(tag(block, "pubDate") || "");
        if (!title || (pub && now - pub > 24 * 3600e3)) continue;
        const low = title.toLowerCase();
        const kw = KEYWORDS.find(([k]) => low.includes(k.toLowerCase()));
        if (!kw) continue;
        const coin = coins.find((c) => (COIN_NAMES[c] || [c.toLowerCase()]).some((n) => low.includes(n))) || coins[0] || "BTC";
        const cls = classifyNews(title, desc);
        hit++;
        triggers.push({
          type: "news", coin, score: 65, link, source: feed.name, pub: pub || null,
          title: "新闻触发：" + title,
          why: "命中「" + kw[0] + "」：" + kw[1] + (cls.kind === "report" ? "；这是报告/累计统计口径（" + cls.period + "），不是刚发生的新事件" : "") + "。新闻先动情绪、后动价格，看 $" + coin + " 关键位是否被有效突破/跌破再下结论。",
          draft: newsDraft(coin, "news" + title.slice(0, 20), {
            when: timeLabel(pub, now), headline: zhHeadline(title, kw[1]), kind: cls.kind, period: cls.period,
            essence: cls.kind === "report" ? "累计数字反映的是统计期内的总暴露，不是单日新增；" + kw[1] : kw[1],
            implication: "资金会先按这个方向重新定价 $" + coin + "，但持续性要看后续数据和价格确认",
            impact: "价格和量能跟上，这条消息才算真变量；不跟，就是一闪而过的噪音。",
            response: pick(["我先看 $" + coin + " 关键位有没有被有效突破或跌破。没确认我不动，确认了再谈仓位——消息面交易，慢半拍比追错强。",
                            "我不急着下单。等 $" + coin + " 价格给出方向、费率别太挤，我再决定跟不跟。"], "news2" + title.slice(0, 12)),
          }, metrics),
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
      const kw = jin10Match(content);
      if (!kw) continue;
      const coin = /以太坊|ETH/i.test(content) && coins.includes("ETH") ? "ETH" : (coins[0] || "BTC");
      // 只取标题/摘要作信号：优先【】标题，否则截取前60字，不全文转载
      const bracket = content.match(/【([^】]{4,60})】/);
      const headline = bracket ? bracket[1] : content.slice(0, 60);
      hit++;
      triggers.push({
        type: "news", coin, score: item.important ? 80 : 68, link: "https://www.jin10.com/", source: "金十快讯", pub: pub || null,
        title: "金十快讯：" + headline,
        why: "命中「" + kw[0] + "」：" + kw[1] + (item.important ? "；金十标为重要快讯" : "") + "。快讯先动情绪、后动价格，看 $" + coin + " 关键位是否被有效突破/跌破再下结论。",
        draft: newsDraft(coin, "jin10" + headline.slice(0, 16), {
          when: timeLabel(pub, now), headline, ...classifyNews(headline, content),
          essence: kw[1],
          implication: "短线资金会先交易这个预期，$" + coin + " 的方向要等价格和量能确认",
          impact: "快讯先动情绪、后动价格，量能跟上才算真变量，不跟就是噪音。",
          response: pick(["我先看 $" + coin + " 关键位有没有被有效突破或跌破。没确认我不动，确认了再谈仓位。",
                          "我不追第一根K线。等 $" + coin + " 方向确认、费率不挤，我再决定跟不跟。"], "jin10b" + headline.slice(0, 12)),
        }, metrics),
      });
      if (hit >= 3) break;
    }
    sources.push({ name: "金十数据快讯", ok: true, note: "扫描最新" + arr.length + "条，命中" + hit + "条" });
  } catch (e) {
    sources.push({ name: "金十数据快讯", ok: false, note: e.message });
  }


  // ---- X 名人消息（公开 RSS 镜像，关键词过滤）----
  {
    let okCount = 0, hit = 0;
    for (const celeb of CELEBS) {
      let xml = null;
      for (const inst of X_INSTANCES) {
        try {
          const res = await fetch(inst + "/" + celeb.handle + "/rss", { headers: { "User-Agent": "Mozilla/5.0 ActNow" } });
          if (res.ok) { const t = await res.text(); if (t.includes("<item>")) { xml = t; break; } }
        } catch (e) { /* 镜像失效换下一个 */ }
      }
      if (!xml) continue;
      okCount++;
      const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 10);
      for (const [, block] of items) {
        const title = clean(tag(block, "title")).replace(/^RT by @\w+:\s*/, "");
        const pub = Date.parse(tag(block, "pubDate") || "");
        if (!title || title.length < 12 || (pub && now - pub > 12 * 3600e3)) continue;
        if (!celebMatch(title)) continue;
        const coin = /ethereum|\beth\b/i.test(title) && coins.includes("ETH") ? "ETH"
          : /\bbnb\b/i.test(title) && coins.includes("BNB") ? "BNB" : (coins[0] || "BTC");
        hit++;
        triggers.push({
          type: "celeb", coin, score: 82, priority: 1, source: celeb.name, pub: pub || null,
          title: celeb.name + " 发声：" + title.slice(0, 60),
          why: celeb.name + " 是能左右市场情绪的人，其加密/市场相关发言常引发跟随交易；先看 $" + coin + " 价格是否跟随，名人喊话不等于趋势。",
          draft: newsDraft(coin, "celeb" + celeb.handle + title.slice(0, 14), {
            when: timeLabel(pub, now), headline: zhHeadline(title, "", celeb.name).startsWith(celeb.name) ? zhHeadline(title, "", celeb.name) : celeb.name + "开口了：" + zhHeadline(title, "", celeb.name), kind: "event",
            essence: "这种级别的人发言，动的是市场情绪和跟随资金，不是基本面本身",
            implication: "跟随资金会先冲一波，$" + coin + " 能不能走出趋势，要看量和关键位，不看转发量",
            impact: "名人效应来得快去得也快，价格不跟，热度就是噪音。",
            response: pick(["我先看 $" + coin + " 有没有放量突破关键位。有，我顺势小仓跟；没有，就当情绪噪音，不追。",
                            "我的处理：不追第一波。等 $" + coin + " 回踩确认承接，再决定。被名人一句话带节奏，是散户最贵的习惯。"], "celeb2" + title.slice(0, 12)),
          }, metrics),
        });
        break; // 每人每轮最多一条
      }
    }
    sources.push({ name: "X 名人消息（CZ/马斯克/特朗普/Vitalik/孙宇晨/Saylor）", ok: okCount > 0,
      note: okCount ? "RSS镜像抓到 " + okCount + "/" + CELEBS.length + " 人，关键词命中 " + hit + " 条（镜像不稳定，失效自动标注）"
                     : "待接入：RSS镜像当前不可达，靠新闻源转述名人言论兜底" });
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

  // ---- P3 数据分析补足帖（每日目标5篇，新闻不够用这3个方面补）----
  // 选型理由：①多空比看散户站队（反向指标）②乖离率看价格偏离均线（均值回归）
  // ③费率+持仓+溢价看杠杆拥挤度（清算风险）。三者分别对应情绪、位置、杠杆，互不重复。
  const dataPosts = [];
  const btc = metrics.BTC;
  try {
    const r = await fetch("https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=BTC&period=1H");
    if (!r.ok) throw new Error("HTTP " + r.status);
    const j = await r.json();
    const rows = (j.data || []).map((x) => parseFloat(x[1])).filter(isFinite);
    if (rows.length > 24) {
      const cur = rows[0], dayAgo = rows[24];
      const longPct = cur / (1 + cur) * 100;
      dataPosts.push({
        type: "data_longshort", coin: "BTC", score: 50, priority: 3,
        title: "数据帖·多空比 BTC " + cur.toFixed(2) + "（多头账户约 " + longPct.toFixed(0) + "%）",
        why: "多空账户比看散户站队方向，极端一边倒时常是反向指标；与价格方向背离时信号更强。",
        draft: makeDraft("BTC", "ls" + Math.round(cur * 100), [
          "看个数据：$BTC 多空账户比 " + cur.toFixed(2) + "，多头账户约占 " + longPct.toFixed(0) + "%，24小时前是 " + dayAgo.toFixed(2) + "。现价 $" + fmt(btc ? btc.px : 0) + "。",
          cur > 1.8 ? "散户明显一边倒做多。这种站队我反而警惕：多头太挤，价格一回落止损踩踏，跌幅会被放大。拥挤的方向，赔率通常不好。"
            : cur < 0.8 ? "空头站队偏多。空头太挤的时候，一根阳线就能触发回补，轧空往往来得突然，追空先想好退路。"
            : "多空还没到一边倒，散户情绪中性。这种时候数据不给方向，别硬编观点，等价格走到关键位。",
          "我的用法：多空比只当温度计，不当扳机。方向还是看价格结构，温度极端时我先减仓位。",
        ]),
      });
      sources.push({ name: "OKX BTC 多空账户比", ok: true, note: "当前 " + cur.toFixed(2) });
    } else throw new Error("数据不足");
  } catch (e) {
    sources.push({ name: "OKX BTC 多空账户比", ok: false, note: e.message + "（币安多空比接口地区受限，改用 OKX 公开接口）" });
  }
  if (btc && btc.bias24 != null) {
    dataPosts.push({
      type: "data_bias", coin: "BTC", score: 50, priority: 3,
      title: "数据帖·乖离率 BTC 偏离24h均线 " + pct(btc.bias24),
      why: "乖离率看价格偏离均线多远，偏离过大有均值回归压力；趋势强时乖离可长期维持，需配合结构。",
      draft: makeDraft("BTC", "bias" + Math.round(btc.bias24 * 10), [
        "量一下位置：$BTC 现价 $" + fmt(btc.px) + "，24小时均线 $" + fmt(btc.ma24) + "，乖离率 " + pct(btc.bias24) + "；72小时均线 $" + fmt(btc.ma72) + "，乖离 " + pct(btc.bias72) + "。",
        Math.abs(btc.bias24) > 3 ? "偏离已经不小，价格像橡皮筋拉过头，均值回归的压力在累积。这种位置追单，等于替别人抬轿子。"
          : Math.abs(btc.bias24) > 1.5 ? "偏离中等，趋势还在但追高性价比一般。回踩均线不破，才是舒服的上车点。"
          : "价格贴着均线走，乖离不大，说明多空还在拉锯。这种位置方向没选出来，硬做就是给交易所交手续费。",
        "我的观察位：24小时均线 $" + fmt(btc.ma24) + "。站稳它上方偏多看，跌破收不回就降预期，均线就是我的失效线。",
      ]),
    });
  }
  if (btc) {
    dataPosts.push({
      type: "data_crowding", coin: "BTC", score: 50, priority: 3,
      title: "数据帖·拥挤度 BTC 费率年化 " + btc.fundingApr.toFixed(0) + "% 持仓 $" + fmt(btc.oiUsd / 1e9) + "B",
      why: "资金费率+未平仓量+合约溢价三件套看杠杆拥挤度，拥挤度决定清算连锁的烈度。",
      draft: makeDraft("BTC", "crowd" + Math.round(btc.fundingApr), [
        "扒一下杠杆面：$BTC 资金费率年化 " + btc.fundingApr.toFixed(0) + "%，未平仓量约 $" + (btc.oiUsd / 1e9).toFixed(2) + "B，合约溢价 " + pct(btc.premium || 0) + "，现价 $" + fmt(btc.px) + "。",
        btc.fundingApr > 50 ? "多头在给空头交保护费，杠杆偏挤。价格一回落，多头止损加清算，跌速会自己加速——这种盘面我不追多。"
          : btc.fundingApr < -50 ? "空头在给多头交保护费，空头偏挤。一根阳线就可能轧空，追空的人先想好止损放哪。"
          : "费率和溢价都不极端，杠杆面不挤。没有拥挤就没有清算燃料，行情大概率靠现货和消息驱动，耐心等关键位。",
        "我的原则：拥挤度极端时先降仓位，方向判断排第二。活下来的人，才有资格谈下一波。",
      ]),
    });
  }

  for (const t of triggers) if (t.priority == null) t.priority = t.type === "news" ? 1 : 2;
  // 新闻去重：同事件多源合并成一条（保留优先级最高/分数最高者），指纹随触发下发给推送端
  const dedupStats = dedupeNewsTriggers(triggers);
  triggers = dedupStats.list;
  // 配图观点标题与草稿同步产出：大标题一句话核心判断 + 事件→影响→应对三格 + 方向
  for (const t of [...triggers, ...dataPosts]) t.card = cardFor(t, metrics);
  triggers.sort((a, b) => a.priority - b.priority || b.score - a.score);
  // 服务端已推历史去重（2026-12-20 凌晨，用户睡觉免手动版）：
  // 背景：72h 已推历史原设计在 Worker 端，需用户重粘代码+绑 KV；用户不做了。
  // 改由本接口承担：推送端请求（src=push，或旧 Worker 只带 coins 无阈值参数）时，
  // 读 kvdb.io 免费 KV 里的已推新闻指纹历史（全球一致，不受 Cache 单机房影响），
  // 过滤 72h 内已推同事件 + 发布超 6h 的旧闻，再把本轮排第一的新闻记入历史——
  // 旧 Worker 每轮只推排第一的那条，故「记第一条」≈「记已推」，它无需任何改动。
  // 网站手动扫描带 th15 等参数（或 src=site），不读不记，队列照常看全量。
  // 边界：kvdb 挂了 fail-open（只靠新鲜度门+Worker 自身冷却，宁可偶发重复不吞新闻）；
  // 若 Worker 推送失败，该条已被记入历史不会再推（WxPusher 成功率优先于重推）；
  // bucket id 在公开仓库里，理论上可被投毒，靠条目形状校验+72h 过期兜底，
  // 日后绑了 Cloudflare KV 可整体替换此存储。
  const srcParam = u.searchParams.get("src");
  const isPushScan = srcParam === "push" || (!srcParam && !u.searchParams.has("th15"));
  let serverDedup = { applied: false };
  if (isPushScan) {
    const r = await applyServerNewsDedup(triggers, now);
    triggers = r.triggers;
    serverDedup = r.info;
  }
  return json({ ok: true, scannedAt: new Date(now).toISOString(), coins, metrics, triggers, dataPosts,
    dailyTarget: 5, rulesVersion: "2026-12-20-final", sources,
    dedup: { newsBefore: dedupStats.before, newsAfter: dedupStats.after, merged: dedupStats.merged, server: serverDedup } });
}

// === 新闻时间口径与中文要点（2026-12-20 修复）===
// 教训：Chainalysis 年度统计报告被写成「就在昨天凌晨」+ 英文标题整句塞正文。
// 规则：①区分事件发生时间与报道/报告发布时间——when 只是消息发布时间，
// 文案写「X发布的消息显示」，不冒充事件刚发生；②报告/累计统计类（年度报告、
// 全年累计、创纪录统计）必须写清统计期并明说「不是刚发生的新事件」；
// ③英文标题转中文要点（实体+动作+金额规则生成），正文不出现英文整句，
// 专有名词（KuCoin/Bullish 等）可保留。原标题只留在触发 title 里供核查/去重。
const ZH_ENTITIES = [
  [/north korea/i, "朝鲜"], [/binance/i, "币安"], [/kucoin/i, "KuCoin"], [/coinbase/i, "Coinbase"],
  [/blackrock/i, "贝莱德"], [/microstrategy/i, "MicroStrategy"], [/chainalysis/i, "Chainalysis"],
  [/federal reserve|\bfed\b/i, "美联储"], [/powell/i, "鲍威尔"], [/\bsec\b/i, "美国证交会"],
  [/trump/i, "特朗普"], [/musk/i, "马斯克"], [/saylor/i, "塞勒"], [/changpeng|\bcz\b/i, "赵长鹏"],
  [/vitalik/i, "Vitalik"], [/justin sun/i, "孙宇晨"], [/japan|\bboj\b/i, "日本央行"],
  [/european union|\beu\b/i, "欧盟"], [/nasdaq/i, "纳斯达克"], [/bullish/i, "Bullish"],
  [/bitcoin|\bbtc\b/i, "比特币"], [/ethereum|\beth\b/i, "以太坊"], [/solana|\bsol\b/i, "Solana"],
  [/stablecoin/i, "稳定币"], [/crypto/i, "加密市场"],
];
function zhEntitiesIn(title) {
  const out = [];
  for (const [re, zh] of ZH_ENTITIES) if (re.test(title) && !out.includes(zh)) out.push(zh);
  return out;
}
function zhAmount(title) {
  const m = String(title).match(/\$\s*([\d,]+(?:\.\d+)?)\s*(trillion|billion|million|bn|b|m)?\b/i)
    || String(title).match(/([\d,]+(?:\.\d+)?)\s*(trillion|billion|million)\b/i);
  if (!m) return "";
  const n = parseFloat(m[1].replace(/,/g, ""));
  const unit = (m[2] || "").toLowerCase();
  const trim = (x) => String(Math.round(x * 100) / 100);
  if (unit === "trillion") return trim(n) + "万亿美元";
  if (unit === "billion" || unit === "bn" || unit === "b") return trim(n * 10) + "亿美元";
  if (unit === "million" || unit === "m") return n >= 100 ? trim(n / 100) + "亿美元" : trim(n * 100) + "万美元";
  return n.toLocaleString("en-US") + "美元";
}
// 报告/累计统计判定：强信号词命中即 report；「record high 价格创新高」是事件不是报告
function classifyNews(title, desc) {
  const s = String(title || "") + " " + String(desc || "");
  const isReport = /\breport\b|\bstudy\b|\bsurvey\b|统计报告|年度报告|研究报告/i.test(s)
    || /year-to-date|\bytd\b|so far this year|今年以来|年初至今|全年累计|累计(超|达|突破)/i.test(s)
    || /\btopped\b|\bsurpassed\b.*\bin 20\d\d\b/i.test(s)
    || (/record/i.test(s) && /theft|stolen|loss|hack|inflow|outflow|volume|盗窃|被盗|损失/i.test(s))
    || /\bin 20\d\d\b/i.test(title) && /theft|stolen|loss|inflow|outflow|liquidat|盗窃|被盗|清算/i.test(title);
  let period = "报告统计期内";
  const ym = String(title).match(/\bin (20\d\d)\b/i);
  if (ym) period = ym[1] + "年以来";
  else if (/year-to-date|\bytd\b|so far this year|今年以来|年初至今/i.test(s)) period = "今年年初至今";
  else if (/annual|full[- ]year|全年/i.test(s)) period = "全年";
  else if (/quarter|季度/i.test(s)) period = "本季度";
  else if (/monthly|本月/i.test(s)) period = "本月";
  return { kind: isReport ? "report" : "event", period };
}
// 英文标题 → 中文要点（规则生成，不编造标题外信息）
function zhHeadline(title, kwText, fallbackEntity) {
  const t = String(title || "");
  if (/[一-鿿]{6,}/.test(t) && !/[a-z]{4,}(\s+[a-z]{3,}){3,}/i.test(t)) return t; // 本就是中文
  const ents = zhEntitiesIn(t);
  const amt = zhAmount(t);
  const pctM = t.match(/([\d.]+)\s*%/);
  const e = (i) => ents[i] || "";
  let m;
  if (/theft|stolen|hack|exploit|breach/i.test(t)) {
    const behind = /behind/i.test(t) ? (ents.find((x) => x !== "加密市场" && x !== "比特币") || "") : "";
    return "加密盗窃" + (/record|topped/i.test(t) ? "累计创纪录" : "事件") +
      (amt ? "，涉及" + amt : "") + (behind && behind !== "加密市场" ? "，" + behind + "被指为主要幕后" : "");
  }
  if (/restrict/i.test(t) && /sanction/i.test(t))
    return (e(0) || "交易所") + "因制裁限制" + (e(1) || "相关平台") + "交易";
  if (/sanction/i.test(t)) return (ents.slice(0, 2).join("、") || "相关方") + "遭制裁" + (amt ? "，涉及" + amt : "");
  if (/etf/i.test(t) && /inflow/i.test(t)) return (e(0) && e(0) !== "比特币" ? e(0) : "") + "比特币ETF净流入" + amt;
  if (/etf/i.test(t) && /outflow/i.test(t)) return (e(0) && e(0) !== "比特币" ? e(0) : "") + "比特币ETF净流出" + amt;
  if (/rate hike|hikes? (interest )?rates?|raises? (interest )?rates?/i.test(t))
    return (e(0) || "央行") + "加息" + (pctM ? "至" + pctM[1] + "%" : "");
  if (/rate cut|cuts? (interest )?rates?|lowers? (interest )?rates?/i.test(t))
    return (e(0) || "央行") + "降息" + (pctM ? "至" + pctM[1] + "%" : "");
  if (/grants? relief|relief/i.test(t) && /tokeniz/i.test(t))
    return (e(0) || "监管方") + "对" + (ents.slice(1, 3).join("、") || "相关机构") + "代币化业务给予监管放宽";
  if (/tokeniz/i.test(t)) return (ents.slice(0, 2).join("、") || "相关机构") + "推进资产代币化";
  if (/approv/i.test(t)) return (e(0) || "监管方") + "批准" + (e(1) || "相关申请") + (/etf/i.test(t) ? "ETF" : "");
  if (/\blist(s|ing|ed)?\b/i.test(t)) return (e(0) || "交易所") + "上线新资产";
  if (/delist/i.test(t)) return (e(0) || "交易所") + "下架相关资产";
  if (/liquidat/i.test(t)) return "全网爆仓清算" + amt;
  if (/unlock/i.test(t)) return (e(0) || "相关代币") + "解锁" + amt;
  if (/lawsuit|\bsues?\b/i.test(t)) return (e(0) || "相关方") + "卷入诉讼" + (e(1) ? "，涉及" + e(1) : "");
  if (/\bban(s|ned)?\b/i.test(t)) return (e(0) || "相关地区") + "出台禁令，涉及" + (e(1) || "加密业务");
  if ((m = t.match(/bought|buys|purchased/i)) && /bitcoin|\bbtc\b/i.test(t))
    return (e(0) || "机构") + "买入比特币" + (amt ? "，约" + amt : "");
  if (/sold|sells/i.test(t) && /bitcoin|\bbtc\b/i.test(t))
    return (e(0) || "机构") + "卖出比特币" + (amt ? "，约" + amt : "");
  if (/returned/i.test(t) && pctM) return (fallbackEntity || e(0) || "相关方") + "称相关产品回报达" + pctM[1] + "%";
  if (/record high|all-time high/i.test(t)) return (e(0) || "相关资产") + "创历史新高" + (amt ? "，突破" + amt : "");
  if (/whale/i.test(t)) return "巨鲸异动" + (amt ? "，涉及" + amt : "") + (e(0) ? "，涉及" + e(0) : "");
  if (/tariff/i.test(t)) return (e(0) || "相关方") + "关税消息" + (pctM ? "，税率" + pctM[1] + "%" : "");
  if (/license|licence/i.test(t)) return (e(0) || "相关机构") + "获牌照相关进展";
  if (/arrest/i.test(t)) return (e(0) || "相关人士") + "被捕消息";
  if (/resign/i.test(t)) return (e(0) || "相关高管") + "辞职消息";
  if (/warn/i.test(t)) return (e(0) || "相关方") + "发出风险警告";
  if (/hint|signal/i.test(t)) return (e(0) || "相关方") + "释放政策信号";
  // 兜底：实体 + 关键词本质，不塞英文整句
  const base = ents.slice(0, 2).join("、");
  return (base ? base + "相关消息" : "市场消息") + (amt ? "，涉及" + amt : "") +
    (kwText ? "（" + kwText + "）" : "");
}
// === 新闻时间口径与中文要点结束 ===

// === 新闻去重（2026-12-20 用户反馈重复后加强）===
// 病根：同事件多源（金十中文/Cointelegraph/Decrypt 英文/X 名人转述）各成一条触发，
// 旧逻辑只按精确标题冷却，换个标题/换个源就绕过去，每轮推一篇、轮轮推同事件。
// 三层去重：①扫描端同轮跨源合并同事件（本文件 dedupeNewsTriggers）；
// ②每条新闻产出指纹+特征词（dedup 字段），推送端记 72 小时已推历史做相似度比对；
// ③标题归一化：英文词干化+停用词、中文二元组、中英概念词映射（制裁=sanction 等），
// 跨语言同事件也能对上。判定宁可漏合并不可误杀：实体+动作双命中或高相似才算重复。
const DEDUP_ENTITIES = [ // [概念名, 匹配, 是否具体实体（公司/人/国家，区别于 SEC/美联储这类机构）]
  ["binance", /binance|币安/i, 1], ["kucoin", /kucoin/i, 1], ["coinbase", /coinbase/i, 1],
  ["blackrock", /blackrock|贝莱德/i, 1], ["microstrategy", /microstrategy/i, 1],
  ["trump", /trump|特朗普/i, 1], ["musk", /musk|马斯克/i, 1],
  ["cz", /changpeng|赵长鹏|\bcz\b/i, 1], ["saylor", /saylor|塞勒/i, 1],
  ["vitalik", /vitalik|布特林/i, 1], ["justinsun", /justin sun|孙宇晨/i, 1],
  ["powell", /powell|鲍威尔/i, 1], ["japan", /japan|日本|日元|\bboj\b/i, 1],
  ["north_korea", /north korea|朝鲜/i, 1], ["eu", /\beu\b|european union|欧盟/i, 1],
  ["fed", /federal reserve|\bfed\b|美联储/i, 0], ["sec", /\bsec\b|证券交易委员会/i, 0],
  ["bitcoin", /bitcoin|比特币|\bbtc\b/i, 0], ["ethereum", /ethereum|以太坊|\beth\b/i, 0],
  ["solana", /solana|\bsol\b/i, 0],
];
const DEDUP_ACTIONS = [
  ["sanction", /sanction|制裁/i], ["hack", /hack|exploit|breach|stolen|theft|被盗|黑客|盗窃/i],
  ["rate_hike", /rate hike|hikes? (interest )?rates?|raises? (interest )?rates?|加息/i],
  ["rate_cut", /rate cut|cuts? (interest )?rates?|lowers? (interest )?rates?|降息/i],
  ["cpi", /\bcpi\b|inflation|通胀/i], ["jobs", /nonfarm|payroll|非农/i],
  ["liquidation", /liquidat|爆仓|清算/i], ["unlock", /unlock|解锁/i],
  ["listing", /\blist(s|ing|ed)?\b|上所|上线/i], ["delist", /delist|下架/i],
  ["ban", /\bban(s|ned)?\b|禁止|禁令/i], ["lawsuit", /lawsuit|\bsues?\b|诉讼|起诉/i],
  ["approval", /approv|获批|批准/i], ["whale", /whale|巨鲸/i],
  ["inflow", /inflow|净流入|流入/i], ["outflow", /outflow|净流出|流出/i],
  ["etf", /\betf\b/i], ["stablecoin", /stablecoin|稳定币/i],
  ["tokenization", /tokeniz|代币化/i], ["license", /license|licence|牌照/i],
  ["tariff", /tariff|关税/i], ["arrest", /arrest|逮捕|被捕/i],
  ["resign", /resign|辞职/i], ["treasury", /treasury|美债|国债/i],
  ["dollar", /dollar index|美元指数/i],
];
const DEDUP_MACRO = new Set(["rate_hike", "rate_cut", "cpi", "jobs"]);
const DEDUP_CONFLICTS = [["inflow", "outflow"], ["rate_hike", "rate_cut"], ["listing", "delist"]];
const DEDUP_STOP = new Set(("the a an and or of to in on for with over after following as at by from into that this will says said say amid despite per via its it is are was were be has have had new more than then now just about").split(" "));
function dedupStem(w) {
  if (w.length > 5 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 6 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 5 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith("es")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}
function dedupFeatures(title) {
  const raw = String(title || "").replace(/^(新闻触发|金十快讯|[^：:]{1,20}发声)[：:]\s*/, "");
  const tokens = new Set(), entities = [], specific = [], actions = [];
  for (const [name, re, isSpecific] of DEDUP_ENTITIES)
    if (re.test(raw)) { entities.push(name); if (isSpecific) specific.push(name); tokens.add("c:" + name); }
  for (const [name, re] of DEDUP_ACTIONS)
    if (re.test(raw)) { actions.push(name); tokens.add("c:" + name); }
  for (const m of raw.toLowerCase().matchAll(/[a-z][a-z0-9]{2,}/g)) {
    const w = dedupStem(m[0]);
    if (!DEDUP_STOP.has(w)) tokens.add(w);
  }
  for (const m of raw.matchAll(/\d+(?:\.\d+)?/g)) tokens.add("n:" + m[0]);
  const zh = raw.replace(/报道|消息|显示|指出|表示|认为|市场|投资者|分析师/g, "")
    .replace(/[的了和与在为将已对从到被把让向于之其这那有无不也都就还又再]/g, "");
  for (const seq of zh.matchAll(/[一-鿿]{2,}/g))
    for (let i = 0; i + 2 <= seq[0].length; i++) tokens.add(seq[0].slice(i, i + 2));
  const sorted = [...tokens].sort();
  let h = 0x811c9dc5;
  for (const ch of sorted.join("|")) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return { fp: h.toString(16), tokens: sorted.slice(0, 48), entities, specific, actions };
}
// 同事件判定：指纹相同 / 高相似 / 具体实体+动作双命中 / 宏观事件（美联储·日本加息降息CPI非农）
// ageMs 为与已推历史比对时的时间差：实体+动作规则只在 24 小时内生效（防误杀后续进展），
// 高相似与指纹 72 小时内生效；同轮合并 ageMs 传 0。
function isDupNews(a, b, ageMs) {
  if (!a || !b) return false;
  if (a.fp && a.fp === b.fp) return true;
  const setA = new Set(a.tokens || []), setB = new Set(b.tokens || []);
  if (!setA.size || !setB.size) return false;
  const actsA = a.actions || [], actsB = b.actions || [];
  // 方向冲突（流入vs流出/加息vs降息）先于相似度：标题再像也是两件事
  for (const [x, y] of DEDUP_CONFLICTS)
    if ((actsA.includes(x) && !actsA.includes(y) && actsB.includes(y) && !actsB.includes(x)) ||
        (actsA.includes(y) && !actsA.includes(x) && actsB.includes(x) && !actsB.includes(y))) return false;
  let inter = 0;
  for (const t of setA) if (setB.has(t)) inter++;
  const containment = inter / Math.min(setA.size, setB.size);
  if (containment >= 0.6 && inter >= 4) return true;
  const shared = (x, y) => (x || []).filter((v) => (y || []).includes(v));
  const sharedActions = shared(actsA, actsB);
  if (!sharedActions.length) return false;
  const sharedSpecific = shared(a.specific, b.specific);
  const sharedNumbers = [...setA].filter((t) => t.startsWith("n:") && setB.has(t)).length;
  const STRONG = ["sanction","hack","rate_hike","rate_cut","cpi","jobs","liquidation","unlock","ban","lawsuit","tariff","arrest","resign","inflow","outflow","delist"];
  if ((ageMs == null || ageMs <= 24 * 3600e3) && sharedSpecific.length &&
      (sharedSpecific.length >= 2 || containment >= 0.28 || sharedNumbers >= 1 ||
       sharedActions.some((x) => STRONG.includes(x)))) return true;
  const sharedEntities = shared(a.entities, b.entities);
  if (sharedEntities.some((e) => e === "fed" || e === "japan") &&
      sharedActions.some((x) => DEDUP_MACRO.has(x))) return true;
  return false;
}
// === 新闻去重结束 ===

// 同轮跨源合并：news/celeb 两两比对，同事件只留一条（priority 小、score 大者胜），
// 被合并的来源与标题记在 mergedTitles/why 里可核查，不静默丢弃。
function dedupeNewsTriggers(list) {
  const news = list.filter((t) => t.type === "news" || t.type === "celeb");
  for (const t of news) t.dedup = dedupFeatures(t.title);
  const kept = [], merged = [];
  const ranked = [...news].sort((a, b) => (a.priority ?? 2) - (b.priority ?? 2) || b.score - a.score);
  for (const t of ranked) {
    const hit = kept.find((k) => isDupNews(k.dedup, t.dedup, 0));
    if (hit) {
      hit.mergedCount = (hit.mergedCount || 0) + 1;
      (hit.mergedTitles = hit.mergedTitles || []).push((t.source ? t.source + "：" : "") + t.title);
      merged.push({ kept: hit.title, dropped: t.title });
    } else kept.push(t);
  }
  for (const t of kept)
    if (t.mergedCount) t.why += "（已合并 " + t.mergedCount + " 条同事件报道，不重复推。）";
  return { list: [...list.filter((t) => t.type !== "news" && t.type !== "celeb"), ...kept],
           before: news.length, after: kept.length, merged };
}

// 配图观点卡文案：观点鲜明易懂、简要核心示意（用户 2026-12-20 定稿）。
// headline 一句话核心判断（≤16字为主），三格每格 ≤10 字，stance 决定箭头红绿。
function cardFor(t, metrics) {
  const coin = t.coin || "BTC", m = (metrics && metrics[coin]) || {};
  const title = t.title || "";
  const C = (headline, event, impact, action, stance) => ({ headline, event, impact, action, stance });
  switch (t.type) {
    case "price_move_15m": case "price_move_1h": {
      const up = /急涨/.test(title);
      return up ? C(coin + "急涨，先别追高", "短时急涨", "空头回补推价", "等回踩确认", "neutral")
                : C(coin + "急跌，先别抄底", "短时急跌", "止损清算加速", "等止跌结构", "down");
    }
    case "breakout_high": return C(coin + "冲新高，防假突破", "摸24h新高", "逼空或假突破", "回踩守住才算", "neutral");
    case "breakout_low": return C(coin + "破新低，不接飞刀", "刷24h新低", "止损连锁下探", "收回前低再说", "down");
    case "funding_extreme":
      return (m.fundingApr || 0) > 0
        ? C("多头太挤，防踩踏回落", "费率年化" + Math.round(m.fundingApr || 0) + "%", "多头交保护费", "降仓位不追多", "down")
        : C("空头太挤，防轧空反弹", "费率年化" + Math.round(m.fundingApr || 0) + "%", "空头交保护费", "追空先带止损", "up");
    case "premium":
      return (m.premium || 0) > 0
        ? C("合约跑在现货前面", "溢价" + pct(m.premium || 0), "杠杆情绪偏热", "防溢价收敛", "neutral")
        : C("合约比现货便宜", "折价" + pct(m.premium || 0), "杠杆偏谨慎", "等折价收敛", "neutral");
    case "onchain_whale": return C("链上大额异动，先看去向", "大额转账待确认", "进所抛压出所囤币", "没跟随当噪音", "neutral");
    case "onchain_fee": return C("链上堵了，情绪升温", "手续费飙升", "大额调仓抢跑", "配合价格再定", "neutral");
    case "data_longshort": {
      const ls = parseFloat((title.match(/多空比 BTC ([\d.]+)/) || [])[1]);
      return ls > 1.8 ? C("散户一边倒做多，我警惕", "多空比" + ls.toFixed(2), "多头拥挤赔率差", "温度极端先减仓", "down")
        : ls < 0.8 ? C("空头站队多，防轧空", "多空比" + ls.toFixed(2), "回补能顶涨幅", "追空想好退路", "up")
        : C("多空没一边倒，等方向", "多空比" + (isFinite(ls) ? ls.toFixed(2) : "--"), "散户情绪中性", "等价格选方向", "neutral");
    }
    case "data_bias": {
      const b = m.bias24 || 0;
      return Math.abs(b) > 3 ? C("价格拉过头，防均值回归", "乖离率" + pct(b), "橡皮筋拉满", "等回踩均线", b > 0 ? "down" : "up")
        : C("贴着均线走，方向未选", "乖离率" + pct(b), "多空还在拉锯", "均线作失效线", "neutral");
    }
    case "data_crowding": {
      const f = m.fundingApr || 0;
      return f > 50 ? C("杠杆偏挤，不追多", "费率年化" + Math.round(f) + "%", "清算燃料在攒", "先降仓位", "down")
        : f < -50 ? C("空头偏挤，防轧空", "费率年化" + Math.round(f) + "%", "回补燃料在攒", "追空带止损", "up")
        : C("杠杆不挤，等关键位", "费率年化" + Math.round(f) + "%", "无清算燃料", "耐心等方向", "neutral");
    }
    case "celeb": return C("名人开口，先看价格跟不跟", "名人发声", "跟随资金先冲", "不追第一波", "neutral");
    default: { // news：按关键词给核心判断
      const s = title + " " + (t.why || "");
      if (/japan|日本|日元/i.test(s) && /加息|rate|利率/i.test(s))
        return C("日本加息，套息资金要撤", "日本利率上行", "便宜钱变贵", "等回踩，不追", "down");
      if (/rate hike|加息/i.test(s)) return C("加息预期升温，风险资产承压", "加息信号", "资金成本上升", "冲高不追", "down");
      if (/rate cut|降息/i.test(s)) return C("降息预期升温，流动性转松", "降息信号", "风险资产受益", "防利好落地回落", "up");
      if (/federal reserve|美联储|鲍威尔/i.test(s)) return C("美联储表态，美元先动", "联储信号", "流动性预期变", "看价格确认", "neutral");
      if (/cpi|inflation|通胀|非农/i.test(s)) return C("通胀数据，决定降息路径", "宏观数据", "预期重新定价", "数据落地再动", "neutral");
      if (/etf/i.test(s)) return C("ETF资金，决定现货买盘", "ETF消息", "预期先炒一波", "等资金流确认", "neutral");
      if (/report|study|topped|record|统计|报告|累计/i.test(s) && /hack|exploit|stolen|breach|theft|被盗|黑客|盗窃/i.test(s))
        return C("累计被盗创纪录，非单日新增", "统计报告", "存量风险暴露", "别当新增抛压", "neutral");
      if (/hack|exploit|stolen|breach|theft|被盗|黑客/i.test(s)) return C("安全事件，先防抛压", "被盗/攻击", "信心先受冲击", "不急着抄底", "down");
      if (/liquidat|爆仓|清算/i.test(s)) return C("清算放大波动，先降仓位", "大规模清算", "跌势自己加速", "杠杆出清再看", "down");
      if (/sanction|制裁/i.test(s)) return C("制裁冲击资金通道", "制裁落地", "资金或撤离", "看价格跟不跟", "down");
      if (/sec|监管|ban|lawsuit|诉讼/i.test(s)) return C("监管消息，先动情绪", "监管动作", "合规预期变", "实质限制才算数", "neutral");
      if (/unlock|解锁/i.test(s)) return C("大额解锁，防潜在抛压", "代币解锁", "卖盘或提前来", "看链上转账", "down");
      if (/美元指数|美债/i.test(s)) return C("美元美债动，风险资产承压", "美元/美债上行", "估值被压制", "冲高不追", "down");
      return C("消息先动情绪，价格确认再跟", "市场消息", "资金重新定价", "没确认不动", "neutral");
    }
  }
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
// 帖子风格 IP 化：第一人称交易员口吻，观点先行、数据撑腰、观察位收尾。
// 不讲废话、不叠甲、不用「为什么重要：」式 AI 腔；多套句式轮换防相似重复只计一篇。
// 合规底线：不喊单、不承诺收益、不编造数字、不写未证实消息为事实。
const RISK_TAILS = [
  "个人观点，仓位自己管。",
  "我的看法就这些，买卖自己决定。",
  "观点归观点，止损自己带好。",
];
function pick(arr, seed) {
  const h = Math.floor(Date.now() / 3600e3); // 按小时轮换句式
  let x = h;
  for (const ch of String(seed)) x = (x * 31 + ch.charCodeAt(0)) >>> 0;
  return arr[x % arr.length];
}
// 排版规则（2026-12-20 核实）：币安官方只公布短讯上限 2100 字符、每帖最多 3 个币对标签；
// 信息流折叠阈值与每行字数无官方口径。按主流手机约 390dp 宽、正文字号约 15sp 估算，
// 每行约 22-24 个汉字。故：首段钩子控制在 2 行内（约 46 字，事件+时间先行），
// 前 3 行内给出后果/悬念；正文每段 1-2 句、不超过约 3 行（72 字），段间空一行；
// 合规尾巴与标签单独成段放文末。深度新闻帖总长目标 280-420 字，数据帖 150-260 字。
// 标签封顶：币对标签≤3、币对+话题总标签≤4，正文重复 $BTC 也计入并自动截断。

// 定稿骨架（2026-12-20 用户定稿）：发生时间 → 上次同类事件及后果 → 本质原因 →
// 这很可能预示什么 → 对现在市场的影响（带真实数据）→ 我的应对。
// 缺可核实的历史例子时用数据/传导路径补位，不编造具体历史数字。
// 日期核对规则：相对时间（刚刚/今天下午）只有事件时间已核实且确为当天才写；
// 跨天写真实日期，时间未知不冒充刚刚。
function timeLabel(ts, now) {
  if (!ts || !isFinite(ts)) return "";
  const ageH = (now - ts) / 3600e3;
  if (ageH >= 0 && ageH < 1) return "刚刚";
  const bj = new Date(ts + 8 * 3600e3);
  const todayBj = new Date(now + 8 * 3600e3);
  const dayKey = (d) => d.getUTCFullYear() + "-" + d.getUTCMonth() + "-" + d.getUTCDate();
  const h = bj.getUTCHours();
  const part = h < 6 ? "凌晨" : h < 12 ? "上午" : h < 14 ? "中午" : h < 18 ? "下午" : "晚上";
  if (dayKey(bj) === dayKey(todayBj)) return "今天" + part;
  const yest = new Date(todayBj.getTime() - 24 * 3600e3);
  if (dayKey(bj) === dayKey(yest)) return "昨天" + part;
  return (bj.getUTCMonth() + 1) + " 月 " + bj.getUTCDate() + " 日";
}
function impactData(coin, metrics) {
  const m = metrics && metrics[coin];
  if (!m) return "盘面数据还没跟上，我先不下结论。";
  let t = "数据上 $" + coin + " 现价 $" + fmt(m.px) + "，24小时 " + pct(m.chg24 || 0) +
    "，资金费率年化 " + m.fundingApr.toFixed(0) + "%";
  if (coin === "BTC" && m.bias72 != null) t += "，价格偏离三天均线 " + pct(m.bias72);
  return t + "。";
}
const HISTORY_NOTES = [
  [/japan|日本|日元|日经/i, "上一次日本加息引发全球踩踏，是 2024 年 7 月底。几天后日经单日暴跌 12.4%，套息资金集体平仓逃命，全球股市跟着跳水。"],
  [/rate hike|加息|interest rate/i, "以往加息预期升温时，风险资产通常先被砸，美元和美债收益率先动，加密这种高贝塔资产往往跌得更急。"],
  [/rate cut|降息|federal reserve|美联储/i, "以往降息预期升温时，流动性先松，风险资产容易先冲一波；但预期打满后，利好落地反而容易回落。"],
  [/cpi|inflation|通胀/i, "以往通胀数据超预期时，市场第一反应是推迟降息预期，美元走强，风险资产短线承压。"],
  [/etf/i, "以往 ETF 相关消息出来，价格经常先冲后回：预期先炒，真实资金流要等数据确认才算数。"],
  [/hack|exploit|stolen|breach|theft|被盗|黑客/i, "以往交易所或项目被盗，短线先砸的是信心，抛压往往在消息发酵后几小时才真正出来。"],
  [/liquidat|爆仓|清算/i, "以往大规模清算时，跌势会自己加速：止损触发清算，清算又砸出新低，直到杠杆出清才停。"],
  [/sanction|制裁/i, "以往制裁消息落地，受影响的先是资金通道和交易所业务，价格跟不跟，要看有没有真实资金撤离。"],
  [/sec|监管|ban|禁止|lawsuit|诉讼/i, "以往监管消息出来，情绪先跌、价格后定方向；真正伤筋动骨的是业务被实质限制，口头表态多半一闪而过。"],
  [/unlock|解锁/i, "以往大额解锁前，价格常提前走弱；解锁后抛压有没有真来，看链上转账和现货卖盘，不看日历猜。"],
];
function historyNote(text) {
  const hit = HISTORY_NOTES.find(([re]) => re.test(text));
  return hit ? hit[1] : "同类消息以往的传导路径都一样：情绪先动，资金后动。标题再劲爆，价格和量能不跟，就是噪音。";
}
function newsDraft(coin, seed, o, metrics) {
  // when 是消息发布时间，不是事件发生时间；报告类明说统计口径，禁止「就在昨天」式误标
  const opening = o.kind === "report"
    ? "一份最新统计报告显示：" + o.headline + "。先分清口径：这是" + (o.period || "报告统计期内") +
      "的累计统计，不是刚发生的新事件，数字别当成今天的新增。"
    : (o.when ? o.when + "发布的一条消息显示：" : "一条最新消息显示：") + o.headline + "。";
  return makeDraft(coin, seed, [
    opening,
    historyNote(o.headline + " " + (o.essence || "")),
    "这事的本质是：" + o.essence + "。消息本身不重要，重要的是它改变了谁的资金成本和风险偏好。",
    "这很可能预示着，" + o.implication + "。",
    impactData(coin, metrics) + o.impact,
    o.response,
  ]);
}

function layoutParas(paras) {
  const chunks = [];
  for (const para of paras) {
    const sentences = String(para).match(/[^。！？；]+[。！？；]?/g) || [String(para)];
    let cur = "";
    for (const sent of sentences) {
      if (cur && (cur + sent).length > 72) { chunks.push(cur); cur = sent; }
      else cur += sent;
    }
    if (cur) chunks.push(cur);
  }
  return chunks;
}

// 标签封顶（2026-12-20 用户规则）：币对标签最多 3 个（币安官方上限），
// 币对 + 话题标签总数最多 4 个；正文里重复出现的 $BTC 等也计入，
// 同一币种只保留最相关的一次（主币优先），其余降为普通币名；超额话题标签直接截断。
function capPostTags(text, primaryCoin) {
  const src = String(text || "");
  const re = /(^|[\s，。；：、（(【\[])(\$[A-Za-z][A-Za-z0-9]{1,14}|#[^\s#，。；：、,.!?！？;:)）】\]]+)/g;
  const hits = [];
  let m;
  while ((m = re.exec(src))) hits.push({ start: m.index, prefix: m[1], token: m[2] });
  if (!hits.length) return src;
  const primary = primaryCoin ? "$" + String(primaryCoin).toUpperCase() : "";
  const firstCoins = [], seenCoins = new Set();
  for (const h of hits) {
    if (!h.token.startsWith("$")) continue;
    const key = h.token.toUpperCase();
    if (!seenCoins.has(key)) { seenCoins.add(key); firstCoins.push(h); }
  }
  const orderedCoins = [
    ...firstCoins.filter((h) => h.token.toUpperCase() === primary),
    ...firstCoins.filter((h) => h.token.toUpperCase() !== primary),
  ];
  const keep = new Set(orderedCoins.slice(0, 3));
  let topicBudget = Math.max(0, 4 - keep.size);
  const seenTopics = new Set();
  for (const h of hits) {
    if (!h.token.startsWith("#") || topicBudget <= 0) continue;
    const key = h.token.toLowerCase();
    if (seenTopics.has(key)) continue;
    seenTopics.add(key); keep.add(h); topicBudget--;
  }
  let out = src;
  for (const h of [...hits].reverse()) {
    if (keep.has(h)) continue;
    const replacement = h.token.startsWith("$")
      ? h.prefix + h.token.slice(1)
      : (/^\s+$/.test(h.prefix) ? "" : h.prefix);
    out = out.slice(0, h.start) + replacement + out.slice(h.start + h.prefix.length + h.token.length);
  }
  return out.replace(/[ \t]{2,}/g, " ").replace(/[ \t]+([，。；：！？])/g, "$1").trim();
}

function makeDraft(coin, seed, paras) {
  const tags = "$" + coin + (coin !== "BTC" ? " $BTC" : "") + " #加密货币 #合约";
  return capPostTags(layoutParas(paras).join("\n\n") + "\n\n" + pick(RISK_TAILS, seed + "risk") + " " + tags, coin);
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
// === 服务端已推新闻历史（kvdb.io 免费 KV，免用户绑 Cloudflare KV）===
// 只存新闻指纹特征+标题+时间，无任何用户数据/密钥。72h 过期，条目封顶 200。
const PUSH_HISTORY_URL = "https://kvdb.io/ECbA2cUeQ6NNwHRrKN7ezo/news-history-v1";
const PUSH_HISTORY_MS = 72 * 3600e3;
const PUSH_NEWS_FRESH_MS = 6 * 3600e3; // 推送只推发布 6h 内的新闻，旧闻不首推
async function kvdbFetch(method, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    return await fetch(PUSH_HISTORY_URL + (method === "PUT" ? "?ttl=" + Math.floor(PUSH_HISTORY_MS / 1000) : ""),
      { method, body, signal: ctrl.signal, headers: { "User-Agent": "Mozilla/5.0 ActNow" } });
  } finally { clearTimeout(timer); }
}
async function applyServerNewsDedup(triggers, now) {
  const info = { applied: true, store: "kvdb", history: 0, droppedDup: [], droppedStale: [], recorded: null };
  let history = [];
  try {
    const r = await kvdbFetch("GET");
    if (r.ok) {
      const arr = JSON.parse(await r.text());
      if (Array.isArray(arr)) history = arr.filter((x) => x && x.dedup && typeof x.ts === "number" &&
        x.ts <= now + 60e3 && now - x.ts < PUSH_HISTORY_MS && Array.isArray(x.dedup.tokens));
    } else if (r.status !== 404) info.store = "kvdb-http-" + r.status;
  } catch (e) { info.store = "kvdb-unreachable-failopen"; }
  info.history = history.length;
  const kept = [];
  for (const t of triggers) {
    if (t.type === "news" || t.type === "celeb") {
      if (t.pub && now - t.pub > PUSH_NEWS_FRESH_MS) { info.droppedStale.push(t.title); continue; }
      const hit = history.find((x) => isDupNews(x.dedup, t.dedup, now - x.ts));
      if (hit) { info.droppedDup.push(t.title + " ← 已推《" + (hit.title || "") + "》"); continue; }
    }
    kept.push(t);
  }
  // 旧 Worker 每轮只推排序第一条：若第一条是新闻，记入历史防下轮重复；
  // 若第一条是非新闻（无新闻或价格异动优先），不记，新闻留待下轮仍可推。
  const top = kept[0];
  if (top && (top.type === "news" || top.type === "celeb") && top.dedup) {
    history.push({ dedup: top.dedup, title: top.title, ts: now });
    info.recorded = top.title;
    try {
      const body = JSON.stringify(history.slice(-200));
      const r = await kvdbFetch("PUT", body);
      if (!r.ok) info.store = "kvdb-put-http-" + r.status;
    } catch (e) { info.store = "kvdb-put-failed-failopen"; }
  }
  return { triggers: kept, info };
}
function json(obj) {
  return new Response(JSON.stringify(obj), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
