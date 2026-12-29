// 市场触发扫描：真实公开数据，抓不到的源如实标注，不编造。
// 发文规则 定稿版 v2026-12-20（骨架：发生时间→上次同类事件及后果→本质原因→
// 这很可能预示什么→对现在市场的影响带数据→我的应对；排版见 layoutParas 注释）：优先级 P1 新闻（金十/名人/英文加密新闻）> P2 链上与价格异动
// > P3 数据分析补足（多空比/乖离率/拥挤度，每日目标 5 篇，新闻不够用数据补）。
// 草稿 IP 化：IP 名「蒸蚌」，第一人称、活泼口语，口头禅「棒棒哒」适度用不硬塞；
// 明确观点+真实数据+观察位/失效条件，核心不脱离事实；消息先核实溯源，
// 文中不写「据XX报道」式溯源，只讲观点；不喊单不承诺收益，保留一句合规底线。
// 溯源硬门（2026-12-20 用户强调准确）：每条新闻保留原始来源/链接或快讯ID/发布时间/
// 原标题/事实指纹；标题实体、金额币种、百分比与原文对不上、时间缺失或在未来、
// 只有传闻二手转述且无独立来源交叉的，一律降级拦截不推。多源同事件以原始/官方
// 层级最高者为准，其余来源只作交叉验证。已推历史比对延长到 7 天：同事件无新事实
// 不推，有新金额/新实体/新动作等实质进展才推，并在草稿里标明进展点。
// 源：Hyperliquid（价格/K线/资金费率/持仓/溢价）、Cointelegraph+Decrypt RSS（加密新闻）、
// 金十数据快讯（公开 flash_newest.js，最新50条，只取标题摘要作触发信号并标注来源，不全文转载）、
// mempool.space（BTC 链上大额转账/手续费拥堵）。CoinDesk RSS 实测 429，未接入；
// Whale Alert/Etherscan 无免费无 key 接口，链上异动以 mempool.space 为准，标注待接入项。
const NEWS_FEEDS = [
  { name: "Cointelegraph", url: "https://cointelegraph.com/rss" },
  { name: "Decrypt", url: "https://decrypt.co/feed" },
  { name: "The Block", url: "https://www.theblock.co/rss.xml" },
  { name: "CryptoSlate", url: "https://cryptoslate.com/feed/" },
  // PANews 中文加密媒体（2026-12-23 实测官方 RSS 可用，B级；币安新闻流同类源）
  { name: "PANews", url: "https://rss.panewslab.com/zh/gtimg/rss", zh: true },
  // 火星财经 MarsBit（2026-12-26 实测无公开 RSS、快讯页 SSR 自带标题/时间/正文，
  // 解析 https://news.marsbit.co/flash HTML 列表，B级中文源，与 PANews 同门同去重）
  { name: "火星财经 MarsBit", url: "https://news.marsbit.co/flash", zh: true, html: true },
];
const KEYWORDS = [
  ["ETF", "ETF 资金流直接改变现货买盘"], ["SEC", "监管动作影响合规预期"],
  ["Federal Reserve", "美联储政策影响美元流动性"], ["rate cut", "主要央行降息影响流动性预期"],
  ["rate hike", "主要央行加息抬高资金成本"], ["inflation", "主要经济体通胀数据影响利率预期"],
  ["CPI", "主要经济体 CPI 数据影响利率预期"], ["hack", "安全事件打击市场信心"],
  ["exploit", "安全事件打击市场信心"], ["stolen", "被盗事件可能带来抛压"],
  ["liquidat", "大规模清算会放大单边波动"], ["unlock", "代币解锁带来潜在抛压"],
  ["listing", "上所消息带来增量买盘预期"], ["delist", "下架消息带来抛压"],
  ["ban", "监管禁令冲击市场情绪"], ["lawsuit", "诉讼消息影响合规预期"],
  ["approval", "获批消息提振预期"], ["BlackRock", "机构资金动向影响现货买盘"],
  ["whale", "巨鲸动向可能预示大额买卖"], ["outflow", "资金流出交易所通常偏囤币"],
  ["inflow", "资金流入交易所可能预示抛压"],
  ["sanction", "制裁消息影响交易所与资金通道"], ["interest rate", "主要央行利率变化影响流动性与风险资产"],
  ["breach", "安全事件打击市场信心"], ["theft", "盗窃事件可能带来抛压与信心冲击"],
  ["license", "牌照消息影响合规与增量资金预期"], ["treasury", "机构/项目金库动向影响供需预期"],
  // 六板块检索扩展（2026-12-22 新闻抓取与筛选机制）
  ["CFTC", "监管动作影响合规预期"], ["OCC", "监管动作影响银行托管与稳定币预期"],
  ["stablecoin bill", "稳定币立法影响美元流动性入口"], ["crypto tax", "加密税制影响持有与交易成本"],
  ["FOMC", "美联储会议影响利率路径"], ["dot plot", "点阵图影响利率路径预期"],
  ["PPI", "主要经济体 PPI 影响通胀与利率预期"], ["PCE", "主要经济体 PCE 影响利率预期"],
  ["retail sales", "美国零售销售影响增长与利率预期"], ["dollar index", "美元强弱与 BTC 常呈反向"],
  ["treasury yield", "美债收益率上行压制风险资产估值"],
  ["IBIT", "现货比特币 ETF 申赎影响现货买盘"], ["FBTC", "现货比特币 ETF 申赎影响现货买盘"],
  ["ETF holdings", "ETF 持仓变化反映机构配置"], ["exchange balance", "交易所余额变化反映囤币/抛压"],
  ["long-term holder", "长期持有者动向反映供给锁定"], ["whale transfer", "巨鲸转账可能预示大额买卖"],
  ["CME", "CME 持仓反映机构杠杆方向"], ["open interest", "持仓变化反映杠杆拥挤度"],
  ["funding rate", "资金费率反映杠杆拥挤度"], ["difficulty adjustment", "难度调整反映矿工供给压力"],
  ["hashrate", "哈希率变化反映矿工成本与抛售压力"], ["hashprice", "hashprice 反映矿工盈利与抛售压力"],
  ["miner", "矿企动向影响 BTC 供给"], ["mining", "矿业动向影响 BTC 供给"],
  ["bitcoin treasury", "财库公司增持影响机构配置"], ["strategic reserve", "战略储备消息影响机构配置预期"],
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
  ["鲍威尔", "美联储主席表态影响美国降息预期"], ["降息", "主要央行降息影响流动性预期"],
  ["加息", "主要央行加息抬高资金成本"], ["利率决议", "主要央行利率决议影响流动性"],
  ["CPI", "主要经济体 CPI 数据影响利率预期"], ["非农", "美国非农数据影响美国降息路径"],
  ["通胀", "主要经济体通胀数据影响利率预期"],
  ["美元指数", "美元强弱与 BTC 常呈反向"], ["美债收益率", "美债收益率上行压制风险资产估值"],
  // 六板块检索扩展（中文侧，2026-12-22）
  ["加密监管", "监管动作影响合规预期"], ["加密货币立法", "立法进展影响合规预期"],
  ["稳定币法案", "稳定币立法影响美元流动性入口"], ["加密税", "加密税制影响持有与交易成本"],
  ["点阵图", "点阵图影响利率路径预期"], ["PCE", "主要经济体 PCE 影响利率预期"],
  ["PPI", "主要经济体 PPI 影响通胀与利率预期"], ["零售销售", "美国零售销售影响增长与利率预期"],
  ["ETF净流入", "现货比特币 ETF 净流入改变现货买盘"], ["ETF净流出", "现货比特币 ETF 净流出改变现货买盘"],
  ["IBIT", "现货比特币 ETF 申赎影响现货买盘"], ["交易所余额", "交易所余额变化反映囤币/抛压"],
  ["长期持有者", "长期持有者动向反映供给锁定"], ["巨鲸转账", "巨鲸转账可能预示大额买卖"],
  ["难度调整", "难度调整反映矿工供给压力"], ["哈希率", "哈希率变化反映矿工成本与抛售压力"],
  ["算力", "算力变化反映矿工成本与抛售压力"], ["矿企", "矿企动向影响 BTC 供给"],
  ["增持比特币", "财库/上市公司增持影响机构配置"], ["比特币储备", "储备配置消息影响机构配置预期"],
];
// 「加密」须共现的加密语境（货币/资产/市场/BTC 等）
const CRYPTO_CONTEXT = /货币|资产|市场|行业|领域|交易|交易所|区块链|代币|币圈|挖矿|矿工|钱包|稳定币|比特币|以太坊|BTC|ETH|ETF|合约|杠杆|爆仓|清算|托管|储备/i;
// 基建搭配：加密+路网/高速/库区/交通等（中间可隔地名，如「加密三峡库区高速路网」）；
// 紧跟加密语境词的不算基建（「加密资产市场高速增长」不能误剔）
const JIN10_INFRA = /加密(?!货币|资产|市场|行业|领域|交易|区块链|代币|ETF)[^，。；：、]{0,10}?(路网|高速|公路|铁路|航线|库区|交通|巡查|巡逻|防控|排查|网点|站点|班次|布局)/g;
function jin10Match(content) {
  if (assessNewsRelevance(content, content.slice(0, 80)).weakMacro) return null; // 国内/非主要经济体宏观弱相关不触发
  const low = content.toLowerCase();
  // 「算力/矿企」是歧义词：AI算力/算力租赁等非加密语境不触发，须与挖矿语境共现
  const MINING_CONTEXT = /比特币|BTC|挖矿|矿工|哈希率|难度调整|矿机|矿场|区块奖励|减半/i;
  // 歧义词须语境共现：算力/矿企/难度调整/哈希率→挖矿语境；
  // 巨鲸转账/交易所余额/长期持有者→加密语境（防海洋/银行/股市同词误触发）
  const AMBIG = { "算力": MINING_CONTEXT, "矿企": MINING_CONTEXT,
    "难度调整": MINING_CONTEXT, "哈希率": MINING_CONTEXT,
    "巨鲸转账": CRYPTO_CONTEXT, "交易所余额": CRYPTO_CONTEXT, "长期持有者": CRYPTO_CONTEXT };
  const strong = JIN10_KEYWORDS.find(([k]) => low.includes(k.toLowerCase()) &&
    !(AMBIG[k] && !AMBIG[k].test(content)));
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
  if (CELEB_KEYWORDS_EN.some((k) => new RegExp("\\b" + k + "\\b").test(low)) ||
    CELEB_KEYWORDS_ZH.some((k) => title.includes(k))) return true;
  // 科技-加密交叉词（2026-12-23 Anthropic量子笔记漏抓教训）：Anthropic/quantum/
  // 量子本身不触发，必须与 BTC/加密语境共现，防纯科技新闻混入
  if (/anthropic|quantum|量子/i.test(title) &&
      /bitcoin|\bbtc\b|crypto|ethereum|\beth\b|比特币|以太坊|加密(货币|资产|市场)|数字货币|区块链/i.test(title))
    return true;
  return false;
}
// 相关性门（2026-12-20 两次误推教训：社科院GDP预测、阿曼11月CPI环比-0.32%
// 都被硬扯成美国降息/通胀路径）。传导链必须成立：宏观数据/利率事件先认主体
// 国家——只有美国/日本/欧元区/英国等主要经济体（及关税/制裁/OPEC等强全球
// 事件）的 CPI/通胀/降息加息才可能传导到美元流动性与 BTC；国内宏观、阿曼
// 等非主要经济体的小国数据、无国家主体的裸 CPI/通胀/降息，一律弱相关降级
// 不推，绝不套用美国 CPI 框架。正文顺带蹭到「通胀/降息」字眼不算锚点。
// 例外：加密直接相关（监管/挖矿/ETF等）照常触发。
const DOMESTIC_MACRO_RE = /社科院|GDP\s*增速|经济增速|国内经济|中国经济|财政部|发改委|统计局|社融|社会融资|\bM2\b|\bPMI\b|制造业采购经理|工业增加值|固定资产投资|社会消费品零售|贸易顺差|\bLPR\b|\bMLF\b|逆回购|降准|存款准备金|中国央行|人民银行|人民币汇率中间价/i;
const DIRECT_CRYPTO_RE = /比特币|bitcoin|\bBTC\b|以太坊|ethereum|\bETH\b|加密(货币|资产|市场|行业|交易)|数字货币|稳定币|stablecoin|crypto|爆仓|liquidat|挖矿|矿工|现货\s*ETF|spot\s+ETF/i;
const STRONG_GLOBAL_RE = /美联储|鲍威尔|美国\s*CPI|美国通胀|美国非农|非农就业|美元指数|美债收益率|日本央行|日元套息|关税|贸易战|制裁|Federal Reserve|\bFed\b|Powell|US CPI|nonfarm/i;
// 宏观事件本身（数据/利率）：命中后必须再有主要经济体锚点，否则弱相关
const MACRO_EVENT_RE = /\bCPI\b|\bPPI\b|通胀|非农|失业率|\bGDP\b|\bPMI\b|零售销售|消费者物价|生产者物价|降息|加息|利率决议|政策利率|基准利率|inflation|consumer prices|unemployment|nonfarm|payrolls|rate (cut|hike)|interest rates?/i;
const MAJOR_MACRO_RE = /美联储|鲍威尔|美国|美元指数|美债|日本央行|日本.{0,8}(通胀|CPI|加息|降息|利率)|日元套息|欧洲央行|欧元区|欧洲.{0,8}(通胀|CPI|利率)|英国央行|英格兰银行|英国.{0,8}(通胀|CPI|利率)|关税|贸易战|制裁|欧佩克|\bOPEC\b|原油.{0,6}(减产|增产|暴涨|暴跌)|全球经济|国际货币基金|\bIMF\b|\bG7\b|\bG20\b|Federal Reserve|\bFed\b|Powell|\bECB\b|Bank of England|eurozone|Japan.{0,24}(inflation|rate)|U\.?S\.?\s+(CPI|inflation|rate|jobs|payrolls)/i;
const US_RATE_ANCHOR_RE = /美联储|鲍威尔|美国.{0,8}(降息|加息|通胀|CPI|利率)|Federal Reserve|\bFed\b|Powell|US (CPI|inflation|rate)/i;
function assessNewsRelevance(text, headline) {
  const head = String(headline || text || ""), full = String(text || "");
  const domestic = DOMESTIC_MACRO_RE.test(head) ||
    (DOMESTIC_MACRO_RE.test(full) && /GDP|增速|社科院|预测|展望/.test(head));
  const direct = DIRECT_CRYPTO_RE.test(head);
  const strong = STRONG_GLOBAL_RE.test(head);
  const macro = MACRO_EVENT_RE.test(head);
  const majorMacro = MAJOR_MACRO_RE.test(head);
  const weakDomestic = domestic && !direct && !strong;
  // 阿曼CPI式漏洞：小国/无主体宏观数据不得借裸关键词触发，更不得套美国框架
  const weakForeignMacro = macro && !direct && !majorMacro;
  const weakMacro = weakDomestic || weakForeignMacro;
  return { level: direct ? "direct" : strong || (macro && majorMacro) ? "strong" : weakMacro ? "weak" : "none",
    domestic, weakDomestic, macro, majorMacro, weakForeignMacro, weakMacro,
    usRateAnchor: US_RATE_ANCHOR_RE.test(full) };
}
// 传导链校验：草稿推导美国降息/通胀路径，事实清单里必须有美国/美联储锚点，
// 否则就是硬扯（如国内GDP预测→降息预期），整稿作废回退/拦截。
function unsupportedTransmission(draft, sourceText) {
  const claim = /美国降息|美联储降息|降息预期|降息路径|降息节奏|降息窗口|通胀路径|推迟降息/.test(String(draft || ""));
  if (claim && !US_RATE_ANCHOR_RE.test(String(sourceText || "")))
    return "无美国/美联储锚点却推导降息/通胀路径";
  return null;
}

// === 新闻抓取与筛选机制（2026-12-22 用户定，八块接入）===
// ①检索六板块 ②时间硬门48h ③来源分级S/A/B/C ④四项评分<6不发
// ⑤摘取规则 ⑥淘汰清单 ⑦口径冲突 ⑧落选留痕（留痕存储在文件尾部）
const NEWS_SECTORS = [
  { id: "policy", label: "政策与监管", classRank: 0,
    re: /监管|立法|法案|\bSEC\b|\bCFTC\b|\bOCC\b|稳定币(法案|规则|立法)|加密税|加密货币税|regulation|regulatory|legislation|\bbill\b|stablecoin (bill|law|rules)|crypto tax|license|牌照|禁令|\bban\b|制裁|sanction/i },
  { id: "macro", label: "货币与宏观", classRank: 0,
    re: /美联储|鲍威尔|\bFOMC\b|利率|降息|加息|点阵图|dot plot|\bCPI\b|\bPPI\b|\bPCE\b|通胀|inflation|非农|nonfarm|payroll|零售销售|retail sales|美元指数|dollar index|美债|treasury yield|日本央行|欧洲央行|英国央行|关税|tariff|federal reserve|\bfed\b|powell|rate (cut|hike)/i },
  { id: "etf", label: "ETF与资金", classRank: 1,
    re: /\bETF\b|\bIBIT\b|\bFBTC\b|净流入|净流出|inflow|outflow|申赎|持仓变化|etf holdings/i },
  { id: "onchain", label: "链上与持仓", classRank: 1,
    re: /交易所余额|exchange balance|长期持有者|long-term holder|浮亏供给|巨鲸|whale|\bCME\b|永续|资金费率|funding rate|爆仓|清算|liquidat|未平仓|open interest|链上|on-chain|onchain/i },
  { id: "miner", label: "矿工与供给", classRank: 1,
    re: /难度调整|difficulty adjustment|哈希率|hashrate|hashprice|矿企|矿工|挖矿|算力|\bminer\b|\bmining\b/i },
  { id: "people", label: "人物与公司", classRank: 2,
    re: /财库|treasury company|增持|上市公司|microstrategy|blackrock|贝莱德|coinbase|binance|币安|交易所|机构|institution|anthropic|quantum|量子|密码学/i },
];
function classifySector(text) {
  const t = String(text || "");
  let best = null, bestHits = 0;
  for (const sec of NEWS_SECTORS) {
    const hits = (t.match(new RegExp(sec.re.source, "gi")) || []).length;
    if (hits > bestHits) { best = sec; bestHits = hits; }
  }
  return best ? { id: best.id, label: best.label, classRank: best.classRank }
              : { id: "other", label: "其他/盘面情绪", classRank: 3 };
}
// 来源分级：S一手公告/原始数据，A一手数据商，B专业媒体，C快讯聚合/转述线索
const OFFICIAL_SOURCE_RE = /美联储|federal reserve|日本央行|欧洲央行|英国央行|\bSEC\b|\bCFTC\b|\bOCC\b|统计局|劳工统计|bureau of labor|财政部|treasury department|官方公告|监管公告/i;
const DATA_VENDOR_RE = /farside|sosovalue|cryptoquant|glassnode|mempool\.space|hyperliquid|okx|finra|chartexchange/i;
const B_MEDIA_RE = /cointelegraph|decrypt|the block|cryptoslate|coindesk|ainvest|panews|marsbit|火星财经|路透|reuters|彭博|bloomberg/i;
function sourceGradeOf(prov, fallbackSource) {
  const name = String((prov && (prov.upstreamSource || prov.source)) || fallbackSource || "");
  const type = String((prov && prov.sourceType) || "");
  if (/mempool/i.test(name)) return "S"; // 链上浏览器原始数据
  if (OFFICIAL_SOURCE_RE.test(name) && (type === "primary_linked" || /公告/.test(name))) return "S";
  if (DATA_VENDOR_RE.test(name)) return "A";
  if (B_MEDIA_RE.test(name)) return "B";
  return "C"; // 金十快讯/X名人/聚合转述：只当线索，须向上追溯或双源印证
}
function gradeSupport(t) {
  // 每条来源独立记账：金十条目单独标记，防「金十转引某B媒体」一条冒充两源
  const entries = [{ prov: t.provenance, grade: sourceGradeOf(t.provenance, t.source) }];
  for (const mp of t.mergedProvenance || [])
    entries.push({ prov: mp, grade: sourceGradeOf(mp, mp && mp.source) });
  for (const e of entries) {
    e.name = String((e.prov && e.prov.source) || "");
    e.traceable = !!((e.prov && e.prov.url && /^https:\/\//.test(e.prov.url)) ||
      (e.prov && (e.prov.flashId || e.prov.statusId)));
    e.isJin10 = /^金十/.test(e.name);
    // C级快讯印证方：金十快讯 + X加密权威博主（Watcher Guru/WuBlockchain/
    // lookonchain/Whale Alert，2026-12-23 用户定时刻关注）；名人本人账号不算
    e.isAuthority = /X权威博主|Watcher ?Guru|WuBlockchain|lookonchain|Whale ?Alert/i.test(e.name);
    e.upstream = String((e.prov && e.prov.upstreamSource) || "");
  }
  const grades = entries.map((e) => e.grade);
  const names = new Set(entries.map((e) => e.name).filter(Boolean));
  const bCount = grades.filter((g) => g === "B").length;
  const hasSA = grades.some((g) => g === "S" || g === "A");
  // B+金十印证（2026-12-22 用户批准）：1条非金十B级专业媒体 + 1条金十同事件
  // 快讯（已由跨源合并判定同事件）算印证；金十转引的正是该B媒体时不算独立。
  const bMedia = entries.filter((e) => e.grade === "B" && !e.isJin10);
  const independent = (e) => !bMedia.some((b) =>
    e.upstream && (b.name.toLowerCase().includes(e.upstream.toLowerCase()) ||
      e.upstream.toLowerCase().includes(b.name.toLowerCase())));
  const jin10 = entries.filter((e) => e.isJin10 && independent(e));
  // B+C级快讯印证（2026-12-23 扩展）：金十或X权威博主任一同报即算印证；
  // 博主/金十转引的正是该B媒体时不算独立，防一条冒充双源
  const cFlash = entries.filter((e) => (e.isJin10 || e.isAuthority) && independent(e));
  // B级转引的正是该C级快讯（如PANews据金十报道）时不算独立印证
  const bIndependent = bMedia.filter((b) => !cFlash.some((c) =>
    b.upstream && (c.name.toLowerCase().includes(b.upstream.toLowerCase()) ||
      b.upstream.toLowerCase().includes(c.name.toLowerCase()) ||
      (/金十/.test(b.upstream) && c.isJin10))));
  const bPlusJin10 = bIndependent.length >= 1 && jin10.length >= 1;
  const bPlusCFlash = bIndependent.length >= 1 && cFlash.length >= 1;
  // 单源放宽（2026-12-23 用户定「消息属实能溯源就不要拦截」）：能溯源的
  // 单B级媒体/单C级快讯（金十/X权威博主）/名人本人发声（本人账号即源）
  // 不再因单源拦截；无链接/ID不可溯源仍不支持（verifyNewsItem 硬门另拦）。
  const traceableSingle = entries.some((e) => e.traceable);
  const corroborated = hasSA || bCount >= 2 || bPlusCFlash || names.size >= 2;
  const supported = corroborated || traceableSingle;
  const best = ["S","A","B","C"].find((g) => grades.includes(g)) || "C";
  const singleSource = supported && !corroborated;
  // 标注构成：B+C印证 / 单源已溯源，让接口看得出过门方式
  const label = supported && !hasSA && bCount < 2 && bPlusCFlash
    ? (bPlusJin10 ? "B+金十印证" : "B+C级快讯印证")
    : singleSource ? "单" + best + "级·已溯源" : best;
  return { grades, best, label, supported, corroborated, singleSource, traceableSingle,
    bCount, bPlusJin10, bPlusCFlash,
    bMediaNames: bMedia.map((e) => e.name), jin10Count: jin10.length,
    cFlashNames: cFlash.map((e) => e.name),
    composition: entries.map((e) => e.name + "(" + e.grade + ")").join("+"),
    sourceCount: names.size };
}
// 排序区分（2026-12-23）：双源印证排单源前面——印证加2分（小于评分一档10分、
// 板块差100分，只在同板块同分附近起作用，单源不挤掉已印证的）
function corroborationBonus(t) {
  return gradeSupport(t).corroborated ? 2 : 0;
}
// 淘汰清单（命中任一即弃）：目标价/评级核心、敏感人物负面/地缘军事、纯价格波动无结构
const TARGET_PRICE_RE = /目标价|price target|上调评级|下调评级|维持评级|评级上调|评级下调|analyst rating|upgrade[sd]? to|downgrade[sd]? to/i;
const SENSITIVE_RE = /遇害|刺杀|暗杀|空袭|导弹|军事行动|阵亡|assassination|airstrike|missile strike|killed in/i;
function eliminationReason(t) {
  const text = String(t.originalText || t._factText || t.originalTitle || t.title || "");
  const head = String(t.originalTitle || t.headlineZh || t.title || "");
  if (TARGET_PRICE_RE.test(head) && !/批准|法案|净流入|净流出|增持|买入|卖出|inflow|outflow|approved/i.test(head))
    return "淘汰:核心只是券商目标价/评级";
  if (SENSITIVE_RE.test(text)) return "淘汰:涉及敏感人物负面/地缘军事细节";
  if (/(涨|跌|上涨|下跌|surge|rally|drop|fall|rise)[^。]{0,20}\d+(\.\d+)?\s*%/i.test(head) &&
      classifySector(head).id === "other" && !/因为|due to|after|amid| following/i.test(head))
    return "淘汰:纯价格波动且无结构性信息";
  return null;
}
// 口径冲突：同币种金额多源差异>20%且无S级原始披露=无法判定；有S级以S级为准
function caliberConflict(t) {
  const mine = typeof parseAmounts === "function" ? parseAmounts(t.originalText || t._factText || "") : [];
  const others = [];
  for (const mp of t.mergedProvenance || []) if (mp && mp.amounts) others.push(...mp.amounts);
  const conflicts = [];
  for (const a of mine) for (const b of others)
    if (a.currency === b.currency && a.currency !== "UNKNOWN" &&
        Math.abs(a.value - b.value) / Math.max(a.value, b.value) > 0.2)
      conflicts.push({ currency: a.currency, values: [a.value, b.value] });
  return conflicts;
}
// 四项评分各0-3：相关度/可核查性/信息增量/时效性，总分<6不发
function scoreNewsCandidate(t, now) {
  const rel = t.relevance || assessNewsRelevance(t.originalText || t._factText || t.title, t.originalTitle || t.title).level;
  const relevance = rel === "direct" ? 3 : rel === "strong" ? 2 : rel === "none" ? 1 : 0;
  const text = String(t.originalText || t._factText || t.originalTitle || "");
  const support = gradeSupport(t);
  let verifiability = 0;
  if (/\d/.test(text) && (typeof parseAmounts !== "function" || parseAmounts(text).length || parsePercents(text).length)) verifiability++;
  if (support.best === "S" || support.best === "A" || support.best === "B") verifiability++;
  if (support.sourceCount >= 2 || NAMED_SOURCE_RE.test(text)) verifiability++;
  const cls = typeof classifyNews === "function" ? classifyNews(t.originalTitle || "", text) : { kind: "event" };
  const increment = t.followUp ? 3 : cls.kind === "report" ? 1 : cls.kind === "schedule" ? 2 : 2;
  const ageH = t.pub ? (now - t.pub) / 3600e3 : 999;
  const timeliness = ageH <= 24 ? 3 : ageH <= 48 ? 2 : 0;
  const total = relevance + verifiability + increment + timeliness;
  return { relevance, verifiability, increment, timeliness, total, pass: total >= 6 && timeliness > 0 };
}
// 排队老化+BTC直相关加权（2026-12-22 修排队饥饿）：板块类别差100分，
// ETF流/财库增持等BTC直接新闻长期被政策类压在前6外，排到超6小时首推时效被丢。
// 老化：等待越久加分越多，临近6小时过期加速出队（6h时老化分158>类别差）；
// BTC直相关（ETF/链上持仓/人物公司/矿工板块且直接点名BTC）同档加45。
// 只改排序不改门槛：分级/评分<6/淘汰照旧。
function queueBonus(t, now) {
  const ageH = t.pub ? Math.max(0, (now - t.pub) / 3600e3) : 0;
  const ageEff = Math.min(ageH, 6);
  // 超6小时已过首推时效、推送扫描必丢弃，老化分归零不再霸队（2026-12-22 排查：
  // 两条46h/15h政策新闻靠封顶158分长期占队首，新鲜新闻被挤出前6永远轮不到核验）
  const aging = ageH > 6 ? 0
    : Math.round((ageEff * 8 + Math.max(0, ageEff - 4) * 55) * 10) / 10;
  const text = String(t.originalTitle || "") + " " + String(t.originalText || t._factText || t.title || "");
  const btcDirect = t.relevance === "direct" &&
    ["etf", "onchain", "people", "miner"].includes(t.sector && t.sector.id) &&
    /bitcoin|\bbtc\b|比特币/i.test(text) ? 45 : 0;
  return { aging, btcDirect, total: aging + btcDirect, ageH: Math.round(ageH * 10) / 10 };
}
// Gemini失败重试上限判定：同一新闻失败满3轮不再重试（防死循环烧额度）
const NEWS_RETRY_MAX = 3;
function retryExhausted(retryList, fp) {
  if (!fp || !Array.isArray(retryList)) return false;
  const e = retryList.find((x) => x && x.fp === fp);
  return !!(e && e.attempts >= NEWS_RETRY_MAX);
}
// __NEWS_FILTER_END__
// __DOWNGRADE_START__
// 触发降级规则（2026-12-22 用户定，与新闻机制八块对齐）：
// 10 小时滚动窗口内下发过触发帖（新闻/异动，非保底数据帖）→ 严格标准；
// 连续 10 小时无触发帖 → 降级，保底数据帖提前承接（不等 22 点），
// 但新闻分级/评分/淘汰门不放松；降级期间触发帖一下发立即恢复严格。
// 保底数据帖不刷新触发计时，避免自己给自己续命。
const DOWNGRADE_WINDOW_MS = 10 * 3600e3;
const DATA_POST_COOLDOWN_MS = 12 * 3600e3; // 降级数据帖同类型冷却，防刷屏
function downgradeState(state, now) {
  const last = state && typeof state.lastTriggerAt === "number" ? state.lastTriggerAt : null;
  const hours = last == null ? null : Math.round((now - last) / 3600e3 * 10) / 10;
  const downgraded = last == null || now - last >= DOWNGRADE_WINDOW_MS;
  return { mode: downgraded ? "downgraded" : "strict", downgraded,
    lastTriggerAt: last ? new Date(last).toISOString() : null,
    hoursSinceTrigger: hours, windowHours: 10 };
}
// 候选选择：有触发帖永远优先；无触发时严格状态只在22点后补数据帖，
// 降级状态数据帖提前承接，但同类型12小时内发过的不重复下发。
function pickAiCandidate(triggers, dataPosts, bjHour, state, now) {
  if (triggers && triggers.length) return triggers[0];
  const ds = downgradeState(state, now);
  if (!dataPosts || !dataPosts.length) return null;
  if (!ds.downgraded) return bjHour >= 22 ? dataPosts[0] : null;
  const sent = (state && state.dataPostSentAt) || {};
  return dataPosts.find((t) => !sent[t.type] || now - sent[t.type] >= DATA_POST_COOLDOWN_MS) || null;
}
// 下发后状态更新：触发帖刷新计时并恢复严格；数据帖只记自身冷却，不续命。
function nextTriggerState(state, candidate, isTriggerPost, now) {
  const next = { lastTriggerAt: (state && state.lastTriggerAt) || null,
    lastTriggerType: (state && state.lastTriggerType) || null,
    lastTriggerTitle: (state && state.lastTriggerTitle) || null,
    dataPostSentAt: { ...((state && state.dataPostSentAt) || {}) } };
  if (isTriggerPost) { next.lastTriggerAt = now; next.lastTriggerType = candidate.type;
    next.lastTriggerTitle = candidate.title || null; }
  else if (candidate) next.dataPostSentAt[candidate.type] = now;
  return next;
}
// kvdb 限流判定（2026-12-24）：云端出口被 kvdb 429 限流时三路重试只会加重限流、
// 整轮新闻被扣下只剩网站队列；429 立即停手，靠缓存兜底等下一轮。
function kvdbShouldRetry(status) { return status !== 429; }
// __DOWNGRADE_END__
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
  // 加密权威博主（2026-12-23 用户定时刻关注，起因 Watcher Guru Anthropic
  // 量子笔记新闻漏抓）：C级线索与金十同级，可与单B同事件印证，单独不推
  { name: "Watcher Guru", handle: "WatcherGuru", authority: true },
  { name: "WuBlockchain", handle: "WuBlockchain", authority: true },
  { name: "lookonchain", handle: "lookonchain", authority: true },
  { name: "Whale Alert", handle: "whale_alert", authority: true },
];
const COIN_NAMES = { BTC: ["bitcoin", "btc"], ETH: ["ethereum", "eth"], SOL: ["solana", "sol"],
  XRP: ["xrp", "ripple"], DOGE: ["dogecoin", "doge"], BNB: ["bnb", "binance coin"],
  ADA: ["cardano", "ada"], LINK: ["chainlink", "link"], AVAX: ["avalanche", "avax"] };

export async function onRequestGet({ request, env }) {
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

  // 固定素材 Gemini 新闻预览（不接受任意输入，防滥用免费额度）
  if (u.searchParams.get("preview") === "japan-hike") {
    const candidate = {
      type: "news", coin: "BTC", title: "日本央行12月18日加息至1.5%",
      headlineZh: "日本央行加息至1.5%，新利率12月21日生效",
      why: "日本利率上行影响日元套息交易与全球风险资产流动性",
      // 只给 Gemini 事实清单原创表达；下方 draft 仅作校验失败/调用失败时的模板兜底，不进 prompt
      verifiedFacts: [
        "事件：日本央行12月18日把政策利率从1.25%上调到1.5%，表决结果7比2。",
        "节奏：这是日本央行今年第三次加息，37年来首次一年加息三次；新利率12月21日生效。",
        "历史同类：2024年7月底日本加息后，日经单日暴跌12.4%，日元套息资金集体平仓。",
        "原因：日本11月核心通胀2.6%，连续三个月高于2%目标。",
        "市场定价：加息落地前市场已计入约97%概率，落地后日元只小幅反弹，BTC暂时没有被带崩。",
        "传导机制：低息借日元买全球资产的套息链条成本上升，风险资产的便宜钱变少，波动可能放大。",
        "应对框架：12月21日前后不追高，观察日元是否突然走强；BTC站不稳就降仓位。",
      ],
      draft: [
        "就在12月18日，日本央行把利率从1.25%加到1.5%，7比2通过，这是今年第三次加息，37年来头一回一年加三次，新利率12月21日生效。",
        "上次日本加息引发全球踩踏是2024年7月底，日经单日暴跌12.4%，套息资金一起往外跑。",
        "本质是日本11月核心通胀2.6%，连续三个月高于2%目标，央行没法再装看不见，低息借日元买全球资产这条链在松动。",
        "这很可能预示着套息交易慢慢退潮，风险资产的便宜钱越来越少，波动会比前两年大。",
        "市场提前计入了约97%的加息概率，落地后日元只小幅反弹，BTC暂时没被带崩，真正的考验在12月21日生效之后。",
        "我的应对是12月21日前后不追高，观察日元会不会突然走强，BTC站不稳就降仓位。\n\n$BTC #蒸蚌看盘 #加密货币 #合约\n\n合约杠杆会放大亏损，可能损失全部本金，本文不构成投资建议。",
      ].join("\n\n"),
    };
    // 预览可指定模型实测免费可用性（白名单，固定素材防滥用）；指定时只试该模型不回退，便于看真实状态
    const previewModels = { helium: "gemini-helium", hydrogen: "gemini-4-hydrogen",
      neon: "gemini-4-neon", "flash-lite": "gemini-3.5-flash-lite" };
    const pm = previewModels[u.searchParams.get("model")];
    candidate.card = cardFor(candidate, metrics); candidate.card.track = toneTrackOf(candidate);
    candidate.postTitle = candidate.card.headline;
    candidate.draft = ensureTitleInBody(candidate.draft, candidate.postTitle);
    const aiWriting = await enhanceDraftWithGemini(candidate, metrics, env, now,
      pm ? { models: [pm] } : null);
    return json({ ok: true, preview: "japan-hike", draft: candidate.draft,
      draftSource: candidate.draftSource, aiWriting });
  }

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
      // 统一成 {title,desc,link,pub,author,guid} 再走同一关键词门/分级/去重；
      // html 源（火星财经快讯页）解析列表项，发布时间取快讯 id 前14位
      // YYYYMMDDHHmmss（北京时间，与页面 time-left 显示一致），无 id 时间不用
      const items = feed.html
        ? [...xml.matchAll(/<div class="time-left">[^<]+<\/div><\/div><a href="(https:\/\/news\.marsbit\.co\/flash\/(\d+)\.html)" class="item-title[^"]*"[^>]*>([^<]+)<\/a><h3 class="item-detail"><div>([\s\S]*?)<\/h3>/g)]
            .slice(0, 30).map((m) => {
              const ts = m[2].slice(0, 14);
              const pub = /^\d{14}$/.test(ts)
                ? Date.parse(ts.slice(0, 4) + "-" + ts.slice(4, 6) + "-" + ts.slice(6, 8) +
                    "T" + ts.slice(8, 10) + ":" + ts.slice(10, 12) + ":" + ts.slice(12, 14) + "+08:00")
                : NaN;
              return { title: clean(m[3]),
                desc: clean(m[4].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").slice(0, 500),
                link: m[1], pub, author: null, guid: m[2] };
            })
        : [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 30).map(([, block]) => ({
            title: clean(tag(block, "title")),
            desc: clean(tag(block, "description")).replace(/<[^>]+>/g, " "),
            link: clean(tag(block, "link")),
            pub: Date.parse(tag(block, "pubDate") || ""),
            author: clean(tag(block, "dc:creator")) || null,
            guid: clean(tag(block, "guid")) || null,
          }));
      if (feed.html && !items.length) throw new Error("快讯列表解析为空（页面结构可能已变）");
      let hit = 0;
      for (const { title, desc, link, pub, author, guid } of items) {
        if (!title || !pub || now - pub > 48 * 3600e3) continue; // 时间硬门48h+须有明确时间戳
        // 火星快讯混排泛AI/半导体/美股（2026-12-26 接入要求）：标题属非加密
        // 科技且标题无加密锚点的一律过滤，不靠正文顺带命中的「算力」等词混入
        if (feed.html && /人工智能|数据要素|半导体|存储芯片|芯片|美股|纳斯达克|标普|道琼斯|机器人/.test(title) &&
            !/比特币|以太坊|\bBTC\b|\bETH\b|加密|区块链|稳定币|数字货币|代币|链上|钱包|交易所|币安|binance|coinbase|MEV|质押|挖矿|矿企|矿工/i.test(title)) continue;
        const low = title.toLowerCase();
        // 中文源（PANews）用中文关键词门（含歧义共现），英文源用英文关键词表
        const kw = feed.zh ? (jin10Match(title + " " + desc) ||
            (celebMatch(title) ? ["加密相关", "中文加密媒体快讯，情绪与资金面先行"] : null))
          : KEYWORDS.find(([k]) => low.includes(k.toLowerCase()));
        if (!kw) continue;
        if (assessNewsRelevance(title + " " + desc, title).weakMacro) continue; // 小国宏观不触发
        const coin = feed.zh
          ? (/以太坊|ETH/i.test(title) && coins.includes("ETH") ? "ETH" : (coins[0] || "BTC"))
          : coins.find((c) => (COIN_NAMES[c] || [c.toLowerCase()]).some((n) => low.includes(n))) || coins[0] || "BTC";
        const cls = classifyNews(title, desc);
        const headlineZh = feed.zh ? title : zhHeadline(title, kw[1]);
        // 中文媒体转引标注上游（据X报道），印证独立性判定用
        const upstreamZh = feed.zh
          ? ((desc.match(/据([^，。；]{2,24}?)(?:报道|消息|数据)/) || [])[1] || null) : null;
        hit++;
        triggers.push({
          type: "news", coin, score: 65, link, source: feed.name, pub: pub || null,
          originalTitle: title, originalText: title + " " + desc, headlineZh,
          provenance: makeProvenance({ source: feed.name, sourceType: "established_media", tier: 60,
            url: link, publishedAt: pub || null, originalTitle: title, originalText: title + " " + desc,
            author, guid,
            upstreamSource: upstreamZh }),
          title: "新闻触发：" + title,
          why: "命中「" + kw[0] + "」：" + kw[1] + (cls.kind === "report" ? "；这是报告/累计统计口径（" + cls.period + "），不是刚发生的新事件" : "") + "。新闻先动情绪、后动价格，看 $" + coin + " 关键位是否被有效突破/跌破再下结论。",
          draft: newsDraft(coin, "news" + title.slice(0, 20), {
            when: timeLabel(pub, now), headline: headlineZh, kind: cls.kind, period: cls.period,
            scheduleFacts: extractScheduleFacts(title + " " + desc),
            essence: cls.kind === "report" ? "累计数字反映的是统计期内的总暴露，不是单日新增；" + kw[1] : kw[1],
            implication: "资金会先按这个方向重新定价 $" + coin + "，但持续性要看后续数据和价格确认",
            impact: "价格和量能跟上，这条消息才算真变量；不跟，就是一闪而过的噪音。",
            response: pick(["我先看 $" + coin + " 关键位有没有被有效突破或跌破。没确认我不动，确认了再谈仓位——消息面交易，慢半拍比追错强。",
                            "我不急着下单。等 $" + coin + " 价格给出方向、费率别太挤，我再决定跟不跟。"], "news2" + title.slice(0, 12)),
          }, metrics),
        });
        if (hit >= 10) break;
      }
      sources.push({ name: feed.name + (feed.html ? " 快讯" : " 新闻 RSS"), ok: true, note: "扫描" + items.length + "条，命中" + hit + "条" });
    } catch (e) {
      sources.push({ name: feed.name + (feed.html ? " 快讯" : " 新闻 RSS"), ok: false,
        note: (feed.html ? "暂不可用：" : "") + e.message });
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
      // 快讯时间为北京时间；时间硬门48h（最新50条实际远新于此），无时间戳不用
      const pub = Date.parse(String(item.time || "").replace(" ", "T") + "+08:00");
      if (!pub || now - pub > 48 * 3600e3) continue;
      const kw = jin10Match(content);
      if (!kw) continue;
      const coin = /以太坊|ETH/i.test(content) && coins.includes("ETH") ? "ETH" : (coins[0] || "BTC");
      // 只取标题/摘要作信号：优先【】标题，否则截取前60字，不全文转载
      const bracket = content.match(/【([^】]{4,60})】/);
      const headline = bracket ? bracket[1] : content.slice(0, 60);
      const sourceName = String((item.data && item.data.source) || "").trim();
      const sourceLink = String((item.data && item.data.source_link) || "").trim();
      hit++;
      triggers.push({
        type: "news", coin, score: item.important ? 80 : 68,
        link: /^https:\/\//.test(sourceLink) ? sourceLink : "https://www.jin10.com/",
        source: "金十快讯", pub: pub || null,
        originalTitle: headline, originalText: content, headlineZh: headline,
        provenance: makeProvenance({ source: sourceName ? "金十快讯转引" + sourceName : "金十快讯",
          sourceType: sourceLink ? "primary_linked" : "flash_publisher", tier: sourceLink ? 85 : 70,
          url: /^https:\/\//.test(sourceLink) ? sourceLink : null, publishedAt: pub || null,
          originalTitle: headline, originalText: content, flashId: item.id ? String(item.id) : null,
          upstreamSource: sourceName || null }),
        title: "金十快讯：" + headline,
        why: "命中「" + kw[0] + "」：" + kw[1] + (item.important ? "；金十标为重要快讯" : "") + "。快讯先动情绪、后动价格，看 $" + coin + " 关键位是否被有效突破/跌破再下结论。",
        draft: newsDraft(coin, "jin10" + headline.slice(0, 16), {
          when: timeLabel(pub, now), headline, ...classifyNews(headline, content),
          scheduleFacts: extractScheduleFacts(content),
          essence: kw[1],
          implication: "短线资金会先交易这个预期，$" + coin + " 的方向要等价格和量能确认",
          impact: "快讯先动情绪、后动价格，量能跟上才算真变量，不跟就是噪音。",
          response: pick(["我先看 $" + coin + " 关键位有没有被有效突破或跌破。没确认我不动，确认了再谈仓位。",
                          "我不追第一根K线。等 $" + coin + " 方向确认、费率不挤，我再决定跟不跟。"], "jin10b" + headline.slice(0, 12)),
        }, metrics),
      });
      if (hit >= 10) break;
    }
    sources.push({ name: "金十数据快讯", ok: true, note: "扫描最新" + arr.length + "条，命中" + hit + "条" });
  } catch (e) {
    sources.push({ name: "金十数据快讯", ok: false, note: e.message });
  }


  // ---- X 名人+加密权威博主消息（公开 RSS 镜像，关键词过滤）----
  {
    let okCount = 0, hit = 0;
    const xStatus = [];
    for (const celeb of CELEBS) {
      let xml = null;
      for (const inst of X_INSTANCES) {
        try {
          const res = await fetch(inst + "/" + celeb.handle + "/rss", { headers: { "User-Agent": "Mozilla/5.0 ActNow" } });
          if (res.ok) { const t = await res.text(); if (t.includes("<item>")) { xml = t; break; } }
        } catch (e) { /* 镜像失效换下一个 */ }
      }
      if (!xml) { xStatus.push(celeb.name + ":抓不到"); continue; }
      okCount++;
      xStatus.push(celeb.name + ":ok");
      const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 10);
      for (const [, block] of items) {
        const title = clean(tag(block, "title")).replace(/^RT by @\w+:\s*/, "");
        const desc = clean(tag(block, "description")).replace(/<[^>]+>/g, " ");
        const rawLink = clean(tag(block, "link")) || clean(tag(block, "guid"));
        const statusId = (rawLink.match(/status\/(\d+)/) || [])[1] || null;
        const link = statusId ? "https://x.com/" + celeb.handle + "/status/" + statusId : rawLink;
        const pub = Date.parse(tag(block, "pubDate") || "");
        if (!title || title.length < 12 || !pub || now - pub > 48 * 3600e3) continue;
        if (!celebMatch(title)) continue;
        const coin = /ethereum|\beth\b/i.test(title) && coins.includes("ETH") ? "ETH"
          : /\bbnb\b/i.test(title) && coins.includes("BNB") ? "BNB" : (coins[0] || "BTC");
        const headlineZh = zhHeadline(title, "", celeb.name);
        hit++;
        // 权威博主转引B级媒体时标上游，印证判定不算独立（防一条冒充双源）
        const upstreamHit = celeb.authority
          ? ["Cointelegraph", "Decrypt", "The Block", "CryptoSlate", "CoinDesk"]
              .find((m) => (title + " " + desc).toLowerCase().includes(m.toLowerCase())) : null;
        triggers.push({
          type: "celeb", coin, score: celeb.authority ? 78 : 82, priority: 1, source: celeb.name, pub: pub || null,
          link: link || null, originalTitle: title, originalText: title + " " + desc, headlineZh,
          provenance: makeProvenance({ source: celeb.authority ? celeb.name + "（X权威博主）" : celeb.name + "本人账号",
            sourceType: celeb.authority ? "authority_flash" : "primary_actor",
            tier: celeb.authority ? 70 : statusId ? 90 : 45, url: link || null, publishedAt: pub || null,
            originalTitle: title, originalText: title + " " + desc, statusId,
            upstreamSource: upstreamHit || null,
            transport: "公开RSS镜像" }),
          title: celeb.name + (celeb.authority ? " 快讯：" : " 发声：") + title.slice(0, 60),
          why: celeb.authority
            ? celeb.name + " 是加密权威快讯账号，其报道常先于专业媒体；C级线索须与B级媒体同事件印证才推，单独不推防谣言。先看 $" + coin + " 价格是否跟随。"
            : celeb.name + " 是能左右市场情绪的人，其加密/市场相关发言常引发跟随交易；先看 $" + coin + " 价格是否跟随，名人喊话不等于趋势。",
          draft: newsDraft(coin, "celeb" + celeb.handle + title.slice(0, 14), {
            when: timeLabel(pub, now), headline: headlineZh.startsWith(celeb.name) ? headlineZh : celeb.name + "开口了：" + headlineZh, kind: "event",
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
    sources.push({ name: "X 名人+权威博主（CZ/马斯克/特朗普/Vitalik/孙宇晨/Saylor/Watcher Guru/WuBlockchain/lookonchain/Whale Alert）", ok: okCount > 0,
      note: okCount ? "RSS镜像抓到 " + okCount + "/" + CELEBS.length + " 个账号，关键词命中 " + hit + " 条；逐个状态 " + xStatus.join("、") + "（镜像不稳定，抓不到如实标注）"
                     : "待接入：RSS镜像当前不可达，靠新闻源转述兜底；逐个状态 " + xStatus.join("、") });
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
      // 用户定（2026-12-20）：链上消息必须属实可查——先按哈希查交易明细核实，
      // 输出合计与列表对不上或查不到就不触发不推；推送附完整哈希+查询链接。
      // value 是全部输出合计（含找零），最大单笔输出单独标明，避免把找零算成转账。
      let maxOut = null, outCount = null, txStatus = null, verified = false;
      try {
        const txRes = await fetch("https://mempool.space/api/tx/" + t.txid);
        if (txRes.ok) {
          const tx = await txRes.json();
          const outs = (tx.vout || []).map((o) => o.value / 1e8);
          const sumOut = outs.reduce((a, b) => a + b, 0);
          if (outs.length && Math.abs(sumOut - btc) < 0.01) {
            verified = true; maxOut = Math.max(...outs); outCount = outs.length;
            txStatus = tx.status && tx.status.confirmed ? "已确认（区块高度 " + tx.status.block_height + "）" : "待确认（内存池）";
          }
        }
      } catch (e) {}
      if (!verified) continue; // 核实不了的链上消息不推，宁可漏一条
      const splitNote = maxOut !== null && maxOut < btc * 0.9 ? "（全部输出合计，最大单笔输出 " + maxOut.toFixed(1) + " BTC、共 " + outCount + " 个输出，含找零/拆分）" : "";
      triggers.push({
        type: "onchain_whale", coin: "BTC", score: 70, txid: t.txid, sourceUrl: "https://mempool.space/tx/" + t.txid,
        verifyBlock: "——核实信息（复制发布时删掉这段）——\n交易哈希：" + t.txid + "\n查询链接：https://mempool.space/tx/" + t.txid + "\n全部输出合计 " + btc.toFixed(2) + " BTC，最大单笔输出 " + maxOut.toFixed(2) + " BTC，共 " + outCount + " 个输出，状态：" + txStatus + "。方向/地址归属未标注，不判断进出交易所。",
        title: "链上大额转账 " + btc.toFixed(1) + " BTC 待确认" + splitNote + " txid:" + String(t.txid).slice(0, 8),
        why: "大额转账若转入交易所可能预示抛压，转出则偏囤币；方向未确认前只是预警，不单独作为交易依据。",
        verifiedFacts: [
          "链上事实（已按交易哈希查 mempool 明细核实）：全部输出合计 " + btc.toFixed(2) + " BTC，最大单笔输出 " + maxOut.toFixed(2) + " BTC，共 " + outCount + " 个输出，状态：" + txStatus + "。",
          "口径：全部输出合计含找零/拆分，不等于单笔转账额；正文报数必须区分合计与最大单笔输出，不得把合计写成一笔转出。",
          "方向与接收地址归属未标注：不得判断进出交易所，只能写方向未确认、只是预警。",
        ],
        draft: makeDraft("BTC", "whale" + Math.round(btc), [
          pick(["链上刚动了一笔大的：" + btc.toFixed(1) + " 枚 $BTC 进了内存池，约 $" + fmt(btc * (metrics.BTC ? metrics.BTC.px : 0)) + "。",
                "盯到一笔链上大额转账：" + btc.toFixed(1) + " 枚 $BTC，价值约 $" + fmt(btc * (metrics.BTC ? metrics.BTC.px : 0)) + "。"], "whale" + Math.round(btc)),
          "大额转账本身不分多空，关键看去向：进交易所是潜在抛压，出交易所偏囤币。方向没确认之前，它只是预警，不是信号。" + (splitNote ? "口径先说清：这个数是全部输出合计，最大单笔输出 " + maxOut.toFixed(1) + " BTC、共 " + outCount + " 个输出，含找零/拆分。" : ""),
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
  // ---- 矿工与供给：mempool.space 难度调整（S级原始数据，免费公开）----
  try {
    const dr = await fetch("https://mempool.space/api/v1/difficulty-adjustment");
    if (!dr.ok) throw new Error("HTTP " + dr.status);
    const d = await dr.json();
    const chg = parseFloat(d.difficultyChange), remain = parseInt(d.remainingBlocks, 10);
    sources.push({ name: "mempool.space 难度调整/矿工供给（S级）", ok: true,
      note: "预计难度变化 " + (isFinite(chg) ? chg.toFixed(2) + "%" : "未知") + "，距调整约 " + remain + " 个区块" });
    if (isFinite(chg) && Math.abs(chg) >= 3 && remain <= 144) {
      triggers.push({
        type: "miner_difficulty", coin: "BTC", score: 66, priority: 2,
        title: "BTC 难度调整临近：预计" + (chg > 0 ? "上调" : "下调") + " " + Math.abs(chg).toFixed(1) + "%，约 " + remain + " 个区块后",
        why: "难度调整反映矿工算力进出与成本变化：难度下调说明矿工承压离场、抛售压力可能缓解；上调说明算力涌入、成本抬升。",
        verifiedFacts: [
          "链上原始数据（mempool.space）：预计难度变化 " + chg.toFixed(2) + "%，距下次调整约 " + remain + " 个区块。",
          "口径：预计值随出块速度变化，不是已落地调整；不得写成难度已经调整。",
        ],
        draft: makeDraft("BTC", "miner" + Math.round(chg), [
          "矿工面有个信号：$BTC 下次难度调整预计" + (chg > 0 ? "上调" : "下调") + "约 " + Math.abs(chg).toFixed(1) + "%，还剩约 " + remain + " 个区块。",
          chg < 0 ? "难度往下调，说明有矿工扛不住成本在关机。历史上矿工投降出清之后，抛售压力往往反而减轻，但这不是立刻反转的保证。"
                  : "难度往上调，说明算力还在涌入，矿工成本抬升。成本线抬高对价格是支撑，但也意味着矿工需要卖币覆盖电费，供给面不轻松。",
          "先看调整落地后算力稳不稳、矿企有没有抛售动作。供给面的信号要配合价格结构看，单看难度不定方向。",
        ]),
      });
    }
  } catch (e) {
    sources.push({ name: "mempool.space 难度调整/矿工供给（S级）", ok: false, note: e.message });
  }
  sources.push({ name: "Whale Alert / Etherscan 巨鲸监控", ok: false, note: "API待接入：无免费无 key 接口；X账号@whale_alert已纳入权威博主关注（C级线索）" });
  sources.push({ name: "宏观日历 CPI/FOMC", ok: false, note: "待接入：需日历数据源" });
  sources.push({ name: "CoinDesk 新闻 RSS", ok: false, note: "实测 429 限流，未接入" });
  sources.push({ name: "Farside/SoSoValue ETF资金流（A级）", ok: false, note: "待接入：无免费稳定接口，ETF流暂靠B级媒体转述+双源印证，不编数据" });
  sources.push({ name: "CryptoQuant/Glassnode 链上指标（A级）", ok: false, note: "待接入：需API key，交易所余额/长持者暂无一手数据" });
  sources.push({ name: "官方公告直连 SEC/CFTC/FOMC（S级）", ok: false, note: "待接入：暂靠金十转引原始链接定级追溯" });

  // ---- P3 数据分析补足帖（每日目标5篇，新闻不够用这3个方面补）----
  // 选型理由：①多空比看散户站队（反向指标）②乖离率看价格偏离均线（均值回归）
  // ③费率+持仓+溢价看杠杆拥挤度（清算风险）。三者分别对应情绪、位置、杠杆，互不重复。
  let dataPosts = []; // 后面推送扫描会按 Gemini 结果重组，不能用 const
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

  // 相关性即优先级（2026-12-20 用户定）：越相关越靠前。
  // 直接加密（BTC/ETH/ETF/爆仓/稳定币）> 强全球/主要经济体宏观 > 其他命中；
  // 金十重要标记与新鲜度只作同档加分，不跨档。新闻只留相关性最高的 6 条进后续核验。
  for (const t of triggers) {
    if (t.type !== "news" && t.type !== "celeb") continue;
    const rel = assessNewsRelevance(t.originalText || t.title, t.originalTitle || t.title);
    t.relevance = rel.level;
    // 六板块标签 + 来源分级 + 四项评分（2026-12-22 机制）：与相关性分档整合，
    // 排序=板块类别（政策宏观>数据>事件人物>盘面情绪）→四项总分→相关性→新鲜度
    t.sector = classifySector((t.originalTitle || "") + " " + (t.originalText || ""));
    t.sourceGrade = sourceGradeOf(t.provenance, t.source);
    t.selection = scoreNewsCandidate(t, now);
    const relBase = rel.level === "direct" ? 92 : rel.level === "strong" ? 78 : 62;
    t.baseScore = (3 - t.sector.classRank) * 100 + t.selection.total * 10 + relBase / 10 +
      (t.pub && now - t.pub < 3600e3 ? 0.5 : 0);
    t.queueBonus = queueBonus(t, now); // 老化出队+BTC直相关加权，只排序不放松门槛
    t.score = t.baseScore + t.queueBonus.total;
  }
  // 先跨源合并同事件再排名截断：双源印证的事件不能在合并前被排名挤掉（机制③④）
  const dedupStats = dedupeNewsTriggers(triggers);
  triggers = dedupStats.list;
  const newsAll = triggers.filter((t) => t.type === "news" || t.type === "celeb")
    .sort((a, b) => b.score - a.score);
  // 核验回填（2026-12-22 排查修复）：先对全部候选核验、再取核验通过的前6，
  // 不再先截前6再核验——旧逻辑前6里4条被单源门拦下后不递补，
  // 排第7名后的新鲜合格新闻永远进不了队，队里只剩超期旧闻。
  triggers = triggers.filter((t) => t.type !== "news" && t.type !== "celeb").concat(newsAll);
  for (const t of triggers) {
    if (t.priority == null) t.priority = t.type === "news" ? 1 : 2;
    if (!t.sector) t.sector = t.type === "miner_difficulty" ? { id: "miner", label: "矿工与供给", classRank: 1 }
      : t.type && t.type.startsWith("onchain") ? { id: "onchain", label: "链上与持仓", classRank: 1 }
      : { id: "other", label: "其他/盘面情绪", classRank: 3 };
    if (!t.sourceGrade && t.type && t.type.startsWith("onchain")) t.sourceGrade = "S";
    if (!t.sourceGrade && t.type === "miner_difficulty") t.sourceGrade = "S";
  }
  const verifyStats = verifyNewsTriggers(triggers, now);
  triggers = verifyStats.list;
  // 核验通过的新闻只留前6进队，其余合格但排名靠后的留痕排队（机制⑧）
  const verifiedNews = triggers.filter((t) => t.type === "news" || t.type === "celeb")
    .sort((a, b) => b.score - a.score);
  if (verifiedNews.length > 6) {
    const excess = verifiedNews.slice(6);
    verifyStats.held.push(...excess.map((t) => ({ title: t.title, source: t.source,
      sector: t.sector || null, sourceGrade: t.sourceGrade || null,
      selection: t.selection || null, dedup: t.dedup || dedupFeatures(t.title), pub: t.pub || null,
      reasons: ["落选:核验通过但排名未进前6，排队等下一轮"] })));
    triggers = triggers.filter((t) => !excess.includes(t));
  }
  // 配图观点标题与草稿同步产出：大标题一句话核心判断 + 事件→影响→应对三格 + 方向
  for (const t of [...triggers, ...dataPosts]) { t.card = cardFor(t, metrics); t.card.track = toneTrackOf(t);
    t.card.news = newsHeadlineOf(t, 32);
    t.postTitle = t.card.headline; if (t.draft) t.draft = insertNewsHeadline(ensureTitleInBody(t.draft, t.postTitle), t); }
  triggers.sort((a, b) => a.priority - b.priority || b.score - a.score);
  // 服务端已推历史去重（2026-12-20 凌晨，用户睡觉免手动版）：
  // 背景：已推历史原设计在 Worker 端，需用户重粘代码+绑 KV；用户不做了。
  // 改由本接口承担：推送端请求（src=push，或旧 Worker 只带 coins 无阈值参数）时，
  // 读 kvdb.io 免费 KV 里的已推新闻指纹历史（全球一致，不受 Cache 单机房影响），
  // 比对窗口 7 天：同事件无新事实不推，有实质进展才推并标明进展点；发布超 6h
  // 的旧闻不首推；再把本轮排第一的新闻记入历史——旧 Worker 每轮只推排第一的
  // 那条，故「记第一条」≈「记已推」，它无需任何改动。
  // 网站手动扫描带 th15 等参数（或 src=site），不读不记，队列照常看全量。
  // 边界：用户强调准确优先，kvdb 历史读不到/写不进时新闻降级不推（非新闻照常），
  // 宁可漏一条不冒重复推；若 Worker 推送失败，该条已被记入历史不会再推；
  // bucket id 在公开仓库里，理论上可被投毒，靠条目形状校验+7天过期兜底，
  // 日后绑了 Cloudflare KV 可整体替换此存储。
  const srcParam = u.searchParams.get("src");
  const isPushScan = srcParam === "push" || (!srcParam && !u.searchParams.has("th15"));
  let serverDedup = { applied: false };
  let pushHistory = [], pushHistoryOk = false;
  if (isPushScan) {
    const r = await applyServerNewsDedup(triggers, now);
    triggers = r.triggers;
    serverDedup = r.info;
    pushHistory = r.history || []; pushHistoryOk = !!r.historyOk;
  }
  // Gemini 只重写本轮实际候选（推送端排第一条；无触发且北京时间22点后才候选数据补足帖，
  // 网站扫描候选排第一条/第一条数据帖），避免每轮全量生成耗尽免费额度。
  // 无 key、超时、HTTP/配额错误或输出校验不合格，一律保留模板草稿，推送不中断。
  // 落选留痕（2026-12-22 机制⑧）：淘汰候选与原因记服务端 kvdb（只存标题/指纹/
  // 原因/时间/板块/分级/评分），下一轮先查是否有新权威进展，避免反复捡废料。
  // 只有推送扫描读写，网站扫描只返回本轮落选清单不落库。
  let rejectedHistory = { applied: false, stored: 0, revived: [] };
  if (isPushScan) {
    try {
      const prev = await readRejectedHistory(now);
      const prevFps = new Set(prev.map((x) => x.fp).filter(Boolean));
      for (const t of triggers)
        if (t.dedup && prevFps.has(t.dedup.fp)) {
          t.revivedFromRejected = true;
          rejectedHistory.revived.push(t.title);
        }
      const merged = mergeRejected(prev, verifyStats.held, now);
      await writeRejectedHistory(merged, now);
      rejectedHistory = { applied: true, stored: merged.length, revived: rejectedHistory.revived };
    } catch (e) { rejectedHistory = { applied: false, stored: 0, revived: [], error: "rejected-store-unavailable" }; }
  }
  const bjHour = new Date(now + 8 * 3600e3).getUTCHours();
  // 触发降级状态：服务端 kvdb 记录最近触发帖下发时间；网站扫描只读展示，推送扫描读写。
  let triggerState = null;
  try { triggerState = await readTriggerState(now); } catch (e) { triggerState = null; }
  const aiCandidate = pickAiCandidate(triggers, dataPosts, bjHour, triggerState, now);
  // 省免费额度：只有推送扫描才调 Gemini（Helium 每天仅20次），网站手动扫描不调、
  // 只看触发队列，避免看页面就把额度烧光导致正式推送没得写。
  const aiWriting = isPushScan
    ? await enhanceDraftWithGemini(aiCandidate, metrics, env, now)
    : { configured: !!env.GEMINI_API_KEY, attempted: false, used: false, fallback: "site-scan-skip" };
  // 只要 Gemini 写的帖（2026-12-20 用户定）：推送扫描只下发 Gemini 改写成功的那一条，
  // 模板稿一律不推——Gemini 失败/校验不合格本轮就不推，下一轮再试。
  if (isPushScan) {
    const isTriggerPost = !!(aiCandidate && triggers.includes(aiCandidate));
    if (aiWriting.used && aiCandidate && isTriggerPost) { triggers = [aiCandidate]; dataPosts = []; }
    else if (aiWriting.used && aiCandidate && dataPosts.includes(aiCandidate)) { triggers = []; dataPosts = [aiCandidate]; }
    else { triggers = []; dataPosts = []; }
    // 实际下发才记状态：触发帖刷新10小时窗口（降级中则立即恢复严格），
    // 保底数据帖只记自身冷却、不刷新触发计时。已推历史也在下发后记，
    // 写失败不撤稿（Worker端去重兜底），状态回传 serverDedup.write 诊断。
    if (aiWriting.used && aiCandidate) {
      if (aiCandidate.draft) aiCandidate.draft = insertNewsHeadline(ensureTitleInBody(aiCandidate.draft, postTitleOf(aiCandidate)), aiCandidate);
      if (aiCandidate.verifyBlock && aiCandidate.draft && !aiCandidate.draft.includes(aiCandidate.txid))
        aiCandidate.draft += "\n\n" + aiCandidate.verifyBlock;
      // 服务端直推手机（配了 WxPusher 密钥才启用）；成功则清空返回防 Worker 双推，
      // 失败保留 triggers 交 Worker 兜底。结果记 serverDedup.wxServer 可查。
      const wx = await sendWxPusherServer(env, aiCandidate, metrics, u.origin);
      serverDedup.wxServer = wx;
      if (wx.ok) { triggers = []; dataPosts = []; serverDedup.deliveredVia = "pages-wxpusher"; }
      else if (wx.configured) serverDedup.deliveredVia = "worker-fallback";
      triggerState = nextTriggerState(triggerState, aiCandidate, isTriggerPost, now);
      triggerState.lastPush = { at: now, title: aiCandidate.title, via: serverDedup.deliveredVia || "worker",
        wxOk: wx.configured ? wx.ok : null };
      try { serverDedup.triggerStateWrite = await writeTriggerState(triggerState, now); }
      catch (e) { serverDedup.triggerStateWrite = { ok: false, error: String(e && e.message || e) }; }
      if (isTriggerPost && pushHistoryOk) {
        try { serverDedup.write = await recordDelivered(aiCandidate, pushHistory, now);
          serverDedup.recorded = aiCandidate.title; }
        catch (e) { serverDedup.write = { ok: false, error: String(e && e.message || e) }; }
      }
    } else if (aiCandidate && (aiCandidate.type === "news" || aiCandidate.type === "celeb")) {
      // Gemini失败新闻不进已推历史，记重试次数，下一轮可再试（满3轮放弃）
      try { serverDedup.retryWrite = await recordRetryAttempt(aiCandidate, now); }
      catch (e) { serverDedup.retryWrite = { ok: false, error: String(e && e.message || e) }; }
    }
  }
  for (const t of [...triggers, ...dataPosts]) if (t.draft) t.draft = insertNewsHeadline(ensureTitleInBody(t.draft, postTitleOf(t)), t);
  // 链上帖核实块在 Gemini 改写之后再附上，保证推送里一定有完整哈希+链接可查
  for (const t of triggers) if (t.verifyBlock && t.draft && !t.draft.includes(t.txid)) t.draft += "\n\n" + t.verifyBlock;
  for (const t of [...triggers, ...dataPosts]) { delete t._factText; // 内部事实文本不下发
    for (const mp of t.mergedProvenance || []) delete mp._origText; }
  const diag = u.searchParams.get("diag") === "storage" ? await storageDiag(now) : undefined;
  return json({ ok: true, scannedAt: new Date(now).toISOString(), coins, metrics, triggers, dataPosts,
    dailyTarget: 5, rulesVersion: "2026-12-22-news-mechanism+downgrade+dual-tone+queue-aging+brand-tag+queue-backfill+b-jin10+x-authority+panews+single-source-note+cat-card+subject-card+glyph-atlas+bg-library+cat-v3+bg-variants+push-delivery+marsbit+title-in-body+cover-dual-track", sources, aiWriting,
    downgrade: downgradeState(triggerState, now), diag,
    // 推送状态上屏：队列只是候选备份，是否已推手机看这里（最近下发时间/标题/通道）
    pushState: { lastDispatchedAt: triggerState && triggerState.lastTriggerAt
        ? new Date(triggerState.lastTriggerAt).toISOString() : null,
      lastTitle: (triggerState && triggerState.lastTriggerTitle) || null,
      lastPush: (triggerState && triggerState.lastPush) || null,
      wxServerConfigured: !!(env.WXPUSHER_SPT || (env.WXPUSHER_APP_TOKEN && env.WXPUSHER_UID)),
      store: serverDedup.store || "kvdb" },
    selection: { rejected: verifyStats.held, rejectedHistory,
      sectors: NEWS_SECTORS.map((x) => x.label),
      grading: "S一手/A数据商/B专业媒体/C快讯线索；能溯源的单B/单C快讯/名人本人发声可进队（双源印证排序优先），无源传闻/溯源不全仍拦；新闻帖尾带「消息源于新闻，未核实溯源，仅供参考。」",
      scoring: "相关度/可核查性/信息增量/时效性各0-3，总分<6不发" },
    dedup: { newsBefore: dedupStats.before, newsAfter: dedupStats.after, merged: dedupStats.merged,
      heldUnverified: verifyStats.held, historyWindowDays: 7, server: serverDedup } });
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
  [/european central bank|\becb\b/i, "欧洲央行"], [/bank of england/i, "英国央行"],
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
  const t = String(title);
  const trim = (x) => String(Math.round(x * 100) / 100);
  // 金额币种核对：只有原文明确带 $/USD/dollars 才写美元；裸 billion/million
  // 只换算数量级（亿/万），不替原文发明币种。
  let m = t.match(/(?:\$|USD\s*)([\d,]+(?:\.\d+)?)\s*(trillion|billion|million|bn|b|m)?\b/i)
    || t.match(/([\d,]+(?:\.\d+)?)\s*(trillion|billion|million)\s*(?:dollars?|USD)\b/i);
  if (m) {
    const n = parseFloat(m[1].replace(/,/g, ""));
    const unit = (m[2] || "").toLowerCase();
    if (unit === "trillion") return trim(n) + "万亿美元";
    if (unit === "billion" || unit === "bn" || unit === "b") return trim(n * 10) + "亿美元";
    if (unit === "million" || unit === "m") return n >= 100 ? trim(n / 100) + "亿美元" : trim(n * 100) + "万美元";
    return n.toLocaleString("en-US") + "美元";
  }
  m = t.match(/([\d,]+(?:\.\d+)?)\s*(trillion|billion|million)\b/i);
  if (!m) return "";
  const n = parseFloat(m[1].replace(/,/g, ""));
  const unit = m[2].toLowerCase();
  if (unit === "trillion") return trim(n) + "万亿";
  if (unit === "billion") return trim(n * 10) + "亿";
  return n >= 100 ? trim(n / 100) + "亿" : trim(n * 100) + "万";
}
// 报告/累计统计判定：强信号词命中即 report；「record high 价格创新高」是事件不是报告
function classifyNews(title, desc) {
  const s = String(title || "") + " " + String(desc || "");
  const isSchedule = /下周看点|本周看点|日程预览|公布日程|将于|定于|待公布|即将公布|数据前瞻|把脉/.test(s);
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
  return { kind: isSchedule ? "schedule" : isReport ? "report" : "event", period };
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
// 日程预览关键数据提取：公布日期/预期值/概率原文有就必须进草稿（币安新规）
function extractScheduleFacts(text) {
  const t = String(text || ""), out = [];
  const dates = [...new Set([...t.matchAll(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/g)].map((m) => m[1] + "月" + m[2] + "日"))];
  if (dates.length) out.push("公布日期：" + dates.slice(0, 3).join("、"));
  for (const label of ["预期", "概率"]) {
    const m = t.match(new RegExp(label + "[^。；，,]{0,24}?(\\d+(?:\\.\\d+)?)\\s*%"));
    if (m) out.push(label + " " + m[1] + "%");
  }
  return out.join("；");
}
// === 溯源核验与事实指纹（2026-12-20）===
// __NEWS_VERIFY_START__
function textHash(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text || "")) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16);
}
function makeProvenance(o) {
  return {
    source: o.source || null, sourceType: o.sourceType || "unknown", tier: o.tier || 0,
    url: o.url || null, publishedAt: o.publishedAt ? new Date(o.publishedAt).toISOString() : null,
    originalTitle: o.originalTitle || null, originalTextHash: textHash(o.originalText || o.originalTitle || ""),
    author: o.author || null, guid: o.guid || null, flashId: o.flashId || null,
    statusId: o.statusId || null, upstreamSource: o.upstreamSource || null,
    transport: o.transport || null,
  };
}
// 金额解析：归一化为「币种:基准值」。裸 billion 只记 UNKNOWN，不猜币种；
// 中文「100亿美元/100亿/500万美元/3亿元」与英文 $10 billion 对齐到同一基准值。
function parseAmounts(text) {
  const t = String(text || "");
  const out = [];
  const add = (currency, value, raw) => {
    if (!isFinite(value) || value <= 0) return;
    const key = currency + ":" + Math.round(value * 1000) / 1000;
    if (!out.some((x) => x.key === key)) out.push({ key, currency, value, raw });
  };
  const scaleEn = { trillion: 1e12, billion: 1e9, bn: 1e9, b: 1e9, million: 1e6, m: 1e6, thousand: 1e3, k: 1e3 };
  for (const m of t.matchAll(/(?:\$|USD\s*)([\d,]+(?:\.\d+)?)\s*(trillion|billion|million|thousand|bn|b|m|k)?\b/gi))
    add("USD", parseFloat(m[1].replace(/,/g, "")) * (scaleEn[(m[2] || "").toLowerCase()] || 1), m[0]);
  for (const m of t.matchAll(/([\d,]+(?:\.\d+)?)\s*(trillion|billion|million|thousand)\s*(dollars?|USD|yuan|CNY|RMB)?\b/gi)) {
    if (/\$\s*$/.test(t.slice(Math.max(0, m.index - 3), m.index))) continue; // 已按 $ 记过
    const cur = /yuan|cny|rmb/i.test(m[3] || "") ? "CNY" : /dollar|usd/i.test(m[3] || "") ? "USD" : "UNKNOWN";
    add(cur, parseFloat(m[1].replace(/,/g, "")) * scaleEn[m[2].toLowerCase()], m[0]);
  }
  const scaleZh = { "万亿": 1e12, "亿": 1e8, "万": 1e4 };
  for (const m of t.matchAll(/([\d,]+(?:\.\d+)?)\s*(万亿|亿|万)?\s*(美元|人民币|元|USDT|BTC|ETH|比特币|以太坊)/gi)) {
    const cur = m[3] === "美元" ? "USD" : m[3] === "人民币" || m[3] === "元" ? "CNY"
      : m[3] === "比特币" ? "BTC" : m[3] === "以太坊" ? "ETH" : m[3].toUpperCase();
    add(cur, parseFloat(m[1].replace(/,/g, "")) * (scaleZh[m[2]] || 1), m[0]);
  }
  for (const m of t.matchAll(/([\d,]+(?:\.\d+)?)\s*(万亿|亿|万)(?![\d.])/g)) {
    const tail = t.slice(m.index + m[0].length, m.index + m[0].length + 4);
    if (/^(美元|人民币|元|USDT|BTC|ETH|比特币|以太坊)/i.test(tail)) continue; // 上面已带币种记过
    add("UNKNOWN", parseFloat(m[1].replace(/,/g, "")) * scaleZh[m[2]], m[0]);
  }
  for (const m of t.matchAll(/([\d,]+(?:\.\d+)?)\s*(BTC|ETH|USDT)\b/gi))
    add(m[2].toUpperCase(), parseFloat(m[1].replace(/,/g, "")), m[0]);
  return out;
}
function parsePercents(text) {
  return [...String(text || "").matchAll(/([\d]+(?:\.\d+)?)\s*%/g)].map((m) => parseFloat(m[1]));
}
const VERIFY_ENTITIES = [
  [/币安|binance/i, "币安"], [/kucoin/i, "KuCoin"], [/coinbase/i, "Coinbase"],
  [/贝莱德|blackrock/i, "贝莱德"], [/朝鲜|north korea/i, "朝鲜"], [/欧盟|\beu\b/i, "欧盟"],
  [/美联储|federal reserve|\bfed\b/i, "美联储"], [/鲍威尔|powell/i, "鲍威尔"],
  [/美国证交会|\bsec\b/i, "美国证交会"], [/日本央行|\bboj\b/i, "日本央行"],
  [/特朗普|trump/i, "特朗普"], [/马斯克|musk/i, "马斯克"], [/赵长鹏|changpeng/i, "赵长鹏"],
  [/塞勒|saylor/i, "塞勒"], [/孙宇晨|justin sun/i, "孙宇晨"],
  [/比特币|bitcoin|\bbtc\b/i, "比特币"], [/以太坊|ethereum|\beth\b/i, "以太坊"],
  [/solana/i, "Solana"], [/稳定币|stablecoin/i, "稳定币"], [/纳斯达克|nasdaq/i, "纳斯达克"],
];
const RUMOR_RE = /reportedly|allegedly|rumou?rs?|sources say|according to sources|传闻|据悉|消息人士|网传|未经证实|疑似/i;
const NAMED_SOURCE_RE = /reuters|bloomberg|associated press|official|announced|statement|公告|声明|官方|路透|彭博/i;
const PROGRESS_RE = /approved|passed|effective|frozen|seized|arrested|denied|denies|resumed|resumes|recovered|update|latest|批准|通过|生效|冻结|查封|逮捕|否认|辟谣|恢复|进展|更新|最新/i;
// 单条核验：hard=事实对不上/不可溯源（拦截），soft=传闻二手/层级低（需交叉验证才放行）
function verifyNewsItem(t, now) {
  const hard = [], soft = [], checks = [];
  const original = String(t.originalText || t.originalTitle || "");
  const headline = String(t.headlineZh || "");
  const prov = t.provenance || {};
  if (!t.originalTitle || !original) hard.push("缺原始标题/原文");
  else checks.push("原始标题保留");
  if (!t.pub || !isFinite(t.pub)) hard.push("缺发布时间");
  else if (t.pub > now + 10 * 60e3) hard.push("发布时间在未来");
  else if (now - t.pub > 48 * 3600e3) hard.push("淘汰:发布时间超48小时时间硬门");
  else checks.push("发布时间可核");
  const traceable = (prov.url && /^https:\/\//.test(prov.url)) || prov.flashId || prov.statusId;
  if (!traceable) hard.push("无原始链接/快讯ID/帖子ID，不可溯源");
  else checks.push("来源可溯源");
  if (!headline) hard.push("缺中文要点");
  // 实体核对：中文要点里出现的具名实体必须能在原文找到
  for (const [re, name] of VERIFY_ENTITIES)
    if (re.test(headline) && !re.test(original)) hard.push("要点实体「" + name + "」原文不存在");
  // 金额币种核对：要点金额必须与原文同值；要点写了币种而原文没写=发明币种
  const headAmounts = parseAmounts(headline), origAmounts = parseAmounts(original);
  for (const a of headAmounts) {
    const sameValue = origAmounts.filter((x) => Math.abs(x.value - a.value) <= Math.max(1, a.value * 0.001));
    if (!sameValue.length) hard.push("要点金额「" + a.raw + "」原文无此数");
    else if (a.currency !== "UNKNOWN" && !sameValue.some((x) => x.currency === a.currency))
      hard.push("要点币种「" + a.raw + "」原文未标此币种");
    else checks.push("金额币种对齐:" + a.raw);
  }
  for (const p of parsePercents(headline))
    if (!parsePercents(original).some((x) => Math.abs(x - p) < 0.001))
      hard.push("要点百分比 " + p + "% 原文不存在");
  // 歧义词复核：金十原文须过语境过滤（防基建「加密路网」类漏网）
  if (t.source === "金十快讯" && typeof jin10Match === "function" && !jin10Match(original))
    hard.push("金十原文未过歧义词汇境过滤");
  // 相关性硬门：国内/非主要经济体宏观与 BTC 仅弱相关，降级不推；
  // 正文蹭到通胀/降息字眼不算锚点（锚点只认标题主体国家/机构）
  const rel = assessNewsRelevance(original, t.originalTitle || headline);
  if (rel.weakMacro)
    hard.push("相关性弱：国内或非主要经济体宏观数据/利率事件与BTC仅弱相关，降级不推，不得套用美国CPI/美联储降息路径");
  else checks.push("相关性:" + rel.level);
  // 币安新规硬门：日程预览原文必须带公布日期，宏观数据必须带统计期/口径，
  // 缺了就无法写清日期与具体数据，溯源不全降级不推（宁可漏，不发含糊帖）
  if (/下周看点|本周看点|日程预览|将于|定于|待公布|即将公布|把脉/.test(original) &&
      !/\d{1,2}\s*月\s*\d{1,2}\s*日/.test(original))
    hard.push("日程预览原文缺公布日期，溯源不全降级不推");
  if (/\bCPI\b|\bPPI\b|通胀|失业率|\bGDP\b|\bPMI\b|零售销售/.test(headline) &&
      !/\d{1,2}\s*月|季度|同比|环比|year.on.year|month.on.month|\bQ[1-4]\b/i.test(original))
    hard.push("宏观数据缺统计期/同比环比口径，溯源不全降级不推");
  if (RUMOR_RE.test(original) && !NAMED_SOURCE_RE.test(original))
    soft.push("传闻/二手转述且未标明消息源");
  if ((prov.tier || 0) < 50) soft.push("来源层级低（镜像/转述，无原始帖链接）");
  return { hard, soft, checks };
}
function extractNewsFacts(t) {
  const text = String(t.originalText || t.originalTitle || t.title || "");
  const feat = typeof dedupFeatures === "function" ? dedupFeatures(text) : { entities: [], specific: [], actions: [] };
  return {
    amounts: parseAmounts(text).map((a) => a.key),
    percents: parsePercents(text),
    entities: feat.entities || [], specific: feat.specific || [], actions: feat.actions || [],
    progress: PROGRESS_RE.test(text),
  };
}
// 与已推历史比对：同事件且无实质新事实=重复拦截；有新金额/百分比/实体/动作
// 且带进展信号（或金额本身变化）=后续进展放行，并给出进展点供草稿标明。
function classifyHistoryMatch(t, entry, now) {
  const age = now - entry.ts;
  if (!isDupNews(entry.dedup, t.dedup, age)) return { dup: false, followUp: false, progress: [] };
  const cur = t.facts || extractNewsFacts(t);
  const old = entry.facts || extractNewsFacts({ originalText: entry.title || "", title: entry.title || "" });
  const progress = [];
  for (const a of cur.amounts) if (!old.amounts.includes(a)) progress.push("新金额 " + a.replace(":", " "));
  for (const p of cur.percents) if (!old.percents.some((x) => Math.abs(x - p) < 0.001)) progress.push("新百分比 " + p + "%");
  const newEntities = cur.specific.filter((e) => !old.specific.includes(e));
  const newActions = cur.actions.filter((a) => !old.actions.includes(a));
  if (cur.progress && newEntities.length) progress.push("新涉及 " + newEntities.join("、"));
  if (cur.progress && newActions.length) progress.push("新动作 " + newActions.join("、"));
  const amountChanged = progress.some((x) => x.startsWith("新金额") || x.startsWith("新百分比"));
  const followUp = amountChanged || (cur.progress && progress.length > 0);
  return { dup: true, followUp, progress: followUp ? progress : [] };
}
// __NEWS_VERIFY_END__
// 合并后核验门：独立来源交叉（≥2 个不同来源同事件）可救 soft（传闻/低层级），
// hard（事实对不上/不可溯源）不救。被拦条目不进触发列表，只记 held 供核查。
function verifyNewsTriggers(list, now) {
  const kept = [], held = [];
  for (const t of list) {
    if (t.type !== "news" && t.type !== "celeb") { kept.push(t); continue; }
    t.facts = extractNewsFacts(t);
    const v = t.verification || verifyNewsItem(t, now);
    const sources = new Set([t.provenance && t.provenance.source].filter(Boolean));
    for (const mp of t.mergedProvenance || []) if (mp && mp.source) sources.add(mp.source);
    const corroborated = sources.size >= 2;
    // 草稿口径复核：报告类必须写累计口径、不得冒充刚发生
    if (/统计报告|累计统计/.test(t.draft || "") && /就在昨天凌晨|刚刚发生/.test(t.draft || ""))
      v.hard.push("报告类草稿时间口径误标");
    const origAll = String(t.originalText || t.originalTitle || "");
    if (/下周看点|本周看点|日程预览|将于|定于|待公布|即将公布|把脉/.test(origAll) &&
        /(?<!不是)刚放出|刚刚公布|刚公布|刚刚发布|突发/.test(t.draft || ""))
      v.hard.push("日程预览草稿写成刚放出");
    if (/下周看点|本周看点|日程预览|将于|定于|待公布|即将公布|把脉/.test(origAll)) {
      const srcDates = [...origAll.matchAll(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/g)].map((m) => m[1] + "月" + m[2] + "日");
      if (srcDates.length && !srcDates.some((d) => (t.draft || "").includes(d)))
        v.hard.push("日程预览草稿缺公布日期");
    }
    // 机制门（2026-12-22）：淘汰清单 / 来源分级支撑 / 四项评分<6 / 口径冲突
    const elim = typeof eliminationReason === "function" ? eliminationReason(t) : null;
    if (elim) v.hard.push(elim);
    const support = typeof gradeSupport === "function" ? gradeSupport(t) : { supported: true, best: "B", grades: [] };
    if (!support.supported)
      v.hard.push("淘汰:不可溯源（无原始链接/快讯ID/帖子ID，单源本身不再拦截，能溯源即可进队）");
    if (typeof scoreNewsCandidate === "function") {
      t.selection = scoreNewsCandidate(t, now); // 合并后重算（可核查性含双源印证）
      if (!t.selection.pass)
        v.hard.push("淘汰:四项评分" + t.selection.total + "分<6（相关" + t.selection.relevance +
          "/可核查" + t.selection.verifiability + "/增量" + t.selection.increment +
          "/时效" + t.selection.timeliness + "）");
    }
    const conflicts = typeof caliberConflict === "function" ? caliberConflict(t) : [];
    if (conflicts.length && support.best !== "S")
      v.hard.push("淘汰:数据口径冲突且无S级原始披露无法判定（" +
        conflicts.map((c) => c.currency + " " + c.values.join(" vs ")).join("；") + "）");
    else if (conflicts.length) t.caliberNote = "口径冲突以S级原始披露为准";
    t.sourceGrade = support.label || support.best;
    // 传闻/二手无源仍拦（不能溯源）；低层级但有链接可溯源的单源放行（2026-12-23）
    const rumorSoft = v.soft.some((x) => x.startsWith("传闻"));
    t.verification = {
      status: v.hard.length ? "held" : rumorSoft && !corroborated ? "held" : "verified",
      checks: v.checks, hard: v.hard, soft: v.soft,
      corroboration: { sources: [...sources], count: sources.size, composition: support.composition || null,
        corroborated: !!support.corroborated, singleSource: !!support.singleSource,
        bPlusJin10: !!support.bPlusJin10, bPlusCFlash: !!support.bPlusCFlash },
      canonicalSource: t.provenance ? t.provenance.source : t.source,
      canonicalTier: t.provenance ? t.provenance.tier : null,
    };
    if (t.verification.status === "held") {
      held.push({ title: t.title, source: t.source, sector: t.sector || null,
        sourceGrade: t.sourceGrade || null, selection: t.selection || null,
        dedup: t.dedup || null, pub: t.pub || null,
        reasons: [...v.hard, ...(corroborated ? [] : v.soft.filter((x) => x.startsWith("传闻")))] });
      continue;
    }
    t.corroborated = !!support.corroborated;
    if (!t._corroborationBonusApplied) { t.score = (t.score || 0) + corroborationBonus(t); t._corroborationBonusApplied = true; }
    t.why += "（溯源核验通过：来源" + t.verification.canonicalSource +
      (support.bPlusCFlash && /印证/.test(support.label || "")
        ? "，B级媒体与C级快讯同事件印证，数字以B级原文为准"
        : corroborated ? "，另有 " + (sources.size - 1) + " 个独立来源同事件交叉"
        : "，单源已溯源（" + (support.label || "") + "），帖尾带未核实标注") + "。）";
    // 新闻帖尾未核实标注（2026-12-23 用户定）：模板稿先组装，Gemini稿在组装时同样加
    if (t.draft) t.draft = insertNewsSourceNote(t.draft);
    t._factText = t.originalText || t.originalTitle || ""; // 内部事实文本供 Gemini/校验，返回前剥离
    // B+C快讯印证且准绳是C级快讯时，事实文本换B级原文：快讯只作印证不作数字来源
    if (support.bPlusCFlash && /^(金十|Watcher|WuBlockchain|lookonchain|Whale)/.test(String(t.provenance && t.provenance.source || ""))) {
      const bEntry = (t.mergedProvenance || []).find((mp) => mp && mp._origText &&
        sourceGradeOf(mp, mp.source) === "B" && !/^金十/.test(String(mp.source || "")));
      if (bEntry) { t._factText = bEntry._origText; t.factSource = bEntry.source; }
    }
    delete t.originalText; // 原文只留哈希+链接供溯源，不整段下发
    kept.push(t);
  }
  return { list: kept, held };
}
// === 新闻时间口径与中文要点结束 ===

// === 新闻去重（2026-12-20 用户反馈重复后加强）===
// 病根：同事件多源（金十中文/Cointelegraph/Decrypt 英文/X 名人转述）各成一条触发，
// 旧逻辑只按精确标题冷却，换个标题/换个源就绕过去，每轮推一篇、轮轮推同事件。
// 三层去重：①扫描端同轮跨源合并同事件（本文件 dedupeNewsTriggers）；
// ②每条新闻产出指纹+特征词（dedup 字段），服务端记 7 天已推历史做相似度比对；
// ③标题归一化：英文词干化+停用词、中文二元组、中英概念词映射（制裁=sanction 等），
// 跨语言同事件也能对上。判定宁可漏合并不可误杀：实体+动作双命中或高相似才算重复。
// __NEWS_DEDUP_START__
const DEDUP_ENTITIES = [ // [概念名, 匹配, 是否具体实体（公司/人/国家，区别于 SEC/美联储这类机构）]
  ["binance", /binance|币安/i, 1], ["kucoin", /kucoin/i, 1], ["coinbase", /coinbase/i, 1],
  ["blackrock", /blackrock|贝莱德/i, 1], ["microstrategy", /microstrategy|\bstrategy\b|微策略/i, 1],
  ["trump", /trump|特朗普/i, 1], ["musk", /musk|马斯克/i, 1],
  ["cz", /changpeng|赵长鹏|\bcz\b/i, 1], ["saylor", /saylor|塞勒/i, 1],
  ["vitalik", /vitalik|布特林/i, 1], ["justinsun", /justin sun|孙宇晨/i, 1],
  ["powell", /powell|鲍威尔/i, 1], ["japan", /japan|日本|日元|\bboj\b/i, 1],
  ["north_korea", /north korea|朝鲜/i, 1], ["eu", /\beu\b|european union|欧盟/i, 1],
  ["fed", /federal reserve|\bfed\b|美联储/i, 0], ["sec", /\bsec\b|证券交易委员会/i, 0],
  ["bitcoin", /bitcoin|比特币|\bbtc\b/i, 0], ["ethereum", /ethereum|以太坊|\beth\b/i, 0],
  ["solana", /solana|\bsol\b/i, 0],
  ["anthropic", /anthropic|\bclaude\b/i, 1], ["quantum", /quantum|量子/i, 0],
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
  ["buy", /\bbuys?\b|\bbought\b|增持|买入|购入/i], ["sell", /\bsells?\b|\bsold\b|减持|卖出|抛售/i],
  ["etf", /\betf\b/i], ["stablecoin", /stablecoin|稳定币/i],
  ["tokenization", /tokeniz|代币化/i], ["license", /license|licence|牌照/i],
  ["tariff", /tariff|关税/i], ["arrest", /arrest|逮捕|被捕/i],
  ["resign", /resign|辞职/i], ["treasury", /treasury|美债|国债/i],
  ["dollar", /dollar index|美元指数/i],
  ["resume", /resum|恢复|重启/i], ["freeze", /freez|seiz|冻结|查封/i],
  ["denial", /deni|否认|辟谣/i], ["effective", /effective|生效|正式实施/i],
  ["quantum_research", /quantum|量子|后量子|密码学|cryptography|research|研究/i],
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
  const raw = String(title || "").replace(/^(新闻触发|金十快讯|[^：:]{1,20}(发声|快讯))[：:]\s*/, "");
  const tokens = new Set(), entities = [], specific = [], actions = [];
  for (const [name, re, isSpecific] of DEDUP_ENTITIES)
    if (re.test(raw)) { entities.push(name); if (isSpecific) specific.push(name); tokens.add("c:" + name); }
  for (const [name, re] of DEDUP_ACTIONS)
    if (re.test(raw)) { actions.push(name); tokens.add("c:" + name); }
  for (const m of raw.toLowerCase().matchAll(/[a-z][a-z0-9]{2,}/g)) {
    const w = dedupStem(m[0]);
    if (!DEDUP_STOP.has(w)) tokens.add(w);
  }
  // 数字归一化到百万口径:9亿美元=$900M、1500枚=1,500,中英同事件靠同数字配对
  for (const m of raw.replace(/(\d),(\d)/g, "$1$2").matchAll(/(\d+(?:\.\d+)?)\s*(billion|million|bn|[bm]\b|亿|万)?/gi)) {
    const v = parseFloat(m[1]), u = (m[2] || "").toLowerCase();
    const norm = u === "亿" ? v * 100 : u === "万" ? v / 100
      : u === "billion" || u === "bn" || u === "b" ? v * 1000
      : u === "million" || u === "m" ? v : v;
    tokens.add("n:" + Math.round(norm * 1000) / 1000);
  }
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
// ageMs 为与已推历史比对时的时间差：比对窗口延长到 7 天（同事件后续报道也覆盖），
// 后续进展靠 classifyHistoryMatch 的新事实判定放行，不靠缩短窗口；同轮合并 ageMs 传 0。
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
  const STRONG = ["sanction","hack","rate_hike","rate_cut","cpi","jobs","liquidation","unlock","ban","lawsuit","tariff","arrest","resign","inflow","outflow","delist","quantum_research"];
  if ((ageMs == null || ageMs <= 7 * 24 * 3600e3) && sharedSpecific.length &&
      (sharedSpecific.length >= 2 || containment >= 0.28 || sharedNumbers >= 1 ||
       sharedActions.some((x) => STRONG.includes(x)))) return true;
  const sharedEntities = shared(a.entities, b.entities);
  if (sharedEntities.length && sharedNumbers >= 1 &&
      sharedActions.some((x) => STRONG.includes(x) || x === "etf" || x === "buy" || x === "sell"))
    return true;
  if (sharedEntities.some((e) => e === "fed" || e === "japan") &&
      sharedActions.some((x) => DEDUP_MACRO.has(x))) return true;
  return false;
}
// __NEWS_DEDUP_END__
// === 新闻去重结束 ===

// 同轮跨源合并：news/celeb 两两比对，同事件只留一条。以原始/官方层级最高者为准
// （本人账号>带原始链接的快讯>快讯发布方>主流媒体>镜像转述），
// 核验 hard 失败者不作准绳；其余来源记入 mergedProvenance 作交叉验证，不静默丢弃。
function dedupeNewsTriggers(list) {
  const news = list.filter((t) => t.type === "news" || t.type === "celeb");
  for (const t of news) {
    t.dedup = dedupFeatures(t.title);
    t.verification = verifyNewsItem(t, Date.now());
  }
  const kept = [], merged = [];
  const tier = (t) => (t.provenance && t.provenance.tier) || 0;
  const ranked = [...news].sort((a, b) =>
    (a.verification.hard.length ? 1 : 0) - (b.verification.hard.length ? 1 : 0) ||
    tier(b) - tier(a) || (a.priority ?? 2) - (b.priority ?? 2) || b.score - a.score);
  for (const t of ranked) {
    const hit = kept.find((k) => isDupNews(k.dedup, t.dedup, 0));
    if (hit) {
      hit.mergedCount = (hit.mergedCount || 0) + 1;
      (hit.mergedTitles = hit.mergedTitles || []).push((t.source ? t.source + "：" : "") + t.title);
      (hit.mergedProvenance = hit.mergedProvenance || []).push({ ...(t.provenance || { source: t.source }), amounts: parseAmounts(t.originalText || ""), _origText: t.originalText || t.originalTitle || "" });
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
// 配图左下角为第一版 3D 猫六表情点睛（post-card 内嵌素材，表情服务端按 stance+关键词推导）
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
      if (/federal reserve|美联储|鲍威尔|美国.{0,8}降息/i.test(s) && /降息|rate cut/i.test(s)) return C("美国降息预期升温，流动性转松", "降息信号", "风险资产受益", "防利好落地回落", "up");
      if (/federal reserve|美联储|鲍威尔/i.test(s)) return C("美联储表态，美元先动", "联储信号", "流动性预期变", "看价格确认", "neutral");
      if (/美国.{0,8}(cpi|通胀)|us cpi|u\.?s\.? inflation|非农/i.test(s)) return C("美国通胀数据，决定降息路径", "宏观数据", "预期重新定价", "数据落地再动", "neutral");
      if (/欧洲央行|英国央行|ecb|bank of england/i.test(s) && /降息|加息|rate/i.test(s)) return C("欧洲利率信号，流动性重新定价", "利率信号", "资金成本变化", "看价格确认", "neutral");
      if (/rate hike|加息/i.test(s)) return C("主要央行加息，风险资产承压", "加息信号", "资金成本上升", "冲高不追", "down");
      if (/rate cut|降息/i.test(s)) return C("主要央行降息，流动性预期转松", "降息信号", "风险资产受益", "防利好落地回落", "up");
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
  "合约杠杆会放大亏损，可能损失全部本金，本文不构成投资建议。",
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
// 标签口径（2026-12-22 定）：cashtag 1个（按选题）+ #蒸蚌看盘 必带 + 其它话题≤2，总数≤4，服务端统一组装。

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
// 数据对比表述（借鉴作者逻辑合规版）：不只报一个数，给对照系——
// 现价在 24h 区间的位置、偏离三天均线多少、费率挤不挤，读者一眼知道贵贱与拥挤。
function impactData(coin, metrics) {
  const m = metrics && metrics[coin];
  if (!m) return "盘面数据还没跟上，我先不下结论。";
  let t = "数据对比一下（扫描时点快照）：$" + coin + " 现价 $" + fmt(m.px) + "，24小时 " + pct(m.chg24 || 0) +
    "，资金费率年化 " + m.fundingApr.toFixed(0) + "%";
  if (m.high24 && m.low24 && m.high24 > m.low24) {
    const pos = Math.round((m.px - m.low24) / (m.high24 - m.low24) * 100);
    t += "，现价在24小时区间 $" + fmt(m.low24) + "–$" + fmt(m.high24) + " 的 " + pos + "% 位置";
  }
  if (coin === "BTC" && m.bias72 != null) t += "，偏离三天均线 " + pct(m.bias72);
  return t + "。";
}
// 明确价位区间+失效条件：区间与均线全部来自扫描真实数据，不编造点位、不喊单；
// 只给观察框架——站回/跌破哪里，当前假设作废。个人仓位系统不编造，用户真实
// 提供并注明时间后才可写进帖子，默认只写处理方式。
function pricePlan(coin, metrics) {
  const m = metrics && metrics[coin];
  if (!m || !m.high24 || !m.low24) return "";
  let t = "价位我只认区间：24小时 $" + fmt(m.low24) + "–$" + fmt(m.high24);
  if (coin === "BTC" && m.ma72) t += "，三天均线 $" + fmt(m.ma72);
  t += "。跌破区间下沿且收不回，我的偏多假设作废；冲到上沿站不稳，我也不追。";
  return t;
}
const HISTORY_NOTES = [
  [/japan|日本|日元|日经/i, "历史名单摆一下：2024 年 3 月日本结束负利率，2024 年 7 月底再加息，几天后日经单日暴跌 12.4%，套息资金集体平仓逃命。每次便宜钱变贵，踩踏都先从拥挤仓位开始。"],
  [/美联储|美国.{0,8}加息|federal reserve.{0,24}rate hike/i, "以往美国加息预期升温时，风险资产通常先被砸，美元和美债收益率先动，加密这种高贝塔资产往往跌得更急。"],
  [/欧洲央行|英国央行|ecb|bank of england/i, "以往欧洲主要央行调整利率时，欧元和全球资金成本先重新定价，风险资产短线跟着波动，但传导弱于美联储，别把欧洲信号当美国信号交易。"],
  [/federal reserve|美联储|鲍威尔|美国.{0,8}降息/i, "以往美国降息预期升温时，流动性先松，风险资产容易先冲一波；但预期打满后，利好落地反而容易回落。"],
  [/美国.{0,8}(cpi|通胀)|us cpi|u\.?s\.? inflation|非农/i, "以往美国通胀数据超预期时，市场第一反应是推迟美国降息预期，美元走强，风险资产短线承压。"],
  [/etf/i, "历史名单摆一下：2024 年 1 月比特币现货 ETF 获批、2024 年 7 月以太坊现货 ETF 上市，都是预期先冲、资金流数据出来后才定方向。ETF 消息别只看标题，净流入净流出对比着看才算数。"],
  [/hack|exploit|stolen|breach|theft|被盗|黑客/i, "历史名单摆一下：2025 年 2 月 Bybit 被盗约 15 亿美元，是当时最大单起盗窃。规律都一样：短线先砸信心，抛压往往在消息发酵后几小时才真正出来，金额越大、后续冻结追回进展越关键。"],
  [/liquidat|爆仓|清算/i, "历史名单摆一下：2020 年 3 月、2021 年 5 月、2022 年 11 月 FTX 暴雷，都是清算连锁把跌势自己加速，直到杠杆出清才停。清算数字越大，越别在第一波里接。"],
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
  const opening = o.kind === "schedule"
    ? "日程预览：" + o.headline + "。先分清：这是未来公布安排，不是刚放出的消息" +
      (o.scheduleFacts ? "；关键数据——" + o.scheduleFacts : "") + "，数据落地前都只是预期定价。"
    : o.kind === "report"
    ? "一份最新统计报告显示：" + o.headline + "。先分清口径：这是" + (o.period || "报告统计期内") +
      "的累计统计，不是刚发生的新事件，数字别当成今天的新增。"
    : (o.when ? o.when + "发布的一条消息显示：" : "一条最新消息显示：") + o.headline + "。";
  return makeDraft(coin, seed, [
    opening,
    historyNote(o.headline + " " + (o.essence || "")),
    "这事的本质是：" + o.essence + "。消息本身不重要，重要的是它改变了谁的资金成本和风险偏好。",
    "这很可能预示着，" + o.implication + "。",
    impactData(coin, metrics) + o.impact,
    // 大资金视角只作假设框架（拥挤止损区易被扫），不把「庄家绞杀」叙事写成事实；
    // 具体人物/仓位钩子只用原文已核实的实体与金额，未核实巨鲸仓位传闻不进草稿。
    "换个角度想：大资金最爱打拥挤一边的止损，费率和站队越挤，假突破扫损的概率越高。所以我等确认，不抢第一根。",
    pricePlan(coin, metrics) + o.response,
  ].filter(Boolean));
}


// === Gemini 写帖（2026-12-20 接入）===
// Key 只从 Cloudflare Pages 环境变量 GEMINI_API_KEY 读取（Secret），不进代码/仓库/响应。
// Gemini 只负责原创表达：prompt 只给已核实事实清单+发文规则，不给完整模板草稿，
// 避免它照模板复述；模板草稿仅作调用/校验失败时的兜底。事实、数字、时间锁死在
// 事实清单内，输出再经数字/实体/标签/合规校验，不合格就回退模板，宁可模板腔不编造。
// __GEMINI_WRITER_START__
const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";
// 实测(2026-12-20): Helium 免费可用且写文最好(~7s); Hydrogen 多次超时/503 不进链; Neon 付费 429
const GEMINI_MODEL_CHAIN = ["gemini-helium", GEMINI_DEFAULT_MODEL];
// 第一批新规则（2026-12-22 用户批准）：双轨语气+禁词+失效条件+免责行。
const DISCLAIMER_LINE = "合约杠杆会放大亏损，可能损失全部本金，本文不构成投资建议。";
// 新闻帖未核实标注（2026-12-23 用户定，原话带感叹号；校验禁感叹号故用句号版）：
// 仅新闻帖加，顺序 正文→标注行→标签行→固定免责行，服务端统一组装防丢防重复，
// 长度校验在组装前做、标注行不占正文字数。数据帖/异动帖不加。
const NEWS_SOURCE_NOTE = "消息源于新闻，未核实溯源，仅供参考。";
function stripNewsSourceNote(text) {
  return String(text || "")
    .replace(/消息源于新闻[，,、]?\s*未核实溯源[，,、]?\s*仅供参考[。！!]?/g, "")
    .replace(/\n{3,}/g, "\n\n").trim();
}
// 模板稿（已含标签行+免责行）插入标注：剥旧标注后插到标签行之前
function insertNewsSourceNote(text) {
  const body = stripNewsSourceNote(text);
  const lines = body.split("\n\n");
  const tagIdx = lines.findIndex((l) => /^\$[A-Z0-9]+(\s+\$[A-Z0-9]+)?\s+#蒸蚌看盘/.test(l.trim()));
  if (tagIdx < 0) return body + "\n\n" + NEWS_SOURCE_NOTE;
  lines.splice(tagIdx, 0, NEWS_SOURCE_NOTE);
  return lines.join("\n\n");
}
// Gemini新闻稿组装：正文（剥自写标注/免责）→标注行→标签行→固定免责行
function assembleNewsDraft(text, coin) {
  const body = stripNewsSourceNote(String(text || "").split(DISCLAIMER_LINE).join(""));
  return appendDisclaimer(normalizePostTags(body + "\n\n" + NEWS_SOURCE_NOTE, coin));
}
const BAN_WORDS = ["暴涨", "起飞", "稳了", "干进去", "综上所述", "值得注意的是", "在当今", "总体来看", "不得不说"];
// 双轨：基本面/数据类=克制研究员风；盘面异动类=口播风。未知类型按基本面轨（更克制）。
function toneTrackOf(candidate) {
  const type = (candidate && candidate.type) || "";
  if (/^price_move_|^breakout_|^funding_extreme$|^premium$|^onchain_whale$|^onchain_fee$/.test(type)) return "market";
  return "fundamental";
}
function appendDisclaimer(text) {
  // 服务端统一追加保证不丢（同链上核实块做法）：先剥掉 Gemini 自写的免责行/旧合规尾巴防重复，
  // 再把固定免责行加在全文结尾（标签之后）。字数校验在追加前做，免责行不占正文字数。
  const body = String(text || "")
    .split(DISCLAIMER_LINE).join("")
    .replace(/个人观点，仓位自己管。|我的看法就这些，买卖自己决定。|观点归观点，止损自己带好。/g, "")
    .replace(/\n{3,}/g, "\n\n").trim();
  return body + "\n\n" + DISCLAIMER_LINE;
}
// 标签规则（2026-12-22 用户定）：每帖末尾标签区固定含话题标签 #蒸蚌看盘 +
// 按选题一个币种 cashtag（BTC 选题 $BTC、ETH 选题 $ETH、其它币种带其 cashtag、
// 纯宏观无明确币种默认 $BTC）。#蒸蚌看盘 是话题标签、$BTC/$ETH 是币种标签，
// 两者不混写；不写 $BTCUSDT 等交易对文本、不挂永续交易对卡片。
// 服务端统一组装最可靠（同免责行做法）：剥掉稿内自写标签（正文 cashtag 降为
// 普通币名、话题标签收进标签区最多留 2 个），重组为
// 正文 → 标签行（cashtag 在前、#蒸蚌看盘 及话题标签在后）→ 免责行（appendDisclaimer 追加）。
// 标签口径：cashtag 1 个 + #蒸蚌看盘 必带 + 其它话题最多 2 个，总数仍 ≤4。
const BRAND_TOPIC_TAG = "#蒸蚌看盘";
// 标题进正文（2026-12-27 用户定）：标题=封面核心判断句，直接写正文第一行，
// 复制正文自带标题，不再只放独立标题栏。服务端统一组装：缺则拼到首行，
// 已有则去重（首行同题/题后接正文/题在中段单独成行都只留首行一份）。
// 标题计入正文 150–400 字口径（新闻标注行/标签行/固定免责行不计）。
function postTitleOf(candidate) {
  return String((candidate && (candidate.postTitle || (candidate.card && candidate.card.headline))) || "").trim();
}
function ensureTitleInBody(text, title) {
  const t = String(title || "").trim().replace(/\s+/g, " ");
  let body = String(text || "").trim();
  if (!t || !body) return body;
  const norm = (x) => String(x || "").replace(/[\s，。；：、,.!?！？;·—\-]/g, "");
  const lines = body.split("\n");
  // 中段单独成行的同题先删，防重复两遍
  body = lines.filter((ln, i) => i === 0 || norm(ln) !== norm(t)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const first = body.split("\n")[0].trim();
  if (norm(first) === norm(t)) return body;
  if (first.startsWith(t)) {
    const rest = first.slice(t.length).replace(/^[，。；：、,.!?！？;·—\-\s]+/, "");
    const tail = body.slice(body.indexOf("\n") + 1).trim();
    return t + "\n\n" + [rest, tail].filter(Boolean).join("\n\n");
  }
  return t + "\n\n" + body;
}
// 新闻原标题摘要进文案（2026-12-29 用户定）：帖子标题第一行后加「消息：原标题…」一行，
// 复制发布自带消息出处；非新闻类不加，防重复插入，标签/免责顺序不变。
function newsHeadlineOf(candidate, max) {
  if (!candidate || (candidate.type !== "news" && candidate.type !== "celeb")) return "";
  let h = String(candidate.originalTitle || candidate.headlineZh || candidate.title || "")
    .replace(/^(新闻触发|金十快讯)[：:]\s*/, "").replace(/\s+/g, " ").trim();
  if (!h) return "";
  if (h.length > max) h = h.slice(0, max) + "…";
  return h;
}
function insertNewsHeadline(text, candidate) {
  const h = newsHeadlineOf(candidate, 40);
  const body = String(text || "").trim();
  if (!h || !body || body.includes("消息：" + h.slice(0, 12))) return body;
  const nl = body.indexOf("\n");
  if (nl < 0) return body + "\n\n消息：" + h;
  return (body.slice(0, nl) + "\n\n消息：" + h + body.slice(nl)).replace(/\n{3,}/g, "\n\n");
}
const COIN_HASHTAG_RE = /#\s?(BTC|ETH|SOL|BNB|XRP|DOGE|ADA|LINK|AVAX|DOT|MATIC|ARB|OP|PEPE|SHIB|TRX|LTC|NEAR|UNI|ATOM|FIL|APT|SUI|INJ|TIA)\b/i;
function normalizePostTags(text, coin) {
  const symbol = String(coin || "BTC").toUpperCase().replace(/[^A-Z0-9]/g, "") || "BTC";
  let body = String(text || "");
  const topics = [];
  const topicCap = symbol === "BTC" ? 2 : 1; // $BTC 必带+选题币 cashtag+#蒸蚌看盘，总数≤4
  for (const m of body.matchAll(/#[^\s#，。；：、,.!?！？;:)）】\]]+/g)) {
    const tag = m[0];
    if (tag === BRAND_TOPIC_TAG || COIN_HASHTAG_RE.test(tag)) continue;
    if (!topics.includes(tag) && topics.length < topicCap) topics.push(tag);
  }
  body = body
    .replace(/#[^\s#，。；：、,.!?！？;:)）】\]]+/g, "")
    .replace(/\$([A-Za-z][A-Za-z0-9]{1,14})/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([，。；：！？])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const cashtags = symbol === "BTC" ? ["$BTC"] : ["$BTC", "$" + symbol];
  const tagLine = [...cashtags, BRAND_TOPIC_TAG, ...topics].join(" ");
  return body + "\n\n" + tagLine;
}
function geminiNumbers(text) {
  return [...String(text || "").replace(/,/g, "").matchAll(/\d+(?:\.\d+)?/g)]
    .map((m) => parseFloat(m[0])).filter(isFinite);
}
function validateGeminiDraft(text, candidate, sourceText, factText) {
  const t = String(text || "").trim();
  const isNews = candidate && (candidate.type === "news" || candidate.type === "celeb");
  if (t.length < 150 || t.length > 400) return { ok: false, reason: "length", detail: "上一稿正文" + t.length + "字，长度不合格：正文须150–400字（标题第一行计入，新闻帖目标280–400字、非新闻帖180–320字，标注行/标签行/免责行不计），请" + (t.length < 150 ? "扩充内容" : "删减内容") + "到合格长度，不要靠重复句子凑字" };
  if (/https?:\/\/|www\.|据[^，。]{0,12}报道|消息人士|未经证实|传闻/.test(t)) return { ok: false, reason: "source-or-rumor", detail: "上一稿出现了链接、据XX报道、消息人士、未经证实或传闻类表述，请全部删掉，只写事实清单里已核实的内容" };
  if (/必涨|必跌|稳赚|保证收益|无风险|梭哈|满仓干|闭眼买|闭眼空/.test(t)) return { ok: false, reason: "compliance", detail: "上一稿出现了必涨/必跌/稳赚/保证收益/梭哈/满仓干等喊单承诺表述，请删掉，改成带观察位和失效条件的判断" };
  if (isNews && !t.includes("这很可能预示着")) return { ok: false, reason: "skeleton", detail: "上一稿缺少新闻六步骨架的固定句，必须有一句以「这很可能预示着」起句" };
  for (const w of BAN_WORDS)
    if (t.includes(w)) return { ok: false, reason: "ban-word:" + w, detail: "上一稿出现了禁词「" + w + "」，请删掉换成平实说法。禁词全表：暴涨、起飞、稳了、干进去、综上所述、值得注意的是、在当今、总体来看、不得不说" };
  if (/[！!]/.test(t)) return { ok: false, reason: "exclamation", detail: "上一稿用了感叹号，请全部改成句号或逗号，两轨语气都不用感叹号" };
  if (/🚀|🌕|🌙|🌚/.test(t)) return { ok: false, reason: "ban-emoji", detail: "上一稿用了火箭/月亮表情，请删掉" };
  // 标签区分（2026-12-22 定）：#蒸蚌看盘 是话题标签、$币种 是 cashtag，不混写；
  // 缺标签不用管（服务端统一组装补齐），混写/交易对文本/错 cashtag 打回重写。
  if (/\$\s?蒸蚌看盘/.test(t)) return { ok: false, reason: "tag-mixed-brand", detail: "上一稿把话题标签写成了 $蒸蚌看盘，蒸蚌看盘是话题标签必须写 #蒸蚌看盘，$ 只用于币种 cashtag，请改正" };
  if (COIN_HASHTAG_RE.test(t)) return { ok: false, reason: "tag-mixed-coin", detail: "上一稿把币种写成了 #BTC 这类话题式标签，币种标签必须用 cashtag（如 $BTC、$ETH），# 只用于话题标签如 #蒸蚌看盘，请改正" };
  if (/\$?[A-Z]{2,10}USDT\b|\b[A-Z]{2,10}\/(USDT|USD)\b/.test(t)) return { ok: false, reason: "tag-pair-text", detail: "上一稿出现了 $BTCUSDT/BTC/USDT 这类交易对文本，不许写交易对、不挂永续交易对卡片，币种只写 cashtag（如 $BTC），请删掉交易对写法" };
  const coinSym = String((candidate && candidate.coin) || "BTC").toUpperCase();
  const allowedCashtags = new Set(["$BTC", "$" + coinSym]);
  for (const m of t.matchAll(/\$([A-Za-z][A-Za-z0-9]{1,14})/g)) {
    if (!allowedCashtags.has("$" + m[1].toUpperCase()))
      return { ok: false, reason: "tag-wrong-cashtag:" + m[1].toUpperCase(), detail: "上一稿带了 $" + m[1].toUpperCase() + "，标签区固定 $BTC 必带" + (coinSym !== "BTC" ? "、可另带选题币 $" + coinSym : "") + " 加 #蒸蚌看盘、总数最多4个，其它币种写普通名称不要带 $，请改正" };
  }
  const bangCount = (t.match(/棒棒哒/g) || []).length;
  if (toneTrackOf(candidate) === "fundamental" && bangCount > 0)
    return { ok: false, reason: "tone-track-bang", detail: "这是基本面/数据类帖子，走克制研究员风，上一稿用了口头禅「棒棒哒」，请删掉，陈述为主、不喊单、不口号结尾" };
  if (bangCount > 1)
    return { ok: false, reason: "bang-too-many", detail: "上一稿「棒棒哒」用了" + bangCount + "次，盘面轨也最多一次，请只留一处或全删" };
  // 失效条件宽松判定存在：出现反向条件表述即可，不误杀正常稿；具体程度靠 prompt 约束
  if (!/失效|作废|不成立|推翻|跌破|收不回|站不稳|站稳|站回|收回|守不住|守得住|回落|转向|反转|若[^。]{0,24}(就|则)|如果[^。]{0,24}(就|则)|一旦[^。]{0,24}(就|则)/.test(t))
    return { ok: false, reason: "missing-invalidation", detail: "上一稿没有判断失效条件，必须在末段写具体反向条件：哪个指标回落、哪条数据转向、或哪个价位收回/跌破时，上面判断作废" };
  // 币安新规(2026-12-20)：消息日期与具体数据必须说明，溯源核实符合后再写文推送。
  // 日程预览/未来公布类不得写成刚放出；源里有公布日期/预期值/概率，正文必须带上。
  const src = String(sourceText || "");
  const isSchedulePreview = /下周看点|本周看点|日程预览|将于|定于|待公布|即将公布|公布日程/.test(src);
  if (isSchedulePreview && /傍晚刚放出|(?<!不是)刚放出|刚刚公布|刚公布|刚刚发布|突发消息|最新消息显示/.test(t))
    return { ok: false, reason: "schedule-as-breaking", detail: "这是日程预览/未来公布，上一稿却写成了刚放出/刚刚公布，请改成写清某月某日将公布什么、预期与概率多少" };
  if (isNews) {
    const srcDates = [...src.matchAll(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/g)].map((m) => m[1] + "月" + m[2] + "日");
    const draftDates = new Set([...t.matchAll(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/g)].map((m) => m[1] + "月" + m[2] + "日"));
    if (srcDates.length && !srcDates.some((d) => draftDates.has(d)))
      return { ok: false, reason: "missing-message-date", detail: "上一稿没写消息/公布日期，正文必须写明事实清单里的日期（" + [...new Set(srcDates)].join("、") + "中与事件对应的那个）" };
    for (const label of ["预期", "概率"]) {
      const m = src.match(new RegExp(label + "[^。；，,]{0,24}?(\\d+(?:\\.\\d+)?)\\s*%"));
      if (m && !(t.includes(label) && geminiNumbers(t).some((n) => Math.abs(n - parseFloat(m[1])) < 0.001)))
        return { ok: false, reason: "missing-" + (label === "预期" ? "expected-value" : "probability"), detail: "上一稿漏了具体数据：正文必须写明" + label + m[1] + "%" };
    }
    if (/资金费率\s*\d/.test(t) && !/资金费率年化/.test(t))
      return { ok: false, reason: "funding-rate-basis", detail: "上一稿写资金费率没标口径，必须写成「资金费率年化X%」" };
  }
  if (isNews) {
    const factsOnly = String(factText != null ? factText : sourceText);
    // 同比/环比口径不得偷换：草稿给某百分比标的口径须与原文该百分比口径一致
    for (const m of t.matchAll(/(同比|环比)[^。；，,]{0,16}?(\d+(?:\.\d+)?)\s*%|(\d+(?:\.\d+)?)\s*%[^。；，,]{0,8}?(同比|环比)/g)) {
      const label = m[1] || m[4], val = parseFloat(m[2] || m[3]);
      const inSrc = [...factsOnly.matchAll(new RegExp("(同比|环比)[^。；，,]{0,16}?" + val + "\\s*%|" + val + "\\s*%[^。；，,]{0,8}?(同比|环比)", "g"))]
        .map((x) => x[1] || x[2]);
      if (inSrc.length && !inSrc.includes(label)) return { ok: false, reason: "caliber-swap:" + label + val, detail: "上一稿把" + val + "%标成了" + label + "，与原文口径不一致，请按事实清单原口径写，同比/环比不得偷换" };
    }
    // 宏观帖必须写明主体国家/央行，裸 CPI/通胀/降息不许发
    if (/\bCPI\b|通胀|降息|加息/.test(t) && /\bCPI\b|通胀|降息|加息/.test(factsOnly) &&
        !/美国|美联储|鲍威尔|日本|欧洲|英国|欧元区/.test(t))
      return { ok: false, reason: "missing-macro-subject", detail: "上一稿写了CPI/通胀/加息降息却没写主体国家或央行，必须先写明是哪个国家/央行的数据，裸CPI不许发" };
  }
  // 费率量级不得夸大（2026-12-20 用户纠正：年化 -4.88% 写「空头有点挤」说重了；
  // 实测 -1.34% 又被写成「空头气势挺凶」）。年化绝对值 <10% 只是轻微偏向/接近中性，
  // 拥挤阈值与系统触发一致（±50% 才算拥挤）。否定说法（不挤/没有拥挤）放行。
  const fundingMatch = src.match(/"fundingAprPct"\s*:\s*(-?\d+(?:\.\d+)?)/) ||
    src.match(/资金费率年化\s*(-?\d+(?:\.\d+)?)\s*%/) || src.match(/费率年化\s*(-?\d+(?:\.\d+)?)\s*%/);
  if (fundingMatch && Math.abs(parseFloat(fundingMatch[1])) < 10) {
    const stripped = t.replace(/不算拥挤|不拥挤|没有拥挤|没拥挤|不挤|不极端|没那么挤|谈不上拥挤/g, "");
    if (/拥挤|太挤|很挤|有点挤|气势挺凶|气势汹汹|来势汹汹|疯狂做多|疯狂做空|轧空燃料|清算燃料很足|燃料很足/.test(stripped))
      return { ok: false, reason: "funding-magnitude-exaggerated", detail: "资金费率年化绝对值小于10%，上一稿却写了拥挤/太挤/气势凶/燃料很足，量级夸大了，只能写轻微偏向或接近中性" };
  }
  if (/目标价|price target|上调评级|下调评级|维持评级/.test(t))
    return { ok: false, reason: "target-price", detail: "上一稿写了研报目标价/评级，摘取规则禁止摘这类内容，请删掉，只写主体动作、数字口径时间和发布时间出处" };
  const factForApprox = String(factText != null ? factText : sourceText);
  for (const m of factForApprox.matchAll(/(约|超过|近|逾)\s*([\d,]+(?:\.\d+)?)\s*(亿|万|%|美元|BTC|枚)?/g)) {
    const val = m[2].replace(/,/g, "");
    if (t.includes(val) && !new RegExp("(约|超过|近|逾|多|以上)[^。]{0,6}" + val.replace(".", "\\.")).test(t))
      return { ok: false, reason: "approx-as-exact:" + val, detail: "原文是「" + m[0] + "」的约数/下限，上一稿写成了精确值，请恢复「约/超过」口径，不得改精确" };
  }
  const allowed = geminiNumbers(sourceText);
  for (const n of geminiNumbers(t)) {
    // 允许原文数字的四舍五入到整数；其余新数字一律视为编造并回退
    if (!allowed.some((a) => Math.abs(a - n) < 0.001 || Math.abs(Math.round(a) - n) < 0.001))
      return { ok: false, reason: "new-number:" + n, detail: "上一稿出现了事实清单里没有的数字" + n + "，请删掉或换回清单里的原数字，数字不得新增、推算或改口径" };
  }
  // 传导链只认原始事实文本：why/historyNote 是系统解释框架，不能反过来当美国锚点
  const badChain = typeof unsupportedTransmission === "function"
    ? unsupportedTransmission(t, factText != null ? factText : sourceText) : null;
  if (badChain) return { ok: false, reason: "unsupported-transmission", detail: "上一稿的传导链推不通：清单里没有美国/美联储锚点时，不得推导降息预期或通胀路径，请删掉这段推导，只写清单事实能推出来的影响" };
  if (typeof VERIFY_ENTITIES !== "undefined") {
    for (const [re, name] of VERIFY_ENTITIES)
      if (re.test(t) && !re.test(sourceText)) return { ok: false, reason: "new-entity:" + name, detail: "上一稿出现了事实清单里没有的实体「" + name + "」，请删掉，只写清单里已核实的实体" };
  }
  return { ok: true };
}
function geminiFacts(candidate, metrics, now) {
  const coin = candidate.coin || "BTC";
  const m = (metrics && metrics[coin]) || {};
  const isNews = candidate.type === "news" || candidate.type === "celeb";
  const r2 = (x) => x == null || !isFinite(x) ? null : Math.round(x * 100) / 100;
  const r0 = (x) => x == null || !isFinite(x) ? null : Math.round(x);
  return {
    scannedAtBeijing: new Date(now + 8 * 3600e3).toISOString().replace("T", " ").slice(0, 16),
    type: candidate.type, coin, title: candidate.title, why: candidate.why,
    postTitle: postTitleOf(candidate) || null,
    headlineZh: candidate.headlineZh || null,
    originalTitle: candidate.originalTitle || null,
    originalText: (candidate._factText || candidate.originalText) ? String(candidate._factText || candidate.originalText).slice(0, 1200) : null,
    publishedAt: candidate.pub ? new Date(candidate.pub).toISOString() : null,
    provenance: candidate.provenance ? {
      source: candidate.provenance.source, publishedAt: candidate.provenance.publishedAt,
      originalTitle: candidate.provenance.originalTitle,
    } : null,
    followUp: candidate.followUp || null,
    sector: candidate.sector || null, sourceGrade: candidate.sourceGrade || null,
    selection: candidate.selection || null, caliberNote: candidate.caliberNote || null,
    // 已核实事实清单：Gemini 唯一事实来源。没有模板草稿，表达必须原创。
    verifiedFacts: Array.isArray(candidate.verifiedFacts) ? candidate.verifiedFacts : [],
    historyNote: isNews && typeof historyNote === "function"
      ? historyNote((candidate.headlineZh || candidate.title || "") + " " + (candidate.why || "")) : null,
    metrics: {
      price: r0(m.px), change24hPct: r2(m.chg24),
      fundingAprPct: r2(m.fundingApr), premiumPct: r2(m.premium),
      high24: r0(m.high24), low24: r0(m.low24),
      ma24: r0(m.ma24), ma72: r0(m.ma72),
      bias24Pct: r2(m.bias24), bias72Pct: r2(m.bias72),
      openInterestUsd: r0(m.oiUsd),
    },
  };
}
function geminiPrompt(candidate, metrics, now) {
  const coin = candidate.coin || "BTC";
  const isNews = candidate.type === "news" || candidate.type === "celeb";
  const facts = geminiFacts(candidate, metrics, now);
  return [
    "你是币安广场中文交易员 IP 作者，IP 名叫「蒸蚌」。下面只有已核实事实清单和发文规则，没有现成草稿——请你原创表达，写成一篇可直接复制手动发布的帖子。只输出帖子正文，不要解释、Markdown 或代码块；标题必须写进正文：第一行原样写事实清单 postTitle，空一行再写正文，标题只出现这一次、不要在正文里重复，标题计入正文150–400字。",
    "IP 人设（蒸蚌）：以蒸蚌第一人称写，可以自然自称一次（如“蒸蚌我先说结论”“这事蒸蚌我这么看”），不要每段喊名字、不要写成自我介绍。语气双轨（2026-12-22 定）：本帖是" + (toneTrackOf(candidate) === "market"
      ? "盘面情绪与异动类，走口播风——强钩子开头一两句、观点前置、短句快节奏，可用反问把判断顶出来，但不煽动、不堆情绪词；口头禅「棒棒哒」语境合适时最多用一次轻轻带过，不合适就不用，绝不每篇硬塞，坏消息里不要拿它幸灾乐祸。"
      : "基本面与数据类（政策监管/货币宏观/ETF资金/链上持仓/矿工供给/人物公司/数据帖），走克制研究员风——陈述为主，不堆形容词，不喊单，不写口号式结尾，不用口头禅「棒棒哒」。")
      + "核心判断必须紧扣事实清单，事实和数字一个字都不能脱离清单。",
    "表达要求（把文写活，但不许编事实）：",
    "- 用你自己的话组织，不要复述事实清单原句，不要套“消息本身不重要”“换个角度想”这类模板腔；句式长短错落，像真人交易日记随手记的判断。",
    "- 标题行之后的第一句先给核心判断（我的判断是……/我倾向于……），带上具体事件或具体数字作钩子，让人想往下看；不要平铺直叙报新闻，也不要把标题换个说法再说一遍。事实与观点分开，不把推测写成事实。",
    "- 可以用生活化比喻解释机制（比喻只能解释清单里已有的传导关系，不能引入新事件、新人物、新数据）；观点要鲜明，敢下判断，但判断和事实分开，推测用“可能/大概率”标明。",
    "- 数据对比着写：把清单里的数字互相参照（现价对区间/均线、费率挤不挤、预期计入多少），不要孤零零报数。",
    "硬规则（违反任何一条整篇作废）：",
    "1. 传导链必须成立：每个判断都要能从清单事实一步步推到市场，推不出的不写。宏观数据先认主体国家：国内宏观、阿曼等非主要经济体的小国 CPI/通胀/利率与BTC只是弱相关，绝对不得套用美国CPI框架、不得推导美联储/美国降息预期或通胀路径；只有美国/日本/欧元区/英国等主要经济体的宏观才可谈流动性传导。清单里没有美国/美联储锚点，就不许出现降息预期/通胀路径这类说法。清单里的 why 和 historyNote 是系统解释框架、不是事实源，不得据此新增国家、机构或传导关系。",
    "1b. 事实、实体、金额、百分比、价格、日期只能使用事实清单中已有内容，数字不得新增、推算或改写口径，数字之间的关系（如某数值高于某目标、连续几个月）也必须照清单原样，不得偷换成另一个数值上方/下方；不得编造历史事件、人物仓位、巨鲸传闻或个人持仓。历史类比只能用清单 historyNote / verifiedFacts 里已有的例子。",
    "2. 数据口径与时点必须分清：宏观数据必须写明国家、统计月份、同比还是环比，口径不得偷换（环比下降不等于同比下降）；清单 metrics 是扫描时点快照（scannedAtBeijing），与新闻发布时间不是同一时点，现价/费率/区间只能写成现在/扫描时点，不得说成新闻发布当时。消息日期与具体数据必须说明：清单里有公布日期、预期值、概率（如加息概率）就必须在正文写明具体日期与数值，资金费率必须标明年化口径；先溯源核实符合清单再写，不得省略关键数据。区分事件时间、报道/报告发布时间、统计期与未来公布日程；发布时间不等于事件刚发生，日程预览类（如\u201c下周看点\u201d、将于某日公布）绝对不得写成\u201c傍晚刚放出/刚刚公布\u201d，只能写清某月某日将公布什么、预期与概率多少。报告/累计统计必须明说累计口径，不得写成刚发生。相对时间只有清单已明确时才用。费率量级不得夸大：资金费率年化绝对值小于10%只能写轻微偏多/偏空或接近中性，绝对不得写拥挤、太挤、气势凶、燃料很足；10%到50%写偏热；达到50%才可写拥挤。链上大额必须区分全部输出合计（含找零）与最大单笔输出，方向未确认不得判断进出交易所。",
    "3. 第一人称、观点先行、口语化，不讲废话、不叠甲、不用“为什么重要：”“据XX报道”式 AI 腔；文中不提溯源。名人发言中人名本身可提。",
    isNews
      ? "4. 新闻帖按六步骨架推进（不要把步骤名写出来）：首句核心判断（带发生/发布时间与事件钩子）→ 上次同类事件及后果（只能用清单已有例子）→ 本质原因 → 固定以“这很可能预示着”起句 → 对现在市场的影响（带清单真实数据与数据对比）→ 末段我的应对与判断失效条件。总长 280–400 字（含标题行）。"
      : "4. 非新闻帖按三段推进：先一句话核心判断（带具体数字钩子）→ 支撑判断的可核查依据（数据对比与本质、这很可能预示着什么）→ 末段判断失效条件与我的应对。总长 180–320 字（含标题行）。",
    "5. 明确立场（偏多/偏空/不追/等确认），不喊单、不承诺收益、不写必涨必跌。每段 1–2 句、段间空一行。",
    "6. 不要写免责行或「个人观点，仓位自己管」式合规尾巴，系统会在结尾统一追加固定免责行且不占正文字数；新闻帖系统另在标签行前统一加「消息源于新闻，未核实溯源，仅供参考。」标注行，你不要自写这行。标签区分（2026-12-22 定、2026-12-27 补 $BTC 必带）：#蒸蚌看盘 是话题标签、必带，$BTC 是币种 cashtag、每帖必带" + (coin !== "BTC" ? "，选题币 $" + coin + " 可另带" : "") + "，两者不要混写——不许写 $蒸蚌看盘、不许写 #BTC 这类话题式币种标签、不许写 $BTCUSDT 或 BTC/USDT 交易对文本、不挂永续交易对卡片。标签区由系统在正文末尾统一组装（$BTC" + (coin !== "BTC" ? " + $" + coin : "") + " + #蒸蚌看盘 + 话题标签，标签总数最多 4 个），你只需在正文末尾可带话题标签（#开头），正文币名写普通名称（如 BTC、ETH）不要带 $，更不要自写 cashtag。",
    candidate.followUp ? "7. 这是同事件新进展，开头必须标明进展点，不得冒充全新事件。" : "7. 不要把旧闻、统计报告或日程预览写成刚刚发生/刚放出。",
    "8b. 禁词与失效条件（2026-12-22 定）：禁用暴涨、起飞、稳了、干进去、综上所述、值得注意的是、在当今、总体来看、不得不说；不用感叹号，不用火箭和月亮表情。每帖末段必须写判断失效条件且写具体：哪个指标回落、哪条数据转向、哪个价位收回或跌破时判断作废，不许只写「注意风险」这类空话。",
    "8. 摘取规则（2026-12-22 机制）：新闻只摘三样——主体与动作（谁、做了什么、依据什么文件或决议）、数字（多少、什么口径、什么时间）、发布时间与出处；不摘媒体的评论、预测和立场句。新闻正文里的价格涨跌不摘，行情只用清单 metrics 扫描时点快照；研报目标价与评级不摘。一条新闻只取一个切面，不混写多切面。原文写「约/超过/近」的数字不得改成精确值；不同统计区间的数字不得拼在一起。口径冲突时优先S级原始披露；无原始披露则整条数字不写、只保留方向性判断；确需使用必须写明「据X口径，截至某UTC时间」。",
    "已核实事实清单 JSON：",
    JSON.stringify(facts),
  ].join("\n");
}
async function enhanceDraftWithGemini(candidate, metrics, env, now, opts) {
  // 模型链：首选失败（429/403/超时/校验不合格）自动试下一个，最后回退模板。
  // GEMINI_MODEL 环境变量可覆盖为单个模型；opts.models 供固定素材预览实测指定模型。
  const envModel = String((env && env.GEMINI_MODEL) || "").trim();
  const models = (opts && opts.models && opts.models.length) ? opts.models
    : envModel ? [envModel] : GEMINI_MODEL_CHAIN;
  const info = { configured: Boolean(env && env.GEMINI_API_KEY), attempted: false,
    used: false, model: models[0], models, attempts: [],
    candidate: candidate ? candidate.title : null, fallback: null };
  if (!candidate) { info.fallback = "no-candidate"; return info; }
  candidate.draftSource = "template";
  if (!info.configured) { info.fallback = "no-key"; return info; }
  const prompt = geminiPrompt(candidate, metrics, now);
  const sourceText = JSON.stringify(geminiFacts(candidate, metrics, now)) + "\n" +
    (candidate.followUp ? candidate.followUp.progress.join("；") : "");
  // 原始事实文本（不含 why/historyNote 解释框架）：传导链与口径校验只认它
  const factText = [candidate.originalTitle, candidate._factText || candidate.originalText,
    candidate.headlineZh, ...(candidate.verifiedFacts || []),
    candidate.followUp ? candidate.followUp.progress.join("；") : ""].filter(Boolean).join("\n");
  // 校验不通过就带原因让它重写（2026-12-20 用户定）：规则已在 prompt 里，
  // 重写时明确指出上一稿错在哪。每模型最多2次、全轮最多4次调用，
  // 一天保底5帖的额度（Helium20+Flash-Lite500）绰绰有余。
  let lastReject = null, calls = 0;
  for (const model of models) {
   for (let attempt = 0; attempt < 2 && calls < 4; attempt++) {
    calls++;
    info.attempted = true; info.model = model;
    const promptNow = lastReject
      ? prompt + "\n\n上一稿被校验拒绝，原因：" + lastReject +
        "。请严格按上面全部规则重写一版，只修正被拒问题，不要引入清单外的新数字、新实体、新日期。"
      : prompt;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model) + ":generateContent", {
        method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: promptNow }] }],
          generationConfig: { temperature: 0.85, topP: 0.95, maxOutputTokens: /helium|hydrogen|neon|carbon/.test(model) ? 6000 : 900,
            // Helium/Hydrogen 默认 high thinking 写短帖会超时，压到 low；Flash-Lite 不带此字段
            ...(/helium|hydrogen|neon|carbon/.test(model)
              ? { thinkingConfig: { thinkingLevel: /helium/.test(model) ? "MINIMAL" : "LOW" } } : {}) },
        }),
      });
      if (!res.ok) { info.attempts.push({ model, result: "http-" + res.status }); break; }
      const data = await res.json();
      const raw = (((data.candidates || [])[0] || {}).content || {}).parts || [];
      let text = raw.map((x) => x.text || "").join("").trim()
        .replace(/^```(?:text|markdown)?\s*/i, "").replace(/\s*```$/, "").trim();
      if (candidate.followUp && !text.startsWith("这条是同事件的新进展"))
        text = "这条是同事件的新进展，不是旧闻重推。进展点：" +
          candidate.followUp.progress.join("；") + "。\n\n" + text;
      text = stripNewsSourceNote(text); // 自写标注先剥，防长度/未核实词误杀，组装时统一加回
      const v = validateGeminiDraft(text, candidate, sourceText, factText);
      if (!v.ok) { lastReject = v.detail || v.reason; info.attempts.push({ model, result: "validation-" + v.reason }); continue; }
      const paras = text.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
      candidate.draft = ensureTitleInBody((candidate.type === "news" || candidate.type === "celeb")
        ? assembleNewsDraft(layoutParas(paras).join("\n\n"), candidate.coin || "BTC")
        : appendDisclaimer(normalizePostTags(layoutParas(paras).join("\n\n"), candidate.coin || "BTC")), postTitleOf(candidate));
      candidate.draftSource = "gemini";
      info.used = true; info.fallback = null;
      info.attempts.push({ model, result: "ok" });
      return info;
    } catch (e) {
      info.attempts.push({ model, result: e && e.name === "AbortError" ? "timeout" : "request-failed" });
      break;
    } finally { clearTimeout(timer); }
   }
  }
  info.fallback = info.attempts.length ? info.attempts[info.attempts.length - 1].result : "no-model";
  return info;
}
// __GEMINI_WRITER_END__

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

function makeDraft(coin, seed, paras) {
  const tags = "#加密货币 #合约";
  return normalizePostTags(layoutParas(paras).join("\n\n") + "\n\n" + tags, coin) + "\n\n" + pick(RISK_TAILS, seed + "risk");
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
// 只存新闻指纹特征+事实+标题+溯源摘要+时间，无任何用户数据/密钥。7天过期，封顶 500。
const PUSH_HISTORY_URL = "https://kvdb.io/ECbA2cUeQ6NNwHRrKN7ezo/news-history-v1";
const PUSH_HISTORY_MS = 7 * 24 * 3600e3;
const PUSH_NEWS_FRESH_MS = 6 * 3600e3; // 推送只推发布 6h 内的新闻，旧闻不首推
// kvdb 写入多路重试（2026-12-22 根因修复）：自12-20 21:45起云端所有kvdb PUT
// 静默失败（历史停在6条、trigger-state/rejected两键从未写成），新闻因「记不上
// 历史就撤下」被整条吞掉、只剩链上帖顶上；本地直连PUT正常。写入改三路重试
// （带ttl/不带ttl/极简头），并把每路状态码回传接口诊断，不再静默。
async function kvdbPut(url, body, ttlSec) {
  const variants = [
    { name: "ttl", url: url + "?ttl=" + ttlSec,
      init: { headers: { "User-Agent": "Mozilla/5.0 ActNow", "Cache-Control": "no-cache" } } },
    { name: "plain", url,
      init: { headers: { "User-Agent": "Mozilla/5.0 ActNow" } } },
    { name: "minimal", url: url + "?ttl=" + ttlSec, init: {} },
  ];
  const attempts = [];
  for (const v of variants) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    try {
      const r = await fetch(v.url, { method: "PUT", body, signal: ctrl.signal, ...v.init });
      attempts.push(v.name + ":" + r.status);
      if (r.ok) return { ok: true, variant: v.name, attempts };
      if (!kvdbShouldRetry(r.status)) return { ok: false, variant: null, attempts, rateLimited: true };
    } catch (e) { attempts.push(v.name + ":" + (e && e.name === "AbortError" ? "timeout" : "fetch-error")); }
    finally { clearTimeout(timer); }
  }
  return { ok: false, variant: null, attempts };
}
async function kvdbGet(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    // GET 加随机参数+no-store 绕边缘缓存（2026-12-20 重复推送教训）
    return await fetch(url + "?t=" + Date.now() + Math.random().toString(36).slice(2),
      { signal: ctrl.signal,
        headers: { "User-Agent": "Mozilla/5.0 ActNow", "Cache-Control": "no-cache" } });
  } finally { clearTimeout(timer); }
}
// 推送存储（2026-12-24 推送断链修复）：kvdb.io 对 Cloudflare 出口持续 429，
// 旧逻辑历史读不到→新闻整轮扣下、只在网站队列出现、手机收不到（14:30 后
// 三轮无下发实证）。改三层：模块缓存 → Cache API（本站同机房持久，免绑定）
// → kvdb 镜像兜底。写时 Cache+kvdb 双写（kvdb 失败不阻断），读时任一层
// 命中即可用，限流时用旧缓存照常推（去重口径略旧，Worker 端去重仍在）。
const kvCache = new Map(); // url -> { at, text }
function storeCacheKey(url) {
  return new Request("https://actnow-push-store.local/" + encodeURIComponent(url.split("/").pop()));
}
async function cacheApiGet(url) {
  try {
    if (typeof caches === "undefined" || !caches.default) return null;
    const m = await caches.default.match(storeCacheKey(url));
    if (!m) return null;
    const obj = JSON.parse(await m.text());
    return obj && typeof obj.at === "number" && typeof obj.text === "string" ? obj : null;
  } catch (e) { return null; }
}
async function cacheApiPut(url, text, now) {
  try {
    if (typeof caches === "undefined" || !caches.default) return;
    await caches.default.put(storeCacheKey(url), new Response(
      JSON.stringify({ at: now, text }),
      { headers: { "Cache-Control": "max-age=" + 7 * 24 * 3600, "Content-Type": "application/json" } }));
  } catch (e) { /* Cache 写失败不阻断推送 */ }
}
async function kvdbGetText(url, cacheMs, now) {
  let hit = kvCache.get(url);
  if (!hit) {
    const c = await cacheApiGet(url);
    if (c) { hit = c; kvCache.set(url, c); }
  }
  if (hit && now - hit.at < cacheMs) return { ok: true, status: 200, text: hit.text, stale: false, cached: true };
  try {
    const r = await kvdbGet(url);
    if (r.ok) {
      const text = await r.text();
      // kvdb 与本地缓存取较新者（本地刚写过的不被旧镜像覆盖）
      if (!hit || now >= hit.at) {
        kvCache.set(url, { at: now, text });
        await cacheApiPut(url, text, now);
        return { ok: true, status: r.status, text, stale: false };
      }
      return { ok: true, status: 200, text: hit.text, stale: false, cached: true };
    }
    if (r.status === 404 && !hit) return { ok: false, status: 404, text: null, stale: false };
    if (hit && now - hit.at < 24 * 3600e3) return { ok: true, status: r.status, text: hit.text, stale: true };
    return { ok: false, status: r.status, text: null, stale: false };
  } catch (e) {
    if (hit && now - hit.at < 24 * 3600e3) return { ok: true, status: 0, text: hit.text, stale: true };
    return { ok: false, status: 0, text: null, stale: false };
  }
}
async function kvCacheSet(url, text, now) {
  kvCache.set(url, { at: now, text });
  await cacheApiPut(url, text, now);
}
const RETRY_URL = PUSH_HISTORY_URL.replace("news-history-v1", "news-retry-v1");
async function readRetryList(now) {
  try {
    const r = await kvdbGetText(RETRY_URL, 60e3, now);
    if (!r.ok) return [];
    const arr = JSON.parse(r.text);
    return Array.isArray(arr) ? arr.filter((x) => x && x.fp && now - (x.ts || 0) < PUSH_HISTORY_MS) : [];
  } catch (e) { return []; }
}
// Gemini写稿失败的新闻记重试次数（满3轮放弃），不再被已推历史吞掉
async function recordRetryAttempt(candidate, now) {
  const fp = candidate && candidate.dedup && candidate.dedup.fp;
  if (!fp) return { ok: false, attempts: ["no-fp"] };
  const list = await readRetryList(now);
  const e = list.find((x) => x.fp === fp);
  if (e) { e.attempts = (e.attempts || 0) + 1; e.ts = now; }
  else list.push({ fp, title: candidate.title, attempts: 1, ts: now });
  return kvdbPut(RETRY_URL, JSON.stringify(list.slice(-200)), Math.floor(PUSH_HISTORY_MS / 1000));
}
// 实际下发后才记已推历史/冷却（2026-12-22 改：此前写稿前先记，Gemini失败
// 或kvdb写失败都会把新闻整条吞掉）。写失败不撤稿：Worker端Cache去重兜底，
// 状态回传诊断，宁可冒小概率重复也不再让新闻帖整类消失。
async function recordDelivered(candidate, history, now) {
  const isNews = candidate.type === "news" || candidate.type === "celeb";
  history.push({ dedup: candidate.dedup || null, facts: candidate.facts || null,
    title: candidate.title, ts: now,
    cooldownKey: isNews ? null : (candidate.coin || "BTC") + ":" + candidate.type,
    provenance: candidate.provenance ? { source: candidate.provenance.source,
      url: candidate.provenance.url, publishedAt: candidate.provenance.publishedAt,
      tier: candidate.provenance.tier } : null });
  const body = JSON.stringify(history.slice(-500));
  const w = await kvdbPut(PUSH_HISTORY_URL, body, Math.floor(PUSH_HISTORY_MS / 1000));
  // 不再回读验证（2026-12-24：回读 GET 加重 kvdb 限流）；写成功/失败都更新
  // 本地缓存，本 isolate 内后续轮次去重口径一致，跨 isolate 靠 kvdb 本体。
  await kvCacheSet(PUSH_HISTORY_URL, body, now);
  return { ...w, verified: w.ok };
}
async function applyServerNewsDedup(triggers, now) {
  const info = { applied: true, store: "kvdb", history: 0, historyWindowDays: 7,
    droppedDup: [], droppedStale: [], droppedNoHistory: [], droppedRetryExhausted: [],
    followUps: [], recorded: null };
  let history = [], historyOk = false;
  try {
    const r = await kvdbGetText(PUSH_HISTORY_URL, 60e3, now);
    if (r.ok) {
      const arr = JSON.parse(r.text);
      if (Array.isArray(arr)) {
        history = arr.filter((x) => x && typeof x.ts === "number" &&
          x.ts <= now + 60e3 && now - x.ts < PUSH_HISTORY_MS &&
          ((x.dedup && Array.isArray(x.dedup.tokens)) || x.cooldownKey));
        historyOk = true;
        if (r.stale) info.store = "kvdb-stale-cache"; // 限流时用缓存兜底照常推，不整轮扣新闻
      } else info.store = "kvdb-bad-shape-held";
    } else if (r.status === 404) historyOk = true; // 首次无历史，合法空
    else {
      // kvdb 限流且无缓存（2026-12-24）：不再整轮扣新闻只进队列；
      // 按空历史放行推送，Worker 端 72h 去重兜底防手机重复，下发后
      // 历史写进 Cache API，后续轮次服务端去重恢复。
      historyOk = true; info.store = "kvdb-http-" + r.status + "-worker-dedup";
    }
  } catch (e) { historyOk = true; info.store = "kvdb-unreachable-worker-dedup"; }
  info.history = history.length;
  const retryList = historyOk ? await readRetryList(now) : [];
  const kept = [];
  for (const t of triggers) {
    // 非新闻冷却记服务端：冷却中的先撤下，保证排第一=真正推送=Gemini改写那条
    if (t.type !== "news" && t.type !== "celeb" && historyOk) {
      const key = (t.coin || "BTC") + ":" + t.type;
      if (history.some((x) => x.cooldownKey === key && now - x.ts < 2 * 3600e3)) {
        info.droppedDup.push(t.title + " ← 服务端冷却中（2小时）");
        continue;
      }
    }
    if (t.type === "news" || t.type === "celeb") {
      // 准确优先：历史读不到就无法证明没推过，新闻降级不推，非新闻照常
      if (!historyOk) { info.droppedNoHistory.push(t.title); continue; }
      if (!t.pub || now - t.pub > PUSH_NEWS_FRESH_MS) { info.droppedStale.push(t.title); continue; }
      // Gemini连续失败满3轮的新闻放弃，不死循环烧额度
      if (retryExhausted(retryList, t.dedup && t.dedup.fp)) {
        info.droppedRetryExhausted.push(t.title); continue;
      }
      const matches = history.map((x) => ({ x, m: classifyHistoryMatch(t, x, now) })).filter((y) => y.m.dup);
      if (matches.length) {
        const noProgress = matches.find((y) => !y.m.followUp);
        if (noProgress) {
          info.droppedDup.push(t.title + " ← 7天内已推《" + (noProgress.x.title || "") + "》，无新事实");
          continue;
        }
        const best = matches.sort((a, b) => b.x.ts - a.x.ts)[0];
        t.followUp = { progress: best.m.progress, previousTitle: best.x.title || null,
          previousAt: new Date(best.x.ts).toISOString() };
        t.title = "进展更新：" + t.title;
        t.why += "（同事件后续进展，进展点：" + best.m.progress.join("；") + "，非旧闻重推。）";
        t.draft = "这条是同事件的新进展，不是旧闻重推。进展点：" + best.m.progress.join("；") + "。\n\n" + t.draft;
        if (t.card && !t.card.headline.startsWith("进展")) t.card.headline = "进展：" + t.card.headline;
        info.followUps.push(t.title + "（" + best.m.progress.join("；") + "）");
      }
    }
    kept.push(t);
  }
  // 不再写稿前预记历史：下发成功后由 recordDelivered 记，失败走重试计数
  return { triggers: kept, info, history, historyOk };
}
const REJECTED_URL = PUSH_HISTORY_URL.replace("news-history-v1", "news-rejected-v1");
async function readRejectedHistory(now) {
  const r = await kvdbGetText(REJECTED_URL, 10 * 60e3, now);
  if (r.status === 404) return [];
  if (!r.ok) throw new Error("HTTP " + r.status);
  const arr = JSON.parse(r.text);
  if (!Array.isArray(arr)) return [];
  return arr.filter((x) => x && typeof x.ts === "number" && now - x.ts < PUSH_HISTORY_MS);
}
function mergeRejected(prev, held, now) {
  const byKey = new Map();
  for (const x of prev) byKey.set((x.fp || x.title) + "|" + (x.reasons || []).join(";"), x);
  for (const h of held || []) {
    const entry = { title: h.title, fp: h.dedup ? h.dedup.fp : null,
      reasons: h.reasons || [], sector: h.sector ? h.sector.label : null,
      sourceGrade: h.sourceGrade || null,
      selectionTotal: h.selection ? h.selection.total : null, ts: now };
    byKey.set((entry.fp || entry.title) + "|" + entry.reasons.join(";"), entry);
  }
  return [...byKey.values()].sort((a, b) => b.ts - a.ts).slice(0, 200);
}
let rejectedWrittenAt = 0;
async function writeRejectedHistory(list, now) {
  // 落选留痕每小时最多写一次（2026-12-24：每轮写加重 kvdb 限流，留痕非推送关键路径）
  if (now - rejectedWrittenAt < 3600e3) return { ok: true, skipped: "throttled" };
  const body = JSON.stringify(list.slice(0, 200));
  const w = await kvdbPut(REJECTED_URL, body, Math.floor(PUSH_HISTORY_MS / 1000));
  if (!w.ok) throw new Error("kvdb-put-failed:" + w.attempts.join(","));
  rejectedWrittenAt = now;
  await kvCacheSet(REJECTED_URL, body, now);
  return w;
}
const TRIGGER_STATE_URL = PUSH_HISTORY_URL.replace("news-history-v1", "trigger-state-v1");
async function readTriggerState(now) {
  // 网站扫描频繁读此键：5 分钟缓存降 kvdb 负载；限流时用 2 小时内缓存兜底，
  // 不再误报「从未下发/降级中」。
  const r = await kvdbGetText(TRIGGER_STATE_URL, 5 * 60e3, now || Date.now());
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("HTTP " + r.status);
  const obj = JSON.parse(r.text);
  return obj && typeof obj === "object" ? obj : null;
}
async function writeTriggerState(state, now) {
  const body = JSON.stringify(state);
  const w = await kvdbPut(TRIGGER_STATE_URL, body, Math.floor(PUSH_HISTORY_MS / 1000));
  await kvCacheSet(TRIGGER_STATE_URL, body, now || Date.now());
  if (!w.ok) throw new Error("kvdb-put-failed:" + w.attempts.join(","));
  return w;
}

// 服务端直推 WxPusher（2026-12-24 用户定：帖子要推到手机，不要只进预发列表）。
// Pages 环境配了 WXPUSHER_SPT（或 APP_TOKEN+UID）时，本接口写稿成功后直接
// 推手机并记录送达结果，返回给 Worker 的 triggers 清空防双推；服务端推失败
// 则保留 triggers 交 Worker 兜底推。未配密钥时维持原 Worker 推送链不变。
// 密钥只读 env，绝不入代码/日志/响应。
function escHtmlWx(x){return String(x).replace(/[<>&"']/g,c=>({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;","'":"&#39;"}[c]));}
async function sendWxPusherServer(env, candidate, metrics, origin) {
  const spt = env.WXPUSHER_SPT, appToken = env.WXPUSHER_APP_TOKEN, uid = env.WXPUSHER_UID;
  if (!spt && !(appToken && uid)) return { configured: false, ok: false };
  const draft = String(candidate.draft || "").trim();
  if (!draft) return { configured: true, ok: false, error: "empty-draft" };
  // 配图：抓本站 post-card PNG 上传图床拿国内可直连直链（与 Worker 同口径）
  let imgHtml = "";
  try {
    const m = (metrics && metrics[candidate.coin]) || {};
    const c = candidate.card || {};
    const q = new URLSearchParams();
    const card = { coin: candidate.coin || "BTC", headline: c.headline || "", news: c.news || newsHeadlineOf(candidate, 32), event: c.event || "",
      impact: c.impact || "", action: c.action || "", stance: c.stance || "neutral", track: c.track || toneTrackOf(candidate),
      px: m.px ?? "", chg24: m.chg24 ?? "", funding: m.fundingApr ?? "", bias: m.bias72 ?? "" };
    for (const k of Object.keys(card)) if (card[k] !== "" && card[k] != null) q.set(k, String(card[k]));
    if (card.headline) {
      const pr = await fetch(origin + "/api/post-card?" + q.toString());
      if (pr.ok) {
        const blob = await pr.blob();
        const fd = new FormData(); fd.append("file", blob, "actnow-card.png");
        const ur = await fetch("https://beeimg.com/api/upload/file/json/", { method: "POST", body: fd });
        const uj = await ur.json().catch(() => ({}));
        const direct = uj && uj.files && uj.files.url;
        if (direct) imgHtml = '<a href="' + escHtmlWx(direct) + '"><img src="' + escHtmlWx(direct) +
          '" alt="观点卡配图" style="width:100%;border-radius:8px" /></a>' +
          '<p><a href="' + escHtmlWx(direct) + '">保存配图（点开后长按图片保存）</a></p>';
      }
    }
  } catch (e) { /* 配图失败不中断正文推送 */ }
  const message = imgHtml + "<p>" + escHtmlWx("复制下面发布\n" + draft).replace(/\n/g, "<br/>") + "</p>" +
    '<p><copy data-clipboard-text="' + escHtmlWx(draft) + '">点这里复制帖子</copy></p>';
  const summary = ("ActNow 触发：" + candidate.title).slice(0, 100);
  try {
    const r = spt
      ? await fetch("https://wxpusher.zjiecode.com/api/send/message/simple-push", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ spt, content: message, summary, contentType: 2, url: origin + "/#automation" }) })
      : await fetch("https://wxpusher.zjiecode.com/api/send/message", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ appToken, content: message, summary, contentType: 2, uids: [uid], url: origin + "/#automation" }) });
    const j = await r.json().catch(() => ({}));
    return { configured: true, ok: r.ok && j.code === 1000, status: r.status, code: j.code ?? null, msg: j.msg || "" };
  } catch (e) { return { configured: true, ok: false, error: String(e && e.message || e) }; }
}
// 存储诊断（?diag=storage）：云端写一个60秒过期的测试键，证明PUT链路通不通
async function storageDiag(now) {
  const url = PUSH_HISTORY_URL.replace("news-history-v1", "diag-test-v1");
  const w = await kvdbPut(url, JSON.stringify({ diag: now }), 60);
  let readBack = null;
  try { const r = await kvdbGet(url); readBack = r.status; } catch (e) { readBack = "fetch-error"; }
  return { write: w, readBackStatus: readBack };
}
function json(obj) {
  return new Response(JSON.stringify(obj), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
