import {test} from "node:test";import assert from "node:assert/strict";
import {createRegistry} from "../src/source-health.js";
const t0=new Date("2026-12-27T08:00:00Z");
test("never ran is BLOCKED not no-news",()=>{const r=createRegistry();r.register({id:"a",kind:"rss",staleAfterMs:60000});assert.equal(r.status("a",t0).status,"BLOCKED");});
test("fresh success PASS, stale BLOCKED",()=>{const r=createRegistry();r.register({id:"a",kind:"api",staleAfterMs:60000});r.success("a",t0);assert.equal(r.status("a",new Date(t0.getTime()+30000)).status,"PASS");assert.equal(r.status("a",new Date(t0.getTime()+61000)).reason,"stale");});
test("failure after success BLOCKED, recovery PASS",()=>{const r=createRegistry();r.register({id:"a",kind:"wss",staleAfterMs:60000});r.success("a",t0);r.failure("a",new Error("429"),new Date(t0.getTime()+1000));assert.match(r.status("a",t0).reason,/failing/);r.success("a",new Date(t0.getTime()+2000));assert.equal(r.status("a",new Date(t0.getTime()+3000)).status,"PASS");});
test("duplicate/unknown/invalid rejected",()=>{const r=createRegistry();r.register({id:"a",kind:"x",staleAfterMs:1});assert.throws(()=>r.register({id:"a",kind:"x",staleAfterMs:1}));assert.throws(()=>r.status("b"));assert.throws(()=>r.register({id:"c",kind:"x",staleAfterMs:0}));});
test("snapshot lists all",()=>{const r=createRegistry();r.register({id:"a",kind:"x",staleAfterMs:1});r.register({id:"b",kind:"y",staleAfterMs:1});assert.equal(r.snapshot(t0).length,2);});
