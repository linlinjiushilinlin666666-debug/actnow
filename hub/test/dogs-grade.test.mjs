import test from "node:test"; import assert from "node:assert";
import { readFileSync } from "node:fs";
function extract(path, name){ const s=readFileSync(path,"utf8"); const i=s.indexOf("function "+name); const j=s.indexOf("\n}\n",i); return s.slice(i,j+3); }
const fmtMoney=(v)=>"$"+Math.round(v), fmtPct=(v)=>v+"%";
const gradeSignal=eval("("+extract(new URL("../../functions/api/radar-dogs.js",import.meta.url).pathname,"gradeSignal").replace("function gradeSignal","function")+")");
const radarGradeDog=eval("("+extract(new URL("../../app.js",import.meta.url).pathname,"radarGradeDog").replace("function radarGradeDog","function")+")");
// FCR 2026-12-27T17:59Z GT单池快照:liq367773 vol152411 change+0.423 mcap252M 池龄<1h
const fcr={liquidity:{usd:367772.9361},volume:{h1:152411.3},txns:{h1:{buys:28,sells:25}},priceChange:{h1:0.423,h24:0.423},pairCreatedAt:Date.now()-600000,marketCap:252176998.75};
test("FCR GT单源新池不得B",()=>{ for(const f of [gradeSignal,radarGradeDog]){ const g=f(fcr,{gtNewPool:true}); assert.equal(g.grade,"C"); assert.ok(g.anomaly||g.unverified);} });
test("Dex主池口径liq29.9k追高18660%为C",()=>{ const g=gradeSignal({liquidity:{usd:29932.59},volume:{h1:637244},txns:{h1:{buys:100,sells:50}},priceChange:{h1:18660,h24:18660},pairCreatedAt:Date.now()-600000}); assert.equal(g.grade,"C"); assert.equal(g.chase,true); });
test("正常B仍可达(池龄2h liq60k vol15k)",()=>{ const g=gradeSignal({liquidity:{usd:60000},volume:{h1:15000},txns:{h1:{buys:60,sells:40}},priceChange:{h1:5,h24:10},pairCreatedAt:Date.now()-7200000,marketCap:600000}); assert.equal(g.grade,"B"); });

// --- 观察池接近达标 / 漏斗 / 大数隐藏 / 结果跟踪（2026-12-28）---
const dogsFunnel=eval("("+extract(new URL("../../functions/api/radar-dogs.js",import.meta.url).pathname,"dogsFunnel").replace("function dogsFunnel","function")+")");
const radarDogsFunnel=eval("("+extract(new URL("../../app.js",import.meta.url).pathname,"radarDogsFunnel").replace("function radarDogsFunnel","function")+")");
const maskUnverifiedMetrics=eval("("+extract(new URL("../../functions/api/radar-dogs.js",import.meta.url).pathname,"maskUnverifiedMetrics").replace("function maskUnverifiedMetrics","function")+")");
const pair=(o)=>Object.assign({liquidity:{usd:60000},volume:{h1:15000},txns:{h1:{buys:60,sells:40}},
  priceChange:{h1:5,h24:10},pairCreatedAt:Date.now()-7200000,marketCap:600000},o);
test("接近达标差流动性:liq17.5k vol90k不追高仍C只标注",()=>{
  for(const f of [gradeSignal,radarGradeDog]){
    const g=f(pair({liquidity:{usd:17507},volume:{h1:90908},priceChange:{h1:20,h24:176},marketCap:200000}));
    assert.equal(g.grade,"C"); assert.equal(g.watch.near,true);
    assert.deepEqual(g.watch.bMissing,["liquidity"]);
    assert.ok(g.watch.nearLabel.includes("差流动性"));
    assert.ok(g.watch.missing.some((x)=>x.includes("无高危"))); // A门一并列出
  }});
test("接近达标差1h量/差不追高/远未达标不标",()=>{
  const gv=gradeSignal(pair({volume:{h1:6500}}));
  assert.equal(gv.grade,"B"); assert.equal(gv.bRelaxed,true); // 2026-12-28 B跨源放宽
  assert.deepEqual(gv.watch.bMissing,["volume"]);
  const gc=gradeSignal(pair({liquidity:{usd:150000},volume:{h1:50000},priceChange:{h1:80,h24:280},marketCap:1500000}));
  assert.equal(gc.grade,"C"); assert.equal(gc.watch.near,true);
  assert.deepEqual(gc.watch.bMissing,["noChase"]);
  const far=gradeSignal(pair({liquidity:{usd:5000},volume:{h1:90000},marketCap:60000}));
  assert.equal(far.watch.near,false); // liq<阈值50%不算接近
  const double=gradeSignal(pair({liquidity:{usd:20000},volume:{h1:6000},marketCap:200000}));
  assert.equal(double.watch.near,false); // 差两条不标接近
});
test("FCR接近达标差跨源复核且大数隐藏标记",()=>{
  const g=gradeSignal(fcr,{gtNewPool:true});
  assert.equal(g.metricsMasked,true); assert.equal(g.watch.near,true);
  assert.deepEqual(g.watch.bMissing,["crossSource"]);
  const sig=maskUnverifiedMetrics({priceUsd:1,liquidityUsd:367772,marketCap:252176998,
    volumeH1:152411,volumeH24:1,changeH1:0.4,changeH24:0.4,changeM5:0,buysH1:28,sellsH1:25,buysH24:1,sellsH24:1});
  assert.equal(sig.liquidityUsd,null); assert.equal(sig.marketCap,null);
  assert.equal(sig.priceUsd,null); assert.ok(sig.metricsNote.includes("待复核"));
});
test("B观察差无高危(A门)不标接近,A五门全过",()=>{
  const b=gradeSignal(pair({}));
  assert.equal(b.grade,"B"); assert.equal(b.watch.near,false);
  assert.ok(b.watch.missing.some((x)=>x.includes("无高危")));
  const a=gradeSignal(pair({liquidity:{usd:150000},volume:{h1:50000},marketCap:1500000}));
  assert.equal(a.grade,"A"); assert.deepEqual(a.watch.missing,[]);
});
test("漏斗raw/independent/主原因互斥/拦截可重叠前后端一致",()=>{
  const mk=(o)=>Object.assign({grade:"C",stale:false,promoted:false,risk:"高危"},o);
  const sigs=[
    mk({primaryReason:"薄池双低",thinLabel:"薄池双低",liqLow:true,volLow:true,liquidityUsd:null,chase:true}),
    mk({primaryReason:"流动性不足",thinLabel:"流动性不足",liqLow:true,liquidityUsd:17507,watch:{near:true}}),
    mk({primaryReason:"追高",chase:true,liquidityUsd:150000,risk:"中"}),
    mk({grade:"B",primaryReason:"B观察",liquidityUsd:60000}),
    mk({grade:"A",primaryReason:"A达标",liquidityUsd:150000,risk:"中",promoted:true}),
    mk({primaryReason:"单源新池未跨源复核",unverified:true,metricsMasked:true,liquidityUsd:null}),
    mk({stale:true,primaryReason:"追高",chase:true}),
  ];
  for(const f of [dogsFunnel,radarDogsFunnel]){
    const fu=f(sigs,74,7);
    assert.equal(fu.raw,74); assert.equal(fu.independent,6); assert.equal(fu.returned,7);
    assert.equal(fu.stale,1); assert.deepEqual(fu.grades,{A:1,B:1,C:4});
    assert.equal(Object.values(fu.primaryReasons).reduce((a,b)=>a+b,0),6);
    assert.equal(fu.interceptions.chase,2); // 薄池+追高双计,主原因只计一次
    assert.equal(fu.interceptions.liquidityMissing,1); // masked不计待接入
    assert.equal(fu.interceptions.metricsMasked,1);
    assert.equal(fu.nearWatch,1); assert.equal(fu.blockedFromAB,5); // C4+推广A1
  }});

import { applyOutcomeSamples, summarizeOutcomes, outcomeKey }
  from "../../functions/api/_radar-dogs-outcomes-lib.js";
test("结果跟踪触发/1-6-24h最大涨回撤/到期命中汇总",()=>{
  const t0=Date.now()-25*3600000;
  const addr="A".repeat(32);
  let r=applyOutcomeSamples({},[{chain:"solana",address:addr,symbol:"X",grade:"B",priceUsd:1,pairAddress:"P"}],
    [{chain:"solana",address:addr,priceUsd:1}],t0);
  assert.equal(r.added,1);
  const k=outcomeKey("solana",addr);
  // 30min +30%, 50min -25% (1h窗口内), 3h +10%, 12h +50%
  r=applyOutcomeSamples(r.records,[],[{chain:"solana",address:addr,priceUsd:1.3}],t0+30*60000);
  r=applyOutcomeSamples(r.records,[],[{chain:"solana",address:addr,priceUsd:0.75}],t0+50*60000);
  r=applyOutcomeSamples(r.records,[],[{chain:"solana",address:addr,priceUsd:1.1}],t0+3*3600000);
  r=applyOutcomeSamples(r.records,[],[{chain:"solana",address:addr,priceUsd:1.5}],t0+12*3600000);
  const rec=r.records[k];
  assert.ok(Math.abs(rec.horizons.h1.maxGainPct-30)<1e-9);
  assert.ok(Math.abs(rec.horizons.h1.maxDrawdownPct+25)<1e-9);
  assert.equal(rec.horizons.h1.hit20,true); assert.equal(rec.horizons.h1.drawdown20,true);
  assert.ok(Math.abs(rec.horizons.h6.maxGainPct-30)<1e-9); // 12h的+50不进6h
  assert.ok(Math.abs(rec.horizons.h24.maxGainPct-50)<1e-9);
  // 重复A/B不重置触发价;采样<5min节流
  const r2=applyOutcomeSamples(r.records,[{chain:"solana",address:addr,symbol:"X",grade:"A",priceUsd:9}],
    [{chain:"solana",address:addr,priceUsd:9}],t0+12*3600000+60000);
  assert.equal(r2.records[k].triggerPrice,1); assert.equal(r2.added,0);
  const sm=summarizeOutcomes(r.records,t0+25*3600000);
  assert.equal(sm.triggered,1); assert.equal(sm.open,0);
  assert.equal(sm.horizons.h24.complete,1); assert.equal(sm.horizons.h24.hit20Rate,1);
  assert.equal(sm.byGrade.B.triggered,1);
});
test("结果跟踪C/推广不触发由调用方过滤,lib只认A/B且价格为正",()=>{
  const r=applyOutcomeSamples({},[
    {chain:"solana",address:"B".repeat(32),symbol:"C1",grade:"C",priceUsd:1},
    {chain:"bsc",address:"0x"+"c".repeat(40),symbol:"Z",grade:"A",priceUsd:0},
    {chain:"bad",address:"D".repeat(32),symbol:"Q",grade:"A",priceUsd:1},
  ],[],Date.now());
  assert.equal(r.added,0); assert.equal(Object.keys(r.records).length,0);
  const sm=summarizeOutcomes({},Date.now());
  assert.equal(sm.horizons.h1.complete,0); assert.equal(sm.horizons.h1.hit20Rate,null);
});
test("crossVerified后anomaly缺口文案改市值流动性>100x人工复核",()=>{
  for(const f of [gradeSignal,radarGradeDog]){
    const g=f(fcr,{crossVerified:true});
    assert.equal(g.grade,"C"); assert.equal(g.watch.near,true);
    assert.ok(g.watch.nearLabel.includes("市值/流动性>100x需人工复核"),g.watch.nearLabel);
    assert.ok(!g.watch.nearLabel.includes("待Dex主池值"));
    assert.ok(g.watch.missing.some((x)=>x.includes("需人工复核")));
  }
  const u=gradeSignal(fcr,{gtNewPool:true});
  assert.ok(u.watch.nearLabel.includes("待Dex主池值")); // 未核实才提示待主池
});

import { selectOutcomeClaims } from "../../functions/api/_radar-dogs-outcomes-lib.js";
test("cron claim选当前A/B含推广去重,排除stale/masked/C/无价",()=>{
  const infi="0x9f4c76F421f47b3C234f841F477897f1D895177D";
  const claims=selectOutcomeClaims([
    {chain:"base",address:infi,symbol:"INFI",grade:"B",promoted:true,stale:false,priceUsd:0.0115},
    {chain:"base",address:infi.toLowerCase(),symbol:"INFI",grade:"B",promoted:true,stale:false,priceUsd:0.0115},
    {chain:"solana",address:"A".repeat(32),symbol:"X",grade:"A",promoted:false,stale:false,priceUsd:1},
    {chain:"solana",address:"B".repeat(32),symbol:"S",grade:"B",stale:true,priceUsd:1},
    {chain:"solana",address:"C".repeat(32),symbol:"M",grade:"B",metricsMasked:true,priceUsd:1},
    {chain:"solana",address:"D".repeat(32),symbol:"C1",grade:"C",priceUsd:1},
    {chain:"solana",address:"E".repeat(32),symbol:"Z",grade:"B",priceUsd:0},
  ]);
  assert.equal(claims.length,2);
  assert.deepEqual(claims[0],{chain:"base",address:infi,grade:"B",promoted:true});
  assert.equal(claims[1].promoted,false);
  // claim入outcomes:推广标记落record,重复claim不新增不重置
  const t0=Date.now();
  let r=applyOutcomeSamples({},claims.map(c=>({...c,symbol:"S",priceUsd:1})),[],t0);
  assert.equal(r.added,2);
  assert.equal(r.records[outcomeKey("base",infi)].promoted,true);
  r=applyOutcomeSamples(r.records,claims.map(c=>({...c,symbol:"S",priceUsd:2})),[],t0+3600000);
  assert.equal(r.added,0);
  assert.equal(r.records[outcomeKey("base",infi)].triggerPrice,1);
  const sm=summarizeOutcomes(r.records,t0+3600000);
  assert.equal(sm.triggered,1); assert.equal(sm.totalTriggered,2); assert.equal(sm.promotedTriggered,1); assert.equal(sm.byGrade.B.triggered,0); assert.equal(sm.byGrade.A.triggered,1);
  assert.deepEqual(selectOutcomeClaims([]),[]);
  assert.deepEqual(selectOutcomeClaims(null),[]);
});
test("paper ledger per-trade cost deducted, promoted excluded",()=>{
 const t0=Date.now()-25*3600000;
 let r=applyOutcomeSamples({},[
  {chain:"solana",address:"F".repeat(32),symbol:"WIN",grade:"B",priceUsd:1},
  {chain:"solana",address:"G".repeat(32),symbol:"PROMO",grade:"B",priceUsd:1,promoted:true},
 ],[],t0);
 r=applyOutcomeSamples(r.records,[],[
  {chain:"solana",address:"F".repeat(32),priceUsd:1.5},
  {chain:"solana",address:"G".repeat(32),priceUsd:3},
 ],t0+3600000);
 const sm=summarizeOutcomes(r.records,t0+25*3600000);
 assert.equal(sm.paperLedger.trades,1);
 assert.equal(sm.paperLedger.settled,1);
 assert.equal(sm.paperLedger.recentTrades[0].netPct,48);
 assert.equal(sm.paperLedger.settledPnlUsd,4.8);
 assert.equal(sm.paperLedger.settledWinRate,1);
});

// --- 2026-12-28 429攻坚:600s缓存/负缓存/trending备用/outcomes镜像 ---
test("dogs缓存TTL600s负缓存120s常量",async()=>{
  const m=await import("../../functions/api/radar-dogs.js");
  assert.equal(m.DOGS_CACHE_TTL_MS,600000);
  assert.equal(m.DOGS_NEG_TTL_MS,120000);
  const lib=await import("../../functions/api/_radar-dogs-outcomes-lib.js");
  assert.equal(lib.OUTCOMES_CACHE_MS,240000);
  assert.equal(lib.OUTCOMES_NEG_MS,120000);
});
test("dogs负缓存窗口内不打上游回降级",async()=>{
  let fetches=0; const oldFetch=globalThis.fetch, oldCaches=globalThis.caches;
  globalThis.fetch=async()=>{fetches++; throw new Error("should-not-fetch");};
  globalThis.caches={default:{
    match:async(req)=>String(req.url).includes("radar-dogs-neg")
      ? new Response("neg",{headers:{"x-neg-at":String(Date.now())}}) : null,
    put:async()=>{}}};
  try{
    const {onRequest}=await import("../../functions/api/radar-dogs.js");
    const r=await onRequest({request:new Request("https://x/api/radar-dogs"),waitUntil:()=>{}});
    const d=await r.json();
    assert.equal(d.ok,false); assert.equal(d.negativeCache,true);
    assert.ok(d.retryAfterSec>0&&d.retryAfterSec<=120);
    assert.equal(fetches,0);
  } finally { globalThis.fetch=oldFetch; globalThis.caches=oldCaches; }
});
test("outcomes kvdb429回Cache镜像stale summary含paperLedger",async()=>{
  const oldFetch=globalThis.fetch, oldCaches=globalThis.caches;
  const summary={triggered:2,paperLedger:{trades:2,settled:0,settledPnlUsd:0,recentTrades:[]}};
  globalThis.fetch=async()=>new Response("rate",{status:429});
  globalThis.caches={default:{
    match:async()=>new Response(JSON.stringify({ok:true,summary}),
      {headers:{"x-cached-at":String(Date.now()-60000)}}),
    put:async()=>{}}};
  try{
    const {onRequest}=await import("../../functions/api/radar-dogs-outcomes.js");
    const r=await onRequest({request:new Request("https://x/api/radar-dogs-outcomes"),
      waitUntil:(p)=>p});
    const d=await r.json();
    assert.equal(d.ok,true); assert.equal(d.stale,true); assert.equal(d.degraded,true);
    assert.equal(d.error,"kvdb-http-429");
    assert.equal(d.summary.paperLedger.trades,2);
    assert.ok(d.cachedAt);
  } finally { globalThis.fetch=oldFetch; globalThis.caches=oldCaches; }
});

// --- RUSHPAD -100% 止损/过滤（2026-12-28，只加严不降A/B门槛）---
test("崩盘/价归零/池龄<10m/卖单洪流降C,正常B/A不变",()=>{
  for(const f of [gradeSignal,radarGradeDog]){
    assert.equal(f(pair({priceUsd:0})).grade,"C");
    assert.equal(f(pair({priceChange:{m5:-60,h1:-65,h24:-65}})).grade,"C");
    assert.equal(f(pair({priceChange:{m5:-10,h1:-80,h24:-80}})).grade,"C");
    assert.equal(f(pair({pairCreatedAt:Date.now()-300000})).grade,"C");
    assert.equal(f(pair({txns:{h1:{buys:10,sells:40}},priceChange:{h1:-5,h24:0}})).grade,"C");
    assert.equal(f(pair({})).grade,"B");
    assert.equal(f(pair({liquidity:{usd:150000},volume:{h1:50000},marketCap:1500000})).grade,"A");
    const g=f(pair({priceUsd:0})); assert.equal(g.rugRisk,true);
    assert.ok(g.watch.bMissing.includes("noRug"));
  }});
test("价归零采样记-100且账本止损-20封顶不亏超本金(RUSHPAD回测)",()=>{
  const t0=Date.now()-25*3600000;
  const addr="So11111111111111111111111111111111111111112";
  let r=applyOutcomeSamples({},
    [{chain:"solana",address:addr,symbol:"RUSHPAD",grade:"B",priceUsd:1,liquidityUsd:60000}],
    [],t0).records;
  r=applyOutcomeSamples(r,[],
    [{chain:"solana",address:addr,priceUsd:0,liquidityUsd:1000}],t0+3600000).records;
  const rec=Object.values(r)[0];
  assert.equal(rec.priceZero,true); assert.equal(rec.liquidityCrash,true);
  assert.equal(rec.horizons.h24.maxDrawdownPct,-100);
  const pl=summarizeOutcomes(r,Date.now()).paperLedger;
  assert.equal(pl.stopLossPct,-20); assert.equal(pl.stoppedOut,1);
  assert.equal(pl.recentTrades[0].rawExitPct,-100);
  assert.equal(pl.recentTrades[0].exitPct,-20);
  assert.ok(pl.recentTrades[0].pnlUsd>=-10);
  // RUSHPAD回测:10U raw-100% 无止损-10U / -20%止损-2.2U / -50%止损-5.2U
  const bt=Object.fromEntries(pl.backtest.map((x)=>[String(x.stopPct),x]));
  assert.equal(bt["null"].settledPnlUsd,-10);
  assert.equal(bt["-20"].settledPnlUsd,-2.2); assert.equal(bt["-20"].stoppedOut,1);
  assert.equal(bt["-50"].settledPnlUsd,-5.2);
});
test("止损触发后反弹不回补(PERC实样)",()=>{
  const t0=Date.now()-3600000;
  const rec={triggerPrice:1,triggeredAt:t0,lastPrice:1.71,grade:"B",symbol:"PERC",
    horizons:{h24:{maxGainPct:71,maxDrawdownPct:-25,lastPct:71}}};
  const pl=summarizeOutcomes({k:rec},Date.now()).paperLedger;
  assert.equal(pl.recentTrades[0].stoppedOut,true);
  assert.equal(pl.recentTrades[0].exitPct,-20);
  assert.equal(pl.recentTrades[0].pnlUsd,-2.2);
});

// --- 2026-12-28 误杀拆分:新池复核/真撤池/大跌/B跨源放宽 ---
test("新池<10m拆出崩盘:Trump vs Cuba进复核队列,满10m重评B",()=>{
  for(const f of [gradeSignal,radarGradeDog]){
    const young=f(pair({liquidity:{usd:87201},volume:{h1:120087},
      txns:{h1:{buys:500,sells:300}},priceChange:{m5:5,h1:47,h24:47},
      pairCreatedAt:Date.now()-8*60000,marketCap:900000}));
    assert.equal(young.grade,"C"); assert.equal(young.newPoolWatch,true);
    assert.equal(young.trueRug,false); assert.equal(young.rugRisk,false);
    assert.equal(young.primaryReason,"新池观察·待10分钟复核");
    assert.ok(young.recheckAt>Date.now()&&young.recheckAt<Date.now()+3*60000);
    const mature=f(pair({liquidity:{usd:87201},volume:{h1:120087},
      txns:{h1:{buys:500,sells:300}},priceChange:{m5:5,h1:47,h24:47},
      pairCreatedAt:Date.now()-11*60000,marketCap:900000}));
    assert.equal(mature.grade,"B"); assert.equal(mature.newPoolWatch,false);
  }});
test("真崩盘/卖单洪流仍崩盘主因,Souper大跌-56%回撤C不进B",()=>{
  for(const f of [gradeSignal,radarGradeDog]){
    const crash=f(pair({priceChange:{m5:-60,h1:-65,h24:-65}}));
    assert.equal(crash.primaryReason,"崩盘/撤池风险"); assert.equal(crash.trueRug,true);
    const souper=f(pair({liquidity:{usd:16431},volume:{h1:94457},
      txns:{h1:{buys:800,sells:900}},priceChange:{m5:-5,h1:-56,h24:-56},
      marketCap:200000}));
    assert.equal(souper.grade,"C"); assert.equal(souper.drawdownRisk,true);
    assert.equal(souper.primaryReason,"短时大跌·回撤风险"); assert.equal(souper.bRelaxed,false);
    const flood=f(pair({txns:{h1:{buys:10,sells:40}},priceChange:{h1:-5,h24:0}}));
    assert.equal(flood.primaryReason,"崩盘/撤池风险"); assert.equal(flood.rugLabel,"卖单洪流");
  }});
test("B跨源放宽:liq20k/vol10k或liq30k/vol5k,硬条件不放",()=>{
  for(const f of [gradeSignal,radarGradeDog]){
    assert.equal(f(pair({liquidity:{usd:21000},volume:{h1:30000},marketCap:210000})).grade,"B");
    const g=f(pair({volume:{h1:6500}})); assert.equal(g.grade,"B"); assert.equal(g.bRelaxed,true);
    assert.equal(f(pair({liquidity:{usd:17507},volume:{h1:90908},marketCap:200000})).grade,"C");
    assert.equal(f(pair({liquidity:{usd:21000},volume:{h1:30000},
      priceChange:{h1:80,h24:280},marketCap:210000})).grade,"C"); // 追高不放
    assert.equal(f(pair({liquidity:{usd:21000},volume:{h1:30000},
      pairCreatedAt:Date.now()-300000,marketCap:210000})).grade,"C"); // 新池不放
  }});
test("量子狗掉出:B触发后量跌破门槛转C,非误杀",()=>{
  const atTrigger=gradeSignal(pair({liquidity:{usd:38298},volume:{h1:25000},
    txns:{h1:{buys:300,sells:200}},priceChange:{h1:10,h24:60},marketCap:400000}));
  assert.equal(atTrigger.grade,"B");
  const later=gradeSignal(pair({liquidity:{usd:34970},volume:{h1:4000},
    txns:{h1:{buys:100,sells:150}},priceChange:{h1:-16.7,h24:20},marketCap:350000}));
  assert.equal(later.grade,"C"); assert.equal(later.primaryReason,"成交量不足·防假流动性");
});

test("deadPool回测-100压力口径+gradeBreakdown", async () => {
  const { paperStopBacktest, summarizeOutcomes } = await import("../../functions/api/_radar-dogs-outcomes-lib.js");
  const now = Date.now();
  const rec = { symbol:"DEAD", grade:"B", triggeredAt: now-3600000, triggerPrice:1, lastPrice:1.67, lastLiquidityUsd:0, horizons:{h24:{lastPct:67,maxDrawdownPct:-5,maxGainPct:70}} };
  const bt = paperStopBacktest([rec], now);
  bt.forEach((b)=>{ assert.equal(b.pnlUsd,-10); assert.equal(b.stoppedOut,1); });
  const pl = summarizeOutcomes({k:rec}, now).paperLedger;
  assert.equal(pl.deadPoolCount,1);
  assert.equal(pl.deadPoolWorstCasePnlUsd,-10);
  assert.equal(pl.gradeBreakdown.B.trades,1);
  assert.equal(pl.gradeBreakdown.A.trades,0);
});
