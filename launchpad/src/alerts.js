// 独立系统告警通路接口骨架（阶段1）
// 与机会通知（Telegram 决策卡）分离：这里只报系统故障——
// 抓取连续失败 / LLM Schema 校验连续失败 / 回调异常 / WAITING 对账异常。
// 通道未配置时静默丢弃但返回 delivered:false，绝不假装已告警。
// 密钥只走环境变量（ALERT_WEBHOOK_URL / ALERT_WEBHOOK_SECRET），不进代码与日志。

export const ALERT_TYPES = [
  "fetch_failure",
  "schema_failure",
  "callback_error",
  "waiting_reconcile",
  "scoring_retry_exhausted",
];

// send: async ({type, title, detail, at}) => void，由部署层注入
// （Telegram Bot / Webhook / 邮件均可）；未注入则不投递。
// 同 type+title 在 cooldownMs 内只发一次，防故障风暴刷屏。
export function createAlerter({ send, cooldownMs = 10 * 60 * 1000, now = () => Date.now() } = {}) {
  const lastSent = new Map();
  return {
    async alert(type, title, detail) {
      if (!ALERT_TYPES.includes(type)) {
        return { delivered: false, reason: "unknown_alert_type" };
      }
      if (typeof send !== "function") {
        return { delivered: false, reason: "alert_channel_not_configured" };
      }
      const key = type + "|" + title;
      const t = now();
      if (t - (lastSent.get(key) || 0) < cooldownMs) {
        return { delivered: false, reason: "cooldown" };
      }
      lastSent.set(key, t);
      try {
        await send({ type, title, detail: detail || "", at: new Date(t).toISOString() });
        return { delivered: true };
      } catch (e) {
        return { delivered: false, reason: "send_failed:" + (e && e.message ? e.message : "error") };
      }
    },
  };
}

// 连续失败计数器：达到 threshold 才告警（单次抖动不吵人）。
export function createFailureCounter({ threshold = 3 } = {}) {
  let streak = 0;
  return {
    recordFailure() {
      streak += 1;
      return { streak, shouldAlert: streak >= threshold };
    },
    recordSuccess() {
      streak = 0;
      return { streak, shouldAlert: false };
    },
  };
}
