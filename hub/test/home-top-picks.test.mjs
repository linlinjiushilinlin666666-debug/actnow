import test from "node:test"; import assert from "node:assert";
import { readFileSync } from "node:fs";
const src=readFileSync(new URL("../../app.js",import.meta.url),"utf8");
function extract(name){ const i=src.indexOf("function "+name); const j=src.indexOf("\n}\n",i); return src.slice(i,j+3); }
const dealGroup=(d)=>d.category||"其他", dealTierRank=()=>1;
const dealSortTierTime=(a,b)=>(b.publishedAt||0)-(a.publishedAt||0);
const {dealCashJobRank,topPicks}=eval("(()=>{"+extract("dealIsJob")+extract("dealCashJobRank")+extract("dealMustPick")+extract("topPicks")+";return{dealCashJobRank,topPicks}})()");
const job={title:"远程兼职 40元/小时 周结",source:"电鸭社区(接单线索)",category:"其他",joinWay:"原文投递/联系雇主(需投递竞争,不保证中选)",jobMeta:{pay:"40元/小时"},instantCash:{level:"possible"},publishedAt:1};
const font={title:"限时免费字体",summary:"免费领取",category:"免费领",free:true,joinWay:"原文限免领取入口",publishedAt:99};
const shop={title:"0元购好价",summary:"免费领取",category:"电商好价",free:true,joinWay:"下单领取",publishedAt:98};
const conf={title:"测试80元当天结算",category:"其他",joinWay:"报名投递",instantCash:{level:"confirmed"},publishedAt:0};
test("首页必薅现金接单优先于0元权益",()=>{
  const picks=topPicks([font,shop,job],3);
  assert.equal(picks[0],job); assert.equal(picks.length,3);
  assert.ok(picks.indexOf(font)>0 && picks.indexOf(shop)>0);
});
test("confirmed排possible前,接单不受分类上限挤掉",()=>{
  const jobs=[1,2,3].map(i=>({...job,title:"接单"+i,publishedAt:i}));
  const picks=topPicks([font,...jobs,conf],3);
  assert.equal(picks[0],conf); assert.equal(picks.filter(d=>dealCashJobRank(d)<=1).length,3);
});
test("总览现金0如实文案在app.js",()=>{
  assert.ok(src.includes('stat("现金收入", "0 元", "0元权益非收入，未到账不计"'));
  assert.ok(src.includes("现金线索·须人工核/投递"));
});
test("国内聚合接单卡徽标不被电商精简分支吞掉",()=>{
  // 电鸭=国内+aggregator 走 dealIsEcomAgg 精简分支,现金徽标须在分支前生成并注入
  const i=src.indexOf("function dealBadges");
  const seg=src.slice(i,src.indexOf("\n}\n",i));
  assert.ok(seg.indexOf("cash-badge") < seg.indexOf("if (dealIsEcomAgg(d))"));
  assert.ok(seg.includes("const eb = cashBadge ? [cashBadge] : []"));
  const css=readFileSync(new URL("../../styles.css",import.meta.url),"utf8");
  assert.ok(css.includes(".badge.cash-badge"));
});
