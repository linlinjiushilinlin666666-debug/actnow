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
