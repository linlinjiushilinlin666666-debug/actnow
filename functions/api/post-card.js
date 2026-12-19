// ActNow 推送配图：观点卡 PNG，供 WxPusher HTML 消息 <img> 引用。
// 2026-12-20 实测 WxPusher 详情不显示 SVG，故默认输出 PNG：内部先生成 SVG，
// 服务端经 wsrv.nl 图片代理转 PNG 后以本站域名返回（图片 URL 不变，Worker 无需重粘）；
// ?format=svg 返回 SVG 源（供转换服务抓取，也可调试）；转换失败回退 SVG 不中断推送。
// 评估过 resvg-wasm：本站无构建配置、还需内嵌中文字体，落地成本高；纯 JS 自绘需字形图集。
// wsrv.nl 实测中文渲染正常（Noto CJK），且有边缘缓存兜底降低依赖。
// 设计（2026-12-20 用户定稿）：观点鲜明易懂、简要文本核心示意——
// 大标题一句话核心判断 + 关键数字大字 + 方向箭头红绿 + 传导链条三格（事件→影响→应对），
// 不堆小字。参数 headline/event/impact/action/stance 由 market-scan 草稿生成时同步产出；
// coin/px/chg24/funding/bias 为真实数据，缺失显示 --，不编造。纯 SVG text，不用 foreignObject。
function esc(s) { return String(s ?? "").replace(/[<>&"']/g, c => ({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;","'":"&#39;"}[c])); }
function num(v, d=2, suffix="") { const n = Number(v); return Number.isFinite(n) ? ((n>=0&&suffix==="%")?"+":"") + n.toFixed(d) + suffix : "--"; }
// 按字数折行（中文为主），返回最多 maxLines 行，超出截断加省略号
function wrap(s, perLine, maxLines) {
  const t = String(s || "").trim();
  const lines = [];
  for (let i = 0; i < t.length && lines.length < maxLines; i += perLine) lines.push(t.slice(i, i + perLine));
  if (t.length > perLine * maxLines && lines.length) lines[lines.length - 1] = lines[lines.length - 1].slice(0, perLine - 1) + "…";
  return lines.length ? lines : [""];
}
function textLines(lines, x, y, size, lh, fill, weight, anchor="start") {
  return lines.map((ln, i) =>
    `<text x="${x}" y="${y + i * lh}" font-family="'PingFang SC','Microsoft YaHei',sans-serif" font-size="${size}"${weight ? ` font-weight="${weight}"` : ""} fill="${fill}" text-anchor="${anchor}">${esc(ln)}</text>`
  ).join("");
}
export async function onRequest(context) {
  const { request } = context;
  const u = new URL(request.url), q = u.searchParams;
  const coin = (q.get("coin") || "BTC").slice(0, 10);
  const headline = (q.get("headline") || q.get("title") || "消息先动情绪，价格确认再跟").slice(0, 30);
  const event = (q.get("event") || "市场消息").slice(0, 16);
  const impact = (q.get("impact") || "情绪先动").slice(0, 16);
  const action = (q.get("action") || "等确认，不追").slice(0, 16);
  const stance = ["up", "down", "neutral"].includes(q.get("stance")) ? q.get("stance") : "neutral";
  const px = Number(q.get("px"));
  const pxTxt = Number.isFinite(px) ? "$" + px.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "--";
  const chg = Number(q.get("chg24"));
  const chgTxt = Number.isFinite(chg) ? (chg >= 0 ? "+" : "") + chg.toFixed(2) + "%" : "--";
  // 方向：stance 决定箭头与主色（涨绿跌红、中性紫），与 24h 涨跌分开呈现不混淆
  const dir = stance === "up" ? { arrow: "▲", color: "#2ebd85", label: "偏多" }
    : stance === "down" ? { arrow: "▼", color: "#f6465d", label: "偏空/防守" }
    : { arrow: "◆", color: "#a99fd6", label: "中性观察" };
  const chgColor = Number.isFinite(chg) && chg < 0 ? "#f6465d" : "#2ebd85";
  const headLines = wrap(headline, 12, 2);
  const box = (x, label, txt) => `
<rect x="${x}" y="430" width="288" height="118" rx="18" fill="#ffffff" fill-opacity="0.07" stroke="#ffffff" stroke-opacity="0.16"/>
<text x="${x + 144}" y="468" font-family="'PingFang SC','Microsoft YaHei',sans-serif" font-size="26" fill="#a99fd6" text-anchor="middle">${label}</text>
${textLines(wrap(txt, 7, 2), x + 144, 508, 34, 40, "#ffffff", "bold", "middle")}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="608" viewBox="0 0 1080 608">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#17142b"/><stop offset="1" stop-color="#2a1e4f"/></linearGradient></defs>
<rect width="1080" height="608" fill="url(#g)"/>
<rect x="0" y="0" width="14" height="608" fill="${dir.color}"/>
<text x="64" y="70" font-family="'PingFang SC','Microsoft YaHei',sans-serif" font-size="30" fill="#a99fd6">ActNow 观点卡 · $${esc(coin)}</text>
<text x="1016" y="70" font-family="'PingFang SC','Microsoft YaHei',sans-serif" font-size="34" font-weight="bold" fill="${dir.color}" text-anchor="end">${dir.arrow} ${dir.label}</text>
${textLines(headLines, 64, 158, 74, 88, "#ffffff", "bold")}
<text x="64" y="${headLines.length > 1 ? 356 : 300}" font-family="'PingFang SC','Microsoft YaHei',sans-serif" font-size="88" font-weight="bold" fill="${chgColor}">${esc(chgTxt)}</text>
<text x="560" y="${headLines.length > 1 ? 356 : 300}" font-family="'PingFang SC','Microsoft YaHei',sans-serif" font-size="52" fill="#e8e4ff">现价 ${esc(pxTxt)}</text>
<text x="64" y="404" font-family="'PingFang SC','Microsoft YaHei',sans-serif" font-size="32" fill="#cfc8f5">24h涨跌 · 费率年化 ${esc(num(q.get("funding"), 1, "%"))} · 偏离三天均线 ${esc(num(q.get("bias"), 2, "%"))}</text>
${box(64, "事件", event)}
<text x="368" y="502" font-size="44" fill="${dir.color}" text-anchor="middle">→</text>
${box(396, "影响", impact)}
<text x="700" y="502" font-size="44" fill="${dir.color}" text-anchor="middle">→</text>
${box(728, "应对", action)}
<text x="64" y="586" font-family="'PingFang SC','Microsoft YaHei',sans-serif" font-size="24" fill="#8f86bd">个人观点，仓位自己管</text>
</svg>`;
  const svgResp = (why) => new Response(svg, { headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=300", ...(why ? { "X-Card-Fallback": String(why).slice(0, 120) } : {}) } });
  if (q.get("format") === "svg") return svgResp();
  // PNG：先查边缘缓存，未命中经 wsrv.nl 把本站 SVG 源转 PNG
  const cacheKey = new Request(u.origin + u.pathname + "?" + new URLSearchParams([...q].filter(([k]) => k !== "format")).toString());
  try {
    const cache = caches.default;
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
    const src = new URL(u.pathname, u.origin);
    for (const [k, v] of q) if (k !== "format") src.searchParams.set(k, v);
    src.searchParams.set("format", "svg");
    const conv = "https://wsrv.nl/?url=" + encodeURIComponent(src.host + src.pathname + src.search) + "&output=png";
    const r = await fetch(conv, { signal: AbortSignal.timeout(10000), headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "Accept": "image/png,image/*" } });
    if (!r.ok) return svgResp("wsrv-" + r.status);
    const buf = new Uint8Array(await r.arrayBuffer());
    // 校验 PNG 魔数，转换服务返回错误页时回退 SVG
    if (buf.length < 8 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return svgResp("bad-magic");
    const resp = new Response(buf, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
    if (context.waitUntil) context.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  } catch (e) {
    return svgResp("err-" + (e && e.message));
  }
}
