// T21 sender contract tests: mock fetch + memory repo, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import { dispatchNotifications } from "../src/notify.js";
import { createSenders, buildTelegramRequest, buildNtfyRequest,
  summarizeRequest,
  suppressSmokeNotifications, SenderError } from "../src/senders.js";

const ENV = { TELEGRAM_BOT_TOKEN: "123456:SECRETTOKEN",
  TELEGRAM_CHAT_ID: "424242", WXPUSHER_SPT: "SPT_SECRET" };
const PAYLOAD = { title: "测试事件", priority: "A", state: "WATCHING",
  disclaimer: "情报提醒，不构成投资建议；参与前人工核查官方原文与合约。" };
const okFetch = (seen) => async (url, opts) => {
  seen.push({ url, body: JSON.parse(opts.body) });
  const isTg = url.includes("api.telegram.org");
  return { ok: true, status: 200,
    json: async () => isTg ? { ok: true, result: {} } : { code: 1000, msg: "ok" } };
};

test("telegram request construction; summary redacts token", () => {
  const req = buildTelegramRequest({ token: ENV.TELEGRAM_BOT_TOKEN,
    chatId: "424242", text: "hi" });
  assert.equal(req.url,
    "https://api.telegram.org/bot123456:SECRETTOKEN/sendMessage");
  assert.deepEqual(req.body, { chat_id: "424242", text: "hi" });
  const s = summarizeRequest("telegram", req);
  assert.ok(!JSON.stringify(s).includes("SECRETTOKEN"));
  assert.match(s.url, /bot<redacted>/);
});

test("missing credentials BLOCKED listing variable names", async () => {
  const { senders, missing } = createSenders({});
  assert.deepEqual(missing.telegram, ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"]);
  assert.deepEqual(missing.wxpusher, ["WXPUSHER_SPT"]);
  await assert.rejects(senders.telegram(PAYLOAD),
    (e) => e instanceof SenderError && e.kind === "missing_credentials" &&
      /TELEGRAM_BOT_TOKEN/.test(e.message));
});

test("success both channels; wxpusher simple-push shape, spt not in summary", async () => {
  const seen = [];
  const { senders } = createSenders(ENV, { fetchImpl: okFetch(seen) });
  await senders.telegram(PAYLOAD);
  await senders.wxpusher(PAYLOAD);
  assert.equal(seen.length, 2);
  assert.equal(seen[1].url,
    "https://wxpusher.zjiecode.com/api/send/message/simple-push");
  assert.equal(seen[1].body.spt, "SPT_SECRET");
  assert.equal(seen[1].body.contentType, 2);
});

test("http/business/timeout classified, never fake success", async () => {
  const http = createSenders(ENV, { fetchImpl: async () =>
    ({ ok: false, status: 401, json: async () => ({ description: "Unauthorized" }) }) });
  await assert.rejects(http.senders.telegram(PAYLOAD),
    (e) => e.kind === "http" && /http_401/.test(e.message) &&
      !e.message.includes("SECRETTOKEN"));
  const biz = createSenders(ENV, { fetchImpl: async () =>
    ({ ok: true, status: 200, json: async () => ({ code: 1001, msg: "bad spt" }) }) });
  await assert.rejects(biz.senders.wxpusher(PAYLOAD),
    (e) => e.kind === "business" && /1001/.test(e.message));
  const slow = createSenders(ENV, { timeoutMs: 20, fetchImpl: (url, opts) =>
    new Promise((_, reject) => opts.signal.addEventListener("abort", () => {
      const e = new Error("aborted"); e.name = "TimeoutError"; reject(e);
    })) });
  await assert.rejects(slow.senders.telegram(PAYLOAD), (e) => e.kind === "timeout");
});

test("dry-run senders never call fetch, summaries redacted", async () => {
  let fetched = 0;
  const summaries = [];
  const { senders } = createSenders(ENV, { dryRun: true,
    fetchImpl: async () => { fetched++; throw new Error("must not fetch"); },
    onDryRun: (s) => summaries.push(s) });
  await senders.telegram(PAYLOAD);
  await senders.wxpusher(PAYLOAD);
  assert.equal(fetched, 0);
  assert.equal(summaries.length, 2);
  assert.ok(!JSON.stringify(summaries).includes("SECRET"));
});

test("dispatch writeback: sent/failed/blocked_no_sender per channel", async () => {
  const repo = createMemoryRepository();
  for (const channel of ["telegram", "wxpusher", "site"])
    await repo.addNotification({ event_id: 1, channel, template: "state_change",
      payload: PAYLOAD, status: "queued", alert_reason: "initial",
      event_version: 1, score_id: null, dedup_key: `1:state_change:${channel}:initial:1:0` });
  const { senders } = createSenders(ENV, { fetchImpl: async (url) =>
    url.includes("telegram")
      ? { ok: true, status: 200, json: async () => ({ ok: true }) }
      : { ok: false, status: 500, json: async () => ({ msg: "boom" }) } });
  const r = await dispatchNotifications(repo,
    { senders: { telegram: senders.telegram, wxpusher: senders.wxpusher } });
  // T52: site isolated from external dispatch, stays queued untouched
  assert.deepEqual(r.results.map((x) => [x.channel, x.outcome]),
    [["telegram", "sent"], ["wxpusher", "failed"]]);
  const rows = repo._dump().notifications;
  assert.deepEqual(rows.map((x) => x.status), ["sent", "failed", "queued"]);
});

test("suppress only queued T07/T10 smoke, normal queued untouched, idempotent", async () => {
  const repo = createMemoryRepository();
  const add = (title, status, channel) => repo.addNotification({
    event_id: 12, channel, template: "state_change",
    payload: { title }, status, alert_reason: "initial",
    event_version: 1, score_id: null,
    dedup_key: `12:state_change:${channel}:initial:1:${title}:${status}` });
  await add("[T07 SMOKE] abc", "queued", "telegram");
  await add("[T07 SMOKE] abc", "queued", "wxpusher");
  await add("[T07 SMOKE] old", "sent", "telegram");
  await add("T10 Smoke 1798362351 IDO", "queued", "telegram");
  await add("T10 Smoke 1798362351 IDO", "queued", "wxpusher");
  await add("真实事件", "queued", "telegram");
  await add("Smoke 测试标题但非冒烟前缀", "queued", "telegram");
  const dry = await suppressSmokeNotifications(repo, { write: false });
  assert.equal(dry.matched.length, 4);
  assert.equal(dry.updated, 0);
  const run1 = await suppressSmokeNotifications(repo, { write: true });
  assert.equal(run1.updated, 4);
  const run2 = await suppressSmokeNotifications(repo, { write: true });
  assert.equal(run2.matched.length, 0);
  assert.equal(run2.updated, 0);
  assert.deepEqual(repo._dump().notifications.map((x) => x.status),
    ["suppressed", "suppressed", "sent", "suppressed", "suppressed",
     "queued", "queued"]);
});

test("T43 ntfy fallback: dedup, priority, redaction, errors", async () => {
  const TOPIC = "secret-topic-xyz";
  const req = buildNtfyRequest({ topic: TOPIC, text: "hello",
    payload: { priority: "S", title: "T".repeat(200) } });
  assert.equal(req.url, "https://ntfy.sh");
  assert.equal(req.body.priority, 4);
  assert.ok(req.body.title.length <= 120);
  assert.deepEqual(req.body.tags, ["satellite"]);
  const summary = summarizeRequest("ntfy", req);
  assert.ok(!JSON.stringify(summary).includes(TOPIC));
  assert.ok(summary.bodyKeys.includes("topic:<redacted>"));
  // both channels uncredentialed + topic: one fetch, both rows sent
  let calls = 0; const urls = [];
  const fetchImpl = async (url) => { calls++; urls.push(url);
    return { ok: true, status: 200,
      json: async () => ({ id: "abc123" }) }; };
  const { senders, missing, transports } =
    createSenders({ NTFY_TOPIC: TOPIC }, { fetchImpl });
  assert.deepEqual(missing, { telegram: [], wxpusher: [] });
  assert.deepEqual(transports,
    { telegram: "ntfy-fallback", wxpusher: "ntfy-fallback" });
  const payload = { title: "X", priority: "A", disclaimer: "d" };
  const repo = createMemoryRepository();
  for (const channel of ["telegram", "wxpusher"])
    await repo.addNotification({ event_id: 7, channel,
      template: "state_change", payload, status: "queued",
      alert_reason: "initial", event_version: 1, score_id: null,
      dedup_key: `7:state_change:${channel}:initial:1:0` });
  const out = await dispatchNotifications(repo, { senders, limit: 10 });
  assert.equal(calls, 1);
  assert.equal(urls[0], "https://ntfy.sh");
  const rows = repo._dump().notifications;
  assert.equal(rows.filter((n) => n.status === "sent").length, 2);
  // different payload sends again
  await senders.telegram({ title: "Y", priority: "A" }, { event_id: 8 });
  assert.equal(calls, 2);
  // real telegram credentials win over ntfy
  const seen2 = [];
  const cred = createSenders({ TELEGRAM_BOT_TOKEN: "t",
    TELEGRAM_CHAT_ID: "1", NTFY_TOPIC: TOPIC },
    { fetchImpl: async (url) => { seen2.push(url);
      return { ok: true, status: 200, json: async () => ({ ok: true }) }; } });
  assert.equal(cred.transports.telegram, "credential");
  assert.equal(cred.transports.wxpusher, "ntfy-fallback");
  await cred.senders.telegram(payload, { event_id: 9 });
  assert.match(seen2[0], /api\.telegram\.org/);
  // errors classified, topic never in message
  const http = createSenders({ NTFY_TOPIC: TOPIC },
    { fetchImpl: async () => ({ ok: false, status: 429,
      json: async () => ({}) }) });
  await assert.rejects(http.senders.telegram(payload, { event_id: 1 }),
    (e) => e.kind === "http" && !e.message.includes(TOPIC));
  const noid = createSenders({ NTFY_TOPIC: TOPIC },
    { fetchImpl: async () => ({ ok: true, status: 200,
      json: async () => ({}) }) });
  await assert.rejects(noid.senders.wxpusher(payload, { event_id: 2 }),
    (e) => e.kind === "business" && !e.message.includes(TOPIC));
  const slow = createSenders({ NTFY_TOPIC: TOPIC }, { timeoutMs: 20,
    fetchImpl: (url, opts) => new Promise((_, reject) =>
      opts.signal.addEventListener("abort", () => {
        const e = new Error("aborted"); e.name = "AbortError";
        reject(e); })) });
  await assert.rejects(slow.senders.telegram(payload, { event_id: 3 }),
    (e) => e.kind === "timeout" && !e.message.includes(TOPIC));
});
