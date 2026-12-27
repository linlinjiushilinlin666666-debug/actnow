// T19 GoPlus tests: local mock fetch, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository, createPostgrestRepository } from "../src/repository.js";
import { mapGoPlusResult, fetchGoPlus, runSecurityChecks,
  extractCandidateAddress, candidatesFromEvents } from "../src/goplus.js";

const ADDR = "0x793d2051dd1fa3399ae07e949e72cd0814bb4444";
const clean = {
  is_honeypot: "0", cannot_sell_all: "0", cannot_buy: "0", selfdestruct: "0",
  owner_change_balance: "0", hidden_owner: "0", is_mintable: "0",
  transfer_pausable: "0", is_blacklisted: "0", is_whitelisted: "0",
  is_proxy: "0", trading_cooldown: "0", personal_slippage_modifiable: "0",
  slippage_modifiable: "0", can_take_back_ownership: "0",
  anti_whale_modifiable: "0", is_anti_whale: "0", external_call: "0",
  honeypot_with_same_creator: "0", is_open_source: "1", is_in_dex: "1",
  trust_list: "1", buy_tax: "0", sell_tax: "0", transfer_tax: "0",
  token_name: "T", token_symbol: "T",
};
const mockFetch = (result, { status = 200, code = 1 } = {}) => async (url) => {
  assert.match(url, /token_security\/56\?contract_addresses=0x[0-9a-f]{40}/);
  return { ok: status === 200, status,
    json: async () => ({ code, message: code === 1 ? "OK" : "err",
      result: result ? { [ADDR]: result } : {} }) };
};

test("danger: honeypot / cannot_sell_all / tax>=50% => DANGEROUS", () => {
  assert.equal(mapGoPlusResult({ ...clean, is_honeypot: "1" }).riskStatus, "DANGEROUS");
  assert.equal(mapGoPlusResult({ ...clean, cannot_sell_all: "1" }).riskStatus, "DANGEROUS");
  const taxed = mapGoPlusResult({ ...clean, sell_tax: "0.99" });
  assert.equal(taxed.riskStatus, "DANGEROUS");
  assert.ok(taxed.dangerFlags.includes("sell_tax_ge_50pct"));
});

test("warning: mintable / proxy / tax>10% / not open source => WARNING", () => {
  assert.equal(mapGoPlusResult({ ...clean, is_mintable: "1" }).riskStatus, "WARNING");
  assert.equal(mapGoPlusResult({ ...clean, is_proxy: "1" }).riskStatus, "WARNING");
  assert.equal(mapGoPlusResult({ ...clean, buy_tax: "0.15" }).riskStatus, "WARNING");
  assert.equal(mapGoPlusResult({ ...clean, is_open_source: "0" }).riskStatus, "WARNING");
});

test("clean + positives + core present => SAFE_INDICATORS_FOUND (not 'safe')", () => {
  const m = mapGoPlusResult(clean);
  assert.equal(m.riskStatus, "SAFE_INDICATORS_FOUND");
  assert.deepEqual(m.missingFields, []);
});

test("missing core field => UNKNOWN, never safe; missing recorded null", () => {
  const { is_honeypot, ...rest } = clean;
  const m = mapGoPlusResult({ ...rest, transfer_tax: "" });
  assert.equal(m.riskStatus, "UNKNOWN");
  assert.equal(m.flags.is_honeypot, null);
  assert.ok(m.coreMissing.includes("is_honeypot"));
  assert.ok(m.missingFields.includes("transfer_tax"));
});

test("api failure: http/business/no-result throw, run writes nothing UNKNOWN", async () => {
  await assert.rejects(fetchGoPlus(ADDR, { fetchImpl: mockFetch(clean, { status: 429 }) }),
    /http_429/);
  await assert.rejects(fetchGoPlus(ADDR, { fetchImpl: mockFetch(clean, { code: 4000 }) }),
    /code 4000/);
  await assert.rejects(fetchGoPlus(ADDR, { fetchImpl: mockFetch(null) }), /no result/);
  const repo = createMemoryRepository();
  const out = await runSecurityChecks(repo,
    [{ eventId: 1, contractAddress: ADDR }],
    { fetchImpl: mockFetch(null), write: true });
  assert.equal(out[0].status, "failed");
  assert.equal(out[0].riskStatus, "UNKNOWN");
  assert.equal(repo._dump().riskChecks.length, 0);
});

test("write + idempotent: second run duplicate, one risk_checks row", async () => {
  const repo = createMemoryRepository();
  const cand = [{ eventId: 7, contractAddress: ADDR }];
  const first = await runSecurityChecks(repo, cand,
    { fetchImpl: mockFetch({ ...clean, is_mintable: "1" }), write: true });
  assert.equal(first[0].status, "written");
  assert.equal(first[0].riskStatus, "WARNING");
  const second = await runSecurityChecks(repo, cand,
    { fetchImpl: mockFetch(clean), write: true });
  assert.equal(second[0].status, "duplicate");
  const rows = repo._dump().riskChecks;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].checker, "goplus");
  assert.equal(rows[0].event_id, 7);
  assert.equal(rows[0].contract_id, null);
  assert.equal(rows[0].flags.is_mintable, true);
  assert.equal(rows[0].evidence.code, 1);
});

test("T25 batch recheck: same batch duplicate, new batch appends, old row intact", async () => {
  const repo = createMemoryRepository();
  const cand = [{ eventId: 7, contractAddress: ADDR }];
  const a1 = await runSecurityChecks(repo, cand,
    { fetchImpl: mockFetch(clean), write: true, batchKey: "batchA" });
  assert.equal(a1[0].status, "written");
  assert.equal(a1[0].batchKey, "batchA");
  const a2 = await runSecurityChecks(repo, cand,
    { fetchImpl: mockFetch(clean), write: true, batchKey: "batchA" });
  assert.equal(a2[0].status, "duplicate");
  assert.equal((await repo.listRiskChecks(7)).length, 1);
  const before = JSON.stringify((await repo.listRiskChecks(7))[0]);
  const b1 = await runSecurityChecks(repo, cand,
    { fetchImpl: mockFetch({ ...clean, is_mintable: "1" }),
      write: true, batchKey: "batchB" });
  assert.equal(b1[0].status, "written");
  const rows = await repo.listRiskChecks(7);
  assert.equal(rows.length, 2);
  assert.equal(JSON.stringify(rows[0]), before); // old row untouched
  assert.equal(rows[0].flags.batchKey, "batchA");
  assert.equal(rows[1].flags.batchKey, "batchB");
  assert.equal(rows[1].risk_status, "WARNING");
});

test("T25 no batchKey keeps legacy behavior; bad batchKey rejected; failure writes nothing", async () => {
  const repo = createMemoryRepository();
  const cand = [{ eventId: 8, contractAddress: ADDR }];
  await runSecurityChecks(repo, cand,
    { fetchImpl: mockFetch(clean), write: true, batchKey: "batchA" });
  const legacy = await runSecurityChecks(repo, cand,
    { fetchImpl: mockFetch(clean), write: true });
  assert.equal(legacy[0].status, "duplicate"); // any goplus row blocks legacy
  assert.equal(legacy[0].batchKey, null);
  await assert.rejects(runSecurityChecks(repo, cand,
    { fetchImpl: mockFetch(clean), write: true, batchKey: "bad key!" }),
    /bad_batch_key/);
  await assert.rejects(runSecurityChecks(repo, cand,
    { fetchImpl: mockFetch(clean), write: true, batchKey: "x".repeat(41) }),
    /bad_batch_key/);
  const failed = await runSecurityChecks(repo,
    [{ eventId: 9, contractAddress: ADDR }],
    { fetchImpl: mockFetch(null), write: true, batchKey: "batchA" });
  assert.equal(failed[0].status, "failed");
  assert.equal(failed[0].riskStatus, "UNKNOWN");
  assert.equal((await repo.listRiskChecks(9)).length, 0);
});

test("T25 CLI: bad batchKey exits 1 with BLOCKED (no env needed)", async () => {
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const script = fileURLToPath(new URL("../scripts/security-check.mjs",
    import.meta.url));
  const r = spawnSync(process.execPath, [script, "--batch=bad key"],
    { encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /BLOCKED/);
  assert.match(r.stdout, /bad batch key/);
});

const ZERO = "0x0000000000000000000000000000000000000000";
const OWNER = "0x1111111111111111111111111111111111111111";

test("T36 clean fixture no concentration fields stays SAFE_INDICATORS_FOUND", () => {
  const m = mapGoPlusResult(clean);
  assert.equal(m.riskStatus, "SAFE_INDICATORS_FOUND");
  assert.equal(m.concentration.ownerPercent, null);
  assert.equal(m.concentration.top10UnlockedPercent, null);
  assert.equal(m.concentration.holdersAvailable, false);
  assert.equal(m.concentration.lpLockedPercent, null);
  assert.deepEqual(m.flags.concentration, m.concentration);
});

test("T36 zero owner + owner_percent 100/0.406112 never alarms", () => {
  for (const pct of ["100", "0.406112"]) {
    const m = mapGoPlusResult({ ...clean, owner_address: ZERO,
      owner_percent: pct });
    assert.equal(m.concentration.ownerApplicable, false);
    assert.equal(m.concentration.ownerPercent, null);
    assert.equal(m.concentration.rawOwnerPercent, Number(pct));
    assert.ok(!m.warningFlags.includes("owner_holds_gt_10pct"));
    assert.equal(m.riskStatus, "SAFE_INDICATORS_FOUND");
  }
});

test("T36 owner/creator thresholds strict >, boundary 0.10 no trigger", () => {
  const o = mapGoPlusResult({ ...clean, owner_address: OWNER,
    owner_percent: "0.15" });
  assert.equal(o.riskStatus, "WARNING");
  assert.ok(o.warningFlags.includes("owner_holds_gt_10pct"));
  assert.ok(!o.dangerFlags.includes("owner_holds_gt_10pct"));
  const c = mapGoPlusResult({ ...clean, creator_address: OWNER,
    creator_percent: "0.11" });
  assert.ok(c.warningFlags.includes("creator_holds_gt_10pct"));
  const edge = mapGoPlusResult({ ...clean, owner_address: OWNER,
    owner_percent: "0.10", creator_address: OWNER, creator_percent: "0.10" });
  assert.ok(!edge.warningFlags.some((f) => f.includes("holds_gt")));
  const missing = mapGoPlusResult({ ...clean, owner_address: OWNER });
  assert.equal(missing.concentration.ownerPercent, null);
  assert.ok(!missing.warningFlags.includes("owner_holds_gt_10pct"));
});

test("T36 top10 unlocked excludes locked burn, 0.85 warns", () => {
  const cakeLike = mapGoPlusResult({ ...clean, holders: [
    { address: ZERO, percent: "0.9409", is_locked: 1 },
    { address: OWNER, percent: "0.033", is_locked: 0 },
  ] });
  assert.ok(Math.abs(cakeLike.concentration.top10UnlockedPercent - 0.033) < 1e-9);
  assert.ok(!cakeLike.warningFlags.includes("top10_unlocked_gt_80pct"));
  const concentrated = mapGoPlusResult({ ...clean, holders: [
    { address: OWNER, percent: "0.85", is_locked: 0 }] });
  assert.equal(concentrated.riskStatus, "WARNING");
  assert.ok(concentrated.warningFlags.includes("top10_unlocked_gt_80pct"));
});

test("T36 holder_count unreliable, empty holders/lp_holders => nulls", () => {
  const m = mapGoPlusResult({ ...clean, holder_count: "0",
    holders: [], lp_holders: [] });
  assert.equal(m.concentration.top10UnlockedPercent, null);
  assert.equal(m.concentration.holdersAvailable, false);
  assert.equal(m.concentration.lpLockedPercent, null);
  assert.equal(m.riskStatus, "SAFE_INDICATORS_FOUND");
  const lp = mapGoPlusResult({ ...clean, lp_holders: [
    { percent: "0.6", is_locked: 1 }, { percent: "0.4", is_locked: 0 }] });
  assert.equal(lp.concentration.lpLockedPercent, 0.6);
});

test("T36 runSecurityChecks entry carries concentration (dry-run)", async () => {
  const repo = createMemoryRepository();
  const out = await runSecurityChecks(repo,
    [{ eventId: null, contractAddress: ADDR }],
    { fetchImpl: mockFetch({ ...clean, owner_address: ZERO,
      owner_percent: "0.406112", creator_address: OWNER,
      creator_percent: "0.032029", holders: [] }) });
  assert.equal(out[0].concentration.ownerPercent, null);
  assert.equal(out[0].concentration.creatorPercent, 0.032029);
  assert.equal(out[0].concentration.top10UnlockedPercent, null);
});

test("T49 candidates: token_create first, liquidity included, ido excluded", async () => {
  const repo = createMemoryRepository();
  const addr = ADDR;
  for (const event_type of ["token_create", "migration", "liquidity",
      "ido", "listing"])
    await repo.createEvent({ event_type, chain: "bnb",
      contract_address: addr, title: event_type });
  await repo.createEvent({ event_type: "token_create", chain: "eth",
    contract_address: addr, title: "wrong chain" });
  const got = await repo.listRecentContractEvents(20);
  assert.deepEqual(got.map((e) => e.event_type),
    ["token_create", "liquidity", "migration"]);
  const limited = await repo.listRecentContractEvents(1);
  assert.equal(limited[0].event_type, "token_create");
});

test("T49 postgrest candidates query filters event_type and chain", async () => {
  let seenUrl = "";
  const repo = createPostgrestRepository({
    url: "https://example.supabase.co", serviceRoleKey: "test-key",
    schema: "alpha_radar",
    fetchImpl: async (url) => { seenUrl = String(url);
      return { ok: true, status: 200, text: async () => "[]" }; },
  });
  await repo.listRecentContractEvents(20);
  assert.ok(seenUrl.includes("event_type=in.(token_create,migration,liquidity)"),
    seenUrl);
  assert.ok(seenUrl.includes("chain=eq.bnb"), seenUrl);
});

test("T46 multichain: base/eth URLs, write, solana unsupported", async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ({ code: 1,
      message: "OK", result: { [ADDR]: clean } }) };
  };
  const repo = createMemoryRepository();
  const out = await runSecurityChecks(repo, [
    { eventId: 1, contractAddress: ADDR, chain: "base" },
    { eventId: 2, contractAddress: ADDR, chain: "eth" },
    { eventId: 3, contractAddress: "DnTfvmnFNKYrB9AA8uwbUT3G8xiYNkTmDbWJ18pZHt1Q",
      chain: "solana" },
  ], { fetchImpl, write: true });
  assert.match(urls[0], /token_security\/8453\?/);
  assert.match(urls[1], /token_security\/1\?/);
  assert.equal(urls.length, 2); // solana never fetched
  assert.equal(out[0].status, "written");
  assert.equal(out[1].status, "written");
  assert.equal(out[2].status, "unsupported_chain");
  const rows = repo._dump().riskChecks;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].flags.chain, "base");
  assert.equal(rows[0].flags.chainId, 8453);
  assert.equal(rows[1].evidence.chain, "eth");
  // repository chain filter
  repo._dump(); // noop
  const evRepo = createMemoryRepository();
  await evRepo.createEvent({ chain: "base", event_type: "token_create",
    contract_address: ADDR, title: "b" });
  await evRepo.createEvent({ chain: "solana", event_type: "token_create",
    contract_address: "DnTfvmnFNKYrB9AA8uwbUT3G8xiYNkTmDbWJ18pZHt1Q",
    title: "s" });
  assert.equal((await evRepo.listRecentContractEvents(5)).length, 0);
  assert.equal((await evRepo.listRecentContractEvents(5, ["base"])).length, 1);
  assert.equal((await evRepo.listRecentContractEvents(5,
    ["bnb", "base", "eth"])).length, 1);
});

test("T49 liquidity address extraction excludes quote assets", () => {
  const wbnb = "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c";
  const pair = "0x4444444444444444444444444444444444444444";
  assert.equal(extractCandidateAddress({ event_type: "liquidity",
    contract_address: pair,
    title: `PancakeSwap V2 新交易对 token0=${wbnb} token1=${ADDR} pair=${pair}` }),
    ADDR);
  assert.equal(extractCandidateAddress({ event_type: "liquidity",
    contract_address: pair,
    title: `Base Uniswap V3 新池子 token0=0x4200000000000000000000000000000000000006 token1=${ADDR} fee=3000` }),
    ADDR);
  // both sides quote -> no candidate, never query the pair
  assert.equal(extractCandidateAddress({ event_type: "liquidity",
    contract_address: pair,
    title: `token0=${wbnb} token1=0x55d398326f99059ff775485246999027b3197955` }),
    null);
  assert.equal(extractCandidateAddress({ event_type: "token_create",
    contract_address: ADDR, title: "x" }), ADDR);
  assert.equal(candidatesFromEvents([{ id: 9, chain: "bnb",
    event_type: "liquidity", contract_address: pair,
    title: `token0=${wbnb} token1=${ADDR}` }])[0].contractAddress, ADDR);
});

test("T51 retry: 4029 then success; exhausted fails no write; 429; pace", async () => {
  const sleeps = [];
  const sleepImpl = async (ms) => { sleeps.push(ms); };
  let calls = 0;
  const flaky = async () => {
    calls++;
    if (calls < 3) return { ok: true, status: 200, json: async () =>
      ({ code: 4029, message: "too many requests", result: {} }) };
    return { ok: true, status: 200, json: async () =>
      ({ code: 1, message: "OK", result: { [ADDR]: clean } }) };
  };
  const repo = createMemoryRepository();
  const out = await runSecurityChecks(repo,
    [{ eventId: 1, contractAddress: ADDR }],
    { fetchImpl: flaky, write: true, retries: 2, sleepImpl });
  assert.equal(out[0].status, "written");
  assert.deepEqual(sleeps, [1500, 3000]);
  // exhausted: always 4029 -> failed, nothing written
  const always = async () => ({ ok: true, status: 200,
    json: async () => ({ code: 4029, message: "too many requests",
      result: {} }) });
  const repo2 = createMemoryRepository();
  const out2 = await runSecurityChecks(repo2,
    [{ eventId: 1, contractAddress: ADDR }],
    { fetchImpl: always, write: true, retries: 1, sleepImpl });
  assert.equal(out2[0].status, "failed");
  assert.equal(repo2._dump().riskChecks.length, 0);
  // HTTP 429 retry
  let c429 = 0;
  const f429 = async () => {
    c429++;
    if (c429 === 1) return { ok: false, status: 429,
      json: async () => ({ message: "slow down" }) };
    return { ok: true, status: 200, json: async () =>
      ({ code: 1, message: "OK", result: { [ADDR]: clean } }) };
  };
  const out3 = await runSecurityChecks(createMemoryRepository(),
    [{ eventId: 1, contractAddress: ADDR }],
    { fetchImpl: f429, retries: 2, sleepImpl });
  assert.equal(out3[0].status, "checked");
  // pace between candidates
  sleeps.length = 0;
  await runSecurityChecks(createMemoryRepository(), [
    { eventId: 1, contractAddress: ADDR },
    { eventId: 2, contractAddress: ADDR },
    { eventId: 3, contractAddress: ADDR },
  ], { fetchImpl: mockFetch(clean), paceMs: 700, sleepImpl });
  assert.deepEqual(sleeps, [700, 700]);
});
