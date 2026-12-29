// Keenable 搜索线索：羊毛活动发现 / 打新核官方 / 新闻溯源。
// 只作线索，统一标「搜索线索·待核实」，不冒充已核实，不编数据。
// 有 KEENABLE_API_KEY 走 keyed 端点，无 key 走 public；内存缓存防刷，错误如实返回。

const WOOL_PRESETS = {
  yuque: "语雀 淘宝 天猫 活动规则 签到红包 玩法 线上",
  taobao: "淘宝 签到红包 活动规则 线上 领取",
  jd: "京东 活动 红包 签到 规则 线上 领取",
  brand: "品牌 小程序 签到 红包 活动 线上 领取 官方",
};
const OFFLINE = /到店|线下|现场|探店|霸王餐|自提|驻场|当面/;
const ONLINE_OK = /无需到店|不用到店|线上|在线/;

const cache = new Map();
const TTL = { wool: 30 * 60e3, launch: 30 * 60e3, news: 15 * 60e3 };

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=120" },
  });
}

function levelHint(url) {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch { return "三级线索·待核实"; }
  if (/(^|\.)yuque\.com$/.test(host)) return "一级一手提示·语雀官方规则待核";
  if (/(^|\.)(taobao|tmall|jd|binance)\.com$/.test(host) || /(^|\.)binance\.com$/.test(host))
    return "一级一手提示·官方域名待核";
  if (/(^|\.)(x|twitter)\.com$/.test(host)) return "二级线索·官方账号待核实防仿冒";
  if (/(^|\.)(gov\.cn|edu\.cn)$/.test(host)) return "一级一手提示·官方域名待核";
  return "三级线索·待核实";
}

function buildQuery(topic, q, preset) {
  if (topic === "wool") return q ? `${q} 活动 规则 线上 领取 官方` : (WOOL_PRESETS[preset] || WOOL_PRESETS.yuque);
  if (topic === "launch") return `${q} official Binance Agent ID 官方 X 官网 打新`;
  return `${q} 原始出处 发布时间 官方 报道`;
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const topic = (url.searchParams.get("topic") || "").trim();
  const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
  const preset = (url.searchParams.get("preset") || "yuque").trim();
  if (!["wool", "launch", "news"].includes(topic)) return json({ ok: false, message: "topic 须为 wool|launch|news" }, 400);
  if (topic !== "wool" && !q) return json({ ok: false, topic, message: "缺少关键词 q" }, 400);

  const query = buildQuery(topic, q, preset);
  const cacheKey = topic + "|" + query;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < TTL[topic]) return json({ ...hit.payload, cached: true });

  const key = (env.KEENABLE_API_KEY || "").trim();
  const endpoint = key ? "https://api.keenable.ai/v1/search" : "https://api.keenable.ai/v1/search/public";
  const headers = { "content-type": "application/json", "x-keenable-title": "ActNow Clues" };
  if (key) { headers.authorization = `Bearer ${key}`; headers["x-api-key"] = key; }

  let data;
  try {
    const r = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ query, max_results: 8, snippet_max_length: 500, mode: "realtime" }),
    });
    if (r.status === 429) return json({ ok: false, topic, message: "搜索限流，稍后再试" }, 429);
    if (!r.ok) return json({ ok: false, topic, message: "搜索线索暂不可用" }, 502);
    data = await r.json();
  } catch {
    return json({ ok: false, topic, message: "搜索线索暂不可用" }, 502);
  }

  let results = (Array.isArray(data.results) ? data.results : []).map((x) => ({
    title: String(x.title || "").slice(0, 160),
    url: String(x.url || ""),
    snippet: String(x.snippet || "").replace(/\s+/g, " ").slice(0, 500),
    publishedAt: x.published_at || null,
    acquiredAt: x.acquired_at || null,
    levelHint: levelHint(String(x.url || "")),
    label: "搜索线索·待核实",
  })).filter((x) => x.title && /^https?:\/\//.test(x.url));

  // 羊毛只收全程线上：线下类过滤（明确线上/无需到店的保留）
  if (topic === "wool") {
    results = results.filter((x) => {
      const t = x.title + " " + x.snippet;
      return !OFFLINE.test(t) || ONLINE_OK.test(t);
    });
  }
  results = results.slice(0, 6);
  if (!results.length) return json({ ok: false, topic, query, message: "暂未搜到线索" }, 404);

  const payload = {
    ok: true, topic, query, label: "搜索线索·待核实",
    note: topic === "news" ? "按发布时间与原始出处核对是否旧闻/重复，以原文为准"
      : topic === "launch" ? "先核官方域名/X账号防钓鱼，条件以官方为准"
      : "只收全程线上零成本线索，奖励与截止以官方活动页为准",
    source: "Keenable 搜索", results,
  };
  cache.set(cacheKey, { at: Date.now(), payload });
  return json(payload);
}
