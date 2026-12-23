// AI 机会雷达 · SEC EDGAR 事件卡（只读）
// 默认模式：browse-edgar Atom 最新申报流（8-K 为主，合并 10-Q/10-K/S-1），
//   按申报时间倒序取最近 20 条。?form=8-K 可只看单一表格。
// ?q=index 模式：efts.sec.gov 全文检索近 180 天指数调整相关 8-K
//   （index reconstitution / S&P Dow Jones Indices 等关键词），无结果如实空。
// SEC 要求 UA 带公司名+联系邮箱格式；边缘缓存 15 分钟，源站失败回退 stale。

const SEC_UA = {
  "user-agent": "ActNow Radar admin@actnow-cwi.pages.dev",
  accept: "application/atom+xml, application/json",
};
const FORMS = ["8-K", "10-Q", "10-K", "S-1"];
const INDEX_KEYWORDS = [
  '"index reconstitution"',
  '"S&P Dow Jones Indices"',
  '"added to the S&P"',
  '"Nasdaq-100 Index" annual changes',
];
const CACHE_MS = 15 * 60 * 1000;

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function decodeEntities(s) {
  return String(s || "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
}

// browse-edgar Atom：count 只接受 10/20/30/.../100/500
async function fetchLatestByForm(form, count) {
  const url = "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=" +
    encodeURIComponent(form) + "&owner=include&count=" + count + "&output=atom";
  const r = await fetch(url, { headers: SEC_UA });
  if (!r.ok) throw new Error(form + " http " + r.status);
  const xml = await r.text();
  const items = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const title = decodeEntities((e.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "").trim();
    const link = decodeEntities((e.match(/<link[^>]*href="([^"]+)"/) || [])[1] || "");
    const updated = ((e.match(/<updated>([\s\S]*?)<\/updated>/) || [])[1] || "").trim();
    const summary = decodeEntities((e.match(/<summary[^>]*>([\s\S]*?)<\/summary>/) || [])[1] || "");
    const accession = ((summary.match(/AccNo:\s*<\/b>\s*([\d-]+)/) || [])[1]) ||
      ((e.match(/accession-number=([\d-]+)/) || [])[1]) || null;
    // 标题形如 "8-K - Company Name (0001234567) (Filer)"
    const tm = title.match(/^(\S+)\s+-\s+(.+?)\s+\(\d+\)/);
    const filed = (summary.match(/Filed:\s*<\/b>\s*([\d-]+)/) || [])[1] || null;
    const itemList = Array.from(summary.matchAll(/Item\s+([\d.]+):\s*([^<]+)/g))
      .map((x) => "Item " + x[1] + ": " + x[2].trim());
    const actualForm = tm ? tm[1] : form;
    // type=S-1 会带出 S-11 等前缀匹配，只保留本表及 /A 修正案
    if (actualForm !== form && actualForm !== form + "/A") continue;
    items.push({
      company: tm ? tm[2].trim() : title,
      form: actualForm,
      filedAt: updated || filed,
      filedDate: filed,
      link: link || null,
      accession,
      items: itemList.length ? itemList : undefined,
    });
  }
  return items;
}

async function fetchLatest(formFilter) {
  const forms = formFilter ? [formFilter] : FORMS;
  const errors = [];
  const all = [];
  const results = await Promise.all(forms.map((f) =>
    fetchLatestByForm(f, f === "8-K" ? 40 : 10).catch((e) => { errors.push(String(e.message || e)); return []; })));
  results.forEach((list) => all.push(...list));
  if (!all.length && errors.length) throw new Error(errors.join("; "));
  const seen = new Set();
  const deduped = all.filter((x) => {
    const k = x.accession || x.link;
    if (!k || seen.has(k)) return false;
    seen.add(k); return true;
  });
  deduped.sort((a, b) => String(b.filedAt || "").localeCompare(String(a.filedAt || "")));
  return { items: deduped.slice(0, 20), errors };
}

// efts 全文检索：相关性排序，靠 180 天日期窗保证时效，再本地按 file_date 倒序
async function fetchIndexEvents() {
  const end = new Date();
  const start = new Date(end.getTime() - 180 * 86400000);
  const fmt = (d) => d.toISOString().slice(0, 10);
  const errors = [];
  const byAccession = new Map();
  await Promise.all(INDEX_KEYWORDS.map(async (kw) => {
    const url = "https://efts.sec.gov/LATEST/search-index?q=" + encodeURIComponent(kw) +
      "&dateRange=custom&startdt=" + fmt(start) + "&enddt=" + fmt(end) + "&forms=8-K";
    try {
      const r = await fetch(url, { headers: SEC_UA });
      if (!r.ok) throw new Error(kw + " http " + r.status);
      const data = await r.json();
      const hits = (data && data.hits && data.hits.hits) || [];
      for (const h of hits) {
        const s = h._source || {};
        if (!s.adsh || byAccession.has(s.adsh)) continue;
        const cik = String((s.ciks && s.ciks[0]) || "").replace(/^0+/, "");
        const name = String((s.display_names && s.display_names[0]) || "")
          .replace(/\s*\(CIK[^)]*\)\s*$/, "").replace(/\s{2,}/g, " ").trim();
        byAccession.set(s.adsh, {
          company: name || null,
          form: s.form || "8-K",
          filedAt: s.file_date || null,
          filedDate: s.file_date || null,
          link: cik
            ? "https://www.sec.gov/Archives/edgar/data/" + cik + "/" +
              s.adsh.replace(/-/g, "") + "/" + s.adsh + "-index.htm"
            : null,
          accession: s.adsh,
          fileType: s.file_type || null,
          keyword: kw,
        });
      }
    } catch (e) { errors.push(String(e.message || e)); }
  }));
  if (!byAccession.size && errors.length === INDEX_KEYWORDS.length)
    throw new Error(errors.join("; "));
  const items = Array.from(byAccession.values())
    .sort((a, b) => String(b.filedAt || "").localeCompare(String(a.filedAt || "")))
    .slice(0, 20);
  return { items, errors };
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const mode = url.searchParams.get("q") === "index" ? "index" : "latest";
  const formParam = url.searchParams.get("form");
  const formFilter = FORMS.includes(formParam) ? formParam : null;

  let cache = null, cacheKey = null, hit = null;
  try {
    cache = caches.default;
    cacheKey = new Request("https://actnow-cache.local/radar-edgar-" + mode + (formFilter ? "-" + formFilter : ""));
    hit = await cache.match(cacheKey);
    if (hit && Date.now() - Number(hit.headers.get("x-cached-at") || 0) < CACHE_MS) return hit;
  } catch (e) { cache = null; }

  try {
    const { items, errors } = mode === "index"
      ? await fetchIndexEvents()
      : await fetchLatest(formFilter);
    const body = {
      ok: true,
      mode,
      source: mode === "index"
        ? "SEC EDGAR 全文检索 efts.sec.gov（近 180 天 8-K 关键词）"
        : "SEC EDGAR 最新申报流 browse-edgar Atom（" + (formFilter || FORMS.join("/")) + "）",
      fetchedAt: new Date().toISOString(),
      note: mode === "index"
        ? "关键词命中不等于已确认指数调整，须点原文核实；无命中如实为空。"
        : "按申报时间倒序最近 20 条；原文链接为 sec.gov 申报索引页。",
      items,
    };
    if (errors.length) body.partialErrors = errors;
    if (cache && context.waitUntil) {
      const toCache = new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()) },
      });
      context.waitUntil(cache.put(cacheKey, toCache).catch(() => {}));
    }
    return json(body);
  } catch (e) {
    if (hit) {
      const stale = await hit.clone().json().catch(() => null);
      if (stale) { stale.stale = true; stale.note = (stale.note || "") + "（SEC 源站异常，显示缓存）"; return json(stale); }
    }
    return json({ ok: false, mode, error: String((e && e.message) || e), items: [] }, 502);
  }
}
