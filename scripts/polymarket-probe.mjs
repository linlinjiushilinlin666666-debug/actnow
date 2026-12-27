// Round4 Polymarket概率/量/结算探针(公开Gamma API免钥,只读模拟不下单)
// 隐含概率=outcomePrices,量=volume24hr,结算=endDate+resolutionSource明示。
const r = await fetch("https://gamma-api.polymarket.com/markets?limit=20&active=true&closed=false&order=volume24hr&ascending=false");
const rows = r.ok ? await r.json() : [];
const out = (Array.isArray(rows) ? rows : []).slice(0, 10).map((m) => {
  let prices = null, outcomes = null;
  try { prices = JSON.parse(m.outcomePrices || "null"); } catch {}
  try { outcomes = JSON.parse(m.outcomes || "null"); } catch {}
  return { question: m.question, outcomes, impliedProb: prices,
    volume24hr: m.volume24hr != null ? Number(m.volume24hr) : null,
    liquidity: m.liquidity != null ? Number(m.liquidity) : null,
    endDate: m.endDate, resolutionSource: m.resolutionSource || "未明写(结算风险)" };
});
console.log(JSON.stringify({ at: new Date().toISOString(), httpOk: r.ok,
  count: out.length, markets: out,
  backtestNote: "回测须用历史价格序列+结算结果扣费,本探针只验概率/量/结算字段可得,不编收益" }, null, 2));
