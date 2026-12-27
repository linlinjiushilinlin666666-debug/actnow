// T45 Pump.fun parser/collector tests. Fixture ix data/accounts are
// from real tx 58MrKCD6…ZZzKvU (slot 486647157, probed 2026-12-27):
// CreateV2 name=Twitter symbol=TWTR mint=46pDBas4…Xpump.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import { parsePumpCreateIx, parsePumpCreateTx, collectSolanaPump,
  PUMP_PROGRAM } from "../src/solana-pump.js";

const FIXTURE_KEYS = [PUMP_PROGRAM,
  "46pDBas4nVRbdNB5NXEoXQLdggCUPDLZwhhQmywXpump",
  "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM",
  "6CiQERE86gCyR8rshfAtdG7reMY1WJsJZ2bcndJg1mqQ"];
const FIXTURE_IX = { programIdIndex: 0, accounts: [1, 2, 2, 2, 2, 3],
  data: "3y7hsuWzMx93D5k249V2UyebSSJpaHgmx7dXLBw8Uo3pgA9Cg8oHcyBVedsSmW5aLVnhBox8w7vsdDpBfuANHy6X4vrg6pEC11D1gWRFLMeoWjXbxY3ENPkbPuWkMa1z8u3sTqcWBSciFAYpUEWTv8xec6zW6JkGWYNvAXxSp1CfnMEbTjZMMknqDnyWtCNdWfq3QufaZCRy61Y9C15" };
const fixtureTx = () => ({ slot: 486647157, blockTime: 1798385362,
  transaction: { message: { accountKeys: FIXTURE_KEYS,
    instructions: [FIXTURE_IX] } },
  meta: { loadedAddresses: { writable: [], readonly: [] },
    innerInstructions: [] } });

test("parser: real CreateV2 fixture", () => {
  const c = parsePumpCreateIx(FIXTURE_IX, FIXTURE_KEYS);
  assert.equal(c.kind, "create_v2");
  assert.equal(c.name, "Twitter");
  assert.equal(c.symbol, "TWTR");
  assert.match(c.uri, /^https:\/\/ipfs\.io\/ipfs\/bafkrei/);
  assert.equal(c.mint, "46pDBas4nVRbdNB5NXEoXQLdggCUPDLZwhhQmywXpump");
  assert.equal(c.creator, "6CiQERE86gCyR8rshfAtdG7reMY1WJsJZ2bcndJg1mqQ");
  assert.equal(parsePumpCreateTx(fixtureTx()).length, 1);
  // non-create discriminator / wrong program ignored
  assert.equal(parsePumpCreateIx(
    { ...FIXTURE_IX, data: "1111111111111111" }, FIXTURE_KEYS), null);
  assert.equal(parsePumpCreateIx(FIXTURE_IX,
    ["11111111111111111111111111111111", ...FIXTURE_KEYS.slice(1)]), null);
});

function fakeRpc({ sigs, txFor, failSigs = false }) {
  return async (url, opts) => {
    const { method, params } = JSON.parse(opts.body);
    const reply = (result) => ({ ok: true, status: 200,
      json: async () => ({ jsonrpc: "2.0", id: 1, result }) });
    if (method === "getSignaturesForAddress") {
      if (failSigs) return { ok: false, status: 429,
        json: async () => ({}) };
      return reply(sigs);
    }
    if (method === "getTransaction") return reply(txFor(params[0]));
    throw new Error(method);
  };
}
const SIG = (n, err = null) => ({ signature: `sig${n}`, slot: 100 + n, err });

test("collector: err skip, cursor increment, duplicate, rpc fail", async () => {
  const repo = createMemoryRepository();
  const sigs = [SIG(3), SIG(2, { InstructionError: [0, "x"] }), SIG(1)];
  const fetchImpl = fakeRpc({ sigs, txFor: () => fixtureTx() });
  const r1 = await collectSolanaPump(repo, { fetchImpl });
  assert.equal(r1.status, "ok");
  assert.equal(r1.skippedErr, 1);
  assert.equal(r1.counts.created, 1);
  assert.equal(r1.counts.merged, 1); // same mint, new signature
  // identical signature+payload rerun = duplicate_raw
  const repo2 = createMemoryRepository();
  const dupFetch = fakeRpc({ sigs: [SIG(1), SIG(1)],
    txFor: () => fixtureTx() });
  const rd = await collectSolanaPump(repo2, { fetchImpl: dupFetch });
  assert.equal(rd.counts.created, 1);
  assert.equal(rd.counts.duplicate_raw, 1);
  assert.equal(r1.cursor.last_cursor, "sig3");
  const ev = repo._dump().events[0];
  assert.equal(ev.chain, "solana");
  assert.equal(ev.event_type, "token_create");
  assert.equal(ev.contract_address,
    "46pDBas4nVRbdNB5NXEoXQLdggCUPDLZwhhQmywXpump");
  assert.match(ev.title, /Pump\.fun 新代币创建 name=Twitter symbol=TWTR/);
  // T45-fix: mint case preserved end to end (never lowercased)
  const raw = repo._dump().raw[0];
  assert.equal(raw.payload.mint,
    "46pDBas4nVRbdNB5NXEoXQLdggCUPDLZwhhQmywXpump");
  assert.notEqual(ev.contract_address, ev.contract_address.toLowerCase());
  const keys = repo._dump().keys || [];
  assert.ok(keys.some((k) => k.key_value ===
    "solana:46pDBas4nVRbdNB5NXEoXQLdggCUPDLZwhhQmywXpump"));
  // cursor at newest: no fresh signatures, PASS 0
  const r2 = await collectSolanaPump(repo, { fetchImpl });
  assert.equal(r2.status, "ok");
  assert.equal(r2.fetched, 0);
  assert.equal(r2.kept, 0);
  // RPC failure: blocked, cursor unchanged
  const r3 = await collectSolanaPump(repo,
    { fetchImpl: fakeRpc({ sigs, txFor: () => fixtureTx(),
      failSigs: true }), sleep: async () => {} });
  assert.equal(r3.status, "blocked");
  assert.equal((await repo.getCursor("solana-pump")).last_cursor, "sig3");
  assert.ok(repo._dump().health.some(
    (h) => h.component === "collector-solana-pump" && h.status === "down"));
});

test("T45.1 pagination: backtrack to cursor, exhausted holds cursor", async () => {
  // Universe newest->oldest sig10..sig1; cursor=sig3, limit=2.
  const universe = Array.from({ length: 10 }, (_, i) => SIG(10 - i));
  const paged = (list) => async (url, opts) => {
    const { method, params } = JSON.parse(opts.body);
    const reply = (result) => ({ ok: true, status: 200,
      json: async () => ({ jsonrpc: "2.0", id: 1, result }) });
    if (method === "getSignaturesForAddress") {
      const { limit, before } = params[1];
      const start = before
        ? list.findIndex((x) => x.signature === before) + 1 : 0;
      return reply(list.slice(start, start + limit));
    }
    return reply(fixtureTx());
  };
  const repo = createMemoryRepository();
  await repo.upsertCursor({ source_name: "solana-pump", chain: "solana",
    last_block: 103, last_cursor: "sig3",
    updated_at: new Date().toISOString() });
  const r = await collectSolanaPump(repo,
    { fetchImpl: paged(universe), signatureLimit: 2, maxPages: 10 });
  assert.equal(r.status, "ok");
  assert.equal(r.fetched, 7); // sig10..sig4, stopped at cursor sig3
  assert.ok(r.pagesFetched >= 4);
  assert.equal(r.cursor.last_cursor, "sig10");
  // Exhausted: cursor far beyond maxPages -> degraded, no advance
  const repo2 = createMemoryRepository();
  await repo2.upsertCursor({ source_name: "solana-pump", chain: "solana",
    last_block: 101, last_cursor: "sig1",
    updated_at: new Date().toISOString() });
  const r2 = await collectSolanaPump(repo2,
    { fetchImpl: paged(universe), signatureLimit: 2, maxPages: 2 });
  assert.equal(r2.status, "degraded");
  assert.match(r2.error, /window_exhausted cursor_not_reached gap_unrescanned/);
  // T45.2: cursor advances to newest despite the acknowledged gap
  assert.equal(r2.cursor.last_cursor, "sig10");
  assert.equal((await repo2.getCursor("solana-pump")).last_cursor, "sig10");
});
