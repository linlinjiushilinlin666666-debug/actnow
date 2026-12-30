// 项目记录 · AI 分析 + Keenable 检索核实
// 输入：项目名 / 链 / 赛道 / 链接 / 备注（只读，不保存任何项目数据）
// 流程：Keenable 搜索（与站点百科/线索相同的检索配置，有 KEENABLE_API_KEY 走 keyed，否则走 public）
//       → 合并去重检索资料 → DashScope 分析（只依据资料）
//       → 校验日期是否在资料原文出现、注意事项是否对应资料编号
// 输出：startDate / endDate / caution / sources / verifiedCount
// 密钥只读 Cloudflare Pages 环境变量 KEENABLE_API_KEY / DASHSCOPE_API_KEY，绝不写进代码或响应。

const MAX_EVIDENCE = 9;
const TOTAL_BUDGET_MS = 26000;

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function clean(v, max) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max || 200);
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

function evidenceText(evidence) {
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

async function callDashscope(env, prompt, deadline) {
  const remain = deadline - Date.now();
  if (remain < 1500) return { error: "timeout-budget" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.min(20000, remain - 500));
  try {
    const res = await fetch("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions", {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.DASHSCOPE_API_KEY },
      body: JSON.stringify({
        model: env.DASHSCOPE_PROJECTS_MODEL || env.DASHSCOPE_MODEL || "deepseek-v4.1-flash-1214",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.1, max_tokens: 1300, stream: false, enable_thinking: false,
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

export async function onRequest(context) {
  const ctx = context || {};
  const request = ctx.request, env = ctx.env || {};
  if (!request || request.method !== "POST") return json({ ok: false, error: "只支持 POST" }, 405);
  let body = null;
  try { body = await request.json(); } catch (e) { body = null; }
  if (!body || typeof body !== "object") return json({ ok: false, error: "请求格式不对" }, 400);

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

  // 1) 网站配置的 Keenable 检索
  const evidence = await collectKeenableEvidence(project, env, deadline);
  if (!evidence.length) {
    return json({ ok: false, error: "没有检索到公开资料，无法核实。请检查项目名是否准确，或补上官网/活动链接后再试。" });
  }

  // 2) AI 只依据检索资料分析
  const prompt = buildPrompt(project, evidence);
  const llm = await callDashscope(env, prompt, deadline);
  if (llm.error) return json({ ok: false, error: "AI 分析暂时失败（" + llm.error + "），请稍后再试。", evidenceCount: evidence.length });
  const parsed = parseModelJson(llm.raw);
  if (!parsed || typeof parsed !== "object") return json({ ok: false, error: "AI 返回内容无法解析，请稍后再试。", evidenceCount: evidence.length });

  // 3) 日期核实：必须在检索资料原文里逐字找到完整年月日，否则丢弃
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

  // 4) 注意事项核实：必须引用有效资料编号，最多 5 条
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

  // 5) 来源去重：优先放被引用的，不足再补检索结果，最多 6 条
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

export const __test = { keenableSearch, dateInText, isValidDate, parseModelJson, buildPrompt, collectKeenableEvidence };
