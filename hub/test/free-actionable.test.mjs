import test from "node:test";
import assert from "node:assert/strict";
import { isFree, freeMeta } from "../../functions/api/deals.js";
test("NodeSeek post-1162012讨论反例不标free",()=>{
 assert.equal(isFree({title:"闲鱼上怎么这么多白嫖的?",summary:"讨论吐槽",priceValue:null}),false);});
test("可执行领取才free",()=>{
 assert.equal(isFree({title:"0元领会员 点击领取",summary:"活动入口 限量100份 截止12月31日"}),true);
 assert.equal(isFree({title:"免费送好礼",summary:"聊聊大家看法"}),false);
 assert.equal(isFree({title:"免费试用 申请试用",summary:"需实名绑卡"}),true);});
test("freeMeta门槛标注",()=>{
 const m=freeMeta({title:"0元下单",summary:"需垫资凑单 实名认证 限量50份 截止1月2日 点击领取"});
 assert.equal(m.actionable,true); assert.match(m.advance,/垫资/);
 assert.match(m.realName,/实名/); assert.match(m.quota,/50/); assert.match(m.deadlineText,/1月2日/);});
