// Round4 模拟盘确认入场（0撸模拟，不花真钱，不编收益）
// 规则(探查B验证):候选 流动性≥$30k+1h量≥$10k+非chase+非stale;
// 确认档 流动性≥$50k+量≥$20k+量池比≥0.2+买卖比≥1.3且buys≥30+池龄0.5-24h
// +1h涨幅-20%~+50%+非promoted。无确认信号=空仓,曲线平=保本优于硬凑。
// 用法: node scripts/paper-confirm.mjs [url]  输出JSON台账行
const url = process.argv[2] || "https://actnow-cwi.pages.dev/api/radar-dogs";
const r = await fetch(url);
const d = await r.json().catch(() => ({}));
const sigs = Array.isArray(d.signals) ? d.signals : [];
const now = Date.now();
const cand = [], confirm = [];
for (const s of sigs) {
  const liq = s.liquidityUsd || 0, vol = s.volumeH1 || 0;
  const ageH = s.pairCreatedAt ? (now - s.pairCreatedAt) / 3600000 : null;
  const ratio = s.sellsH1 > 0 ? (s.buysH1 || 0) / s.sellsH1 : null;
  const isCand = !s.stale && !s.chase && liq >= 30000 && vol >= 10000;
  if (isCand) cand.push(s.symbol);
  const ok = isCand && !s.promoted && liq >= 50000 && vol >= 20000 &&
    vol / liq >= 0.2 && ratio != null && ratio >= 1.3 && (s.buysH1 || 0) >= 30 &&
    ageH != null && ageH >= 0.5 && ageH <= 24 &&
    s.changeH1 != null && s.changeH1 >= -20 && s.changeH1 <= 50;
  if (ok) confirm.push({ symbol: s.symbol, chain: s.chain, address: s.address,
    priceUsd: s.priceUsd, liquidityUsd: liq, volumeH1: vol, grade: s.grade });
}
console.log(JSON.stringify({
  at: new Date(now).toISOString(), source: url, httpOk: r.ok,
  signals: sigs.length, stale: sigs.filter((s) => s.stale).length,
  grades: sigs.reduce((a, s) => ((a[s.grade] = (a[s.grade] || 0) + 1), a), {}),
  candidates: cand, confirmedEntries: confirm,
  action: confirm.length ? "paper_enter_max3_each_5pct" : "empty_position",
  equityCurveNote: confirm.length ? "入场后按+30%卖半/-15%止损/6h时间止损扣费结算"
    : "空仓保本(0%),不硬凑;正收益须前向≥100笔确认信号扣成本验证",
}, null, 2));
