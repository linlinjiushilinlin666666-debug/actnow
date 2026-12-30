// 项目记录 · AI 分析 + 公开检索核实
// 输入：项目名 / 链 / 赛道 / 链接 / 备注（只读，不保存任何项目数据）
// 流程：公开检索（DuckDuckGo Lite / Google News RSS / Bing RSS / 项目官网）→ 抓取正文片段
//       → DashScope 分析（只读检索资料）→ 校验日期是否在检索资料原文中出现、注意事项是否对应资料编号
// 输出：startDate / endDate / caution（容易出错或做错的点）/ sources / verifiedCount
// 密钥只读 Cloudflare Pages 环境变量 DASHSCOPE_API_KEY，绝不写进代码或响应。
// 检索不到资料或模型不可用时如实返回 ok:false，不编日期、不编注意事项。

const MAX_QUERIES = 3;
const MAX_EVIDENCE = 6;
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

function decodeEntities(s) {
  return String(s == null ? "" : s)
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;|&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(Number(n)); } catch (e) { return " "; } })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch (e) { return " "; } });
}

function stripHtml(html) {
  return decodeEntities(String(html || "")
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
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
  const [y, m, d] = String(s).split("-").map(Number);
  if (y < 2000 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function fmtDateTimeUtc(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate()) + " " + p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + " UTC";
}

function todayCst() {
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return now.getUTCFullYear() + "-" + p(now.getUTCMonth() + 1) + "-" + p(now.getUTCDate());
}

/* 日期是否在证据正文中逐字出现（只认完整年月日，避免把文章发布日期当项目日期） */
function dateInText(dateStr, text) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const mm = String(m).padStart(2, "0"), dd = String(d).padStart(2, "0");
  const variants = [
    y + "-" + mm + "-" + dd, y + "/" + mm + "/" + dd, y + "." + mm + "." + dd,
    y + "年" + m + "月" + d + "日", y + "年" + mm + "月" + dd + "日",
    y + "年" + m + "月" + d + "号", y + "年 " + m + " 月 " + d + " 日",
  ];
  const hay = String(text || "");
  return variants.some((v) => hay.indexOf(v) >= 0);
}

async function fetchTimed(url, opts, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(500, timeoutMs));
  try {
    return await fetch(url, Object.assign({}, opts || {}, { signal: ctrl.signal, redirect: "follow" }));
  } finally { clearTimeout(timer); }
}

function parseRssItems(xml, limit) {
  const out = [];
  const chunks = String(xml || "").match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (let i = 0; i < chunks.length && out.length < (limit || 5); i++) {
    const c = chunks[i];
    const pick = (tag) => {
      const m = c.match(new RegExp("<" + tag + "[^>]*>([\\s\\S]*?)<\\/" + tag + ">", "i"));
      return m ? decodeEntities(m[1].replace(/^<!\[CDATA\[|\]\]>$/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim() : "";
    };
    const title = pick("title"), link = pick("link"), desc = pick("description");
    if (title && safeUrl(link)) out.push({ title: title.slice(0, 120), url: safeUrl(link), snippet: desc.slice(0, 320), source: "rss" });
  }
  return out;
}

function parseDdgLite(html, limit) {
  const out = [];
  const s = String(html || "");
  const linkRe = /<a\b[^>]*class=['"]result-link['"][^>]*href=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/a>/gi;
  const snipRe = /class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/gi;
  const links = [], snips = [];
  let m;
  while ((m = linkRe.exec(s))) links.push({ url: decodeEntities(m[1]), title: stripHtml(m[2]) });
  while ((m = snipRe.exec(s))) snips.push(stripHtml(m[1]));
  for (let i = 0; i < links.length && out.length < (limit || 5); i++) {
    // DDG 跳转链接是 //duckduckgo.com/l/?uddg=...，解出真实目标；普通链接直接用
    let u = links[i].url;
    if (u.startsWith("//")) u = "https:" + u;
    try {
      const x = new URL(u);
      const real = x.searchParams.get("uddg");
      if (real) u = real;
    } catch (e) { /* 保留原链接 */ }
    const url = safeUrl(u);
    if (!url || !links[i].title) continue;
    out.push({ title: links[i].title.slice(0, 120), url, snippet: (snips[i] || "").slice(0, 320), source: "ddg" });
  }
  return out;
}

async function ddgSearch(query, deadline) {
  const remain = deadline - Date.now();
  if (remain < 1200) return [];
  const url = "https://lite.duckduckgo.com/lite/?q=" + encodeURIComponent(query);
  try {
    const r = await fetchTimed(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" } }, Math.min(6500, remain - 500));
    if (!r.ok) return [];
    const html = await r.text();
    return parseDdgLite(html, 5);
  } catch (e) { return []; }
}

async function googleNewsSearch(query, deadline, lang) {
  const remain = deadline - Date.now();
  if (remain < 1200) return [];
  const isEn = lang === "en";
  const url = "https://news.google.com/rss/search?q=" + encodeURIComponent(query) +
    (isEn ? "&hl=en-US&gl=US&ceid=US:en" : "&hl=zh-CN&gl=CN&ceid=CN:zh-Hans");
  try {
    const r = await fetchTimed(url, { headers: { "User-Agent": "Mozilla/5.0" } }, Math.min(5500, remain - 500));
    if (!r.ok) return [];
    return parseRssItems(await r.text(), 4);
  } catch (e) { return []; }
}

async function bingRssSearch(query, deadline) {
  const remain = deadline - Date.now();
  if (remain < 1200) return [];
  const url = "https://www.bing.com/search?format=rss&q=" + encodeURIComponent(query) + "&setlang=zh-Hans&cc=CN";
  try {
    const r = await fetchTimed(url, { headers: { "User-Agent": "Mozilla/5.0" } }, Math.min(5500, remain - 500));
    if (!r.ok) return [];
    return parseRssItems(await r.text(), 4);
  } catch (e) { return []; }
}

async function fetchPageSnippet(url, deadline) {
  const remain = deadline - Date.now();
  if (remain < 1800) return "";
  try {
    const r = await fetchTimed(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36", "Accept": "text/html,application/xhtml+xml,text/plain" } }, Math.min(6000, remain - 600));
    if (!r.ok) return "";
    const ct = String(r.headers.get("content-type") || "");
    if (!/text\/html|text\/plain|application\/json|application\/xml/i.test(ct)) return "";
    const text = stripHtml((await r.text()).slice(0, 180000));
    return text.slice(0, 2200);
  } catch (e) { return ""; }
}

function dedupeResults(list) {
  const out = [], seen = {};
  for (const x of list) {
    if (!x || !x.url) continue;
    let key = x.url.toLowerCase().replace(/[?#].*$/, "").replace(/\/$/, "");
    if (seen[key]) continue;
    seen[key] = 1;
    out.push(x);
  }
  return out;
}

async function collectEvidence(project, deadline) {
  const name = project.name;
  const keywords = [name, project.chain, project.sector].filter(Boolean).join(" ");
  const zhQuery = keywords + " 项目 空投 教程 风险 注意事项 截止 时间";
  const enQuery = name + (project.sector ? " " + project.sector : "") + " airdrop guide risks deadline mistakes";
  const tasks = [
    ddgSearch(zhQuery, deadline),
    ddgSearch(enQuery, deadline),
    googleNewsSearch(name + " " + (project.chain || ""), deadline, "zh"),
    googleNewsSearch(name + " " + (project.chain || ""), deadline, "en"),
    bingRssSearch(zhQuery, deadline),
  ];
  const settled = await Promise.all(tasks.map((p) => p.catch(() => [])));
  const merged = dedupeResults([].concat.apply([], settled));
  const evidence = [];

  // 项目自己的官网/活动页优先级最高，作为第 1 条证据
  if (project.url) {
    const page = await fetchPageSnippet(project.url, deadline);
    evidence.push({ title: name + " 官网/项目页", url: project.url, snippet: page || "（官网页面未能抓取正文，仅登记链接）" });
  }

  // 选取检索结果：优先有摘要的，最多补到 6 条
  const rich = merged.filter((x) => x.snippet && x.snippet.length >= 12);
  const ordered = rich.concat(merged.filter((x) => !rich.includes(x)));
  for (const x of ordered) {
    if (evidence.length >= MAX_EVIDENCE) break;
    if (evidence.some((e) => e.url === x.url)) continue;
    evidence.push({ title: x.title || name, url: x.url, snippet: clean(x.snippet, 420) });
  }

  // 抓取前 2 条外部网页正文，提升日期与坑点的核实命中率
  const needBody = evidence.filter((e) => e.url !== project.url && !/^https?:\/\/news\.google\.com\//i.test(e.url)).slice(0, 2);
  if (needBody.length && deadline - Date.now() > 2500) {
    const bodies = await Promise.all(needBody.map((e) => fetchPageSnippet(e.url, deadline).catch(() => "")));
    for (let i = 0; i < needBody.length; i++) if (bodies[i]) needBody[i].snippet = clean(needBody[i].snippet + " " + bodies[i], 1800);
  }
  return evidence;
}

function evidenceText(evidence) {
  return evidence.map((e, i) => "[" + (i + 1) + "] 标题：" + e.title + "\nURL：" + e.url + "\n内容：" + e.snippet).join("\n\n");
}

function buildPrompt(project, evidence) {
  return [
    "你是项目尽调分析助手。今天是 " + todayCst() + "（UTC+8）。",
    "根据下面的【检索资料】分析用户的项目，只输出一个 JSON 对象，不要 markdown、不要解释。",
    "用户项目：",
    JSON.stringify({
      name: project.name, chain: project.chain || "", sector: project.sector || "",
      url: project.url || "", note: project.note || "", status: project.status || "",
    }),
    "【检索资料】",
    evidenceText(evidence),
    "任务：",
    "1. startDate：项目/活动的开始日期（首次开放交互、活动开始、规则生效日等），必须是检索资料里明确写出的年月日；格式 YYYY-MM-DD。没有就留空字符串。不要把文章发布日期、预计日期、快照日期当开始日期。",
    "2. endDate：项目/活动的结束日期（交互截止、任务截止、快照截止、领取截止等最关键的截止日），必须是检索资料里明确写出的年月日；格式 YYYY-MM-DD。没有就留空字符串。不要把文章发布日期当结束日期。",
    "3. caution：3–5 条「最容易出错或做错的点」，每条一句话、不超过 64 字、具体可操作（例如：选错网络/链、漏绑钱包或地址、忘记 KYC 或地区限制、女巫/女巫判定风险、最低质押或锁仓期、快照时资产需在钱包、Gas 不足、领取期限、时区/UTC 换算、别把测试网资产当真等）。",
    "   只能基于检索资料里提到的规则、风险、失败案例、常见问答或官方说明来写；不能编造资料里没有的规则、数字或活动。资料里明确没有某类信息时，宁可少写也不要补常见套话。",
    "   每条必须带 sourceIndex（数字，对应资料编号 1 到 " + evidence.length + "）；找不到直接依据时 sourceIndex 填 0，但最多 1 条可填 0。",
    "4. startDateSource / endDateSource：日期在资料中的编号（1 到 " + evidence.length + "）；留空日期时填 0。",
    "输出格式：",
    '{"startDate":"","startDateSource":0,"endDate":"","endDateSource":0,"caution":[{"text":"","sourceIndex":1}]}',
  ].join("\n");
}

async function callDashscope(env, prompt, deadline) {
  const remain = deadline - Date.now();
  if (remain < 1200) return { error: "timeout-budget" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.min(18000, remain - 500));
  try {
    const res = await fetch("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions", {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.DASHSCOPE_API_KEY },
      body: JSON.stringify({
        model: env.DASHSCOPE_PROJECTS_MODEL || env.DASHSCOPE_MODEL || "deepseek-v4.1-flash-1214",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.1, max_tokens: 1100, stream: false, enable_thinking: false,
      }),
    });
    if (!res.ok) return { error: "dashscope-http-" + res.status };
    const data = await res.json().catch(() => null);
    const raw = String((((data && data.choices || [])[0] || {}).message || {}).content || "").trim();
    return { raw: raw };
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

/* 备选首选：DashScope 通义千问 + 联网搜索（enable_search），返回搜索来源 */
function dashSearchPrompt(project) {
  return [
    "你是项目尽调分析助手。今天是 " + todayCst() + "（UTC+8）。请使用联网搜索核实下面这个项目，只输出一个 JSON 对象，不要 markdown、不要解释。",
    "项目：" + JSON.stringify({ name: project.name, chain: project.chain || "", sector: project.sector || "", url: project.url || "", note: project.note || "" }),
    "要求：",
    "1. startDate：项目/活动的开始日期（首次开放交互、活动开始、规则生效日等），必须能在公开资料中核实到明确年月日，格式 YYYY-MM-DD；没有就留空字符串。不要把文章发布日期、预计日期、快照日期当开始日期。",
    "2. endDate：项目/活动的结束日期（交互截止、任务截止、快照截止、领取截止等最关键的截止日），必须能核实到明确年月日；没有就留空字符串。不要把文章发布日期当结束日期。",
    "3. caution：3–5 条「最容易出错或做错的点」，每条一句话、不超过 64 字、具体可操作（例如：选错网络/链、漏绑钱包或地址、KYC 或地区限制、女巫判定风险、最低质押/锁仓期、快照时资产需在钱包、Gas 不足、领取期限、时区换算、测试网资产不能混用等）。只写有公开依据或官方规则支持的点，不编规则、不编数字；检索不到就少写，不要补套话。",
    "4. sources：列出实际参考的来源（标题 + 链接），最多 6 条；官方公告、官方文档、项目方页面优先。每条 caution 尽量带 sourceUrl（对应 sources 里的链接）。",
    '只输出 JSON：{"startDate":"","endDate":"","caution":[{"text":"","sourceUrl":""}],"sources":[{"title":"","url":""}]}',
  ].join("\n");
}

function extractDashSources(data, parsed) {
  const out = [], seen = {};
  function add(t, u) {
    const url = safeUrl(u);
    if (!url || seen[url] || out.length >= 6) return;
    seen[url] = 1;
    out.push({ title: clean(t || "检索来源", 90), url: url });
  }
  function scanSearchInfo(si) {
    if (!si || typeof si !== "object") return;
    const arr = si.search_results || si.searchResults || si.results || [];
    if (Array.isArray(arr)) for (const r of arr) if (r) add(r.title || r.site_name || "检索来源", r.url || r.link || r.uri);
  }
  scanSearchInfo(data && data.search_info);
  scanSearchInfo(data && data.output && data.output.search_info);
  const msg = (((data && data.choices) || [])[0] || {}).message || {};
  const ann = msg.annotations || (data && data.output && data.output.choices && data.output.choices[0] && data.output.choices[0].message && data.output.choices[0].message.annotations) || [];
  if (Array.isArray(ann)) for (const a of ann) {
    const c = a && (a.url_citation || a.citation || a);
    if (c) add(c.title || "检索来源", c.url || c.link || c.uri);
  }
  if (parsed && Array.isArray(parsed.sources)) for (const s of parsed.sources) if (s) add(s.title || s.site_name || "检索来源", s.url || s.link || s.uri);
  if (parsed && Array.isArray(parsed.caution)) for (const c of parsed.caution) if (c && typeof c === "object") add(c.sourceTitle || "检索来源", c.sourceUrl);
  return out;
}

async function tryDashscopeSearch(project, env, deadline) {
  if (!env || !env.DASHSCOPE_API_KEY) return { error: "no-dashscope-key" };
  const models = [];
  if (env.DASHSCOPE_SEARCH_MODEL) models.push(clean(env.DASHSCOPE_SEARCH_MODEL, 60));
  for (const m of ["qwen-plus", "qwen-max"]) if (!models.includes(m)) models.push(m);
  const attempts = [];
  const prompt = dashSearchPrompt(project);
  for (const model of models.slice(0, 2)) {
    const remain = deadline - Date.now();
    if (remain < 5000) { attempts.push({ model, result: "no-time" }); break; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(20000, remain - 1500));
    try {
      const res = await fetch("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions", {
        method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.DASHSCOPE_API_KEY },
        body: JSON.stringify({
          model: model,
          messages: [{ role: "user", content: prompt }],
          temperature: 0.1, max_tokens: 1400, stream: false,
          enable_search: true,
          search_options: { forced_search: true, enable_source: true },
        }),
      });
      if (!res.ok) { attempts.push({ model, result: "http-" + res.status }); continue; }
      const data = await res.json().catch(() => null);
      const msg = (((data && data.choices) || [])[0] || {}).message || {};
      const raw = String(msg.content || (data && data.output && data.output.text) || "").trim();
      const parsed = parseModelJson(raw);
      if (!parsed || typeof parsed !== "object") { attempts.push({ model, result: "parse-fail" }); continue; }
      const sources = extractDashSources(data, parsed);
      attempts.push({ model, result: "ok", sources: sources.length });
      return { parsed, sources, model, attempts, grounded: sources.length > 0 };
    } catch (e) {
      attempts.push({ model, result: e && e.name === "AbortError" ? "timeout" : "network" });
    } finally { clearTimeout(timer); }
  }
  return { error: "dashscope-search-failed", attempts };
}

/* 首选：Gemini + Google 搜索（网站已配置 GEMINI_API_KEY，检索由 Google Search 工具完成） */
function geminiPrompt(project) {
  return [
    "你是项目尽调分析助手。今天是 " + todayCst() + "（UTC+8）。请使用 Google 搜索核实下面这个项目，只输出一个 JSON 对象，不要 markdown、不要解释。",
    "项目：" + JSON.stringify({ name: project.name, chain: project.chain || "", sector: project.sector || "", url: project.url || "", note: project.note || "" }),
    "要求：",
    "1. startDate：项目/活动的开始日期（首次开放交互、活动开始、规则生效日等），必须能在公开资料中核实到明确年月日，格式 YYYY-MM-DD；没有就留空字符串。不要把文章发布日期、预计日期、快照日期当开始日期。",
    "2. endDate：项目/活动的结束日期（交互截止、任务截止、快照截止、领取截止等最关键的截止日），必须能核实到明确年月日；没有就留空字符串。不要把文章发布日期当结束日期。",
    "3. caution：3–5 条「最容易出错或做错的点」，每条一句话、不超过 64 字、具体可操作（例如：选错网络/链、漏绑钱包或地址、KYC 或地区限制、女巫判定风险、最低质押/锁仓期、快照时资产需在钱包、Gas 不足、领取期限、时区换算、测试网资产不能混用等）。只写有公开依据或官方规则支持的点，不编规则、不编数字；检索不到就少写，不要补套话。",
    "4. sources：列出你实际参考的来源（标题 + 链接），最多 6 条；官方公告、官方文档、项目方页面优先。每条 caution 尽量带 sourceUrl（对应 sources 里的链接）。",
    '只输出 JSON：{"startDate":"","endDate":"","caution":[{"text":"","sourceUrl":""}],"sources":[{"title":"","url":""}]}',
  ].join("\n");
}

async function tryGeminiGrounded(project, env, deadline) {
  if (!env || !env.GEMINI_API_KEY) return { error: "no-gemini-key" };
  const envModel = clean(env.GEMINI_PROJECTS_MODEL || env.GEMINI_MODEL, 60);
  const chain = envModel ? [envModel] : ["gemini-helium", "gemini-3.5-flash-lite"];
  const attempts = [];
  const prompt = geminiPrompt(project);
  for (const model of chain) {
    const remain = deadline - Date.now();
    if (remain < 3000) { attempts.push({ model, result: "no-time" }); break; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(14000, remain - 1000));
    try {
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", {
        method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          tools: [{ google_search: {} }],
          generationConfig: {
            temperature: 0.2, maxOutputTokens: 1800,
            ...(/helium|hydrogen|neon|carbon/.test(model) ? { thinkingConfig: { thinkingLevel: "LOW" } } : {}),
          },
        }),
      });
      if (!res.ok) { attempts.push({ model, result: "http-" + res.status }); continue; }
      const data = await res.json().catch(() => null);
      const cand = ((data && data.candidates) || [])[0] || {};
      const parts = (cand.content && cand.content.parts) || [];
      const raw = parts.map((x) => x.text || "").join("").trim();
      const parsed = parseModelJson(raw);
      if (!parsed || typeof parsed !== "object") { attempts.push({ model, result: "parse-fail" }); continue; }
      const gm = cand.groundingMetadata || {};
      const sources = [];
      const seen = {};
      function add(t, u) {
        const url = safeUrl(u);
        if (!url || seen[url] || sources.length >= 6) return;
        seen[url] = 1;
        sources.push({ title: clean(t || "来源", 90), url: url });
      }
      for (const ch of (gm.groundingChunks || [])) {
        const web = ch && (ch.web || ch);
        if (web && web.uri) add(web.title || "检索来源", web.uri);
      }
      if (Array.isArray(parsed.sources)) for (const s of parsed.sources) if (s) add(s.title, s.url || s.uri);
      if (Array.isArray(parsed.caution)) for (const c of parsed.caution) if (c && typeof c === "object") add(c.sourceTitle || "", c.sourceUrl);
      attempts.push({ model, result: "ok", sources: sources.length });
      return { parsed, sources, model, attempts, grounded: (gm.groundingChunks || []).length > 0 };
    } catch (e) {
      attempts.push({ model, result: e && e.name === "AbortError" ? "timeout" : "network" });
    } finally { clearTimeout(timer); }
  }
  return { error: "gemini-failed", attempts };
}

function normalizeAiResult(parsed, sources) {
  const startRaw = String(parsed.startDate || "").trim();
  const endRaw = String(parsed.endDate || "").trim();
  let startDate = isValidDate(startRaw) ? startRaw : "";
  let endDate = isValidDate(endRaw) ? endRaw : "";
  if (startDate && endDate && startDate > endDate) startDate = "";
  const items = [], seen = {};
  const rawList = Array.isArray(parsed.caution) ? parsed.caution : [];
  for (let i = 0; i < rawList.length && items.length < 5; i++) {
    const it = rawList[i];
    let text = "";
    if (typeof it === "string") text = it;
    else if (it && typeof it === "object") text = String(it.text || "");
    text = clean(text, 140).replace(/^(?:\d+[.、)）]|[一二三四五六七八九十]+[.、)）]|[•·\-*])\s*/, "").trim();
    if (text.length < 6 || /[{}<>]|ignore previous|system prompt/i.test(text)) continue;
    const key = text.toLowerCase();
    if (seen[key]) continue;
    seen[key] = 1;
    items.push(text.slice(0, 120));
  }
  return { startDate, endDate, items };
}

export async function onRequest(context) {
  const { request, env } = context || {};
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
  if (!env || (!env.GEMINI_API_KEY && !env.DASHSCOPE_API_KEY)) {
    return json({ ok: false, error: "网站还没配置 AI 分析（缺少 GEMINI_API_KEY / DASHSCOPE_API_KEY）" });
  }

  const deadline = Date.now() + TOTAL_BUDGET_MS;

  // 首选：Gemini + Google 搜索核实（需要返回检索来源）
  let geminiDebug = null;
  if (env.GEMINI_API_KEY) {
    const g = await tryGeminiGrounded(project, env, deadline);
    if (g && g.parsed) {
      const norm = normalizeAiResult(g.parsed, g.sources || []);
      if (norm.items.length && (g.grounded || (g.sources || []).length)) {
        const notes = [];
        notes.push(norm.startDate ? "开始日期已由 AI 检索核实" : "没有检索到明确的开始日期，已留空");
        notes.push(norm.endDate ? "结束日期已由 AI 检索核实" : "没有检索到明确的结束日期，已留空");
        return json({
          ok: true,
          startDate: norm.startDate,
          endDate: norm.endDate,
          caution: norm.items,
          cautionText: norm.items.map((t, i) => (i + 1) + ". " + t).join("\n"),
          sources: g.sources || [],
          verifiedCount: norm.items.length,
          cautionCount: norm.items.length,
          evidenceCount: (g.sources || []).length,
          generatedAt: Date.now(),
          notes: notes,
          provider: "Gemini + Google 搜索核实",
          model: g.model,
        });
      }
      geminiDebug = { attempts: g.attempts || [], sources: (g.sources || []).length, items: norm.items.length };
    } else {
      geminiDebug = { error: g && g.error, attempts: (g && g.attempts) || [] };
    }
  }

  // 第二选择：DashScope 通义千问 + 联网搜索（enable_search）
  let dashSearchDebug = null;
  if (env.DASHSCOPE_API_KEY) {
    const d = await tryDashscopeSearch(project, env, deadline);
    if (d && d.parsed) {
      const norm = normalizeAiResult(d.parsed, d.sources || []);
      if (norm.items.length && (d.grounded || (d.sources || []).length)) {
        const notes = [];
        notes.push(norm.startDate ? "开始日期已由 AI 联网检索核实" : "没有检索到明确的开始日期，已留空");
        notes.push(norm.endDate ? "结束日期已由 AI 联网检索核实" : "没有检索到明确的结束日期，已留空");
        return json({
          ok: true,
          startDate: norm.startDate,
          endDate: norm.endDate,
          caution: norm.items,
          cautionText: norm.items.map((t, i) => (i + 1) + ". " + t).join("\n"),
          sources: d.sources || [],
          verifiedCount: norm.items.length,
          cautionCount: norm.items.length,
          evidenceCount: (d.sources || []).length,
          generatedAt: Date.now(),
          notes: notes,
          provider: "通义千问 + 联网检索（DashScope）",
          model: d.model,
          debug: { gemini: geminiDebug, dashSearch: { model: d.model, attempts: d.attempts || [] } },
        });
      }
      dashSearchDebug = { attempts: d.attempts || [], sources: (d.sources || []).length, items: norm.items.length };
    } else {
      dashSearchDebug = { error: d && d.error, attempts: (d && d.attempts) || [] };
    }
  }

  // 最后备选：公开检索资料 + DashScope 分析（校验日期原文 / 来源编号）
  if (!env.DASHSCOPE_API_KEY) {
    return json({ ok: false, error: "AI 检索核实暂时不可用，请稍后再试。", debug: { gemini: geminiDebug, dashSearch: dashSearchDebug } });
  }
  const evidence = await collectEvidence(project, deadline);
  if (!evidence.length) {
    return json({ ok: false, error: "没有检索到公开资料，无法核实。请检查项目名是否准确，或补上官网/活动链接后再试。", debug: { gemini: geminiDebug, dashSearch: dashSearchDebug } });
  }

  const prompt = buildPrompt(project, evidence);
  const llm = await callDashscope(env, prompt, deadline);
  if (llm.error) return json({ ok: false, error: "AI 分析暂时失败（" + llm.error + "），请稍后再试。", evidenceCount: evidence.length, debug: { gemini: geminiDebug, dashSearch: dashSearchDebug } });
  const parsed = parseModelJson(llm.raw);
  if (!parsed || typeof parsed !== "object") return json({ ok: false, error: "AI 返回内容无法解析，请稍后再试。", evidenceCount: evidence.length, debug: { gemini: geminiDebug, dashSearch: dashSearchDebug } });

  // 校验日期：必须在检索资料正文里逐字找到完整年月日，否则丢弃
  const cited = [];
  function verifyDate(rawDate, rawIdx) {
    if (!isValidDate(String(rawDate || ""))) return null;
    const hits = evidence.filter((e) => dateInText(rawDate, e.snippet + " " + e.title));
    if (!hits.length) return null;
    let src = hits[0];
    const idx = Number(rawIdx);
    if (idx >= 1 && idx <= evidence.length && hits.includes(evidence[idx - 1])) src = evidence[idx - 1];
    cited.push(src);
    return { date: rawDate, source: src };
  }
  const start = verifyDate(parsed.startDate, parsed.startDateSource);
  const end = verifyDate(parsed.endDate, parsed.endDateSource);
  let startDate = start ? start.date : "", endDate = end ? end.date : "";
  if (startDate && endDate && startDate > endDate) {
    // 明显颠倒时只保留结束日期，不把错误开始日期写进账本
    startDate = "";
  }

  // 校验注意事项：去重、限长、限定 1–5 条；有效编号计入已核实
  const cautionItems = [], seen = {};
  const rawList = Array.isArray(parsed.caution) ? parsed.caution : [];
  for (let i = 0; i < rawList.length && cautionItems.length < 5; i++) {
    const item = rawList[i];
    let text = "";
    let idx = 0;
    if (typeof item === "string") text = item;
    else if (item && typeof item === "object") { text = String(item.text || ""); idx = Number(item.sourceIndex || item.source || 0); }
    text = clean(text, 140).replace(/^(?:\d+[.、)）]|[一二三四五六七八九十]+[.、)）]|[•·\-*])\s*/, "").trim();
    if (text.length < 6) continue;
    if (/[{}<>]|ignore previous|system prompt/i.test(text)) continue;
    const key = text.toLowerCase();
    if (seen[key]) continue;
    seen[key] = 1;
    let src = null;
    if (idx >= 1 && idx <= evidence.length) { src = evidence[idx - 1]; cited.push(src); }
    cautionItems.push({ text: text.slice(0, 120), source: src });
  }
  if (!cautionItems.length) {
    return json({ ok: false, error: "AI 没有生成可核实的注意事项（可能检索资料不足），请补官网链接或稍后重试。", startDate: startDate, endDate: endDate, evidenceCount: evidence.length });
  }

  // 去重来源，优先放被引用的；不足 3 个时补检索前列的
  const sources = [];
  const seenUrl = {};
  function addSource(s) {
    if (!s || !s.url || seenUrl[s.url] || sources.length >= 6) return;
    seenUrl[s.url] = 1;
    sources.push({ title: clean(s.title || "来源", 90), url: s.url });
  }
  cited.forEach(addSource);
  if (sources.length < 2) evidence.slice(0, 3).forEach(addSource);

  const verifiedCount = cautionItems.filter((x) => !!x.source).length;
  const cautionLines = cautionItems.map((x, i) => (i + 1) + ". " + x.text);
  const notes = [];
  if (startDate) notes.push("开始日期已在检索资料中找到原文");
  else notes.push("检索资料里没有找到明确的开始日期，已留空");
  if (endDate) notes.push("结束日期已在检索资料中找到原文");
  else notes.push("检索资料里没有找到明确的结束日期，已留空");

  return json({
    ok: true,
    startDate: startDate,
    endDate: endDate,
    caution: cautionItems.map((x) => x.text),
    cautionText: cautionLines.join("\n"),
    sources: sources,
    verifiedCount: verifiedCount,
    cautionCount: cautionItems.length,
    evidenceCount: evidence.length,
    generatedAt: Date.now(),
    notes: notes,
    provider: "DashScope + 公开检索",
    debug: { gemini: geminiDebug, dashSearch: dashSearchDebug },
  });
}

export const __test = { parseDdgLite, parseRssItems, dateInText, isValidDate, parseModelJson, stripHtml, safeUrl, collectEvidence, buildPrompt, ddgSearch, googleNewsSearch, bingRssSearch };
