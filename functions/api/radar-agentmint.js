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
//    项目列表（无公开项目 API，解析不到不编）。探测返回 202（疑似反爬/
//    挑战页）或失败一律标 BLOCKED/受限并明示，不等于没有项目。
// 3) 币安官方公告公开接口：同双门过滤 Agent 语境+mint 动作补官方 mint
//    线索，并扫 hackathon/黑客松公告（如 Agent ID Hackathon）进黑客松区。
// 4) Devpost 公开 JSON（devpost.com/api/hackathons，2026-12-28 实测可达：
//    open+online 共 37 条）：只取 open/upcoming 且 AI/Web3 相关主题的
//    黑客松，单独放 hackathons 数组，不与 mint 线索混排；抓不到标受限。
// 不接 AlphaCoinLab：那是币安 Alpha 积分空投聚合，与 Agent ID 铸造是
// 两回事，混进来会误导，明确不合并。
// 成本分档：免费铸造/只付 gas 标「免费·0撸优先」排最前；付费铸造标
// 「需付费·0撸不参与」只展示排最后；成本提取不到标待核实排中间。
// 源健康汇总：顶层 restricted/reachable/health 明示各源可达情况，
// items=0 时 emptyReason 明说源受限、非无项目，并给 fallback 官方入口。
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
const CMS_URL = "https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=50";
// Devpost 公开 JSON（其站内列表页同款接口，2026-12-28 实测 200、open+online 37 条）
const DEVPOST_URL = "https://devpost.com/api/hackathons?status%5B%5D=open&challenge_type%5B%5D=online";
const ANNOUNCEMENT_MINT_WINDOW_MS = 30 * 86400000;
const ANNOUNCEMENT_HACKATHON_WINDOW_MS = 120 * 86400000;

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

// 成本分档（0撸口径）：free 免费/只付gas 优先展示；paid 需付费只展示、
// 0撸不参与排最后；unknown 成本待核实。只看原文提取结果，不猜价格。
export function classifyMintCost(cost, title) {
  const t = String(cost || "") + " " + String(title || "");
  if (/免费|free\s*mint|零成本|0\s*成本|只付\s*gas|gas\s*only/i.test(t))
    return { costType: "free", costLabel: "免费铸造·0撸优先", zeroCostEligible: true,
      participationLabel: "免费优先（gas 以链上为准）" };
  if (/需付费|付费铸造|收费|mint\s*(price|fee)|铸造价|售价/i.test(t) ||
      /\d+(?:\.\d+)?\s*(u|usdt|bnb|美元|刀)\b/i.test(String(cost || "")))
    return { costType: "paid", costLabel: "需付费·0撸不参与", zeroCostEligible: false,
      participationLabel: "需付费·0撸不参与（只展示）" };
  return { costType: "unknown", costLabel: "成本待核实", zeroCostEligible: null,
    participationLabel: "成本待核实·确认免费再参与" };
}
const COST_RANK = { free: 0, unknown: 1, paid: 2 };
export function sortMintItems(items) {
  return [...items].sort((a, b) =>
    (COST_RANK[a.costType] != null ? COST_RANK[a.costType] : 1) -
      (COST_RANK[b.costType] != null ? COST_RANK[b.costType] : 1) ||
    (b.publishedAt || 0) - (a.publishedAt || 0));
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
        cost: ex.cost, ...classifyMintCost(ex.cost, title),
        kind: "mint", sourceKey: "x-agentmint",
        supply: ex.supply, deadlineText: ex.deadlineText,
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
    reachableAccounts: ok.length,
    totalAccounts: ACCOUNTS.length,
    failedAccounts: failed,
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
      return { state: "ok", httpStatus: 200, reachable: true, restricted: false,
        note: "官方生态目录可达（项目列表为 JS 渲染、无公开 API，只给跳转入口不解析）" };
    return { state: "blocked", httpStatus: r.status, reachable: false, restricted: true,
      note: "BLOCKED/受限：官方生态目录探测返回 http " + r.status
        + (r.status === 202 ? "（202 疑似反爬/挑战页，项目列表不可解析）" : "")
        + "，只给官方跳转入口；目录受限不等于没有项目" };
  } catch (e) {
    return { state: "blocked", httpStatus: null, reachable: false, restricted: true,
      note: "BLOCKED/受限：官方生态目录探测失败（" + String(e && e.message || e).slice(0, 60) + "），只给官方跳转入口；目录受限不等于没有项目" };
  }
}


async function fetchJson(url, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs || 10000);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
        Accept: "application/json" },
    });
    if (!r.ok) throw new Error("http " + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

function officialAnnouncementLink(code) {
  if (!/^[a-z0-9]+$/i.test(String(code || ""))) return null;
  const u = new URL("https://www.binance.com/en/support/announcement/detail/" + code);
  return u.hostname === "www.binance.com" ? u.href : null;
}

// 币安公告目录：mint 线索须过同款双门（Agent 语境+动作），黑客松认
// hackathon/黑客松标题。窗口：mint 近 30 天、黑客松近 120 天（公告稀疏）。
export function parseBinanceAnnouncements(payload, now) {
  const mintItems = [], hackathons = [];
  const seen = new Set();
  let scanned = 0;
  for (const cat of (payload && payload.data && payload.data.catalogs) || []) {
    for (const a of cat.articles || []) {
      if (!a || !a.title || seen.has(a.code)) continue;
      seen.add(a.code);
      scanned++;
      const publishedAt = Number(a.releaseDate) || null;
      const url = officialAnnouncementLink(a.code);
      if (!publishedAt || !url || publishedAt - now > 3600000) continue;
      const cls = classifyAgentMint(a.title);
      if (cls && now - publishedAt <= ANNOUNCEMENT_MINT_WINDOW_MS) {
        const ex = extractAgentMintFields(a.title);
        mintItems.push({
          title: a.title.slice(0, 200), stage: cls.stage, publishedAt,
          author: "Binance 官方公告", official: true, promo: false, url,
          condition: "持有 Agent ID（.ai）的 Agentic Wallet" + (ex.limit ? " · " + ex.limit : ""),
          cost: ex.cost, ...classifyMintCost(ex.cost, a.title),
          kind: "mint", sourceKey: "binance-announcements",
          supply: ex.supply, deadlineText: ex.deadlineText,
          contract: ex.contract, projectUrl: ex.projectUrl,
          risk: "高危", note: "币安官方公告条目，细则以公告原文/App 为准",
        });
      }
      if (/hackathon|黑客松/i.test(a.title) && now - publishedAt <= ANNOUNCEMENT_HACKATHON_WINDOW_MS) {
        const prize = a.title.match(/([\d,]+(?:\.\d+)?)\s*(USDC|USDT|USD|美元)/i);
        hackathons.push({
          kind: "hackathon", title: a.title.slice(0, 200),
          organization: "Binance（官方公告）", official: true, url,
          openState: "unknown", stage: "公告已发布·窗口待核实",
          publishedAt, submissionPeriod: null, timeLeft: null,
          prizeAmountUsd: null,
          prizeText: prize ? prize[1] + " " + prize[2].toUpperCase() + "（标题提取）" : null,
          themes: [], registrationsCount: null, inviteOnly: null,
          costType: "unknown", costLabel: "报名费待核实",
          zeroCostEligible: null,
          participationLabel: "报名费/窗口以官方公告为准",
          sourceKey: "binance-announcements",
          note: "币安官方黑客松公告，提交期与资格以公告原文为准",
        });
      }
    }
  }
  return { mintItems, hackathons, scanned };
}

// Devpost 公开 JSON 解析：只留 open/upcoming + agent/agentic/BNB/Binance 相关，奖金字段是
// HTML（$<span data-currency-value>10,000</span>）须正则提取，提取不到 null。
// 严格过滤：只留 agent/agentic/BNB/Binance 相关，Twilio/Code for Humanity 等无关 Devpost 不凑数
const DEVPOST_RELEVANT_RE = /\bagentic?\b|binance|\bbnb\b/i;
export function parseDevpostHackathons(payload) {
  const list = (payload && payload.hackathons) || [];
  const out = [];
  for (const h of list) {
    if (!h || !h.title) continue;
    if (h.open_state !== "open" && h.open_state !== "upcoming") continue;
    const themes = (h.themes || []).map((t) => t && t.name).filter(Boolean);
    if (!DEVPOST_RELEVANT_RE.test(h.title + " " + (h.organization_name || "") + " " + themes.join(" "))) continue;
    let url = null;
    try {
      const u = new URL(h.url);
      if (u.hostname === "devpost.com" || u.hostname.endsWith(".devpost.com")) url = u.href;
    } catch (e) { url = null; }
    if (!url) continue;
    const prizeM = String(h.prize_amount || "").match(/data-currency-value>([\d,]+)/);
    out.push({
      kind: "hackathon", title: String(h.title).slice(0, 200),
      organization: h.organization_name || null, official: false, url,
      openState: h.open_state,
      stage: h.open_state === "open" ? "进行中（Devpost 标注 open）" : "即将开始（Devpost 标注 upcoming）",
      publishedAt: null,
      submissionPeriod: h.submission_period_dates || null,
      timeLeft: h.time_left_to_submission || null,
      prizeAmountUsd: prizeM ? Number(prizeM[1].replace(/,/g, "")) : null,
      prizeText: prizeM ? "$" + prizeM[1] + "（Devpost 标注）" : null,
      themes,
      registrationsCount: Number.isFinite(h.registrations_count) ? h.registrations_count : null,
      inviteOnly: typeof h.invite_only === "boolean" ? h.invite_only : null,
      costType: "unknown", costLabel: "报名费待核实",
      zeroCostEligible: null,
      participationLabel: "报名费/资格以 Devpost 活动页为准",
      sourceKey: "devpost-hackathons",
      note: "Devpost 公开列表第三方黑客松，非币安官方活动，不背书",
    });
  }
  return { hackathons: out.slice(0, 9), scanned: list.length,
    totalCount: payload && payload.meta && Number(payload.meta.total_count) || null };
}

// 源健康汇总：任一源受限/失败/部分可达即 restricted，reachable 给人话汇总。
export function buildAgentMintHealth(sources, mintCount) {
  const byKey = Object.fromEntries(sources.map((s) => [s.key, s]));
  const x = byKey["x-agentmint"] || {};
  const reachable = {
    xAccounts: (x.reachableAccounts != null ? x.reachableAccounts : 0) + "/" +
      (x.totalAccounts != null ? x.totalAccounts : ACCOUNTS.length),
    xReachableAccounts: x.reachableAccounts != null ? x.reachableAccounts : 0,
    xTotalAccounts: x.totalAccounts != null ? x.totalAccounts : ACCOUNTS.length,
    directory: !!(byKey["agent-id-directory"] && byKey["agent-id-directory"].reachable),
    binanceAnnouncements: !!(byKey["binance-announcements"] && byKey["binance-announcements"].reachable),
    devpostHackathons: !!(byKey["devpost-hackathons"] && byKey["devpost-hackathons"].reachable),
  };
  const restricted = sources.some((s) => s.restricted || s.state === "blocked" || s.state === "failed");
  const summary = "X 镜像 " + reachable.xAccounts + " 可达；官方目录" +
    (reachable.directory ? "可达" : "受限（202/探测失败）") + "；币安公告" +
    (reachable.binanceAnnouncements ? "可达" : "不可达") + "；Devpost 黑客松" +
    (reachable.devpostHackathons ? "可达" : "不可达");
  return {
    restricted, reachable, summary,
    emptyReason: mintCount ? null
      : "源受限：本轮 mint 线索 0 条是覆盖受限（" + summary +
        "），不是确认无项目；请去 fallback 官方生态目录/App 核对。",
  };
}


// ---- AgentIDHub 形式：项目目录字段（信息等级与机会等级分开）----
// 信息等级 infoGrade：S=一手官方/链上合约已核实；A=项目方官网/X原帖已核；
// B=二手线索待核实；C=无源传闻只记录、不进免费可打。
// 机会等级 opportunityGrade：A可执行/B观察/C只记录，与信息等级是两根轴，
// 不合成总分。当前源里只有币安官方公告/官方X算一手已核；KOL/镜像一律 B；
// 疑似推广无一手源降 C。合约仅原文提取、未上链核验，不凭合约升 S。
export function decorateAgentMintItem(it, now) {
  const t = String(it.title || "");
  const ended = /已结束/.test(it.stage || "");
  let deadlineAt = null;
  const dm = String(it.deadlineText || "").match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (dm) deadlineAt = Date.UTC(+dm[1], +dm[2] - 1, +dm[3], +(dm[4] || 23), +(dm[5] || 59));
  const expired = deadlineAt != null && deadlineAt < now;
  const chain = /\b(bnb chain|bsc|bnb smart chain)\b|币安智能链/i.test(t) ? "BNB Chain"
    : /\bethereum\b|以太坊/i.test(t) ? "Ethereum"
    : /\bsolana\b/i.test(t) ? "Solana" : "链待核实（Agent ID 生态多为 BNB Chain，未核不写死）";
  let infoGrade, infoBasis, sourceTier;
  if (it.sourceKey === "binance-announcements" && it.official) {
    infoGrade = "S"; sourceTier = "一手·币安官方公告";
    infoBasis = "币安官方公告目录原文；细则以公告/App 为准";
  } else if (it.official) {
    infoGrade = "S"; sourceTier = "一手·币安官方 X 原帖";
    infoBasis = "币安官方账号原帖（镜像抓取，链接回 X 原帖核对）";
  } else if (it.promo) {
    infoGrade = "C"; sourceTier = "无源/疑似推广·只记录";
    infoBasis = "疑似推广且无一手官方源，只记录不进免费可打";
  } else {
    infoGrade = "B"; sourceTier = "二手线索·待核实";
    infoBasis = "KOL/镜像线索，未回项目方官网/X原帖/链上合约核实";
  }
  const free = it.costType === "free";
  const paid = it.costType === "paid";
  let participation, opportunityGrade;
  if (ended || expired) { participation = "不可参与"; opportunityGrade = "C"; }
  else if (paid) { participation = "不可参与"; opportunityGrade = "C"; }
  else if (free && (infoGrade === "S" || infoGrade === "A")) { participation = "可参与"; opportunityGrade = "A"; }
  else if (free || it.costType === "unknown") { participation = "有条件参与"; opportunityGrade = "B"; }
  else { participation = "有条件参与"; opportunityGrade = "B"; }
  return {
    ...it,
    chain, deadlineAt, expired,
    deadlineLabel: expired ? "已过期·自动撤下免费可打"
      : deadlineAt ? "截止 " + new Date(deadlineAt).toISOString().slice(0, 16).replace("T", " ") + " UTC"
      : (it.deadlineText || "无明确截止 / 未核实"),
    needsAgentId: true,
    infoGrade, infoBasis, sourceTier,
    opportunityGrade,
    credibility: infoGrade === "S" ? "一手已核" : infoGrade === "A" ? "项目方已核" : infoGrade === "B" ? "二手待核实" : "无源传闻",
    participation,
    freeMintOpen: !!(free && !ended && !expired && participation === "可参与" && infoGrade !== "C"),
    verifyState: infoGrade === "S" ? "一手源已核，成本/截止以原文与链上为准"
      : "待一手核实：回官方目录/项目方官网/X原帖/合约核对后再参与",
  };
}

export async function collectAgentMint(now) {
  const [xRes, dir, annRes, devRes] = await Promise.allSettled([
    srcXAgentMint(now), probeDirectory(),
    fetchJson(CMS_URL, 10000).then((payload) => parseBinanceAnnouncements(payload, now)),
    fetchJson(DEVPOST_URL, 10000).then((payload) => parseDevpostHackathons(payload)),
  ]);
  const sources = [];
  let xItems = [], annMint = [], hackathons = [];

  if (xRes.status === "fulfilled") {
    xItems = xRes.value.items;
    const partial = xRes.value.reachableAccounts < xRes.value.totalAccounts;
    sources.push({ key: "x-agentmint", name: "X 官方/KOL 线索（镜像 RSS）",
      state: xItems.length ? "ok" : "empty", count: xItems.length,
      reachable: xRes.value.reachableAccounts > 0, restricted: partial,
      reachableAccounts: xRes.value.reachableAccounts,
      totalAccounts: xRes.value.totalAccounts,
      failedAccounts: xRes.value.failedAccounts,
      note: xRes.value.note + (partial ? "；镜像部分受限，覆盖不全" : "") });
  } else {
    sources.push({ key: "x-agentmint", name: "X 官方/KOL 线索（镜像 RSS）",
      state: "failed", count: 0, reachable: false, restricted: true,
      reachableAccounts: 0, totalAccounts: ACCOUNTS.length,
      failedAccounts: ACCOUNTS.map((a) => a.handle),
      note: String(xRes.reason && xRes.reason.message || xRes.reason).slice(0, 80) });
  }

  if (annRes.status === "fulfilled") {
    annMint = annRes.value.mintItems;
    hackathons.push(...annRes.value.hackathons);
    sources.push({ key: "binance-announcements", name: "币安官方公告（mint/黑客松）",
      state: annMint.length || annRes.value.hackathons.length ? "ok" : "empty",
      count: annMint.length, hackathonCount: annRes.value.hackathons.length,
      scanned: annRes.value.scanned, reachable: true, restricted: false,
      note: "公告目录可达：扫 " + annRes.value.scanned + " 条，mint 双门命中 " +
        annMint.length + "、黑客松 " + annRes.value.hackathons.length +
        "；Agent ID mint 多为第三方发布、不进公告目录，0 命中不等于无项目" });
  } else {
    sources.push({ key: "binance-announcements", name: "币安官方公告（mint/黑客松）",
      state: "failed", count: 0, hackathonCount: 0, reachable: false, restricted: true,
      note: "币安公告接口失败：" + String(annRes.reason && annRes.reason.message || annRes.reason).slice(0, 80) });
  }

  if (devRes.status === "fulfilled") {
    hackathons.push(...devRes.value.hackathons);
    sources.push({ key: "devpost-hackathons", name: "Devpost 黑客松公开列表",
      state: devRes.value.hackathons.length ? "ok" : "empty",
      count: devRes.value.hackathons.length, scanned: devRes.value.scanned,
      totalCount: devRes.value.totalCount, reachable: true, restricted: false,
      note: "Devpost 公开 JSON 可达：open+online 共 " +
        (devRes.value.totalCount != null ? devRes.value.totalCount : "未知") +
        " 条，本页扫 " + devRes.value.scanned + " 条、AI/Web3 相关留 " +
        devRes.value.hackathons.length + " 条进黑客松区（与 mint 分开）" });
  } else {
    sources.push({ key: "devpost-hackathons", name: "Devpost 黑客松公开列表",
      state: "failed", count: 0, reachable: false, restricted: true,
      note: "Devpost 公开源不可达/受限：" +
        String(devRes.reason && devRes.reason.message || devRes.reason).slice(0, 80) +
        "；黑客松区本轮只剩币安公告源" });
  }

  const d = dir.status === "fulfilled" ? dir.value
    : { state: "blocked", httpStatus: null, reachable: false, restricted: true,
        note: "BLOCKED/受限：目录探测异常，只给官方跳转入口；目录受限不等于没有项目" };
  sources.push({ key: "agent-id-directory", name: "币安官方 Agent ID 生态目录",
    state: d.state, count: 0, httpStatus: d.httpStatus != null ? d.httpStatus : null,
    reachable: !!d.reachable, restricted: !!d.restricted,
    note: d.note, url: DIRECTORY_URL });

  // mint 合并去重（标题指纹），免费优先、付费最后（只展示）
  const seen = new Set();
  const items = sortMintItems([...xItems, ...annMint].map((x) => decorateAgentMintItem(x, now)).filter((x) => !x.expired).filter((x) => {
    const k = x.title.replace(/\s+/g, "").slice(0, 60).toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k); return true;
  })).slice(0, MAX_ITEMS);
  // 黑客松单独成区去重，官方公告在前
  const seenHack = new Set();
  hackathons = hackathons.filter((h) => {
    const k = h.title.replace(/\s+/g, "").slice(0, 60).toLowerCase();
    if (seenHack.has(k)) return false;
    seenHack.add(k); return true;
  }).slice(0, 12);

  const health = buildAgentMintHealth(sources, items.length);
  const official = {
    walletName: "Binance Agentic Wallet（币安 AI 智能体钱包）",
    identity: "Agent ID（xxx.ai）",
    directoryUrl: DIRECTORY_URL,
    faqUrl: "https://www.binance.com/en/support/faq/detail/3ff00e2d488a41c4aaa4aabb6fc36763",
    aiProUrl: "https://ai.binance.com/",
    claimPath: "币安 App → Web3 Wallet → Agent ID（只能在 App 内领取）",
  };
  return {
    ok: true,
    fetchedAt: new Date(now).toISOString(),
    restricted: health.restricted,
    reachable: health.reachable,
    health,
    emptyReason: health.emptyReason,
    counts: {
      total: items.length,
      free: items.filter((i) => i.costType === "free").length,
      paid: items.filter((i) => i.costType === "paid").length,
      unknownCost: items.filter((i) => i.costType === "unknown").length,
      hackathons: hackathons.length,
      freeOpen: items.filter((i) => i.freeMintOpen).length,
      infoS: items.filter((i) => i.infoGrade === "S").length,
      infoA: items.filter((i) => i.infoGrade === "A").length,
      infoB: items.filter((i) => i.infoGrade === "B").length,
      infoC: items.filter((i) => i.infoGrade === "C").length,
    },
    items, hackathons, sources, official,
    fallback: {
      ...official,
      note: "源受限时去官方生态目录与币安 App（Web3 Wallet → Agent ID）核对项目；"
        + "站外「代领 Agent ID/代铸造」一律按诈骗处理。",
    },
    note: "与币安 Alpha 不是一回事：这里是 Agentic Wallet + Agent ID（.ai）生态的第三方铭文铸造/打新币线索，"
      + "未合并 AlphaCoinLab（Alpha 积分空投聚合）。官方目录明示第三方项目仅作展示、不构成币安推荐或背书。"
      + "源健康：" + health.summary + "。"
      + (items.length ? "" : "本轮 mint 0 条是源受限、非确认无项目，见 emptyReason 与 fallback 官方入口。")
      + "免费铸造优先展示，付费铸造标「需付费·0撸不参与」只展示排最后；黑客松在 hackathons 区单独列、报名费待核实。"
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
    payload = { ok: false, fetchedAt: new Date().toISOString(), items: [], hackathons: [],
      sources: [], restricted: true,
      reachable: { xAccounts: "0/" + ACCOUNTS.length, directory: false,
        binanceAnnouncements: false, devpostHackathons: false },
      emptyReason: "源受限：扫描失败，本轮 0 条不等于没有项目，去官方生态目录/App 核对。",
      fallback: { directoryUrl: DIRECTORY_URL,
        faqUrl: "https://www.binance.com/en/support/faq/detail/3ff00e2d488a41c4aaa4aabb6fc36763",
        aiProUrl: "https://ai.binance.com/",
        claimPath: "币安 App → Web3 Wallet → Agent ID（只能在 App 内领取）" },
      error: "AI 钱包打新扫描失败：" + String(e && e.message || e).slice(0, 80) };
  }
  const res = new Response(JSON.stringify(payload), {
    headers: { "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=" + Math.floor(CACHE_MS / 1000) },
  });
  if (cache && payload.ok) context.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
