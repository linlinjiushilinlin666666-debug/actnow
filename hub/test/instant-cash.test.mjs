// 即时现金任务识别单测: node --test hub/test/instant-cash.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { classifyInstantCash, buildDealSummary } from "../../functions/api/deals.js";
test("confirmed:现金+秒到+金额+无卡点",()=>{
 assert.equal(classifyInstantCash({title:"答问卷奖励5元 提现秒到"}).level,"confirmed");
 assert.equal(classifyInstantCash({title:"悬赏10元 当日到账"}).level,"confirmed");});
test("possible:有现金信号但时效/卡点未明",()=>{
 assert.equal(classifyInstantCash({title:"外包兼职 报酬面议"}).level,"possible");
 assert.equal(classifyInstantCash({title:"现金红包5元秒到 需扫码实名"}).level,"possible");});
test("no:消费券/好价不误标",()=>{
 assert.equal(classifyInstantCash({title:"满100减20消费券 红包"}).level,"no");
 assert.equal(classifyInstantCash({title:"耳机券后99元"}).level,"no");
 assert.equal(classifyInstantCash({title:"充值100得10元现金奖励秒到"}).level,"no");});
test("5字段+T分级+告警",()=>{
 const a=classifyInstantCash({title:"答问卷奖励5元 微信提现1元起提 秒到",sourceTier:"official"});
 assert.equal(a.level,"confirmed"); assert.equal(a.tier,"T1"); assert.equal(a.alert.level,"push");
 assert.equal(a.profile.withdrawChannel,"微信"); assert.equal(a.profile.thresholdAmount,1);
 assert.equal(a.profile.settlementCycle,"秒到"); assert.equal(a.profile.realName,"原文未提");
 const b=classifyInstantCash({title:"任务奖励10元秒到 需垫资押金 实名认证"});
 assert.equal(b.tier,"T5"); assert.equal(b.alert.level,"red");
 const c=classifyInstantCash({title:"外包报酬面议",expiresAt:Date.now()+3600000});
 assert.equal(c.tier,"T3"); assert.equal(c.alert.level,"warn");});
test("攻坚回归:31日结束不误判日结confirmed",()=>{
 assert.notEqual(classifyInstantCash({title:"26年国补31日结束 手表2578元"}).level,"confirmed");
 assert.equal(classifyInstantCash({title:"悬赏10元 日结到账"}).level,"confirmed");});
test("summary possible拆分:外包兼职/全职猎头/其他互斥且合计=instantPossible",()=>{
 const p=(jobType)=>({instantCash:{level:"possible"},...(jobType?{jobType}:{})});
 const s=buildDealSummary([
  p("gig"), {instantCash:{level:"possible"},jobMeta:{jobType:"gig"}},
  p("fulltime"), p("headhunter"), p(), p("unknown"),
  {instantCash:{level:"confirmed"},jobType:"gig"},
  {instantCash:{level:"no"},free:true},
 ],[{state:"stale"},{state:"ok"}]);
 assert.equal(s.instantPossible,6);
 assert.equal(s.instantPossibleGig,2);
 assert.equal(s.instantPossibleFulltime,2); // 全职+猎头,与 jobFulltime 同口径
 assert.equal(s.instantPossibleOther,2); // 无 jobType/未知类型归其他
 assert.equal(s.instantPossibleGig+s.instantPossibleFulltime+s.instantPossibleOther,s.instantPossible);
 assert.equal(s.instantConfirmed,1); assert.equal(s.jobGig,3); assert.equal(s.jobFulltime,2);
 assert.equal(s.staleSources,1);
 assert.match(s.note,/possible=现金线索非即时到账/);
 assert.match(s.note,/不承诺到账/);
 const empty=buildDealSummary([]);
 assert.deepEqual([empty.instantPossible,empty.instantPossibleGig,
  empty.instantPossibleFulltime,empty.instantPossibleOther],[0,0,0,0]);});
test("summary apply口径:visible与ledger分开(visible=1 ledger=2)",()=>{
 // 可见流只有 grace 一条 applied;peach 已掉出可见流但台账仍 applied。
 const s=buildDealSummary([
  {applyStatus:"applied",publicContact:{email:"grace@joinbrix.com"}},
  {applyStatus:"not_contacted"},
 ]);
 assert.equal(s.applyApplied,1); // 可见条目计数
 assert.equal(s.applyLedgerApplied,2); // 台账全量 grace+peach
 assert.equal(s.cashEvidence.ledgerApplied,2);
 assert.equal(s.applyReplied,0); assert.equal(s.applyLedgerReplied,0);
 assert.equal(s.applyPaid,0); assert.equal(s.cashEvidence.confirmedCash,0); // 现金0不编
 assert.match(s.cashEvidence.note,/可见条目计数/);});
