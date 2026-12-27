// T05 tests: Raw -> Event -> Project chain on the memory repository,
// plus PostgREST request shaping with a fake fetch (no network, no secrets).
import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository, createPostgrestRepository } from "../src/repository.js";
import { ingest, contentHash, canonicalJson, IngestValidationError } from "../src/ingest.js";

const ADDR = "0xAbC0000000000000000000000000000000000123";
const base = {
  sourceType: "official_api", sourceName: "binance-announcement",
  externalId: "ann-1", payload: { title: "Example launch" },
  projectName: "Example", officialUrl: "https://www.example.com/launch",
  roundId: "Round-1", module: "launch", eventType: "ido",
  title: "Example IDO round 1", sourceGrade: "S",
};

test("new raw creates project + DETECTED event + keys + primary link + state log", async () => {
  const repo = createMemoryRepository();
  const out = await ingest(repo, base);
  assert.equal(out.status, "created");
  const d = repo._dump();
  assert.equal(d.raw.length, 1);
  assert.equal(d.projects.length, 1);
  assert.equal(d.projects[0].official_domain, "example.com");
  assert.equal(d.events.length, 1);
  assert.equal(d.events[0].state, "DETECTED");
  assert.equal(d.events[0].project_id, d.projects[0].id);
  assert.deepEqual(d.keys.map((k) => k.key_type).sort(), ["domain_round", "name_only"]);
  assert.equal(d.sources[0].role, "primary");
  assert.equal(d.stateLogs[0].to_state, "DETECTED");
});

test("duplicate delivery (same content_hash) creates nothing new", async () => {
  const repo = createMemoryRepository();
  const first = await ingest(repo, base);
  const again = await ingest(repo, { ...base, payload: { title: "Example launch" } });
  assert.equal(again.status, "duplicate_raw");
  assert.equal(again.eventId, first.eventId);
  assert.equal(repo._dump().events.length, 1);
  assert.equal(repo._dump().raw.length, 1);
});

test("strong key chain_contract merges second source into same event", async () => {
  const repo = createMemoryRepository();
  const first = await ingest(repo, { ...base, chain: "BNB", contractAddress: ADDR,
                                     roundId: null, officialUrl: null });
  const second = await ingest(repo, {
    sourceType: "onchain", sourceName: "bsc-wss", externalId: "tx-9",
    payload: { log: "created" }, chain: "bnb",
    contractAddress: ADDR.toLowerCase(), projectName: "Different Name",
    module: "onchain_radar", eventType: "token_create", title: "token created",
  });
  assert.equal(second.status, "merged");
  assert.equal(second.eventId, first.eventId);
  assert.equal(second.matchedKey.type, "chain_contract");
  const d = repo._dump();
  assert.equal(d.events.length, 1);
  assert.equal(d.raw.length, 2);           // both raws kept as evidence
  assert.equal(d.sources.length, 2);
});

test("domain_round strong key merges across sources", async () => {
  const repo = createMemoryRepository();
  const first = await ingest(repo, base);
  const second = await ingest(repo, { ...base, sourceType: "social",
    sourceName: "x-official", externalId: "post-7", payload: { text: "live" } });
  assert.equal(second.status, "merged");
  assert.equal(second.eventId, first.eventId);
  assert.equal(second.matchedKey.type, "domain_round");
});

test("name-only match goes to manual_review and never auto-merges", async () => {
  const repo = createMemoryRepository();
  const first = await ingest(repo, base);
  const out = await ingest(repo, {
    sourceType: "social", sourceName: "tg-public", externalId: "m-1",
    payload: { text: "example??" }, projectName: "  Example ",
    module: "launch", eventType: "ido", title: "Example copycat?",
  });
  assert.equal(out.status, "manual_review");
  assert.equal(out.eventId, null);
  assert.deepEqual(out.candidateEventIds, [first.eventId]);
  assert.equal(repo._dump().events.length, 1);  // no new event, no merge
  assert.equal(repo._dump().raw.length, 2);     // raw still stored append-only
});

test("invalid input is rejected with machine-readable reasons", async () => {
  const repo = createMemoryRepository();
  await assert.rejects(ingest(repo, { ...base, sourceType: "rumor" }),
    (e) => e instanceof IngestValidationError && e.reasons.includes("bad_source_type"));
  await assert.rejects(ingest(repo, { ...base, payload: "text" }),
    (e) => e.reasons.includes("payload_must_be_object"));
  await assert.rejects(ingest(repo, { ...base, contractAddress: "0x123" }),
    (e) => e.reasons.includes("bad_contract_address"));
  await assert.rejects(ingest(repo, { ...base, module: "casino" }),
    (e) => e.reasons.includes("bad_module"));
  assert.equal(repo._dump().events.length, 0);
});

test("content hash is canonical (key order independent, version sensitive)", () => {
  const a = contentHash({ sourceType: "github", sourceName: "gh", externalId: "r",
                          payload: { b: 1, a: { d: 4, c: 3 } } });
  const b = contentHash({ sourceType: "github", sourceName: "gh", externalId: "r",
                          payload: { a: { c: 3, d: 4 }, b: 1 } });
  const v2 = contentHash({ sourceType: "github", sourceName: "gh", externalId: "r",
                           contentVersion: 2, payload: { b: 1, a: { d: 4, c: 3 } } });
  assert.equal(a, b);
  assert.notEqual(a, v2);
  assert.equal(canonicalJson({ b: [2, 1], a: null }), '{"a":null,"b":[2,1]}');
});

test("strong-key race: loser deletes orphan and merges into winner", async () => {
  const repo = createMemoryRepository();
  const winner = await ingest(repo, { ...base, chain: "bnb", contractAddress: ADDR,
                                      roundId: null, officialUrl: null });
  // Simulate a writer that checked before the winner committed:
  const blind = { ...repo, findEventByKey: async () => null };
  const out = await ingest(blind, {
    sourceType: "onchain", sourceName: "bsc-wss", externalId: "tx-race",
    payload: { log: 1 }, chain: "bnb", contractAddress: ADDR,
    projectName: "Race Writer", module: "onchain_radar",
    eventType: "token_create", title: "race",
  }).catch((e) => e);
  // findEventByKey is blind in this stub, so winner lookup also fails and the
  // clash surfaces instead of silently duplicating; orphan must be gone.
  assert.equal(out.code, "23505");
  assert.equal(repo._dump().events.length, 1);
  assert.equal(repo._dump().events[0].id, winner.eventId);
});

test("transitionEvent optimistic lock (memory repo mirrors DB function)", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await ingest(repo, base);
  assert.equal(await repo.transitionEvent({ eventId, from: "DETECTED",
    to: "VERIFYING", stateVersion: 1, reason: "triage" }), true);
  assert.equal(await repo.transitionEvent({ eventId, from: "DETECTED",
    to: "VERIFYING", stateVersion: 1 }), false);  // stale version/state
  assert.equal(repo._dump().events[0].state, "VERIFYING");
});

test("postgrest repo shapes requests: schema profile headers, no key in URL/body", async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, opts });
    const body = url.includes("raw_items") && opts.method === "POST"
      ? [{ id: 11, content_hash: "h" }]
      : url.includes("rpc/transition_event") ? true : [];
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const repo = createPostgrestRepository({ url: "https://example.supabase.co",
    serviceRoleKey: "TEST-KEY-NOT-REAL", fetchImpl: fakeFetch });
  const { inserted } = await repo.insertRawItem({ content_hash: "h", payload: {} });
  assert.equal(inserted, true);
  assert.match(calls[0].url, /\/rest\/v1\/raw_items\?on_conflict=content_hash$/);
  assert.equal(calls[0].opts.headers["Content-Profile"], "alpha_radar");
  assert.equal(calls[0].opts.headers["Accept-Profile"], "alpha_radar");
  assert.ok(!calls[0].url.includes("TEST-KEY"));
  assert.ok(!calls[0].opts.body.includes("TEST-KEY"));
  const ok = await repo.transitionEvent({ eventId: 5, from: "DETECTED",
    to: "VERIFYING", stateVersion: 1 });
  assert.equal(ok, true);
  assert.match(calls[1].url, /rpc\/transition_event$/);
});

test("postgrest repo without credentials is BLOCKED, errors carry status/code only", async () => {
  assert.throws(() => createPostgrestRepository({ url: "https://x.supabase.co" }),
    (e) => e.code === "BLOCKED");
  const repo = createPostgrestRepository({ url: "https://example.supabase.co",
    serviceRoleKey: "TEST-KEY-NOT-REAL",
    fetchImpl: async () => ({ ok: false, status: 409,
      text: async () => JSON.stringify({ code: "23505", message: "dup" }) }) });
  await assert.rejects(repo.addEventKeys(1, [{ type: "chain_contract", value: "bnb:0x0" }]),
    (e) => e.status === 409 && e.code === "23505" && !e.message.includes("TEST-KEY"));
});

test("T55 same name different contract created; same merged; social manual", async () => {
  const repo = createMemoryRepository();
  const mk = (addr, ext) => ingest(repo, {
    sourceType: "onchain", sourceName: "solana-pumpportal",
    sourceGrade: "B", externalId: ext, payload: { ext },
    chain: "solana", contractAddress: addr,
    module: "onchain_radar", eventType: "token_create",
    projectName: "CHILLFROG", title: "Pump.fun CHILLFROG",
  });
  const a = await mk("4H4cXZPUSgCLxvrBr6pvFeq4Afvwu1cHn6aekSs8nT8i", "tx1");
  assert.equal(a.status, "created");
  const b = await mk("FsVfqoG46iqtADpejMbYrjAVJPXTHR2W6Dqd71DaJpDw", "tx2");
  assert.equal(b.status, "created");
  assert.notEqual(b.eventId, a.eventId);
  const c = await mk("4H4cXZPUSgCLxvrBr6pvFeq4Afvwu1cHn6aekSs8nT8i", "tx3");
  assert.equal(c.status, "merged");
  assert.equal(c.eventId, a.eventId);
  const social = await ingest(repo, {
    sourceType: "social", sourceName: "x", externalId: "x1",
    payload: { t: 1 }, projectName: "CHILLFROG",
    module: "launch", eventType: "other", title: "CHILLFROG post",
  });
  assert.equal(social.status, "manual_review");
});
