// ActNow 内容激励 UGC 推送扫描：由 GitHub Actions 定时运行（见 .github/workflows/push-scan.yml）。
// 复用线上 /api/market-scan 的触发逻辑；新触发经 ntfy / Telegram / Bark 推送到手机，
// 点通知打开 #automation 待发布队列，复制后去币安广场手动发布（API 发帖不计佣金，客服确认）。
// 密钥只从环境变量（GitHub Secrets）读，不进代码。去重状态存 .push-state.json（Actions cache）。
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const SITE = process.env.ACTNOW_SITE || "https://actnow-cwi.pages.dev";
const QUEUE_URL = SITE + "/#automation";
const COOLDOWN_MS = 2 * 3600e3; // 同币种同类型 2 小时冷却，与页面规则一致
const STATE_FILE = process.env.PUSH_STATE_FILE || ".push-state.json";

const channels = {
  ntfyTopic: (process.env.NTFY_TOPIC || "").trim(),
  ntfyServer: (process.env.NTFY_SERVER || "https://ntfy.sh").replace(/\/$/, ""),
  tgToken: (process.env.TG_BOT_TOKEN || "").trim(),
  tgChat: (process.env.TG_CHAT_ID || "").trim(),
  barkKey: (process.env.BARK_KEY || "").trim(),
  qmsgKey: (process.env.QMSG_KEY || "").trim(),
  qmsgQq: (process.env.QMSG_QQ || "").trim(),
};
const hasChannel = channels.qmsgKey || channels.ntfyTopic || (channels.tgToken && channels.tgChat) || channels.barkKey;

function loadState() {
  try { return existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {}; }
  catch { return {}; }
}
function saveState(s) { writeFileSync(STATE_FILE, JSON.stringify(s)); }

// Qmsg 内容合规：URL、IPv4、连续长数字串、敏感词会被判违规拦截，
// 且接口仍返回 success:true（假成功），消息不落地、今日次数不增。
// QQ 消息一律清洗：去链接（改文字提示）、打断 6 位以上连续数字、截断 900 字。
function sanitizeQmsg(s) {
  return String(s)
    .replace(/https?:\/\/[^\s]+/gi, "（打开 ActNow 自动化板块）")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, "（IP已隐藏）")
    .replace(/\d{6,}/g, (m) => m.replace(/(\d{3})(?=\d)/g, "$1 "))
    .slice(0, 900);
}

async function sendAll(title, body) {
  const results = [];
  if (channels.qmsgKey) {
    // Qmsg酱 v3：POST 表单 msg。qq 参数可选，不传推给后台绑定的 QQ（最稳）；
    // 传了 qq 则指定接收号必须在后台 QQ 列表中，填错号会假成功不落地，故一律不传。
    // 同 key 每 3 秒限 1 条，调用方已错开。
    try {
      const base = process.env.QMSG_BASE || "https://qmsg.zendee.cn";
      const form = new URLSearchParams({ msg: sanitizeQmsg(title + "\n" + body) });
      const r = await fetch(base + "/v3/send/" + encodeURIComponent(channels.qmsgKey), {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form,
      });
      const t = await r.text();
      let note = "qmsg:" + r.status + " " + t.slice(0, 200);
      // 接口 success 只代表受理；用 msgId 查真实投递状态：0未回执 1成功 2违规 -1失败
      try {
        const j = JSON.parse(t);
        const msgId = j && (j.data && (j.data.msgId ?? j.data.id) || (typeof j.data === "number" ? j.data : null));
        if (msgId != null) {
          await new Promise((res) => setTimeout(res, 4000));
          const sr = await fetch(base + "/v3/msg/status/" + encodeURIComponent(channels.qmsgKey) + "?msgId=" + encodeURIComponent(msgId));
          note += " | 投递状态 " + sr.status + " " + (await sr.text()).slice(0, 200);
        }
      } catch { /* 状态查询失败不影响主结果，日志已含受理返回 */ }
      results.push(note);
    } catch (e) { results.push("qmsg:ERR " + e.message); }
  }
  if (channels.ntfyTopic) {
    try {
      const r = await fetch(channels.ntfyServer + "/", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: channels.ntfyTopic, title, message: body, click: QUEUE_URL, tags: ["chart_with_upwards_trend"] }),
      });
      results.push("ntfy:" + r.status);
    } catch (e) { results.push("ntfy:ERR " + e.message); }
  }
  if (channels.tgToken && channels.tgChat) {
    try {
      const r = await fetch(`https://api.telegram.org/bot${channels.tgToken}/sendMessage`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: channels.tgChat, text: title + "\n" + body + "\n" + QUEUE_URL }),
      });
      results.push("telegram:" + r.status);
    } catch (e) { results.push("telegram:ERR " + e.message); }
  }
  if (channels.barkKey) {
    try {
      const r = await fetch("https://api.day.app/push", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ device_key: channels.barkKey, title, body, url: QUEUE_URL, group: "ActNow" }),
      });
      results.push("bark:" + r.status);
    } catch (e) { results.push("bark:ERR " + e.message); }
  }
  return results;
}

const state = loadState();
state.cooldown = state.cooldown || {};
const now = Date.now();

if (process.env.PUSH_TEST === "1") {
  console.log("测试推送，通道:", hasChannel ? "已配置" : "未配置（只打印）");
  console.log(await sendAll("ActNow 推送测试", "推送通道通了。以后市场触发会推到这里，点开进待发布队列复制手动发。"));
  process.exit(0);
}

const coins = process.env.PUSH_COINS || "BTC,ETH,SOL";
let data;
try {
  const r = await fetch(`${SITE}/api/market-scan?coins=${encodeURIComponent(coins)}`);
  if (!r.ok) throw new Error("HTTP " + r.status);
  data = await r.json();
} catch (e) {
  console.error("扫描失败:", e.message);
  process.exit(0); // 扫描源故障不让 Actions 标红，下轮重试
}
const triggers = Array.isArray(data.triggers) ? data.triggers : [];
console.log(`扫描完成 ${data.scannedAt}，触发 ${triggers.length} 条，通道${hasChannel ? "已配置" : "未配置"}`);

let pushed = 0;
for (const t of triggers) {
  const key = t.coin + ":" + t.type + (t.type === "news" ? ":" + (t.title || "").slice(0, 60) : "");
  if (state.cooldown[key] && now - state.cooldown[key] < COOLDOWN_MS) continue;
  state.cooldown[key] = now;
  const title = "ActNow 触发：" + t.title;
  const body = (t.why || "").slice(0, 160) + "\n点开进待发布队列，复制后去币安广场手动发。";
  if (hasChannel) { console.log(title, await sendAll(title, body)); pushed++; }
  else console.log("[未配置通道，仅记录]", title);
  if (pushed >= 5) break; // 单轮最多推 5 条防轰炸
  if (channels.qmsgKey) await new Promise((r) => setTimeout(r, 3200)); // Qmsg 限流错开
}

// 保底提醒：北京时间 22:00 后每天推一次（脚本不知道本机发布记录，只提醒检查）
const bj = new Date(now + 8 * 3600e3);
const bjDate = bj.toISOString().slice(0, 10);
if (bj.getUTCHours() >= 22 && state.floorRemindDate !== bjDate) {
  state.floorRemindDate = bjDate;
  const title = "ActNow 保底提醒";
  const body = "今天快结束了，检查待发布队列：保底帖数够了吗？不够就生成保底帖复制手动发。";
  if (hasChannel) console.log(title, await sendAll(title, body));
  else console.log("[未配置通道，仅记录]", title);
}

// 清理过期冷却
for (const k of Object.keys(state.cooldown)) if (now - state.cooldown[k] > 24 * 3600e3) delete state.cooldown[k];
saveState(state);
console.log("本轮推送", pushed, "条");
