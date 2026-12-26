// Alpha Radar 事件状态机（第一阶段，纯函数，无副作用）
// 11 状态：需求书 10 状态 + ARCHIVED（终态归档，主管补充口径）。
// 真正流转必须走 DB 乐观锁：UPDATE events SET state=$to, state_version=state_version+1
//   WHERE id=$id AND state=$from AND state_version=$ver，同事务写 event_state_logs。
// 本模块只定义合法边与进入/退出条件判定，供采集、评分、通知、API 共用同一口径。

export const STATES = [
  "DETECTED", "VERIFYING", "CONFIRMED", "SCORING", "WATCHING",
  "ACTIONABLE", "EXPIRED", "CANCELLED", "SUSPICIOUS", "REJECTED", "ARCHIVED",
];

// 合法边。原则：
// - DETECTED 只能先进 VERIFYING（未核实不得直接 CONFIRMED/ACTIONABLE）。
// - SUSPICIOUS 可回 VERIFYING 复核，也可 REJECTED；不得直接 ACTIONABLE。
// - EXPIRED/CANCELLED/REJECTED 只能 ARCHIVED（终态，不复活；新事实建新事件或新版本）。
// - WATCHING/ACTIONABLE 遇重大规则变化回 SCORING 重评（生成新版本，旧通知作废）。
export const TRANSITIONS = {
  DETECTED: ["VERIFYING", "SUSPICIOUS", "REJECTED", "EXPIRED", "CANCELLED"],
  VERIFYING: ["CONFIRMED", "SUSPICIOUS", "REJECTED", "EXPIRED", "CANCELLED"],
  CONFIRMED: ["SCORING", "SUSPICIOUS", "EXPIRED", "CANCELLED"],
  SCORING: ["WATCHING", "ACTIONABLE", "SUSPICIOUS", "REJECTED", "EXPIRED", "CANCELLED"],
  WATCHING: ["SCORING", "ACTIONABLE", "EXPIRED", "CANCELLED", "SUSPICIOUS"],
  ACTIONABLE: ["SCORING", "WATCHING", "EXPIRED", "CANCELLED", "SUSPICIOUS"],
  SUSPICIOUS: ["VERIFYING", "REJECTED", "EXPIRED", "CANCELLED"],
  EXPIRED: ["ARCHIVED"],
  CANCELLED: ["ARCHIVED"],
  REJECTED: ["ARCHIVED"],
  ARCHIVED: [],
};

export const TERMINAL = ["EXPIRED", "CANCELLED", "REJECTED", "ARCHIVED"];

export function canTransition(from, to) {
  return Array.isArray(TRANSITIONS[from]) && TRANSITIONS[from].includes(to);
}

// 进入条件判定（服务端事实输入，不信前端传值）。
// ctx: { hasOfficialSource, hasOnchainEvidence, sourceCount, riskStatus,
//        credibilityScore, valueScore, veto, deadlineAt, now, withdrawn, manualReview }
// 返回 { ok, reasons[] }，reasons 为未满足项（机器可读）。
export function checkEnter(to, ctx = {}) {
  const reasons = [];
  const now = ctx.now ? new Date(ctx.now).getTime() : Date.now();
  const pastDeadline = ctx.deadlineAt && now > new Date(ctx.deadlineAt).getTime();
  switch (to) {
    case "VERIFYING":
      if (!ctx.hasRawEvidence) reasons.push("missing_raw_evidence");
      break;
    case "CONFIRMED":
      // 官方来源，或链上证据+至少两源交叉；单 B/C 级线索不得确认。
      if (!(ctx.hasOfficialSource || (ctx.hasOnchainEvidence && (ctx.sourceCount ?? 0) >= 2)))
        reasons.push("insufficient_confirmation_evidence");
      if (ctx.withdrawn) reasons.push("withdrawn");
      break;
    case "SCORING":
      if (ctx.credibilityInputsReady !== true) reasons.push("credibility_inputs_not_ready");
      break;
    case "WATCHING":
      if (ctx.credibilityScore == null || ctx.valueScore == null) reasons.push("scores_missing");
      if (ctx.veto) reasons.push("hard_veto");
      break;
    case "ACTIONABLE":
      if (ctx.credibilityScore == null || ctx.valueScore == null) reasons.push("scores_missing");
      if (ctx.veto) reasons.push("hard_veto");
      if (ctx.riskStatus === "DANGEROUS") reasons.push("risk_dangerous");
      if ((ctx.riskStatus === "UNKNOWN" || ctx.riskStatus == null) && !ctx.manualReview) reasons.push("risk_unknown_needs_manual_review");
      if (pastDeadline) reasons.push("past_deadline");
      if (!ctx.actionWindowOpen) reasons.push("action_window_not_open");
      break;
    case "EXPIRED":
      if (!pastDeadline && !ctx.expiredBySource) reasons.push("not_expired");
      break;
    case "CANCELLED":
      if (!ctx.withdrawn && !ctx.cancelledBySource) reasons.push("not_cancelled");
      break;
    case "SUSPICIOUS":
      if (!ctx.suspicionReason) reasons.push("missing_suspicion_reason");
      break;
    case "REJECTED":
      if (!ctx.rejectReason) reasons.push("missing_reject_reason");
      break;
    case "ARCHIVED":
      break;
    default:
      reasons.push("unknown_state");
  }
  return { ok: reasons.length === 0, reasons };
}

// 一步流转校验：合法边 + 进入条件。返回 { ok, reasons[] }。
export function validateTransition(from, to, ctx = {}) {
  if (!STATES.includes(from) || !STATES.includes(to))
    return { ok: false, reasons: ["unknown_state"] };
  if (!canTransition(from, to))
    return { ok: false, reasons: [`illegal_transition:${from}->${to}`] };
  return checkEnter(to, ctx);
}
