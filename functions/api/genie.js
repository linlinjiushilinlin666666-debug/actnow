// 天猫精灵「行情哨兵」后端：接收平台意图请求，查真实行情，返回语音播报信封。
// 响应信封（已由本机占位后端在线测试验证）：
// { returnCode:"0", returnValue:{ reply, replyType:"TEXT", resultType:"ASK_INF"(连续聊自动开麦,不带askedInfos)/退出时"RESULT", executeCode:"SUCCESS" } }
// 只读请求体 utterance 整句，不读 query 槽位（平台无自由文本实体）。
// 币价源：data-api.binance.vision 24hr ticker（可直连、无需 key）。
// 股票源：Yahoo Finance chart 公开接口（美股代码 / A股 .SS .SZ），失败时回占位说明，绝不编价格。

const COINS = [
  // [别名列表, 交易对, 播报名]
  [["比特币", "btc", "bitcoin", "大饼"], "BTCUSDT", "比特币"],
  [["以太坊", "eth", "ethereum", "以太", "二饼"], "ETHUSDT", "以太坊"],
  [["狗狗币", "doge", "dogecoin", "狗币"], "DOGEUSDT", "狗狗币"],
  [["sol", "索拉纳", "solana"], "SOLUSDT", "SOL"],
  [["bnb", "币安币"], "BNBUSDT", "BNB"],
  [["xrp", "瑞波币", "瑞波"], "XRPUSDT", "瑞波币"],
  [["ada", "艾达币"], "ADAUSDT", "艾达币"],
  [["avax", "雪崩"], "AVAXUSDT", "AVAX"],
  [["link", "链克"], "LINKUSDT", "LINK"],
  [["ltc", "莱特币"], "LTCUSDT", "莱特币"],
  [["dot", "波卡"], "DOTUSDT", "波卡"],
  [["uni"], "UNIUSDT", "UNI"],
  [["near"], "NEARUSDT", "NEAR"],
  [["sui"], "SUIUSDT", "SUI"],
  [["pepe", "佩佩"], "PEPEUSDT", "PEPE"],
  [["trx", "波场"], "TRXUSDT", "波场"],
  [["atom", "宇宙币"], "ATOMUSDT", "ATOM"],
  [["fil", "文件币"], "FILUSDT", "FIL"],
  [["arb"], "ARBUSDT", "ARB"],
  [["op"], "OPUSDT", "OP"],
];

const STOCKS = [
  // [别名列表, Yahoo 代码, 播报名, 币种名]
  [["苹果", "aapl", "apple"], "AAPL", "苹果", "美元"],
  [["英伟达", "nvda", "nvidia"], "NVDA", "英伟达", "美元"],
  [["特斯拉", "tsla", "tesla"], "TSLA", "特斯拉", "美元"],
  [["微软", "msft"], "MSFT", "微软", "美元"],
  [["谷歌", "googl", "goog"], "GOOGL", "谷歌", "美元"],
  [["亚马逊", "amzn"], "AMZN", "亚马逊", "美元"],
  [["meta", "脸书"], "META", "Meta", "美元"],
  [["amd"], "AMD", "AMD", "美元"],
  [["台积电", "tsm"], "TSM", "台积电", "美元"],
  [["阿里巴巴", "baba", "阿里"], "BABA", "阿里巴巴", "美元"],
  [["拼多多", "pdd"], "PDD", "拼多多", "美元"],
  [["茅台", "贵州茅台", "600519"], "600519.SS", "贵州茅台", "元"],
  [["宁德时代", "300750"], "300750.SZ", "宁德时代", "元"],
  [["比亚迪", "002594"], "002594.SZ", "比亚迪", "元"],
  [["平安银行", "000001"], "000001.SZ", "平安银行", "元"],
  [["招商银行", "600036"], "600036.SS", "招商银行", "元"],
  [["中国平安", "601318"], "601318.SS", "中国平安", "元"],
  [["五粮液", "000858"], "000858.SZ", "五粮液", "元"],
  [["腾讯", "00700", "0700"], "0700.HK", "腾讯控股", "港元"],
  [["小米", "01810", "1810"], "1810.HK", "小米集团", "港元"],
];

function envelope(reply, source, resultType = "ASK_INF") {
  return new Response(
    JSON.stringify({
      returnCode: "0",
      returnMessage: "success",
      returnValue: { reply, replyType: "TEXT", resultType, executeCode: "SUCCESS" },
    }),
    { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
        "x-genie-source": source || "template", "x-genie-debug": lastGenieDebug, "x-genie-dash": lastDashDebug } }
  );
}

// Gemini 生成播报：只给已核实事实，口语短句；不可达/超时/校验不过回退模板。
// 总预算约3秒（平台超时偶发开小差）：行情与Gemini共享同一deadline，超时快速回退模板。
// 语音时限紧：Flash-Lite 首选（快、额度500/天），Helium 回退（实测1.8秒常超时）
const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-helium"];
let lastGenieDebug = "none";
let lastDashDebug = "none";
function numbersIn(text) {
  return (String(text).match(/\d+(?:\.\d+)?/g) || []).map(Number);
}

// 阿里百炼 DashScope OpenAI 兼容接口：与 Gemini 并行竞速，谁先回合格文本用谁。
// 密钥只读 Cloudflare 环境变量 DASHSCOPE_API_KEY，模型可用 DASHSCOPE_MODEL 覆盖（默认 deepseek-v4.1-flash-1214）。
async function dashChat(env, prompt, deadlineAbs, maxTokens) {
  if (!env || !env.DASHSCOPE_API_KEY) { lastDashDebug = "no-key"; return null; }
  const remain = deadlineAbs - Date.now();
  if (remain < 500) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(400, remain - 120));
  try {
    const res = await fetch("https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1/chat/completions", {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.DASHSCOPE_API_KEY },
      body: JSON.stringify({
        model: env.DASHSCOPE_MODEL || "deepseek-v4.1-flash-1214",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.7, max_tokens: maxTokens || 400, stream: false, enable_thinking: false,
      }),
    });
    if (!res.ok) { lastDashDebug = "http-" + res.status; return null; }
    const data = await res.json();
    const text = String((((data.choices || [])[0] || {}).message || {}).content || "")
      .trim().replace(/^```(?:text)?\s*/i, "").replace(/\s*```$/, "")
      .replace(/[*#>`]/g, "").replace(/\s+/g, " ").trim();
    lastDashDebug = text ? "ok" : "empty"; return text || null;
  } catch (e) { lastDashDebug = "err-" + ((e && e.name) || "x"); return null; } finally { clearTimeout(timer); }
}
async function firstValid(tasks) {
  try {
    return await Promise.any(tasks.map((t) => t.then((v) => { if (!v) throw new Error("empty"); return v; })));
  } catch (e) { return null; }
}

async function geminiSpeak(env, intent, utterance, facts, template, deadlineAbs) {
  if (!env || !env.GEMINI_API_KEY) { lastGenieDebug = "no-key"; return null; }
  const dbg = [];
  const allowed = numbersIn(facts + " " + template);
  const prompt = [
    "你是智能音箱里的行情播报员「行情哨兵」，把下面的已核实事实说成一句到两句口语播报。",
    "硬规则：",
    "1. 只能用事实清单里的数字，逐字照抄，不要换算、不要四舍五入、不要补充任何新数字。",
    "2. 不荐股、不预测涨跌、不给买卖建议；可以点一句涨跌幅度大小的感受，但不能编原因。",
    "3. 口语、简短，总长不超过90字，不要 markdown、不要表情、不要引号包裹。",
    "4. 事实里没有行情数据时，就自然地引导用户问比特币、以太坊或英伟达。",
    `用户意图：${intent}`,
    `用户原话：${utterance || "（无）"}`,
    "已核实事实清单：",
    facts,
  ].join("\n");
  const deadline = deadlineAbs || (Date.now() + 2800);
  for (const model of GEMINI_MODELS) {
    const remain = deadline - Date.now();
    if (remain < 700) break;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(remain - 150, model === GEMINI_MODELS[0] ? 1600 : 1200));
    try {
      const res = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/" +
          encodeURIComponent(model) + ":generateContent",
        {
          method: "POST", signal: ctrl.signal,
          headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.7, maxOutputTokens: 400,
              ...(/helium/.test(model) ? { thinkingConfig: { thinkingLevel: "MINIMAL" } } : {}) },
          }),
        }
      );
      if (!res.ok) { dbg.push(model + ":http-" + res.status); continue; }
      const data = await res.json();
      const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
      const text = parts.map((x) => x.text || "").join("").trim()
        .replace(/^```(?:text)?\s*/i, "").replace(/\s*```$/, "")
        .replace(/\s+/g, " ").trim();
      if (!text || text.length < 6 || text.length > 160) { dbg.push(model + ":bad-len-" + text.length); continue; }
      if (/买入|卖出|加仓|减仓|抄底|止损|止盈|荐股|保证收益/.test(text)) { dbg.push(model + ":banned-word"); continue; }
      // 校验：回复里每个数字都必须在事实/模板里出现过
      const bad = numbersIn(text).some(
        (n) => !allowed.some((a) => Math.abs(a - n) < 0.001));
      if (bad) { dbg.push(model + ":bad-number"); continue; }
      lastGenieDebug = dbg.concat(model + ":ok").join(",");
      return text;
    } catch (e) {
      dbg.push(model + ":" + (e && e.name === "AbortError" ? "timeout" : "request-failed"));
      continue;
    } finally {
      clearTimeout(timer);
    }
  }
  lastGenieDebug = dbg.join(",") || "no-attempt";
  return null;
}
async function speak(env, intent, utterance, result, deadlineAbs) {
  const allowed = numbersIn(result.facts + " " + result.template);
  const prompt = [
    "你是智能音箱里的行情播报员「行情哨兵」，把下面的已核实事实说成一句到两句口语播报。",
    "硬规则：只能用事实清单里的数字逐字照抄，不换算不补充新数字；不荐股不预测不编原因；口语简短不超过90字，不要 markdown 和表情。",
    `用户原话：${utterance || "（无）"}`,
    "已核实事实清单：",
    result.facts,
  ].join("\n");
  const dash = dashChat(env, prompt, deadlineAbs, 300).then((text) => {
    if (!text || text.length < 6 || text.length > 160) return null;
    if (/买入|卖出|加仓|减仓|抄底|止损|止盈|荐股|保证收益/.test(text)) return null;
    if (numbersIn(text).some((n) => !allowed.some((a) => Math.abs(a - n) < 0.001))) return null;
    return { reply: text, source: "dashscope" };
  });
  const gem = geminiSpeak(env, intent, utterance, result.facts, result.template, deadlineAbs)
    .then((text) => (text ? { reply: text, source: "gemini" } : null));
  const ai = await firstValid([dash, gem]);
  return ai || { reply: result.template, source: "template" };
}

// 通用问答：像豆包一样什么都能问。只用模型已有知识，不编造实时信息。
const QA_FALLBACK = "这个问题我一时答不上来。你可以换个问法再问，或者问我比特币、英伟达的行情。";
async function generalQa(env, utterance) {
  const q = String(utterance || "").trim();
  if (!q) return { reply: "你想问什么？行情可以问比特币怎么样，别的也可以随便问，比如为什么天是蓝色的。", source: "template" };
  if ((!env || !env.GEMINI_API_KEY) && (!env || !env.DASHSCOPE_API_KEY)) { lastGenieDebug = "qa-no-key"; return { reply: QA_FALLBACK, source: "template" }; }
  const prompt = [
    "你是智能音箱里的助手「行情哨兵」，用户问什么你答什么，像日常聊天一样自然。",
    "硬规则：",
    "1. 语音播报：口语、简短，总长不超过120字，不要 markdown、不要列表、不要表情、不要引号包裹。",
    "2. 只用你已有的知识回答；不确定的就直说不知道，不要编造。涉及今天、现在、最新、天气、新闻、比分等实时信息时，说明你查不到实时信息，不要猜。",
    "3. 涉及医疗、法律、金融投资时，先给简短常识性回答，再加一句提醒：仅供参考，重要决定请咨询专业人士；不给具体买卖、诊断或法律结论。",
    "4. 问题听不懂或太含糊时，简短反问一句请用户说具体点。",
    `用户的问题：${q}`,
  ].join("\n");
  const dbg = [];
  const deadline = Date.now() + 2800;
  const dashPromise = (env && env.DASHSCOPE_API_KEY)
    ? dashChat(env, prompt, deadline, 400).then((dashText) => {
        if (!dashText || dashText.length < 2) return null;
        let text = dashText;
        if (text.length > 180) {
          const cut = text.slice(0, 160);
          const idx = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("！"), cut.lastIndexOf("？"));
          text = idx > 40 ? cut.slice(0, idx + 1) : cut;
        }
        return { reply: text, source: "dashscope-qa" };
      })
    : Promise.resolve(null);
  const gemPromise = (async () => {
  for (const model of GEMINI_MODELS) {
    const remain = deadline - Date.now();
    if (remain < 700) break;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(remain - 150, model === GEMINI_MODELS[0] ? 1900 : 1200));
    try {
      const res = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/" +
          encodeURIComponent(model) + ":generateContent",
        {
          method: "POST", signal: ctrl.signal,
          headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.7, maxOutputTokens: 500,
              ...(/helium/.test(model) ? { thinkingConfig: { thinkingLevel: "MINIMAL" } } : {}) },
          }),
        }
      );
      if (!res.ok) { dbg.push(model + ":http-" + res.status); continue; }
      const data = await res.json();
      const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
      let text = parts.map((x) => x.text || "").join("").trim()
        .replace(/^```(?:text)?\s*/i, "").replace(/\s*```$/, "")
        .replace(/[*#>`]/g, "").replace(/\s+/g, " ").trim();
      if (!text || text.length < 2) { dbg.push(model + ":bad-len-" + text.length); continue; }
      if (text.length > 180) {
        const cut = text.slice(0, 160);
        const idx = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("！"), cut.lastIndexOf("？"));
        text = idx > 40 ? cut.slice(0, idx + 1) : cut;
      }
      return { reply: text, source: "gemini-qa" };
    } catch (e) {
      dbg.push(model + ":" + (e && e.name === "AbortError" ? "timeout" : "request-failed"));
      continue;
    } finally { clearTimeout(timer); }
  }
  return null;
  })();
  const ai = await firstValid([dashPromise, gemPromise]);
  if (ai) { lastGenieDebug = ai.source + ":qa-ok" + (dbg.length ? "," + dbg.join(",") : ""); return ai; }
  lastGenieDebug = dbg.join(",") || "qa-no-attempt";
  return { reply: QA_FALLBACK, source: "template" };
}

// 判断是不是行情问题：提到币/股且问价格涨跌；问原理历史等算通用问题。
function isMarketQuestion(haystack) {
  const h = String(haystack || "");
  if (!matchEntry(COINS, h) && !matchEntry(STOCKS, h)) return false;
  if (/为什么|是谁|发明|历史|原理|区别|介绍|怎么买|如何买|能不能买|该不该/.test(h)) return false;
  return /怎么样|涨|跌|价格|行情|多少钱|多少|异动|走势|现价|报价|市值|贵不贵/.test(h) || h.replace(/行情哨兵|打开|问一下|查一下|请问/g, "").trim().length <= 8;
}

// 从请求体里尽量宽容地抽意图名、整句原文、槽位标准值。
// 平台字段随版本略有差异，slotEntities 未标注时为空，此时整句兜底。
function parseBody(body) {
  const b = body && typeof body === "object" ? body : {};
  const intentObj = b.intent || b.intentInfo || {};
  const intentName = String(
    b.intentName || intentObj.intentName || intentObj.name || b.intentIdName || ""
  ).trim();
  const utterance = String(
    b.utterance || b.text || b.voiceText || b.inputText ||
    intentObj.utterance || (b.request && b.request.utterance) || ""
  ).trim();
  const slots = [];
  const collect = (v) => {
    if (!v) return;
    if (Array.isArray(v)) return v.forEach(collect);
    if (typeof v === "object") {
      for (const k of ["standardValue", "value", "originalValue", "slotValue", "entityValue"]) {
        if (v[k] != null && String(v[k]).trim()) slots.push(String(v[k]).trim());
      }
      for (const k of ["slotEntities", "entities", "slots", "parameters", "params"]) collect(v[k]);
      // 参数对象形态：{ coin: { standardValue: "BTC" } } 或 { coin: "BTC" }
      for (const [k, val] of Object.entries(v)) {
        if (typeof val === "string" && /coin|stock|symbol|name/i.test(k) && val.trim()) slots.push(val.trim());
        else if (val && typeof val === "object" && /coin|stock|symbol/i.test(k)) collect(val);
      }
    }
  };
  collect(b.slotEntities);
  collect(intentObj.slotEntities);
  collect(b.slots);
  collect(b.parameters);
  collect(intentObj.parameters);
  return { intentName, utterance, slotText: slots.join(" ") };
}

function matchEntry(table, haystack) {
  const h = haystack.toLowerCase();
  let best = null;
  for (const entry of table) {
    for (const alias of entry[0]) {
      const a = alias.toLowerCase();
      // 英文别名要求词边界，避免 op 命中 open 之类
      const hit = /^[a-z0-9]+$/.test(a)
        ? new RegExp(`(^|[^a-z0-9])${a}([^a-z0-9]|$)`).test(h)
        : h.includes(a);
      if (hit && (!best || a.length > best.aliasLen)) best = { entry, aliasLen: a.length };
    }
  }
  return best ? best.entry : null;
}

function fmtPrice(p) {
  if (!isFinite(p)) return "";
  if (p >= 1000) return String(Math.round(p));
  if (p >= 100) return p.toFixed(1).replace(/\.0$/, "");
  if (p >= 1) return p.toFixed(2).replace(/0$/, "").replace(/\.$/, "");
  if (p >= 0.01) return p.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  return p.toPrecision(2);
}

function fmtPct(x) {
  const v = Number(x);
  if (!isFinite(v)) return null;
  const dir = v > 0.005 ? "涨" : v < -0.005 ? "跌" : "基本持平，变动";
  return `${dir}百分之${Math.abs(v).toFixed(2).replace(/0$/, "").replace(/\.$/, "")}`;
}

async function fetchJson(url, ms = 6000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { "user-agent": "Mozilla/5.0 ActNow-Genie" } });
    if (!r.ok) throw new Error("http " + r.status);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

// 币价三源并行竞速 + 30秒内存缓存（同 isolate 内复用，冷启动自然失效）。
// 实测 Cloudflare 出口访问 data-api.binance.vision 会失败，Kraken 可用；
// 并行取最快成功源，避免串行容错把延迟叠到平台超时。
const coinCache = new Map();
const stockCache = new Map();
const CACHE_MS = 30000;
async function fetchCoin(symbol, budgetMs = 1300) {
  const hit = coinCache.get(symbol);
  if (hit && Date.now() - hit.ts < CACHE_MS) return hit.data;
  const base = symbol.replace(/USDT$/, "");
  const ms = Math.max(400, budgetMs);
  const attempts = [
    (async () => {
      const pair = base === "BTC" ? "XBTUSD" : base === "DOGE" ? "XDGUSD" : `${base}USD`;
      const d = await fetchJson(`https://api.kraken.com/0/public/Ticker?pair=${pair}`, ms);
      const t = d && d.result && Object.values(d.result)[0];
      if (!t) throw new Error("no ticker");
      const price = Number(t.c[0]); const open = Number(t.o);
      return { price, pct: open ? ((price - open) / open) * 100 : NaN, pctLabel: "较今日开盘", high: Number(t.h[1]), low: Number(t.l[1]) };
    })(),
    (async () => {
      const d = await fetchJson(`https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${symbol}`, ms);
      return { price: Number(d.lastPrice), pct: Number(d.priceChangePercent), pctLabel: "过去二十四小时", high: Number(d.highPrice), low: Number(d.lowPrice) };
    })(),
    (async () => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), ms);
      try {
        const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", signal: ctrl.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "metaAndAssetCtxs" }) });
        if (!r.ok) throw new Error("http " + r.status);
        const [meta, ctxs] = await r.json();
        const i = meta.universe.findIndex((u) => u.name === base && !u.isDelisted);
        if (i < 0) throw new Error("not listed");
        const price = Number(ctxs[i].markPx); const prev = Number(ctxs[i].prevDayPx);
        return { price, pct: prev ? ((price - prev) / prev) * 100 : NaN, pctLabel: "过去二十四小时", high: NaN, low: NaN };
      } finally { clearTimeout(timer); }
    })(),
  ];
  const data = await Promise.any(attempts);
  if (!isFinite(data.price) || data.price <= 0) throw new Error("bad price");
  coinCache.set(symbol, { ts: Date.now(), data });
  return data;
}

async function coinReply(haystack, deadlineAbs) {
  const hit = matchEntry(COINS, haystack);
  if (!hit) {
    const t = "没听清是哪种币。你可以问我：比特币怎么样，或者以太坊涨了还是跌了。";
    return { template: t, facts: "没听清用户问的是哪种币，没有行情数据。" };
  }
  const [, symbol, name] = hit;
  try {
    const d = await fetchCoin(symbol, Math.min(1300, Math.max(400, (deadlineAbs||Date.now()+1300) - Date.now() - 900)));
    const price = fmtPrice(d.price);
    if (!price) throw new Error("bad price");
    const pct = fmtPct(d.pct);
    const high = fmtPrice(d.high);
    const low = fmtPrice(d.low);
    let s = `${name}现在${price}美元`;
    if (pct) s += `，${d.pctLabel}${pct}`;
    if (high && low) s += `，最高${high}，最低${low}`;
    const template = s + "。数据是刚刚的。";
    return { template, facts: template };
  } catch (e) {
    const t = `${name}的行情暂时没取到，稍后再问我一次。`;
    return { template: t, facts: `${name}行情暂时没取到，没有数据，不要编价格。` };
  }
}

async function stockReply(haystack, deadlineAbs) {
  const hit = matchEntry(STOCKS, haystack);
  if (!hit) {
    const t = "股票这边我先认常见标的，比如苹果、英伟达、特斯拉、茅台。你报一个名字，我帮你查。";
    return { template: t, facts: "没认出用户问的股票标的，没有行情数据。常见标的有苹果、英伟达、特斯拉、茅台。" };
  }
  const [, code, name, currency] = hit;
  const cached = stockCache.get(code);
  if (cached && Date.now() - cached.ts < CACHE_MS) return cached.data;
  try {
    const budget = Math.min(1400, Math.max(400, (deadlineAbs||Date.now()+1400) - Date.now() - 900));
    const d = await fetchJson(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(code)}?range=1d&interval=5m`, budget
    );
    const meta = d && d.chart && d.chart.result && d.chart.result[0] && d.chart.result[0].meta;
    if (!meta || meta.regularMarketPrice == null) throw new Error("no meta");
    const price = fmtPrice(Number(meta.regularMarketPrice));
    const pct = meta.regularMarketChangePercent != null ? fmtPct(meta.regularMarketChangePercent) : null;
    let s = `${name}现在${price}${currency}`;
    if (pct) s += `，今天${pct}`;
    const template = s + "。数据来自公开行情，可能有延迟。";
    const out = { template, facts: template };
    stockCache.set(code, { ts: Date.now(), data: out });
    return out;
  } catch (e) {
    const t = `${name}的股票行情暂时没取到，数据源还在接，稍后再问我一次。`;
    return { template: t, facts: `${name}股票行情暂时没取到，没有数据，不要编价格。` };
  }
}

export async function onRequest(context) {
  const req = context.request;
  let body = {};
  if (req.method === "POST") {
    try { body = await req.json(); } catch (e) { body = {}; }
  } else {
    // GET 便于 curl 自检：/api/genie?intent=query_coin&q=比特币怎么样
    const u = new URL(req.url);
    body = { intentName: u.searchParams.get("intent") || "", utterance: u.searchParams.get("q") || "" };
  }
  const { intentName, utterance, slotText } = parseBody(body);
  const haystack = `${slotText} ${utterance}`.trim();
  const intent = intentName.toLowerCase();

  const env = context.env || {};
  const deadlineAbs = Date.now() + 3000;
  try {
    // 去掉唤醒词后剩下的才是问题本体
    const question = (utterance || slotText || "")
      .replace(/打开行情哨兵|行情哨兵/g, "").trim();
    if (/^(退出|不用了|结束|拜拜|再见|没事了|好了|就这样)[。！!？?\s]*$/.test(question) || /退出行情哨兵|不用了谢谢/.test(question)) {
      return envelope("好的，行情哨兵先退下了，想查行情或聊天随时喊我。", "template", "RESULT");
    }
    const isQaIntent = /general_qa|generalqa|^qa$|chat|ask/.test(intent);
    const market = isMarketQuestion(haystack);
    let result, kind;
    if (!question && (intent.includes("welcome") || !intent)) {
      kind = "welcome";
      result = {
        template: "行情哨兵在。行情可以问我比特币怎么样、英伟达涨了吗；别的也可以随便问，比如为什么天是蓝色的。",
        facts: "用户刚打开行情哨兵，没有行情数据。欢迎他，告诉他既可以问比特币、英伟达行情，也可以随便问别的问题。",
      };
    } else if (market && matchEntry(COINS, haystack)) {
      kind = "query_coin"; result = await coinReply(haystack, deadlineAbs);
    } else if (market && matchEntry(STOCKS, haystack)) {
      kind = "query_stock"; result = await stockReply(haystack, deadlineAbs);
    } else if (intent.includes("coin") && matchEntry(COINS, haystack) && !/为什么|是谁|发明|历史|原理|区别|介绍|怎么买|如何买/.test(question)) {
      kind = "query_coin"; result = await coinReply(haystack, deadlineAbs);
    } else if (intent.includes("stock") && matchEntry(STOCKS, haystack) && !/为什么|是谁|发明|历史|原理|区别|介绍|怎么买|如何买/.test(question)) {
      kind = "query_stock"; result = await stockReply(haystack, deadlineAbs);
    } else if (question) {
      // general_qa / qa / chat / 未知意图，或 welcome/query_* 但问的不是行情
      const { reply, source } = await generalQa(env, question);
      return envelope(reply, source);
    } else {
      kind = "welcome";
      result = {
        template: "行情哨兵在。行情可以问我比特币怎么样、英伟达涨了吗；别的也可以随便问，比如为什么天是蓝色的。",
        facts: "没听清用户想问什么。告诉他既可以问行情，也可以随便问别的问题。",
      };
    }
    const { reply, source } = await speak(env, kind, utterance, result, deadlineAbs);
    return envelope(reply, source);
  } catch (e) {
    return envelope("行情暂时没查到，稍后再问我一次。", "template");
  }
}
