import test from "node:test"; import assert from "node:assert/strict";
import { mapEleduckPosts, mapApprcnItems, classifyInstantCash, isFree } from "../../functions/api/deals.js";
const now=Date.parse("2026-12-28T02:00:00+08:00");
test("eleduck only parttime/outsource fresh, possible not income",()=>{
 const out=mapEleduckPosts([
  {id:"VvfkWK",title:"远程兼职 AI运营助理 40元/小时 周结",summary:"兼职",published_at:"2026-12-25T14:18:01+08:00",tags:[{name:"线上兼职"}]},
  {id:"x",title:"全职岗位",summary:"",published_at:"2026-12-27T10:00:00+08:00",tags:[{name:"全职远程"}]},
  {id:"y",title:"旧外包",summary:"",published_at:"2026-12-01T10:00:00+08:00",tags:[{name:"外包零活"}]},
 ],now);
 assert.equal(out.length,1); assert.match(out[0].note,/不保证中选/); assert.equal(classifyInstantCash(out[0]).level,"possible");
});
test("apprcn true zero free actionable, stale dropped",()=>{
 const out=mapApprcnItems([
  {title:"限时免费获取字体 X",url:"https://free.apprcn.com/a/",publishedAt:now-3600000,summary:"字体"},
  {title:"Turbo Play [$15.99→0]",url:"https://free.apprcn.com/b/",publishedAt:now-7200000,summary:"工具"},
  {title:"限免旧帖",url:"https://free.apprcn.com/c/",publishedAt:now-8*86400000,summary:""},
 ],now);
 assert.equal(out.length,2); assert.ok(out.every(d=>d.priceValue===0&&isFree(d)));
});
import { fetchJsonRetry } from "../../functions/api/deals.js";
test("eleduck retry: first timeout then success, cache bypass on retry",async()=>{
 const calls=[];
 const out=await fetchJsonRetry("https://svc.eleduck.com/x",{attempts:2,timeoutMs:8000,fetchImpl:async(u,o)=>{calls.push(o); if(calls.length===1) throw new Error("abort timeout"); return {posts:[]};}});
 assert.deepEqual(out,{posts:[]}); assert.equal(calls.length,2);
 assert.equal(calls[0].cacheTtl,1800); assert.equal(calls[1].cacheTtl,0); assert.ok(calls[1].timeoutMs>calls[0].timeoutMs);
});
test("eleduck retry all fail throws last error",async()=>{
 await assert.rejects(()=>fetchJsonRetry("x",{attempts:2,fetchImpl:async()=>{throw new Error("HTTP 503");}}),/503/);
});
