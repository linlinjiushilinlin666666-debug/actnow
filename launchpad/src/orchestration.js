// 阶段2 编排回调契约骨架（n8n 自托管单实例，不裸露公网；实例部署属阶段5）。
// - resume_url 只存服务端：publicTaskView 剥掉 resume_url/token_hash，永不返回前端。
// - 服务端带签名头调用 resume_url：HMAC-SHA256(timestamp + "." + body)，密钥走 env
//   LAUNCHPAD_CALLBACK_SECRET，不进代码/日志/响应。
// - 回调接口限流：createRateLimiter 固定窗口。
// - 确认页 /confirm?token=...：只存 token_hash，原子消费（内存版 check-and-set，
//   Postgres 版走 DDL consume_action_token），消费前过 Freshness Check。
// - WAITING 对账：reconcileWaiting 复用 state-machine.waitingNeedsReconcile，
//   异常走 alerts.js 独立通路（waiting_reconcile）。
import { freshnessCheck, waitingNeedsReconcile } from "./state-machine.js";
import { sha256Hex } from "./intake.js";

export function publicTaskView(task) {
  if (!task) return null;
  const { resume_url, resumeUrl, token_hash, tokenHash, ...rest } = task;
  return rest;
}

// resume_url 服务端留存（内存版；Postgres 版落 tasks.resume_url，查询永不 SELECT 它）。
export function createResumeStore() {
  const store = new Map();
  return {
    save(taskId, resumeUrl) {
      if (!/^https?:\/\//i.test(String(resumeUrl || ""))) return { saved: false, reason: "invalid_resume_url" };
      store.set(String(taskId), String(resumeUrl));
      return { saved: true };
    },
    has(taskId) { return store.has(String(taskId)); },
    // 仅服务端调用 resume 时取用，禁止把返回值写进任何前端响应。
    _serverOnlyGet(taskId) { return store.get(String(taskId)) || null; },
    clear(taskId) { store.delete(String(taskId)); },
  };
}

async function hmacHex(secret, text) {
  const key = await globalThis.crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await globalThis.crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signCallback(secret, body, timestamp) {
  return hmacHex(secret, timestamp + "." + body);
}

export async function verifyCallbackSignature(secret, body, timestamp, signature, { maxSkewMs = 5 * 60 * 1000, now = Date.now() } = {}) {
  if (!secret || !signature || !timestamp) return false;
  if (Math.abs(now - Number(timestamp)) > maxSkewMs) return false;
  const expected = await signCallback(secret, body, timestamp);
  if (expected.length !== String(signature).length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ String(signature).charCodeAt(i);
  return diff === 0;
}

// 服务端调用 n8n resume_url（带签名头）。无 secret / 无 resume_url 如实返回不调用。
export async function callResume({ store, taskId, env, fetchImpl, payload, now = Date.now() } = {}) {
  const secret = env && env.LAUNCHPAD_CALLBACK_SECRET;
  if (!secret) return { called: false, reason: "callback_secret_not_configured" };
  const url = store && store._serverOnlyGet(taskId);
  if (!url) return { called: false, reason: "resume_url_not_stored" };
  const body = JSON.stringify({ taskId: String(taskId), ...(payload || {}) });
  const timestamp = String(now);
  const signature = await signCallback(secret, body, timestamp);
  const doFetch = fetchImpl || globalThis.fetch;
  try {
    const res = await doFetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-launchpad-timestamp": timestamp,
        "x-launchpad-signature": signature,
      },
      body,
    });
    return { called: true, ok: res.ok, status: res.status };
  } catch (e) {
    return { called: false, reason: "callback_error:" + (e && e.message ? e.message : "error") };
  }
}

// 固定窗口限流（回调接口用）：allow(key) -> { allowed, remaining, resetAt }
export function createRateLimiter({ limit = 30, windowMs = 60 * 1000, now = () => Date.now() } = {}) {
  const buckets = new Map();
  return {
    allow(key) {
      const t = now();
      const windowStart = Math.floor(t / windowMs) * windowMs;
      const bucketKey = String(key) + "@" + windowStart;
      const count = (buckets.get(bucketKey) || 0) + 1;
      buckets.set(bucketKey, count);
      if (buckets.size > 10000) buckets.clear();
      return { allowed: count <= limit, remaining: Math.max(0, limit - count), resetAt: windowStart + windowMs };
    },
  };
}

// 确认令牌存储（内存版）：只存 sha256(token)，明文只出现在通知链接里。
export function createTokenStore() {
  const tokens = new Map(); // token_hash -> {taskId, assessmentId, eventVersion, expiresAt, usedAt}
  return {
    async issue({ token, taskId, assessmentId, eventVersion, expiresAt }) {
      const hash = await sha256Hex(token);
      tokens.set(hash, { taskId, assessmentId, eventVersion, expiresAt, usedAt: null });
      return { issued: true };
    },
    async peek(token) {
      const rec = tokens.get(await sha256Hex(token));
      return rec ? { ...rec } : null;
    },
    // 原子消费：check-and-set 同步完成，并发重复提交只有一个成功。
    async consume(token, eventVersion, nowIso) {
      const hash = await sha256Hex(token);
      const rec = tokens.get(hash);
      if (!rec || rec.usedAt || rec.eventVersion !== eventVersion) return null;
      if (new Date(nowIso).getTime() > new Date(rec.expiresAt).getTime()) return null;
      rec.usedAt = nowIso;
      return { taskId: rec.taskId, assessmentId: rec.assessmentId };
    },
    async invalidateForTask(taskId, nowIso) {
      let n = 0;
      for (const rec of tokens.values()) {
        if (rec.taskId === taskId && !rec.usedAt) { rec.usedAt = nowIso; n += 1; }
      }
      return n;
    },
  };
}

// 确认页 POST 处理（纯逻辑，API 层注入存储与事件事实）：
// 令牌校验 -> Freshness Check 分流 -> 仅新鲜时原子消费。
// 返回 { ok, status, next, reason, taskId?, assessmentId? }，不回显 token/resume_url。
export async function handleConfirm({ tokenStore, token, choice, event, now }) {
  if (!token || typeof token !== "string" || token.length < 16) {
    return { ok: false, status: 400, next: null, reason: "invalid_token_format" };
  }
  if (!["participate", "watch", "reject"].includes(choice)) {
    return { ok: false, status: 400, next: null, reason: "invalid_choice" };
  }
  const rec = await tokenStore.peek(token);
  if (!rec) return { ok: false, status: 404, next: null, reason: "token_not_found" };
  if (rec.usedAt) return { ok: false, status: 409, next: null, reason: "token_already_used" };
  if (new Date(now).getTime() > new Date(rec.expiresAt).getTime()) {
    return { ok: false, status: 410, next: "EXPIRED", reason: "token_expired" };
  }
  const fresh = freshnessCheck({
    now, deadlineAt: event?.deadlineAt ?? null, withdrawn: !!event?.withdrawn,
    eventVersion: event?.version, tokenEventVersion: rec.eventVersion, choice,
  });
  if (fresh.invalidateTokens) await tokenStore.invalidateForTask(rec.taskId, now);
  if (fresh.next === "WAITING") return { ok: false, status: 409, next: fresh.next, reason: fresh.reason };
  if (["CANCELLED", "EXPIRED", "SCORING"].includes(fresh.next)) {
    return { ok: true, status: 200, next: fresh.next, reason: fresh.reason, taskId: rec.taskId };
  }
  const consumed = await tokenStore.consume(token, rec.eventVersion, now);
  if (!consumed) return { ok: false, status: 409, next: null, reason: "token_consume_conflict" };
  return { ok: true, status: 200, next: fresh.next, reason: fresh.reason, taskId: consumed.taskId, assessmentId: consumed.assessmentId };
}

// WAITING 对账巡检骨架：定时任务（GitHub Actions cron / CF scheduled）调用。
// tasks: [{id|task_id, state, deadlineAt|deadline_at, stateChangedAt|state_changed_at, hasLiveToken|has_live_token}]
// alerter 可选（alerts.js createAlerter），异常逐条告警 waiting_reconcile。
export async function reconcileWaiting({ tasks, now, maxWaitMs = 6 * 3600 * 1000, alerter } = {}) {
  const actions = [];
  for (const t of tasks || []) {
    const verdict = waitingNeedsReconcile({
      state: t.state || "WAITING", now,
      deadlineAt: t.deadlineAt ?? t.deadline_at ?? null,
      stateChangedAt: t.stateChangedAt ?? t.state_changed_at ?? now,
      maxWaitMs,
      hasLiveToken: !!(t.hasLiveToken ?? t.has_live_token),
    });
    if (verdict.needed) {
      const taskId = t.id ?? t.task_id;
      actions.push({ taskId, reason: verdict.reason, action: verdict.reason === "waiting_past_deadline" ? "expire" : "rescore_or_cancel" });
      if (alerter) await alerter.alert("waiting_reconcile", "WAITING 任务需对账 #" + taskId, verdict.reason);
    }
  }
  return { checked: (tasks || []).length, actions };
}
