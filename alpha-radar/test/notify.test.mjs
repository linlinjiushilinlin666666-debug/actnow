import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository, createPostgrestRepository } from "../src/repository.js";
import { ingest } from "../src/ingest.js";
import { evaluateEvent } from "../src/lifecycle.js";
import { classifyPriority, buildPayload, dedupKey,
         enqueueNotifications, dispatchNotifications } from "../src/notify.js";

let n = 0;
async function seed(repo, over = {}) {
  n++;
  const addr = `0x${String(1000 + n).padStart(40, "0")}`;
  return ingest(repo, {
    sourceType: "official_api", sourceName: "official", sourceGrade: "S",
    externalId: `nt-${n}`, payload: { n }, projectName: `Proj ${n}`,
    chain: "bnb", contractAddress: addr, module: "launch",
    eventType: "ido", title: `Proj ${n} IDO`, ...over,
  });
}
const inputs = {
  credibilityInputs: { officialSource: 100, onchainEvidence: 80, codeEvidence: null, multiSource: 50, timeliness: 90 },
  valueInputs: { safety: 80, teamProject: 70, tokenomicsReward: 60, participationCost: 90, heatCompetition: null },
};
const safeRisk = { checker: "manual", dangerFlags: [], warningFlags: [],
  positiveIndicators: ["a", "b", "c"], evidenceCount: 3, flags: {}, evidence: {} };

test("S priority: actionable + official + window, dual channel queued, dedup no-op", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await seed(repo);
  await evaluateEvent(repo, eventId, { ...inputs, risk: safeRisk, actionWindowOpen: true });
  const r = await enqueueNotifications(repo, eventId, { actionWindowOpen: true });
  assert.equal(r.priority, "S"); assert.equal(r.template, "new_actionable");
  assert.deepEqual(r.rows.map((x) => x.channel), ["telegram", "wxpusher"]);
  assert.ok(r.rows.every((x) => x.inserted && x.status === "queued"));
  const again = await enqueueNotifications(repo, eventId, { actionWindowOpen: true });
  assert.ok(again.rows.every((x) => !x.inserted)); // same dedup_key
  assert.equal((await repo.listNotifications(eventId)).length, 2);
  const rescore = await enqueueNotifications(repo, eventId,
    { actionWindowOpen: true, alertReason: "rescore" });
  assert.ok(rescore.rows.every((x) => x.inserted)); // re-alert allowed
});

test("dispatch: one channel fails, other sent; missing sender stays queued blocked", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await seed(repo);
  await evaluateEvent(repo, eventId, { ...inputs, risk: safeRisk, actionWindowOpen: true });
  await enqueueNotifications(repo, eventId, { actionWindowOpen: true });
  const sent = [];
  const d1 = await dispatchNotifications(repo, { senders: {
    telegram: async (p) => { sent.push(p.title); },
    wxpusher: async () => { throw new Error("wx down"); },
  } });
  assert.deepEqual(d1.results.map((x) => x.outcome), ["sent", "failed"]);
  const rows = await repo.listNotifications(eventId);
  assert.equal(rows[0].status, "sent"); assert.ok(rows[0].sent_at);
  assert.equal(rows[1].status, "failed"); assert.match(rows[1].error, /wx down/);

  const repo2 = createMemoryRepository();
  const s2 = await seed(repo2);
  await evaluateEvent(repo2, s2.eventId, { ...inputs, risk: safeRisk, actionWindowOpen: true });
  await enqueueNotifications(repo2, s2.eventId, { actionWindowOpen: true });
  const d2 = await dispatchNotifications(repo2, { senders: {} });
  assert.ok(d2.results.every((x) => x.outcome === "blocked_no_sender"));
  assert.equal((await repo2.listQueuedNotifications()).length, 2); // never fake-sent
});

test("C archive state suppressed, B single-source site only", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await seed(repo); // DETECTED, not evaluated
  const c = await enqueueNotifications(repo, eventId);
  assert.equal(c.priority, "C");
  assert.deepEqual(c.rows.map((x) => [x.channel, x.status]), [["site", "suppressed"]]);
  assert.equal((await repo.listQueuedNotifications()).length, 0);
  const b = classifyPriority({ event: { state: "VERIFYING" },
    evidence: { hasOfficialSource: false, sourceCount: 1 } });
  assert.equal(b.priority, "B");
  const a = classifyPriority({ event: { state: "WATCHING" },
    evidence: { hasOfficialSource: true, sourceCount: 1 } });
  assert.equal(a.priority, "A");
});

test("veto/suspicious is A risk_alert, never packaged as opportunity", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await seed(repo);
  await evaluateEvent(repo, eventId, { ...inputs, risk: safeRisk,
    actionWindowOpen: true, vetoFlags: { honeypotConfirmed: true } });
  const r = await enqueueNotifications(repo, eventId, { actionWindowOpen: true });
  assert.equal(r.priority, "A"); assert.equal(r.template, "risk_alert");
  const rows = await repo.listNotifications(eventId);
  assert.equal(rows[0].payload.veto, true);
  assert.match(rows[0].payload.disclaimer, /不构成投资建议/);
});

test("payload drops official link on domain mismatch, keeps verified", () => {
  const event = { title: "T", state: "ACTIONABLE", module: "launch",
    event_type: "ido", official_domain: "example.com" };
  const bad = buildPayload({ event, priority: "S", officialUrl: "https://evil-example.com/x" });
  assert.equal(bad.officialUrl, null); assert.equal(bad.officialLinkVerified, false);
  const good = buildPayload({ event, priority: "S", officialUrl: "https://app.example.com/x" });
  assert.equal(good.officialUrl, "https://app.example.com/x");
  assert.equal(good.officialLinkVerified, true);
  assert.equal(dedupKey({ eventId: 9, template: "new_actionable", channel: "telegram",
    alertReason: "initial", eventVersion: 1, scoreVersion: 2 }),
    "9:new_actionable:telegram:initial:1:2");
});

test("unknown event / bad alert reason rejected", async () => {
  const repo = createMemoryRepository();
  await assert.rejects(() => enqueueNotifications(repo, 999), /event_not_found/);
  const { eventId } = await seed(repo);
  await assert.rejects(() => enqueueNotifications(repo, eventId, { alertReason: "spam" }),
    /bad_alert_reason/);
});

test("postgrest notification shape, key never in url/body", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 201, text: async () => JSON.stringify([{ id: 5, status: "queued" }]) };
  };
  const repo = createPostgrestRepository({ url: "https://x.supabase.co",
    serviceRoleKey: "SECRETKEY", fetchImpl });
  const r = await repo.addNotification({ event_id: 1, channel: "telegram",
    template: "new_actionable", payload: {}, dedup_key: "1:new_actionable:telegram:initial:1:1" });
  assert.equal(r.inserted, true);
  // Partial unique index on dedup_key: on_conflict is NOT usable (42P10).
  assert.match(calls[0].url, /\/notifications$/);
  assert.ok(!calls[0].url.includes("on_conflict"));
  assert.equal(calls[0].init.headers.Prefer, "return=representation");
  assert.ok(!calls[0].url.includes("SECRETKEY"));
  assert.ok(!calls[0].init.body.includes("SECRETKEY"));
  assert.equal(calls[0].init.headers["Content-Profile"], "alpha_radar");
});

test("postgrest notification 409/23505 conflict returns existing, no dup", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (init.method === "POST")
      return { ok: false, status: 409,
        text: async () => JSON.stringify({ code: "23505", message: "duplicate key" }) };
    return { ok: true, status: 200,
      text: async () => JSON.stringify([{ id: 5, status: "queued",
        dedup_key: "1:new_actionable:telegram:initial:1:1" }]) };
  };
  const repo = createPostgrestRepository({ url: "https://x.supabase.co",
    serviceRoleKey: "SECRETKEY", fetchImpl });
  const r = await repo.addNotification({ event_id: 1, channel: "telegram",
    template: "new_actionable", payload: {}, dedup_key: "1:new_actionable:telegram:initial:1:1" });
  assert.equal(r.inserted, false);
  assert.equal(r.row.id, 5);
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /notifications\?dedup_key=eq\./);
  assert.ok(calls.every((c) => !c.url.includes("SECRETKEY")));
});

test("postgrest notification non-conflict error rethrown, key not leaked", async () => {
  const fetchImpl = async () => ({ ok: false, status: 400,
    text: async () => JSON.stringify({ code: "23503", message: "fk violation" }) });
  const repo = createPostgrestRepository({ url: "https://x.supabase.co",
    serviceRoleKey: "SECRETKEY", fetchImpl });
  await assert.rejects(
    () => repo.addNotification({ event_id: 1, channel: "telegram",
      template: "t", payload: {}, dedup_key: "k" }),
    (e) => e.code === "23503" && e.status === 400 && !e.message.includes("SECRETKEY"));
});

test("T52 onchain-only WATCHING site only; official/multi A; risk/actionable keep", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await seed(repo, { sourceType: "onchain",
    sourceName: "chain-pairs", sourceGrade: "A" });
  const ev = await repo.getEvent(eventId);
  ev.state = "WATCHING";
  const r = await enqueueNotifications(repo, eventId, {});
  assert.equal(r.priority, "B");
  assert.deepEqual(r.rows.map((x) => x.channel), ["site"]);
  // official channel WATCHING still A dual
  assert.equal(classifyPriority({ event: { state: "WATCHING" },
    evidence: { hasOfficialChannel: true, sourceCount: 1 } }).priority, "A");
  // multi-source WATCHING still A
  assert.equal(classifyPriority({ event: { state: "WATCHING" },
    evidence: { hasOfficialChannel: false, sourceCount: 2 } }).priority, "A");
  // onchain grade A alone B
  assert.equal(classifyPriority({ event: { state: "CONFIRMED" },
    evidence: { hasOfficialSource: true, hasOfficialChannel: false,
      sourceCount: 1 } }).priority, "B");
  // SUSPICIOUS / ACTIONABLE unchanged
  assert.equal(classifyPriority({ event: { state: "SUSPICIOUS" },
    evidence: {} }).template, "risk_alert");
  assert.equal(classifyPriority({ event: { state: "ACTIONABLE" },
    evidence: { hasOfficialChannel: false, sourceCount: 1 } }).priority, "A");
});

test("T52 dispatch drains >50 external, site isolated, missing sender kept", async () => {
  const repo = createMemoryRepository();
  for (let i = 0; i < 60; i++)
    await repo.addNotification({ event_id: 1, channel: "telegram",
      template: "state_change", payload: { title: `t${i}` },
      status: "queued", alert_reason: "initial", event_version: 1,
      dedup_key: `k${i}` });
  for (let i = 0; i < 30; i++)
    await repo.addNotification({ event_id: 1, channel: "site",
      template: "state_change", payload: { title: `s${i}` },
      status: "queued", alert_reason: "initial", event_version: 1,
      dedup_key: `site${i}` });
  let sent = 0;
  const d = await dispatchNotifications(repo,
    { senders: { telegram: async () => { sent++; } } });
  assert.equal(sent, 60);
  assert.equal(d.processed, 60);
  assert.equal(d.remaining, 0);
  const site = (await repo.listQueuedNotifications(100, ["site"]));
  assert.equal(site.length, 30); // untouched, never sent
  // missing sender stays queued
  await repo.addNotification({ event_id: 1, channel: "wxpusher",
    template: "state_change", payload: { title: "w" },
    status: "queued", alert_reason: "initial", event_version: 1,
    dedup_key: "w1" });
  const d2 = await dispatchNotifications(repo, { senders: {} });
  assert.equal(d2.remaining, 1);
  assert.equal(d2.results[0].outcome, "blocked_no_sender");
});
