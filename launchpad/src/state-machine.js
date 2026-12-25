// 任务状态机 + Freshness Check 分流 + WAITING 对账判定（阶段1骨架，纯函数）
// 真正的流转必须走 DDL 里的 launchpad.transition_task()：
//   UPDATE ... WHERE state=$old AND state_version=$old_ver（乐观锁）+ 同事务写 task_logs。
// 本模块只定义合法边与分流判定，供 API 层与 n8n 回调共用同一口径。

export const STATES = [
  "PENDING", "SCORING", "WAITING", "VERIFYING", "EXECUTING",
  "DONE", "FAILED", "EXPIRED", "CANCELLED",
];

export const TRANSITIONS = {
  PENDING: ["SCORING", "CANCELLED"],
  SCORING: ["WAITING", "FAILED", "CANCELLED"],
  FAILED: ["SCORING", "CANCELLED"], // 退避重试回 SCORING；超限告警后人工取消
  WAITING: ["VERIFYING", "SCORING", "EXPIRED", "CANCELLED"], // 事件版本变化回 SCORING
  VERIFYING: ["EXECUTING", "DONE", "SCORING", "EXPIRED", "CANCELLED"],
  EXECUTING: ["DONE", "SCORING", "FAILED"], // 执行期事件版本变化回 SCORING，旧链接作废
  DONE: ["SCORING"], // 仅观察任务遇重大更新重开（原位 state_version+1）；放弃任务不自动重开，API 层按 decisions.choice 拦截
  EXPIRED: [],
  CANCELLED: [],
};

export function canTransition(from, to) {
  return Array.isArray(TRANSITIONS[from]) && TRANSITIONS[from].includes(to);
}

// Freshness Check（WAITING 收到确认 POST 后、进 VERIFYING 时执行）：
// 输入均为服务端事实，不信前端传值。
// 返回 { next, reason, invalidateTokens }，next 是目标状态。
export function freshnessCheck({ now, deadlineAt, withdrawn, eventVersion, tokenEventVersion, choice }) {
  if (withdrawn) return { next: "CANCELLED", reason: "announcement_withdrawn", invalidateTokens: true };
  if (deadlineAt && new Date(now).getTime() > new Date(deadlineAt).getTime()) {
    return { next: "EXPIRED", reason: "past_deadline", invalidateTokens: true };
  }
  if (eventVersion !== tokenEventVersion) {
    return { next: "SCORING", reason: "event_version_drift", invalidateTokens: true };
  }
  if (choice === "participate") return { next: "EXECUTING", reason: "fresh_participate", invalidateTokens: false };
  if (choice === "watch" || choice === "reject") {
    return { next: "DONE", reason: "fresh_" + choice, invalidateTokens: false };
  }
  return { next: "WAITING", reason: "unknown_choice", invalidateTokens: false };
}

// WAITING 对账兜底判定（定时巡检用，防 n8n 重启静默卡死）：
// 超过截止、或 WAITING 停留超过 maxWaitMs 且无有效令牌 -> 需要处置。
export function waitingNeedsReconcile({ state, now, deadlineAt, stateChangedAt, maxWaitMs, hasLiveToken }) {
  if (state !== "WAITING") return { needed: false, reason: null };
  const nowMs = new Date(now).getTime();
  if (deadlineAt && nowMs > new Date(deadlineAt).getTime()) {
    return { needed: true, reason: "waiting_past_deadline" };
  }
  const waitedMs = nowMs - new Date(stateChangedAt).getTime();
  if (waitedMs > maxWaitMs && !hasLiveToken) {
    return { needed: true, reason: "waiting_stale_no_live_token" };
  }
  return { needed: false, reason: null };
}
