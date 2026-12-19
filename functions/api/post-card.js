// ActNow 推送配图：生成数据卡 SVG，供 WxPusher HTML 消息 <img> 引用。
// 参数 coin/px/chg24/funding/bias/title 均来自 market-scan 真实数据，缺失显示 --，不编造。
function esc(s) { return String(s ?? "").replace(/[<>&"']/g, c => ({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;","'":"&#39;"}[c])); }
function num(v, d=2, suffix="") { const n = Number(v); return Number.isFinite(n) ? n.toFixed(d)+suffix : "--"; }
export async function onRequest({ request }) {
  const u = new URL(request.url), q = u.searchParams;
  const coin = esc((q.get("coin")||"BTC").slice(0,10));
  const title = esc((q.get("title")||"市场触发").slice(0,42));
  const px = Number(q.get("px")); const pxTxt = Number.isFinite(px) ? "$"+px.toLocaleString("en-US",{maximumFractionDigits:2}) : "--";
  const chg = Number(q.get("chg24")); const chgColor = Number.isFinite(chg) && chg < 0 ? "#f6465d" : "#2ebd85";
  const chgTxt = Number.isFinite(chg) ? (chg>=0?"+":"")+chg.toFixed(2)+"%" : "--";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="608" viewBox="0 0 1080 608">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#17142b"/><stop offset="1" stop-color="#2a1e4f"/></linearGradient></defs>
<rect width="1080" height="608" fill="url(#g)"/>
<text x="64" y="96" font-family="sans-serif" font-size="40" fill="#a99fd6">ActNow 触发帖配图</text>
<text x="64" y="190" font-family="sans-serif" font-size="64" font-weight="bold" fill="#ffffff">$${coin} ${esc(pxTxt)}</text>
<text x="64" y="258" font-family="sans-serif" font-size="44" fill="${chgColor}">24h ${esc(chgTxt)}</text>
<text x="64" y="348" font-family="sans-serif" font-size="36" fill="#e8e4ff">资金费率年化 ${esc(num(q.get("funding"),1,"%"))}　偏离三天均线 ${esc(num(q.get("bias"),2,"%"))}</text>
<foreignObject x="64" y="400" width="952" height="130"><div xmlns="http://www.w3.org/1999/xhtml" style="font-family:sans-serif;font-size:34px;line-height:1.35;color:#cfc8f5">${title}</div></foreignObject>
<text x="64" y="566" font-family="sans-serif" font-size="28" fill="#8f86bd">个人观点，仓位自己管</text></svg>`;
  return new Response(svg, { headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
