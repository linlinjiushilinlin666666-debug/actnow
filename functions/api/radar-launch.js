// AI 机会雷达 · 币安打新项目卡聚合（只读，不代签、不自动申购）
// 数据源：币安官方公告公开接口 bapi/composite/v1/public/cms/article/list/query
// 按标题关键词归入五条线：Alpha 空投 / 钱包 TGE / 铸造·Mint / Launchpool / Megadrop / HODLer。
// 链接安全：公告链接只由接口返回的 code 拼 binance.com 官方域名，
// 并在返回前校验 hostname === www.binance.com，防钓鱼仿冒页。
// 口径：Alpha 积分确认走币安 App 本人点；Agentic Wallet 交易 Alpha 代币不计 Alpha 积分。
// 本接口只聚合公告，不承诺自动申购/自动领取。

const HEADERS = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  accept: "application/json",
};

const LINES = [
  { key: "launchpool", label: "Launchpool", re: /launchpool/i },
  { key: "megadrop", label: "Megadrop", re: /megadrop/i },
  { key: "hodler", label: "HODLer 空投", re: /hodler/i },
  { key: "alpha", label: "Alpha 空投", re: /alpha.*(airdrop|tge)|airdrop.*alpha/i },
  { key: "mint", label: "铸造/Mint", re: /\bmint\b|铸造/i },
  { key: "tge", label: "钱包 TGE", re: /\b(pre-?tge|tge)\b/i },
];
// 排除非打新公告：交易大赛、下架移除、已完成分发
const EXCLUDE = /trading competition|will remove|delist|has completed|distribution.*concluded|program has now concluded/i;

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function officialLink(code) {
  if (!/^[a-z0-9]+$/i.test(String(code || ""))) return null;
  const u = new URL("https://www.binance.com/en/support/announcement/detail/" + code);
  return u.hostname === "www.binance.com" ? u.href : null;
}

export async function onRequest() {
  try {
    const r = await fetch(
      "https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=50",
      { headers: HEADERS }
    );
    if (!r.ok) throw new Error("Binance 公告接口 http " + r.status);
    const payload = await r.json();
    const catalogs = (payload.data && payload.data.catalogs) || [];
    const seen = new Set();
    const items = [];
    for (const cat of catalogs) {
      for (const a of cat.articles || []) {
        if (!a || !a.title || seen.has(a.code)) continue;
        if (EXCLUDE.test(a.title)) continue;
        const line = LINES.find((l) => l.re.test(a.title));
        if (!line) continue;
        const link = officialLink(a.code);
        if (!link) continue;
        seen.add(a.code);
        items.push({
          line: line.key,
          lineLabel: line.label,
          title: a.title,
          catalog: cat.catalogName || "",
          releaseDate: a.releaseDate || null,
          announcementUrl: link,
        });
      }
    }
    items.sort((a, b) => (b.releaseDate || 0) - (a.releaseDate || 0));
    // 只把近 120 天的公告放进队列，过期项目不冒充在售窗口；旧公告计数如实回报。
    const cutoff = Date.now() - 120 * 86400000;
    const fresh = items.filter((i) => (i.releaseDate || 0) >= cutoff);
    const staleCount = items.length - fresh.length;
    return json({
      ok: true,
      source: "币安官方公告公开接口（binance.com）",
      fetchedAt: new Date().toISOString(),
      note: "只聚合币安公告目录与官方链接，不自动申购；Alpha 空投/钱包 TGE 多由 Binance Wallet 在 X/币安广场发布、不进公告目录，本接口暂未覆盖，不能据此判断无 Alpha 项目。Alpha 积分确认须在币安 App 本人点，Agentic Wallet 交易 Alpha 代币不计 Alpha 积分。",
      items: fresh.slice(0, 30),
      staleCount,
    });
  } catch (e) {
    return json({ ok: false, error: String(e && e.message || e), items: [] }, 502);
  }
}
