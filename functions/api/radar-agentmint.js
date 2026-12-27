// AI 机会雷达 · 币安 AI 钱包打新雷达（Agentic Wallet + Agent ID .ai 生态）
// 只读信息聚合：不碰私钥、不自动签名/交易、不代铸造。
//
// 官方名称与入口（2026-12-27 核验）：
// - 钱包官方名 Binance Agentic Wallet（币安 AI 智能体钱包），身份为
//   Agent ID（xxx.ai），只能在币安 App 内领取（Web3 Wallet → Agent ID）。
// - 官方生态目录：https://web3.binance.com/en/agent-id（Built on Agent ID）
//   官方明示：目录内为第三方项目、仅作展示，不构成币安推荐/背书/投资建议。
// - 官方 FAQ：https://www.binance.com/en/support/faq/detail/3ff00e2d488a41c4aaa4aabb6fc36763
// 这条线与币安 Alpha（积分空投/TGE）不是一回事：这里扫的是「只有持有
// Agent ID（.ai）的 Agentic Wallet 才能参与」的第三方铭文铸造/打新币项目。
//
// 数据源与边界（如实标注，不编项目）：
// 1) X 镜像 RSS（xcopy.uk）已接账号：币安官方 3 个 + Mint 监控 KOL 5 个。
//    严格双门：必须同时命中 Agent 语境（Agentic Wallet/Agent ID/.ai 身份/
//    Binance AI Pro）与动作语境（mint/铸造/铭文/打新/空投/claim），
//    裸 .ai 域名（如 debot.ai）不算。KOL 帖一律「线索·以官方为准」。
// 2) 官方生态目录页可达性探测：只报状态与跳转入口，不解析其 JS 渲染的
//    项目列表（无公开项目 API，解析不到不编）。探测失败标 BLOCKED。
// 成本/限额/总量/截止只做原文正则提取，提取不到为 null（前端显「待核实」），
// 截止只认显式截止词紧邻的日期，价格/规格数字不认作日期。
// 近 7 天窗口、每账号最多 3 条、标题指纹去重、最多 30 条。边缘缓存 5 分钟。

const ACCOUNTS = [
  { handle: "BinanceWallet", name: "Binance Wallet", official: true },
  { handle: "binance", name: "Binance", official: true },
  { handle: "binancezh", name: "币安中文", official: true },
  { handle: "wenxue600", name: "链上达人", kol: true },
  { handle: "ZF_lab", name: "追风Lab", kol: true },
  { handle: "0xXIAOc", name: "小C", kol: true },
  { handle: "yupaopao0", name: "鱼泡泡", kol: true },
  { handle: "KuiGas", name: "丰密", kol: true },
];
const WINDOW_MS = 7 * 86400000;
const CACHE_MS = 5 * 60 * 1000;
const MAX_ITEMS = 30;
const DIRECTORY_URL = "https://web3.binance.com/en/agent-id";

// Agent 语境：裸 .ai 不算，必须是身份/钱包语境
const AGENT_CTX_RE = /agentic\s*wallet|agent\s*id|binance\s*ai\s*pro|ai\s*钱包|智能体钱包|持有[^。.;]{0,16}\.ai|only[^.;]{0,32}\.ai|\.ai\s*(持有|钱包|身份|holder|wallet)/i;
const ACTION_RE = /\bmint\b|minting|铸造|铭文|打新|空投|airdrop|\bclaim\b|领取|free\s*mint|免费铸造/i;
const ENDED_RE = /已结束|铸造结束|mint\s*(ended|closed|sold\s*out)|sold\s*out|售罄|已铸完/i;
const PROMO_RE = /#ad\b|#sponsored|推广合作|商务合作|邀请码|返佣/i;

function stripTags(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ").trim();
}
function tag(block, name) {
  const m = block.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i"));
  return m ? m[1] : "";
}

async function fetchText(url, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs || 10000);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ActNowRadar/1.0)", Accept: "application/rss+xml, text/xml, text/html" },
    });
    if (!r.ok) throw new Error("http " + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}

// ---- 原文提取（提取不到 null，不猜）----
export function extractAgentMintFields(text) {
  const t = String(text || "");
  // 成本：免费/gas only 优先；金额须与 mint/铸造/每张/每份语境紧邻
  let cost = null;
  if (/free\s*mint|免费铸造|免费打|零成本|0\s*成本/i.test(t)) cost = "免费铸造（原文称免费，gas 以链上为准）";
  else if (/只付\s*gas|仅付\s*gas|gas\s*only|成本[^。.;]{0,12}gas/i.test(t)) cost = "只付 gas（原文口径）";
  else {
    const m = t.match(/(?:mint|铸造|每张|每份|单张|一份)[^。.;]{0,20}?(\d+(?:\.\d+)?)\s*(u|usdt|bnb|美元|刀)\b/i)
      || t.match(/(\d+(?:\.\d+)?)\s*(u|usdt|bnb)\s*(?:\/|每|一|per\s+)?\s*(?:张|份|mint)/i);
    if (m) cost = m[1] + " " + m[2].toUpperCase() + "（原文提取，下单前以项目页为准）";
  }
  // 每钱包限额
  let limit = null;
  const lm = t.match(/(?:每个?(?:地址|钱包|号|id|agent)|per\s*(?:wallet|address|id))[^。.;,，]{0,12}?(?:最多|上限|max(?:imum)?)\s*(\d+)(?!\.\d)\s*(?:张|份|个|枚)?/i)
    || t.match(/max(?:imum)?\s*(\d+)(?!\.\d)\s*(?:per|each)\s*(?:wallet|address|id)/i)
    || t.match(/最多(?:打|铸|mint)?\s*(\d+)(?!\.\d)\s*(?:张|份|个|枚)/i);
  if (lm) limit = "每钱包最多 " + lm[1] + "（原文提取）";
  // 总量
  let supply = null;
  const sm = t.match(/(?:总量|总供应|supply|total)[^。.;]{0,12}?(\d[\d,]*)\s*(?:张|份|个|枚|亿|万)?/i);
  if (sm) supply = sm[1] + "（原文提取）";
  // 截止：只认截止词紧邻的显式日期（月日或完整日期），不认价格/规格
  let deadlineText = null;
  const dm = t.match(/(?:截止|结束时间|deadline|ends?)\s*[:：]?\s*(\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s*\d{1,2}:\d{2})?|\d{1,2}月\d{1,2}日(?:\s*\d{1,2}:\d{2})?)/i);
  if (dm) deadlineText = dm[1] + "（原文提取，时区以原文为准）";
  // 合约与项目链接（第三方，未核实）
  const cm = t.match(/\b0x[0-9a-fA-F]{40}\b/);
  const urls = (t.match(/https?:\/\/[^\s"'<>）)]+/g) || [])
    .map((u) => u.replace(/[，。；、]+$/, ""))
    .filter((u) => !/^https?:\/\/(x\.com|twitter\.com|t\.co)\//i.test(u));
  return {
    cost, limit, supply, deadlineText,
    contract: cm ? cm[0] : null,
    projectUrl: urls.length ? urls[0] : null,
  };
}

export function classifyAgentMint(title) {
  const t = String(title || "");
  if (!AGENT_CTX_RE.test(t) || !ACTION_RE.test(t)) return null;
  return { stage: ENDED_RE.test(t) ? "已结束（原文称）" : "进行中线索·待核实" };
}

async function srcXAgentMint(now) {
  const results = await Promise.allSettled(ACCOUNTS.map(async (acc) => {
    const xml = await fetchText("https://xcopy.uk/" + acc.handle + "/rss", 10000);
    const blocks = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    if (!blocks.length) throw new Error(acc.handle + " 镜像无条目");
    return { acc, blocks };
  }));
  const ok = results.filter((r) => r.status === "fulfilled");
  if (!ok.length) throw new Error("X 镜像全部抓取失败");
  const failed = results.map((r, i) => r.status === "rejected" ? ACCOUNTS[i].handle : null).filter(Boolean);
  const items = [];
  for (const r of ok) {
    const { acc, blocks } = r.value;
    let taken = 0;
    for (const b of blocks) {
      if (taken >= 3) break;
      const title = stripTags(tag(b, "title")).replace(/^RT by @\w+:\s*/, "");
      const cls = classifyAgentMint(title);
      if (!cls) continue;
      const ts = Date.parse(tag(b, "pubDate") || "");
      if (!Number.isFinite(ts) || now - ts > WINDOW_MS || ts - now > 3600000) continue;
      const rawLink = stripTags(tag(b, "link")) || stripTags(tag(b, "guid"));
      const sid = (rawLink.match(/status\/(\d+)/) || [])[1];
      if (!sid) continue;
      taken++;
      const ex = extractAgentMintFields(title);
      items.push({
        title: title.slice(0, 200),
        stage: cls.stage,
        publishedAt: ts,
        author: acc.name + " @" + acc.handle,
        official: !!acc.official,
        promo: !acc.official && PROMO_RE.test(title),
        url: "https://x.com/" + acc.handle + "/status/" + sid,
        condition: "持有 Agent ID（.ai）的 Agentic Wallet" + (ex.limit ? " · " + ex.limit : ""),
        cost: ex.cost, supply: ex.supply, deadlineText: ex.deadlineText,
        contract: ex.contract, projectUrl: ex.projectUrl,
        risk: "高危",
        note: acc.official ? "币安官方账号帖，细则以 App/公告为准"
          : "博主线索·第三方项目·以官方为准，不背书",
      });
    }
  }
  // 指纹去重（同标题前 60 字只留最新）
  const seen = new Set();
  const deduped = items.sort((a, b) => b.publishedAt - a.publishedAt).filter((x) => {
    const k = x.title.replace(/\s+/g, "").slice(0, 60).toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k); return true;
  }).slice(0, MAX_ITEMS);
  return {
    items: deduped,
    note: "账号 " + ok.length + "/" + ACCOUNTS.length + " 可达"
      + (failed.length ? "；镜像未抓到：" + failed.join("/") : ""),
  };
}

async function probeDirectory() {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    const r = await fetch(DIRECTORY_URL, {
      signal: ctrl.signal, redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ActNowRadar/1.0)" },
    });
    clearTimeout(t);
    const body = await r.text().catch(() => "");
    if (r.status === 200 && /agent/i.test(body))
      return { state: "ok", note: "官方生态目录可达（项目列表为 JS 渲染、无公开 API，只给跳转入口不解析）" };
    return { state: "blocked", note: "BLOCKED：官方生态目录探测返回 http " + r.status + "，只给官方跳转入口" };
  } catch (e) {
    return { state: "blocked", note: "BLOCKED：官方生态目录探测失败（" + String(e && e.message || e).slice(0, 60) + "），只给官方跳转入口" };
  }
}

export async function collectAgentMint(now) {
  const [xRes, dir] = await Promise.allSettled([srcXAgentMint(now), probeDirectory()]);
  const sources = [];
  let items = [];
  if (xRes.status === "fulfilled") {
    items = xRes.value.items;
    sources.push({ key: "x-agentmint", name: "X 官方/KOL 线索（镜像 RSS）",
      state: items.length ? "ok" : "empty", count: items.length, note: xRes.value.note });
  } else {
    sources.push({ key: "x-agentmint", name: "X 官方/KOL 线索（镜像 RSS）",
      state: "failed", count: 0, note: String(xRes.reason && xRes.reason.message || xRes.reason).slice(0, 80) });
  }
  const d = dir.status === "fulfilled" ? dir.value : { state: "blocked", note: "BLOCKED：目录探测异常" };
  sources.push({ key: "agent-id-directory", name: "币安官方 Agent ID 生态目录",
    state: d.state, count: 0, note: d.note, url: DIRECTORY_URL });
  return {
    ok: true,
    fetchedAt: new Date(now).toISOString(),
    items, sources,
    official: {
      walletName: "Binance Agentic Wallet（币安 AI 智能体钱包）",
      identity: "Agent ID（xxx.ai）",
      directoryUrl: DIRECTORY_URL,
      faqUrl: "https://www.binance.com/en/support/faq/detail/3ff00e2d488a41c4aaa4aabb6fc36763",
      aiProUrl: "https://ai.binance.com/",
      claimPath: "币安 App → Web3 Wallet → Agent ID（只能在 App 内领取）",
    },
    note: "与币安 Alpha 不是一回事：这里是 Agentic Wallet + Agent ID（.ai）生态的第三方铭文铸造/打新币线索。"
      + "官方目录明示第三方项目仅作展示、不构成币安推荐或背书。无官方公开项目 API，"
      + "本页为 X 线索聚合，漏报不等于没有项目；参与前核官方目录与项目合约，"
      + "本站不碰私钥、不自动签名/交易。",
  };
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const cacheKey = new Request(url.origin + "/api/radar-agentmint");
  let cache = null;
  try { cache = caches.default; } catch (e) { /* 本地测试无 Cache API */ }
  if (cache && !url.searchParams.has("fresh")) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }
  let payload;
  try {
    payload = await collectAgentMint(Date.now());
  } catch (e) {
    payload = { ok: false, fetchedAt: new Date().toISOString(), items: [], sources: [],
      error: "AI 钱包打新扫描失败：" + String(e && e.message || e).slice(0, 80) };
  }
  const res = new Response(JSON.stringify(payload), {
    headers: { "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=" + Math.floor(CACHE_MS / 1000) },
  });
  if (cache && payload.ok) context.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
