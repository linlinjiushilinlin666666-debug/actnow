// 阶段2 通知投递：决策通知与系统告警两条独立通路，先复用现有 WxPusher。
// env：WXPUSHER_SPT（simple-push）或 WXPUSHER_APP_TOKEN + WXPUSHER_UID（send/message）。
// 未配密钥如实返回 delivered:false，不假装已送达；密钥只走 env，不进代码/日志/响应。
// 不新建 TG Bot（需本人 @BotFather 创号，列为可选后续）。
import { ALERT_TYPES } from "./alerts.js";

export function escapeHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function wxpusherConfigured(env) {
  return !!(env && (env.WXPUSHER_SPT || (env.WXPUSHER_APP_TOKEN && env.WXPUSHER_UID)));
}

async function sendWxPusher({ env, fetchImpl, content, summary, url }) {
  if (!wxpusherConfigured(env)) return { delivered: false, reason: "not_configured" };
  const doFetch = fetchImpl || globalThis.fetch;
  try {
    const r = env.WXPUSHER_SPT
      ? await doFetch("https://wxpusher.zjiecode.com/api/send/message/simple-push", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ spt: env.WXPUSHER_SPT, content, summary: summary.slice(0, 100), contentType: 2, url: url || undefined }),
        })
      : await doFetch("https://wxpusher.zjiecode.com/api/send/message", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ appToken: env.WXPUSHER_APP_TOKEN, content, summary: summary.slice(0, 100), contentType: 2, uids: [env.WXPUSHER_UID], url: url || undefined }),
        });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.code === 1000) return { delivered: true };
    return { delivered: false, reason: "wxpusher_code_" + (j.code ?? r.status) };
  } catch (e) {
    return { delivered: false, reason: "send_failed:" + (e && e.message ? e.message : "error") };
  }
}

export function createNotifier({ env, fetchImpl } = {}) {
  return {
    configured: () => wxpusherConfigured(env),
    // 决策通知四项：任务标题、当前卡点、需要做的动作、操作后下一步。
    async sendDecision({ title, blocker, action, next, url } = {}) {
      const lines = [
        ["任务", title], ["当前卡点", blocker], ["需要你做的动作", action], ["操作后下一步", next],
      ];
      const content = "<p><b>打新调度 · 需要决策</b></p>" +
        lines.map(([k, v]) => `<p>${escapeHtml(k)}：${escapeHtml(v || "—")}</p>`).join("");
      return sendWxPusher({ env, fetchImpl, content, summary: "打新调度决策：" + (title || ""), url });
    },
    // 系统告警：与决策通知分开，type 必须是 alerts.js 枚举。
    async sendSystemAlert({ type, title, detail } = {}) {
      if (!ALERT_TYPES.includes(type)) return { delivered: false, reason: "unknown_alert_type" };
      const content = "<p><b>打新调度 · 系统告警</b></p>" +
        `<p>类型：${escapeHtml(type)}</p><p>${escapeHtml(title || "")}</p>` +
        (detail ? `<p>${escapeHtml(detail)}</p>` : "");
      return sendWxPusher({ env, fetchImpl, content, summary: "打新调度告警：" + type, url: undefined });
    },
  };
}

// alerts.js 注入口适配：createAlerter({ send: alertSink(notifier) })。
// 投递失败抛错，让 alerter 如实返回 delivered:false。
export function alertSink(notifier) {
  return async ({ type, title, detail }) => {
    const r = await notifier.sendSystemAlert({ type, title, detail });
    if (!r.delivered) throw new Error(r.reason || "not_delivered");
  };
}
