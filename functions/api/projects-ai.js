// 项目记录 · AI 分析 + Keenable 检索核实
// 两种模式：
//   1) 核实模式（默认）：输入项目名/链/赛道/链接/备注 → 只补 startDate / endDate / caution / sources
//   2) 一键生成（mode:"generate"）：输入一段大白话项目描述 → 标准化字段 + 补步骤 + 查漏 + 日期/注意事项核实
//   3) 资格/时间查询（mode:"eligibility"）：检索官方来源提取资格公布/铸造时间与状态，查不到明确日期标官方未公布
// 流程：Keenable 搜索（与站点百科/线索相同的检索配置，有 KEENABLE_API_KEY 走 keyed，否则走 public）
//       → 合并去重检索资料 → DashScope 分析（只依据资料；查不到日期留空不编造）
//       → 服务端校验日期是否在资料/用户原文出现、注意事项是否对应资料编号
// 密钥只读 Cloudflare Pages 环境变量 KEENABLE_API_KEY / DASHSCOPE_API_KEY，绝不写进代码或响应。

const MAX_EVIDENCE = 9;
const MAX_GEN_EVIDENCE = 10;
const TOTAL_BUDGET_MS = 32000;

const SECTORS = ["L1 / L2", "DeFi", "DePIN", "证券", "电商", "娱乐", "AI", "游戏", "社交", "基础设施", "预测市场", "空投任务", "测试网", "交易所活动", "其他"];
const STATUS_KEYS = ["watch", "interact", "farm", "snapshot", "tge", "claimed", "ended", "dropped"];
const PRIORITY_KEYS = ["S", "A", "B", "C"];

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function clean(v, max) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max || 200);
}

function toNum(v, maxVal, allowAbs) {
  if (v === null || v === undefined || v === "") return null;
  let n;
  if (typeof v === "number") n = v;
  else n = parseFloat(String(v).replace(/[,$￥¥\s]/g, ""));
  if (!isFinite(n)) return null;
  if (allowAbs && n < 0) n = Math.abs(n);
  if (n < 0 || n > (maxVal || 1e9)) return null;
  return Math.round(n * 100) / 100;
}

function safeUrl(raw) {
  const s = String(raw || "").trim();
  if (!/^https?:\/\//i.test(s)) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    const h = u.hostname.toLowerCase();
    if (/(^|\.)(localhost|local|internal)$/.test(h) || h === "0.0.0.0" || h === "::1" || h === "[::1]") return "";
    if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return "";
    return u.href.slice(0, 400);
  } catch (e) { return ""; }
}

function isValidDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ""))) return false;
  const parts = String(s).split("-").map(Number);
  const y = parts[0], m = parts[1], d = parts[2];
  if (y < 2000 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function todayCst() {
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return now.getUTCFullYear() + "-" + p(now.getUTCMonth() + 1) + "-" + p(now.getUTCDate());
}

function pad2(n) { return String(n).padStart(2, "0"); }

/* 日期是否在证据正文中逐字出现（只认完整年月日，支持中文和英文月份写法） */
function dateInText(dateStr, text) {
  const parts = dateStr.split("-").map(Number);
  const y = parts[0], m = parts[1], d = parts[2];
  const mm = pad2(m), dd = pad2(d);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const monFull = months[m - 1] || "";
  const monShort = monFull.slice(0, 3);
  const variants = [
    y + "-" + mm + "-" + dd, y + "/" + mm + "/" + dd, y + "." + mm + "." + dd,
    y + "年" + m + "月" + d + "日", y + "年" + mm + "月" + dd + "日",
    y + "年" + m + "月" + d + "号", y + "年 " + m + " 月 " + d + " 日",
    monFull + " " + d + ", " + y, monShort + " " + d + ", " + y,
    monFull + " " + dd + ", " + y, monShort + " " + dd + ", " + y,
    d + " " + monFull + " " + y, d + " " + monShort + " " + y,
    dd + " " + monFull + " " + y, dd + " " + monShort + " " + y,
    monFull + " " + d + " " + y, monShort + " " + d + " " + y,
  ];
  const hay = String(text || "");
  for (let i = 0; i < variants.length; i++) {
    if (hay.indexOf(variants[i]) >= 0) return true;
    const lowerVar = variants[i].toLowerCase();
    if (lowerVar !== variants[i] && hay.toLowerCase().indexOf(lowerVar) >= 0) return true;
  }
  return false;
}

/* 用户自己写的中文月日（可省略年份），如 12月23日 / 12-23 / 12/23 */
function dateInUserText(dateStr, text) {
  if (!isValidDate(dateStr)) return false;
  const hay = String(text || "");
  if (dateInText(dateStr, hay)) return true;
  const parts = dateStr.split("-").map(Number);
  const m = parts[1], d = parts[2], mm = pad2(m), dd = pad2(d);
  const variants = [
    m + "月" + d + "日", m + "月" + d + "号", mm + "月" + dd + "日", mm + "月" + dd + "号",
    m + "月" + dd + "日", mm + "月" + d + "日",
    m + "-" + d, mm + "-" + dd, m + "/" + d, mm + "/" + dd, m + "." + d, mm + "." + dd,
  ];
  for (let i = 0; i < variants.length; i++) if (hay.indexOf(variants[i]) >= 0) return true;
  return false;
}

async function fetchTimed(url, opts, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(500, timeoutMs));
  try {
    return await fetch(url, Object.assign({}, opts || {}, { signal: ctrl.signal, redirect: "follow" }));
  } finally { clearTimeout(timer); }
}

/* Keenable 搜索：与站点 glossary.js / keenable-clues.js 使用同一检索配置 */
async function keenableSearch(query, env, deadline) {
  const remain = deadline - Date.now();
  if (remain < 1200) return [];
  const key = String((env && env.KEENABLE_API_KEY) || "").trim();
  const endpoint = key ? "https://api.keenable.ai/v1/search" : "https://api.keenable.ai/v1/search/public";
  const headers = { "content-type": "application/json", "x-keenable-title": "ActNow Projects" };
  if (key) { headers.authorization = "Bearer " + key; headers["x-api-key"] = key; }
  try {
    const r = await fetchTimed(endpoint, {
      method: "POST",
      headers: headers,
      body: JSON.stringify({ query: query, max_results: 8, snippet_max_length: 700, mode: "realtime" }),
    }, Math.min(9000, remain - 500));
    if (!r.ok) return [];
    const data = await r.json().catch(() => null);
    const arr = Array.isArray(data && data.results) ? data.results : [];
    return arr.map((x) => ({
      title: clean(x && x.title, 140),
      url: safeUrl(x && x.url),
      snippet: clean(x && x.snippet, 700),
      source: "keenable",
    })).filter((x) => x.title && x.url && x.snippet.length >= 12);
  } catch (e) { return []; }
}

function dedupeResults(list) {
  const out = [], seen = {};
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    if (!x || !x.url) continue;
    const key = x.url.toLowerCase().replace(/[?#].*$/, "").replace(/\/$/, "");
    if (seen[key]) continue;
    seen[key] = 1;
    out.push(x);
  }
  return out;
}

function collectKeenableEvidence(project, env, deadline) {
  const name = project.name;
  const base = [name, project.chain, project.sector].filter(Boolean).join(" ");
  let host = "";
  try { if (project.url) host = new URL(project.url).hostname.replace(/^www\./, ""); } catch (e) { host = ""; }
  const officialHint = host ? " site:" + host : "";
  const queries = [
    base + officialHint + " 官方公告 开始时间 截止时间 时间线 上线 空投 规则 风险",
    name + " official announcement start date deadline timeline launch token airdrop common mistakes risks",
    base + " 交互教程 参与步骤 避坑 注意事项 常见错误 截止时间",
  ];
  return Promise.all(queries.map((q) => keenableSearch(q, env, deadline).catch(() => []))).then((settled) => {
    let merged = dedupeResults([].concat.apply([], settled));
    // 官网/项目自填链接优先
    if (project.url) {
      const i = merged.findIndex((x) => x.url === project.url);
      if (i > 0) merged = [merged[i]].concat(merged.slice(0, i), merged.slice(i + 1));
      else if (i < 0) merged.unshift({ title: name + " 官网/项目页", url: project.url, snippet: "", source: "project" });
    }
    // 优先保留有摘要的，最多 MAX_EVIDENCE 条
    const rich = merged.filter((x) => x.snippet && x.snippet.length >= 12);
    const rest = merged.filter((x) => !rich.includes(x));
    return rich.concat(rest).slice(0, MAX_EVIDENCE);
  });
}

/* 给一键生成的检索结果排个相关度：中文二元组 + 英文/数字词，标题命中权重更高 */
function textGrams(text) {
  const s = String(text || "").toLowerCase();
  const out = new Set();
  const words = s.match(/[a-z0-9]{2,}/g) || [];
  words.forEach((w) => out.add(w));
  const chunks = s.replace(/[^\u4e00-\u9fff]+/g, " ").split(/\s+/).filter(Boolean);
  const stop = new Set(["项目", "活动", "怎么", "多少", "我的", "可以", "这个", "那个", "一下", "然后", "或者", "就是", "已经", "完成", "投入", "磨损", "得到", "还有", "帮忙", "帮我", "一个", "做了", "做完", "里面", "记录", "一键", "生成", "录入", "规则", "什么"]);
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    if (c.length < 2) continue;
    for (let j = 0; j < c.length - 1; j++) {
      const g = c.slice(j, j + 2);
      if (!stop.has(g)) out.add(g);
    }
  }
  return Array.from(out).slice(0, 180);
}

function rankByRelevance(text, list) {
  const grams = textGrams(text);
  const scored = list.map((x, i) => {
    const title = String(x.title || "").toLowerCase();
    const body = String(x.snippet || "").toLowerCase();
    let score = 0;
    for (let j = 0; j < grams.length; j++) {
      const g = grams[j];
      if (title.indexOf(g) >= 0) score += 2;
      else if (body.indexOf(g) >= 0) score += 1;
    }
    return { x, i, score };
  });
  scored.sort((a, b) => (b.score - a.score) || (a.i - b.i));
  return scored.map((o) => o.x);
}

function collectGenerateEvidence(text, url, env, deadline) {
  const raw = clean(redactForSearch(text), 1200);
  let host = "";
  try { if (url) host = new URL(url).hostname.replace(/^www\./, ""); } catch (e) { host = ""; }
  let third = raw.slice(0, 110) + " 活动规则 奖励 时间线 参与步骤 注意事项";
  if (/币安|binance/i.test(raw) && /券|卡券|奖励中心/.test(raw)) {
    third = "币安 奖励中心 代币券 合约仓位券 任务 规则 有效期 怎么使用 注意事项";
  } else if (/华泰|证券|券商|新客理财|股票/.test(raw)) {
    third = "券商 新客理财 收益凭证 到期 提现 规则 风险 注意事项";
  } else if (/京东|淘宝|天猫|拼多多|电商|购物/.test(raw)) {
    third = "电商 活动 优惠券 红包 使用规则 有效期 退换 注意事项";
  }
  const queries = [
    raw.slice(0, 170) + " 官方公告 活动规则 开始时间 截止时间 奖励 参与步骤",
    raw.slice(0, 120) + " 怎么参加 教程 条件 手续费 磨损 注意事项 常见错误",
    host ? "site:" + host + " " + raw.slice(0, 70) + " 活动 规则 时间 奖励" : third,
  ];
  return Promise.all(queries.map((q) => keenableSearch(q, env, deadline).catch(() => []))).then((settled) => {
    let merged = dedupeResults([].concat.apply([], settled));
    merged = rankByRelevance(raw, merged);
    if (url) {
      const i = merged.findIndex((x) => x.url === url);
      if (i > 0) merged = [merged[i]].concat(merged.slice(0, i), merged.slice(i + 1));
      else if (i < 0) merged.unshift({ title: "你提供的活动链接", url: url, snippet: "", source: "project" });
    }
    const rich = merged.filter((x) => x.snippet && x.snippet.length >= 12);
    const rest = merged.filter((x) => !rich.includes(x));
    return rich.concat(rest).slice(0, MAX_GEN_EVIDENCE);
  });
}

function evidenceText(evidence) {
  if (!evidence || !evidence.length) return "（没有检索到公开资料）";
  return evidence.map((e, i) => "[" + (i + 1) + "] 标题：" + e.title + "\nURL：" + e.url + "\n内容：" + (e.snippet || "（未抓到摘要）")).join("\n\n");
}

function buildPrompt(project, evidence) {
  return [
    "你是项目尽调分析助手。今天是 " + todayCst() + "（UTC+8）。",
    "只根据下面的【检索资料】分析用户的项目，只输出一个 JSON 对象，不要 markdown、不要解释。",
    "用户项目：",
    JSON.stringify({
      name: project.name, chain: project.chain || "", sector: project.sector || "",
      url: project.url || "", note: project.note || "", status: project.status || "",
    }),
    "【检索资料】",
    evidenceText(evidence),
    "任务：",
    "1. startDate：项目/活动的开始日期（首次开放交互、测试网/主网上线、活动开始、规则生效日等），必须是检索资料里明确写出的年月日，格式 YYYY-MM-DD；资料没写就留空字符串。不要把网页/文章发布日期、预计日期、快照日期当成开始日期。",
    "2. endDate：项目/活动的结束日期（交互截止、任务截止、快照截止、领取截止等最关键的截止日），必须是检索资料里明确写出的年月日，格式 YYYY-MM-DD；资料没写就留空字符串。不要把网页/文章发布日期当成结束日期。",
    "   若资料同时出现多个日期：startDate 取项目最早的明确开始/上线日期；endDate 取资料原文明确写为截止/结束/领取窗口结束的日期（活动仍在进行且没有明确结束日则留空）。",
    "3. caution：3–5 条「最容易出错或做错的点」，核心是用户实际操作时容易踩的坑，每条一句话、不超过 60 字、具体可操作。例如：选错网络/链（测试网 vs 主网）、漏绑钱包/地址或填错地址、错过开始或截止时间、误以为已结束的活动还能领、仿冒官网/钓鱼签名、快照时资产没在钱包、质押锁仓期或最低额、女巫判定、Gas 不足、领取期限、时区换算、重复交互、KYC/地区限制。",
    "   【硬性要求】每条必须来自对应编号检索资料原文明确提到的规则、风险、失败案例、官方说明或常见问答；资料没有直接依据就删掉，不要补常见套话、不要编规则、不要编数字。每条必须带 sourceIndex（1 到 " + evidence.length + " 的整数），不允许填 0。",
    "4. startDateSource / endDateSource：该日期出自的资料编号（1 到 " + evidence.length + "）；日期留空时填 0。",
    "输出格式：",
    '{"startDate":"","startDateSource":0,"endDate":"","endDateSource":0,"caution":[{"text":"","sourceIndex":1}]}',
  ].join("\n");
}

function buildGeneratePrompt(text, url, evidence) {
  const n = evidence.length;
  return [
    "你是 ActNow 项目记录的「一键录入」标准化助手。今天是 " + todayCst() + "（UTC+8）。",
    "把用户的粗略描述标准化成一条项目记录，并结合检索资料补全用户没提到的重要步骤、活动时间和注意事项。",
    "只输出一个 JSON 对象，不要 markdown、不要代码块、不要解释。数字不能确定就填 null，不要估算或编造；日期必须能在【检索资料】或【用户描述】原文找到明确年月日，否则留空。",
    "【用户描述】" + clean(text, 3000),
    "【用户给的链接】" + (url || "（没给）"),
    "【检索资料】",
    evidenceText(evidence),
    "字段要求：",
    "1. name：标准项目/活动名（80 字内），具体到能一眼认出（例如“币安奖励中心：交易 10 USDT bStocks 得 1.5 USDC 代币券”“华泰证券新客理财 263 元福利”）；不要只写“币安项目卡券”这种模糊词。",
    "2. platform：平台/渠道（如 币安、华泰证券、京东），没有就空字符串。chain：链/生态（如 Binance、Solana、A股），没有留空。",
    "3. sector：只能从这些里选一个：" + SECTORS.join("、") + "。币安奖励中心/交易所活动选“交易所活动”；券商/股票/新客理财选“证券”。",
    "4. status：从 watch（观望）、interact（已交互）、farm（持续交互）、snapshot（已快照）、tge（已发币）、claimed（已领取）、ended（已了结）、dropped（已放弃）里选。用户说做完了/已完成/已领取/已获得/已卖出入账 → claimed；还没开始/只是计划 → watch；正在做/已参与未领完 → interact 或 farm。",
    "5. completed：true 表示任务已做完；false 表示未完成/仍在做。用户说“做完了/都做完了/已完成/已领取/已到账/已卖”就填 true（即使奖励券还没使用，也算已完成任务）；说“还没做/没做完/未完成”才填 false。priority：S/A/B/C 或 \"\"，通常留空。",
    "6. cost：投入本金 USD，number 或 null。用户说本金/买入/充值多少就填多少；未说或无法确认 USD 换算就 null，不要拿奖励金额当投入。若用户给的金额单位是人民币元（如“5 万”“263 元”），按 1 USD = 7.1 元折算成 USD 填入（保留 2 位小数），并在 note 里保留原币种金额（如“投入5万元、收益263元”）；不要把 5 万元直接填成 50000 USD。",
    "7. wear：磨损成本 USD（手续费、滑点、价差、资金成本、账面小亏等），正数 number 或 null；用户明确说磨损/手续费多少就填；没说不填 0 也不乱算。若用户给的是持仓亏损 -4.10（人民币元），按 7.1 折算成 USD 正数。",
    "8. gain：已实现收益 USD，number 或 null；只有已到账/已落袋/已卖出/已发放且能当现金的才填；“代币券/仓位券/体验金/未领取奖励”不算已实现，填 null（写进 rewardText/rewardUsd）。人民币收益同样按 7.1 折算 USD，原金额写进 rewardText/note。",
    "9. rewardText：奖励明细（保留原币种与含义，如“1.5 USDC 代币券 + 20 USDT 合约仓位券”或“新客理财收益 263 元”），没有就空字符串；保留币种与券类型，不要把仓位券/体验金说成现金。rewardUsd：奖励折算 USD，number 或 null；人民币按 7.1 折算，只有面值明确且不误导时填，混合券无法确定就 null。",
    "10. steps：完整参与步骤数组（3–8 条，每条 40 字内），按先后顺序，补全用户没写但实际要做的关键动作（登录/报名、完成任务、领取、查看券、使用/核销、核对有效期）。具体金额/门槛只能来自用户描述或检索资料，没有依据不要写具体数字。没有检索资料时，只整理用户描述并给“到活动页确认规则”这类不编造事实的通用动作。missingSteps：用户原描述里漏掉/没说的关键步骤数组（0–5 条，每条 40 字内）。",
    "11. startDate / endDate：YYYY-MM-DD 或 \"\"。只能在【检索资料】或【用户描述】原文找到明确日期时填；startDate 取活动开始/最早日期，endDate 取活动截止/结束日期；不要把文章发布日期当活动日期。找不到留空。startDateSource / endDateSource：日期出自哪条检索资料就填 1.." + n + "；只来自用户描述填 0；日期为空填 0。",
    "12. nextDate：未来最关键的截止日（活动截止、领券/核销截止等），YYYY-MM-DD 或 \"\"；已完成的不要放活动截止。event：对应短标签（如“活动截止”“领取截止”“核销截止”），没有空。",
    "13. url：官方活动页/官网/公告链接，只能原样复制【用户给的链接】或【检索资料】里的 URL，没有就空字符串。tags：0–5 个短标签数组（如 [\"币安\",\"卡券\",\"代币券\"]），不要带 #。",
    "14. note：一句话要点（60 字内）：玩法条件 + 本金占用/磨损 + 奖励形态；只能基于用户描述或检索资料，不编造。",
    "15. caution：3–5 条「最容易出错或做错的点」数组，每条 {\"text\":\"...\",\"sourceIndex\":编号}。每条必须来自对应编号检索资料原文明确提到的规则、风险、说明或可直接推出的限制；没有依据就不要写，宁可为空数组。每条不超过 60 字，sourceIndex 必须是 1.." + n + " 的整数。特别检查：券有效期、券类型限制（仓位券/体验金不能直接提现）、是否需要报名、最低门槛/持有期、提现/赎回限制、手续费/磨损、时区、名额/地区/KYC 等。",
    "16. accountEmail / accountX / accountWallet / accountPhone：用户这次做项目绑定/使用的账号标识，只能原样抄【用户描述】里出现的，中间带 ** 的脱敏写法（如 2233****77@qq.com、0x1234****abcd、188****7361）必须一字不改保留，不要补全被遮住的部分、不要猜。accountX 写 @handle 形式。描述只说绑了没写具体账号就填“已绑定（账号未写明）”，明确说没绑/未绑定就填“未绑定”，完全没提就填空字符串。密码、私钥、助记词、验证码绝不写入任何字段。",
    "17. doneSummary：完成方式摘要（120 字内），说清用户是怎么做完的：发了 X 帖子/转发/关注/加社群/提交表单/铸造/领取等实际动作，加上绑定了钱包/邮箱/X、绑没绑手机号。只能写用户描述明确提到的，没提到的不要编；描述没写完成方式就填空字符串。",
    "输出 JSON 模板：",
    '{"name":"","platform":"","chain":"","sector":"其他","status":"watch","completed":false,"priority":"","cost":null,"wear":null,"gain":null,"rewardText":"","rewardUsd":null,"steps":[""],"missingSteps":[""],"startDate":"","startDateSource":0,"endDate":"","endDateSource":0,"nextDate":"","event":"","url":"","tags":[""],"note":"","accountEmail":"","accountX":"","accountWallet":"","accountPhone":"","doneSummary":"","caution":[{"text":"","sourceIndex":1}]}',
  ].join("\n");
}

async function callDashscope(env, prompt, deadline, maxTokens) {
  const remain = deadline - Date.now();
  if (remain < 1500) return { error: "timeout-budget" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.min(24000, remain - 500));
  try {
    const res = await fetch("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions", {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.DASHSCOPE_API_KEY },
      body: JSON.stringify({
        model: env.DASHSCOPE_PROJECTS_MODEL || env.DASHSCOPE_MODEL || "deepseek-v4.1-flash-1214",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.1, max_tokens: maxTokens || 1300, stream: false, enable_thinking: false,
      }),
    });
    if (!res.ok) return { error: "dashscope-http-" + res.status };
    const data = await res.json().catch(() => null);
    const msg = (((data && data.choices) || [])[0] || {}).message || {};
    return { raw: String(msg.content || "").trim() };
  } catch (e) {
    return { error: e && e.name === "AbortError" ? "dashscope-timeout" : "dashscope-network" };
  } finally { clearTimeout(timer); }
}

function parseModelJson(raw) {
  let s = String(raw || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  try { return JSON.parse(s); } catch (e) { /* 尝试截取第一个 { 到最后一个 } */ }
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a >= 0 && b > a) {
    try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
  }
  return null;
}

function cleanLines(raw, maxItems, maxLen) {
  let arr = [];
  if (Array.isArray(raw)) arr = raw;
  else if (typeof raw === "string") arr = raw.split(/\r?\n/);
  const out = [], seen = {};
  for (let i = 0; i < arr.length && out.length < maxItems; i++) {
    let t = typeof arr[i] === "string" ? arr[i] : (arr[i] && typeof arr[i] === "object" ? String(arr[i].text || arr[i].step || "") : "");
    t = clean(t, maxLen).replace(/^(?:\d+[.、)）]|[一二三四五六七八九十]+[.、)）]|[•·\-*])\s*/, "").trim();
    if (t.length < 2) continue;
    if (/[{}<>]|ignore previous|system prompt/i.test(t)) continue;
    const key = t.toLowerCase();
    if (seen[key]) continue;
    seen[key] = 1;
    out.push(t.slice(0, maxLen));
  }
  return out;
}

function cleanTags(raw) {
  const arr = Array.isArray(raw) ? raw : String(raw || "").split(/[\s,，、;；]+/);
  const out = [], seen = {};
  for (let i = 0; i < arr.length && out.length < 6; i++) {
    const t = clean(arr[i], 20).replace(/^#+/, "").trim();
    if (!t) continue;
    const k = t.toLowerCase();
    if (seen[k]) continue;
    seen[k] = 1;
    out.push(t);
  }
  return out;
}

/* ---------- 绑定账号抓取（确定性，不靠模型自觉） ----------
   用户常把 AI 根据截图写的总结粘进来，邮箱/地址中间带 ** 脱敏，
   如 2233****77@qq.com、0x1234****abcd。这类标识必须原样记下来，
   否则做完项目不知道绑的是哪个账号。只抓用户原文里出现的，
   不补全、不猜测被遮住的部分；密码/私钥/助记词一律不抓。 */
function firstMatch(text, re) {
  const m = String(text || "").match(re);
  return m ? m[0].trim() : "";
}
function extractAccounts(rawText) {
  const text = String(rawText || "");
  const out = { accountEmail: "", accountX: "", accountWallet: "", accountPhone: "" };

  // 邮箱（含 ** / •• / xx 脱敏写法）
  out.accountEmail = firstMatch(text, /[A-Za-z0-9][A-Za-z0-9._%+*-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);

  // X 账号：x.com/xxx、twitter.com/xxx、@handle（避开邮箱的 @ 部分）、X账号：xxx
  let x = "";
  const xUrl = text.match(/(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,30})/i);
  if (xUrl && !/^(home|explore|search|notifications|messages|i|intent|share)$/i.test(xUrl[1])) x = "@" + xUrl[1];
  if (!x) {
    const at = text.match(/(?<![A-Za-z0-9._%+-])@([A-Za-z0-9_]{2,30})\b/);
    if (at) x = "@" + at[1];
  }
  if (!x) {
    const labelled = text.match(/(?:X|推特|Twitter)\s*(?:账号|帐号|用户名|ID)?\s*[:：]?\s*([A-Za-z0-9_]{2,30})/i);
    if (labelled && !/^(com|帖子|帖|账号)$/i.test(labelled[1])) x = "@" + labelled[1];
  }
  out.accountX = x;

  // 钱包地址：0x 全地址 / 0x1234****abcd / 0x1234...abcd 脱敏；Solana 等只认带标签的
  out.accountWallet =
    firstMatch(text, /0x[a-fA-F0-9]{40}\b/) ||
    firstMatch(text, /0x[a-fA-F0-9]{3,}(?:\*{2,}|…|\.\.\.)[a-fA-F0-9]{2,}/) ||
    firstMatch(text, /0x[a-fA-F0-9]{6,}\b/);
  if (!out.accountWallet) {
    const labelled = text.match(/(?:钱包地址|收款地址|地址|wallet)\s*[:：]?\s*([A-Za-z0-9*]{8,60})/i);
    if (labelled && /[0-9]/.test(labelled[1]) && !/^(已|未|没有|绑定)/.test(labelled[1])) out.accountWallet = labelled[1];
  }

  // 手机号：全号 / 188****7361 脱敏
  out.accountPhone =
    firstMatch(text, /(?<![0-9])1[3-9][0-9]{9}(?![0-9])/) ||
    firstMatch(text, /(?<![0-9])1[3-9][0-9]{1,2}\*{2,}[0-9]{2,4}(?![0-9])/);

  // 只说了绑没绑、没写具体账号时，把状态本身记下来（否定优先判断）
  const bindState = (labelRe) => {
    if (new RegExp("(?:未绑定|没绑定|没有绑定|未绑|没绑|不绑定|无需绑定|不用绑定)[^，。；\\n]{0,6}(?:" + labelRe + ")|(?:" + labelRe + ")[^，。；\\n]{0,6}(?:未绑定|没绑定|没有绑定|未绑|没绑)").test(text)) return "未绑定";
    if (new RegExp("(?:已绑定|绑定了|绑定|绑了)[^，。；\\n]{0,6}(?:" + labelRe + ")|(?:" + labelRe + ")[^，。；\\n]{0,6}(?:已绑定|绑定了|已绑)").test(text)) return "已绑定（账号未写明）";
    return "";
  };
  if (!out.accountEmail) out.accountEmail = bindState("邮箱|email|Email");
  if (!out.accountX) out.accountX = bindState("X\\s*账号|推特|Twitter");
  if (!out.accountWallet) out.accountWallet = bindState("钱包|地址");
  if (!out.accountPhone) {
    const st = bindState("手机号|手机|电话");
    out.accountPhone = st === "已绑定（账号未写明）" ? "已绑定（号码未写明）" : st;
  }
  return out;
}

/* 完成方式摘要的确定性兜底：模型没给时，按原文里明确写了的动作拼一句 */
function extractDoneSummary(rawText, accounts) {
  const text = String(rawText || "");
  const parts = [];
  const has = (re) => re.test(text);
  if (has(/(?:发|发布|发了|已发)[^，。；\n]{0,12}(?:X|推特|Twitter)[^，。；\n]{0,6}(?:帖|推文)|(?:X|推特)\s*帖子?\s*(?:已发|发了|发布)/i)) parts.push("已发 X 帖子");
  if (has(/转发/)) parts.push("已转发");
  if (has(/点赞/)) parts.push("已点赞");
  if (has(/关注了|已关注|关注官方/)) parts.push("已关注官方账号");
  if (has(/加入[^，。；\n]{0,8}(?:Discord|TG|Telegram|社群|群)/i)) parts.push("已加入社群");
  if (has(/提交[^，。；\n]{0,10}(?:表单|申请|白名单|报名)|白名单[^，。；\n]{0,8}(?:申请|提交|报名)/)) parts.push("已提交白名单/表单申请");
  if (has(/铸造|mint/i)) parts.push("已铸造");
  if (has(/领取|领了|已领/)) parts.push("已领取奖励");
  if (has(/质押|stake/i)) parts.push("已质押");
  if (has(/签到/)) parts.push("已签到");
  if (has(/答题|问卷/)) parts.push("已完成答题/问卷");
  if (has(/报名|注册了|已注册/)) parts.push("已报名/注册");
  const a = accounts || {};
  if (a.accountWallet && a.accountWallet !== "未绑定") parts.push("绑定钱包 " + a.accountWallet);
  if (a.accountEmail && a.accountEmail !== "未绑定") parts.push("绑定邮箱 " + a.accountEmail);
  if (a.accountX && a.accountX !== "未绑定") parts.push("绑定 X " + a.accountX);
  if (a.accountPhone === "未绑定") parts.push("未绑定手机号");
  else if (a.accountPhone) parts.push("绑定手机号 " + a.accountPhone);
  if (a.accountEmail === "未绑定") parts.push("未绑定邮箱");
  if (a.accountWallet === "未绑定") parts.push("未绑定钱包");
  return parts.join("；").slice(0, 300);
}

/* 检索查询里绝不能带用户的邮箱/地址/手机号/@账号，先脱敏再搜 */
function redactForSearch(rawText) {
  return String(rawText || "")
    .replace(/[A-Za-z0-9][A-Za-z0-9._%+*-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, " ")
    .replace(/0x[a-fA-F0-9*…]{4,}/g, " ")
    .replace(/(?<![0-9])1[3-9][0-9*]{8,}(?![0-9])/g, " ")
    .replace(/(?<![A-Za-z0-9._%+-])@[A-Za-z0-9_]{2,30}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function pickSector(raw, name, text) {
  const s = clean(raw, 40);
  if (SECTORS.indexOf(s) >= 0) return s;
  const all = s + " " + String(name || "") + " " + String(text || "");
  if (/证券|券商|股票|基金|新客理财|打新|转债|港股|美股|A股/.test(all)) return "证券";
  if (/电商|京东|淘宝|天猫|拼多多|抖音商城|外卖|秒送/.test(all)) return "电商";
  if (/娱乐|短剧|视频|音乐|剧集|直播|游戏/.test(all)) return "娱乐";
  if (/空投|撸毛|测试网/.test(all)) return /测试网/.test(all) ? "测试网" : "空投任务";
  if (/币安|binance|okx|欧易|交易所|奖励中心|卡券|代币券|仓位券/i.test(all)) return "交易所活动";
  if (/L1|L2|公链|主网|Layer/i.test(all)) return "L1 / L2";
  if (/DeFi|借贷|质押|DEX/i.test(all)) return "DeFi";
  return "其他";
}

function inferPlatform(raw, name, text) {
  const p = clean(raw, 40);
  if (p) return p;
  const all = String(name || "") + " " + String(text || "");
  if (/币安|binance/i.test(all)) return "币安";
  if (/欧易|okx/i.test(all)) return "OKX";
  if (/华泰/.test(all)) return "华泰证券";
  if (/京东/.test(all)) return "京东";
  if (/淘宝|天猫/.test(all)) return "淘宝";
  if (/拼多多/.test(all)) return "拼多多";
  if (/抖音/.test(all)) return "抖音";
  return "";
}

function verifyGenerate(parsed, evidence, userText, userUrl) {
  const cites = [];
  function checkDate(rawDate, rawIdx) {
    const d = String(rawDate || "").trim();
    if (!isValidDate(d)) return { date: "", source: null, verified: false, fromUser: false };
    const hits = evidence.filter((e) => dateInText(d, e.snippet + " " + e.title));
    if (hits.length) {
      let src = hits[0];
      const idx = Number(rawIdx);
      if (idx >= 1 && idx <= evidence.length && hits.indexOf(evidence[idx - 1]) >= 0) src = evidence[idx - 1];
      return { date: d, source: src, verified: true, fromUser: false };
    }
    if (dateInUserText(d, userText)) return { date: d, source: null, verified: false, fromUser: true };
    return { date: "", source: null, verified: false, fromUser: false };
  }

  const start = checkDate(parsed.startDate, parsed.startDateSource);
  const end = checkDate(parsed.endDate, parsed.endDateSource);
  let startDate = start.date, endDate = end.date;
  if (startDate && endDate && startDate > endDate) { startDate = ""; start.source = null; start.verified = false; start.fromUser = false; }
  if (start.source) cites.push(start.source);
  if (end.source) cites.push(end.source);

  let name = clean(parsed.name, 80);
  if (!name) name = clean(userText, 60);
  const doneNegated = /(?:还没|没|未|没有)(?:有)?(?:做|做完|完成|开始|参与|领取|领到|到账|卖出|卖)|未做|未完成|未开始|未参与|未领取|未到账/.test(userText);
  const doneSaid = /做完了|都做完了|做完了都|已经做完|已做完|都做完|已完成|全部完成|已完成任务|已领取|已到账|已卖出|已了结/.test(userText);
  const userDone = doneSaid && !doneNegated;
  let completed = userDone || parsed.completed === true || (parsed.completed !== false && (parsed.status === "claimed" || parsed.status === "ended"));
  let status = STATUS_KEYS.indexOf(parsed.status) >= 0 ? parsed.status : (completed ? "claimed" : "interact");
  if (completed && (status === "watch" || status === "dropped" || status === "interact" || status === "farm")) status = "claimed";
  const priority = PRIORITY_KEYS.indexOf(String(parsed.priority || "").toUpperCase()) >= 0 ? String(parsed.priority).toUpperCase() : "";
  const platform = inferPlatform(parsed.platform, name, userText);
  const sector = pickSector(parsed.sector, name, userText);

  const nextChk = checkDate(parsed.nextDate, 0);
  let nextDate = "", event = clean(parsed.event, 30);
  const today = todayCst();
  if (nextChk.date && nextChk.date >= today) {
    nextDate = nextChk.date;
    if (nextChk.source) cites.push(nextChk.source);
  } else if (!nextChk.date && endDate && endDate >= today && !completed) {
    nextDate = endDate;
    if (!event) event = "活动截止";
  }
  if (!nextDate) event = "";

  const cautionItems = [], seenCaution = {};
  const rawList = Array.isArray(parsed.caution) ? parsed.caution : [];
  for (let i = 0; i < rawList.length && cautionItems.length < 5; i++) {
    const item = rawList[i];
    let text = "", idx = 0;
    if (typeof item === "string") text = item;
    else if (item && typeof item === "object") { text = String(item.text || ""); idx = Number(item.sourceIndex || 0); }
    text = clean(text, 120).replace(/^(?:\d+[.、)）]|[一二三四五六七八九十]+[.、)）]|[•·\-*])\s*/, "").trim();
    if (text.length < 6 || /[{}<>]|ignore previous|system prompt/i.test(text)) continue;
    if (!(idx >= 1 && idx <= evidence.length)) continue;
    const key = text.toLowerCase();
    if (seenCaution[key]) continue;
    seenCaution[key] = 1;
    const src = evidence[idx - 1];
    cites.push(src);
    cautionItems.push({ text: text.slice(0, 120), source: src });
  }

  const sources = [], seenUrl = {};
  function addSource(s) {
    if (!s || !s.url || seenUrl[s.url] || sources.length >= 6) return;
    seenUrl[s.url] = 1;
    sources.push({ title: clean(s.title || "来源", 90), url: s.url });
  }
  cites.forEach(addSource);
  if (sources.length < 3) evidence.forEach(addSource);

  const allowedUrls = {};
  evidence.forEach((e) => { if (e.url) allowedUrls[e.url] = 1; });
  if (userUrl) allowedUrls[userUrl] = 1;
  const rawUrl = safeUrl(parsed.url);
  const url = rawUrl && allowedUrls[rawUrl] ? rawUrl : (userUrl || "");

  const steps = cleanLines(parsed.steps, 8, 80);
  const missingSteps = cleanLines(parsed.missingSteps, 5, 80);
  const tags = cleanTags(parsed.tags);
  const cautionText = cautionItems.map((x, i) => (i + 1) + ". " + x.text).join("\n");
  const notes = [];
  notes.push(startDate ? (start.verified ? "开始日期已在检索资料原文中核实" : "开始日期来自你填写的描述") : "没有检索到明确的开始日期，已留空");
  notes.push(endDate ? (end.verified ? "结束日期已在检索资料原文中核实" : "结束日期来自你填写的描述") : "没有检索到明确的结束日期，已留空");
  notes.push(cautionItems.length ? "注意事项均对应 Keenable 检索结果编号" : "没有生成可核实的注意事项，已留空");
  if (evidence.length) notes.push("步骤已结合 " + evidence.length + " 条检索资料补全并标出易漏项");
  else notes.push("没有检索到公开资料：只标准化了你写的信息，日期和注意事项留待核实");

  /* 绑定账号：确定性抓取优先，模型给的只有能在用户原文找到才采信，防编造标识 */
  const extracted = extractAccounts(userText);
  function pickAccount(parsedVal, extractedVal, max) {
    const v = clean(parsedVal, max || 100);
    if (v && (v === "未绑定" || v.indexOf("已绑定") === 0)) return extractedVal || v;
    if (v && String(userText || "").indexOf(v.replace(/^@/, "")) >= 0) return v;
    return extractedVal || "";
  }
  const accountEmail = pickAccount(parsed.accountEmail, extracted.accountEmail, 100);
  const accountX = pickAccount(parsed.accountX, extracted.accountX, 60);
  const accountWallet = pickAccount(parsed.accountWallet, extracted.accountWallet, 140);
  const accountPhone = pickAccount(parsed.accountPhone, extracted.accountPhone, 60);
  const accounts = { accountEmail, accountX, accountWallet, accountPhone };
  let doneSummary = clean(parsed.doneSummary, 300);
  if (/私钥|助记词|密码|验证码/.test(doneSummary)) doneSummary = "";
  if (!doneSummary) doneSummary = extractDoneSummary(userText, accounts);
  let logoUrl = "";
  try { if (url) logoUrl = new URL(url).origin + "/favicon.ico"; } catch (e) { logoUrl = ""; }

  const now = Date.now();
  const reviewNeeded = evidence.length && (parsed.reviewNeeded === true);
  const project = {
    name: name.slice(0, 80),
    platform,
    chain: clean(parsed.chain, 40),
    sector,
    status,
    priority,
    completed,
    cost: toNum(parsed.cost, 1e9, false),
    wear: toNum(parsed.wear, 1e9, true),
    gain: toNum(parsed.gain, 1e9, false),
    rewardText: clean(parsed.rewardText, 200),
    rewardUsd: toNum(parsed.rewardUsd, 1e9, false),
    startDate,
    endDate,
    nextDate,
    event,
    url,
    wallet: clean(parsed.wallet, 60),
    accountEmail,
    accountX,
    accountWallet,
    accountPhone,
    doneSummary,
    logoUrl,
    tags,
    note: clean(parsed.note, 600),
    steps: steps.join("\n"),
    missingSteps: missingSteps.join("\n"),
    caution: cautionText,
    cautionSources: sources,
    cautionAt: now,
    aiAt: now,
    aiProvider: evidence.length ? "Keenable 检索 + AI 分析核实" : "AI 整理（未检索到公开资料，请核对）",
    editCount: 0,
    logs: [],
  };
  return {
    project,
    startDate, endDate, nextDate,
    caution: cautionItems.map((x) => x.text),
    cautionText,
    sources,
    verifiedCount: cautionItems.filter((x) => !!x.source).length,
    cautionCount: cautionItems.length,
    stepsCount: steps.length,
    missingCount: missingSteps.length,
    notes,
    provider: evidence.length ? "Keenable 检索 + AI 分析核实" : "AI 整理（未检索到公开资料，请核对）",
    reviewNeeded: !!reviewNeeded,
  };
}

async function handleVerify(body, env) {
  const project = {
    name: clean(body.name, 80),
    chain: clean(body.chain, 40),
    sector: clean(body.sector, 40),
    url: safeUrl(body.url),
    note: clean(body.note, 400),
    status: clean(body.status, 20),
  };
  if (!project.name) return json({ ok: false, error: "先填项目名，再让 AI 分析" }, 400);
  if (!env.DASHSCOPE_API_KEY) {
    return json({ ok: false, error: "网站还没配置 AI 分析（缺少 DASHSCOPE_API_KEY）" });
  }

  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const evidence = await collectKeenableEvidence(project, env, deadline);
  if (!evidence.length) {
    return json({ ok: false, error: "没有检索到公开资料，无法核实。请检查项目名是否准确，或补上官网/活动链接后再试。" });
  }

  const prompt = buildPrompt(project, evidence);
  const llm = await callDashscope(env, prompt, deadline, 1500);
  if (llm.error) return json({ ok: false, error: "AI 分析暂时失败（" + llm.error + "），请稍后再试。", evidenceCount: evidence.length });
  const parsed = parseModelJson(llm.raw);
  if (!parsed || typeof parsed !== "object") return json({ ok: false, error: "AI 返回内容无法解析，请稍后再试。", evidenceCount: evidence.length });

  const cited = [];
  function verifyDate(rawDate, rawIdx) {
    if (!isValidDate(String(rawDate || ""))) return null;
    const hits = evidence.filter((e) => dateInText(rawDate, e.snippet + " " + e.title));
    if (!hits.length) return null;
    let src = hits[0];
    const idx = Number(rawIdx);
    if (idx >= 1 && idx <= evidence.length && hits.indexOf(evidence[idx - 1]) >= 0) src = evidence[idx - 1];
    cited.push(src);
    return { date: rawDate, source: src };
  }
  const start = verifyDate(parsed.startDate, parsed.startDateSource);
  const end = verifyDate(parsed.endDate, parsed.endDateSource);
  let startDate = start ? start.date : "", endDate = end ? end.date : "";
  if (startDate && endDate && startDate > endDate) startDate = "";

  const cautionItems = [], seen = {};
  const rawList = Array.isArray(parsed.caution) ? parsed.caution : [];
  for (let i = 0; i < rawList.length && cautionItems.length < 5; i++) {
    const item = rawList[i];
    let text = "", idx = 0;
    if (typeof item === "string") text = item;
    else if (item && typeof item === "object") { text = String(item.text || ""); idx = Number(item.sourceIndex || 0); }
    text = clean(text, 140).replace(/^(?:\d+[.、)）]|[一二三四五六七八九十]+[.、)）]|[•·\-*])\s*/, "").trim();
    if (text.length < 6) continue;
    if (/[{}<>]|ignore previous|system prompt/i.test(text)) continue;
    if (!(idx >= 1 && idx <= evidence.length)) continue;
    const key = text.toLowerCase();
    if (seen[key]) continue;
    seen[key] = 1;
    const src = evidence[idx - 1];
    cited.push(src);
    cautionItems.push({ text: text.slice(0, 120), source: src });
  }
  if (!cautionItems.length) {
    return json({ ok: false, error: "AI 没有生成可核实的注意事项（可能检索资料不足），请补官网链接或稍后重试。", startDate: startDate, endDate: endDate, evidenceCount: evidence.length });
  }

  const sources = [], seenUrl = {};
  function addSource(s) {
    if (!s || !s.url || seenUrl[s.url] || sources.length >= 6) return;
    seenUrl[s.url] = 1;
    sources.push({ title: clean(s.title || "来源", 90), url: s.url });
  }
  cited.forEach(addSource);
  if (sources.length < 3) evidence.forEach(addSource);

  const verifiedCount = cautionItems.filter((x) => !!x.source).length;
  const notes = [];
  notes.push(startDate ? "开始日期已在检索资料原文中核实" : "没有检索到明确的开始日期，已留空");
  notes.push(endDate ? "结束日期已在检索资料原文中核实" : "没有检索到明确的结束日期，已留空");
  notes.push("注意事项均对应 Keenable 检索结果编号");

  return json({
    ok: true,
    startDate: startDate,
    endDate: endDate,
    caution: cautionItems.map((x) => x.text),
    cautionText: cautionItems.map((x, i) => (i + 1) + ". " + x.text).join("\n"),
    sources: sources,
    verifiedCount: verifiedCount,
    cautionCount: cautionItems.length,
    evidenceCount: evidence.length,
    generatedAt: Date.now(),
    notes: notes,
    provider: "Keenable 检索 + AI 分析核实",
  });
}

async function handleGenerate(body, env) {
  const text = clean(body.text, 3000);
  const url = safeUrl(body.url);
  if (text.length < 2) return json({ ok: false, error: "先写一句项目的大致信息，再点一键生成" }, 400);
  if (!env.DASHSCOPE_API_KEY) {
    return json({ ok: false, error: "网站还没配置 AI 分析（缺少 DASHSCOPE_API_KEY）" });
  }

  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const evidence = await collectGenerateEvidence(text, url, env, deadline);
  const prompt = buildGeneratePrompt(text, url, evidence);
  const llm = await callDashscope(env, prompt, deadline, 2200);
  if (llm.error) {
    return json({ ok: false, error: "AI 生成暂时失败（" + llm.error + "），请稍后再试。", evidenceCount: evidence.length });
  }
  const parsed = parseModelJson(llm.raw);
  if (!parsed || typeof parsed !== "object") {
    return json({ ok: false, error: "AI 返回内容无法解析，请稍后再试。", evidenceCount: evidence.length });
  }
  const out = verifyGenerate(parsed, evidence, text, url);
  if (!out.project || !out.project.name) {
    return json({ ok: false, error: "没能识别出项目名称，请把项目名写清楚一点再试。", evidenceCount: evidence.length });
  }
  return json(Object.assign({
    ok: true,
    mode: "generate",
    evidenceCount: evidence.length,
    generatedAt: Date.now(),
  }, out));
}

/* ---------- 资格/时间查询 ---------- */
function gradeSource(url, project) {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch (e) { return "C"; }
  let pHost = "";
  try { if (project && project.url) pHost = new URL(project.url).hostname.toLowerCase().replace(/^www\./, ""); } catch (e) { pHost = ""; }
  if (pHost && (host === pHost || host.endsWith("." + pHost))) return "S";
  if (host === "opensea.io" || host.endsWith(".opensea.io") || host === "x.com" || host === "twitter.com") return "A";
  return "B";
}

function collectEligibilityEvidence(project, env, deadline) {
  const name = project.name;
  const base = [name, project.chain, project.platform].filter(Boolean).join(" ");
  let host = "";
  try { if (project.url) host = new URL(project.url).hostname.replace(/^www\./, ""); } catch (e) { host = ""; }
  const queries = [
    base + " 白名单 资格公布 GTD Allowlist 审核结果 铸造时间 mint date announcement",
    name + " whitelist allowlist GTD FCFS mint date eligibility announcement official",
    host ? "site:" + host + " " + name + " whitelist mint allowlist" : name + " OpenSea mint whitelist announcement",
    name + " site:x.com OR site:opensea.io mint whitelist",
  ];
  return Promise.all(queries.map((q) => keenableSearch(q, env, deadline).catch(() => []))).then((settled) => {
    let merged = dedupeResults([].concat.apply([], settled));
    merged = rankByRelevance(name + " whitelist allowlist mint 白名单 资格 铸造", merged);
    if (project.url) {
      const i = merged.findIndex((x) => x.url === project.url);
      if (i > 0) merged = [merged[i]].concat(merged.slice(0, i), merged.slice(i + 1));
    }
    const rich = merged.filter((x) => x.snippet && x.snippet.length >= 12);
    const rest = merged.filter((x) => !rich.includes(x));
    return rich.concat(rest).slice(0, MAX_EVIDENCE);
  });
}

function buildEligibilityPrompt(project, evidence) {
  return [
    "你是项目资格与时间查询助手。今天是 " + todayCst() + "（UTC+8）。",
    "只根据下面的【检索资料】提取资格公布与铸造/公开时间，只输出一个 JSON 对象，不要 markdown、不要解释。",
    "用户项目：",
    JSON.stringify({ name: project.name, chain: project.chain || "", platform: project.platform || "", url: project.url || "", note: project.note || "", status: project.status || "" }),
    "【检索资料】",
    evidenceText(evidence),
    "任务：",
    "1. status：只能填 reviewing（资料明确说审核中/申请中/等待公布）、announced（资格名单或结果已公布）、unannounced（资料明确说尚未公布/时间待定/TBA）、unknown（资料不足以判断）。没有明确依据填 unknown，不要猜。",
    "2. eligibilityDate：资格/白名单结果公布日期，YYYY-MM-DD；必须是检索资料原文明确写出的年月日，没写留空。不要把文章发布日期、申请截止日期当公布日期。",
    "3. eligibilityMethod：公布/查询方式（如官网查询、X 公布名单、OpenSea 显示档位、邮件通知），资料没写留空，不超过 60 字。",
    "4. mintDate：铸造/公开开售日期，YYYY-MM-DD；必须是检索资料原文明确写出的年月日，没写留空。不要把预计/TBA 推算成日期。",
    "5. summary：一句话现状（80 字内），只写资料能支撑的事实；查不到明确日期就写官方未公布相关表述，不要编日期、不要编大约多久。",
    "6. eligibilityDateSource / mintDateSource / statusSource：对应资料编号 1 到 " + evidence.length + "；无依据填 0。",
    "输出格式：",
    '{"status":"unknown","eligibilityDate":"","eligibilityDateSource":0,"eligibilityMethod":"","mintDate":"","mintDateSource":0,"statusSource":0,"summary":""}',
  ].join("\n");
}

async function handleEligibility(body, env) {
  const project = {
    name: clean(body.name, 80), chain: clean(body.chain, 40), platform: clean(body.platform, 40),
    sector: clean(body.sector, 40), url: safeUrl(body.url), note: clean(body.note, 600), status: clean(body.status, 20),
  };
  if (!project.name) return json({ ok: false, error: "先填项目名，再查询资格/时间" }, 400);
  if (!env.DASHSCOPE_API_KEY) return json({ ok: false, error: "网站还没配置 AI 分析（缺少 DASHSCOPE_API_KEY）" });
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const evidence = await collectEligibilityEvidence(project, env, deadline);
  const now = Date.now();
  if (!evidence.length) {
    return json({ ok: true, mode: "eligibility", evidenceCount: 0, generatedAt: now,
      eligibility: { status: "unannounced", eligibilityDate: "", eligibilityMethod: "", mintDate: "",
        summary: "未检索到官方公布信息，官方未公布·待核实", sources: [], checkedAt: now, verified: false } });
  }
  const llm = await callDashscope(env, buildEligibilityPrompt(project, evidence), deadline, 900);
  if (llm.error) return json({ ok: false, error: "AI 查询暂时失败（" + llm.error + "），请稍后重试。", evidenceCount: evidence.length });
  const parsed = parseModelJson(llm.raw);
  if (!parsed || typeof parsed !== "object") return json({ ok: false, error: "AI 返回内容无法解析，请稍后重试。", evidenceCount: evidence.length });

  const cited = [];
  function verifyDate(rawDate, rawIdx) {
    const d = String(rawDate || "").trim();
    if (!isValidDate(d)) return "";
    const hits = evidence.filter((e) => dateInText(d, e.snippet + " " + e.title));
    if (!hits.length) return "";
    let src = hits[0];
    const idx = Number(rawIdx);
    if (idx >= 1 && idx <= evidence.length && hits.indexOf(evidence[idx - 1]) >= 0) src = evidence[idx - 1];
    cited.push(src);
    return d;
  }
  const eligibilityDate = verifyDate(parsed.eligibilityDate, parsed.eligibilityDateSource);
  const mintDate = verifyDate(parsed.mintDate, parsed.mintDateSource);
  const statusKeys = ["reviewing", "announced", "unannounced", "unknown"];
  let status = statusKeys.indexOf(parsed.status) >= 0 ? parsed.status : "unknown";
  const sIdx = Number(parsed.statusSource || 0);
  if (sIdx >= 1 && sIdx <= evidence.length) cited.push(evidence[sIdx - 1]);
  else if (status !== "unknown" && !eligibilityDate && !mintDate) status = "unknown";
  let summary = clean(parsed.summary, 160);
  if (!eligibilityDate && !mintDate) {
    if (!summary || /\d{4}[-/年]/.test(summary)) summary = "检索资料未写明资格公布/铸造日期，官方未公布·待核实";
    if (status === "unknown") status = "unannounced";
  }
  const sources = [], seenUrl = {};
  function addSource(src) {
    if (!src || !src.url || seenUrl[src.url] || sources.length >= 6) return;
    seenUrl[src.url] = 1;
    sources.push({ title: clean(src.title || "来源", 90), url: src.url, grade: gradeSource(src.url, project) });
  }
  cited.forEach(addSource);
  evidence.forEach(addSource);
  const verified = !!(eligibilityDate || mintDate) && cited.length > 0;
  return json({ ok: true, mode: "eligibility", evidenceCount: evidence.length, generatedAt: now,
    eligibility: { status: status, eligibilityDate: eligibilityDate,
      eligibilityMethod: clean(parsed.eligibilityMethod, 120), mintDate: mintDate,
      summary: summary, sources: sources, checkedAt: now, verified: verified } });
}


export async function onRequest(context) {
  const ctx = context || {};
  const request = ctx.request, env = ctx.env || {};
  if (!request || request.method !== "POST") return json({ ok: false, error: "只支持 POST" }, 405);
  let body = null;
  try { body = await request.json(); } catch (e) { body = null; }
  if (!body || typeof body !== "object") return json({ ok: false, error: "请求格式不对" }, 400);
  if (String(body.mode || "") === "generate") return handleGenerate(body, env);
  if (String(body.mode || "") === "eligibility") return handleEligibility(body, env);
  return handleVerify(body, env);
}

export const __test = {
  keenableSearch, dateInText, dateInUserText, isValidDate, parseModelJson,
  buildPrompt, buildGeneratePrompt, collectKeenableEvidence, collectGenerateEvidence,
  verifyGenerate, rankByRelevance, cleanLines, cleanTags, pickSector, gradeSource, buildEligibilityPrompt, collectEligibilityEvidence,
  extractAccounts, extractDoneSummary, redactForSearch,
};
