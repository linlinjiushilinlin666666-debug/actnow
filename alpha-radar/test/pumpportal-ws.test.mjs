import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import { parsePumpPortalMessage,
  collectPumpPortal } from "../src/pumpportal-ws.js";

const MINT = "4H4cXZPUSgCLxvrBr6pvFeq4Afvwu1cHn6aekSs8nT8i";

test("T54 parse/filter/null/externalId fallback", () => {
  assert.equal(parsePumpPortalMessage("{}"), null);
  assert.equal(parsePumpPortalMessage("not json"), null);
  assert.equal(parsePumpPortalMessage(JSON.stringify(
    { txType: "buy", mint: MINT })), null);
  const d = parsePumpPortalMessage(JSON.stringify(
    { txType: "create", mint: MINT, symbol: "ROBOT" }));
  assert.equal(d.symbol, "ROBOT");
  assert.equal(d.name, null);
  assert.equal(d.tx, null);
  assert.equal(d.externalId, MINT);
  assert.equal(d.externalIdBasis, "mint");
  const d2 = parsePumpPortalMessage(JSON.stringify(
    { txType: "create", mint: MINT, tx: "sig123" }));
  assert.equal(d2.externalId, "sig123");
  assert.equal(d2.externalIdBasis, "tx");
});

function fakeWs(messages) {
  return () => {
    const ws = { send() {
        queueMicrotask(() => {
          for (const m of messages) ws.onmessage?.({ data: m });
        });
      }, close() { ws.onclose?.(); } };
    queueMicrotask(() => ws.onopen?.());
    return ws;
  };
}

test("T54 collect idempotent replay + health ok", async () => {
  const repo = createMemoryRepository();
  const msg = JSON.stringify({ txType: "create", mint: MINT,
    symbol: "ROBOT", name: "Robot", tx: "sigABC" });
  const opts = { seconds: 1, limit: 10,
    wsFactory: fakeWs(["{}", msg, msg]), sleep: async () => {} };
  const r = await collectPumpPortal(repo, opts);
  assert.equal(r.kept, 2);
  assert.equal(r.counts.created, 1);
  assert.equal(r.counts.duplicate_raw, 1);
  assert.equal(r.status, "ok");
  const dump = repo._dump();
  assert.equal(dump.events[0].chain, "solana");
  assert.equal(dump.events[0].contract_address, MINT);
  assert.equal(dump.health.at(-1).status, "ok");
});

test("T54 connection failure degraded/down, deadline closes", async () => {
  const repo = createMemoryRepository();
  const r = await collectPumpPortal(repo, { seconds: 1,
    wsFactory: () => { throw new Error("conn refused"); },
    sleep: async () => {}, maxReconnects: 1 });
  assert.equal(r.kept, 0);
  assert.equal(r.status, "down");
  assert.ok(r.wsErrors.length >= 1);
  assert.equal(repo._dump().health.at(-1).status, "down");
});
