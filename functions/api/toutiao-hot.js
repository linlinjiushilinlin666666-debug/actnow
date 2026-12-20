// 夏雨今日AI热选题池：聚合头条热榜/百度热搜/B站热门/微博热搜/知乎热榜，筛 AI 相关并给切入角度。
// 官方公开接口优先，微博/知乎官方接口拒绝未登录访问，走公开聚合兜底并如实标注来源状态。
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const AI_KEYS = ["AI","人工智能","大模型","模型","智能体","Agent","机器人","ChatGPT","GPT","Claude","Gemini","DeepSeek","豆包","文心","通义","Kimi","可灵","即梦","Sora","英伟达","芯片","算力","换脸","克隆声音","AI视频","AI音乐","AI绘画","生成式","提示词","自动化","无人驾驶","自动驾驶","具身","人形","数字人","虚拟人","算法","开源模型","推理","多模态","语音合成","AI眼镜","AI手机","AI电脑","AI搜索","AI助手","AI写作","AI编程","AI教育","AI医疗","AI诈骗","深度伪造"];
const ANGLE_RULES = [
  [/诈骗|换脸|克隆|伪造|冒充/, "防诈骗角度：先讲骗局怎么运作，再给回拨/提问/家人确认三步核验"],
  [/机器人|人形|具身/, "生活角度：它能替普通人干什么活、现在还干不了什么，别被演示视频带偏"],
  [/视频|音乐|绘画|可灵|即梦|Sora|整活/, "作品角度：普通人能不能复刻、成本和翻车点在哪，附可执行步骤"],
  [/发布|上线|更新|新版|模型|GPT|Claude|Gemini|DeepSeek|豆包|Kimi/, "实测角度：新功能对上班族到底省哪一步时间，先核发布日期和可用范围再写"],
  [/就业|岗位|裁员|招聘|工作/, "饭碗角度：哪些活先被替代、哪些活反而更值钱，给普通人的应对清单"],
  [/芯片|算力|英伟达/, "通俗角度：不讲股价，讲它为什么影响你手机里AI的速度和价格"],
  [/眼镜|手机|电脑|硬件/, "避坑角度：值不值得买、哪些功能是噱头、免费替代方案是什么"],
  [/教育|学生|作业|考研|学习/, "家长/学生角度：怎么用才不算作弊、怎么核答案对不对"],
];
function angleFor(title) {
  for (const [re, a] of ANGLE_RULES) if (re.test(title)) return a;
  return "实操角度：这事和普通人有什么关系、能直接用上的方法是什么";
}
function isAI(title) {
  const t = title || "";
  return AI_KEYS.some((k) => t.toLowerCase().includes(k.toLowerCase()));
}
async function getJSON(url, referer) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 7000);
  try {
    const r = await fetch(url, { headers: { "user-agent": UA, referer: referer || url, accept: "application/json" }, signal: ctl.signal });
    if (!r.ok) throw new Error("http " + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
}

function extractList(d) {
  const out = [];
  const seen = new Set();
  (function walk(v) {
    if (!v || typeof v !== "object" || out.length >= 80) return;
    if (Array.isArray(v)) { v.forEach(walk); return; }
    const title = v.title || v.word || v.Title || v.name;
    if (typeof title === "string" && title.length > 2 && !seen.has(title)) {
      seen.add(title);
      out.push({ title: title.replace(/\s+/g, " "), hot: v.hot || v.hot_value || v.HotValue || v.hotScore || "", url: v.url || v.link || v.Url || "" });
    }
    Object.values(v).forEach(walk);
  })(d);
  return out.map((x, i) => ({ ...x, rank: i + 1 }));
}
async function loadWithFallback(urls) {
  let lastErr = null;
  for (const u of urls) {
    try {
      const items = extractList(await getJSON(u, u));
      if (items.length) return items;
      lastErr = new Error("empty");
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("all sources failed");
}

async function loadRSS(urls) {
  let lastErr = null;
  for (const u of urls) {
    try {
      const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 7000);
      const r = await fetch(u, { headers: { "user-agent": UA }, signal: ctl.signal });
      clearTimeout(timer);
      if (!r.ok) throw new Error("http " + r.status);
      const xml = await r.text();
      const titles = [...xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/g)].map((m) => m[1].trim());
      const links = [...xml.matchAll(/<item>[\s\S]*?<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/g)].map((m) => m[1].trim());
      if (titles.length) return titles.slice(0, 60).map((title, i) => ({ title, rank: i + 1, hot: "", url: links[i] || "" }));
      lastErr = new Error("empty rss");
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("rss failed");
}
const SOURCES = [
  { id: "toutiao", name: "今日头条热榜", weight: 30, load: () => loadWithFallback(["https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc","https://hot.baiwumm.com/api/toutiao","https://60s.viki.moe/v2/toutiao"])},
  { id: "baidu", name: "百度热搜", weight: 22, load: () => loadWithFallback(["https://top.baidu.com/api/board?platform=wise&tab=realtime","https://hot.baiwumm.com/api/baidu","https://60s.viki.moe/v2/baidu/hot"])},
  { id: "bilibili", name: "B站热门", weight: 16, load: () => loadWithFallback(["https://api.bilibili.com/x/web-interface/popular?ps=50&pn=1","https://hot.baiwumm.com/api/bilibili","https://60s.viki.moe/v2/bilibili"])},
  { id: "weibo", name: "微博热搜", weight: 24, load: () => loadWithFallback(["https://hot.baiwumm.com/api/weibo","https://60s.viki.moe/v2/weibo","https://api.vvhan.com/api/hotlist/wbHot"])},
  { id: "zhihu", name: "知乎热榜", weight: 18, load: () => loadWithFallback(["https://hot.baiwumm.com/api/zhihu","https://60s.viki.moe/v2/zhihu","https://api.vvhan.com/api/hotlist/zhihuHot"])},
  { id: "techmedia", name: "科技媒体", weight: 14, load: () => loadRSS(["https://www.ithome.com/rss/","https://36kr.com/feed"])},
];
function norm(s) { return String(s || "").replace(/[\s，。！？、：；""''《》【】()（）·…—\-]/g, "").toLowerCase(); }
export async function onRequest() {
  const results = await Promise.all(SOURCES.map(async (s) => {
    try {
      const items = (await s.load()).filter((x) => x.title);
      return { source: s, ok: true, count: items.length, items };
    } catch (e) {
      return { source: s, ok: false, count: 0, error: String(e && e.message || e), items: [] };
    }
  }));
  const merged = new Map();
  for (const r of results) {
    for (const it of r.items) {
      const key = norm(it.title).slice(0, 24);
      const score = r.source.weight + Math.max(0, 50 - it.rank);
      const prev = merged.get(key);
      if (prev) { prev.score += score * 0.6; prev.sources.push(r.source.name + "第" + it.rank); }
      else merged.set(key, { title: it.title, url: it.url, hot: it.hot, score: Math.round(score), sources: [r.source.name + "第" + it.rank], ai: isAI(it.title) });
    }
  }
  const all = [...merged.values()].sort((a, b) => b.score - a.score);
  const aiHot = all.filter((x) => x.ai).slice(0, 30).map((x) => ({ ...x, angle: angleFor(x.title) }));
  const body = {
    updated: new Date().toISOString(),
    sources: results.map((r) => ({ name: r.source.name, ok: r.ok, count: r.count, error: r.ok ? "" : r.error })),
    aiHot,
    candidates: aiHot.slice(0, 10),
    allTop: all.slice(0, 20),
    note: "选题先过台账防撞，再核事件日期/来源/数据；热点只作线索，核不实不写。微博/知乎走公开聚合兜底。",
  };
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=600" } });
}
