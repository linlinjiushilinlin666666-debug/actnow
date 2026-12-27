"use strict";

/* ---------- 路由 ---------- */
const routes = ["home", "radar", "predict", "longshort", "deals", "automation", "tutorials", "models"];
const ROUTE_NAMES = { home: "总览", radar: "机会雷达", predict: "平台预测", longshort: "多空拥挤度", deals: "羊毛", automation: "内容工厂", tutorials: "搞懂再押", models: "模型资源" };
/* 顶栏右侧数据更新时间：只用各页真实抓取/更新时间，取不到保持 —，不编时间 */
function markDataUpdated(ts) {
  const el = document.getElementById("topbarUpdated");
  if (!el || !ts || !isFinite(ts)) return;
  el.textContent = "更新 " + bjTime(ts);
  el.hidden = false;
}
function applyRoute() {
  let r = location.hash.replace("#", "") || "home";
  if (!routes.includes(r)) r = "home";
  routes.forEach((name) => {
    document.getElementById("page-" + name).hidden = name !== r;
  });
  document.querySelectorAll("#nav a").forEach((a) => {
    a.classList.toggle("active", a.dataset.route === r);
  });
  document.querySelectorAll(".dock a[data-route]").forEach((a) => {
    a.classList.toggle("active", a.dataset.route === r);
  });
  const tp = document.getElementById("topbarPage");
  if (tp) tp.textContent = ROUTE_NAMES[r] || "总览";
  /* 切页重置右侧状态：静态页写「静态页」，数据页等本页真实抓取时间再显示，不留空胶囊、不串上一页时间 */
  const tu = document.getElementById("topbarUpdated");
  if (tu) {
    if (r === "tutorials" || r === "models") { tu.textContent = "静态页"; tu.hidden = false; }
    else { tu.textContent = ""; tu.hidden = true; }
  }
  window.scrollTo({ top: 0 });
}
window.addEventListener("hashchange", applyRoute);
/* 液态玻璃 dock「更多」sheet 开合（仅外壳，不动业务逻辑） */
(function initDockSheet() {
  const btn = document.getElementById("dockMore");
  const wrap = document.getElementById("moreSheet");
  if (!btn || !wrap) return;
  const close = () => { wrap.hidden = true; btn.setAttribute("aria-expanded", "false"); };
  const open = () => { wrap.hidden = false; btn.setAttribute("aria-expanded", "true"); };
  btn.addEventListener("click", () => (wrap.hidden ? open() : close()));
  wrap.querySelectorAll("[data-sheet-close]").forEach((el) => el.addEventListener("click", close));
  wrap.querySelectorAll(".sheet-row").forEach((el) => el.addEventListener("click", close));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !wrap.hidden) close(); });
})();


/* ---------- 工具 ---------- */
const $ = (id) => document.getElementById(id);
/* 带超时 fetch：源慢/挂起 12s 内降级，禁止 spinner 一直挂着 */
async function fetchTimeout(url, opts, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms || 12000);
  try { return await fetch(url, Object.assign({}, opts || {}, { signal: ctl.signal })); }
  catch (e) { throw new Error(e && e.name === "AbortError" ? "请求超时（" + Math.round((ms || 12000) / 1000) + "s）" : String(e && e.message || e)); }
  finally { clearTimeout(timer); }
}
/* 迷你趋势 SVG（真实序列才画，<2 点返回空） */
function sparkSvg(values, opt) {
  const vs = (values || []).filter((v) => v != null && isFinite(v));
  if (vs.length < 2) return "";
  const w = (opt && opt.w) || 320, h = (opt && opt.h) || 44, pad = 3;
  let lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs);
  if (!(hi > lo)) { hi = lo + Math.abs(lo) * 0.01 + 1e-9; }
  const X = (i) => pad + i / (vs.length - 1) * (w - pad * 2);
  const Y = (v) => pad + (hi - v) / (hi - lo) * (h - pad * 2);
  const pts = vs.map((v, i) => X(i).toFixed(1) + "," + Y(v).toFixed(1)).join(" ");
  const up = vs[vs.length - 1] >= vs[0];
  const col = (opt && opt.color) || (up ? "#0ecb81" : "#f6465d");
  const zero = lo < 0 && hi > 0 ? '<line x1="0" x2="' + w + '" y1="' + Y(0).toFixed(1) + '" y2="' + Y(0).toFixed(1) + '" stroke="rgba(255,255,255,.25)" stroke-dasharray="3 3"/>' : "";
  return '<svg class="spark" viewBox="0 0 ' + w + " " + h + '" preserveAspectRatio="none" aria-hidden="true">' + zero +
    '<polygon points="' + pad + "," + h + " " + pts + " " + (w - pad) + "," + h + '" fill="' + col + '" opacity="0.14"/>' +
    '<polyline points="' + pts + '" fill="none" stroke="' + col + '" stroke-width="1.6"/></svg>';
}
const fmtUSD = (n) =>
  n == null || !isFinite(n)
    ? "—"
    : n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtPct = (n, digits = 3) =>
  n == null || !isFinite(n) ? "—" : (n >= 0 ? "+" : "") + n.toFixed(digits) + "%";
function bjTime(ts) {
  const d = new Date(ts + 8 * 3600 * 1000);
  const p = (x) => String(x).padStart(2, "0");
  return p(d.getUTCHours()) + ":" + p(d.getUTCMinutes());
}
function bjDateStr(ts) {
  const d = new Date(ts + 8 * 3600 * 1000);
  const p = (x) => String(x).padStart(2, "0");
  return d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate());
}
/* 每日初始分（2026-12-21 用户截图校正）：周期按 UTC，周一08:00北京时间清零开启新一周；
   2026-12-21 为新一周第1天50分，前6天50、第7天200。12-21之前历史模拟保持每天50不改写 */
function dailyInitial(ts) {
  const dayMs = 86400000;
  const utcDay = Math.floor(ts / dayMs);
  const anchor = Math.floor(Date.UTC(2026, 11, 21) / dayMs);
  if (utcDay < anchor) return 50;
  return (utcDay - anchor) % 7 === 6 ? 200 : 50;
}

/* ---------- 预测 ---------- */
const ROUND_MS = 5 * 60 * 1000;
const DECIDE_AT = 150 * 1000; // 开盘后2分半
const CUTOFF_AT = 240 * 1000; // 开盘后4分钟截止
let livePrice = null;
let openPrice = null;
let priceSourceName = "";
let openSourceName = "";
let currentRoundStart = null;
let lockedDecision = null; // {roundStart, deviation, dir}
let livePriceAt = null; // 实时价最后更新时间（自动刷新指示）
let openFetchAt = 0;
/* 决策语音播报：Mellow Saxophone 女声预录片段拼接（无狗叫）；每局决策时点播一次，skip 也播 */
const VOICE_CLIPS = {"本局建议押涨": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjEwOjU1WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmFkNDc1MjY0LWRjNDgtNDlhOC1hYWZmLWU0MDIxNjYyMTUxMTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "本局建议押跌": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjAwWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjc4YTc4ZWJjLTdhNjMtNGVhNi05MTg0LWRhZTI3ODVjNjIyYTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "模拟押": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjA0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmJiYmZkZmUwLTE5MzYtNGVlYi05MTQxLTZiY2IxNTViY2U1MjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "分偏离": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjA4WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjBjNGFhMjA0LTgxYjgtNGJkNS1iYjg5LTEzMDBkZTI5NTVhYzwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "点": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjExWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmNmYjBlMDE2LTZiZWYtNDBhNC1hNzIzLTQ2MjEwZjUyYmUxYTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "主押档": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjE0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjQxZjg3MzQ4LTM1YTgtNDgxYS1iNTM4LTBhNTI4NmMzNDlkNjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "小押档": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjE3WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjQxMDE1OGU2LTJjZWItNDAzMi04NWMxLWQ0NzI4MGE1ZjY4ZjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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kZfZ+o1HGsA8duHYdSrihIxoTFibv4tN5q4xBFmiSA/LXSf7IdZzhdf9U94dae3ZQ4VB5MUHJliuupL//E8x//NUxFsh467OH9hAA86wPHcSx711H3NX3/f/X/VatVdym32vt1/M/P////////87cN+w1jALAVkdukKAODEyv9z2QzftZjDF3poIVQfjWiLvRe3NtysRKUdQSOe2kNvosG5TU8msNzoqSer6DNXS3p3NzVSp0knS//NUxD4d6kKp9sDLKAzPqhRgDC4kJ3oU5WxQjroGqUyzK4tKyO1v/8zohEszHPFbKpdfMUAJ4lcHSRU7///i1TIXE7XNJU2FlogOWp2b294etztUh4EjLw+aokcu0BjjtmZvH3NXe9vqVj7U0CzLe1FCiFixiqod//NUxDEbkkbWXnjLNjl/b9rf/+yVVSFGMnZiMhIMsKpukNjs+Nl//pvUrDxIXEjDBZA8DToKhYqPMtZKmEjFG2d967lf/4pIILoVgEAu1Nu1yhSu82XJFKi6E6+0e8/FDSUrC6h+VRHYVBKLhOKENLI+eyLVChrz//NUxC0XEjLBn0w4Ag+piGuczrRn/57NGqkzEehrLoO3+d////uiHq5KwrBAmlA/nUU/P////6KxxFV6FQCwHGyABE4ImI14EBDSUsliEpALW2ZsuKCUg2uTjP2RqOl40myIEMIieNxzwwAFhgXsLwyWQ4kqgPTA//NUxDsmXA6WXZiQAQnDfw2w3NXatG0LKBkBH5u+//fMy+f0UDUyN67GBja5ACKFQc9NKy/O01/FBkmRNJDp601otX2QSUgtr9NMihACIDNld30P////9DTe7/pp/////rb//0EGL5fNycEKrsRjDry8lqyFsUML//NUxAwZMgKkAZhQAF0U2ucgLGpH8RVAmE5jyERAYAuCuASCmJRbOQ0CuDeeLBAPptrZhY3///0IRVESIL2NT6oF0C8PTV85P5qL/U5BXIiZw6/X8O8Nf///xcQlAVCT/zgv/yRagJUu7OShLr525JQHI5qx7AbM//NUxBIWoZK9n88YAk3fWtGi1rfUHOasbM3DYdcRBOKKjwVNfpf5ehGrlF8qV85+TG3z43A1BiUwFv/1gseDpUyPLtIjhVQlsQj///+hLY4KmhQO/qpM5CnM3+upmYmR2SAlJSLJ6VEc7sot1mexuInODtLUwJxy//NUxCIXeTalnMIKsq7bWMR8sqopBhyi9v3d/arBBKMQggNMH+YDANlFmxCDoaPt//qXTbsYQvsdTV/u/8VUEBjQ+cDYsGgBOwCPr0O1h4fy/EEJxGDIbw7NyVBUaA3Kf9lTAWBU/YlAaO//dDFqV1t0urVAShUQ//NUxC8XObqSPNsEqKcpUQdf7KJV9iM0ohvt/kdzFdza1cyCWLIQe7///+acYZ///0S6AIgm1rREN9IACqYBMXGgf3XqIzgOiTG4RT5M+GiyvZyWSVJ11xxk0RAGYxuJodT9YMSGhAEWzucwap3/Rpsmzl0KLvf1//NUxD0XqS6OPtJEqGUyZJLQEAmqs29972/7HVVD3f//5ZABkVgmWE4JDhnRkFUKIAZ1KSEZY3I6m0YTJAfG19CXidp9/XC+hANwDApE9C9ptiGyzzsoUQMPtoMTR6aiygYjcm4HAlXOkj4LobfpGLEcYL7XTv+y//NUxEkW2OKRHtvSMHtP0qrc6VEXp7+r/5EshR80wkoAiAPfLt5fyuT8EmjoUOVr1agclTmn3lzLKlv55fKssrYe0YGOAkqqTHSGEhAKAjNzUr6Uu8lH/SNV/X+Efd/6tZRjJVYszz95NQla97mL7O3QLw4YfVmO//NUxFgYEZ6Rn1kYAMf/+banMm9S6gNRZ5ZRY4AAvsQm12U/4manNGKv+xJ2LNb/EYFgcEmt+IYwOBHJFaJ/0BQCYeB4K0SbH/nkGHwim6r//j4MPRDxKs63kAcBMAA6sNCUb8BoeI1AUaGhKEw1/L6b///9VUxB//NUxGIX2T6A9ZlAAE1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NUxG0AAANIAcAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV", "模拟操作非投资建议": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjIwWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjQwYTcxZjhhLTBlNWUtNDA0Ny1iYjFkLWJlZGQ5OGY5NjUxODwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "未达门槛这局放过不押": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjI0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjQzMGFmMjMwLWY4MjYtNDZjOS05MDNlLWRiMjM4MzMwYzQ0ZDwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "偏离": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjI2WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmIyM2YxMjJjLWI2NzQtNGQzYS1iODFiLThiNTA4NmEyODBjMTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "零": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjMwWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjRkZDc3YjAxLTE1YjYtNDljYS1iZjY4LTQ5ZWQ0ZThiZmQ0MTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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1SII//NUxGEXiUqA/NsK6NRp2uWiS/+eArgWOxJoKVMqGhz8Sj8OU9e/lSLenIvcYEud32NRBokQUsLhtuEiZjwWSubuY4m5e9OrEJ73zq5lA6h8I+rS6/o+pC0f//6eYa/6//+AWNBUZcFFAAjJCRP8cb/7gISx00CM//NUxG0XYVK2XsJK6hN2YNLag5WEA4lZoVYJOj0QgZAYCGFyUhWYzZsF0byJGkxCrqoQnIx3/Rd1Nf190iygwXT5gSCEKkDayH6JlbP///USMDXIWSV//9QpmA2qilH67q5I9VxyYDo2lvuL8qbOpv6Z9i4jW4hO//NUxHoXiU6ePtJEsN8QtYxGLL1IdJknrKfFTP7ZadpYNgPIsAoEXeJzYZLnzRP0KIM/SFxxCBSh9lAHaZOOKOv//q///xPhALjwfcGR4HrAFjaUtrn4U2s3RhkBsbRii7UNxfzSYJiOWJ+TkxcQ58okUBhwqrH5//NUxIYXYNKs9g4SFmkBLEKXOfyarnnn/nZORk1pL//nTO6iqIm8NmhY6SBVZm/5Re4TnKv2NUlP///QfaZSHGgJ9NUStKbB3/wr0kTVwLVjxAggGXqquIZ6kA2symphCVZW82XPWvTSybulY+vBIzMYhA4wagr+//NUxJMXiaqtfsMGUmzPwNDaefrZVaGqDlnC+7c+AwhgjMsm58glnWiMYA9lD0pa6WsDv////64paCxMyBTgKanQhOO623bC/EPGoW3oYwMSlbj1JCITV3GxRqPx8MME5lOozKQE4kfRXMhm5dZeblmeXkfYo9DV//NUxJ8Z8d6IvtMGdCWJcyITx5KbSVb0CIDlUPgnCIkcKpYfAIVWKXJYfnHaXirz7f//tOrjm0rQmu7bJbbTi1VsVgMp0RSaNXgKjskwkxGhGhGSLbZa6dgo0xIiYiSLUSLUSLWROXJ1onQkbCRsaRmKopiiWUks//NUxKIYaVK1vnoGdghVW6aYqimJJYZIOqCQIERTFUU5JLKShVJZSaKYqilJJZUIEKCZSqKYqhlJLSlYUxVQ5FMVSykksmMpI6YqiWowrkTjTiIMCoPA+NkCNh7KIhLDRcgbc0hWVTUmw9mSqSS4JmQWFxGGQEEh//NUxKsf4UapnjBMy1ImQkLsmW/8WRYKNxUWvWKNxUW1im8V///6hdmLCuoXZizP4tVMQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NUxJYT2JnsDDJSIFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV", "一": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjMyWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjBlZDIxN2Q0LWI1NDEtNDM4Zi1iMDExLWY4MWY4Yzg4OTAwNTwvZGM6aWRlbnRpZmllcj4KPHhtcE1NOkluc3RhbmNlSUQ+eG1wLmlpZDowZWQyMTdkNC1iNTQxLTQzOGYtYjAxMS1mODFmOGM4ODkwMDU8L3htcE1NOkluc3RhbmNlSUQ+CjwvcmRmOkRlc2NyaXB0aW9uPjwvcmRmOlJERj48L3g6eG1wbWV0YT4KPD94cGFja2V0IGVuZD0ndyc/PlRTU0UAAAAPAAADTGF2ZjYzLjE2LjEwMAAAAAAAAAAAAAAA//OExAAAAAAAAAAAAEluZm8AAAAPAAAADQAABtgALS0tLS0tLT8/Pz8/Pz8/UFBQUFBQUFBiYmJiYmJic3Nzc3Nzc3OFhYWFhYWFhZaWlpaWlpaoqKioqKioqLm5ubm5ubm5y8vLy8vLy9zc3Nzc3Nzc7u7u7u7u7u7/////////AAAAAExhdmM2My4yNAAAAAAAAAAAAAAAAALyhQAAAAAAAAbY+wcmSQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//NUxAAYEhKVv0FAAIAfZbAAAFHkQAZgBmMfweNE//R3f5d3REREREv/93RERBQxEvd3d3dERCBQxEv0RERHf9EIFAbg3BuLn6CgNAXg3BuH4uLi4uLigoKCgoYGCgIAh///1AgCHp/4Y/4gBBWRMmyWy222xtIB//NUxAoZKXbqX49AAiaDEYborYCrs4w3pLG8iLq+ME+2Cis+ohDFE0D+2cREvY/jqGi9uqmuskVEgsDvEkByn6FBF39iGH1drcD/n1G8Ol9E5IhZ0Sv0Dw2R7BRn//SRCLP6fxTp10rAJEin8ACfr2eSRKoG1wzF//NUxBAbmjax29lYAGt2VqNyLLPfOtvvn/VemfK0SS0EkBhc81zxvVqZkk1x8neZjmv+D3Bs62Or+Y/9t/5IHZE9MTb/9/wqg5sXBJUh1vztxURUc11VQ1Vr7av6/+zfeOBvAFn+usnSY10VrCmd5h/o23HKksgB//NUxAwYqdbmflPKdhgHeWHKQ+l4j0cowo8W9JBMCPJWlasjUFzS25bn5hroJlpS6lM6WfZUIbmZ9FZvM3REHB0ui/+rNZoPJ1KGsOCFbGniX/7SHZo0nAnT//5douGCdRZEepQHVWYf1pVX89hchugFu//vIT+M//NUxBQakeLSfHpPCkfEEBhfavqQSJpCRgWiXOI+gEeakiHQGDO9OKF+nNVnv8EsS/VFMfZX6ozetaooZOPMRH2s/dUdVo5AqWREdYYeNCIkf/6ez/WctPdzl97P1HxQP7zKKigBS9bUQU/rcw9JVDGJiNMzvRwY//NUxBQcEd6yWtPQVsxt1iPsGFE9PRiFGIw2Swms2Q3fJpwJEJbQDouJK7hqH18X/8Gf//8Q3//w7EkGzNiu1tf23xKjbMB4uSXObpLi5wEyQKu+0pm/6eq67yCBbtCvXSDzhMFCwVJmKpAZrd/7E3GnasaqmDNC//NUxA4aOi7aXnoG0hcX+1kSA4NEKePzuFR6ulDQMc3yHCPXQckK6KTJ1X9l1f+V/YShPWGR3uzP/8L9mcV/Mj+25eH0gJVDNn+TUuWnGIchGBkpj0YIvOfyY8bPKPMc702f/boqB1GQdR2QkD88K9I1s0XF1yyp//NUxBAWQdaxuMLE5hO7eWnZo8Md1Hxv2LVWwvoGI+IMhIWU62BRGhYIiGpb/81BbkOWvNTlVTMEMHWy6Pf9ZkK4yDetuHAqSd//+vT/+4drmfvHV5lIAZW3VknGicLohMCBgVk0lVx0nwYDmVZkTN5OWV6Yd6VS//NUxCIXIda2WpsEmtr4FR4/+aVXLVyml5FT8tVN3+ZPyT2Z0+yppjiWlUrV/aq0uVQRK68KsPtoEmR+5n//99NFmj9cOr7VbAVdt1iJYH9bptygdUPfv/D9nC0MFSTJMkStFSWtLzmt5xwd7/Tj/R0WXwra7pvk//NUxDAW8jq6XMMEXiS3yHMFK8l/R2Peopn/9fzPRi6fam7GZlI5hTK915n///+/v05YmPDZlI2tAAPM0evCXYH/nzJwCrME5NPlcRv26OxSZ1vrfnvetcHirEPEA4AL2jRcRWh0Z30PZNiIXZOU6sgqNbsjmuVR//NUxD8X6cqefVkoACEBYxvl6GtUqoJGxMoO86oHQwwYY8S4aLJX///6f7b8qoUCDLnZdL7Y0ZI422AIoPDTRUB23c8xnaBUkFlyXdhnF6phA5JgHwrlK3agKA5TWveNvFoOTTOxOIR/v/73+StXGsaCn9LQpWvO//NUxEop8mKSX5l4ACniu4seA+mc1xEhYZUkYtoXkq7mg0zaDWDGvfXa9rb3FrQYze2v/NNAj5jQI2PuBmNaW2PP6S6zEePqyx7Zvt9XcKeAwPg8kgBwspixC1oFPKPUDUnA2MT0af8n/6ISkqkrrjf8kUcOBgEE//NUxA0UyEppf8YIAJRLTSOHEgkDQdEoLCUFVA1DrxKdKuLA1SJQVyx4SjwVO/EsSnREHCx5YK/yoKj3CJ/6nlTqzsGodiU6JXFga//+V5Y8Ww1VTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV", "二": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjM0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjIwZTkzZGM3LWNlMGEtNDlmNS1iOWQ2LTgyZDc3ODA0MDJlZTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "三": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjM3WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjU2N2U1ZDUxLTI0OTktNDkxYy1iNjc3LTc3ODNmMzMzNWVhZTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "四": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjQwWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjQ2MGZmZThhLWEzYzMtNGZmMy04M2RiLWY5MDg3ZDJiY2Y2OTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "五": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjQyWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjZmNDQxNTRhLTlkN2YtNDE3Ni04ZThkLTVhOTYwYTU3OGFmMjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "六": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjQ0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjhkODQ5ZWE5LTQ4ZTgtNGJmMy04Yjc5LThkZDYxOWQ2OWFiNDwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "七": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjQ3WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjBhMWEwYTBmLTkxMTAtNGZhZC1hMWM3LTk1NzJmNWRjMWYxODwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "八": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjQ5WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmE3OGQ5NTg4LTY0ZDYtNGU3Zi1hYjZlLTk1OWE1M2YxNDY4YTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "九": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjUxWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjJmMDFjYjE3LTFiOGYtNDc0OC1hYzU4LWEyNTQ5YWRmOTQ0NTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "十": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjU0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmViMDAyYjc2LTk5NGYtNDhhMS1hMWIyLTQ0MWFiZWIzMmMzOTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "百": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjU2WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjRkZDcxMWMxLTViNGItNDZlNS1iYzQ5LTM0NzkyNGM4ZjUwNzwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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"};
let voiceAnnouncedRound = null;
const barkMuted = () => { try { return localStorage.getItem("predictBarkMuted") === "1"; } catch (e) { return false; } };
function voiceNumClips(n) {
  const d = ["零","一","二","三","四","五","六","七","八","九"];
  n = Math.round(n);
  if (n <= 10) return [n === 10 ? "十" : d[n]];
  if (n < 20) return ["十", d[n - 10]];
  if (n < 100) return [d[Math.floor(n / 10)], "十"].concat(n % 10 ? [d[n % 10]] : []);
  if (n < 1000) {
    const h = Math.floor(n / 100), r = n % 100;
    let out = [d[h], "百"];
    if (r === 0) return out;
    if (r < 10) return out.concat(["零", d[r]]);
    return out.concat(voiceNumClips(r));
  }
  return String(n).split("").map((c) => d[+c]);
}
function voiceDevClips(dev) {
  const d = ["零","一","二","三","四","五","六","七","八","九"];
  const s = Math.abs(dev).toFixed(2);
  const parts = s.split(".");
  let out = voiceNumClips(parseInt(parts[0], 10)).concat(["点"]);
  for (const c of parts[1]) out.push(d[+c]);
  return out;
}
function voicePlaySeq(keys) {
  let i = 0;
  const next = () => {
    if (i >= keys.length) return;
    const au = new Audio(VOICE_CLIPS[keys[i++]]);
    au.onended = next;
    const p = au.play(); if (p && p.catch) p.catch(() => {});
  };
  next();
}
function voiceAnnounceDecision(dec, stake) {
  if (!dec || barkMuted()) return;
  if (dec.dir === "skip") {
    voicePlaySeq(["偏离"].concat(voiceDevClips(dec.dev || 0), ["未达门槛这局放过不押"]));
    return;
  }
  const tier = Math.abs(dec.dev) >= 0.08 ? "主押档" : "小押档";
  voicePlaySeq([dec.dir === "up" ? "本局建议押涨" : "本局建议押跌", "模拟押"]
    .concat(voiceNumClips(stake), ["分偏离"], voiceDevClips(dec.dev || 0), [tier, "模拟操作非投资建议"]));
}
function voiceSyncToggle() {
  const b = $("barkToggle"); if (!b) return;
  const muted = barkMuted();
  b.textContent = muted ? "🔇 播报关" : "🔊 语音播报";
  b.classList.toggle("off", muted);
}
if (typeof document !== "undefined") {
  document.addEventListener("click", (e) => {
    if (!e.target || e.target.id !== "barkToggle") return;
    const next = !barkMuted();
    try { localStorage.setItem("predictBarkMuted", next ? "1" : "0"); } catch (err) {}
    voiceSyncToggle();
    if (!next) voiceAnnounceDecision({ dir: "down", dev: -0.06 }, 2);
  });
}
/* 分档押分（2026-12-20 调整）：旧门槛 ≥0.12% 在低波动时几乎不出手
   （近24小时仅4.5%的局达到、近48局0局），改为两档：
   ≥0.08% 主押当日初始分10%，0.05%–0.08% 小押4%，<0.05% 不押。
   EV 胜率取正确结算口径回测（1029局，2026-12-17 06:15 至 12-20 20:05，
   决策价用第2、3根K线收盘均值近似2分半，基准为起始K线收盘价）；
   净赔付比率 0.542 为真实结算样本校准中位（赢净赚押注×0.542，输亏全部押注） */
const NET_PAYOUT_RATIO = 0.542;
const MAIN_THRESHOLD = 0.08;
const SMALL_THRESHOLD = 0.05;
function stakeForDeviation(initial, absDev) {
  if (absDev == null || !isFinite(absDev)) return 0;
  if (absDev >= MAIN_THRESHOLD) return Math.round(initial * 0.1);
  if (absDev >= SMALL_THRESHOLD) return Math.round(initial * 0.04);
  return 0;
}
function backtestWinRate(absDev) {
  if (absDev >= 0.15) return 0.921; // 89局
  if (absDev >= 0.12) return 0.881; // ≥0.12% 共151局
  if (absDev >= 0.08) return 0.857; // ≥0.08% 共279局
  if (absDev >= 0.05) return 0.742; // 0.05%–0.08% 共209局
  return 0.5; // 门槛以下不押，EV 不展示此档
}
function evEstimate(stake, absDev) {
  return stake * (backtestWinRate(absDev) * (1 + NET_PAYOUT_RATIO) - 1);
}
const fmtSigned = (n, digits = 2) =>
  n == null || !isFinite(n) ? "—" : (n >= 0 ? "+" : "") + n.toFixed(digits);

async function fetchHyperliquidPrice() {
  const res = await fetch("https://api.hyperliquid.xyz/info", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "allMids" }),
  });
  if (!res.ok) throw new Error("hl " + res.status);
  const data = await res.json();
  const px = parseFloat(data.BTC);
  if (!isFinite(px)) throw new Error("hl no btc");
  return { price: px, source: "Hyperliquid BTC-PERP" };
}
async function fetchCoinbasePrice() {
  const res = await fetch("https://api.coinbase.com/v2/prices/BTC-USD/spot");
  if (!res.ok) throw new Error("cb " + res.status);
  const data = await res.json();
  const px = parseFloat(data.data.amount);
  if (!isFinite(px)) throw new Error("cb no btc");
  return { price: px, source: "Coinbase 现货" };
}
async function fetchKrakenPrice() {
  const res = await fetch("https://api.kraken.com/0/public/Ticker?pair=XBTUSD");
  if (!res.ok) throw new Error("kr " + res.status);
  const data = await res.json();
  const pair = data.result[Object.keys(data.result)[0]];
  const px = parseFloat(pair.c[0]);
  if (!isFinite(px)) throw new Error("kr no btc");
  return { price: px, source: "Kraken 现货" };
}
async function fetchLivePrice() {
  for (const fn of [fetchHyperliquidPrice, fetchCoinbasePrice, fetchKrakenPrice]) {
    try {
      const r = await fn();
      livePrice = r.price;
      priceSourceName = r.source;
      livePriceAt = Date.now();
      return true;
    } catch (e) { /* 试下一个源 */ }
  }
  livePrice = null;
  priceSourceName = "";
  return false;
}

async function fetchOpenPrice(roundStart) {
  // TopNod开盘价 = 本局起始分钟1分钟K线收盘价（开盘后1分钟的价格），开盘1分钟后才定格
  try {
    const res = await fetchTimeout("https://api.hyperliquid.xyz/info", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "candleSnapshot",
        req: { coin: "BTC", interval: "1m", startTime: roundStart, endTime: roundStart + 60000 },
      }),
    });
    if (res.ok) {
      const candles = await res.json();
      const c = candles.find((x) => x.t === roundStart);
      if (c && isFinite(parseFloat(c.c))) {
        openPrice = parseFloat(c.c);
        openSourceName = "Hyperliquid 起始K线收盘价";
        return true;
      }
    }
  } catch (e) { /* 备源 */ }
  try {
    const start = new Date(roundStart).toISOString();
    const end = new Date(roundStart + 60000).toISOString();
    const res = await fetch(
      "https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60&start=" +
        encodeURIComponent(start) + "&end=" + encodeURIComponent(end)
    );
    if (res.ok) {
      const candles = await res.json();
      const c = candles.find((x) => x[0] * 1000 === roundStart);
      if (c && isFinite(c[4])) {
        openPrice = c[4];
        openSourceName = "Coinbase 起始K线收盘价";
        return true;
      }
    }
  } catch (e) { /* 无可用源 */ }
  openPrice = null;
  openSourceName = "";
  return false;
}

function deviationPct() {
  if (livePrice == null || openPrice == null || openPrice === 0) return null;
  return ((livePrice - openPrice) / openPrice) * 100;
}


/* 决策唯一真源：锁定即落盘，记录/结算一律以锁定为准，禁止事后重算覆盖 */
const LOCKED_KEY = "actnow_locked_decisions_v1";
function loadLocked() { try { return JSON.parse(localStorage.getItem(LOCKED_KEY)) || {}; } catch (e) { return {}; } }
function saveLocked(dec) {
  try {
    const all = loadLocked();
    all[dec.roundStart] = { deviation: dec.deviation, dir: dec.dir, stake: dec.stake, ts: Date.now() };
    const keys = Object.keys(all).sort((x, y) => y - x).slice(0, 300);
    const keep = {}; keys.forEach((k) => { keep[k] = all[k]; });
    localStorage.setItem(LOCKED_KEY, JSON.stringify(keep));
  } catch (e) {}
}
function renderPredict() {
  const now = Date.now();
  const roundStart = Math.floor(now / ROUND_MS) * ROUND_MS;
  if (roundStart !== currentRoundStart) {
    currentRoundStart = roundStart;
    openPrice = null;
    lockedDecision = null;
    voiceAnnouncedRound = null;
    const savedLock = loadLocked()[roundStart];
    if (savedLock) { lockedDecision = { roundStart, deviation: savedLock.deviation, dir: savedLock.dir, stake: savedLock.stake }; voiceAnnouncedRound = roundStart; }
  }
  // 开盘价要等起始K线收盘（开盘后1分钟）才定格，之前不取、之后重试直到拿到
  if (openPrice == null && now - roundStart >= 60000 && now - openFetchAt > 3000) {
    openFetchAt = now;
    fetchOpenPrice(roundStart).then(renderPredict);
  }
  const elapsed = now - roundStart;
  voiceSyncToggle();
  $("roundRange").textContent = bjTime(roundStart) + " – " + bjTime(roundStart + ROUND_MS);

  const cdLabel = $("countdownLabel");
  const cd = $("countdown");
  const cdBox = cd.parentElement;
  let remain, label;
  if (elapsed < DECIDE_AT) { remain = DECIDE_AT - elapsed; label = "距决策（2分半）"; }
  else if (elapsed < CUTOFF_AT) { remain = CUTOFF_AT - elapsed; label = "距下注截止"; }
  else { remain = roundStart + ROUND_MS - now; label = "距下一局"; }
  const rs = Math.ceil(remain / 1000);
  cd.textContent = Math.floor(rs / 60) + ":" + String(rs % 60).padStart(2, "0");
  cdLabel.textContent = label;
  const homeCd = $("homeCountdown"), homeCdLabel = $("homeCountdownLabel"), homeRange = $("homeRoundRange");
  if (homeCd) homeCd.textContent = cd.textContent;
  if (homeCdLabel) homeCdLabel.textContent = label;
  if (homeRange) homeRange.textContent = $("roundRange").textContent;
  cdBox.classList.toggle("urgent", elapsed >= DECIDE_AT && elapsed < CUTOFF_AT);

  $("livePrice").textContent = fmtUSD(livePrice);
  $("openPrice").textContent = fmtUSD(openPrice);
  const dev = deviationPct();
  const devEl = $("deviation");
  devEl.textContent = fmtPct(dev);
  devEl.className = dev == null ? "" : dev >= 0 ? "pos" : "neg";

  const initial = dailyInitial(roundStart);
  const mainStake = Math.round(initial * 0.1);
  const smallStake = Math.round(initial * 0.04);

  // EV 估算：决策前按当前偏离预览，锁定后按决策时点偏离；不押为 0
  const evEl = $("evValue");
  const evNote = $("evNote");
  const evDev = lockedDecision && lockedDecision.roundStart === roundStart ? lockedDecision.deviation : dev;
  const stake = stakeForDeviation(initial, evDev == null ? null : Math.abs(evDev));
  $("stake").textContent = evDev == null
    ? "主押 " + mainStake + " / 小押 " + smallStake + " 分"
    : stake > 0
      ? stake + " 分（" + (Math.abs(evDev) >= MAIN_THRESHOLD ? "主押" : "小押") + "，初始 " + initial + "）"
      : "0 分（不押）";
  if (evDev == null) {
    evEl.textContent = "—";
    evEl.className = "";
    evNote.textContent = "期望值估算，非已证实收益";
  } else if (Math.abs(evDev) < SMALL_THRESHOLD) {
    evEl.textContent = "0 分（不押）";
    evEl.className = "";
    evNote.textContent = "偏离未达 0.05%，本局不押";
  } else {
    const ev = evEstimate(stake, Math.abs(evDev));
    evEl.textContent = fmtSigned(ev) + " 分";
    evEl.className = ev >= 0 ? "pos" : "neg";
    evNote.textContent =
      "估算：押 " + stake + " 分 ×（回测胜率 " + (backtestWinRate(Math.abs(evDev)) * 100).toFixed(1) +
      "% × 1.542 − 1），非已证实收益";
  }

  // 偏离仪表：±0.30% 映射到 0–100%
  if (dev != null) {
    const clamped = Math.max(-0.3, Math.min(0.3, dev));
    $("meterNeedle").style.left = ((clamped + 0.3) / 0.6) * 100 + "%";
  }

  // 决策锁定：首次进入决策时点后按当时偏离锁定本局
  if (elapsed >= DECIDE_AT && dev != null && (!lockedDecision || lockedDecision.roundStart !== roundStart)) {
    lockedDecision = {
      roundStart,
      deviation: dev,
      dir: Math.abs(dev) < SMALL_THRESHOLD ? "skip" : dev > 0 ? "up" : "down",
      stake: stakeForDeviation(initial, Math.abs(dev)),
    };
    saveLocked(lockedDecision);
    if (elapsed < CUTOFF_AT && voiceAnnouncedRound !== roundStart) {
      voiceAnnouncedRound = roundStart;
      let vs = lockedDecision.stake;
      try {
        const plan = loadPlan();
        if (plan && parseFloat(plan.balance) > 0) {
          const ps = planStakeFor(plan, Math.abs(dev));
          if (ps.stake > 0) vs = ps.stake;
        }
      } catch (e) {}
      voiceAnnounceDecision(lockedDecision, vs);
    }
  }

  const box = $("decisionBox");
  const tag = $("decisionTag");
  const main = $("decisionMain");
  const sub = $("decisionSub");
  box.className = "decision";
  if (livePrice == null) {
    tag.textContent = "行情不可用";
    main.textContent = "暂时拿不到价格";
    sub.textContent = "公开行情接口连接失败，正在自动重试；没有价格就不给方向，不编造数据。";
  } else if (openPrice == null) {
    tag.textContent = "等待开盘价定格";
    main.textContent = "开盘后 2 分半出方向";
    sub.textContent = "TopNod 开盘价取起始 1 分钟 K 线收盘价，开盘后 1 分钟定格；定格后显示偏离。";
  } else if (elapsed < DECIDE_AT) {
    tag.textContent = "等待决策时点";
    main.textContent = "开盘后 2 分半出方向";
    sub.textContent =
      "当前偏离 " + fmtPct(dev) + "（预览，会变）。偏离 ≥0.08% 主押 " + mainStake +
      " 分，0.05%–0.08% 小押 " + smallStake + " 分，<0.05% 不押。";
  } else if (lockedDecision) {
    const d = lockedDecision;
    box.classList.add(d.dir);
    if (d.dir === "skip") {
      tag.textContent = elapsed < CUTOFF_AT ? "本局建议" : "本局已截止";
      main.textContent = "不押";
      sub.textContent = "决策时点偏离 " + fmtPct(d.deviation) + "，未达 0.05%，这局放过，模拟押 0 分、EV 0。";
    } else {
      tag.textContent = elapsed < CUTOFF_AT ? "本局建议 · 截止前下注" : "本局已截止";
      main.textContent = (d.dir === "up" ? "押涨 ↑" : "押跌 ↓") + " · 模拟押 " + d.stake + " 分";
      sub.textContent =
        "决策时点偏离 " + fmtPct(d.deviation) + "，顺偏离方向，" +
        (Math.abs(d.deviation) >= MAIN_THRESHOLD ? "主押当日初始分 10%。" : "小押当日初始分 4%。") +
        "本局 EV 估算 " + fmtSigned(evEstimate(d.stake, Math.abs(d.deviation))) +
        " 分（回测胜率 " + (backtestWinRate(Math.abs(d.deviation)) * 100).toFixed(1) +
        "%、净比率 0.542 假设，非已证实收益）。";
    }
  }

  $("priceSource").textContent =
    livePrice == null
      ? "行情不可用，自动重试中。"
      : "数据源：" + priceSourceName + "（实时价）" +
        (openSourceName ? " · " + openSourceName + "（开盘价）" : "") +
        " · 更新于北京时间 " + bjTime(now) + " · " + bjDateStr(now);
  if (livePrice != null) markDataUpdated(livePriceAt || now);
  const refreshEl = $("decisionRefresh");
  if (refreshEl) refreshEl.textContent = "自动刷新中（只刷新本版块）" +
    (livePriceAt ? " · 价格更新 " + bjTime(livePriceAt) + ":" + String(new Date(livePriceAt).getSeconds()).padStart(2, "0") : "");
  renderPlan(evDev);
}

/* ---------- 每局记录（1分钟K线回溯重建，默认折叠） ---------- */
const RECORD_ROUNDS = 48;
let recordsForRound = null;
let recordsLoading = false;

async function fetchCandles1m(start, end) {
  // Hyperliquid 优先，Coinbase 备源；返回 Map<分钟起始ms, {o, c}> 与来源名
  try {
    const res = await fetch("https://api.hyperliquid.xyz/info", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "candleSnapshot",
        req: { coin: "BTC", interval: "1m", startTime: start, endTime: end },
      }),
    });
    if (!res.ok) throw new Error("hl " + res.status);
    const candles = await res.json();
    const map = new Map();
    candles.forEach((c) => {
      const o = parseFloat(c.o), cl = parseFloat(c.c);
      if (isFinite(o) && isFinite(cl)) map.set(c.t, { o, c: cl });
    });
    if (map.size < RECORD_ROUNDS * 4) throw new Error("hl candles too few");
    return { map, source: "Hyperliquid 1分钟K线" };
  } catch (e) { /* 备源 */ }
  const res = await fetch(
    "https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60&start=" +
      encodeURIComponent(new Date(start).toISOString()) +
      "&end=" + encodeURIComponent(new Date(end).toISOString())
  );
  if (!res.ok) throw new Error("cb " + res.status);
  const candles = await res.json(); // [time, low, high, open, close, volume]
  const map = new Map();
  candles.forEach((c) => {
    if (isFinite(c[3]) && isFinite(c[4])) map.set(c[0] * 1000, { o: c[3], c: c[4] });
  });
  if (map.size < RECORD_ROUNDS * 4) throw new Error("cb candles too few");
  return { map, source: "Coinbase 1分钟K线" };
}

function buildRecords(map, currentRoundStart) {
  const rows = [];
  for (let i = RECORD_ROUNDS; i >= 1; i--) {
    const start = currentRoundStart - i * ROUND_MS;
    const m0 = map.get(start);
    const m1 = map.get(start + 60000);
    const m2 = map.get(start + 120000);
    const m5 = map.get(start + 300000);
    if (!m0 || !m1 || !m2 || !m5) continue; // 数据缺失的局不编造，直接跳过
    if (start + 360000 > Date.now()) continue; // 结束K线还没收盘，未结算不入记录
    const open = m0.c; // TopNod开盘价 = 起始K线收盘价
    // 决策价：第2、3根1分钟K线收盘均值（价格时点开盘后2分钟、3分钟）近似2分半价格
    const decidePx = (m1.c + m2.c) / 2;
    let dev = ((decidePx - open) / open) * 100;
    const locked = loadLocked()[start];
    if (locked) dev = locked.deviation; // 实时锁定为准，与播报/显示一致
    const close = m5.c; // 结算价 = 结束K线收盘价，实际窗口比标注晚1分钟
    const stake = locked ? locked.stake : stakeForDeviation(dailyInitial(start), Math.abs(dev));
    let dir = "skip", result = "不押", pnl = 0, ev = 0, betStake = 0;
    if (stake > 0) {
      dir = locked ? locked.dir : dev > 0 ? "up" : "down";
      betStake = stake;
      ev = evEstimate(stake, Math.abs(dev));
      // 相同以涨结算
      if ((dir === "up") === (close >= open)) { result = "胜"; pnl = stake * NET_PAYOUT_RATIO; }
      else { result = "负"; pnl = -stake; }
    }
    rows.push({ start, open, dev, dir, stake: betStake, ev, result, pnl, locked: !!locked, close });
  }
  return rows;
}

async function fetchRecords() {
  const roundStart = Math.floor(Date.now() / ROUND_MS) * ROUND_MS;
  if (recordsLoading || recordsForRound === roundStart) return;
  recordsLoading = true;
  try {
    const start = roundStart - RECORD_ROUNDS * ROUND_MS;
    const { map, source } = await fetchCandles1m(start, roundStart + 60000);
    const rows = buildRecords(map, roundStart);
    try {
      const bRes = await fetch("https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1m&startTime=" + start + "&endTime=" + (roundStart + 60000) + "&limit=1000");
      if (bRes.ok) {
        const bk = await bRes.json();
        const bMap = new Map(bk.map((c) => [c[0], parseFloat(c[4])]));
        rows.forEach((r) => {
          const b0 = bMap.get(r.start), b1 = bMap.get(r.start + 60000), b2 = bMap.get(r.start + 120000);
          r.binanceDev = (b0 && b1 && b2) ? (((b1 + b2) / 2 - b0) / b0) * 100 : null;
        });
      }
    } catch (e) {}
    if (!rows.length) throw new Error("no rows");
    recordsForRound = roundStart;
    renderRecords(rows, source);
    applyPlanSettlements(rows);
  } catch (e) {
    $("recordsSummary").textContent = "记录（数据暂不可用）";
    $("recordsStats").textContent = "记录数据暂时拿不到（公开 K 线接口连接失败），自动重试中；不编造记录。";
    $("recordsList").innerHTML = "";
    const dual = rows.filter((r) => r.dir !== "skip" && r.binanceDev != null && Math.sign(r.binanceDev) === Math.sign(r.dev) && Math.abs(r.binanceDev) >= 0.02);
  const dualWins = dual.filter((r) => r.result === "胜").length;
  const dualPnl = dual.reduce((sum, r) => sum + r.pnl, 0);
  const dualTxt = dual.length ? "第二套·双源过滤轨（币安同期偏离同向且≥0.02%才押）：押 " + dual.length + " 局 · 胜率 " + (dualWins / dual.length * 100).toFixed(1) + "% · 模拟盈亏 " + fmtSigned(dualPnl, 1) + " 分（估算）。" : "第二套·双源过滤轨：币安数据暂不可用或无合格局。";
  $("recordsNote").textContent = dualTxt + " " + "";
  } finally {
    recordsLoading = false;
  }
}

function renderRecords(rows, source) {
  const bets = rows.filter((r) => r.dir !== "skip");
  const wins = bets.filter((r) => r.result === "胜").length;
  const decided = bets.filter((r) => r.result === "胜" || r.result === "负").length;
  const winRate = decided ? (wins / decided) * 100 : null;
  const totalStake = bets.reduce((s, r) => s + r.stake, 0);
  const totalPnl = bets.reduce((s, r) => s + r.pnl, 0);
  const totalEv = bets.reduce((s, r) => s + r.ev, 0);

  $("recordsSummary").textContent =
    "记录（近 " + rows.length + " 局 · 押 " + bets.length + " 局" +
    (winRate != null ? " · 胜率 " + winRate.toFixed(1) + "%" : "") +
    " · 模拟盈亏 " + fmtSigned(totalPnl, 1) + " 分）";

  $("recordsStats").innerHTML =
    '<div class="stat"><span class="label">押分局数</span><strong>' + bets.length + " / " + rows.length + "</strong></div>" +
    '<div class="stat"><span class="label">胜率</span><strong>' + (winRate != null ? winRate.toFixed(1) + "%（" + wins + "/" + decided + "）" : "—") + "</strong></div>" +
    '<div class="stat"><span class="label">总模拟押分</span><strong>' + totalStake + " 分</strong></div>" +
    '<div class="stat"><span class="label">模拟总盈亏（估算）</span><strong class="' + (totalPnl >= 0 ? "pos" : "neg") + '">' + fmtSigned(totalPnl, 1) + " 分</strong></div>" +
    '<div class="stat"><span class="label">EV 合计（估算）</span><strong class="' + (totalEv >= 0 ? "pos" : "neg") + '">' + fmtSigned(totalEv, 1) + " 分</strong></div>";

  const dirText = { up: "押涨 ↑", down: "押跌 ↓", skip: "不押" };
  $("recordsList").innerHTML = [...rows].reverse().map((r) => {
    const resCls = r.result === "胜" ? "pos" : r.result === "负" ? "neg" : "";
    return '<div class="record-row">' +
      '<div class="record-main"><strong>' + bjTime(r.start) + " – " + bjTime(r.start + ROUND_MS) + "</strong>" +
      '<span class="record-dir ' + r.dir + '">' + dirText[r.dir] +
      (r.dir !== "skip" ? " · 模拟押 " + r.stake + " 分" : "") + "</span></div>" +
      '<div class="record-sub">开盘 ' + fmtUSD(r.open) + " · 决策偏离 " + fmtPct(r.dev) +
      (r.dir !== "skip" ? " · EV估算 " + fmtSigned(r.ev) + " 分" : " · EV 0") + "</div>" +
      '<div class="record-result ' + resCls + '">' + r.result +
      (r.dir !== "skip" ? " · " + fmtSigned(r.pnl) + " 分" : "") + "</div>" +
      "</div>";
  }).join("");

  $("recordsNote").textContent =
    "口径（TopNod 结算规则）：" + source + " 按现行分档规则（≥0.08% 主押10%、0.05%–0.08% 小押4%、<0.05% 不押）回溯重建最近 " + rows.length + " 局；开盘价为起始 1 分钟 K 线收盘价，结算比较起始与结束两根 K 线收盘价（相同判涨），实际价格窗口比标注窗口晚 1 分钟。你看过/播报过的局以实时锁定决策为准（落盘保存，记录不重算覆盖）；没看过的局决策价用第 2、3 根 K 线收盘均值近似。模拟盈亏按净赔付比率 0.542 估算（赢 +" +
    "押分×0.542，输 −押分），EV 按回测胜率分档估算，均为估算、非已证实收益；彩池制实际赔付不锁定。";
}


/* ---------- 自建押分方案（每人独立，分数只存自己浏览器） ---------- */
const PLAN_KEY = "actnow_topnod_plan_v1";
function loadPlan() {
  try { return JSON.parse(localStorage.getItem(PLAN_KEY)) || {}; } catch (e) { return {}; }
}
function savePlan(plan) {
  try { localStorage.setItem(PLAN_KEY, JSON.stringify(plan)); } catch (e) { /* 隐私模式下仅本次有效 */ }
}
function defaultCycleDay() {
  const dayMs = 86400000;
  const utcDay = Math.floor(Date.now() / dayMs); // 周期按 UTC，周一08:00北京时间开启
  const anchor = Math.floor(Date.UTC(2026, 11, 21) / dayMs); // 2026-12-21 新一周第1天
  return ((utcDay - anchor) % 7 + 7) % 7 + 1;
}
function planPercents(day, balance, mode) {
  if (day <= 2) return balance >= 1000 ? [10, 4] : [20, 8];
  if (day <= 4) return balance >= 1000 ? [10, 4] : balance >= 300 ? [15, 6] : [20, 8];
  if (day <= 6) return [10, 4];
  return mode === "gamble" ? [20, 8] : [5, 2];
}
function planStakeFor(plan, absDev) {
  const balance = parseFloat(plan.balance);
  const day = parseInt(plan.day, 10) || defaultCycleDay();
  const [mainPct, smallPct] = planPercents(day, balance, plan.mode);
  if (absDev >= MAIN_THRESHOLD) return { stake: Math.max(1, Math.round(balance * mainPct / 100)), pct: mainPct, tier: "主押档" };
  if (absDev >= SMALL_THRESHOLD) return { stake: Math.max(1, Math.round(balance * smallPct / 100)), pct: smallPct, tier: "小押档" };
  return { stake: 0, pct: 0, tier: "不押" };
}
/* 跨天自动加免费分：第2–6天+50、第7天+200、新一周清零后第1天=50 */
function planRollover(plan) {
  const today = bjDateStr(Date.now() - 8 * 3600 * 1000); // UTC日期，08:00北京时间换日
  if (!plan.lastDate) { plan.lastDate = today; return plan; }
  if (plan.lastDate === today) return plan;
  const balance = parseFloat(plan.balance);
  if (!isFinite(balance)) {
    /* 没填分数也要跨天推进天数，否则下拉会停在昨天（如第1天不跳第2天） */
    const elapsed = Math.round((Date.parse(today) - Date.parse(plan.lastDate)) / 86400000);
    if (elapsed > 0) plan.day = ((parseInt(plan.day, 10) || defaultCycleDay()) - 1 + elapsed) % 7 + 1;
    plan.lastDate = today;
    return plan;
  }
  let days = Math.round((Date.parse(today) - Date.parse(plan.lastDate)) / 86400000);
  if (!(days > 0)) { plan.lastDate = today; return plan; }
  let day = parseInt(plan.day, 10) || defaultCycleDay();
  let bal = balance;
  const notes = [];
  while (days-- > 0) {
    day = day % 7 + 1;
    if (day === 1) { bal = 50; notes.push("新一周积分清零，第1天免费50分"); }
    else if (day === 7) { bal += 200; notes.push("第7天免费分+200"); }
    else { bal += 50; notes.push("第" + day + "天免费分+50"); }
  }
  plan.day = day;
  plan.balance = Math.round(bal * 100) / 100;
  plan.dayStart = plan.balance;
  plan.lastDate = today;
  if (plan.session && plan.session.active) {
    plan.session.active = false;
    plan.session.endedAt = Date.now();
  }
  plan.rolloverNote = notes.join("；");
  return plan;
}
function syncPlanInputs(plan) {
  const set = (id, v) => {
    const el = $(id);
    if (el && document.activeElement !== el && v != null && String(el.value) !== String(v)) el.value = v;
  };
  set("planBalance", plan.balance);
  set("planDay", plan.day);
  set("planMode", plan.mode || "guard");
  set("planDayStart", plan.dayStart);
}
function renderPlan(dev) {
  const out = $("planOut");
  if (!out) return;
  let plan = loadPlan();
  const before = JSON.stringify(plan);
  plan = planRollover(plan);
  if (JSON.stringify(plan) !== before) savePlan(plan);
  syncPlanInputs(plan);
  const balance = parseFloat(plan.balance);
  const day = parseInt(plan.day, 10) || defaultCycleDay();
  $("planModeWrap").hidden = day !== 7;
  const session = plan.session || {};
  const startBtn = $("planStartBtn"), endBtn = $("planEndBtn"), skipBtn = $("planSkipBtn");
  const info = $("planSessionInfo"), hist = $("planHistory");
  const hasBalance = isFinite(balance) && balance >= 0;
  startBtn.hidden = !hasBalance || !!session.active;
  startBtn.textContent = "开始跟注（从 " + (hasBalance ? balance : "—") + " 分记起）";
  endBtn.hidden = !session.active;
  skipBtn.hidden = !session.active;
  if (session.active) {
    const applied = (session.applied || []).length;
    info.textContent = "跟注中：起始 " + session.startBalance + " 分，已自动结算 " + applied +
      " 局，当前 " + balance + " 分。每局赢按净比率0.542估算、输扣押分；实际分数对不上就直接改分数框。";
  } else if (plan.rolloverNote) {
    info.textContent = plan.rolloverNote + "。当前 " + balance + " 分，点开始跟注继续。";
  } else if (hasBalance) {
    info.textContent = "已保留 " + balance + " 分。点开始跟注后，每局自动测算分数。";
  } else {
    info.textContent = "";
  }
  const entries = (plan.history || []).slice(-5).reverse();
  hist.textContent = entries.length
    ? "最近记录：" + entries.map((h) => h.time + " " + h.dir + "押" + h.stake + "分 " + h.result + " " +
        (h.pnl >= 0 ? "+" : "") + h.pnl + " → " + h.balanceAfter + "分").join("；")
    : "";
  if (!hasBalance) {
    out.className = "plan-out";
    out.textContent = "先填你的当前分数，这里会按方案算出本局手动押几分，并弹出开始跟注。";
    return;
  }
  const [mainPct, smallPct] = planPercents(day, balance, plan.mode);
  const mainStake = Math.max(1, Math.round(balance * mainPct / 100));
  const smallStake = Math.max(1, Math.round(balance * smallPct / 100));
  const dayStart = parseFloat(plan.dayStart);
  let warn = "";
  if (balance < 20) warn = "余额低于20分，按方案今天停押，等明天免费分到账。";
  else if (isFinite(dayStart) && dayStart > 0 && balance <= dayStart * 0.75)
    warn = "今日已亏25%以上，按方案停押，明天再战。";
  if (warn) {
    out.className = "plan-out warn";
    out.textContent = "停押提示：" + warn;
    return;
  }
  out.className = "plan-out";
  if (dev == null) {
    out.textContent = "第" + day + "天方案：主押档手动押 " + mainStake + " 分（余额" + mainPct + "%），小押档 " + smallStake + " 分（" + smallPct + "%）。等决策时点出方向。";
  } else if (Math.abs(dev) >= MAIN_THRESHOLD) {
    out.textContent = "本局手动押 " + mainStake + " 分（主押档，余额" + mainPct + "%），方向看上方。";
  } else if (Math.abs(dev) >= SMALL_THRESHOLD) {
    out.textContent = "本局手动押 " + smallStake + " 分（小押档，余额" + smallPct + "%），方向看上方。";
  } else {
    out.textContent = "本局偏离未达0.05%，不押。主押档 " + mainStake + " 分 / 小押档 " + smallStake + " 分留给下一局。";
  }
}
/* 跟注中：已结算局自动测算分数（赢+押分×0.542估算，输−押分） */
function applyPlanSettlements(rows) {
  const plan = loadPlan();
  const session = plan.session;
  if (!session || !session.startedAt) return;
  session.applied = session.applied || [];
  session.skipped = session.skipped || [];
  plan.history = plan.history || [];
  let changed = false;
  rows.slice().sort((a, b) => a.start - b.start).forEach((r) => {
    const decideAt = r.start + DECIDE_AT;
    if (decideAt < session.startedAt) return;
    if (session.endedAt && decideAt > session.endedAt) return;
    if (session.applied.includes(r.start) || session.skipped.includes(r.start)) return;
    if (r.dir === "skip") { session.applied.push(r.start); changed = true; return; }
    /* 停押线在结算时也执行：余额<20 或单日亏≥25% 后不再扣分 */
    const balNow = parseFloat(plan.balance);
    const dayStart = parseFloat(plan.dayStart);
    if (balNow < 20 || (isFinite(dayStart) && dayStart > 0 && balNow <= dayStart * 0.75)) {
      session.applied.push(r.start); changed = true; return;
    }
    const { stake } = planStakeFor(plan, Math.abs(r.dev));
    if (stake <= 0) { session.applied.push(r.start); changed = true; return; }
    const pnl = r.result === "胜" ? Math.round(stake * NET_PAYOUT_RATIO * 100) / 100 : -stake;
    plan.balance = Math.round((parseFloat(plan.balance) + pnl) * 100) / 100;
    session.applied.push(r.start);
    plan.history.push({
      time: bjTime(r.start), dir: r.dir === "up" ? "涨" : "跌", stake,
      result: r.result, pnl, balanceAfter: plan.balance,
    });
    changed = true;
  });
  if (changed) {
    plan.history = plan.history.slice(-50);
    savePlan(plan);
    renderPredict();
  }
}
function initPlan() {
  let plan = loadPlan();
  if (plan.cycleAnchor !== "2026-12-21") { plan.day = defaultCycleDay(); plan.cycleAnchor = "2026-12-21"; }
  if (plan.day == null) plan.day = defaultCycleDay();
  plan = planRollover(plan);
  savePlan(plan);
  const bind = (id, key) => {
    const el = $(id);
    if (!el) return;
    if (plan[key] != null) el.value = plan[key];
    const update = () => {
      const p = loadPlan();
      p[key] = el.value;
      if (key === "balance" && !p.lastDate) p.lastDate = bjDateStr(Date.now() - 8 * 3600 * 1000);
      savePlan(p);
      renderPredict();
    };
    el.addEventListener("input", update);
    el.addEventListener("change", update);
  };
  bind("planBalance", "balance");
  bind("planDay", "day");
  bind("planMode", "mode");
  bind("planDayStart", "dayStart");
  const startBtn = $("planStartBtn"), endBtn = $("planEndBtn"), skipBtn = $("planSkipBtn");
  if (startBtn) startBtn.addEventListener("click", () => {
    const p = loadPlan();
    const balance = parseFloat(p.balance);
    if (!isFinite(balance)) return;
    /* 没填今日开始余额时，以开始跟注的余额为单日停押线基准 */
    if (!isFinite(parseFloat(p.dayStart)) || parseFloat(p.dayStart) <= 0) p.dayStart = balance;
    p.session = { active: true, startedAt: Date.now(), endedAt: null, startBalance: balance, applied: [], skipped: [] };
    p.rolloverNote = "";
    savePlan(p);
    renderPredict();
  });
  if (endBtn) endBtn.addEventListener("click", () => {
    const p = loadPlan();
    if (p.session) { p.session.active = false; p.session.endedAt = Date.now(); }
    savePlan(p);
    renderPredict();
  });
  if (skipBtn) skipBtn.addEventListener("click", () => {
    const p = loadPlan();
    if (p.session && currentRoundStart != null) {
      p.session.skipped = p.session.skipped || [];
      if (!p.session.skipped.includes(currentRoundStart)) p.session.skipped.push(currentRoundStart);
      savePlan(p);
    }
    renderPredict();
  });
}

/* ---------- 多空 ---------- */
async function fetchLongShort() {
  try {
    const res = await fetch("https://api.hyperliquid.xyz/info", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "metaAndAssetCtxs" }),
    });
    if (!res.ok) throw new Error("hl " + res.status);
    const [meta, ctxs] = await res.json();
    const idx = meta.universe.findIndex((u) => u.name === "BTC");
    const ctx = ctxs[idx];
    const mark = parseFloat(ctx.markPx);
    const oracle = parseFloat(ctx.oraclePx);
    const funding = parseFloat(ctx.funding); // 每小时
    window.__lsFundingApr = funding * 24 * 365 * 100; renderAlerts();
    const oi = parseFloat(ctx.openInterest);
    const premium = parseFloat(ctx.premium);
    const vol = parseFloat(ctx.dayNtlVlm);
    $("lsMark").textContent = fmtUSD(mark);
    $("lsOracle").textContent = fmtUSD(oracle);
    const fEl = $("lsFunding");
    fEl.textContent = fmtPct(funding * 100, 4);
    fEl.className = funding >= 0 ? "pos" : "neg";
    const f8El = $("lsFunding8");
    f8El.textContent = fmtPct(funding * 8 * 100, 4);
    f8El.className = funding >= 0 ? "pos" : "neg";
    $("lsOi").textContent = isFinite(oi) ? oi.toLocaleString("en-US", { maximumFractionDigits: 1 }) : "—";
    $("lsOiUsd").textContent = isFinite(oi * mark)
      ? "$" + (oi * mark / 1e6).toFixed(1) + "M" : "—";
    const pEl = $("lsPremium");
    pEl.textContent = fmtPct(premium * 100, 4);
    pEl.className = premium >= 0 ? "pos" : "neg";
    $("lsVolume").textContent = isFinite(vol) ? "$" + (vol / 1e6).toFixed(1) + "M" : "—";
    markDataUpdated(Date.now());
    $("lsSource").textContent =
      "数据源：Hyperliquid BTC-PERP 公开接口 · 更新于北京时间 " + bjTime(Date.now());
  } catch (e) {
    $("lsSource").textContent = "指标接口连接失败，自动重试中；不显示假数据。";
  }
  // 多空账户比（Binance 公开接口，拿不到就标注待接入）
  try {
    const res = await fetchTimeout("/api/radar-ticker?ls=1");
    if (!res.ok) throw new Error("bn " + res.status);
    const data = await res.json();
    const row = data && data.longShort;
    if (!row || !row.ok) throw new Error((row && row.error) || "多空比代理无数据");
    const longPct = parseFloat(row.longAccount) * 100;
    const shortPct = parseFloat(row.shortAccount) * 100;
    const ratioText =
      "多头账户 " + longPct.toFixed(1) + "% / 空头账户 " + shortPct.toFixed(1) +
      "（比 " + Number(row.longShortRatio).toFixed(2) + " · " + (row.source || "") +
      (row.note ? "；" + row.note : "") + "）";
    $("lsRatio").textContent = ratioText;
    const r2 = $("lsRatio2"); if (r2) r2.textContent = ratioText;
  } catch (e) {
    const t = "待接入（币安/OKX 公开接口暂不可达：" + String(e && e.message || e) + "）";
    $("lsRatio").textContent = t;
    const r2 = $("lsRatio2"); if (r2) r2.textContent = t;
  }
  // 趋势迷你图：有真实历史序列才画，失败标趋势待接入+原因
  try {
    const r = await fetchTimeout("/api/radar-ticker?trend=1");
    const d = await r.json();
    const draw = (id, series, err, src) => {
      const el = $(id); if (!el) return;
      const vals = (series || []).map((x) => x[1]);
      el.innerHTML = vals.length >= 2 ? sparkSvg(vals, { h: 40 }) +
        '<p class="kline-note">' + escHtml(src || "") + " · " + vals.length + " 个真实数据点</p>"
        : '<p class="kline-note">趋势待接入' + (err ? "（" + escHtml(err) + "）" : "") + "，不编历史。</p>";
    };
    draw("lsTrendFunding", d.fundingSeries, d.fundingError, d.fundingSource);
    draw("lsTrendOi", d.oiSeries, d.oiError, d.oiSource);
    draw("lsTrendVol", d.volSeries, d.oiError, d.oiSource);
    draw("lsTrendRatio", d.ratioSeries, d.ratioError, d.ratioSource);
  } catch (e) {
    ["lsTrendFunding", "lsTrendOi", "lsTrendVol", "lsTrendRatio"].forEach((id) => {
      const el = $(id); if (el) el.innerHTML = '<p class="kline-note">趋势待接入（' + escHtml(String(e && e.message || e)) + "），不编历史。</p>";
    });
  }
}

/* ---------- 教程 ---------- */
const tutorials = [
  ["合约基差是什么？", "期货合约价格与对应现货价格之间的差额。合约价高于现货叫升水，低于现货叫贴水。基差会随到期临近收敛到零，展期成本本质上就是在为基差买单。"],
  ["升水时多头展期为什么有成本？", "远月比近月贵（Contango）时，多头卖近买远等于低卖高买，差价就是正向展期成本。频繁展期还会累积手续费和买卖价差损耗。"],
  ["逐仓和全仓有什么区别？", "逐仓：每个仓位单独分配保证金，爆仓只亏这个仓位的保证金，不牵连其他仓位。全仓：账户其他可用余额会被调用来维持仓位，强平价更远，但爆仓可能亏掉全部。"],
  ["初始保证金和维持保证金？", "初始保证金管开仓门槛，维持保证金管持仓底线。账户权益降到维持保证金要求以下，就会触发强制平仓。追加保证金不增加持仓规模，只是提高抗亏损缓冲；加仓才是扩大敞口。"],
  ["资金费率是干什么的？", "永续合约没有到期日，资金费率替代交割收敛，把合约价锚定在现货指数附近。费率为正时多头向空头付费（多头拥挤），为负时空头向多头付费。"],
  ["标记价格为什么重要？", "标记价格基于现货指数计算，用于算未实现盈亏、保证金风险和强平触发，防止单个交易所插针把人误爆仓。最新成交价只代表最后一笔成交。"],
  ["IOC、FOK、GTC 区别？", "GTC：撤销前一直有效，限价单默认，部分成交后剩余继续挂单。IOC：立即成交能成交的部分，剩余立刻撤销。FOK：必须立即全部成交，否则整单取消，不接受部分成交。"],
  ["市价单和限价单怎么选？", "市价单保证成交、不保证价格，可能滑点；限价单保证价格、不保证成交。同价订单按挂单先后成交（价格优先、时间优先）。挂单方 Maker 费率更低，部分平台有返佣；吃单方 Taker 费率更高。"],
  ["持仓量涨跌怎么读？", "持仓量上升说明新增未平仓头寸、参与度提升，多空同时增加，不代表方向。价格上涨但持仓量下降，通常是空头平仓推动，动力可能有限。"],
  ["U 本位和币本位区别？", "U 本位用稳定币做保证金和结算，盈亏直观。币本位用加密资产做保证金和结算，盈亏是币的数量变化；做多下跌时仓位亏损叠加保证金本身贬值，强平来得更快。"],
  ["交割合约和永续合约？", "交割合约有固定到期日，到期按结算价（通常取时间窗口内指数均价，防操纵）强制结算，临近到期价格自然收敛。永续合约无到期日，靠资金费率维持与现货贴近。"],
  ["双向持仓模式？", "同一合约可同时保留多头和空头，不会自动抵消，适合锁仓对冲。单向模式下开反向仓会先平掉原有仓位。"],
];
function renderTutorials() {
  $("tutorialList").innerHTML = tutorials
    .map(
      ([q, a], i) =>
        '<details class="panel fold"><summary><span class="tut-num">' + String(i + 1).padStart(2, "0") + '</span>' + q + '</summary><div class="fold-body"><p>' +
        a + "</p></div></details>"
    )
    .join("");
}

/* ---------- 撸毛情报 ---------- */
let dealsData = null;
let hubStatusData = null; // 信息调度层 S1 状态（/api/hub-status），失败也如实展示
let hubStatusError = "";
let dealCat = "全部";
let dealRegion = "全部"; // 全部 / 国内 / 海外
function dealRegionOf(d) {
  if (d.region === "国内" || d.region === "海外") return d.region;
  // 旧缓存无 region 时保守推导:只认海外平台强信号,其余国内
  return /Epic|Steam|GamerPower/i.test(d.source || "") || /^(Epic|Steam)$/i.test(d.platform || "") ? "海外" : "国内";
}
let dealShown = 30;
const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function timeAgo(ts) {
  if (!ts) return "";
  const diff = Date.now() - ts;
  if (diff < 60000) return "刚刚";
  if (diff < 3600000) return Math.floor(diff / 60000) + " 分钟前";
  if (diff < 86400000) return Math.floor(diff / 3600000) + " 小时前";
  return Math.floor(diff / 86400000) + " 天前";
}
function expiryText(ts) {
  if (!ts) return "";
  const diff = ts - Date.now();
  if (diff <= 0) return "已截止";
  const bj = new Date(ts + 8 * 3600 * 1000);
  const p = (x) => String(x).padStart(2, "0");
  const when = (bj.getUTCMonth() + 1) + "月" + bj.getUTCDate() + "日 " + p(bj.getUTCHours()) + ":" + p(bj.getUTCMinutes());
  if (diff < 3600000) return "剩 " + Math.max(1, Math.floor(diff / 60000)) + " 分钟截止";
  if (diff < 86400000) return "剩 " + Math.floor(diff / 3600000) + " 小时截止（" + when + "）";
  return when + " 截止";
}
function isTodayDeadline(ts) {
  if (!ts) return false;
  return bjDateStr(ts) === bjDateStr(Date.now()) && ts > Date.now();
}
function dealTier(d) {
  if (["official", "kol", "aggregator"].includes(d.sourceTier)) return d.sourceTier;
  // 旧缓存无 sourceTier 时保守推导
  if (/官方公告|\(官方账号\)/.test(d.source || "") || d.platform === "交易所官方X") return "official";
  if (/KOL线索|博主/.test(d.source || "") || /KOL|博主/.test(d.platform || "")) return "kol";
  return "aggregator";
}
function dealTierLabel(d) {
  const t = dealTier(d);
  if (t === "official") return "官方";
  if (t === "kol") return /KOL/.test(d.platform || "") || /KOL线索/.test(d.source || "") ? "KOL线索" : "博主线索";
  return "资讯聚合";
}
function dealRiskHigh(d) { return d.risk === "high" || d.category === "新项目扫描"; }
function dealCardClass(base, d) {
  return base + " tier-" + dealTier(d) + (dealRiskHigh(d) ? " risk-high" : "") + (d.promo ? " is-promo" : "");
}
function dealCountdown(d) {
  if (!d.expiresAt || d.expiresAt <= Date.now()) return "";
  const left = d.expiresAt - Date.now();
  const pct = Math.max(4, Math.min(100, Math.round(left / (7 * 86400000) * 100)));
  const cls = left < 6 * 3600000 ? "cd-hot" : left < 86400000 ? "cd-warm" : left < 3 * 86400000 ? "cd-mid" : "cd-ok";
  return '<div class="deal-cd ' + cls + '"><span class="deal-cd-label">⏳ ' + esc(expiryText(d.expiresAt)) +
    '</span><span class="deal-cd-bar"><i style="width:' + pct + '%"></i></span></div>';
}
/* 类型分组(2026-12-24):固定八类+新项目扫描+其他,0条类置灰显示不隐藏 */
const DEAL_CATS = ["电商好价","银行支付","证券开户","到店任务","话费会员","实物兑换","空投任务","交易所活动","新项目扫描","其他"];
const DEAL_CAT_EMPTY = {
  "证券开户": "证券开户活动多在券商 APP 内定向发放,公开源待接入,不编条目;有可达源会进流。",
  "到店任务": "到店任务(霸王餐/外卖/大众点评类)多在美团等 APP 内发放,公开源待接入;当前无新鲜条目。",
  "银行支付": "银行支付活动多在银行 APP 内定向发放,公开源待接入;当前无新鲜条目。",
  "实物兑换": "实物兑换(积分兑实物)无公开源,待接入;当前无新鲜条目。",
};
function dealGroup(d) {
  const c = d.category || "其他";
  if (c === "铸造/Mint") return "空投任务";
  if (c === "国补补贴") return "电商好价";
  if (c === "外卖" || c === "外卖红包") return "到店任务";
  return DEAL_CATS.includes(c) ? c : "其他";
}
function dealVerify(d) {
  if (d.verifyStatus) return d;
  // 旧缓存无核实字段时保守推导:官方级才官方可核,其余待核实
  const off = dealTier(d) === "official" && dealRegionOf(d) === "海外";
  return { verifyStatus: off ? "官方可核" : "待核实",
    verifyBasis: off ? "官方公告/官方账号" : "聚合/KOL线索·以官方为准",
    trustLevel: off ? 1 : 3, trustBasis: [], priceCompareNote: "" };
}
// 国内聚合卡精简(2026-12-24):不限电商好价分类——慢慢买到店/其他/银行等
// 同为商品好价条目,此前走通用卡面露待核实/可信度/类型/地区/门槛。
// 现统一卡面只留标题+实付价+优惠方式,其余收折叠(dealFold)。
function dealIsEcomAgg(d) { return dealRegionOf(d) === "国内" && dealTier(d) === "aggregator"; }
// 标题前缀去重:作者行已显示名字/@handle,剥离标题开头精确匹配的作者前缀
function dealTitleText(d) {
  const t = String(d.title || "");
  if (!d.kolName && !d.kolHandle) return t;
  const escRe = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const name = d.kolName ? escRe(d.kolName) : null;
  const handle = d.kolHandle ? "@" + escRe(d.kolHandle) : null;
  const pats = [];
  if (name && handle) pats.push(new RegExp("^\\s*" + name + "\\s*" + handle + "\\s*[:：]?\\s*", "i"));
  if (name) pats.push(new RegExp("^\\s*" + name + "\\s*[:：]\\s*", "i"));
  if (handle) pats.push(new RegExp("^\\s*" + handle + "\\s*[:：]?\\s*", "i"));
  for (const re of pats) {
    const out = t.replace(re, "").trim();
    if (out && out !== t) return out;
  }
  return t;
}
function dealAuthor(d) {
  // X/KOL 卡作者前置:kolName + 灰色 @kolHandle,发布时间紧挨作者
  if (!d.kolHandle && !d.kolName) return "";
  return '<div class="deal-author"><span class="deal-author-name">' + esc(d.kolName || d.kolHandle) + "</span>" +
    (d.kolHandle ? ' <span class="deal-author-handle">@' + esc(d.kolHandle) + "</span>" : "") +
    (d.publishedAt ? ' <span class="deal-author-time">· ' + esc(timeAgo(d.publishedAt)) + "</span>" : "") + "</div>";
}
function dealJoinWayLine(d) {
  // 如何做:kol/official 条目卡面一行小字;聚合电商仍留折叠区
  const t = dealTier(d);
  if (!d.joinWay || (t !== "kol" && t !== "official")) return "";
  return '<div class="deal-joinway">如何做：' + esc(d.joinWay) + "</div>";
}
function dealBadges(d) {
  const v = dealVerify(d);
  // 电商好价卡精简:卡面只留实付价+优惠方式,类型/地区/门槛/可信度收折叠
  if (dealIsEcomAgg(d)) {
    const eb = [];
    if (d.free) eb.push('<span class="badge free-badge">免费 / 0元</span>');
    else if (d.priceText) eb.push('<span class="badge price">' + esc(d.priceText) + "</span>");
    if (d.discountText) eb.push('<span class="badge warn">' + esc(d.discountText) + "</span>");
    if (!d.expiresAt) eb.push('<span class="badge grey">时效未知</span>');
    if (d.promo) eb.push('<span class="badge promo-badge">疑似推广</span>');
    return eb.join("");
  }
  // 卡片精简:首屏只留类型/地区/价格门槛/状态/强信号,明细收折叠
  const b = [];
  b.push('<span class="badge tier-badge tier-' + dealTier(d) + '">' + dealTierLabel(d) + "</span>");
  b.push('<span class="badge verify-badge ' + (v.verifyStatus === "官方可核" ? "verify-ok" : "verify-pending") + '">' + esc(v.verifyStatus) + "</span>");
  if (v.trustLevel) b.push('<span class="badge trust-badge">可信度' + ["","一级","二级","三级"][v.trustLevel] + "</span>");
  b.push('<span class="badge">' + esc(dealGroup(d)) + "</span>");
  (d.tags || []).forEach((t) => b.push('<span class="badge grey">' + esc(t) + "</span>"));
  b.push('<span class="badge grey">' + esc(dealRegionOf(d)) + "</span>");
  if (d.free) b.push('<span class="badge free-badge">免费 / 0元</span>');
  else if (d.priceText) b.push('<span class="badge price">' + esc(d.priceText) + "</span>");
  if (d.threshold) b.push('<span class="badge warn">' + esc(d.threshold) + "</span>");
  if (dealRiskHigh(d)) b.push('<span class="badge risk-badge">高风险 · 新池未审计</span>');
  if (d.promo) b.push('<span class="badge promo-badge">疑似推广</span>');
  if (d.statusText) b.push('<span class="badge grey">' + esc(d.statusText) + "</span>");
  if (d.expiresAt && d.expiresAt <= Date.now()) b.push('<span class="badge warn">已截止</span>');
  if (!d.expiresAt) b.push('<span class="badge grey">时效未知</span>');
  return b.join("");
}
function dealSub(d) {
  if (d.kolHandle || d.kolName) return "";
  if (dealIsEcomAgg(d)) return "";
  const parts = [esc(d.source) + (d.sourceCount > 1 ? " 等 " + d.sourceCount + " 个来源" : "")];
  if (d.publishedAt) parts.push(timeAgo(d.publishedAt));
  return parts.join(" · ");
}
/* 汇总折叠区:明细 + 背书(仅已接17个X账号内匹配) + 实例(只读本地账本) + 风险项 */
function dealFold(d) {
  const v = dealVerify(d);
  const rows = [];
  if (d.summary) rows.push(esc(d.summary.slice(0, 200)));
  const meta = [];
  if (dealIsEcomAgg(d)) {
    meta.push("类型:" + esc(dealGroup(d)), "地区:" + esc(dealRegionOf(d)),
      "来源:" + esc(d.source) + (d.publishedAt ? " · " + esc(timeAgo(d.publishedAt)) : ""));
    if (d.tags && d.tags.length) meta.push("标签:" + d.tags.map(esc).join("/"));
    if (d.threshold) meta.push("门槛:" + esc(d.threshold));
    if (v.trustLevel) meta.push("可信度" + ["", "一级", "二级", "三级"][v.trustLevel]);
  } else if (d.discountText) meta.push("优惠:" + esc(d.discountText));
  if (d.platform && d.platform !== "其他") meta.push("平台:" + esc(d.platform));
  if (d.joinWay && dealTier(d) === "aggregator") meta.push("参与:" + esc(d.joinWay));
  if (d.chain) meta.push("链:" + esc(d.chain));
  if (d.contract) meta.push("合约:" + esc(d.contract.slice(0, 6) + "…" + d.contract.slice(-4)));
  meta.push("价值分 " + (d.score != null ? d.score : "—") + "(与可信度/风险分开,不合成总分)");
  rows.push(meta.join(" · "));
  if (d.note) rows.push(esc(d.note));
  rows.push("核实:" + esc(v.verifyStatus) + "(" + esc(v.verifyBasis || "") + ")");
  if (v.trustBasis && v.trustBasis.length)
    rows.push("可信度依据:" + v.trustBasis.map(esc).join(";"));
  if (v.priceCompareNote) rows.push(esc(v.priceCompareNote) + "(无免钥比价源,不自动过滤、不编市价)");
  // 风险项聚合:能抽多少抽多少,抽不到如实写原文未提及
  const th = d.threshold || "";
  const risk = ["门槛:" + (th || "原文未提及"),
    "实名:" + (/实名/.test(th) ? "需实名" : "原文未提及"),
    "绑卡:" + (/绑卡/.test(th) ? "需绑卡" : "原文未提及"),
    "地区:" + (/限地区/.test(th) ? "限地区" : dealRegionOf(d)),
    "有效期:" + (d.expiresAt ? expiryText(d.expiresAt) : "时效未知（原文未提及截止）")];
  if (dealRiskHigh(d)) risk.push("高风险:新池/未审计,波动与跑路风险高");
  rows.push("风险项:" + risk.map(esc).join(" · "));
  // 背书:只在已接 X 账号进流条目内按拉丁词/平台匹配,标覆盖边界
  let endorse = "背书:已接 17 个 X 账号内未检索到相关提及(覆盖边界:仅已接账号,官方背书核实待接入)。";
  if (dealsData) {
    const toks = new Set((d.title.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) || []));
    const hits = dealsData.deals.filter((x) => x !== d && dealTier(x) !== "aggregator" &&
      ((x.title.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) || []).some((w) => toks.has(w)) ||
       (d.platform && d.platform !== "其他" && x.platform === d.platform))).slice(0, 3);
    if (hits.length) endorse = "背书(仅已接 17 个 X 账号内检索):" +
      hits.map((x) => esc(x.source) + " 提及").join("、") + "。博主线索以官方为准,不背书。";
  }
  rows.push(endorse);
  // 实例:只读本地账本同类记录
  let inst = "实例:本地账本暂无同类记录(全站历史实例库待接入)。";
  try {
    const recs = (typeof wlRecords === "function" ? wlRecords() : []).filter((r) =>
      (r.category && r.category === dealGroup(d)) || (r.platform && d.platform && r.platform === d.platform));
    if (recs.length) {
      const arrived = recs.filter((r) => r.status === "arrived" || r.status === "withdrawn").length;
      inst = "实例:你本地账本做过同类 " + recs.length + " 次,已到账/提现 " + arrived + " 次(仅本机记录)。";
    }
  } catch (e) { /* 账本不可用时保持空态文案 */ }
  rows.push(inst);
  return '<details class="deal-fold"><summary>明细 · 背书/实例/风险</summary><div class="deal-fold-body">' +
    rows.map((r) => "<p>" + r + "</p>").join("") + "</div></details>";
}
function dealTierRank(d) { return { official: 3, kol: 2, aggregator: 1 }[dealTier(d)] || 1; }
function dealSortTierTime(a, b) {
  // 官方提权首报:tier 权重 official>kol>aggregator,同档发布时间新→旧,价值分兜底
  return dealTierRank(b) - dealTierRank(a) ||
    (b.publishedAt || 0) - (a.publishedAt || 0) || (b.score || 0) - (a.score || 0);
}
function dealMustPick(d) {
  // 今日必薅收录(P1):只有「明确奖励 + 参与方式」才进;投票/问话/周边讨论类留在普通情报
  const t = (d.title || "") + " " + (d.summary || "");
  if (/投票|你觉得|你认为|怎么看|大家觉得|选哪个|支持谁|问一下|求助|讨论/.test(t)) return false;
  const reward = d.free || d.priceText || d.discountText ||
    /奖励|红包|空投|返现|补贴|积分|免费|0元|券|赠|抽奖|瓜分|奖池|立减|满减|折扣|好价|秒杀|领取/.test(t);
  const join = d.joinWay || /参与|领取|注册|下载|下单|报名|做任务|签到|兑换|申请|开通|购买|抢|领/.test(t);
  return !!(reward && join);
}
function topPicks(deals, n) {
  // 今日必薅:先过收录条件,再官方提权排序取,同一分类最多 2 条保证多样性
  const picks = [], perCat = {};
  for (const d of deals.filter(dealMustPick).sort(dealSortTierTime)) {
    const g = dealGroup(d);
    if ((perCat[g] || 0) >= 2) continue;
    picks.push(d); perCat[g] = (perCat[g] || 0) + 1;
    if (picks.length >= n) break;
  }
  return picks;
}
/* 官方渠道指引块（纯前端外链，不新增后端源）：外链 hostname 白名单校验后生成，只跳转不代领 */
const OFFICIAL_CHANNEL_HOSTS = ["www.binance.com", "www.okx.com", "x.com", "t.me"];
function officialChannelLink(label, url) {
  try { if (!OFFICIAL_CHANNEL_HOSTS.includes(new URL(url).hostname)) return ""; } catch (e) { return ""; }
  return '<a class="official-link" href="' + escHtml(url) + '" target="_blank" rel="noopener">' + escHtml(label) + " \u2197</a>";
}
function officialChannelsHtml(variant) {
  const links = [
    officialChannelLink("币安公告", "https://www.binance.com/zh-CN/support/announcement"),
    officialChannelLink("OKX 公告", "https://www.okx.com/zh-CN/support/announcements"),
    officialChannelLink("币安TG·英文", "https://t.me/binance_announcements"),
    officialChannelLink("币安TG·中文", "https://t.me/binance_cn"),
  ].concat(["binance", "binancezh", "BinanceWallet", "okx", "Bybit_Official", "BitgetWallet"]
    .map((h) => officialChannelLink("X @" + h, "https://x.com/" + h))).join("");
  const tail = variant === "deals"
    ? "国内电商/开户/到店任务以商家官网/公众号/App 为准，本站聚合线索不背书；公众号/站内定向活动无公开免钥接口，不编条目。Telegram 已接币安官方 TG 频道 + Rocky 社区通知频道（社区线索·待核实·不背书），本站服务端自动读取、条目可直达原帖；Ron 交流群为群聊，公开预览不提供历史消息，暂未自动接入；其它交易所 TG 句柄未逐一核实暂不列。空投聚合站线索不背书，谨防仿冒与付费任务。"
    : "未自动接入：微信公众号无公开免钥搜索接口，需在微信内搜官方公众号关注；Telegram 已接币安官方 TG 频道 + Rocky 社区通知频道（社区线索·待核实·不背书），本站服务端自动读取、条目可直达原帖；Ron 交流群为群聊，公开预览不提供历史消息，需 Bot 入群后读取新消息，暂未自动接入；其它交易所 TG 句柄未逐一核实暂不列；Bitget/Bybit/Gate 公告站出口 403/503，去对应官网公告页或 App 查看；微博及其它社媒暂未接入。外链只跳转不代领；Alpha/钱包 TGE 积分与资格以币安 App 活动页为准。空投聚合站线索不背书，谨防仿冒与付费任务。";
  const head = variant === "deals"
    ? "官方渠道：海外官方活动已接币安/OKX 公告、币安官方 TG 频道 + Rocky 社区通知频道 + 官方 X（外链跳转）"
    : "官方渠道（已自动接入：币安/OKX 公告、币安官方 TG 频道 + Rocky 社区通知频道 + 官方 X 镜像，外链跳转）";
  return '<div class="official-channels"><div class="official-head">' + head + '</div><div class="official-links">' + links +
    '</div><p class="official-note">' + tail + "</p></div>";
}
function renderDeals() {
  if (!dealsData) return;
  const allDeals = dealsData.deals;
  const deals = dealRegion === "全部" ? allDeals : allDeals.filter((d) => dealRegionOf(d) === dealRegion);
  const cn = allDeals.filter((d) => dealRegionOf(d) === "国内").length;
  if ($("dealCountAll")) $("dealCountAll").textContent = "(" + allDeals.length + ")";
  if ($("dealCountCn")) $("dealCountCn").textContent = "(" + cn + ")";
  if ($("dealCountOs")) $("dealCountOs").textContent = "(" + (allDeals.length - cn) + ")";
  if ($("dealListTitle")) $("dealListTitle").textContent = dealRegion === "全部" ? "全部情报" : dealRegion + "羊毛";
  document.querySelectorAll("#woolTabs [data-wool-region]").forEach((b) =>
    b.classList.toggle("active", b.dataset.woolRegion === dealRegion && !$("dealsFeed").hidden));
  const upd = new Date(dealsData.updatedAt + 8 * 3600 * 1000);
  const p = (x) => String(x).padStart(2, "0");
  const srcState = (s) => s.state || (s.status === "正常" ? (s.count ? "ok" : "empty") : "failed");
  const filteredCount = dealsData.sources.filter((s) => srcState(s) === "filtered").length;
  const okCount = dealsData.sources.filter((s) => srcState(s) === "ok").length;
  const emptyCount = dealsData.sources.filter((s) => srcState(s) === "empty").length;
  const failSrc = dealsData.sources.filter((s) => srcState(s) === "failed");
  markDataUpdated(dealsData.updatedAt);
  $("dealsStatus").textContent =
    (failSrc.length ? "部分数据源异常" : "数据源") + " " + okCount + " 正常" +
    (emptyCount ? " · " + emptyCount + " 零命中" : "") +
    (failSrc.length ? " · " + failSrc.length + " 失败" : "") +
    (filteredCount ? " · " + filteredCount + " 已过滤" : "") +
    " · 共 " + allDeals.length + " 条" +
    " · 更新于北京时间 " + p(upd.getUTCHours()) + ":" + p(upd.getUTCMinutes());
  $("dealsStatus").classList.remove("err");
  $("dealsMain").hidden = false;

  const mustPicks = topPicks(deals, 6);
  $("topDeals").innerHTML = (mustPicks.length ? "" :
    '<div class="deals-empty">当前无同时满足「明确奖励 + 参与方式」的必薅条目，普通情报见下方全部列表。</div>') +
    mustPicks.map((d) =>
    '<article class="' + dealCardClass("top-deal", d) + '">' +
    dealAuthor(d) + '<div class="deal-title"><a href="' + esc(d.url) + '" target="_blank" rel="noopener">' + esc(dealTitleText(d)) + "</a></div>" +
    '<div class="deal-meta">' + dealBadges(d) + "</div>" + dealJoinWayLine(d) + dealCountdown(d) + dealFold(d) +
    '<div class="deal-sub">' + dealSub(d) + "</div>" + woolDidBtn(d) + "</article>"
  ).join("") || '<div class="deals-empty">' + (dealRegion === "海外"
    ? "海外当前无新鲜空投/活动条目，官方公告与 X 线索源正常扫描中；有新活动会第一时间进流。"
    : dealRegion === "国内" ? "国内当前无新鲜好价条目，公开源正常扫描中，稍后再来看看。"
    : "暂无情报，数据源扫描中，稍后刷新。") + "</div>";

  const expiring = deals.filter((d) => d.expiresAt && d.expiresAt > Date.now())
    .sort((a, b) => a.expiresAt - b.expiresAt).slice(0, 6);
  $("expiringWrap").hidden = !expiring.length;
  $("expiringList").innerHTML = expiring.map((d) =>
    '<article class="' + dealCardClass("expiring-item", d) + '">' +
    '<span class="deal-title"><a href="' + esc(d.url) + '" target="_blank" rel="noopener">' + esc(dealTitleText(d)) + "</a></span>" +
    woolDidBtn(d) + dealCountdown(d) + "</article>"
  ).join("");

  const catCounts = {};
  deals.forEach((d) => { const g = dealGroup(d); catCounts[g] = (catCounts[g] || 0) + 1; });
  $("dealCats").innerHTML = ["全部", ...DEAL_CATS].map((c) => {
    const n = c === "全部" ? deals.length : (catCounts[c] || 0);
    return '<button class="chip' + (c === dealCat ? " active" : "") + (n === 0 ? " chip-dim" : "") +
      '" data-cat="' + esc(c) + '">' + esc(c) + " " + n + "</button>";
  }).join("");
  document.querySelectorAll("#dealCats .chip").forEach((el) =>
    el.addEventListener("click", () => { dealCat = el.dataset.cat; dealShown = 30; renderDeals(); })
  );

  const srcState2 = srcState;
  if ($("dealSourcesSummary")) $("dealSourcesSummary").textContent =
    "数据源状态：" + okCount + " 正常" + (emptyCount ? " · " + emptyCount + " 零命中" : "") +
    (filteredCount ? " · " + filteredCount + " 源已过滤不进流" : "") +
    (failSrc.length ? " · " + failSrc.length + " 失败（点开看原因/重试）" : "（点开看）");
  /* 数据状态只留一行，失败明细点开看（不再自动展开占屏） */
  $("dealSources").innerHTML =
    '<details class="fold p1-official-fold"><summary>官方渠道指引（外链跳转）</summary><div class="fold-body">' +
    officialChannelsHtml("deals") + "</div></details>" +
    '<p class="source-legend"><span class="source-ok">● 正常出条</span> <span class="source-empty">○ 零命中（源通，无新鲜活动）</span> <span class="source-filtered">◌ 已过滤不进流（游戏/币圈类不推）</span> <span class="source-bad">✕ 失败（限流/被拦/超时）</span></p>' +
    hubStatusLineHtml() +
    dealsData.sources.map((s) => {
      const st = srcState2(s);
      const right = st === "filtered"
        ? '<span class="source-filtered">◌ 已过滤不进流' + (s.note ? "（" + esc(s.note) + "）" : "") + "</span>"
        : st === "ok"
        ? '<span class="source-ok">● 正常 · ' + s.count + " 条" + (s.note ? "（" + esc(s.note) + "）" : "") + "</span>"
        : st === "empty"
        ? '<span class="source-empty">○ 零命中 · 源通但无新鲜活动' + (s.note ? "（" + esc(s.note) + "）" : "") + "</span>"
        : '<span class="source-bad">✕ 失败' + (s.error ? "：" + esc(s.error) : "") + '</span>' +
          '<button type="button" class="source-retry" data-retry-source="' + esc(s.key || "") + '">重试</button>';
      return '<div class="source-row src-' + st + '"><span class="source-name">' + esc(s.name) + "</span>" +
        '<span class="source-state">' + right + "</span></div>";
    }).join("") +
    '<p style="margin-top:12px">银行、外卖等定向券多在 APP 内发放，公开渠道抓不到；淘宝/京东/拼多多/美团联盟 API 需站长申请密钥后接入。</p>';
  document.querySelectorAll("[data-retry-source]").forEach((btn) =>
    btn.addEventListener("click", () => { btn.disabled = true; btn.textContent = "重试中…"; fetchDeals(true); }));

  renderDealList();

  // 首页今日必薅
  const home = topPicks(allDeals, 3);
  if (home.length) {
    $("homeDeals").hidden = false;
    /* 三条「如何做」合并成区块顶部一句（去重），卡内不再重复 */
    const howEl = $("homeDealsHow");
    if (howEl) {
      const ways = [...new Set(home.map((d) => (d.joinWay || "").trim()).filter(Boolean))];
      howEl.hidden = !ways.length;
      howEl.textContent = ways.length ? "如何做：" + ways.join("；") : "";
    }
    $("homeDealsList").innerHTML = home.map((d) =>
      '<article class="' + dealCardClass("top-deal", d) + '">' +
      dealAuthor(d) + '<div class="deal-title"><a href="' + esc(d.url) + '" target="_blank" rel="noopener">' + esc(dealTitleText(d)) + "</a></div>" +
      '<div class="deal-meta">' + dealBadges(d) + "</div>" + dealCountdown(d) + dealFold(d) +
      '<div class="deal-sub">' + dealSub(d) + "</div>" + woolDidBtn(d) + "</article>"
    ).join("");
  }
}
function filteredDeals() {
  const q = $("dealSearch").value.trim().toLowerCase();
  let list = dealsData.deals.filter((d) => {
    if (dealRegion !== "全部" && dealRegionOf(d) !== dealRegion) return false;
    if (dealCat !== "全部" && dealGroup(d) !== dealCat) return false;
    if ($("dealFreeOnly").checked && !d.free) return false;
    if ($("dealTodayOnly").checked && !isTodayDeadline(d.expiresAt)) return false;
    if (q && !(d.title + d.platform + d.category + d.source + (d.summary || "")).toLowerCase().includes(q)) return false;
    return true;
  });
  const sort = $("dealSort").value;
  // 官方提权:tier 为第一序,所选排序只在同档内生效
  if (sort === "new") list.sort(dealSortTierTime);
  else if (sort === "hot") list.sort((a, b) => dealTierRank(b) - dealTierRank(a) ||
    (b.hot || 0) - (a.hot || 0) || (b.publishedAt || 0) - (a.publishedAt || 0));
  else list.sort(dealSortTierTime);
  return list;
}
function renderDealList() {
  const list = filteredDeals();
  $("dealsCount").textContent = "筛选后 " + list.length + " 条";
  const q = $("dealSearch").value.trim();
  const emptyMsg = q ? "没有搜到「" + esc(q) + "」相关情报，换个关键词或清除筛选试试。"
    : dealCat !== "全部" ? (DEAL_CAT_EMPTY[dealCat] || ((dealRegion === "全部" ? "" : dealRegion + "羊毛") + "「" + esc(dealCat) + "」当前无新鲜条目，源正常扫描中，有新活动会进流。"))
    : dealRegion === "海外" ? "海外当前无新鲜空投/活动条目，官方公告与 X 线索源正常扫描中。"
    : dealRegion === "国内" ? "国内当前无新鲜好价条目，公开源正常扫描中，稍后再来。"
    : "当前无符合条件的情报，清除筛选或稍后刷新看看。";
  $("dealList").innerHTML = list.slice(0, dealShown).map((d) =>
    '<article class="' + dealCardClass("deal", d) + '">' +
    (d.image ? '<img class="deal-thumb" src="' + esc(d.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : "") +
    '<div class="deal-body">' + dealAuthor(d) + '<div class="deal-title"><a href="' + esc(d.url) + '" target="_blank" rel="noopener">' +
    esc(dealTitleText(d)) + "</a></div>" +
    '<div class="deal-meta">' + dealBadges(d) + "</div>" + dealJoinWayLine(d) + dealCountdown(d) + dealFold(d) +
    '<div class="deal-sub">' + dealSub(d) + "</div></div>" +
    woolDidBtn(d) +
    '<a class="deal-go" href="' + esc(d.url) + '" target="_blank" rel="noopener">去看看 →</a></article>'
  ).join("") || '<div class="deals-empty">' + emptyMsg +
    ' <button type="button" class="source-retry" id="dealClearFilters">清除筛选</button></div>';
  const clr = $("dealClearFilters");
  if (clr) clr.addEventListener("click", () => {
    $("dealSearch").value = ""; $("dealFreeOnly").checked = false; $("dealTodayOnly").checked = false;
    dealCat = "全部"; dealShown = 30; renderDeals();
  });
  $("dealsMore").hidden = list.length <= dealShown;
}
function hubStatusLineHtml() {
  if (hubStatusError) {
    return '<p class="source-bad">信息调度层（落库）：未就绪——' + esc(hubStatusError) +
      "。公开流不受影响，落库恢复后这里会显示最近一轮源状态。</p>";
  }
  if (!hubStatusData) return '<p>信息调度层（落库）：状态加载中…</p>';
  const c = hubStatusData.counts || {};
  const failed = hubStatusData.failedSources || [];
  const last = hubStatusData.lastRunAt
    ? new Date(Date.parse(hubStatusData.lastRunAt) + 8 * 3600 * 1000).toISOString().slice(5, 16).replace("T", " ")
    : "尚无落库记录";
  return "<p>信息调度层（落库）：进行中 " + (c.active || 0) + " · 48小时内截止 " + (c.expiring || 0) +
    " · 已过期 " + (c.expired || 0) + " · 待确认 " + (c.needs_review || 0) +
    " · 最近落库（北京时间）" + esc(last) +
    (failed.length
      ? ' · <span class="source-bad">最近一轮失败源：' +
        failed.map((x) => esc(x.name) + "（" + esc(x.error || "抓取失败") + "）").join("、") + "</span>"
      : " · 最近一轮无失败源") + "</p>";
}
async function fetchHubStatus() {
  try {
    const res = await fetch("/api/hub-status");
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || ("HTTP " + res.status));
    hubStatusData = data; hubStatusError = "";
  } catch (e) {
    hubStatusData = null;
    hubStatusError = String(e && e.message || e).slice(0, 120);
  }
  if (dealsData) renderDeals();
}
async function fetchDeals(fresh) {
  if (!dealsData) { $("dealsStatus").textContent = "情报加载中…正在扫描公开数据源"; $("dealsStatus").classList.remove("err"); }
  try {
    const res = await fetch("/api/deals" + (fresh ? "?fresh=1" : ""));
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    if (!data.ok || !data.deals || !data.deals.length) throw new Error("empty");
    dealsData = data;
    if (fresh) woolScanFallbackDone = false;
    renderDeals();
    fetchHubStatus();
    woolBrowserScanFallback();
  } catch (e) {
    if (!dealsData) {
      $("dealsStatus").innerHTML = "情报接口暂时连不上，不会用假数据填充。" +
        ' <button type="button" class="source-retry" id="dealsRetryBtn">重新加载</button>';
      $("dealsStatus").classList.add("err");
      const rb = $("dealsRetryBtn");
      if (rb) rb.addEventListener("click", () => fetchDeals(true));
    }
  }
}

/* 海外新项目扫描兜底:服务端出口被 DexScreener/GeckoTerminal 限流(429)时,
   浏览器直连公开 API 补进海外流(两家均 CORS 开放);服务端正常则不重复抓。
   只做进流提醒+高风险标注,不喊单不承诺收益。 */
let woolScanFallbackDone = false;
async function woolBrowserScanFallback() {
  if (woolScanFallbackDone || !dealsData) return;
  const bad = (key) => { const s = dealsData.sources.find((x) => x.key === key); return s && (s.state ? s.state === "failed" : s.status !== "正常"); };
  if (!bad("dex-new") && !bad("gecko-new")) return;
  woolScanFallbackDone = true;
  const added = [];
  const fmtUsd = (v) => { const n = Number(v); if (!Number.isFinite(n) || n <= 0) return "";
    return n >= 1e6 ? "$" + (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? "$" + (n / 1e3).toFixed(1) + "K" : "$" + n.toFixed(0); };
  const base = { region: "海外", category: "新项目扫描", platform: "", priceText: "", priceValue: null,
    discountText: "", threshold: "", expiresAt: null, free: false, hot: 0, sourceCount: 1,
    joinWay: "观察/去交易(高风险)", statusText: "新池进流·高风险",
    note: "浏览器直连补流 · 新池风险高,不构成投资建议", score: 40,
    sourceTier: "aggregator", risk: "high", promo: false, tags: [],
    verifyStatus: "待核实", verifyBasis: "新项目扫描·以官方为准",
    trustLevel: 3, trustBasis: ["三级·单源线索:浏览器直连扫描"], priceCompareNote: "" };
  if (bad("dex-new")) {
    try {
      const profiles = await (await fetch("https://api.dexscreener.com/token-profiles/latest/v1")).json();
      const byChain = {};
      (Array.isArray(profiles) ? profiles : []).forEach((x) => {
        if (!["solana", "bsc", "base", "ethereum"].includes(x.chainId) || !x.tokenAddress) return;
        (byChain[x.chainId] = byChain[x.chainId] || []).push(x.tokenAddress);
      });
      for (const chain of Object.keys(byChain)) {
        const addrs = [...new Set(byChain[chain])].slice(0, 10);
        const pairs = await (await fetch("https://api.dexscreener.com/tokens/v1/" + chain + "/" + addrs.join(","))).json().catch(() => []);
        const best = {};
        (Array.isArray(pairs) ? pairs : []).forEach((pp) => {
          if (!pp.baseToken || !pp.baseToken.address) return;
          const cur = best[pp.baseToken.address];
          if (!cur || ((pp.liquidity && pp.liquidity.usd) || 0) > ((cur.liquidity && cur.liquidity.usd) || 0)) best[pp.baseToken.address] = pp;
        });
        Object.values(best).forEach((pp) => added.push({ ...base,
          title: "新项目扫描：" + (pp.baseToken.symbol || "?") + "（" + chain + "）",
          url: pp.url || "https://dexscreener.com/" + chain + "/" + pp.baseToken.address,
          source: "DexScreener 最新代币资料(浏览器直连)", platform: "DexScreener",
          publishedAt: pp.pairCreatedAt || null, chain, contract: pp.baseToken.address,
          summary: "流动性 " + (fmtUsd(pp.liquidity && pp.liquidity.usd) || "未知") +
            " · 合约 " + pp.baseToken.address.slice(0, 6) + "…" + pp.baseToken.address.slice(-4),
          image: (pp.info && pp.info.imageUrl) || "" }));
      }
      const src = dealsData.sources.find((x) => x.key === "dex-new");
      if (src && added.length) { src.status = "正常"; src.state = "ok"; src.count = added.length; src.error = ""; src.note = "服务端被限流,浏览器直连补流"; }
    } catch (e) { /* 直连也失败则保持失败状态如实展示 */ }
  }
  if (bad("gecko-new")) {
    try {
      const d = await (await fetch("https://api.geckoterminal.com/api/v2/networks/new_pools?page=1")).json();
      let n = 0;
      (d.data || []).forEach((pp) => {
        const a = pp.attributes || {}; const liq = Number(a.reserve_in_usd);
        if (n >= 8 || !a.name || !Number.isFinite(liq) || liq < 10000) return;
        n++;
        const net = String(pp.id || "").split("_")[0] || "";
        added.push({ ...base, title: "新项目扫描：" + a.name + "（" + net + "·新池）",
          url: "https://www.geckoterminal.com/" + net + "/pools/" + (a.address || ""),
          source: "GeckoTerminal 新池(浏览器直连)", platform: "GeckoTerminal",
          publishedAt: a.pool_created_at ? Date.parse(a.pool_created_at) : null,
          chain: net, contract: a.address || "",
          summary: "流动性 " + fmtUsd(liq), image: "" });
      });
      const src = dealsData.sources.find((x) => x.key === "gecko-new");
      if (src && n) { src.status = "正常"; src.state = "ok"; src.count = n; src.error = ""; src.note = "服务端被限流,浏览器直连补流"; }
    } catch (e) { /* 同上 */ }
  }
  if (added.length) {
    const have = new Set(dealsData.deals.map((d) => d.contract).filter(Boolean));
    dealsData.deals = dealsData.deals.concat(added.filter((d) => !have.has(d.contract)));
    renderDeals();
  }
}
["dealSearch", "dealFreeOnly", "dealTodayOnly", "dealSort"].forEach((id) =>
  $(id).addEventListener("input", () => { dealShown = 30; if (dealsData) renderDealList(); })
);
$("dealsMore").addEventListener("click", () => { dealShown += 30; renderDealList(); });

/* ---------- 自动化：内容激励 UGC（币安广场手动发布子集） ---------- */
const SQ_KEY = "actnow_sq_key", SQ_CFG = "actnow_sq_config", SQ_REC = "actnow_sq_records";
const SQ_COOL = "actnow_sq_cooldown", SQ_OI = "actnow_sq_oi_snapshot", SQ_QUEUE = "actnow_sq_queue";
let sqDraftList = []; // {kind:'trigger'|'floor', title, why, score, text}
let sqScanTimer = null;

function sqCfgIds() { return ["sqCoins","sqStyle","sqCount","sqTh15","sqTh60","sqThFunding","sqScanMin"]; }
function sqLoadCfg() {
  try {
    const c = JSON.parse(localStorage.getItem(SQ_CFG) || "{}");
    if (c.coins) $("sqCoins").value = c.coins;
    if (c.style) $("sqStyle").value = c.style;
    if (c.count != null) $("sqCount").value = (c.count == 3 ? 5 : c.count); // 2026-12-20 每日目标改5篇，旧默认3自动升级
    if (c.th15) $("sqTh15").value = c.th15;
    if (c.th60) $("sqTh60").value = c.th60;
    if (c.thFunding) $("sqThFunding").value = c.thFunding;
    if (c.scanMin) $("sqScanMin").value = c.scanMin;
  } catch (e) {}
  sqLoadQueue(); sqKeyStatus(); sqRenderRecords(); sqFloorStatus(); sqRenderDrafts(); sqStartAutoScan();
}
function sqSaveCfg() {
  localStorage.setItem(SQ_CFG, JSON.stringify({
    coins: $("sqCoins").value, style: $("sqStyle").value, count: $("sqCount").value,
    th15: $("sqTh15").value, th60: $("sqTh60").value,
    thFunding: $("sqThFunding").value, scanMin: $("sqScanMin").value,
  }));
  sqFloorStatus(); sqStartAutoScan();
}
function sqKeyStatus() {
  const k = localStorage.getItem(SQ_KEY) || "";
  $("sqKeyStatus").textContent = k
    ? "已保存 Key（" + k.slice(0, 4) + "…" + k.slice(-4) + "），只存本机浏览器。"
    : "尚未保存 Key。去币安广场创作者中心生成后粘贴到上面。";
}
$("sqKeySave").addEventListener("click", () => {
  const k = $("sqKey").value.trim();
  if (!k) { $("sqKeyStatus").textContent = "先粘贴 Key 再保存。"; return; }
  localStorage.setItem(SQ_KEY, k); $("sqKey").value = ""; sqKeyStatus();
});
$("sqKeyClear").addEventListener("click", () => { localStorage.removeItem(SQ_KEY); sqKeyStatus(); });
sqCfgIds().forEach((id) => $(id).addEventListener("input", sqSaveCfg));

// 子集页签
$("tabApi").addEventListener("click", () => sqTab(true));
$("tabManual").addEventListener("click", () => sqTab(false));
function sqTab(api) {
  $("tabApi").classList.toggle("active", api);
  $("tabManual").classList.toggle("active", !api);
  $("subApi").hidden = !api; $("subManual").hidden = api;
  $("subApi").style.display = api ? "" : "none";
  $("subManual").style.display = api ? "none" : "";
}

// AI 手发帖内部平台子集：B站 / X / 后续 IP，各平台规则互不混用
document.querySelectorAll("[data-manual-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const key = btn.getAttribute("data-manual-tab");
    document.querySelectorAll("[data-manual-tab]").forEach((b) =>
      b.classList.toggle("active", b === btn));
    document.querySelectorAll("[data-manual-panel]").forEach((panel) => {
      panel.hidden = panel.getAttribute("data-manual-panel") !== key;
    });
  });
});

function sqRecords() {
  try { return JSON.parse(localStorage.getItem(SQ_REC) || "[]"); } catch (e) { return []; }
}
function sqTodayCount() {
  // 保底进度只计手动发布（API 发帖不计佣金，客服确认）
  const today = bjDateStr(Date.now());
  return sqRecords().filter((r) => (r.time || "").startsWith(today) && r.method === "手动").length;
}
function sqTodayAllCount() {
  const today = bjDateStr(Date.now());
  return sqRecords().filter((r) => (r.time || "").startsWith(today)).length;
}
function sqFloor() { return Math.max(0, Math.min(100, parseInt($("sqCount").value, 10) || 0)); }
function sqFloorStatus() {
  const done = sqTodayCount(), floor = sqFloor();
  $("sqFloorStatus").textContent = "今日手动已发 " + done + " / 保底 " + floor +
    (done >= floor ? "（保底已达，触发帖照发不限量）" : "（还差 " + (floor - done) + " 帖保底）") +
    " · 官方上限 100 帖/天";
}
function sqAddRecord(rec) {
  const list = sqRecords(); list.unshift(rec);
  localStorage.setItem(SQ_REC, JSON.stringify(list.slice(0, 300)));
  sqRenderRecords(); sqFloorStatus();
}
function sqRenderRecords() {
  const list = sqRecords();
  if (!list.length) { $("sqRecords").innerHTML = '<p class="source-line">还没有发布记录。</p>'; return; }
  $("sqRecords").innerHTML = list.map((r) =>
    '<div class="record-row"><div class="record-main"><strong>' + esc(r.time) + "</strong>" +
    '<span class="record-dir ' + (r.method === "API" ? "up" : "skip") + '">' + esc(r.method) + "发布" +
    (r.kind === "trigger" ? " · 触发帖" : r.kind === "floor" ? " · 保底帖" : "") + "</span></div>" +
    '<div class="record-sub">' + esc(r.preview) + "</div>" +
    '<div class="record-result">' + (r.url
      ? '<a href="' + esc(r.url) + '" target="_blank" rel="noopener" style="color:var(--accent2)">看帖子 →</a>'
      : "手动发，无链接") + "</div></div>"
  ).join("");
}

// 冷却去重：新闻按事件指纹 72 小时（同事件换标题/换源不重复入队），非新闻同币种同类型 2 小时
function sqCooldown() {
  try { return JSON.parse(localStorage.getItem(SQ_COOL) || "{}"); } catch (e) { return {}; }
}
function sqMarkCooldown(key) {
  const c = sqCooldown(); c[key] = Date.now();
  localStorage.setItem(SQ_COOL, JSON.stringify(c));
}
function sqInCooldown(key) {
  const t = sqCooldown()[key];
  const ttl = String(key).startsWith("newsfp:") ? 72 * 3600e3 : 2 * 3600e3;
  return t && Date.now() - t < ttl;
}


// 标签封顶（2026-12-20 用户规则）：币对标签最多 3 个（币安官方上限），
// 币对 + 话题标签总数最多 4 个；正文里重复出现的 $BTC 等也计入，
// 同一币种只保留最相关的一次（主币优先），其余降为普通币名；超额话题标签直接截断。
function sqCapPostTags(text, primaryCoin) {
  const src = String(text || "");
  const re = /(^|[\s，。；：、（(【\[])(\$[A-Za-z][A-Za-z0-9]{1,14}|#[^\s#，。；：、,.!?！？;:)）】\]]+)/g;
  const hits = [];
  let m;
  while ((m = re.exec(src))) hits.push({ start: m.index, prefix: m[1], token: m[2] });
  if (!hits.length) return src;
  const primary = primaryCoin ? "$" + String(primaryCoin).toUpperCase() : "";
  const firstCoins = [], seenCoins = new Set();
  for (const h of hits) {
    if (!h.token.startsWith("$")) continue;
    const key = h.token.toUpperCase();
    if (!seenCoins.has(key)) { seenCoins.add(key); firstCoins.push(h); }
  }
  // $BTC 必带优先保留，再选题币 cashtag；cashtag 最多 2 个、总标签≤4
  const orderedCoins = [
    ...firstCoins.filter((h) => h.token.toUpperCase() === "$BTC"),
    ...firstCoins.filter((h) => h.token.toUpperCase() === primary && primary !== "$BTC"),
    ...firstCoins.filter((h) => h.token.toUpperCase() !== "$BTC" && h.token.toUpperCase() !== primary),
  ];
  const keep = new Set(orderedCoins.slice(0, 2));
  let topicBudget = Math.max(0, 4 - keep.size);
  const seenTopics = new Set();
  const orderedHits = [...hits.filter((h) => h.token === "#蒸蚌看盘"), ...hits.filter((h) => h.token !== "#蒸蚌看盘")];
  for (const h of orderedHits) {
    if (!h.token.startsWith("#") || topicBudget <= 0) continue;
    const key = h.token.toLowerCase();
    if (seenTopics.has(key)) continue;
    seenTopics.add(key); keep.add(h); topicBudget--;
  }
  let out = src;
  for (const h of [...hits].reverse()) {
    if (keep.has(h)) continue;
    const replacement = h.token.startsWith("$")
      ? h.prefix + h.token.slice(1)
      : (/^\s+$/.test(h.prefix) ? "" : h.prefix);
    out = out.slice(0, h.start) + replacement + out.slice(h.start + h.prefix.length + h.token.length);
  }
  return out.replace(/[ \t]{2,}/g, " ").replace(/[ \t]+([，。；：！？])/g, "$1").trim();
}

function sqLoadQueue() {
  try { sqDraftList = JSON.parse(localStorage.getItem(SQ_QUEUE) || "[]"); } catch (e) { sqDraftList = []; }
  if (!Array.isArray(sqDraftList)) sqDraftList = [];
  // 旧队列也执行标签封顶：币对≤3、总标签≤4
  sqDraftList = sqDraftList.map((d) => ({ ...d, text: sqCapPostTags(d.text, d.card && d.card.coin) }));
}
function sqSaveQueue() {
  localStorage.setItem(SQ_QUEUE, JSON.stringify(sqDraftList.slice(0, 100)));
  sqQueueBadge();
}
function sqQueueBadge() {
  const n = sqDraftList.length;
  $("sqQueueBadge").textContent = n;
  $("sqQueueStatus").textContent = n
    ? "队列里有 " + n + " 条待发布。点「复制帖子」，去币安广场粘贴手动发布，再回来点「标记已手动发布」。"
    : "队列为空。触发扫描和保底生成的草稿会进入这里，复制后去币安广场手动发布。";
}
function sqQueueAlert(msg) {
  const el = $("sqQueueAlert");
  el.textContent = msg; el.hidden = !msg;
}
function sqCardUrl(d) {
  if (!d || !d.card || !d.card.headline) return "";
  const q = new URLSearchParams();
  for (const k of ["coin","headline","event","impact","action","stance","px","chg24","funding","bias","mood","track"])
    if (d.card[k] !== "" && d.card[k] != null) q.set(k, String(d.card[k]));
  return "/api/post-card?" + q.toString();
}
async function sqDownloadCard(i) {
  const d = sqDraftList[i]; const url = sqCardUrl(d); if (!url) return;
  const st = $("sqDraftStatus" + i);
  try {
    const r = await fetch(url); if (!r.ok) throw new Error("HTTP " + r.status);
    const blob = await r.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "actnow-观点卡.png";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    if (st) st.textContent = "配图已下载（手机上若没反应，长按上方预览图保存）。";
  } catch (e) { window.open(url, "_blank"); if (st) st.textContent = "已打开配图，长按保存。"; }
}
function sqRenderDrafts() {
  sqSaveQueue();
  $("sqDraftsWrap").hidden = !sqDraftList.length;
  $("sqDrafts").innerHTML = sqDraftList.map((d, i) =>
    '<div class="panel sq-draft"><label class="label">' +
    (d.kind === "trigger" ? "⚡ P" + (d.priority || 2) + " 触发帖" + (d.score ? " · 强度 " + Math.round(d.score) : "") : "数据补足帖") +
    (d.title ? " · " + esc(d.title) : "") + "</label>" +
    (d.why ? '<p class="source-line">为什么影响行情：' + esc(d.why) + "</p>" : "") +
    (sqCardUrl(d) ? '<img src="' + esc(sqCardUrl(d)) + '" alt="观点卡配图预览" style="width:100%;border-radius:12px;margin:6px 0" loading="lazy" />' : "") +
    '<textarea class="auto-textarea" id="sqDraft' + i + '" rows="4">' + esc(d.text) + "</textarea>" +
    '<div class="auto-draft-btns">' +
    '<button class="btn btn-primary auto-btn" type="button" data-sq-copy="' + i + '">复制帖子</button>' +
    '<button class="btn btn-ghost auto-btn" type="button" data-sq-mark="' + i + '">标记已手动发布</button>' +
    (sqCardUrl(d) ? '<button class="btn btn-ghost auto-btn" type="button" data-sq-card="' + i + '">下载配图</button>' : "") +
    '</div>' +
    '<details class="sq-api-fold"><summary>API 发布（不计佣金，客服确认）</summary>' +
    '<button class="btn btn-ghost auto-btn sq-api-btn" type="button" data-sq-publish="' + i + '">仍用 API 发布（不计佣金）</button></details>' +
    '<p class="source-line" id="sqDraftStatus' + i + '"></p></div>'
  ).join("");
  document.querySelectorAll("[data-sq-publish]").forEach((b) =>
    b.addEventListener("click", () => sqPublish(parseInt(b.dataset.sqPublish, 10))));
  document.querySelectorAll("[data-sq-copy]").forEach((b) =>
    b.addEventListener("click", () => sqCopy(parseInt(b.dataset.sqCopy, 10))));
  document.querySelectorAll("[data-sq-card]").forEach((b) =>
    b.addEventListener("click", () => sqDownloadCard(parseInt(b.dataset.sqCard, 10))));
  document.querySelectorAll("[data-sq-mark]").forEach((b) =>
    b.addEventListener("click", () => sqMarkManual(parseInt(b.dataset.sqMark, 10))));
  document.querySelectorAll(".auto-textarea").forEach((ta, i) =>
    ta.addEventListener("input", () => { if (sqDraftList[i]) { sqDraftList[i].text = ta.value; sqSaveQueue(); } }));
}

async function sqScan(auto) {
  sqSaveCfg();
  const coins = $("sqCoins").value.split(/[,，\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
  const status = $("sqGenStatus");
  if (!auto) status.textContent = "正在扫描价格异动、费率拥挤、新闻与链上…";
  let j;
  try {
    const qs = new URLSearchParams({
      src: "site", coins: coins.join(","), th15: $("sqTh15").value, th60: $("sqTh60").value,
      thFundingApr: $("sqThFunding").value,
    });
    const res = await fetch("/api/market-scan?" + qs.toString());
    j = await res.json();
    if (!j.ok) throw new Error(j.message || "扫描接口异常");
  } catch (e) {
    status.textContent = "扫描失败：数据源暂时不可用，稍后重试。不会用假数据填充。";
    return;
  }
  // 未平仓量变化：与本地快照比（间隔≥30分钟才算）
  const oiTriggers = [];
  try {
    const prev = JSON.parse(localStorage.getItem(SQ_OI) || "null");
    const now = Date.now();
    if (prev && now - prev.ts >= 30 * 60e3 && j.metrics) {
      for (const coin of Object.keys(j.metrics)) {
        const before = prev.oi && prev.oi[coin], after = j.metrics[coin].oi;
        if (before && after) {
          const chg = (after / before - 1) * 100;
          if (Math.abs(chg) >= 5) oiTriggers.push({
            type: "oi_change", coin, score: 70,
            title: coin + " 未平仓量" + (chg > 0 ? "大增 " : "大减 ") + chg.toFixed(1) + "%",
            why: chg > 0 ? "持仓大增说明新资金进场押方向，配合价格方向看是哪边在加仓；仓位越挤，反向清算越猛。"
                         : "持仓大减说明资金在撤退/被清算，趋势动能减弱，防急跌急涨后的反抽。",
            draft: "$" + coin + " 未平仓量" + (chg > 0 ? "大增 " : "大减 ") + Math.abs(chg).toFixed(1) +
              "%，现价 $" + fmtUSD(j.metrics[coin].px) + "，资金费率年化 " + j.metrics[coin].fundingApr.toFixed(0) + "%。" +
              "\n\n" + (chg > 0 ? "新钱在进场押方向，持仓越挤，反向一动清算越猛。配合价格方向看是哪边在加仓，别只看持仓就下单。"
                       : "资金在撤退或被清算，趋势动能减弱。这种时候最容易出反抽，追单先想好失效位。") +
              "\n\n观察点：持仓继续堆还是开始回落，费率有没有过热。\n\n个人盯盘记录，非投资建议。 $" + coin + " #加密货币 #合约",
          });
        }
      }
    }
    if (!prev || now - prev.ts >= 30 * 60e3) {
      const oi = {};
      if (j.metrics) for (const c of Object.keys(j.metrics)) oi[c] = j.metrics[c].oi;
      localStorage.setItem(SQ_OI, JSON.stringify({ ts: now, oi }));
    }
  } catch (e) {}

  const all = [...(j.triggers || []), ...oiTriggers].sort((a, b) => (a.priority || 2) - (b.priority || 2) || b.score - a.score);
  const fresh = [], cooled = [];
  for (const t of all) {
    const key = (t.type === "news" || t.type === "celeb")
      ? "newsfp:" + ((t.dedup && t.dedup.fp) || (t.title || "").slice(0, 40))
      : t.coin + ":" + t.type;
    if (sqInCooldown(key)) { cooled.push(t); continue; }
    fresh.push({ ...t, coolKey: key });
  }
  const newDrafts = fresh.map((t) => {
    const m = (j.metrics && j.metrics[t.coin]) || {};
    return { kind: "trigger", title: t.title, why: t.why, score: t.score, priority: t.priority || 2, text: sqCapPostTags(t.draft, t.coin), coolKey: t.coolKey,
      card: t.card ? { coin: t.coin, ...t.card, px: m.px ?? "", chg24: m.chg24 ?? "", funding: m.fundingApr ?? "", bias: m.bias72 ?? "" } : null };
  });
  // 新触发进入待发布队列置顶，已有队列保留；同 coolKey/同文案不重复入队
  const seen = new Set(sqDraftList.map((d) => d.coolKey || d.text));
  const added = newDrafts.filter((d) => !seen.has(d.coolKey || d.text));
  sqDraftList = [...added, ...sqDraftList];
  sqRenderDrafts();
  if (added.length) sqQueueAlert("⚡ 有 " + added.length + " 条新草稿进入待发布队列，请复制后去币安广场手动发布。");
  $("sqSources").innerHTML = (j.sources || []).map((s) =>
    '<p class="source-line">' + (s.ok ? "✓ " : "✗ ") + esc(s.name) + "：" + esc(s.note || "") + "</p>").join("");
  const need = Math.max(0, sqFloor() - sqTodayCount());
  const ps = j.pushState || {};
  const pushLine = ps.lastDispatchedAt
    ? "最近推送下发 " + bjTime(new Date(ps.lastDispatchedAt).getTime()) +
      (ps.lastTitle ? "《" + ps.lastTitle.slice(0, 40) + "》" : "") + "（以手机 WxPusher 为准，本队列只是候选备份）。"
    : "尚无推送下发记录（本队列只是候选备份，推送以手机 WxPusher 为准）。";
  status.textContent = pushLine + "扫描完成（" + bjTime(Date.now()) + "）：新触发 " + fresh.length + " 条" +
    (cooled.length ? "，冷却中跳过 " + cooled.length + " 条" : "") +
    "。今日手动已发 " + sqTodayCount() + "/保底 " + sqFloor() +
    (!fresh.length && need > 0 ? "。无触发且未达保底，可点「生成保底帖」补 " + need + " 条。" : "。") +
    "草稿在待发布队列，复制后手动发布，不会自动发。";
  if (auto && fresh.length) status.textContent = "⚡ 自动扫描发现新触发 " + fresh.length + " 条，已进入待发布队列待手动发布。" + status.textContent;
}
$("sqScan").addEventListener("click", () => sqScan(false));
function sqStartAutoScan() {
  if (sqScanTimer) clearInterval(sqScanTimer);
  const min = Math.max(1, parseInt($("sqScanMin").value, 10) || 5);
  sqScanTimer = setInterval(() => {
    if (!document.hidden && !$("page-automation").hidden && !$("subApi").hidden) sqScan(true);
  }, min * 60e3);
}

async function sqFetchMarket(coins) {
  const res = await fetch("https://api.hyperliquid.xyz/info", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "metaAndAssetCtxs" }),
  });
  if (!res.ok) throw new Error("Hyperliquid HTTP " + res.status);
  const data = await res.json();
  const universe = data[0].universe, ctxs = data[1];
  const out = {};
  coins.forEach((c) => {
    const i = universe.findIndex((u) => u.name === c);
    if (i >= 0 && ctxs[i]) {
      const px = parseFloat(ctxs[i].markPx), prev = parseFloat(ctxs[i].prevDayPx);
      out[c] = { px, chg24: prev ? (px / prev - 1) * 100 : null,
                 funding: parseFloat(ctxs[i].funding) * 100 };
    }
  });
  if (!Object.keys(out).length) throw new Error("关注币种在 Hyperliquid 查不到行情");
  return out;
}
function sqMarketPost(coin, m, idx) {
  const dir = m.chg24 >= 0 ? "涨" : "跌";
  const apr = m.funding * 24 * 365;
  const heads = [
    "$" + coin + " 今日盯盘：现价 $" + fmtUSD(m.px) + "，24小时" + dir + " " + Math.abs(m.chg24).toFixed(2) + "%，资金费率年化约 " + apr.toFixed(0) + "%。",
    "没大动静也记录一下：$" + coin + " 现价 $" + fmtUSD(m.px) + "，24小时 " + fmtPct(m.chg24, 2) + "，费率年化约 " + apr.toFixed(0) + "%。",
    "$" + coin + " 盘面速记：$" + fmtUSD(m.px) + "，24小时" + dir + " " + Math.abs(m.chg24).toFixed(2) + "%。",
  ];
  const mids = [
    apr > 50 ? "多头偏挤，追高等于给空头付费，回落时止损容易踩踏。" : apr < -50 ? "空头偏挤，反弹时回补会放大涨幅，追空要小心轧空。" : "费率不极端，拥挤度中性，盘面还没到情绪过热的时候。",
    "没触发的时候少动手。合约赚钱靠的是关键位和仓位，不是天天满仓找刺激。",
    "先看量能和费率再决定，价格没走到关键位之前，耐心比手速重要。",
  ];
  const tails = [
    "等异动或关键位确认再动手。个人记录，非投资建议。 $" + coin + " #加密货币 #合约",
    "你怎么看这个位置？个人盯盘，非投资建议，DYOR。 $" + coin + " #加密货币",
    "做好止损，仓位自己管。非投资建议。 $" + coin + " #合约 #加密货币",
  ];
  return sqCapPostTags(heads[idx % heads.length] + "\n\n" + mids[idx % mids.length] + "\n\n" + tails[idx % tails.length], coin);
}
function sqDealPost(d, coins) {
  const tag = coins.length ? " $" + coins[0] : "";
  return sqCapPostTags("今日情报精选：" + d.title + (d.platform ? "（" + d.platform + "）" : "") + "。\n\n" +
    "撸毛拼的就是信息差和手速，但先核对活动页规则和截止时间，别过期、别被假链接骗。门槛和奖励以平台页面为准。\n\n" +
    "看到有用的先收藏再动手。非投资建议。" + tag + " #撸毛 #空投情报", coins[0]);
}
$("sqGenerate").addEventListener("click", async () => {
  sqSaveCfg();
  const coins = $("sqCoins").value.split(/[,，\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
  const style = $("sqStyle").value;
  const need = Math.max(1, sqFloor() - sqTodayCount());
  const status = $("sqGenStatus");
  status.textContent = "正在生成保底帖（需补 " + need + " 条）…";
  const drafts = [], errs = [];
  let market = null, deals = null;
  // 补足规则：先用扫描接口的 P3 数据帖（多空比/乖离率/拥挤度），不够再用行情/情报
  try {
    const sr = await fetch("/api/market-scan?src=site&coins=" + coins.join(","));
    const sj = await sr.json();
    (sj.dataPosts || []).forEach((t) => { const m = (sj.metrics && sj.metrics[t.coin]) || {};
      drafts.push({ text: t.draft, card: t.card ? { coin: t.coin, ...t.card, px: m.px ?? "", chg24: m.chg24 ?? "", funding: m.fundingApr ?? "", bias: m.bias72 ?? "" } : null }); });
  } catch (e) { errs.push("数据帖抓取失败：" + e.message); }
  if (style !== "deals") {
    try { market = await sqFetchMarket(coins); }
    catch (e) { errs.push("行情抓取失败：" + e.message); }
  }
  if (style !== "market") {
    try {
      if (dealsData && dealsData.deals) deals = dealsData.deals;
      else {
        const r = await fetch("/api/deals");
        const j = await r.json();
        if (!j.ok || !j.deals) throw new Error("情报接口无数据");
        deals = j.deals;
      }
    } catch (e) { errs.push("情报抓取失败：" + e.message); }
  }
  const marketPosts = market
    ? coins.filter((c) => market[c]).map((c, i) => sqMarketPost(c, market[c], i)) : [];
  const dealPosts = deals
    ? deals.slice().sort((a, b) => b.score - a.score).slice(0, need).map((d) => sqDealPost(d, coins)) : [];
  if (style === "market") drafts.push(...marketPosts);
  else if (style === "deals") drafts.push(...dealPosts);
  else if (drafts.length < need) {
    const max = Math.max(marketPosts.length, dealPosts.length);
    for (let i = 0; i < max; i++) {
      if (marketPosts[i]) drafts.push(marketPosts[i]);
      if (dealPosts[i]) drafts.push(dealPosts[i]);
    }
  }
  const floorDrafts = drafts.slice(0, need).map((t) => typeof t === "string"
    ? { kind: "floor", title: "保底补帖", text: sqCapPostTags(t) }
    : { kind: "floor", title: "保底补帖", text: sqCapPostTags(t.text, t.card && t.card.coin), card: t.card || null });
  if (!floorDrafts.length) {
    status.textContent = "没生成出保底草稿。" + (errs.join("；") || "检查关注币种是否正确。");
    return;
  }
  const seenF = new Set(sqDraftList.map((d) => d.text));
  const addedF = floorDrafts.filter((d) => !seenF.has(d.text));
  sqDraftList = [...sqDraftList, ...addedF];
  sqRenderDrafts();
  if (addedF.length) sqQueueAlert("有 " + addedF.length + " 条保底草稿进入待发布队列，请复制后去币安广场手动发布。");
  status.textContent = "已生成 " + addedF.length + " 条保底草稿进入待发布队列。" + (errs.length ? "注意：" + errs.join("；") : "");
});
async function sqPublish(i) {
  const st = $("sqDraftStatus" + i);
  const key = localStorage.getItem(SQ_KEY) || "";
  const text = sqCapPostTags($("sqDraft" + i).value.trim(), sqDraftList[i] && sqDraftList[i].card && sqDraftList[i].card.coin);
  $("sqDraft" + i).value = text; if (sqDraftList[i]) sqDraftList[i].text = text;
  const d = sqDraftList[i] || {};
  if (!confirm("客服已确认：API 自动发帖产生的交易不计入内容挖矿佣金。确定仍用 API 发布吗？想计佣金请改用「复制帖子」手动发布。")) return;
  if (!key) { st.textContent = "还没保存 Key，先在上面 API 通道里填好。"; return; }
  if (!text) { st.textContent = "草稿是空的。"; return; }
  if (sqTodayAllCount() >= 100) { st.textContent = "今日已达官方 100 帖上限，不能再发。"; return; }
  st.textContent = "发布中…";
  try {
    const res = await fetch("/api/square-post", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, text }),
    });
    const j = await res.json();
    if (j.ok && j.url) {
      st.innerHTML = '已发布：<a href="' + esc(j.url) + '" target="_blank" rel="noopener" style="color:var(--accent2)">' + esc(j.url) + "</a>";
      if (d.coolKey) sqMarkCooldown(d.coolKey);
      sqAddRecord({ time: bjDateStr(Date.now()) + " " + bjTime(Date.now()), method: "API", kind: d.kind, url: j.url, preview: text.slice(0, 60) });
      sqDraftList.splice(i, 1); sqRenderDrafts();
    } else {
      st.textContent = "发布失败：" + (j.message || JSON.stringify(j.raw || j).slice(0, 200));
    }
  } catch (e) {
    st.textContent = "发布失败：请检查网络与 Key 后重试。";
  }
}
async function sqCopy(i) {
  const st = $("sqDraftStatus" + i);
  const text = sqCapPostTags($("sqDraft" + i).value.trim(), sqDraftList[i] && sqDraftList[i].card && sqDraftList[i].card.coin);
  $("sqDraft" + i).value = text; if (sqDraftList[i]) { sqDraftList[i].text = text; sqSaveQueue(); }
  if (!text) { st.textContent = "草稿是空的。"; return; }
  try {
    await navigator.clipboard.writeText(text);
    st.textContent = "已复制 ✅ 去币安广场粘贴手动发布，发完回来点「标记已手动发布」。";
  } catch (e) {
    st.textContent = "复制失败，请长按草稿手动复制，再去币安广场粘贴发布。";
  }
}
function sqMarkManual(i) {
  const d = sqDraftList[i] || {};
  const text = ($("sqDraft" + i) ? $("sqDraft" + i).value : d.text || "").trim();
  if (d.coolKey) sqMarkCooldown(d.coolKey);
  sqAddRecord({ time: bjDateStr(Date.now()) + " " + bjTime(Date.now()), method: "手动", kind: d.kind, url: "", preview: text.slice(0, 60) });
  sqDraftList.splice(i, 1);
  sqRenderDrafts();
  if (!sqDraftList.length) sqQueueAlert("");
}

/* ---------- 推送通知（WxPusher 国内直达全文为主，ntfy 保留；QQ 已暂停保留，留待自媒体运营启用） ---------- */
const SQ_PUSH = "actnow_push_config";
function sqPushCfg() { try { return JSON.parse(localStorage.getItem(SQ_PUSH) || "{}"); } catch (e) { return {}; } }
function sqPushStatus() {
  const c = sqPushCfg();
  $("pushStatus").textContent = c.qmsgKey
    ? "已保存 QQ 通道配置（QQ " + (c.qq || "未填") + "，Key " + c.qmsgKey.slice(0, 4) + "…），只存本机浏览器。QQ 已暂停保留、不会发送；WxPusher/ntfy 全文推送照常。"
    : "尚未配置 QQ 通道（已暂停保留）。配置只存本机浏览器，不进代码仓库；WxPusher/ntfy 全文推送照常。";
  if (c.qq) $("pushQq").value = c.qq;
}
$("pushSave").addEventListener("click", () => {
  const qq = $("pushQq").value.trim(), key = $("pushQmsgKey").value.trim();
  if (!key && !sqPushCfg().qmsgKey) { $("pushStatus").textContent = "先粘贴 Qmsg Key 再保存。"; return; }
  localStorage.setItem(SQ_PUSH, JSON.stringify({ qq, qmsgKey: key || sqPushCfg().qmsgKey }));
  $("pushQmsgKey").value = ""; sqPushStatus();
});
$("pushTest").addEventListener("click", async () => {
  // 推送已暂停保留（QQ 通道留待自媒体运营启用）：测试按钮也不发送
  $("pushStatus").textContent = "QQ 已暂停保留，留待日后自媒体运营启用，现在不推 QQ；WxPusher/ntfy 全文推送照常。";
  return;
  const c = sqPushCfg();
  const key = $("pushQmsgKey").value.trim() || c.qmsgKey;
  const qq = $("pushQq").value.trim() || c.qq;
  if (!key) { $("pushStatus").textContent = "先填 Qmsg Key（或先保存）再发测试。"; return; }
  $("pushStatus").textContent = "测试推送发送中…";
  try {
    const form = new URLSearchParams({ msg: "有新帖子待发布，打开网站待发布队列复制手动发。" });
    if (qq) form.set("qq", qq);
    const r = await fetch("https://qmsg.zendee.cn/v3/send/" + encodeURIComponent(key), {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form,
    });
    const t = await r.text();
    $("pushStatus").textContent = "Qmsg 返回 HTTP " + r.status + "：" + t.slice(0, 160) + "。去 QQ 看收到没；没收到先查机器人好友是否已加、Qmsg 控制台投递状态。";
  } catch (e) {
    $("pushStatus").textContent = "浏览器直发失败，可能是跨域限制。改用 Worker 网址加 /?test=1 验证（WxPusher/ntfy 全文）。";
  }
});
sqPushStatus();

sqLoadCfg();

/* ---------- PWA：添加到主屏幕像 app 一样打开 ---------- */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
let pwaPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault(); pwaPrompt = e;
  const b = $("pwaInstall"); if (b) b.hidden = false;
});
const pwaBtn = $("pwaInstall");
if (pwaBtn) pwaBtn.addEventListener("click", async () => {
  if (!pwaPrompt) { $("pwaStatus").textContent = "浏览器没给出安装提示：用浏览器菜单里的「添加到主屏幕 / 安装应用」手动装。"; return; }
  pwaPrompt.prompt();
  const choice = await pwaPrompt.userChoice.catch(() => null);
  $("pwaStatus").textContent = choice && choice.outcome === "accepted"
    ? "已安装，桌面上点 ActNow 图标直达待发布队列。"
    : "没装上也没关系，浏览器菜单里「添加到主屏幕」同样可以。";
  pwaPrompt = null; pwaBtn.hidden = true;
});
if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) {
  const st = $("pwaStatus"); if (st) st.textContent = "已以 app 模式打开。推送靠 WxPusher，这里负责打开复制。";
}

/* ---------- 启动 ---------- */
applyRoute();
renderTutorials();
initPlan();
renderPredict();
fetchLivePrice().then(renderPredict);
fetchLongShort();
setInterval(renderPredict, 250);
setInterval(() => fetchLivePrice().then(renderPredict), 2000);
/* 决策版块关键时点自动刷新：开盘价定格(1分)、2分半出决策、4分截止、局结束，
   到点立刻拉新价并只重绘决策版块，不整页刷新 */
let keypointRound = null;
function scheduleKeypoints() {
  const now = Date.now();
  const roundStart = Math.floor(now / ROUND_MS) * ROUND_MS;
  if (keypointRound === roundStart) return;
  keypointRound = roundStart;
  [60000, DECIDE_AT, CUTOFF_AT, ROUND_MS].forEach((offset) => {
    const delay = roundStart + offset - now;
    if (delay < 0) return;
    setTimeout(() => {
      fetchLivePrice().then(renderPredict);
      if (offset === ROUND_MS) { fetchRecords(); scheduleKeypoints(); }
    }, delay + 50);
  });
}
scheduleKeypoints();
setInterval(scheduleKeypoints, 5000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) { fetchLivePrice().then(renderPredict); fetchRecords(); }
});
setInterval(fetchLongShort, 30000);
fetchDeals();
setInterval(fetchDeals, 10 * 60 * 1000);
fetchRecords();
setInterval(fetchRecords, 30000); // 跨局后自动刷新记录（同局内不重复抓）

// 一键回到顶部：滚动一段距离后显示，点击平滑回顶
(function initBackToTop() {
  const btn = $("backToTop");
  if (!btn) return;
  let ticking = false;
  const update = () => {
    ticking = false;
    const show = window.scrollY > 400;
    btn.classList.toggle("show", show);
    btn.setAttribute("aria-hidden", show ? "false" : "true");
    btn.tabIndex = show ? 0 : -1;
  };
  window.addEventListener("scroll", () => {
    if (!ticking) { ticking = true; window.requestAnimationFrame(update); }
  }, { passive: true });
  btn.addEventListener("click", () => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
  });
  update();
})();


/* ---------- 异动播报条 + 宏观事件倒计时（触发才显示） ---------- */
const MACRO_EVENTS = [
  { name: "美国PCE物价 + Q3 GDP终值", at: "2026-12-23T21:30:00+08:00" },
  { name: "美国非农就业", at: "2027-01-08T21:30:00+08:00" },
  { name: "美国CPI", at: "2027-01-13T21:30:00+08:00" },
  { name: "美联储利率决议", at: "2027-01-28T03:00:00+08:00" },
];
const priceSamples = [];
function renderAlerts() {
  const bar = $("alertBar");
  if (!bar) return;
  const now = Date.now();
  if (livePrice != null) {
    priceSamples.push({ t: now, p: livePrice });
    while (priceSamples.length && now - priceSamples[0].t > 16 * 60000) priceSamples.shift();
  }
  const msgs = [];
  const move = (mins) => {
    const old = priceSamples.find((x) => now - x.t >= mins * 60000 - 30000);
    return old && livePrice ? (livePrice / old.p - 1) * 100 : null;
  };
  const m5 = move(5), m15 = move(15);
  if (m5 != null && Math.abs(m5) >= 0.5)
    msgs.push("BTC 5分钟" + (m5 > 0 ? "急涨 " : "急跌 ") + fmtPct(m5) + "，现价 $" + fmtUSD(livePrice) + "，波动放大，预测局偏离质量下降");
  else if (m15 != null && Math.abs(m15) >= 0.8)
    msgs.push("BTC 15分钟" + (m15 > 0 ? "上涨 " : "下跌 ") + fmtPct(m15) + "，现价 $" + fmtUSD(livePrice));
  const apr = window.__lsFundingApr;
  if (apr != null && Math.abs(apr) >= 50)
    msgs.push("资金费率年化 " + apr.toFixed(0) + "%，" + (apr > 0 ? "多头" : "空头") + "拥挤极端，反转风险高");
  const next = MACRO_EVENTS.map((e) => ({ ...e, ts: Date.parse(e.at) })).find((e) => e.ts > now);
  if (next && next.ts - now < 72 * 3600000) {
    const hrs = (next.ts - now) / 3600000;
    const when = hrs >= 24 ? Math.floor(hrs / 24) + "天" + Math.round(hrs % 24) + "小时" : Math.floor(hrs) + "小时" + Math.round((hrs % 1) * 60) + "分";
    msgs.push(next.name + " 将于北京时间 " + bjDateStr(next.ts) + " " + bjTime(next.ts) + " 公布（还有" + when + "），波动窗口临近（以官方为准）");
  }
  if (!msgs.length) { bar.hidden = true; return; }
  bar.hidden = false;
  bar.innerHTML = msgs.map((m) => '<span class="a-tag">播报</span>' + m).join("<br>");
}
setInterval(renderAlerts, 15000);
renderAlerts();


/* ---------- AI 机会雷达 ---------- */
// 口径：机会等级 S/A/B/C 与风险标签分开，永不合并成分数；C 级只记录不推送。
// 账户头为登录后个人区，公开页不露余额/持仓/UID，未登录空状态。
// 账本只存各自浏览器 localStorage，定级时刻落账、事后不改。
const RADAR_LEDGER_KEY = "actnow-radar-ledger-v1";
let radarTab = "dogs";
let radarDogs = null;      // {ok, signals, fetchedAt, note, error}
let radarDogsFilter = "all";
let radarDogsChainFilter = "all"; // all|solana|bsc|base|ethereum，跨60秒局部刷新保留
let radarDogsStageFilter = "all"; // all|new|near|dex 状态三档
let radarDogsSort = "grade"; // grade|volume|change|age|mcap
let radarDogsQuery = ""; // 打狗搜索词（symbol/name/address），跨60秒局部刷新保留，仅内存不落盘
let radarLibQuery = ""; // 项目库搜索词，仅内存不落盘
let radarLibStatusFilter = "all";
let radarLibTypeFilter = "all";
let radarTokenInfo = {}; // chain:address -> GT token info（毕业进度/开发者/社交）
let radarSameName = {}; // chain:symbol -> 同名代币列表
let radarXFeed = null; // 已接17个X账号进流条目缓存（背书检索，展开卡懒查）
let radarAi = {}; // chain:address -> {loading}|{ok,text,at}|{ok:false,error,at} AI速读缓存（展开按需，不批量）
const RADAR_CHAINS = [["solana", "Solana"], ["bsc", "BSC"], ["base", "Base"], ["ethereum", "ETH"]];
const radarGtNetwork = (chain) => chain === "ethereum" ? "eth" : chain;
const radarChainLabel = (chain) => ({ solana: "Solana", bsc: "BSC", base: "Base", ethereum: "ETH" }[chain] || chain);
let radarLaunch = null;
let radarGamma = {};       // symbol -> payload
let radarGammaSymbol = "SPY";
let radarStockMarket = "us"; // us / cn / hk（套利与抄底共用股票域组件）
let radarTicker = null;
let radarTickerOpen = false; // P6-2 顶部行情条默认折叠，点开才请求 /api/radar-ticker
let radarKline = {};        // chain:pool -> payload
let radarOpenDog = undefined; // undefined=未初始化(首次自动展开第一张) / null=用户已收起 / string=展开的信号 key，刷新不重置
let radarOpenDogSnapshot = null; // 已展开信号的最近快照：本轮队列未再出现时保留展示，不让展开的 K 线消失
let radarLaunchScanAt = null;
let radarLaunchScanning = false;
let radarLaunchScanResult = ""; // 打新雷达上次扫描时间(ms)，localStorage 持久化见 radarLaunchLastScan()
let radarStock = {};        // symbol -> payload
let radarStockSymbol = { cn: "000001.SS", hk: "^HSI" }; // 美股与伽马共用 radarGammaSymbol
const RADAR_STOCK_SYMBOLS = {
  cn: [["000001.SS", "上证指数"], ["600519.SS", "贵州茅台"], ["300750.SZ", "宁德时代"], ["002594.SZ", "比亚迪"]],
  hk: [["^HSI", "恒生指数"], ["0700.HK", "腾讯控股"], ["3690.HK", "美团-W"], ["9988.HK", "阿里巴巴-W"]],
};
const RADAR_GAMMA_SYMBOLS = ["SPY", "QQQ", "NVDA", "TSLA", "AAPL"];

const escHtml = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtMoney = (n) => {
  if (n == null || !isFinite(n)) return "--";
  const a = Math.abs(n);
  if (a >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
  return "$" + n.toFixed(2);
};
const fmtPrice = (n) => (n == null || !isFinite(n) ? "--" : "$" + (n >= 1 ? n.toFixed(4) : n.toPrecision(3)));
const fmtAge = (ts) => {
  if (!ts) return "--";
  const m = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (m < 60) return m + "分钟";
  if (m < 1440) return Math.floor(m / 60) + "小时";
  return Math.floor(m / 1440) + "天";
};
const bjDateTime = (ts) => {
  if (!ts) return "--";
  const d = new Date(ts + 8 * 3600 * 1000);
  const p = (x) => String(x).padStart(2, "0");
  return d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate()) + " " + p(d.getUTCHours()) + ":" + p(d.getUTCMinutes());
};

function radarLedger() {
  try { const v = JSON.parse(localStorage.getItem(RADAR_LEDGER_KEY) || "[]"); return Array.isArray(v) ? v : []; }
  catch (e) { return []; }
}
function radarLedgerAdd(rec) {
  const list = radarLedger();
  list.unshift(rec);
  try { localStorage.setItem(RADAR_LEDGER_KEY, JSON.stringify(list.slice(0, 500))); } catch (e) {}
}

function radarAccountHead(label) {
  const list = (typeof radarLS === "function") ? radarLS(RADAR_HOLDINGS_KEY) : [];
  let mv = 0, priced = 0;
  list.forEach((h) => { const p = radarHoldingPrice(h); if (p != null) { mv += p * h.qty; priced++; } });
  return '<div class="panel"><div class="radar-acct"><div class="avatar">账</div>' +
    '<div class="nums"><div><span>' + escHtml(label) + '本地持仓市值</span><strong>' + (priced ? fmtMoney(mv) : "--") + '</strong></div>' +
    '<div><span>本地持仓数</span><strong>' + list.length + '</strong></div>' +
    '<div><span>已定价</span><strong>' + priced + "/" + list.length + '</strong></div></div></div>' +
    '<p class="source-line">本地录入、仅存本机浏览器，不上传、不露真实账户数据；登录系统未做，公开页不露任何人的余额、持仓与 UID。</p></div>';
}
function radarHoldingsEmpty() { return radarHoldingsHtml(); }
function radarAccountFold(label) {
  return '<details class="panel fold" style="margin-top:16px"><summary>本地账户（' + escHtml(label) + ' · 仅存本机）</summary><div class="fold-body">' + radarAccountHead(label) + "</div></details>";
}
function radarRulesFold(title, bodyHtml) {
  return '<details class="panel fold" style="margin-top:16px"><summary>' + escHtml(title) + '</summary><div class="fold-body">' + bodyHtml + '</div></details>';
}
const RADAR_GRADE_RULES =
  '<p>S 级：≥2 个独立来源共振 + 风险检查通过 + 窗口未关，立即推送。A 级：单个强来源 + 研判通过，重点盯。' +
  'B 级：信号早或信息不全，进观察池。C 级：仅博主喊单未核实或风险检查未过，只记录不推送。</p>' +
  '<p>机会等级与风险标签（高危/中/低）两条轴分开标，永不合并成一个分；S 级也可以同时高危。</p>' +
  '<p>规则先筛（共振、新鲜度、流动性、风险检查），过筛才调模型研判；模型不编数字，多模型结论不一致降一级并标注分歧。</p>' +
  '<p>降级规则：信号过期、流动性骤降、聪明钱出货、新闻证伪，自动降级并标注原因。</p>' +
  '<p>新闻信号溯源：来源分级、发布时间、原文链接、数字与原文对齐、查历史重复，查不到不推。</p>';


/* ----- 顶部行情条 ----- */
async function radarFetchTicker() {
  if (!radarTickerOpen) return; // 折叠态不请求、不渲染 items
  try {
    const r = await fetchTimeout("/api/radar-ticker", null, 12000);
    radarTicker = await r.json();
  } catch (e) { radarTicker = { ok: false, items: [] }; }
  radarRenderTicker();
}
function radarRenderTicker() {
  const el = $("radarTicker");
  if (!el) return;
  el.hidden = !radarTickerOpen;
  const btn = $("radarTickerToggle");
  if (btn) {
    btn.textContent = radarTickerOpen ? "收起行情条" : "展开行情条（股指/大盘）";
    btn.setAttribute("aria-expanded", radarTickerOpen ? "true" : "false");
  }
  if (!radarTickerOpen) return;
  if (!radarTicker || !(radarTicker.items || []).length) {
    el.innerHTML = '<span class="rt-item">行情条暂不可用（源未返回）</span>';
    return;
  }
  el.innerHTML = radarTicker.items.map((it) => {
    if (!it.ok) return '<span class="rt-item" title="' + escHtml(it.source || "") + '"><b>' + escHtml(it.label) + "</b>--</span>";
    const chg = it.changePct == null ? "" :
      ' <span class="' + (it.changePct >= 0 ? "pos" : "neg") + '">' + fmtPct(it.changePct, 2) + "</span>";
    const price = it.price >= 1000 ? it.price.toLocaleString("en-US", { maximumFractionDigits: 2 }) : it.price.toFixed(2);
    return '<span class="rt-item" title="' + escHtml(it.source || "") + '"><b>' + escHtml(it.label) + "</b>" + price + chg + "</span>";
  }).join("");
}

/* ----- K 线交互组件（交易所同款：周期切换/缩放/拖拽回看/十字光标/量能副图） -----
   自研 canvas，不引外部库。打狗与股票共用。视图状态存 radarChartView，
   局部刷新重建 canvas 后恢复缩放位置与十字光标。
   触屏取舍：canvas touch-action:none，单指拖拽回看、双指缩放、点按/长按出
   十字光标；代价是手指落在图上时不滚动页面，图外区域正常滚动（交易所同款）。 */
const RADAR_DOG_TFS = ["1m", "5m", "15m", "1h", "4h"];
const RADAR_STOCK_TFS = [["1m", "1m"], ["5m", "5m"], ["15m", "15m"], ["1h", "1h"], ["1d", "日线"]];
const RADAR_TF_SPEC = { "1m": ["minute", 1], "5m": ["minute", 5], "15m": ["minute", 15], "1h": ["hour", 1], "4h": ["hour", 4] };
let radarKlineTf = "15m";
let radarStockTf = "1d";
const radarChartView = {}; // key -> {count, end(float), cross}
function radarTfTime(tSec, tf) {
  const d = new Date(tSec * 1000 + 8 * 3600 * 1000);
  const p = (x) => String(x).padStart(2, "0");
  const hm = p(d.getUTCHours()) + ":" + p(d.getUTCMinutes());
  const md = p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate());
  if (tf === "1d") return d.getUTCFullYear() + "-" + md;
  if (tf === "1h" || tf === "4h") return md + " " + hm;
  return md + " " + hm;
}
function radarAxisPrice(n) {
  if (n == null || !isFinite(n)) return "--";
  if (Math.abs(n) >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 1 });
  if (Math.abs(n) >= 1) return n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  return n.toPrecision(3);
}
function radarMountChart(canvas, opt) {
  const candles = opt.candles || [];
  if (!canvas || !candles.length) return;
  const len = candles.length;
  let view = radarChartView[opt.key];
  if (!view) view = radarChartView[opt.key] = { count: Math.min(opt.defCount || 90, len), end: len, cross: null };
  // 数据刷新追加新 K 后按时间锚恢复视图：在最新端则跟随最新，回看历史则停在原时间位置
  if (view._len && view._len !== len) {
    if (view._follow) view.end = len;
    else if (view._endT != null) {
      let idx = len - 1; while (idx > 0 && candles[idx].t > view._endT) idx--;
      view.end = idx + 1;
    }
    if (view.cross != null && view._crossT != null) {
      let ci = candles.findIndex((c) => c.t === view._crossT);
      if (ci < 0) { ci = len - 1; while (ci > 0 && candles[ci].t > view._crossT) ci--; }
      view.cross = ci;
    }
  }
  view.count = Math.max(10, Math.min(len, view.count));
  view.end = Math.max(view.count, Math.min(len, view.end));
  const box = canvas.closest(".kline-box");
  const info = box ? box.querySelector(".kline-ohlc") : null;
  const fmtP = opt.fmtPrice || radarAxisPrice;
  function clampView() {
    view.count = Math.max(10, Math.min(len, view.count));
    view.end = Math.max(view.count, Math.min(len, view.end));
    if (view.cross != null) view.cross = Math.max(0, Math.min(len - 1, view.cross));
    view._len = len;
    view._follow = view.end >= len - 0.5;
    const ei = Math.max(0, Math.min(len - 1, Math.ceil(view.end) - 1));
    view._endT = candles[ei] ? candles[ei].t : null;
    view._crossT = view.cross != null && candles[view.cross] ? candles[view.cross].t : null;
  }
  function draw() {
    clampView();
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W || !H) return;
    if (canvas.width !== Math.round(W * dpr)) { canvas.width = W * dpr; canvas.height = H * dpr; }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const axisW = 56, timeH = 16, volH = Math.floor(H * 0.16);
    const plotW = W - axisW, priceH = H - timeH - volH - 10, volTop = 4 + priceH + 4;
    const startF = view.end - view.count, step = plotW / view.count;
    const i0 = Math.max(0, Math.floor(startF)), i1 = Math.min(len - 1, Math.ceil(view.end) - 1);
    let hi = -Infinity, lo = Infinity, vmax = 0;
    for (let i = i0; i <= i1; i++) { const c = candles[i]; hi = Math.max(hi, c.h); lo = Math.min(lo, c.l); vmax = Math.max(vmax, c.v || 0); }
    if (!(hi > lo)) { hi = lo * 1.01 + 1e-12; }
    const pad = (hi - lo) * 0.07; hi += pad; lo -= pad;
    const y = (p) => 4 + (hi - p) / (hi - lo) * priceH;
    const x = (i) => (i - startF + 0.5) * step;
    ctx.font = "10px system-ui,sans-serif"; ctx.textBaseline = "middle";
    for (let g = 0; g <= 4; g++) {
      const p = lo + (hi - lo) * g / 4, yy = y(p);
      ctx.strokeStyle = "rgba(255,255,255,.07)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(plotW, yy); ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,.45)"; ctx.textAlign = "left";
      ctx.fillText(radarAxisPrice(p), plotW + 4, yy);
    }
    ctx.fillStyle = "rgba(255,255,255,.4)"; ctx.textAlign = "center";
    for (let g = 0; g < 4; g++) {
      const i = Math.round(i0 + (i1 - i0) * (g + 0.5) / 4);
      if (candles[i]) ctx.fillText(radarTfTime(candles[i].t, opt.tf).slice(opt.tf === "1d" ? 0 : 6), Math.min(plotW - 24, Math.max(24, x(i))), H - timeH / 2);
    }
    const bw = Math.max(1, Math.min(14, step * 0.65));
    for (let i = i0; i <= i1; i++) {
      const c = candles[i], xx = x(i), up = c.c >= c.o;
      ctx.strokeStyle = ctx.fillStyle = up ? opt.up : opt.down;
      ctx.beginPath(); ctx.moveTo(xx, y(c.h)); ctx.lineTo(xx, y(c.l)); ctx.stroke();
      const top = y(Math.max(c.o, c.c)), bot = y(Math.min(c.o, c.c));
      ctx.fillRect(xx - bw / 2, top, bw, Math.max(1, bot - top));
      if (vmax > 0) {
        ctx.globalAlpha = 0.5;
        const vh = (c.v || 0) / vmax * volH;
        ctx.fillRect(xx - bw / 2, volTop + volH - vh, bw, vh);
        ctx.globalAlpha = 1;
      }
    }
    // 最新价虚线 + 右轴价签
    const last = candles[len - 1], ly = y(last.c);
    if (ly > 0 && ly < 4 + priceH) {
      ctx.strokeStyle = last.c >= last.o ? opt.up : opt.down;
      ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(0, ly); ctx.lineTo(plotW, ly); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = last.c >= last.o ? opt.up : opt.down;
      ctx.fillRect(plotW + 1, ly - 8, axisW - 2, 16);
      ctx.fillStyle = "#0b0e11"; ctx.textAlign = "center";
      ctx.fillText(radarAxisPrice(last.c), plotW + axisW / 2, ly);
    }
    // 成交标记（大户/开发者/监控地址）：有链上 trades 数据才标，颜色图例见卡片注
    (opt.markers || []).forEach((mk) => {
      let mi = candles.findIndex((c) => c.t >= mk.t);
      if (mi < 0) mi = len - 1;
      if (mi < i0 || mi > i1) return;
      const c = candles[mi], xx = x(mi);
      const col = mk.kind === "dev" ? "#f0b90b" : mk.kind === "watch" ? "#b388ff" : "#ffffff";
      ctx.fillStyle = col;
      const yy = mk.buy ? y(c.l) + 10 : y(c.h) - 10;
      ctx.beginPath();
      if (mk.buy) { ctx.moveTo(xx, yy - 5); ctx.lineTo(xx - 4, yy + 3); ctx.lineTo(xx + 4, yy + 3); }
      else { ctx.moveTo(xx, yy + 5); ctx.lineTo(xx - 4, yy - 3); ctx.lineTo(xx + 4, yy - 3); }
      ctx.closePath(); ctx.fill();
    });
    // 十字光标 + OHLC 信息条
    const ci = view.cross == null ? len - 1 : view.cross;
    const cc = candles[ci];
    if (view.cross != null && ci >= i0 && ci <= i1) {
      ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x(ci), 0); ctx.lineTo(x(ci), volTop + volH); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, y(cc.c)); ctx.lineTo(plotW, y(cc.c)); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(255,255,255,.85)";
      ctx.beginPath(); ctx.arc(x(ci), y(cc.c), 3, 0, 7); ctx.fill();
    }
    if (info && cc) {
      const chg = cc.o ? (cc.c / cc.o - 1) * 100 : null;
      const cls = cc.c >= cc.o ? "pos" : "neg";
      info.innerHTML = "<b>" + radarTfTime(cc.t, opt.tf) + "</b> 开 " + fmtP(cc.o) + " 高 " + fmtP(cc.h) +
        " 低 " + fmtP(cc.l) + " 收 " + fmtP(cc.c) +
        (chg == null ? "" : ' <span class="' + cls + '">' + fmtPct(chg, 2) + "</span>") +
        " 量 " + (opt.fmtVol ? opt.fmtVol(cc.v) : fmtMoney(cc.v));
    }
    canvas._radarGeom = { plotW, step, startF };
  }
  function idxAt(px) {
    const g = canvas._radarGeom; if (!g) return len - 1;
    return Math.max(0, Math.min(len - 1, Math.floor(g.startF + px / g.step)));
  }
  function zoomTo(newCount, anchorPx) {
    const g = canvas._radarGeom; if (!g) return;
    const anchorIdx = g.startF + anchorPx / g.step;
    const frac = anchorPx / g.plotW;
    view.count = Math.max(10, Math.min(len, newCount));
    view.end = anchorIdx + (1 - frac) * view.count;
    draw();
  }
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    zoomTo(view.count * Math.exp(e.deltaY * 0.0016), e.clientX - r.left);
  }, { passive: false });
  canvas.addEventListener("dblclick", () => { view.count = Math.min(opt.defCount || 90, len); view.end = len; view.cross = null; draw(); });
  const pointers = new Map();
  let drag = null, pinch = null, longTimer = null;
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const r = canvas.getBoundingClientRect();
    if (pointers.size === 2) {
      const pts = Array.from(pointers.values());
      pinch = { dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), count: view.count,
        midX: (pts[0].x + pts[1].x) / 2 - r.left };
      drag = null;
    } else {
      drag = { x: e.clientX, y: e.clientY, end: view.end, moved: 0, t: Date.now(), crossMode: false };
      clearTimeout(longTimer);
      longTimer = setTimeout(() => {
        if (drag && drag.moved < 6) { drag.crossMode = true; view.cross = idxAt(drag.x - r.left); draw(); }
      }, 380);
    }
  });
  canvas.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    if (e.pointerType === "mouse" && !pointers.size) { view.cross = idxAt(e.clientX - r.left); draw(); return; }
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const pts = Array.from(pointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (dist > 0 && pinch.dist > 0) zoomTo(pinch.count * pinch.dist / dist, pinch.midX);
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.x;
    drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(e.clientY - drag.y));
    if (drag.crossMode) { view.cross = idxAt(e.clientX - r.left); draw(); return; }
    const g = canvas._radarGeom;
    if (g) { view.end = drag.end - dx / g.step; view.cross = idxAt(e.clientX - r.left); draw(); }
  });
  const endPointer = (e) => {
    clearTimeout(longTimer);
    const r = canvas.getBoundingClientRect();
    if (drag && pointers.size === 1 && Date.now() - drag.t < 300 && drag.moved < 6)
      view.cross = idxAt(e.clientX - r.left); // 点按出十字光标
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!pointers.size) drag = null;
    draw();
  };
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("mouseleave", () => { if (!pointers.size) { view.cross = null; draw(); } });
  canvas._radarZoom = (f) => { const g = canvas._radarGeom; if (g) zoomTo(view.count * f, g.plotW); };
  canvas._radarReset = () => { view.count = Math.min(opt.defCount || 90, len); view.end = len; view.cross = null; draw(); };
  draw();
}
function radarTfBarHtml(kind, tfs, cur) {
  return '<div class="kline-tfbar">' + tfs.map((t) => {
    const v = Array.isArray(t) ? t[0] : t, label = Array.isArray(t) ? t[1] : t;
    return '<button type="button" data-radar-' + kind + '-tf="' + v + '"' + (v === cur ? ' class="on"' : "") + ">" + label + "</button>";
  }).join("") +
    '<span class="kline-zoom"><button type="button" data-radar-chart-zoom="0.7" title="放大">＋</button>' +
    '<button type="button" data-radar-chart-zoom="1.45" title="缩小">－</button>' +
    '<button type="button" data-radar-chart-reset="1" title="回到最新">⟲</button></span></div>';
}
function radarChartBoxHtml(canvasAttrs) {
  return '<div class="kline-box"><div class="kline-ohlc"></div>' +
    '<canvas class="kline-canvas kline-chart" ' + canvasAttrs + '></canvas></div>' +
    '<p class="kline-hint">拖拽回看 · 滚轮/双指缩放 · 点按或长按看单根K · 双击复位</p>';
}

const RADAR_UP = "#0ecb81", RADAR_DOWN = "#f6465d";

/* ----- 打狗 ----- */
// Cloudflare 出口 IP 被 DexScreener/GeckoTerminal 429 限流，改浏览器直连
// （两 API 均返回 access-control-allow-origin: *）；直连失败回退站内接口。
// 分级/风险/字段口径与 functions/api/radar-dogs.js 完全一致。
/* 分级加严（2026-12-25，与后端 gradeSignal 一致）：流动性不足（<$30k）/
   成交量不足·防假流动性（1h量<$10k）/双低才标薄池双低→C；追高（24h≥+200% 或池龄<1h 且 1h≥+50%）
   标「追高风险·短期急涨」降 C 不进首屏 A/B；A 须流动性≥$50k、1h量≥$20k、
   买>卖且无高危标签（池龄<1h 或流动性<$100k 为高危，故 A 实际须 ≥$100k、池龄≥1h）。 */
function radarGradeDog(p) {
  const liq = p.liquidity && typeof p.liquidity.usd === "number" ? p.liquidity.usd : null;
  const volH1 = p.volume && typeof p.volume.h1 === "number" ? p.volume.h1 : 0;
  const txH1 = (p.txns && p.txns.h1) || { buys: 0, sells: 0 };
  const ageMs = p.pairCreatedAt ? Date.now() - p.pairCreatedAt : null;
  const changeH1 = p.priceChange && typeof p.priceChange.h1 === "number" ? p.priceChange.h1 : null;
  const changeH24 = p.priceChange && typeof p.priceChange.h24 === "number" ? p.priceChange.h24 : null;
  const chase = (changeH24 != null && changeH24 >= 200) ||
    (ageMs != null && ageMs < 3600000 && changeH1 != null && changeH1 >= 50);
  const liqLow = liq == null || liq < 30000;
  const volLow = volH1 < 10000;
  const thin = liqLow || volLow;
  const thinLabel = !thin ? null : liqLow && volLow ? "薄池双低" : liqLow ? "流动性不足" : "成交量不足·防假流动性";
  const highRisk = liq == null || liq < 100000 || ageMs == null || ageMs < 3600000;
  const reasons = [];
  let grade;
  if (thin) {
    grade = "C";
    reasons.push(thinLabel + "（流动性 " + (liq == null ? "待接入" : fmtMoney(liq)) +
      (liqLow ? "，未达 $30k" : "，已达 $30k") + " / 1h量 " + fmtMoney(volH1) +
      (volLow ? "，未达 $10k" : "，已达 $10k") + "），只记录不进 A/B 推荐位");
  } else if (chase) {
    grade = "C";
    reasons.push("追高风险·短期急涨（" +
      (changeH24 != null && changeH24 >= 200 ? "24h " + fmtPct(changeH24, 0) : "池龄<1h 且 1h " + fmtPct(changeH1, 0)) +
      "），不进首屏 A/B，只记录观察，不预测回落");
  } else if (liq >= 50000 && volH1 >= 20000 && txH1.buys > txH1.sells && !highRisk) {
    grade = "A";
    reasons.push("单源异动：流动性≥$100k（无高危）、1h 量≥$20k、买单占优、池龄≥1h（S 需多源共振，本源最高 A）");
  } else {
    grade = "B";
    const miss = [];
    if (liq < 100000) miss.push("流动性<$100k 带高危标签");
    if (ageMs == null) miss.push("池龄待接入");
    else if (ageMs < 3600000) miss.push("池龄<1h 带高危标签");
    if (volH1 < 20000) miss.push("1h量<$20k");
    if (txH1.buys <= txH1.sells) miss.push("买单未占优");
    reasons.push("通过薄池/追高过滤，未达 A：" + (miss.join(" · ") || "—") + "，进观察池");
  }
  if (chase && thin) reasons.push("追高风险·短期急涨（24h≥+200% 或池龄<1h 且 1h≥+50%），不进首屏 A/B");
  let risk = "低";
  if (liq == null || liq < 100000 || (ageMs != null && ageMs < 3600000)) risk = "高危";
  else if (liq < 300000) risk = "中";
  return { grade, risk, reasons, liq, volH1, ageMs, chase, thin, thinLabel, liqLow, volLow };
}
/* 队列排序：stale 缓存沉底不与新数据混排；推广位（Boost 付费曝光）降权——
   自然队列（含 C）之后，不进首屏 A/B、不与自然池同权。 */
const radarDogRank = (s) => (s.stale ? 100 : 0) +
  (s.promoted ? (s.grade === "C" ? 5 : 4) : ({ S: 0, A: 1, B: 2, C: 3 })[s.grade] ?? 3);
const radarDogCmp = (a, b) => radarDogRank(a) - radarDogRank(b) ||
  (a.chase ? 1 : 0) - (b.chase ? 1 : 0) || (b.liquidityUsd || 0) - (a.liquidityUsd || 0);
/* 同名聚合 + 首次捕获（P6-1 跨会话落 KV，sessionStorage 仅回退）+ 地址去重：直连与站内兜底共用。
   同名按 symbol 跨地址聚合列全；无官网/社交且持有人无源标「同名无源·自行核验合约」。 */
const RADAR_FIRST_SEEN_KEY = "actnow-radar-first-seen-v1";
const RADAR_FIRST_SEEN_KV_KEY = "actnow-radar-first-seen-kv-v1";
const RADAR_DOGS_PREV_KEY = "actnow-radar-dogs-prev-v1";
/* 主键 chain:address：EVM 小写，Solana base58 大小写敏感不折叠（与后端一致） */
const radarFirstSeenKey = (chain, addr) =>
  chain + ":" + (chain === "solana" ? String(addr || "") : String(addr || "").toLowerCase());
let radarFirstSeenSyncing = false;
/* P6-1：直连路径信号的首次捕获时间同步到服务端 KV（key radar-dogs-firstseen-v1）。
   本地 localStorage 缓存已确认的 KV 时间，只同步未知键，不每轮打 kvdb；
   同步失败保持会话内时间，卡面标「首次捕获时间待接入」，不编跨会话时间。 */
async function radarSyncFirstSeen() {
  if (radarFirstSeenSyncing || !radarDogs || !radarDogs.ok) return;
  let kvCache = {};
  try { kvCache = JSON.parse(localStorage.getItem(RADAR_FIRST_SEEN_KV_KEY) || "{}") || {}; } catch (e) { kvCache = {}; }
  const unknown = [];
  let changed = false;
  (radarDogs.signals || []).forEach((s) => {
    const k = radarFirstSeenKey(s.chain, s.address);
    if (s.firstSeenSource === "kv") { if (kvCache[k] !== s.firstSeenAt) { kvCache[k] = s.firstSeenAt; changed = true; } }
    else if (kvCache[k]) { s.firstSeenAt = kvCache[k]; s.firstSeenSource = "kv"; changed = true; }
    else unknown.push(k);
  });
  if (changed) {
    try { localStorage.setItem(RADAR_FIRST_SEEN_KV_KEY, JSON.stringify(kvCache)); } catch (e) {}
    if (radarTab === "dogs") radarRender();
  }
  if (!unknown.length) return;
  radarFirstSeenSyncing = true;
  try {
    const r = await fetchTimeout("/api/radar-firstseen", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ keys: Array.from(new Set(unknown)).slice(0, 80) }),
    }, 10000);
    const d = await r.json().catch(() => null);
    if (!d || !d.ok || !d.firstSeen) return; // KV 不可达：保持会话回退标注
    Object.assign(kvCache, d.firstSeen);
    const keys = Object.keys(kvCache);
    if (keys.length > 500) keys.sort((a, b) => kvCache[a] - kvCache[b])
      .slice(0, keys.length - 500).forEach((k) => delete kvCache[k]);
    try { localStorage.setItem(RADAR_FIRST_SEEN_KV_KEY, JSON.stringify(kvCache)); } catch (e) {}
    let updated = false;
    (radarDogs.signals || []).forEach((s) => {
      const k = radarFirstSeenKey(s.chain, s.address);
      if (d.firstSeen[k] && s.firstSeenSource !== "kv") {
        s.firstSeenAt = d.firstSeen[k]; s.firstSeenSource = "kv"; updated = true;
      }
    });
    if (updated && radarTab === "dogs") radarRender();
  } catch (e) { /* 同步失败不阻断队列，会话回退标注保留 */ }
  finally { radarFirstSeenSyncing = false; }
}
/* P6-3：上一轮信号快照落 sessionStorage（每链上限 20 条），页面刷新后
   丢链兜底仍有 ≤10 分钟缓存可用；旧版只存内存，刷新即无 prev、base/eth 0 条。 */
function radarSaveDogsPrev(signals, fetchedAt) {
  try {
    const byChain = {};
    (signals || []).forEach((s) => {
      if (s.stale) return;
      (byChain[s.chain] = byChain[s.chain] || []).push(s);
    });
    const kept = [];
    Object.values(byChain).forEach((list) => kept.push.apply(kept, list.slice(0, 20)));
    sessionStorage.setItem(RADAR_DOGS_PREV_KEY,
      JSON.stringify({ fetchedAt, signals: kept }));
  } catch (e) { /* 配额不足时放弃快照，内存 prev 仍可用 */ }
}
function radarLoadDogsPrev() {
  try {
    const d = JSON.parse(sessionStorage.getItem(RADAR_DOGS_PREV_KEY) || "null");
    if (d && Array.isArray(d.signals) && d.signals.length)
      return { ok: true, fetchedAt: d.fetchedAt, signals: d.signals };
  } catch (e) {}
  return null;
}

function radarAnnotateDogs(signals, fetchedAtIso) {
  const byKey = new Map();
  (signals || []).forEach((s) => {
    if (s.promoted === undefined)
      s.promoted = (s.sources || []).some((x) => /Boost/.test(x));
    const k = radarSecKey(s.chain, s.address);
    const cur = byKey.get(k);
    if (!cur) { byKey.set(k, s); return; }
    // 同地址多池/boost+profiles 重复：取流动性最高池，来源合并、promoted 取或
    const keep = (s.liquidityUsd || 0) > (cur.liquidityUsd || 0) ? s : cur;
    const drop = keep === s ? cur : s;
    keep.sources = Array.from(new Set([].concat(keep.sources || [], drop.sources || [])));
    keep.promoted = !!(keep.promoted || drop.promoted);
    byKey.set(k, keep);
  });
  const list = Array.from(byKey.values());
  let seen = {};
  try { seen = JSON.parse(sessionStorage.getItem(RADAR_FIRST_SEEN_KEY) || "{}") || {}; } catch (e) { seen = {}; }
  const now = Date.now();
  list.forEach((s) => {
    const k = radarFirstSeenKey(s.chain, s.address);
    if (s.firstSeenAt && s.firstSeenSource === "kv") {
      seen[k] = s.firstSeenAt; // 后端 KV 回填的跨会话时间优先，不被会话时间覆盖
    } else {
      if (!seen[k]) seen[k] = now;
      s.firstSeenAt = seen[k];
      s.firstSeenSource = "session"; // 待 KV 同步确认，卡面标首次捕获时间待接入
    }
    if (!s.fetchedAt) s.fetchedAt = fetchedAtIso || new Date(now).toISOString();
    if (s.holdersCount === undefined) s.holdersCount = null;
    if (s.chase === undefined) {
      const ageMs = s.pairCreatedAt ? now - s.pairCreatedAt : null;
      s.chase = (s.changeH24 != null && s.changeH24 >= 200) ||
        (ageMs != null && ageMs < 3600000 && s.changeH1 != null && s.changeH1 >= 50);
    }
  });
  try {
    const keys = Object.keys(seen);
    if (keys.length > 500) keys.sort((a, b) => seen[a] - seen[b])
      .slice(0, keys.length - 500).forEach((k) => delete seen[k]);
    sessionStorage.setItem(RADAR_FIRST_SEEN_KEY, JSON.stringify(seen));
  } catch (e) {}
  const bySymbol = new Map();
  list.forEach((s) => {
    const k = String(s.symbol || "").toLowerCase();
    if (!bySymbol.has(k)) bySymbol.set(k, []);
    bySymbol.get(k).push(s);
  });
  list.forEach((s) => {
    const group = bySymbol.get(String(s.symbol || "").toLowerCase()) || [];
    const local = group.length > 1
      ? group.map((x) => ({ chain: x.chain, address: x.address, pairAddress: x.pairAddress || null })) : [];
    if (local.length >= (s.sameName || []).length) s.sameName = local;
    s.sameNameCount = (s.sameName || []).length;
    s.sameNameNoSource = s.sameNameCount > 1 && !(s.socials || []).length &&
      radarDogHolders(s).n == null;
    const note = "同名无源·自行核验合约（无官网/社交、持有人无源）";
    if (s.sameNameNoSource && !(s.reasons || []).includes(note))
      s.reasons = (s.reasons || []).concat([note]);
  });
  list.sort(radarDogCmp);
  return list;
}
const radarHm = (ts) => {
  if (!ts) return "--";
  const d = new Date(ts + 8 * 3600 * 1000), p = (x) => String(x).padStart(2, "0");
  return p(d.getUTCHours()) + ":" + p(d.getUTCMinutes());
};

/* ----- 打狗安全检查（硬门槛）+ 一键跳转交易 -----
   数据源浏览器直连：EVM 走 GoPlus token_security，Solana 走 RugCheck report
   （含持有人/LP 锁定）+ GoPlus solana 补权限，两源 CORS 实测通。
   硬伤未过最高 C；查不到标待接入、不因此降级、卡上明说未查。 */
const RADAR_SEC = {
  taxHardPct: 10, taxWatchPct: 5,        // 买卖税 >10% 硬伤，>5% 观察
  top10HardPct: 50, top10WatchPct: 30,    // 前十集中度（排除 LP/AMM/销毁）>50% 硬伤
  lpLockedHardPct: 50, lpLockedWatchPct: 90, // LP 锁定占比 <50% 硬伤（未锁）
  holdersWatch: 100,                      // 持有人数 <100 观察
  queueScanMax: 12,                       // 队列前排 A/B 自动查上限
};
let radarSec = {}; // chain:address -> {loading}|{status,hard,watch,items,source,checkedAt,...}
const radarSecKey = (chain, addr) => chain + ":" + String(addr || "").toLowerCase();
function radarSecVerdict(items, source, extra) {
  const hard = items.filter((x) => x.level === "hard").map((x) => x.label + "：" + x.value);
  const watch = items.filter((x) => x.level === "watch").map((x) => x.label + "：" + x.value);
  const unknown = items.filter((x) => x.level === "unknown").map((x) => x.label);
  return { status: hard.length ? "hard" : watch.length ? "watch" : unknown.length === items.length ? "unknown" : "ok",
    hard, watch, unknown, items, source, checkedAt: Date.now(), extra: extra || {} };
}
async function radarSecEvm(chainId, address) {
  const r = await fetch("https://api.gopluslabs.io/api/v1/token_security/" + chainId +
    "?contract_addresses=" + encodeURIComponent(address));
  if (!r.ok) throw new Error("GoPlus http " + r.status);
  const d = await r.json();
  const t = d && d.result && (d.result[String(address).toLowerCase()] || Object.values(d.result)[0]);
  if (!t) throw new Error("GoPlus 无该合约数据");
  const items = [];
  const tax = (v) => { const n = parseFloat(v); return isFinite(n) ? n * 100 : null; };
  const bt = tax(t.buy_tax), st = tax(t.sell_tax);
  const taxItem = (label, v) => items.push({ label, value: v == null ? "待接入" : v.toFixed(2) + "%",
    level: v == null ? "unknown" : v > RADAR_SEC.taxHardPct ? "hard" : v > RADAR_SEC.taxWatchPct ? "watch" : "ok" });
  items.push({ label: "蜜罐", value: t.is_honeypot === "1" ? "是" : t.is_honeypot === "0" ? "否" : "待接入",
    level: t.is_honeypot === "1" ? "hard" : t.is_honeypot === "0" ? "ok" : "unknown" });
  if (t.cannot_sell_all === "1" || t.cannot_buy === "1")
    items.push({ label: "买卖限制", value: t.cannot_sell_all === "1" ? "不能全部卖出" : "不能买入", level: "hard" });
  taxItem("买入税", bt); taxItem("卖出税", st);
  items.push({ label: "铸币权限", value: t.is_mintable === "1" ? "未放弃（可增发）" : t.is_mintable === "0" ? "已放弃/不可增发" : "待接入",
    level: t.is_mintable === "1" ? "hard" : t.is_mintable === "0" ? "ok" : "unknown" });
  const paused = t.transfer_pausable === "1", blacklist = t.is_blacklisted === "1";
  items.push({ label: "冻结/黑名单", value: paused || blacklist ? "合约可暂停转账或拉黑" : "未检出",
    level: paused || blacklist ? "hard" : "ok" });
  // LP 锁定：lp_holders 中 is_locked 的占比合计；无数据标待接入不硬判
  const lpH = Array.isArray(t.lp_holders) ? t.lp_holders : [];
  if (lpH.length) {
    const locked = lpH.filter((h) => String(h.is_locked) === "1")
      .reduce((a, h) => a + (parseFloat(h.percent) || 0) * 100, 0);
    items.push({ label: "LP 锁定占比", value: locked.toFixed(1) + "%（GoPlus lp_holders）",
      level: locked < RADAR_SEC.lpLockedHardPct ? "hard" : locked < RADAR_SEC.lpLockedWatchPct ? "watch" : "ok" });
  } else items.push({ label: "LP 锁定占比", value: "待接入（GoPlus 无 LP 持有人数据）", level: "unknown" });
  const holders = Array.isArray(t.holders) ? t.holders : [];
  if (holders.length) {
    const burn = /^0x0{40}$/i;
    const top10 = holders.filter((h) => !burn.test(h.address || ""))
      .slice(0, 10).reduce((a, h) => a + (parseFloat(h.percent) || 0) * 100, 0);
    items.push({ label: "前十持仓集中度", value: top10.toFixed(1) + "%（排除销毁地址；LP 池地址未单独剔除）",
      level: top10 > RADAR_SEC.top10HardPct ? "hard" : top10 > RADAR_SEC.top10WatchPct ? "watch" : "ok" });
  } else items.push({ label: "前十持仓集中度", value: "待接入（GoPlus 无持有人明细）", level: "unknown" });
  const hc = parseInt(t.holder_count, 10);
  items.push({ label: "持有人数", value: isFinite(hc) && hc > 0 ? String(hc) : "待接入",
    level: !isFinite(hc) || hc <= 0 ? "unknown" : hc < RADAR_SEC.holdersWatch ? "watch" : "ok" });
  const pct = (v) => { const n = parseFloat(v); return isFinite(n) ? n * 100 : null; };
  const lpLockedPct = lpH.length ? lpH.filter((h) => String(h.is_locked) === "1")
    .reduce((a, h) => a + (parseFloat(h.percent) || 0) * 100, 0) : null;
  const top10Pct = holders.length ? holders.filter((h) => !/^0x0{40}$/i.test(h.address || ""))
    .slice(0, 10).reduce((a, h) => a + (parseFloat(h.percent) || 0) * 100, 0) : null;
  return radarSecVerdict(items, "GoPlus token_security（浏览器直连）", {
    holderCount: isFinite(hc) && hc > 0 ? hc : null, holderSource: "GoPlus",
    top10Pct, lpLockedPct,
    creatorAddress: t.creator_address || null, creatorPct: pct(t.creator_percent), ownerPct: pct(t.owner_percent),
    openSource: t.is_open_source === "1" ? true : t.is_open_source === "0" ? false : null,
    taxModifiable: t.slippage_modifiable === "1" || t.personal_slippage_modifiable === "1" ? true
      : t.slippage_modifiable === "0" ? false : null,
    blacklisted: t.is_blacklisted === "1" ? true : t.is_blacklisted === "0" ? false : null,
    insiders: null, // EVM 狙击手/内部人无免费源，待接入
  });
}
/* RugCheck 权限字段：null=已放弃；字符串=权限公钥；对象=权限账户的 account info
   （lamports/owner/data，data 是该账户自身数据、不是 mint 布局，解不出权限公钥本身，
   实测 USDC 前32字节 bs58 与已知 mint authority 不符，故不拼假公钥，只报持有+owner） */
function radarBs58(bytes) {
  const AL = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let zeros = 0; while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  const digits = [0];
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) { carry += digits[j] << 8; digits[j] = carry % 58; carry = (carry / 58) | 0; }
    while (carry) { digits.push(carry % 58); carry = (carry / 58) | 0; }
  }
  return "1".repeat(zeros) + digits.reverse().map((d) => AL[d]).join("");
}
function radarAuthorityItem(label, v) {
  if (v == null || v === "") return { label, value: "已放弃", level: "ok" };
  if (typeof v === "string") {
    if (/^1{32,}$/.test(v)) return { label, value: "已放弃（空公钥）", level: "ok" };
    return { label, value: "未放弃 " + v.slice(0, 8) + "…", level: "hard" };
  }
  if (typeof v === "object") {
    const owner = typeof v.owner === "string" && v.owner ? v.owner.slice(0, 8) + "…" : "未知";
    return { label, value: "未放弃（权限账户持有，owner " + owner + "）", level: "hard" };
  }
  return { label, value: "未放弃（持有）", level: "hard" };
}
async function radarSecSolana(address) {
  const items = [];
  let source = "RugCheck report（浏览器直连）";
  const r = await fetch("https://api.rugcheck.xyz/v1/tokens/" + encodeURIComponent(address) + "/report");
  if (!r.ok) throw new Error("RugCheck http " + r.status);
  const d = await r.json();
  if (d.rugged) items.push({ label: "蜜罐/Rug", value: "RugCheck 标记 rugged", level: "hard" });
  const risks = Array.isArray(d.risks) ? d.risks : [];
  const danger = risks.filter((x) => /danger/i.test(x.level || ""));
  if (danger.length) items.push({ label: "RugCheck 高危项", value: danger.map((x) => x.name).join("、"), level: "hard" });
  else if (!d.rugged) items.push({ label: "蜜罐/Rug", value: "未标记 rugged，无 danger 项", level: "ok" });
  const feePct = d.transferFee && isFinite(d.transferFee.pct) ? d.transferFee.pct : null;
  items.push({ label: "转账费（税）", value: feePct == null ? "待接入" : feePct + "%",
    level: feePct == null ? "unknown" : feePct > RADAR_SEC.taxHardPct ? "hard" : feePct > RADAR_SEC.taxWatchPct ? "watch" : "ok" });
  items.push(radarAuthorityItem("铸币权限", d.mintAuthority));
  items.push(radarAuthorityItem("冻结权限", d.freezeAuthority));
  // LP 锁定：各市场 lpLockedPct 按 LP 美元值加权；无市场数据标待接入
  const mk = (Array.isArray(d.markets) ? d.markets : []).filter((m) => m.lp && isFinite(m.lp.lpLockedPct));
  if (mk.length) {
    const wsum = mk.reduce((a, m) => a + (m.lp.lpLockedUSD || 0) + (m.lp.lpUnlocked || 0), 0);
    const locked = wsum > 0
      ? mk.reduce((a, m) => a + m.lp.lpLockedPct * ((m.lp.lpLockedUSD || 0) + (m.lp.lpUnlocked || 0)), 0) / wsum
      : Math.max.apply(null, mk.map((m) => m.lp.lpLockedPct));
    items.push({ label: "LP 锁定占比", value: locked.toFixed(1) + "%（RugCheck 各市场加权）",
      level: locked < RADAR_SEC.lpLockedHardPct ? "hard" : locked < RADAR_SEC.lpLockedWatchPct ? "watch" : "ok" });
  } else items.push({ label: "LP 锁定占比", value: "待接入（RugCheck 无市场 LP 数据）", level: "unknown" });
  // 前十集中度：排除 knownAccounts 中 AMM/LOCKER 类地址（LP 池）
  const known = d.knownAccounts || {};
  const th = (Array.isArray(d.topHolders) ? d.topHolders : []).filter((h) => {
    const k = known[h.owner] || known[h.address];
    return !(k && /AMM|LOCKER/i.test(k.type || ""));
  });
  if (th.length) {
    const top10 = th.slice(0, 10).reduce((a, h) => a + (h.pct || 0), 0);
    items.push({ label: "前十持仓集中度", value: top10.toFixed(1) + "%（已排除 AMM/LP 池地址）",
      level: top10 > RADAR_SEC.top10HardPct ? "hard" : top10 > RADAR_SEC.top10WatchPct ? "watch" : "ok" });
  } else items.push({ label: "前十持仓集中度", value: "待接入（RugCheck 无持有人明细）", level: "unknown" });
  const hc = d.totalHolders;
  items.push({ label: "持有人数", value: isFinite(hc) ? String(hc) : "待接入",
    level: !isFinite(hc) ? "unknown" : hc < RADAR_SEC.holdersWatch ? "watch" : "ok" });
  const lpLockedPct = mk.length ? (mk.reduce((a, m) => a + (m.lp.lpLockedUSD || 0) + (m.lp.lpUnlocked || 0), 0) > 0
    ? mk.reduce((a, m) => a + m.lp.lpLockedPct * ((m.lp.lpLockedUSD || 0) + (m.lp.lpUnlocked || 0)), 0) /
      mk.reduce((a, m) => a + (m.lp.lpLockedUSD || 0) + (m.lp.lpUnlocked || 0), 0)
    : Math.max.apply(null, mk.map((m) => m.lp.lpLockedPct))) : null;
  const nets = Array.isArray(d.insiderNetworks) ? d.insiderNetworks : null;
  return radarSecVerdict(items, source, {
    holderCount: isFinite(hc) ? hc : null, holderSource: "RugCheck",
    top10Pct: th.length ? th.slice(0, 10).reduce((a, h) => a + (h.pct || 0), 0) : null,
    lpLockedPct,
    creatorAddress: d.creator || null,
    creatorBalance: isFinite(d.creatorBalance) ? d.creatorBalance : null,
    insiders: isFinite(d.graphInsidersDetected) ? d.graphInsidersDetected : null,
    insiderNetworks: nets ? nets.length : null,
    insiderHolding: nets ? nets.reduce((a, n) => a + (n.currentHolding || 0), 0) : null,
    launchpad: d.launchpad && d.launchpad.name ? d.launchpad.name : null,
    rugged: !!d.rugged,
    openSource: null, // Solana 无开源验证口径，用权限状态替代
    taxModifiable: null, blacklisted: d.rugged ? true : null,
  });
}
async function radarFetchSec(chain, address) {
  const key = radarSecKey(chain, address);
  const cur = radarSec[key];
  if (cur && (cur.loading || Date.now() - (cur.checkedAt || 0) < 600000)) return cur;
  radarSec[key] = { loading: true };
  try {
    radarSec[key] = chain === "solana" ? await radarSecSolana(address)
      : await radarSecEvm(chain === "bsc" ? 56 : chain === "base" ? 8453 : 1, address);
  } catch (e) {
    // Solana RugCheck 挂了用 GoPlus 补权限项（无 LP/持有人，标待接入）
    if (chain === "solana") {
      try {
        const r = await fetch("https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=" + encodeURIComponent(address));
        const d = await r.json();
        const t = d && d.result && d.result[address];
        if (!t) throw new Error("GoPlus 无数据");
        const st = (o) => o && o.status === "1" ? "hard" : o && o.status === "0" ? "ok" : "unknown";
        radarSec[key] = radarSecVerdict([
          { label: "铸币权限", value: st(t.mintable) === "hard" ? "未放弃" : "已放弃/待核实", level: st(t.mintable) },
          { label: "冻结权限", value: st(t.freezable) === "hard" ? "未放弃" : "已放弃/待核实", level: st(t.freezable) },
          { label: "LP 锁定/集中度/持有人", value: "待接入（RugCheck 不可达）", level: "unknown" },
        ], "GoPlus solana token_security（RugCheck 兜底失败后）");
      } catch (e2) {
        radarSec[key] = { status: "unknown", hard: [], watch: [], unknown: ["全部"], items: [],
          source: "待接入", checkedAt: Date.now(), error: String(e && e.message || e) };
      }
    } else {
      radarSec[key] = { status: "unknown", hard: [], watch: [], unknown: ["全部"], items: [],
        source: "待接入", checkedAt: Date.now(), error: String(e && e.message || e) };
    }
  }
  radarApplySecDowngrade();
  if (radarTab === "dogs") radarRender();
  return radarSec[key];
}
/* 硬伤未过最高 C：降级并标注原因；查不到不降级。原等级存 baseGrade 供落账。 */
function radarApplySecDowngrade() {
  if (!radarDogs || !radarDogs.signals) return;
  let changed = false;
  radarDogs.signals.forEach((s) => {
    if (!s.baseGrade) s.baseGrade = s.grade;
    const sec = radarSec[radarSecKey(s.chain, s.address)];
    if (sec && sec.status === "hard" && s.grade !== "C") {
      s.grade = "C"; changed = true;
      const note = "安全检查硬伤未过（" + sec.hard.join("；") + "），由 " + s.baseGrade + " 降 C，只记录不推送";
      if (!(s.reasons || []).includes(note)) s.reasons = (s.reasons || []).concat([note]);
    }
  });
  if (changed) radarDogs.signals.sort(radarDogCmp);
}
async function radarSecScanQueue() {
  if (!radarDogs || !radarDogs.signals) return;
  const front = radarDogs.signals.filter((s) => !s.promoted && !s.stale &&
    (s.grade === "A" || s.grade === "B")).slice(0, RADAR_SEC.queueScanMax);
  for (let i = 0; i < front.length; i += 4)
    await Promise.all(front.slice(i, i + 4).map((s) => radarFetchSec(s.chain, s.address).catch(() => null)));
}
function radarSecChip(s) {
  const sec = radarSec[radarSecKey(s.chain, s.address)];
  if (!sec) return '<span class="sig-chip">安全检查未查</span>';
  if (sec.loading) return '<span class="sig-chip">安全检查中…</span>';
  if (sec.status === "hard") return '<span class="sig-chip bad">安全硬伤 · 已降 C</span>';
  if (sec.status === "watch") return '<span class="sig-chip">安全观察项 ' + sec.watch.length + " 项</span>";
  if (sec.status === "unknown") return '<span class="sig-chip">安全检查待接入 · 未查</span>';
  return '<span class="sig-chip ok">安全检查通过</span>';
}
function radarSecHtml(s) {
  const sec = radarSec[radarSecKey(s.chain, s.address)];
  if (!sec || sec.loading)
    return "<div><span>安全检查</span><div>" + (sec ? "检测中（GoPlus/RugCheck 浏览器直连）…" : "未查（展开后自动检测）") + "</div></div>";
  if (sec.status === "unknown" && !sec.items.length)
    return "<div><span>安全检查</span><div>待接入：检测源不可达（" + escHtml(sec.error || "") +
      "），未查不等于通过，不因此降级。北京时间 " + bjDateTime(sec.checkedAt) + "</div></div>";
  const mark = (lv) => lv === "hard" ? "✕ 硬伤" : lv === "watch" ? "△ 观察" : lv === "unknown" ? "？待接入" : "✓";
  const summary = sec.status === "hard" ? "安全硬伤：" + escHtml((sec.hard || []).join("；"))
    : sec.status === "watch" ? "安全观察：" + escHtml((sec.watch || []).join("；"))
    : sec.status === "ok" ? "检查通过：蜜罐/买卖税/铸币冻结权限/LP 锁定/前十集中度/持有人 已核无硬伤"
    : "安全检查状态：" + escHtml(sec.status || "待接入");
  return "<div><span>安全检查</span><div>" + summary +
    '<details class="radar-subfold"><summary>检查明细（' + sec.items.length + ' 项）</summary>' +
    '<div class="sec-grid">' + sec.items.map((x) =>
      '<span class="sec-item sec-' + escHtml(x.level || "ok") + '">' + mark(x.level) + " " +
      escHtml(x.label) + " " + escHtml(x.value) + "</span>").join("") + "</div>" +
    '<p class="sec-src">来源：' + escHtml(sec.source) + " · 检测于北京时间 " + bjDateTime(sec.checkedAt) +
    " · 阈值：税&gt;" + RADAR_SEC.taxHardPct + "% 硬伤、前十&gt;" + RADAR_SEC.top10HardPct +
    "% 硬伤、LP 锁定&lt;" + RADAR_SEC.lpLockedHardPct + "% 硬伤、铸币/冻结未放弃硬伤；硬伤未过最高 C。</p></details></div></div>";
}

/* 一键跳转交易：只跳白名单域名，带合约与链参数，不内嵌外链表单 */
const RADAR_TRADE_HOSTS = ["gmgn.ai", "photon-sol.tinyastro.io", "pancakeswap.finance", "app.uniswap.org",
  "binance.com", "www.binance.com", "solscan.io", "bscscan.com", "etherscan.io", "basescan.org"];
function radarTradeLinks(chainRaw, address, pairAddress, isAlpha) {
  if (!address) return "";
  const chain = String(chainRaw || "").toLowerCase();
  const a = encodeURIComponent(address);
  const links = [];
  const add = (label, url) => { try { if (RADAR_TRADE_HOSTS.includes(new URL(url).hostname)) links.push([label, url]); } catch (e) {} };
  if (chain === "solana") {
    add("GMGN 交易", "https://gmgn.ai/sol/token/" + a);
    if (pairAddress) add("Photon 交易", "https://photon-sol.tinyastro.io/en/lp/" + encodeURIComponent(pairAddress));
    add("Solscan", "https://solscan.io/token/" + a);
  } else if (chain === "bsc" || chain === "bnb") {
    add("GMGN 交易", "https://gmgn.ai/bsc/token/" + a);
    add("PancakeSwap", "https://pancakeswap.finance/swap?outputCurrency=" + a + "&chain=bsc");
    add("BscScan", "https://bscscan.com/token/" + a);
  } else if (chain === "ethereum" || chain === "eth") {
    add("GMGN 交易", "https://gmgn.ai/eth/token/" + a);
    add("Uniswap", "https://app.uniswap.org/swap?outputCurrency=" + a + "&chain=ethereum");
    add("Etherscan", "https://etherscan.io/token/" + a);
  } else if (chain === "base") {
    add("GMGN 交易", "https://gmgn.ai/base/token/" + a);
    add("Uniswap", "https://app.uniswap.org/swap?outputCurrency=" + a + "&chain=base");
    add("BaseScan", "https://basescan.org/token/" + a);
  }
  if (isAlpha) {
    const seg = chain === "solana" ? "solana" : chain === "ethereum" || chain === "eth" ? "ethereum" : chain;
    add("币安 Alpha", "https://www.binance.com/en/alpha/" + seg + "/" + a);
  }
  if (!links.length && !isAlpha)
    return '<div class="sig-actions"><button type="button" data-radar-copy="' + escHtml(address) + '">复制合约</button></div>';
  return '<div class="sig-actions">' + links.map(([label, url]) =>
    '<a class="radar-trade-link" href="' + escHtml(url) + '" target="_blank" rel="noopener">' + label + " →</a>").join("") +
    '<button type="button" data-radar-copy="' + escHtml(address) + '">复制合约</button></div>';
}

async function radarDexJson(url) {
  const r = await fetch(url, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error("DexScreener http " + r.status);
  return r.json();
}
/* 带状态抓取（源状态可见）：返回 ok/HTTP/条目数/错误，失败重试 retries 次，
   不把限流/失败伪装成空数据。 */
async function radarFetchJsonStatus(url, retries, opts) {
  let last = { ok: false, status: null, data: null, error: "unknown" };
  for (let i = 0; i <= (retries || 0); i++) {
    try {
      const r = opts && opts.gt
        ? await radarGtGate(() => fetchTimeout(url, { headers: { accept: "application/json;version=20230302" } }, 10000))
        : await fetchTimeout(url, { headers: { accept: "application/json" } }, 12000);
      if (r.ok) return { ok: true, status: r.status, data: await r.json(), error: null };
      last = { ok: false, status: r.status, data: null,
        error: "http " + r.status + (r.status === 429 ? "（限流）" : "") };
      if (r.status !== 429 && r.status !== 503) break;
    } catch (e) {
      last = { ok: false, status: null, data: null, error: String(e && e.message || e) };
    }
    if (i < (retries || 0)) await new Promise((res) => setTimeout(res, 500 * (i + 1)));
  }
  return last;
}
/* 发行平台/状态分档（Gate 打金狗口径）：内盘进度 GT launchpad graduation_percentage
   <50% 新池 / 50–99% 临近上线 / 100% 或 completed 已上线 DEX；无进度时新池流按
   池龄≤30分钟=新池、流动性≥$20k=临近上线（我们定的口径，页面标注），
   DexScreener 已建档对默认已上线 DEX。 */
function radarPlatformLabel(s) {
  const info = radarTokenInfo[radarSecKey(s.chain, s.address)];
  const sec = radarSec[radarSecKey(s.chain, s.address)];
  if (sec && sec.extra && sec.extra.launchpad) return sec.extra.launchpad;
  const d = String(s.dexId || "").toLowerCase();
  if (d.includes("pump-fun") || d === "pumpfun") return "pump.fun";
  if (d.includes("four-meme") || d === "fourmeme") return "four.meme";
  if (d.includes("pumpswap")) return "PumpSwap";
  if (d.includes("pancakeswap")) return "PancakeSwap";
  if (d.includes("raydium")) return "Raydium";
  if (d.includes("uniswap")) return "Uniswap";
  if (info && info.categories && info.categories.length) return info.categories[0];
  return s.dexId || "待接入";
}
function radarDogStage(s) {
  const info = radarTokenInfo[radarSecKey(s.chain, s.address)];
  const g = info && info.graduation;
  if (info && (info.completed || (g != null && g >= 100))) return { stage: "dex", label: "已上线 DEX", grad: 100 };
  if (g != null) return g >= 50 ? { stage: "near", label: "临近上线", grad: g } : { stage: "new", label: "新池", grad: g };
  const d = String(s.dexId || "").toLowerCase();
  if (d.includes("pump-fun") || d.includes("four-meme") || d === "pumpfun")
    return { stage: (s.liquidityUsd || 0) >= 20000 ? "near" : "new",
      label: (s.liquidityUsd || 0) >= 20000 ? "临近上线" : "新池", grad: null, approx: true };
  if (s.fromNewPools) {
    const ageMin = s.pairCreatedAt ? (Date.now() - s.pairCreatedAt) / 60000 : null;
    if ((s.liquidityUsd || 0) >= 20000 && ageMin != null && ageMin > 30)
      return { stage: "near", label: "临近上线", grad: null, approx: true };
    return { stage: "new", label: "新池", grad: null, approx: true };
  }
  return { stage: "dex", label: "已上线 DEX", grad: null };
}
function radarSocialLinks(s) {
  const out = [];
  const seen = new Set();
  const add = (label, url) => {
    if (!url || seen.has(url)) return;
    try { const u = new URL(url); if (u.protocol !== "https:") return; } catch (e) { return; }
    seen.add(url); out.push([label, url]);
  };
  (s.socials || []).forEach(([label, url]) => add(label, url));
  const info = radarTokenInfo[radarSecKey(s.chain, s.address)];
  if (info) {
    (info.websites || []).forEach((u) => add("官网", u));
    if (info.twitter) add("X", "https://x.com/" + info.twitter);
    if (info.telegram) add("Telegram", "https://t.me/" + info.telegram);
  }
  return out.slice(0, 4);
}
/* GT 请求节流门：免费限流约30次/分钟/IP，进页突发(new_pools+info+迷你图)必爆。
   全局串行错峰(间隔>=350ms)，展开卡优先插队；失败退避重试见 radarFetchKline。 */
let radarGtQueue = [], radarGtBusy = false, radarGtLastAt = 0;
function radarGtGate(fn, priority) {
  return new Promise((resolve, reject) => {
    const job = { fn, resolve, reject };
    if (priority) radarGtQueue.unshift(job); else radarGtQueue.push(job);
    radarGtPump();
  });
}
async function radarGtPump() {
  if (radarGtBusy) return;
  const job = radarGtQueue.shift();
  if (!job) return;
  radarGtBusy = true;
  const wait = Math.max(0, 350 - (Date.now() - radarGtLastAt));
  if (wait) await new Promise((r) => setTimeout(r, wait));
  radarGtLastAt = Date.now();
  try { job.resolve(await job.fn()); } catch (e) { job.reject(e); }
  radarGtBusy = false;
  radarGtPump();
}
async function radarFetchTokenInfo(chain, address, priority) {
  const key = radarSecKey(chain, address);
  const cur = radarTokenInfo[key];
  if (cur && (cur.loading || Date.now() - (cur.fetchedAtMs || 0) < 300000)) return cur;
  radarTokenInfo[key] = Object.assign({}, cur || {}, { loading: true });
  try {
    const r = await radarGtGate(() => fetchTimeout("https://api.geckoterminal.com/api/v2/networks/" + radarGtNetwork(chain) +
      "/tokens/" + encodeURIComponent(address) + "/info",
      { headers: { accept: "application/json;version=20230302" } }, 10000), priority);
    if (!r.ok) throw new Error("GeckoTerminal info http " + r.status);
    const d = await r.json();
    const a = (d && d.data && d.data.attributes) || {};
    const lp = a.launchpad_details || {};
    radarTokenInfo[key] = {
      loading: false, fetchedAtMs: Date.now(),
      graduation: lp.graduation_percentage != null && isFinite(Number(lp.graduation_percentage))
        ? Number(lp.graduation_percentage) : null,
      completed: !!lp.completed,
      developerAddress: a.developer_address || null,
      developerPct: a.developer_holding_percentage != null && isFinite(Number(a.developer_holding_percentage))
        ? Number(a.developer_holding_percentage) : null,
      image: a.image_url || null,
      websites: Array.isArray(a.websites) ? a.websites : [],
      twitter: a.twitter_handle || null, telegram: a.telegram_handle || null,
      categories: Array.isArray(a.categories) ? a.categories : [],
      holdersCount: a.holders && isFinite(Number(a.holders.count)) && Number(a.holders.count) > 0
        ? Number(a.holders.count) : null, // GT holders.count 新币多为 null，null 不显示假数
      source: "GeckoTerminal token info",
    };
  } catch (e) {
    radarTokenInfo[key] = Object.assign({}, cur || {}, { loading: false, error: String(e && e.message || e),
      fetchedAtMs: Date.now() });
  }
  if (radarTab === "dogs") radarRender();
  return radarTokenInfo[key];
}
/* 队列前排 + 内盘平台信号批量补 GT info（毕业进度/开发者/社交），限流分批 */
async function radarInfoScanQueue() {
  if (!radarDogs || !radarDogs.signals) return;
  const targets = radarDogs.signals.filter((s) => {
    const d = String(s.dexId || "").toLowerCase();
    return s.fromNewPools || d.includes("pump") || d.includes("four-meme") || s.grade === "A";
  }).slice(0, 12);
  for (let i = 0; i < targets.length; i += 2)
    await Promise.all(targets.slice(i, i + 2).map((s) => radarFetchTokenInfo(s.chain, s.address).catch(() => null)));
}
async function radarFetchDogsDirect() {
  const CHAINS = RADAR_CHAINS.map(([k]) => k);
  const fetchedAt = new Date().toISOString();
  const sourcesStatus = [];
  const chainStatus = CHAINS.map((chain) => ({ chain, ok: false, source: "", count: 0, error: null, fetchedAt }));
  const csOf = (chain) => chainStatus.find((x) => x.chain === chain);
  const failedChains = new Set(); let gtRawCount = 0;
  const prevDogs = (typeof radarDogs !== "undefined" && radarDogs && radarDogs.ok)
    ? radarDogs : radarLoadDogsPrev();
  const [profR, boostR] = await Promise.all([
    radarFetchJsonStatus("https://api.dexscreener.com/token-profiles/latest/v1", 1),
    radarFetchJsonStatus("https://api.dexscreener.com/token-boosts/latest/v1", 1),
  ]);
  const profiles = profR.ok && Array.isArray(profR.data) ? profR.data : [];
  const boosts = boostR.ok && Array.isArray(boostR.data) ? boostR.data : [];
  sourcesStatus.push(
    { source: "DexScreener token-profiles", ok: profR.ok, status: profR.status, count: profiles.length, error: profR.error, fetchedAt },
    { source: "DexScreener token-boosts", ok: boostR.ok, status: boostR.status, count: boosts.length, error: boostR.error, fetchedAt });
  const byChain = {};
  CHAINS.forEach((c) => byChain[c] = new Map());
  const add = (item, source) => {
    if (!item || !CHAINS.includes(item.chainId) || !item.tokenAddress) return;
    const m = byChain[item.chainId];
    if (!m.has(item.tokenAddress)) m.set(item.tokenAddress, { sources: new Set(), icon: item.icon || null, links: item.links || [] });
    m.get(item.tokenAddress).sources.add(source);
  };
  (Array.isArray(profiles) ? profiles : []).forEach((x) => add(x, "DexScreener 最新代币资料"));
  (Array.isArray(boosts) ? boosts : []).forEach((x) => add(x, "DexScreener Boost 推广位（付费曝光，非信号背书）"));
  const signals = [];
  let anyPairs = false;
  for (const chain of CHAINS) {
    const cs = csOf(chain);
    const addrs = Array.from(byChain[chain].keys()).slice(0, 30);
    const best = new Map();
    const batchErrors = [];
    // tokens/v1 拆 15/批、单批失败重试 2 次，单链失败不影响其他链
    for (let i = 0; i < addrs.length; i += 15) {
      const r = await radarFetchJsonStatus(
        "https://api.dexscreener.com/tokens/v1/" + chain + "/" + addrs.slice(i, i + 15).join(","), 2);
      if (!r.ok) { batchErrors.push(r.error); continue; }
      anyPairs = true;
      (Array.isArray(r.data) ? r.data : []).forEach((p) => {
        if (!p.baseToken || !p.baseToken.address) return;
        const cur = best.get(p.baseToken.address); // 同地址多池只取流动性最高池
        const liq = (p.liquidity && p.liquidity.usd) || 0;
        if (!cur || liq > ((cur.liquidity && cur.liquidity.usd) || 0)) best.set(p.baseToken.address, p);
      });
    }
    if (addrs.length) {
      cs.source = "DexScreener tokens/v1";
      cs.ok = batchErrors.length === 0;
      cs.error = batchErrors.length ? batchErrors.join("；") : null;
      if (batchErrors.length) failedChains.add(chain);
    } else {
      cs.ok = profR.ok || boostR.ok;
      cs.source = "DexScreener（本链本轮无新地址）";
      if (!profR.ok && !boostR.ok) failedChains.add(chain); // 双源失败不是无新币，进兜底
    }
    best.forEach((p, addr) => {
      const meta = byChain[chain].get(addr) || { sources: new Set(), icon: null, links: [] };
      const g = radarGradeDog(p);
      const socials = [];
      ((p.info && p.info.websites) || []).forEach((w) => socials.push(["官网", w.url || w]));
      ((p.info && p.info.socials) || []).forEach((x) => socials.push(
        [x.type === "twitter" ? "X" : x.type === "telegram" ? "Telegram" : x.type, x.url]));
      (meta.links || []).forEach((l) => socials.push(
        [l.type === "twitter" ? "X" : l.type === "telegram" ? "Telegram" : l.type === "website" ? "官网" : l.type, l.url]));
      signals.push({
        chain, address: addr,
        symbol: p.baseToken.symbol || "?", name: p.baseToken.name || "",
        icon: (p.info && p.info.imageUrl) || meta.icon || null, socials,
        priceUsd: p.priceUsd != null ? Number(p.priceUsd) : null,
        liquidityUsd: g.liq,
        marketCap: p.marketCap != null ? p.marketCap : (p.fdv != null ? p.fdv : null),
        marketCapKind: p.marketCap != null ? "市值" : (p.fdv != null ? "FDV" : null),
        volumeH1: g.volH1,
        volumeH24: p.volume && typeof p.volume.h24 === "number" ? p.volume.h24 : null,
        changeH1: p.priceChange && typeof p.priceChange.h1 === "number" ? p.priceChange.h1 : null,
        changeH24: p.priceChange && typeof p.priceChange.h24 === "number" ? p.priceChange.h24 : null,
        changeM5: p.priceChange && typeof p.priceChange.m5 === "number" ? p.priceChange.m5 : null,
        buysH1: p.txns && p.txns.h1 ? p.txns.h1.buys : null,
        sellsH1: p.txns && p.txns.h1 ? p.txns.h1.sells : null,
        buysH24: p.txns && p.txns.h24 ? p.txns.h24.buys : null,
        sellsH24: p.txns && p.txns.h24 ? p.txns.h24.sells : null,
        pairCreatedAt: p.pairCreatedAt || null,
        dexId: p.dexId || null, pairAddress: p.pairAddress || null, url: p.url || null,
        priceSource: "DexScreener 单池（pairAddress）", holdersCount: null,
        holdersNote: "持有人数据待接入（新池/无源）",
        chase: g.chase, thinPool: g.thin, thinLabel: g.thinLabel, fetchedAt, stale: false,
        promoted: Array.from(meta.sources).some((x) => /Boost/.test(x)),
        sources: Array.from(meta.sources), grade: g.grade, risk: g.risk, reasons: g.reasons,
      });
    });
    cs.count = signals.filter((x) => x.chain === chain).length;
  }
  // GT new_pools 新池流（四链浏览器直连，失败不拖垮队列）
  const seenKey = new Set(signals.map((s) => radarSecKey(s.chain, s.address)));
  await Promise.all(CHAINS.map(async (chain) => {
    const cs = csOf(chain);
    try {
      const r = await radarFetchJsonStatus("https://api.geckoterminal.com/api/v2/networks/" + radarGtNetwork(chain) +
        "/new_pools?include=base_token&page=1", 1, { gt: true });
      const pools = r.ok && r.data && Array.isArray(r.data.data) ? r.data.data : [];
      sourcesStatus.push({ source: "GeckoTerminal new_pools·" + chain, ok: r.ok, status: r.status,
        count: pools.length, error: r.error, fetchedAt });
      gtRawCount += pools.length;
      if (!r.ok) {
        cs.error = [cs.error, "GT new_pools " + r.error].filter(Boolean).join("；");
        cs.ok = false;
        failedChains.add(chain);
        return;
      }
      const d = r.data;
      const inc = {};
      (d.included || []).forEach((x) => inc[x.id] = x.attributes || {});
      (d.data || []).slice(0, 20).forEach((pool) => {
        const a = pool.attributes || {}, rel = pool.relationships || {};
        const btId = rel.base_token && rel.base_token.data && rel.base_token.data.id;
        const bt = inc[btId] || {};
        const addr = bt.address || (btId ? btId.split("_").slice(1).join("_") : null);
        if (!addr || seenKey.has(radarSecKey(chain, addr))) return;
        seenKey.add(radarSecKey(chain, addr));
        const num = (v) => v != null && isFinite(Number(v)) ? Number(v) : null;
        const tx = (a.transactions && a.transactions.h1) || {};
        const fakePair = {
          liquidity: { usd: num(a.reserve_in_usd) }, volume: { h1: num(a.volume_usd && a.volume_usd.h1) || 0 },
          txns: { h1: { buys: tx.buys || 0, sells: tx.sells || 0 } },
          priceChange: {
            h1: num(a.price_change_percentage && a.price_change_percentage.h1),
            h24: num(a.price_change_percentage && a.price_change_percentage.h24),
          },
          pairCreatedAt: a.pool_created_at ? Date.parse(a.pool_created_at) : null,
        };
        const g = radarGradeDog(fakePair);
        signals.push({
          chain, address: addr, symbol: bt.symbol || (a.name || "?").split(" / ")[0],
          name: bt.name || "", icon: bt.image_url || null, socials: [],
          priceUsd: num(a.base_token_price_usd), liquidityUsd: g.liq,
          marketCap: num(a.market_cap_usd) != null ? num(a.market_cap_usd) : num(a.fdv_usd),
          marketCapKind: num(a.market_cap_usd) != null ? "市值" : (num(a.fdv_usd) != null ? "FDV" : null),
          volumeH1: g.volH1, volumeH24: num(a.volume_usd && a.volume_usd.h24),
          changeH1: num(a.price_change_percentage && a.price_change_percentage.h1),
          changeH24: num(a.price_change_percentage && a.price_change_percentage.h24),
          changeM5: num(a.price_change_percentage && a.price_change_percentage.m5),
          buysH1: tx.buys != null ? tx.buys : null, sellsH1: tx.sells != null ? tx.sells : null,
          buysH24: a.transactions && a.transactions.h24 ? a.transactions.h24.buys : null,
          sellsH24: a.transactions && a.transactions.h24 ? a.transactions.h24.sells : null,
          pairCreatedAt: fakePair.pairCreatedAt,
          dexId: rel.dex && rel.dex.data ? rel.dex.data.id : null,
          pairAddress: a.address || null, url: null, fromNewPools: true,
          priceSource: "GeckoTerminal 单池（pairAddress）", holdersCount: null,
          holdersNote: "持有人数据待接入（新池/无源）",
          chase: g.chase, thinPool: g.thin, thinLabel: g.thinLabel, fetchedAt, stale: false,
          promoted: false,
          sources: ["GeckoTerminal new_pools 新池流"], grade: g.grade, risk: g.risk, reasons: g.reasons,
        });
      });
      cs.count = signals.filter((x) => x.chain === chain).length;
      cs.source = [cs.source, "GT new_pools"].filter(Boolean).join(" + ");
      // cs.ok 保持 Dex 段结果（与后端同口径）：GT 成功不掩盖 Dex 段失败
      //（旧版 cs.ok=true 恒真，base/eth 丢链时链状态仍显示正常）
    } catch (e) {
      sourcesStatus.push({ source: "GeckoTerminal new_pools·" + chain, ok: false, status: null,
        count: 0, error: String(e && e.message || e), fetchedAt });
      cs.error = [cs.error, "GT new_pools " + String(e && e.message || e)].filter(Boolean).join("；");
      failedChains.add(chain);
    }
  }));
  // 丢链缓存兜底（与后端同口径）：失败链沿用上一轮信号 ≤10 分钟，标 stale+cachedAt
  // 沉底不混排；无缓存/超 10 分钟如实空缺。stale 信号保留原始 cachedAt 防无限续命。
  CHAINS.forEach((chain) => {
    const cs = csOf(chain);
    // 只对本链源失败的链兜底（与后端同口径）；源正常但 0 条是真实空缺不塞旧值
    if (!failedChains.has(chain)) return;
    const prev = (prevDogs && prevDogs.signals) || [];
    const curKeys = new Set(signals.map((s) => radarSecKey(s.chain, s.address)));
    let added = 0, oldestOrig = null;
    prev.filter((s) => s.chain === chain).forEach((s) => {
      const origAt = s.cachedAt ? Date.parse(s.cachedAt)
        : Date.parse(s.fetchedAt || (prevDogs && prevDogs.fetchedAt) || "");
      if (!origAt || Date.now() - origAt > 600000) return;
      if (curKeys.has(radarSecKey(chain, s.address)) || added >= 20) return;
      signals.push(Object.assign({}, s, { stale: true, cachedAt: new Date(origAt).toISOString() }));
      if (oldestOrig == null || origAt < oldestOrig) oldestOrig = origAt;
      added++;
    });
    if (added) {
      cs.stale = true; cs.cachedAt = new Date(oldestOrig).toISOString();
      cs.staleNote = "本轮缺席·沿用缓存 " + radarHm(oldestOrig) + "（北京时间，stale " + added + " 条沉底）";
    } else if (prev.some((s) => s.chain === chain)) {
      cs.error = [cs.error, "缓存超 10 分钟不再沿用"].filter(Boolean).join("；");
    }
  });
  if (!anyPairs && !signals.length) throw new Error("直连各源无返回（" +
    sourcesStatus.filter((x) => !x.ok).map((x) => x.source + " " + x.error).join("；") + "）");
  return { ok: true, source: "DexScreener 公开 API + GeckoTerminal new_pools（SOL/BSC/Base/ETH，浏览器直连）",
    fetchedAt, sourcesStatus, chainStatus, stale: false,
    note: "流动性不足（<$30k）/成交量不足·防假流动性（1h量<$10k）/双低才标薄池双低，与追高（24h≥+200% 或池龄<1h 且 1h≥+50%）降 C 只记录、不进首屏 A/B；A 须无高危标签。DexScreener Boost 为付费推广，卡面明示、排序降权、不作背书。单源最高 A，S 需独立来源共振。聪明钱/KOL 无免费源待接入，不编条目。状态分档：内盘进度<50% 新池 / 50–99% 临近上线 / 100% 已上线 DEX（GT graduation_percentage）；无进度按池龄/流动性近似并标注。",
    rawCount: profiles.length + boosts.length + gtRawCount,
    signals: (() => {
      const deduped = radarAnnotateDogs(signals, fetchedAt);
      radarSaveDogsPrev(deduped, fetchedAt); // 截断前全量落快照，靠后链不被 slice 截掉兜底源
      const out = deduped.slice(0, 80);
      // 链状态条目数与实际返回队列对齐（截断前计数会与筛选计数对不上）
      chainStatus.forEach((cs) => { cs.count = out.filter((x) => x.chain === cs.chain).length; });
      return out;
    })(),
    independentCount: signals.filter((s) => !s.stale).length,
    staleCount: signals.filter((s) => s.stale).length };
}
let radarDogsLoading = false;
async function radarFetchDogs() {
  if (radarDogsLoading) return;
  radarDogsLoading = true;
  try {
    radarDogs = await radarFetchDogsDirect();
    radarApplySecDowngrade();
  } catch (e1) {
    try {
      const r = await fetchTimeout("/api/radar-dogs", null, 12000);
      const d = await r.json();
      if (!d || !d.ok) throw new Error((d && d.error) || ("http " + r.status));
      d.signals = radarAnnotateDogs(d.signals || [], d.fetchedAt);
      radarSaveDogsPrev(d.signals, d.fetchedAt);
      radarDogs = d;
    } catch (e2) {
      const err = "直连 " + String(e1 && e1.message || e1) + "；站内接口 " + String(e2 && e2.message || e2);
      // 刷新失败保留上一轮信号与已展开 K 线，只标注过期，不整列消失
      if (radarDogs && radarDogs.ok && (radarDogs.signals || []).length)
        radarDogs = Object.assign({}, radarDogs, { staleError: err });
      else radarDogs = { ok: false, signals: [], error: err };
    }
  } finally { radarDogsLoading = false; }
  if (radarTab === "dogs") radarRender();
  radarSyncFirstSeen();
  radarSecScanQueue(); radarInfoScanQueue();
}
async function radarFetchKlineDirect(chain, pool, tf, priority) {
  const spec = RADAR_TF_SPEC[tf] || RADAR_TF_SPEC["15m"];
  const api = "https://api.geckoterminal.com/api/v2/networks/" + radarGtNetwork(chain) +
    "/pools/" + pool + "/ohlcv/" + spec[0] + "?aggregate=" + spec[1] + "&limit=500";
  const r = await radarGtGate(() => fetchTimeout(api, { headers: { accept: "application/json;version=20230302" } }, 12000), priority);
  if (!r.ok) throw new Error("GeckoTerminal http " + r.status);
  const data = await r.json();
  const list = data && data.data && data.data.attributes && data.data.attributes.ohlcv_list;
  if (!Array.isArray(list) || !list.length)
    throw new Error("GeckoTerminal 无该池 K 线（新池可能尚未收录）");
  const candles = list
    .filter((c) => Array.isArray(c) && c.length >= 6 && c.every((x) => isFinite(x)))
    .map((c) => ({ t: c[0], o: c[1], h: c[2], l: c[3], c: c[4], v: c[5] }))
    .sort((a, b) => a.t - b.t);
  if (!candles.length) throw new Error("GeckoTerminal K 线数据为空");
  return { ok: true, chain, pool, interval: tf, source: "GeckoTerminal·单池口径（浏览器直连）",
    fetchedAt: new Date().toISOString(), candles };
}
async function radarFetchKline(chain, pool, force, tf, priority, token) {
  // token 供服务端 OKX DEX 聚合兜底；调用方没传时按链+池从已加载信号反查
  if (!token) {
    const poolSig = radarDogs && radarDogs.signals && radarDogs.signals.find((x) => x.chain === chain && x.pairAddress === pool);
    const snap = radarOpenDogSnapshot && radarOpenDogSnapshot.chain === chain && radarOpenDogSnapshot.pairAddress === pool ? radarOpenDogSnapshot : null;
    const sig = poolSig || snap;
    if (sig) token = sig.address || (sig.contract && sig.contract.address) || "";
  }
  tf = tf || radarKlineTf;
  const key = chain + ":" + pool + ":" + tf;
  const cur = radarKline[key];
  if (cur && cur.loading) return;
  // 成功 5 分钟内不重拉；失败态退避自动重试(30s起翻倍封顶240s)，不进永久缓存
  if (!force && cur && cur.ok && Date.now() - (cur.fetchedAtMs || 0) < 300000) return;
  if (!force && cur && !cur.ok && cur.nextRetryAt && Date.now() < cur.nextRetryAt) return;
  // 保留旧 K 线继续展示（标注更新中），不因刷新/切周期 loading 让图消失
  radarKline[key] = cur && cur.candles && cur.candles.length
    ? Object.assign({}, cur, { loading: true }) : { loading: true };
  try {
    const d = await radarFetchKlineDirect(chain, pool, tf, priority);
    d.fetchedAtMs = Date.now(); d.fails = 0;
    radarKline[key] = d;
  } catch (e1) {
    try {
      const r = await fetchTimeout("/api/radar-kline?chain=" + encodeURIComponent(chain) + "&pool=" + encodeURIComponent(pool) + "&tf=" + encodeURIComponent(tf) + (token ? "&token=" + encodeURIComponent(token) : ""));
      const d = await r.json();
      if (!d || !d.ok) throw new Error((d && d.error) || ("http " + r.status));
      d.fetchedAtMs = Date.now(); d.fails = 0;
      radarKline[key] = d;
    } catch (e2) {
      const err = "直连 " + String(e1 && e1.message || e1) + "；站内接口 " + String(e2 && e2.message || e2);
      const prev = radarKline[key];
      const fails = ((cur && cur.fails) || 0) + 1;
      const backoff = Math.min(240000, 30000 * Math.pow(2, fails - 1));
      radarKline[key] = prev && prev.candles && prev.candles.length
        ? Object.assign({}, prev, { loading: false, staleError: err, fails, nextRetryAt: Date.now() + backoff })
        : { ok: false, candles: [], error: err, fails, nextRetryAt: Date.now() + backoff };
      setTimeout(() => { if (radarTab === "dogs") radarFetchKline(chain, pool, false, tf, priority, token); }, backoff + 500);
    }
  }
  if (radarTab === "dogs") radarRender();
}
/* 持有人三态：安全检查（RugCheck totalHolders / GoPlus holder_count）优先，
   其次 GT token info holders.count（成熟币有、新币多 null 实测），都没有标待接入。
   DexScreener 免钥 pair/profile 无 holders 字段（实测），不编。 */
function radarDogHolders(s) {
  const sec = radarSec[radarSecKey(s.chain, s.address)];
  const ex = (sec && sec.extra) || {};
  if (ex.holderCount != null && isFinite(ex.holderCount))
    return { n: ex.holderCount, text: "持有人 " + Number(ex.holderCount).toLocaleString("en-US") +
      (ex.holderCount < 100 ? " · watch（<100）" : "") + "（" + (ex.holderSource || "安全检查") + "）" };
  const info = radarTokenInfo[radarSecKey(s.chain, s.address)];
  if (info && info.holdersCount != null)
    return { n: info.holdersCount, text: "持有人 " + Number(info.holdersCount).toLocaleString("en-US") +
      (info.holdersCount < 100 ? " · watch（<100）" : "") + "（GeckoTerminal）" };
  if (s.holdersCount != null)
    return { n: s.holdersCount, text: "持有人 " + Number(s.holdersCount).toLocaleString("en-US") +
      (s.holdersCount < 100 ? " · watch（<100）" : "") };
  return { n: null, text: "持有人数据待接入（新池/无源）" };
}
/* 火标真实热度条件：1h量≥$100k 或 1h涨幅≥50%，无则不标（口径写在队列说明） */
const radarDogHot = (s) => (s.volumeH1 != null && s.volumeH1 >= 100000) || (s.changeH1 != null && s.changeH1 >= 50);
/* 实时状态行真实计时：以信号 fetchedAt 为准 */
function radarDogsUpdatedText() {
  const at = radarDogs && radarDogs.fetchedAt ? Date.parse(radarDogs.fetchedAt) : NaN;
  if (!isFinite(at)) return "更新于 -- · 每60s局部刷新";
  const sec = Math.max(0, Math.floor((Date.now() - at) / 1000));
  return "更新于 " + sec + " 秒前 · 每60s局部刷新";
}
/* AI 速读：展开卡时按需单次请求 /api/radar-ai（服务端复用 DashScope 环境变量），
   只传已核实事实白名单；缓存 10 分钟，失败缓存不自动重试（手动重试按钮）。 */
const radarAiFingerprint = (s) => [s.buysH1, s.sellsH1, s.volumeH1, s.liquidityUsd, s.grade].join("|");
async function radarFetchAi(s, force) {
  const key = radarSecKey(s.chain, s.address);
  const cur = radarAi[key];
  const fp = radarAiFingerprint(s);
  // 60s 刷新指纹（买卖/量/流动性/等级）变了才重拉，未变用缓存不烧额度；失败同指纹不自动重试
  if (!force && cur && cur.fp === fp && (cur.loading || Date.now() - (cur.at || 0) < 600000)) return;
  radarAi[key] = Object.assign({}, cur, { loading: true, at: Date.now(), fp });
  try {
    const r = await fetchTimeout("/api/radar-ai", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ facts: {
        chain: radarChainLabel(s.chain), symbol: s.symbol, name: s.name,
        grade: s.grade, risk: s.risk, stage: radarDogStage(s).label,
        priceUsd: s.priceUsd, marketCap: s.marketCap, liquidityUsd: s.liquidityUsd,
        volumeH1: s.volumeH1, changeM5: s.changeM5, changeH1: s.changeH1, changeH24: s.changeH24,
        buysH1: s.buysH1, sellsH1: s.sellsH1, poolAge: fmtAge(s.pairCreatedAt),
        holders: radarDogHolders(s).text, gradeBasis: radarGradeBasis(s),
      } }),
    }, 12000);
    const d = await r.json().catch(() => null);
    radarAi[key] = d && d.ok && d.text
      ? { ok: true, text: d.text, source: d.source || "", strategy: d.strategy || null, at: Date.now(), fp }
      : { ok: false, error: "AI 分析暂不可用", strategy: (d && d.strategy) || null, at: Date.now(), fp };
  } catch (e) { radarAi[key] = { ok: false, error: "AI 分析暂不可用", strategy: null, at: Date.now(), fp }; }
  if (radarTab === "dogs") radarRender();
}
function radarDogAiHtml(s) {
  const a = radarAi[radarSecKey(s.chain, s.address)];
  let body;
  if (!a || a.loading) body = "AI 速读生成中（只喂已核实事实）…";
  else if (a.ok) body = escHtml(a.text) + '<br><small>' + escHtml(a.source || "") + " · 不喊单/无目标价/不预测涨跌</small>";
  else body = "AI 分析暂不可用（无 key / 超时 / 校验未过时如实回退，不编）" +
    ' <button type="button" data-radar-ai-retry="' + escHtml(s.chain + ":" + s.address) + '">重试</button>';
  return '<details class="radar-subfold dog-ai-box" open><summary>AI 速读（已核实事实 · 客观）</summary>' +
    '<p class="sig-meta dog-ai">' + body + "</p></details>";
}
/* AI 策略行：有 AI 结果用 AI 档位；未生成/回退用规则版下一步映射档位并如实标注，不批量烧额度 */
function radarAiStrategyHtml(s, brief) {
  const a = radarAi[radarSecKey(s.chain, s.address)];
  const st = a && a.strategy;
  if (st && st.level)
    return '<p><b class="brief-ai">AI策略</b>' + escHtml(st.level) +
      (st.reason ? "（" + escHtml(st.reason) + "）" : "") +
      ' <small>AI 建议·非投资建议</small></p>';
  const lvl = /^只记录/.test(brief.next) ? "只记录" : /^可小额试/.test(brief.next) ? "小额试" : "观察";
  return '<p><b class="brief-ai">AI策略</b>' + lvl +
    ' <small>规则回退档位，展开卡生成 AI 策略 · AI 建议·非投资建议</small></p>';
}
/* 打狗实操三行：看点/风险/下一步，规则模板从真实字段拼，缺字段写待接入；
   下一步只给动作分档（小额试/观察/只记录），不调大模型、不编判断、不给目标价。 */
function radarDogBrief(s) {
  const sec = radarSec[radarSecKey(s.chain, s.address)];
  const buys = s.buysH1, sells = s.sellsH1;
  const buyPct = buys != null && sells != null && buys + sells > 0 ? Math.round(buys / (buys + sells) * 100) : null;
  const seeParts = [];
  seeParts.push(s.volumeH1 != null && s.volumeH1 > 0 ? "1h量 " + fmtMoney(s.volumeH1) : "1h量 待接入");
  seeParts.push(buyPct != null ? "买单占 " + buyPct + "%" : "买卖比 待接入");
  seeParts.push(s.liquidityUsd != null ? "流动性 " + fmtMoney(s.liquidityUsd) : "流动性 待接入");
  const naturalSources = (s.sources || []).filter((x) => !/Boost/.test(x));
  if (naturalSources.length >= 2) seeParts.push("多源共振 " + naturalSources.length + " 源（不含推广位）");
  let risk;
  if (sec && !sec.loading && sec.status === "hard") risk = "安全硬伤：" + (sec.hard[0] || "未过") + "，已降 C";
  else if (s.chase) risk = "追高风险·短期急涨（24h " + (s.changeH24 == null ? "--" : fmtPct(s.changeH24, 0)) +
    " / 1h " + (s.changeH1 == null ? "--" : fmtPct(s.changeH1, 0)) + "），不进首屏 A/B";
  else if (s.liquidityUsd == null || s.liquidityUsd < 30000 || (s.volumeH1 || 0) < 10000) {
    const liqLow = s.liquidityUsd == null || s.liquidityUsd < 30000, volLow = (s.volumeH1 || 0) < 10000;
    risk = (liqLow && volLow ? "薄池双低" : liqLow ? "流动性不足" : "成交量不足·防假流动性") +
      "：流动性 " + (s.liquidityUsd == null ? "待接入" : fmtMoney(s.liquidityUsd)) +
      " / 1h量 " + fmtMoney(s.volumeH1) + "，滑点与砸盘风险高";
  }
  else if (sec && !sec.loading && sec.status === "watch") risk = "安全观察项：" + (sec.watch[0] || "");
  else if (!sec) risk = "安全检查未查（展开自动查），未查不等于通过";
  else if (sec.loading) risk = "安全检查中…，结果出来前别动手";
  else if (sec.status === "unknown") risk = "安全检查待接入（源不可达），未查不等于通过";
  else if (buyPct != null && buyPct < 45) risk = "卖单占优（买单仅 " + buyPct + "%），承接弱";
  else if (s.pairCreatedAt && Date.now() - s.pairCreatedAt < 3600000) risk = "链上年龄 " + fmtAge(s.pairCreatedAt) + "，新池波动极大";
  else risk = "安全检查通过；" + s.risk + "风险，仓位按小额口径";
  if (s.promoted) risk = "付费推广（DexScreener Boost 付费曝光，非信号背书）；" + risk;
  if (s.stale) risk = "stale 缓存信号（本轮该链源失败沿用旧值）；" + risk;
  let next;
  if (s.stale) next = "只记录观察（stale 缓存，等本轮源恢复再看）";
  else if (s.chase) next = "只记录观察（追高风险·短期急涨，不进首屏 A/B）";
  else if (s.promoted && s.grade !== "C") next = "观察（付费推广位，不进首屏 A/B、不作背书，核合约与安全检查再说）";
  else if (s.grade === "C") next = "只记录不碰（C 级只记录不推送）";
  else if (sec && !sec.loading && sec.status === "hard") next = "只记录不碰（安全硬伤）";
  else if (!sec || sec.loading || sec.status === "unknown") next = "观察（安全未查清，先展开看检查）";
  else if (s.changeM5 != null && s.changeM5 <= -10) next = "观察（5m 急跌 " + fmtPct(s.changeM5, 1) + "，等企稳再看）";
  else if (s.grade === "A" || s.grade === "S") next = "可小额试（跳 GMGN 看盘口，本人确认）";
  else next = "观察（等量能或共振确认）";
  return { see: seeParts.join(" · "), risk, next };
}
/* 分级依据数值对照（可回看）：指标实值 vs 阈值；等级与风险两轴分开写。
   规则同 radarGradeDog：流动性不足/成交量不足/薄池双低/追高→C；A 须无高危（≥$100k、池龄≥1h）+量≥$20k+买>卖。 */
function radarGradeBasis(s) {
  const liq = s.liquidityUsd, vol = s.volumeH1, buys = s.buysH1, sells = s.sellsH1;
  const m = (v) => v == null ? "待接入" : fmtMoney(v);
  const ageMs = s.pairCreatedAt ? Date.now() - s.pairCreatedAt : null;
  let basis;
  if (liq == null || liq < 30000 || (vol || 0) < 10000) {
    const liqLow = liq == null || liq < 30000, volLow = (vol || 0) < 10000;
    basis = (liqLow && volLow ? "薄池双低" : liqLow ? "流动性不足" : "成交量不足·防假流动性") +
      "：流动性 " + m(liq) + (liqLow ? " 未达 $30k" : " 已达 $30k") +
      " / 1h量 " + m(vol) + (volLow ? " 未达 $10k" : " 已达 $10k") + " → C 只记录不进 A/B 推荐位";
  }
  else if (s.chase)
    basis = "追高风险·短期急涨：24h " + (s.changeH24 == null ? "--" : fmtPct(s.changeH24, 0)) +
      " / 1h " + (s.changeH1 == null ? "--" : fmtPct(s.changeH1, 0)) +
      " / 池龄 " + fmtAge(s.pairCreatedAt) + "（24h≥+200% 或池龄<1h 且 1h≥+50%）→ C 不进首屏 A/B";
  else if (liq >= 100000 && (vol || 0) >= 20000 && buys != null && sells != null && buys > sells &&
      ageMs != null && ageMs >= 3600000)
    basis = "流动性 " + m(liq) + "≥$100k（无高危）· 1h量 " + m(vol) + "≥$20k · 买/卖 " + buys + "/" + sells +
      " · 池龄 " + fmtAge(s.pairCreatedAt) + "≥1h → A（单源最高 A，S 需多源共振）";
  else {
    const miss = [];
    if (liq < 100000) miss.push("流动性 " + m(liq) + "<$100k 带高危标签");
    if (ageMs == null) miss.push("池龄待接入");
    else if (ageMs < 3600000) miss.push("池龄<1h 带高危标签");
    if ((vol || 0) < 20000) miss.push("1h量 " + m(vol) + "<$20k");
    if (buys == null || sells == null) miss.push("买卖笔数待接入");
    else if (buys <= sells) miss.push("买/卖 " + buys + "/" + sells + " 未占优");
    basis = "过薄池/追高过滤；未达 A：" + (miss.join(" · ") || "—") + " → B 观察";
  }
  const sec = radarSec[radarSecKey(s.chain, s.address)];
  if (sec && !sec.loading && sec.status === "hard")
    basis += "；安全硬伤降 C：" + sec.hard.join("；") +
      "（阈值：税>" + RADAR_SEC.taxHardPct + "%/前十>" + RADAR_SEC.top10HardPct +
      "%/LP锁定<" + RADAR_SEC.lpLockedHardPct + "%/权限未放弃）";
  const riskBasis = liq == null || liq < 100000 || (s.pairCreatedAt && Date.now() - s.pairCreatedAt < 3600000)
    ? "风险轴：高危（流动性<$100k 或池龄<1h）"
    : liq < 300000 ? "风险轴：中（流动性<$300k）" : "风险轴：低";
  return basis + "；" + riskBasis;
}
/* 扫链来源标签：接口/链/北京时间/类型。类型派生阈值写明：
   新池=GT new_pools；付费曝光=DexScreener Boost；放量=1h量>24h量均值×3；
   异动=|1h涨跌|≥20%；回购无免费源标待接入（队列注）。 */
function radarScanLabel(s) {
  const types = [];
  if (s.fromNewPools) types.push("新池");
  if ((s.sources || []).some((x) => /Boost/.test(x))) types.push("付费曝光");
  if (s.volumeH1 != null && s.volumeH24 != null && s.volumeH24 > 0 && s.volumeH1 > s.volumeH24 / 24 * 3) types.push("放量(1h量>24h均值×3)");
  if (s.changeH1 != null && Math.abs(s.changeH1) >= 20) types.push("异动(|1h涨跌|≥20%)");
  if (!types.length) types.push("异动观察");
  const api = (s.sources || []).map((x) => x.replace(/（.*?）/g, "")).join(" + ") || "待接入";
  return "扫链：" + types.join("/") + " · " + api + " · " + radarChainLabel(s.chain) +
    " · 北京时间 " + bjDateTime(Date.parse((radarDogs && radarDogs.fetchedAt) || ""));
}
/* 极简走势条兜底（GT+OKX 都失败时）：DexScreener 真实 m5/h1/h24 涨跌三段
   发散色条 + 1h 买卖笔数比条，与蜡烛区明确分区、标「区间涨跌·非K线」，
   不画蜡烛不冒充 K 线；源恢复后退避重试自动出真图。 */
/* 池龄短于统计周期时只显「开盘至今」，不把同一涨幅冒充 5m/1h/24h 三个周期；
   池龄未知时无法判定，保留源站给的周期值。返回 [标签, 值] 列表。 */
function radarChangeRows(s) {
  const age = s.pairCreatedAt ? Date.now() - s.pairCreatedAt : null;
  const all = [["5m", s.changeM5, 5 * 60e3], ["1h", s.changeH1, 3600e3], ["24h", s.changeH24, 86400e3]];
  if (age == null || age >= 86400e3) return all.filter((r) => r[1] != null && isFinite(r[1])).map((r) => [r[0], r[1]]);
  const rows = all.filter((r) => age >= r[2] && r[1] != null && isFinite(r[1])).map((r) => [r[0], r[1]]);
  const sinceOpen = all.find((r) => age < r[2] && r[1] != null && isFinite(r[1]));
  if (sinceOpen) rows.push(["开盘至今", sinceOpen[1]]);
  return rows;
}
function radarIntervalChangeHtml(s) {
  const rows = radarChangeRows(s);
  const hasTx = s.buysH1 != null && s.sellsH1 != null && (s.buysH1 + s.sellsH1) > 0;
  if (!rows.length && !hasTx) return "";
  const scale = Math.max(20, Math.max.apply(null, rows.map((r) => Math.abs(r[1])).concat([0])));
  let html = '<div class="interval-bars"><p class="kline-note">区间涨跌·非K线（DexScreener 窗口数据，色条按 ±' +
    scale.toFixed(0) + '% 满格）</p>';
  rows.forEach(([label, v]) => {
    const w = Math.min(50, Math.abs(v) / scale * 50);
    html += '<div class="interval-row"><span>' + label + '</span><span class="interval-track">' +
      '<i class="interval-zero"></i><i class="interval-fill ' + (v >= 0 ? "up" : "down") +
      '" style="' + (v >= 0 ? "left:50%" : "right:50%") + ";width:" + w.toFixed(1) + '%"></i></span>' +
      '<b class="' + (v >= 0 ? "pos" : "neg") + '">' + fmtPct(v, 1) + "</b></div>";
  });
  if (hasTx) {
    const buyPct = s.buysH1 / (s.buysH1 + s.sellsH1) * 100;
    html += '<div class="interval-row"><span>1h笔数</span><span class="interval-track interval-tx">' +
      '<i class="interval-buy" style="width:' + buyPct.toFixed(1) + '%"></i>' +
      '<i class="interval-sell" style="width:' + (100 - buyPct).toFixed(1) + '%"></i></span>' +
      "<b>" + s.buysH1 + "买/" + s.sellsH1 + "卖</b></div>";
  }
  return html + "</div>";
}
/* P1-5 实例/背书（收进「参数与依据」折叠，不新增按钮、不与顶部汇总重复；
   风险沿用风险结构折叠。背书只在已接17个X账号进流条目内按拉丁词/平台匹配，
   按合约检索无免费源标待接入，不拿 Boost 推广位充背书。 */
async function radarFetchXFeed() {
  if (radarXFeed && (radarXFeed.loading || Date.now() - (radarXFeed.fetchedAtMs || 0) < 300000)) return;
  const pick = (deals) => (deals || []).filter((x) => /^https:\/\/x\.com\//.test(x.url || ""));
  if (typeof dealsData !== "undefined" && dealsData && dealsData.deals) {
    radarXFeed = { ok: true, items: pick(dealsData.deals), fetchedAtMs: Date.now() };
    return;
  }
  radarXFeed = { loading: true };
  try {
    const r = await fetchTimeout("/api/deals", null, 12000);
    const d = await r.json().catch(() => null);
    if (!d || !d.ok) throw new Error((d && d.error) || ("http " + r.status));
    radarXFeed = { ok: true, items: pick(d.deals), fetchedAtMs: Date.now() };
  } catch (e) {
    radarXFeed = { ok: false, error: String(e && e.message || e), items: [], fetchedAtMs: Date.now() };
  }
  if (radarTab === "dogs") radarRender();
}
function radarDogEndorseHtml(s) {
  const boost = !!s.promoted || (s.sources || []).some((x) => /Boost/.test(x));
  const tail = "按合约检索 KOL 待接入（无免费源）" + (boost ? "；Boost 为付费曝光，非背书" : "") + "。";
  if (!radarXFeed || radarXFeed.loading)
    return "已接 17 个 X 账号内检索中…（展开时懒查，覆盖边界：仅已接账号）" + tail;
  if (!radarXFeed.ok)
    return "背书检索待接入（X 条目源暂不可达：" + escHtml(radarXFeed.error || "") + "）。" + tail;
  const stop = new Set(["token", "coin", "solana", "meme", "pump", "four", "the", "official"]);
  const toks = new Set();
  const sym = String(s.symbol || "").toLowerCase();
  if (/^[a-z][a-z0-9]{2,}$/.test(sym) && !stop.has(sym)) toks.add(sym);
  (String(s.name || "").toLowerCase().match(/[a-z][a-z0-9]{3,}/g) || [])
    .forEach((w) => { if (!stop.has(w)) toks.add(w); });
  const platform = radarPlatformLabel(s);
  const hits = [];
  for (const x of radarXFeed.items || []) {
    const title = String(x.title || "");
    const words = new Set(title.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) || []);
    const matched = [...toks].filter((w) => words.has(w));
    const platHit = platform && x.platform === platform;
    if (matched.length || platHit) hits.push({ x, matched });
    if (hits.length >= 3) break;
  }
  if (!hits.length)
    return "已接账号内未检索到相关提及（覆盖边界：仅已接账号，官方背书核实待接入）。" + tail;
  return "已接 17 个 X 账号内检索命中（博主线索·以官方为准，不背书）：" +
    hits.map(({ x, matched }) => escHtml(x.source || "X 账号") +
      (matched.length ? " 提及 " + escHtml(matched.join("/")) : " 平台匹配") +
      " · 北京时间 " + bjDateTime(x.publishedAt) +
      (x.url ? ' <a href="' + escHtml(x.url) + '" target="_blank" rel="noopener">原文 →</a>' : "")).join("；") +
    "。" + tail;
}
function radarDogInstanceHtml(s) {
  const sym = String(s.symbol || "").toLowerCase();
  const hits = radarLedger().filter((x) => x.chain === s.chain && sym &&
    String(x.symbol || "").toLowerCase() === sym);
  if (!hits.length)
    return "本地账本暂无同类记录（全站历史实例库待接入）。口径：同链同 symbol 的本机落账记录。";
  const sameAddr = hits.filter((x) => x.address === s.address).length;
  const latest = hits[0];
  return "本地账本同类记录 " + hits.length + " 条（口径：同链同 symbol" +
    (sameAddr ? "，其中同合约 " + sameAddr + " 条" : "") + "；仅本机记录）" +
    "，最近 " + escHtml(latest.grade || "—") + " 级 · 风险 " + escHtml(latest.risk || "—") +
    " · 北京时间 " + bjDateTime(latest.recordedAt) +
    (latest.priceUsd != null ? " · 落账价 " + fmtPrice(latest.priceUsd) : "") + "。";
}
function radarDogDetail(s) {
  const tf = radarKlineTf;
  const key = s.chain + ":" + (s.pairAddress || "") + ":" + tf;
  const k = s.pairAddress ? radarKline[key] : null;
  const chg = (v) => v == null ? "--" : '<span class="' + (v >= 0 ? "pos" : "neg") + '">' + fmtPct(v, 1) + "</span>";
  const hasK = k && k.candles && k.candles.length;
  const lastPrice = hasK ? k.candles[k.candles.length - 1].c : s.priceUsd;
  // 参数条正面只留最新价/涨跌/成交额，其余收折叠
  const kIsAgg = hasK && /OKX/.test(k.source || "");
  let statHtml = '<div class="kline-statbar kline-statbar-slim">' +
    "<div><span>" + (hasK ? (kIsAgg ? "聚合价（OKX）" : "单池价（K线）") : "单池价（卡面）") + "</span><strong>" + fmtPrice(lastPrice) + "</strong></div>" +
    "<div><span>涨跌（单池）</span><strong>" + (radarChangeRows(s).map((r) => r[0] + " " + chg(r[1])).join(" / ") || "--") + "</strong></div>" +
    "<div><span>" + (s.pairCreatedAt && Date.now() - s.pairCreatedAt < 3600e3 ? "成交额·开盘至今（单池）" : "1h成交额（单池）") + "</span><strong>" + fmtMoney(s.volumeH1) + "</strong></div></div>";
  let klineHtml = radarTfBarHtml("kline", RADAR_DOG_TFS, tf) + statHtml;
  // 卡面价与 K 线最新价同 pairAddress 对齐；偏差 >5% 明示，不调和成单一价
  if (hasK && s.priceUsd != null && lastPrice) {
    const dev = Math.abs(s.priceUsd - lastPrice) / lastPrice * 100;
    if (dev > 5) klineHtml += '<p class="kline-note">⚠ 价源偏差·以交易池为准：卡面价 ' + fmtPrice(s.priceUsd) +
      "（" + escHtml(s.priceSource || "卡面价源待接入") + "）与 K 线最新价 " + fmtPrice(lastPrice) +
      "（" + escHtml(k.source || "GT 单池") + "）偏差 " + dev.toFixed(1) + "%，两价并列不调和。</p>";
  }
  klineHtml += '<p class="kline-note">价格口径：卡面与 K 线统一 pairAddress ' +
    escHtml(s.pairAddress ? String(s.pairAddress).slice(0, 10) + "…" : "待接入") +
    "；卡面价源 " + escHtml(s.priceSource || "待接入") + "，抓取于北京时间 " +
    bjDateTime(Date.parse(s.fetchedAt || (radarDogs && radarDogs.fetchedAt) || "")) +
    "；K 线 GT 单池优先，OKX 聚合兜底时标「聚合价（OKX）」、不当单池价" +
    (k && (k.fetchedAtMs || k.fetchedAt) ? "，K 线抓取于北京时间 " + bjDateTime(k.fetchedAtMs || Date.parse(k.fetchedAt)) : "，K 线抓取时间待接入") + "。</p>";
  if (!s.pairAddress) klineHtml += '<div class="radar-empty">K线待接入（无交易池地址）</div>' + radarIntervalChangeHtml(s);
  else if (hasK && k.candles.length < 3) klineHtml += '<div class="radar-empty">K 线数据不足（仅 ' + k.candles.length + ' 根），不画空图。</div>' + radarIntervalChangeHtml(s);
  else if (hasK) klineHtml += radarChartBoxHtml('data-radar-kline="' + escHtml(key) + '"') +
    '<p class="kline-note">K线 · ' + tf + ' · ' + escHtml(k.source || "GeckoTerminal·单池口径") + ' 真实 OHLCV（' + k.candles.length + ' 根）· 绿涨红跌' +
    (k.loading ? " · 更新中，保留上一版图" : "") +
    (k.staleError ? " · 本轮刷新失败（" + escHtml(k.staleError) + "），显示上一版" : "") +
    "。蜡烛标记：▲买/▼卖，白=大户(&gt;$200)、黄=开发者、紫=本地监控地址（GT trades 钱包比对，有数据才标）。</p>";
  else if (!k || k.loading) klineHtml += '<div class="radar-empty">正在拉取 ' + tf + ' K线（GT 单池优先，OKX DEX 聚合兜底）…</div>';
  else klineHtml += '<div class="radar-empty">K线待接入·退避重试（GT 单池与 OKX DEX 聚合均不可达：' + escHtml(k.error || "") +
    '；不画蜡烛，自动退避重试中）' +
    '<br><button type="button" data-radar-kline-retry="' + escHtml(s.chain) + ":" + escHtml(s.pairAddress) + ":" + tf + '">立即重试 K线</button></div>' +
    radarIntervalChangeHtml(s);
  // 次级参数折叠：区间高低/成交额/流动性/市值/买卖盘比/来源/触发/失效/方向/模型
  let rangeHtml = "";
  if (hasK) {
    const cs = k.candles;
    const hi = Math.max.apply(null, cs.map((c) => c.h)), lo = Math.min.apply(null, cs.map((c) => c.l));
    const volSum = cs.reduce((a, c) => a + (c.v || 0), 0);
    rangeHtml = "<div><span>区间最高/最低</span><div>" + fmtPrice(hi) + " / " + fmtPrice(lo) + "（载入 " + cs.length + " 根口径）</div></div>" +
      "<div><span>区间成交额</span><div>" + fmtMoney(volSum) + "</div></div>";
  }
  const dir = s.buysH1 != null && s.sellsH1 != null
    ? (s.buysH1 > s.sellsH1 ? "买单占优（1h " + s.buysH1 + " 买 / " + s.sellsH1 + " 卖）" : "卖单占优或均衡（1h " + s.buysH1 + " 买 / " + s.sellsH1 + " 卖）")
    : "待接入";
  const model = s.grade === "C" ? "规则版结论：风险检查未过，只记录不推送，不进执行队列。"
    : s.grade === "A" ? "规则版结论：单源异动达标，重点盯；S 需聪明钱/博主独立来源共振，模型研判待接入。"
    : "规则版结论：观察池，等量能或共振确认；模型研判待接入。";
  return '<div class="kline-wrap">' + klineHtml +
    '<div class="sig-brief p1-ai-strategy">' + radarAiStrategyHtml(s, radarDogBrief(s)) + "</div>" +
    radarDogAiHtml(s) +
    '<div class="sig-detail">' + radarSecHtml(s) + "</div>" + radarRiskStructHtml(s) + radarSameNameHtml(s) +
    '<details class="radar-subfold"><summary>参数与依据（流动性/市值/实例/背书/来源/触发/失效）</summary><div class="sig-detail">' +
    rangeHtml +
    "<div><span>流动性 / " + escHtml(s.marketCapKind || "市值") + "</span><div>" + fmtMoney(s.liquidityUsd) + " / " + fmtMoney(s.marketCap) + "</div></div>" +
    "<div><span>买卖盘比</span><div>" + escHtml(dir) + "</div></div>" +
    "<div><span>24h量 / 成交笔数</span><div>" + fmtMoney(s.volumeH24) + " / " +
    (s.buysH1 != null && s.sellsH1 != null ? "1h " + (s.buysH1 + s.sellsH1) + (s.buysH24 != null && s.sellsH24 != null ? " · 24h " + (s.buysH24 + s.sellsH24) : "") : "待接入") + "</div></div>" +
    "<div><span>平台 / 社交</span><div>" + escHtml(radarPlatformLabel(s)) + " · " +
    (radarSocialLinks(s).length ? radarSocialLinks(s).map(([label, url]) => '<a href="' + escHtml(url) + '" target="_blank" rel="noopener">' + escHtml(label) + "</a>").join(" · ") : "社交 待接入") + "</div></div>" +
    "<div><span>实例</span><div>" + radarDogInstanceHtml(s) + "</div></div>" +
    "<div><span>背书</span><div>" + radarDogEndorseHtml(s) + "</div></div>" +
    "<div><span>分级依据</span><div>" + escHtml(radarGradeBasis(s)) + "</div></div>" +
    "<div><span>扫链来源</span><div>" + escHtml(radarScanLabel(s)) + "</div></div>" +
    "<div><span>聪明钱</span><div>持有数待接入（无免费源）</div></div>" +
    (radarDogStage(s).grad != null && radarDogStage(s).stage !== "dex"
      ? "<div><span>内盘毕业进度</span><div>" + radarDogStage(s).grad.toFixed(1) + "%（GeckoTerminal launchpad_details）</div></div>" : "") +
    "<div><span>触发依据</span><div>" + escHtml((s.reasons || []).join("；")) + "（共振来源数 " + (s.sources || []).length + "）</div></div>" +
    "<div><span>信号时间戳</span><div>抓取 fetchedAt 北京时间 " + bjDateTime(Date.parse(s.fetchedAt || (radarDogs && radarDogs.fetchedAt) || "")) +
    " · 池创建 pairCreatedAt " + (s.pairCreatedAt ? bjDateTime(s.pairCreatedAt) : "待接入") + "（池龄 " + fmtAge(s.pairCreatedAt) + "）" +
    " · 雷达首次捕获 " + (s.firstSeenAt
      ? radarHm(s.firstSeenAt) + (s.firstSeenSource === "kv" ? "（跨会话 KV）" : "（会话内 · 首次捕获时间待接入）")
      : "首次捕获时间待接入") +
    (s.stale ? " · ⚠ stale 缓存信号" : "") + "</div></div>" +
    "<div><span>持有人</span><div>" + escHtml(radarDogHolders(s).text) + "（无源不作正面信号）</div></div>" +
    "<div><span>模型结论</span><div>" + escHtml(model) + "</div></div>" +
    "<div><span>失效条件</span><div>流动性骤降 / 信号过期 / 聪明钱出货 / 来源证伪 → 自动降级并标注原因</div></div>" +
    "<div><span>合约 / 来源</span><div>" + escHtml(s.address) + "<br>" + escHtml((s.sources || []).join(" + ")) +
    (s.name ? "<br>" + escHtml(s.name) + (s.dexId ? " · " + escHtml(s.dexId) : "") : "") +
    (s.url ? '<br><a href="' + escHtml(s.url) + '" target="_blank" rel="noopener">DexScreener 查验 →</a>' : "") + "</div></div>" +
    "</div></details>" + radarTradesHtml(s) + "</div>";
}
/* 风险结构（Gate 字段层）：字段来自安全检查响应 + GT info，零新增请求优先；
   缺源标待接入不占假数。 */
function radarRiskStructHtml(s) {
  const sec = radarSec[radarSecKey(s.chain, s.address)];
  const ex = (sec && sec.extra) || {};
  const info = radarTokenInfo[radarSecKey(s.chain, s.address)];
  const na = "待接入";
  const pctV = (v) => v == null ? na : v.toFixed(1) + "%";
  const devPct = info && info.developerPct != null ? info.developerPct : ex.creatorPct;
  const rows = [
    ["持有人数", ex.holderCount != null ? ex.holderCount.toLocaleString("en-US") + "（" + (ex.holderSource || "") + "）" : na],
    ["Top10 持仓占比", pctV(ex.top10Pct)],
    ["开发者持仓", devPct != null ? devPct.toFixed(2) + "%" + (info && info.developerPct != null ? "（GT info）" : "（GoPlus creator）")
      : ex.creatorBalance != null ? "余额 " + ex.creatorBalance + "（RugCheck creatorBalance，占比待接入）" : na],
    ["狙击手/内部人", ex.insiders != null ? "内部人网络检出 " + ex.insiders + "（RugCheck graphInsiders，狙击手原字段待接入）" : na + "（EVM 无免费源）"],
    ["LP 锁定/烧毁", ex.lpLockedPct != null ? "锁定 " + ex.lpLockedPct.toFixed(1) + "%" : na],
    ["合约开源验证", s.chain === "solana" ? "待接入（Solana 无开源口径，看铸币/冻结权限）"
      : ex.openSource == null ? na : ex.openSource ? "已开源验证（GoPlus）" : "未开源（GoPlus）"],
    ["交易税可调", s.chain === "solana" ? na + "（看转账费项）"
      : ex.taxModifiable == null ? na : ex.taxModifiable ? "可调（GoPlus slippage_modifiable）" : "不可调（GoPlus）"],
    ["黑名单标记", ex.blacklisted == null ? na : ex.blacklisted ? "已标记（" + (s.chain === "solana" ? "RugCheck rugged" : "GoPlus is_blacklisted") + "）" : "未标记（GoPlus）"],
  ];
  return '<details class="radar-subfold"><summary>风险结构（持有人/Top10/开发者/内部人/LP/开源/税/黑名单）</summary>' +
    '<div class="sig-detail">' + rows.map(([k, v]) =>
      "<div><span>" + k + "</span><div>" + escHtml(v) + "</div></div>").join("") +
    "<div><span>口径</span><div>数字标来源；两源持有人数口径不同以标注源为准；缺源待接入不显示假数。</div></div>" +
    "</div></details>";
}
async function radarFetchSameName(s) {
  const key = s.chain + ":" + String(s.symbol || "").toLowerCase();
  const cur = radarSameName[key];
  if (cur && (cur.loading || Date.now() - (cur.fetchedAtMs || 0) < 300000)) return;
  radarSameName[key] = { loading: true };
  try {
    const d = await radarDexJson("https://api.dexscreener.com/latest/dex/search?q=" + encodeURIComponent(s.symbol));
    const byAddr = new Map();
    (d.pairs || []).filter((p) => p.chainId === s.chain && p.baseToken &&
      String(p.baseToken.symbol || "").toLowerCase() === String(s.symbol).toLowerCase())
      .forEach((p) => {
        const cur2 = byAddr.get(p.baseToken.address);
        if (!cur2 || (p.marketCap || 0) > (cur2.marketCap || 0)) byAddr.set(p.baseToken.address, p);
      });
    const items = Array.from(byAddr.values())
      .sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0))
      .map((p) => ({ address: p.baseToken.address, name: p.baseToken.name || "",
        marketCap: p.marketCap != null ? p.marketCap : p.fdv, pairCreatedAt: p.pairCreatedAt || null,
        dexId: p.dexId || null, url: p.url || null }));
    radarSameName[key] = { ok: true, items, fetchedAtMs: Date.now() };
  } catch (e) {
    radarSameName[key] = { ok: false, error: String(e && e.message || e), items: [], fetchedAtMs: Date.now() };
  }
  if (radarTab === "dogs") radarRender();
}
function radarSameNameHtml(s) {
  let queueHtml = "";
  if ((s.sameNameCount || 0) > 1)
    queueHtml = '<p class="kline-note">⚠ 同名 ' + s.sameNameCount + " 个地址（本轮队列内跨地址同 symbol「" +
      escHtml(s.symbol) + "」）：" + (s.sameName || []).map((x) =>
        escHtml(radarChainLabel(x.chain)) + " " + escHtml(String(x.address).slice(0, 6)) + "…" +
        (x.pairAddress ? "（池 " + escHtml(String(x.pairAddress).slice(0, 6)) + "…）" : "")).join("；") +
      (s.sameNameNoSource ? "。同名无源·自行核验合约（无官网/社交、持有人无源）。" : "。核对合约再动手。") + "</p>";
  const key = s.chain + ":" + String(s.symbol || "").toLowerCase();
  const d = radarSameName[key];
  if (!d || d.loading) return queueHtml + '<p class="kline-note">同名代币核查中（DexScreener search）…</p>';
  if (!d.ok) return queueHtml + '<p class="kline-note">同名核查源暂不可达（' + escHtml(d.error || "") + '），待接入。</p>';
  const others = (d.items || []).filter((x) => radarSecKey(s.chain, x.address) !== radarSecKey(s.chain, s.address));
  if (!others.length) return queueHtml + '<p class="kline-note">同名核查：' + escHtml(radarChainLabel(s.chain)) + ' 上未发现其他同 symbol 代币（DexScreener search，北京时间 ' + bjDateTime(d.fetchedAtMs) + '）。</p>';
  return queueHtml + '<p class="kline-note">⚠ 同名假币提醒：' + escHtml(radarChainLabel(s.chain)) + ' 上另有 ' + others.length +
    ' 个同 symbol「' + escHtml(s.symbol) + '」代币（按市值排序，核对合约再动手）：' +
    others.slice(0, 5).map((x) => escHtml(x.name || x.symbol || "") + " 市值 " + fmtMoney(x.marketCap) +
      " · 池龄 " + fmtAge(x.pairCreatedAt) + " · " + escHtml(String(x.address).slice(0, 6)) + "…" +
      (x.url ? ' <a href="' + escHtml(x.url) + '" target="_blank" rel="noopener">查验</a>' : "")).join("；") +
    '。来源 DexScreener search，北京时间 ' + bjDateTime(d.fetchedAtMs) + "。</p>";
}
function radarDogMarkers(s) {
  const tr = s.pairAddress ? radarTrades[s.chain + ":" + s.pairAddress] : null;
  if (!tr || !tr.items || !tr.items.length) return [];
  const sec = radarSec[radarSecKey(s.chain, s.address)];
  const info = radarTokenInfo[radarSecKey(s.chain, s.address)];
  const dev = [sec && sec.extra && sec.extra.creatorAddress, info && info.developerAddress]
    .filter(Boolean).map((x) => String(x).toLowerCase());
  const watch = (typeof radarLS === "function" ? radarLS(RADAR_WALLETS_KEY) : [])
    .filter((w) => w.chain === s.chain).map((w) => String(w.address).toLowerCase());
  return tr.items.map((x) => {
    const w = String(x.wallet || "").toLowerCase();
    return { t: x.t, buy: x.buy, usd: x.usd,
      kind: dev.includes(w) ? "dev" : watch.includes(w) ? "watch" : "whale" };
  });
}
/* 打狗卡迷你分时：复用 K 线缓存近30根，前排卡懒加载（限并发），取不到留暂无图 */
let radarMiniInflight = 0;
function radarDogMiniHtml(s, pos) {
  if (!s.pairAddress) return '<div class="dog-mini dog-mini-empty">K线待接入（无交易池地址）</div>';
  const k = radarKline[s.chain + ":" + s.pairAddress + ":15m"];
  if (k && k.ok && (k.candles || []).length >= 2) {
    const cs = k.candles.slice(-30);
    const vmax = Math.max.apply(null, cs.map((c) => c.v || 0).concat([1e-12]));
    const bars = cs.map((c, i) => {
      const bh = Math.max(1, (c.v || 0) / vmax * 12);
      return '<rect x="' + (i / cs.length * 320).toFixed(1) + '" y="' + (52 - bh).toFixed(1) +
        '" width="' + Math.max(1, 320 / cs.length - 1).toFixed(1) + '" height="' + bh.toFixed(1) +
        '" fill="' + (c.c >= c.o ? "#0ecb81" : "#f6465d") + '" opacity="0.55"/>';
    }).join("");
    return '<div class="dog-mini">' + sparkSvg(cs.map((c) => c.c), { h: 40 }) +
      '<svg class="spark dog-mini-vol" viewBox="0 0 320 14" preserveAspectRatio="none" aria-hidden="true">' +
      bars.replace(/y="([0-9.]+)"/g, (m, y) => 'y="' + (Number(y) - 38).toFixed(1) + '"') + "</svg>" +
      '<span class="dog-mini-tag">15m 近' + cs.length + '根 · ' + escHtml(/OKX/.test(k.source || "") ? "OKX DEX 聚合" : "GT 单池") + '</span></div>';
  }
  if (k && !k.ok && !k.loading) {
    const wins = radarChangeRows(s);
    return '<div class="dog-mini dog-mini-empty">K线待接入·退避重试' +
      (wins.length ? '<br><small>区间涨跌·非K线' + wins.map((r) => " " + r[0] + " " + fmtPct(r[1], 1)).join(" ·") + "</small>" : "") + "</div>";
  }
  // 未取到（含第7张以后/排队中/拉取中）统一占位，不长时间停在加载文案；
  // 滚动进入视口后由 IntersectionObserver 补拉（见 radarObserveMinis）
  return '<div class="dog-mini dog-mini-empty" data-radar-mini="' + escHtml(s.chain + ":" + s.pairAddress) + '">展开卡看 K 线</div>';
}
function radarDogCard(s, idx, pos) {
  const recorded = radarLedger().some((x) => x.address === s.address && x.chain === s.chain);
  const inHoldings = (typeof radarLS === "function" ? radarLS(RADAR_HOLDINGS_KEY) : [])
    .some((h) => h.address === s.address && h.chain === s.chain);
  const chg = (v) => v == null ? "--" : '<span class="' + (v >= 0 ? "pos" : "neg") + '">' + fmtPct(v, 1) + "</span>";
  const key = s.chain + ":" + s.address;
  const open = radarOpenDog === key;
  const brief = radarDogBrief(s);
  const riskCls = s.risk === "中" ? " mid" : s.risk === "低" ? " low" : "";
  const st = radarDogStage(s);
  const info = radarTokenInfo[radarSecKey(s.chain, s.address)];
  const icon = s.icon || (info && info.image);
  const holders = radarDogHolders(s);
  /* Gate 打金狗行布局：左 头像+名称+火标+池龄，右 市值+1h涨跌；
     副行 交易量·持有人；下方状态 pill。等级/风险/链标签保留可见。 */
  return '<div class="sig-card sig-card-dog' + (s.promoted ? " promoted" : "") + '"><div class="dog-gate-row">' +
    '<span class="grade grade-' + s.grade + '">' + s.grade + "</span>" +
    '<span class="dog-avatar-wrap"><span class="dog-avatar dog-avatar-fallback" style="background:hsl(' +
      (Array.from(String(s.symbol || "?")).reduce((a, c) => a + c.charCodeAt(0), 0) % 360) + ',45%,32%)">' +
      escHtml(String(s.symbol || "?").slice(0, 1).toUpperCase()) + "</span>" +
      (icon ? '<img class="dog-avatar dog-avatar-img" src="' + escHtml(icon) + '" alt="" loading="lazy" onerror="this.remove()">' : "") + "</span>" +
    '<span class="dog-gate-left"><span class="sig-name" title="' + escHtml((s.name || s.symbol || "") + " (" + (s.symbol || "") + ")") + '">' +
      escHtml(s.name || s.symbol || "?") + (s.name && s.symbol ? ' <small class="sig-ticker">' + escHtml(s.symbol) + "</small>" : "") +
      (radarDogHot(s) ? ' <span class="dog-fire" title="热度：1h量≥$100k 或 1h涨幅≥50%">火</span>' : "") + "</span>" +
    '<span class="dog-gate-sub"><span class="sig-chain">' + escHtml(radarChainLabel(s.chain)) + "</span> 池龄 " + fmtAge(s.pairCreatedAt) +
    (s.firstSeenAt ? " · 雷达首次捕获 " + radarHm(s.firstSeenAt) +
      (s.firstSeenSource === "kv" ? "" : "（会话内·待接入）") : "") +
    " · 抓取 " + radarHm(Date.parse(s.fetchedAt || "")) + "</span></span>" +
    '<span class="dog-gate-right">' + (s.marketCap != null ?
      '<span class="dog-gate-mcap"><small class="dog-mcap-kind">' + escHtml(s.marketCapKind || "市值") + "</small> " + fmtMoney(s.marketCap) + "</span>" : "") +
    '<span class="dog-gate-chg">' + (() => { const rows = radarChangeRows(s); const g = rows.find((r) => r[0] === "1h") || rows.find((r) => r[0] === "开盘至今"); return g ? g[0] + " " + chg(g[1]) : "涨跌 --"; })() + "</span></span></div>" +
    '<div class="dog-subrow"><span>' + (s.pairCreatedAt && Date.now() - s.pairCreatedAt < 3600e3 ? "量·开盘至今（单池）" : "1h量（单池）") + " " + fmtMoney(s.volumeH1) + " · 流动性 " + fmtMoney(s.liquidityUsd) + "</span>" + (holders.n != null ? "<span>" + escHtml(holders.text) + "</span>" : "") +
    "<span>单池价 " + fmtPrice(s.priceUsd) + radarChangeRows(s).map((r) => ' · <span class="dog-chg">' + r[0] + " " + chg(r[1]) + "</span>").join("") +
    " · 价源 " + escHtml((s.priceSource || "待接入").replace("（pairAddress）", "")) +
    " · 抓取 " + radarHm(Date.parse(s.fetchedAt || "")) + "</span></div>" +
    '<div class="dog-pills">' +
    (s.promoted ? '<span class="badge promo-badge dog-promo-badge">付费推广</span>' : "") +
    '<span class="risk-chip' + riskCls + '">' + s.risk + "风险</span>" +
    '<span class="sig-chip stage-' + st.stage + '">' + st.label +
      (st.grad != null ? " " + st.grad.toFixed(0) + "%" : st.approx ? "（近似）" : "") + "</span>" +
    (s.chase ? '<span class="sig-chip bad">追高风险·短期急涨</span>' : "") +
    ((s.sameNameCount || 0) > 1 ? '<span class="sig-chip">同名 ' + s.sameNameCount + " 个地址" +
      (s.sameNameNoSource ? " · 同名无源·自行核验合约" : "") + "</span>" : "") +
    (s.stale ? '<span class="sig-chip bad">stale 缓存信号' +
      (s.cachedAt ? " · 缓存 " + radarHm(Date.parse(s.cachedAt)) : "") + "</span>" : "") +
    (recorded || inHoldings ? '<span class="sig-chip ok">持续关注中（本地' + (recorded ? "账本" : "持仓") + "）</span>" : "") +
    "</div>" +
    radarDogMiniHtml(s, pos) +
    '<div class="sig-brief">' +
    '<p><b class="brief-risk">风险</b>' + escHtml(brief.risk) + "</p>" +
    '<p><b class="brief-next">下一步</b>' + escHtml(brief.next) + "</p></div>" +
    (open ? radarDogDetail(s) : "") +
    '<div class="sig-actions"><button type="button" data-radar-open="' + idx + '">' + (open ? "收起 K 线 ⌃" : "展开 K 线 ⌄") + "</button>" +
    '<button type="button" data-radar-record="' + idx + '"' + (recorded ? " disabled" : "") + ">" +
    (recorded ? "已记入账本" : "记入复盘账本（模拟）") + "</button></div>" + radarTradeLinks(s.chain, s.address, s.pairAddress, false) + "</div>";
}
const radarDogMatchQuery = (s, q) => !q ||
  [s.symbol, s.name, s.address].some((v) => String(v || "").toLowerCase().includes(q));
/* 迷你图可见补拉：IntersectionObserver 观察占位，滚动到可见才入队，
   并发上限 2 且走 radarFetchKline 内的 GT 节流门错峰，不一次并发爆 GT */
let radarMiniObserver = null;
const radarMiniQueued = new Set();
function radarMiniQueue(chain, pool) {
  const qk = chain + ":" + pool;
  const mk = radarKline[qk + ":15m"];
  if (mk && (mk.loading || mk.ok || (mk.nextRetryAt && Date.now() < mk.nextRetryAt))) return;
  if (radarMiniQueued.has(qk)) return;
  radarMiniQueued.add(qk);
  const run = () => {
    if (radarMiniInflight >= 2) { setTimeout(run, 600); return; }
    radarMiniInflight++;
    Promise.resolve(radarFetchKline(chain, pool, false, "15m"))
      .finally(() => { radarMiniInflight--; radarMiniQueued.delete(qk); });
  };
  run();
}
function radarObserveMinis() {
  if (radarMiniObserver) radarMiniObserver.disconnect();
  const els = document.querySelectorAll("[data-radar-mini]");
  if (!els.length) return;
  if (typeof IntersectionObserver !== "function") { // 兜底：无 IO 时只补前 6 张
    els.forEach((el, i) => { if (i < 6) { const p = String(el.dataset.radarMini).split(":"); radarMiniQueue(p[0], p.slice(1).join(":")); } });
    return;
  }
  radarMiniObserver = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      radarMiniObserver.unobserve(en.target);
      const p = String(en.target.dataset.radarMini || "").split(":");
      if (p.length >= 2) radarMiniQueue(p[0], p.slice(1).join(":"));
    });
  }, { rootMargin: "240px 0px" });
  els.forEach((el) => radarMiniObserver.observe(el));
}
/* 搜索输入重渲染后恢复焦点与光标，避免打字被整页重绘打断 */
function radarRenderKeepFocus(id) {
  const el = document.getElementById(id);
  const pos = el && typeof el.selectionStart === "number" ? el.selectionStart : null;
  radarRender();
  const next = document.getElementById(id);
  if (next) { next.focus(); if (pos != null) try { next.setSelectionRange(pos, pos); } catch (e) {} }
}
/* 源状态行：每源 ok/限流/失败 + 条目数，每链 count/error；缓存标 stale+缓存时间，
   不与新数据混排。聪明钱/KOL 无免费源保持待接入说明，不编条目。 */
function radarSourcesStatusHtml() {
  if (!radarDogs || !radarDogs.ok) return "";
  markDataUpdated(Date.parse(radarDogs.fetchedAt || ""));
  const ssAll = radarDogs.sourcesStatus || [];
  const okN = ssAll.filter((x) => x.ok).length, failN = ssAll.length - okN;
  let html = '<details class="data-status"><summary>' +
    (failN ? "部分数据源异常" : "数据源") + " " + okN + " 正常" +
    (failN ? " · " + failN + " 失败" : "") +
    (radarDogs.stale ? " · stale 缓存" : "") +
    " · " + radarDogsUpdatedText() + " ⌄</summary>";
  if (radarDogs.stale)
    html += '<p class="source-line">⚠ stale 缓存信号（缓存于北京时间 ' +
      bjDateTime(Date.parse(radarDogs.cachedAt || radarDogs.fetchedAt || "")) +
      "），源站本轮不可达/限流，以下不与新数据混排，卡面已标 stale。</p>";
  else if (radarDogs.cached)
    html += '<p class="source-line">站内缓存（缓存于北京时间 ' +
      bjDateTime(Date.parse(radarDogs.cachedAt || "")) + "，90 秒内），非本轮新抓。</p>";
  const ss = radarDogs.sourcesStatus || [];
  if (ss.length)
    html += '<p class="source-line">源状态：' + ss.map((x) =>
      escHtml(x.source) + " " + (x.ok ? "正常" + (x.status ? "（HTTP " + x.status + "）" : "") + " · " + x.count + " 条"
        : "不可达/限流（" + escHtml(x.error || "失败") + "）")).join("；") + "。</p>";
  const cs = radarDogs.chainStatus || [];
  if (cs.length)
    html += '<p class="source-line">链状态：' + cs.map((x) =>
      escHtml(radarChainLabel(x.chain)) + " " +
      (x.count ? x.count + " 条" : (x.error || !x.ok) ? "源异常" : "无数据") +
      (x.staleNote ? "（" + escHtml(x.staleNote) + (x.error ? "；" + escHtml(x.error) : "") + "）"
        : x.error ? "（部分源失败：" + escHtml(x.error) + "）" : x.ok ? " 正常" : " 待接入")).join("；") +
      "。单链/单源失败不拖垮其他链，缺席如实标注。</p>";
  const sigAll = radarDogs.signals || [];
  const indep = radarDogs.independentCount != null ? radarDogs.independentCount
    : sigAll.filter((s) => !s.stale).length;
  html += '<p class="source-line">独立机会 ' + indep + "（按链+合约去重聚合后" +
    (radarDogs.rawCount != null ? "，原始拉取 " + radarDogs.rawCount + " 条" : "") +
    "；同名跨地址另标「同名 N 个地址」不合并合约" +
    (sigAll.some((s) => s.stale) ? "；stale 缓存 " + sigAll.filter((s) => s.stale).length + " 条沉底不混排" : "") +
    "；付费推广位已降权不进首屏 A/B）。</p>";
  return html + "</details>";
}
function radarRenderDogs() {
  const accountEntry = radarAccountEntryHtml();
  const sigs = (radarDogs && radarDogs.ok && radarDogs.signals) || null;
  const chainCount = (c) => sigs ? " · " + (c === "all" ? sigs.length : sigs.filter((s) => s.chain === c).length) : "";
  const chains = [["all", "全部"]].concat(RADAR_CHAINS);
  const stages = [["all", "全部状态"], ["new", "新池"], ["near", "临近上线"], ["dex", "已上线 DEX"]];
  const stageCount = (k) => sigs ? " · " + (k === "all" ? sigs.length
    : sigs.filter((x) => radarDogStage(x).stage === k).length) : "";
  const filters = [["all", "信号队列"], ["A", "A级"], ["B", "B级观察"], ["C", "C级记录"]];
  const sorts = [["grade", "按等级"], ["volume", "成交额"], ["change", "涨跌1h"], ["age", "池龄新"], ["mcap", "市值"]];
  const selChips = [];
  if (radarDogsChainFilter !== "all") selChips.push(radarChainLabel(radarDogsChainFilter));
  const stageSel = stages.find(([k]) => k === radarDogsStageFilter);
  if (radarDogsStageFilter !== "all" && stageSel) selChips.push(stageSel[1]);
  const gradeSel = filters.find(([k]) => k === radarDogsFilter);
  if (radarDogsFilter !== "all" && gradeSel) selChips.push(gradeSel[1]);
  const sortSel = sorts.find(([k]) => k === radarDogsSort);
  if (radarDogsSort !== "grade" && sortSel) selChips.push("排序·" + sortSel[1]);
  let html = '<div class="p1-tool-row"><div class="radar-search"><input class="radar-input" id="radarDogsSearch" type="search" autocomplete="off" ' +
    'placeholder="搜索…" value="' + escHtml(radarDogsQuery) + '">' +
    (radarDogsQuery ? '<button type="button" data-radar-dogs-search-clear="1">清除</button>' : "") + "</div>" +
    '<button type="button" class="p1-tool-btn" data-p1-sheet="radarFilterSheet">筛选</button>' +
    '<button type="button" class="p1-tool-btn" data-p1-sheet="radarAccountSheet">账号</button></div>';
  if (selChips.length)
    html += '<div class="p1-sel-chips">' + selChips.map((c) => '<span class="sig-chip">' + escHtml(c) + "</span>").join("") + "</div>";
  html += '<div class="sheet-wrap" id="radarFilterSheet" hidden><div class="sheet-mask" data-p1-sheet-close></div>' +
    '<div class="sheet" role="dialog" aria-modal="true" aria-label="筛选"><div class="sheet-grab" aria-hidden="true"></div>' +
    '<div class="sheet-head"><strong>筛选</strong><button class="sheet-close" type="button" data-p1-sheet-close aria-label="关闭">×</button></div>' +
    '<p class="p1-sheet-label">链</p><div class="radar-filter">' + chains.map(([k, label]) =>
    '<button type="button" data-radar-dog-chain="' + k + '"' + (radarDogsChainFilter === k ? ' class="on"' : "") + ">" + label + chainCount(k) + "</button>").join("") + "</div>" +
    '<p class="p1-sheet-label">状态</p><div class="radar-filter">' + stages.map(([k, label]) =>
    '<button type="button" data-radar-dog-stage="' + k + '"' + (radarDogsStageFilter === k ? ' class="on"' : "") + ">" + label + stageCount(k) + "</button>").join("") + "</div>" +
    '<p class="p1-sheet-label">等级</p><div class="radar-filter">' + filters.map(([k, label]) =>
    '<button type="button" data-radar-dog-filter="' + k + '"' + (radarDogsFilter === k ? ' class="on"' : "") + ">" + label + "</button>").join("") + "</div>" +
    '<p class="p1-sheet-label">排序</p><div class="radar-filter">' + sorts.map(([k, label]) =>
    '<button type="button" data-radar-dog-sort="' + k + '"' + (radarDogsSort === k ? ' class="on"' : "") + ">" + label + "</button>").join("") + "</div></div></div>";
  html += '<div class="sheet-wrap" id="radarAccountSheet" hidden><div class="sheet-mask" data-p1-sheet-close></div>' +
    '<div class="sheet" role="dialog" aria-modal="true" aria-label="实战账号"><div class="sheet-grab" aria-hidden="true"></div>' +
    '<div class="sheet-head"><strong>账号</strong><button class="sheet-close" type="button" data-p1-sheet-close aria-label="关闭">×</button></div>' +
    accountEntry + "</div></div>";
  if (!radarDogs) html += '<p class="dog-live" id="radarDogsUpdated">' + radarDogsUpdatedText() + '</p><div class="radar-empty">正在拉取 DexScreener 信号…</div>';
  else if (!radarDogs.ok) html += '<div class="radar-empty">DexScreener 接口暂不可达（' + escHtml(radarDogs.error || "") + '），如实标待接入，不编信号。' +
    '<br><button type="button" data-radar-dogs-retry="1">重试拉取信号</button></div>';
  else {
    let list = radarDogs.signals || [];
    if (radarDogsChainFilter !== "all") list = list.filter((s) => s.chain === radarDogsChainFilter);
    if (radarDogsStageFilter !== "all") list = list.filter((s) => radarDogStage(s).stage === radarDogsStageFilter);
    if (["A", "B", "C"].includes(radarDogsFilter)) list = list.filter((s) => s.grade === radarDogsFilter);
    const dogQ = radarDogsQuery.trim().toLowerCase();
    if (dogQ) list = list.filter((s) => radarDogMatchQuery(s, dogQ));
    const gradeOrder = { S: 0, A: 1, B: 2, C: 3 };
    list = list.slice().sort((a, b) =>
      radarDogsSort === "volume" ? (b.volumeH1 || 0) - (a.volumeH1 || 0)
      : radarDogsSort === "change" ? (b.changeH1 == null ? -1e9 : b.changeH1) - (a.changeH1 == null ? -1e9 : a.changeH1)
      : radarDogsSort === "age" ? (b.pairCreatedAt || 0) - (a.pairCreatedAt || 0)
      : radarDogsSort === "mcap" ? (b.marketCap || 0) - (a.marketCap || 0)
      : radarDogCmp(a, b));
    // 展开状态跨刷新保留：仅首次(undefined)自动展开第一张；用户收起(null)不重开；
    // 已展开信号本轮未再出现时用快照置顶保留，K 线/周期/视图都不消失
    if (radarOpenDog === undefined) radarOpenDog = null; // P1:K线默认收起,不自动展开第一张
    const openNow = radarOpenDog ? (radarDogs.signals || []).find((x) => x.chain + ":" + x.address === radarOpenDog) : null;
    if (openNow) radarOpenDogSnapshot = openNow;
    const chainLabel = radarDogsChainFilter === "all" ? "全部链" : radarChainLabel(radarDogsChainFilter);
    html += radarSourcesStatusHtml();
    if (radarDogs.staleError)
      html += '<p class="source-line">本轮刷新失败（' + escHtml(radarDogs.staleError) + '），以下为上一轮信号（stale），展开的 K 线保留。</p>';
    if (radarOpenDog && !openNow && radarOpenDogSnapshot && radarDogMatchQuery(radarOpenDogSnapshot, dogQ))
      html += '<p class="source-line">已展开信号本轮队列未再出现，保留上次快照与 K 线（手动收起即移除）：</p>' +
        radarDogCard(radarOpenDogSnapshot, -1);
    html += list.length ? list.map((s, pos) => radarDogCard(s, (radarDogs.signals || []).indexOf(s), pos)).join("")
      : '<div class="radar-empty">当前筛选（' + chainLabel + (["A", "B", "C"].includes(radarDogsFilter) ? " · " + radarDogsFilter + "级" : "") +
        (dogQ ? ' · 搜索「' + escHtml(radarDogsQuery.trim()) + '」' : "") + '）下暂无信号。搜索只在已加载信号内按币种/名称/合约过滤，不新增请求。</div>';
    html += '<p class="source-line">来源：' + escHtml(radarDogs.source || "") + " · 拉取于北京时间 " +
      bjDateTime(Date.parse(radarDogs.fetchedAt || "")) + "。" + escHtml(radarDogs.note || "") +
      " 回购信号无免费标注源，待接入，不编。</p>";
  }
  html += radarHoldingsEmpty();
  html += '<h2 class="radar-sec-title">动态流<small>博主信号 · C 级线索</small></h2>' + radarBloggersHtml();
  html += '<h2 class="radar-sec-title">聪明钱钱包跟踪<small>自填地址 · 不预置名单</small></h2>' + radarWalletsHtml();
  html += '<h2 class="radar-sec-title">人工录入</h2>' +
    '<div class="panel"><div class="radar-form">' +
    '<input class="radar-input" id="radarManualSource" placeholder="信号源（钱包地址或博主账号）">' +
    '<input class="radar-input" id="radarManualNote" placeholder="喊单内容 / 代币合约（原文链接留痕）">' +
    '<button type="button" class="btn btn-ghost" id="radarManualAdd">人工录入为 C 级记录（只记录不推送）</button></div></div>';
  html += radarAccountFold("打狗");
  html += radarRulesFold("规则与复盘（打狗）", RADAR_GRADE_RULES +
    "<p>分级加严（2026-12-25，前后端同口径）：流动性不足（&lt;$30k）/成交量不足·防假流动性（1h量&lt;$10k）/双低才标薄池双低 → C 只记录不进 A/B 推荐位（阈值不变只拆理由）；" +
    "DexScreener Boost 为付费推广，卡面打「付费推广」badge、排序降权不进首屏 A/B、不作背书，X 背书/聪明钱匹配不拿推广位充数；" +
    "队列头部报独立机会数（链+合约去重聚合后）；丢链时按链沿用 ≤10 分钟缓存标 stale 沉底，链状态写本轮缺席·沿用缓存时间，超 10 分钟不用。" +
    "追高（24h≥+200% 或池龄&lt;1h 且 1h≥+50%）标「追高风险·短期急涨」降 C 不进首屏 A/B、不预测回落；" +
    "A 须流动性≥$50k、1h量≥$20k、买&gt;卖且无高危标签（池龄&lt;1h 或流动性&lt;$100k 为高危，故 A 实际须 ≥$100k、池龄≥1h），任一不满足降 B。" +
    "持有人无源标「持有人数据待接入（新池/无源）」不作正面信号，&lt;100 标 watch。雷达只是候选发现层，A/B 与「可小额试」不算进场依据。</p>" +
    "<p>数据完整性：按链独立容错，源状态/链状态在队列头部明示（正常/限流/条目数/沿用缓存）；缓存兜底标 stale 与缓存时间不混排。" +
    "同名跨地址聚合标「同名 N 个地址」，无官网/社交且持有人无源标「同名无源·自行核验合约」。" +
    "卡面显示抓取时间、池龄与雷达首次捕获（跨会话 KV 落库，KV 不可达时会话内回退并标注待接入）；卡面价与 K 线统一 pairAddress，偏差&gt;5% 标「价源偏差·以交易池为准」。" +
    "聪明钱/KOL/博主持仓免钥无公开源，保持待接入，不编条目。</p>" +
    "<p>安全检查硬门槛（GoPlus/RugCheck 浏览器直连，队列前排 A/B 自动查、C 级展开查）：蜜罐/不能卖、买卖税&gt;" + RADAR_SEC.taxHardPct + "%、铸币或冻结权限未放弃、LP 锁定占比&lt;" + RADAR_SEC.lpLockedHardPct + "%、前十持仓集中度&gt;" + RADAR_SEC.top10HardPct + "%（排除 LP/AMM/销毁地址）任一命中即硬伤，最高 C 只记录不推送；税&gt;" + RADAR_SEC.taxWatchPct + "%、集中度&gt;" + RADAR_SEC.top10WatchPct + "%、LP 锁定&lt;" + RADAR_SEC.lpLockedWatchPct + "%、持有人&lt;" + RADAR_SEC.holdersWatch + " 为观察项。查不到标待接入、不因此降级、卡上明说未查；检测结果随定级落账。</p>" +
    "<p>复盘窗口：1 小时 / 24 小时 / 7 天。定级时刻落账（时间、等级、价格快照、来源），事后不改；模拟与真实参与分开记。</p>");
  return html;
}

/* ----- 股票域共用组件（套利 + 抄底） ----- */
async function radarFetchGamma(symbol) {
  try {
    const r = await fetchTimeout("/api/radar-gamma?symbol=" + encodeURIComponent(symbol), null, 12000);
    radarGamma[symbol] = await r.json();
  } catch (e) { radarGamma[symbol] = { ok: false, error: String(e && e.message || e) }; }
  if (radarTab === "arbitrage" || radarTab === "dip") radarRender();
}
/* 美股权威档位：1 SEC EDGAR 官方 > 2 CBOE 期权链 > 3 Yahoo 延迟行情；
   同档按流动性/相关度（EDGAR 观察名单优先、伽马标的按流动性、观察名单按回撤、
   价差按偏离绝对值）。每块/每条标档位。 */
const radarTierChip = (tier, label) => '<span class="sig-chip tier-chip">档位' + tier + " · " + escHtml(label) + "</span>";
function radarAuthorityHtml() {
  return '<p class="source-line">数据权威排序：档位1 SEC EDGAR 官方申报 &gt; 档位2 CBOE 期权链 &gt; 档位3 Yahoo 延迟行情；同档按流动性/相关度排。</p>';
}
function radarAlphaNoteHtml() {
  return '<div class="panel"><h3 style="margin:0 0 6px">Alpha 口径说明<small style="color:var(--muted);font-weight:400"> 只说明定义 · 不编数值</small></h3>' +
    '<p class="sig-meta" style="margin:0">美股语境的 Alpha 指相对基准（如 SPY）的超额收益部分：实际收益扣掉基准涨跌与 Beta 暴露可解释的部分，剩下的才叫 Alpha；' +
    '它需要一段时间的收益序列对基准回归才能估，单日涨跌不是 Alpha。本站不预测、不编 Alpha 数值；与「平台预测」板块、与币安 Alpha 积分是三回事，分开看。</p></div>';
}
function radarGammaHtml() {
  const symBtns = RADAR_GAMMA_SYMBOLS.map((s) =>
    '<button type="button" data-radar-gamma-sym="' + s + '"' + (s === radarGammaSymbol ? ' class="on"' : "") + ">" + s + "</button>").join("");
  let html = '<h2 class="radar-sec-title">美股伽马图 GEX ' + radarTierChip(2, "CBOE 期权链") + '<small>延迟链自算 · 约15分钟延迟</small></h2>' +
    '<div class="radar-filter">' + symBtns + "</div>";
  const g = radarGamma[radarGammaSymbol];
  if (!g) { html += '<div class="radar-empty">正在拉取 CBOE 期权链…</div>'; return html; }
  if (!g.ok) { html += '<div class="radar-empty">CBOE 接口暂不可达（' + escHtml(g.error || "") + '），标待接入，不编伽马数值。</div>'; return html; }
  const net = g.netGex;
  html += '<div class="sig-card"><div class="sig-price-row"><strong class="sig-price">$' + g.spot.toFixed(2) + '</strong>' +
    '<span class="sig-chg">净伽马 GEX/1% <b class="' + (net >= 0 ? "pos" : "neg") + '">' + fmtMoney(net) + "</b> · 零伽马 " +
    (g.zeroGamma ? "$" + g.zeroGamma.toFixed(2) : "--") + "</span></div>" +
    (g.greeks ? '<div class="sig-nums sig-nums-sub">' +
      "<div><span>OI加权 Delta（股当量）</span><strong>" + Math.round(g.greeks.netDeltaShares).toLocaleString("en-US") + "</strong></div>" +
      "<div><span>OI加权 Theta（$/日）</span><strong>" + fmtMoney(g.greeks.netThetaPerDay) + "</strong></div>" +
      "<div><span>OI加权 Vega（$/波动率点）</span><strong>" + fmtMoney(g.greeks.netVegaPerVolPt) + "</strong></div></div>" +
      (g.greeks.atm ? '<p class="sig-meta">ATM 合约 $' + g.greeks.atm.strike + (g.greeks.atm.call ? " Call" : " Put") +
        " · " + g.greeks.atm.days + "天 · IV " + (g.greeks.atm.iv * 100).toFixed(1) + "% · Delta " + g.greeks.atm.delta.toFixed(3) +
        " · Theta " + g.greeks.atm.thetaPerDay.toFixed(3) + "/日 · Vega " + g.greeks.atm.vegaPerVolPt.toFixed(3) + "/波动率点</p>" : "") +
      '<p class="sig-meta">' + escHtml(g.greeks.basis || "") + "</p>"
      : '<p class="sig-meta">Greeks 待接入（链上无可用 IV 合约，不编数值）。</p>') +
    '<details class="radar-subfold"><summary>墙位与 IV（次级）</summary><div class="sig-nums sig-nums-sub">' +
    "<div><span>Call Wall</span><strong>" + (g.callWall ? "$" + g.callWall : "--") + "</strong></div>" +
    "<div><span>Put Wall</span><strong>" + (g.putWall ? "$" + g.putWall : "--") + "</strong></div>" +
    "<div><span>IV30</span><strong>" + (g.iv30 != null ? g.iv30.toFixed(1) + "%" : "--") + "</strong></div></div></details>";
  const bars = (g.bars || []).filter((b) => Math.abs(b.strike / g.spot - 1) <= 0.15);
  const maxAbs = Math.max.apply(null, bars.map((b) => Math.abs(b.gex)).concat([1]));
  const marker = (price, label, cls) => {
    if (!price || !bars.length) return "";
    let bi = 0; bars.forEach((b, i) => { if (Math.abs(b.strike - price) < Math.abs(bars[bi].strike - price)) bi = i; });
    const top = (bi + 0.5) / bars.length * 100;
    return '<div class="gamma-marker ' + cls + '" style="top:' + top.toFixed(1) + '%"><span>' + label + " $" + price + "</span></div>";
  };
  html += '<div class="gamma-wrap"><div class="gamma-bars">' + bars.map((b) => {
    const w = Math.max(1, Math.abs(b.gex) / maxAbs * 50);
    const left = b.gex >= 0 ? 50 : 50 - w;
    return '<div class="gamma-row"><span class="k">$' + b.strike + '</span>' +
      '<span class="gamma-track"><span class="gamma-fill ' + (b.gex >= 0 ? "pos" : "neg") + '" style="left:' + left + "%;width:" + w + '%"></span></span>' +
      '<span class="v ' + (b.gex >= 0 ? "pos" : "neg") + '">' + fmtMoney(b.gex) + "</span></div>";
  }).join("") + "</div>" +
    marker(g.zeroGamma, "零伽马", "gm-zero") + marker(g.callWall, "Call Wall", "gm-call") +
    marker(g.putWall, "Put Wall", "gm-put") + "</div>";
  html += '<p class="sig-meta">正伽马（右/绿）压波动，负伽马（左/红）放大波动；横线为零伽马/Call Wall/Put Wall 所在行价位。来源：' + escHtml(g.source || "") +
    " · 链时间戳 " + escHtml(g.chainTimestamp || "--") + " · 参与计算合约 " + g.contractsUsed + " 张。<br>" + escHtml(g.note || "") + "</p></div>";
  return html;
}
async function radarFetchStock(symbol, force) {
  const key = symbol + "|" + radarStockTf;
  const cur = radarStock[key];
  if (cur && cur.loading) return;
  if (!force && cur && (!cur.ok || Date.now() - (cur.fetchedAtMs || 0) < 120000)) return;
  radarStock[key] = cur && cur.candles && cur.candles.length
    ? Object.assign({}, cur, { loading: true }) : { loading: true };
  try {
    const r = await fetchTimeout("/api/radar-stock?symbol=" + encodeURIComponent(symbol) + "&tf=" + encodeURIComponent(radarStockTf));
    const d = await r.json();
    d.fetchedAtMs = Date.now();
    radarStock[key] = d;
  } catch (e) {
    const prev = radarStock[key];
    radarStock[key] = prev && prev.candles && prev.candles.length
      ? Object.assign({}, prev, { loading: false, staleError: String(e && e.message || e) })
      : { ok: false, error: String(e && e.message || e), candles: [] };
  }
  if (radarTab === "arbitrage" || radarTab === "dip") radarRender();
}
function radarStockSymbolNow() {
  return radarStockMarket === "us" ? radarGammaSymbol : radarStockSymbol[radarStockMarket];
}
function radarStockKlineHtml() {
  const m = radarStockMarket;
  const sym = radarStockSymbolNow();
  const conv = m === "cn" ? "A股 · 红涨绿跌" : m === "hk" ? "港股 · 绿涨红跌" : "美股 · 绿涨红跌";
  const symBtns = m === "us"
    ? RADAR_GAMMA_SYMBOLS.map((x) => '<button type="button" data-radar-gamma-sym="' + x + '"' + (x === sym ? ' class="on"' : "") + ">" + x + "</button>").join("")
    : RADAR_STOCK_SYMBOLS[m].map(([x, label]) => '<button type="button" data-radar-stock-sym="' + x + '"' + (x === sym ? ' class="on"' : "") + ">" + label + "</button>").join("");
  const tf = radarStockTf, tfLabel = tf === "1d" ? "日线" : tf;
  let html = '<div class="chart-card"><h3>K线 · ' + tfLabel + " " + radarTierChip(3, "Yahoo 延迟行情") + '<small>' + conv + (m === "us" ? "" : " · 示例名单待你定") + "</small></h3>" +
    '<div class="radar-filter" style="margin:10px 0">' + symBtns + "</div>" +
    radarTfBarHtml("stock", RADAR_STOCK_TFS, tf);
  const d = radarStock[sym + "|" + tf];
  if (!d || (d.loading && !(d.candles || []).length)) html += '<div class="radar-empty">正在拉取 Yahoo ' + tfLabel + ' K线…</div>';
  else if (!d.ok && !(d.candles || []).length) html += '<div class="radar-empty">Yahoo ' + tfLabel + ' 接口暂不可达（' + escHtml(d.error || "") + '），该周期待接入，不画假 K 线。' +
    '<br><button type="button" data-radar-stock-retry="1">重试</button></div>';
  else {
    const cs = d.candles, last = cs[cs.length - 1];
    const base = d.previousClose || (cs[cs.length - 2] && cs[cs.length - 2].c);
    const chgPct = base ? (d.price / base - 1) * 100 : null;
    const upCls = m === "cn" ? "neg" : "pos", downCls = m === "cn" ? "pos" : "neg";
    const hi = Math.max.apply(null, cs.map((c) => c.h)), lo = Math.min.apply(null, cs.map((c) => c.l));
    const volSum = cs.reduce((a, c) => a + (c.v || 0), 0);
    html += '<div class="kline-statbar kline-statbar-slim">' +
      "<div><span>" + escHtml(d.label) + " 最新价</span><strong>" + d.price.toFixed(2) + " " + escHtml(d.currency || "") + "</strong></div>" +
      "<div><span>涨跌（对前收）</span><strong>" + (chgPct == null ? "--" : '<span class="' + (chgPct >= 0 ? upCls : downCls) + '">' + fmtPct(chgPct, 2) + "</span>") + "</strong></div>" +
      "<div><span>区间成交量</span><strong>" + (volSum ? volSum.toLocaleString("en-US", { maximumFractionDigits: 0 }) : "--") + "</strong></div></div>" +
      radarChartBoxHtml('data-radar-stock-kline="' + escHtml(sym + "|" + tf) + '"') +
      '<details class="radar-subfold"><summary>区间高低与口径（次级）</summary><div class="sig-detail">' +
      "<div><span>区间最高/最低</span><div>" + hi.toFixed(2) + " / " + lo.toFixed(2) + "（载入 " + cs.length + " 根口径）</div></div>" +
      "<div><span>来源</span><div>" + tfLabel + " · " + conv + " · Yahoo 延迟行情" +
      (d.loading ? " · 更新中，保留上一版图" : "") +
      (d.staleError ? " · 本轮刷新失败（" + escHtml(d.staleError) + "），显示上一版" : "") + "</div></div></div></details>";
  }
  return html + "</div>";
}
function radarMarketFilterHtml() {
  const markets = [["us", "美股"], ["cn", "A股"], ["hk", "港股"]];
  return '<div class="radar-filter">' + markets.map(([k, label]) =>
    '<button type="button" data-radar-market="' + k + '"' + (radarStockMarket === k ? ' class="on"' : "") + ">" + label + "</button>").join("") +
    '<span class="sig-sub" style="align-self:center">' + (radarStockMarket === "cn" ? "红涨绿跌" : "绿涨红跌") + "</span></div>";
}
function radarStockCommon(kindLabel, skipMarketFilter, skipEdgar) {
  let html = skipMarketFilter ? "" : radarMarketFilterHtml();
  if (radarStockMarket === "us") html += radarAuthorityHtml();
  // 权威排序：EDGAR(1) > CBOE 伽马(2) > Yahoo K线/泡泡/资金流(3)
  if (radarStockMarket === "us" && !skipEdgar)
    html += '<h2 class="radar-sec-title">权威数据 · SEC EDGAR ' + radarTierChip(1, "官方申报") + '<small>申报原文</small></h2>' + radarEdgarHtml(6);
  if (radarStockMarket === "us") { html += radarGammaHtml(); html += radarAlphaNoteHtml(); }
  html += radarStockKlineHtml();
  if (radarStockMarket !== "us")
    html += '<h2 class="radar-sec-title">' + (radarStockMarket === "cn" ? "A股" : "港股") + '资金流 ' + radarTierChip(3, "Yahoo 延迟行情") + '<small>替代伽马 · 成交额口径</small></h2>' + radarFundFlowHtml();
  html += '<details class="panel fold radar-bubble-fold" style="margin-top:16px"><summary>风险 × 回撤泡泡图（折叠）' + radarTierChip(3, "Yahoo 延迟行情") + '</summary><div class="fold-body">' + radarBubbleHtml() + "</div></details>";
  if (radarStockMarket === "us") html += radarFundFlowHtml();
  return html;
}
function radarRenderArbitrage() {
  let html = '<h2 class="radar-sec-title" style="margin-top:0">事件队列 · SEC EDGAR ' + radarTierChip(1, "官方申报") + '<small>8-K 等官方申报 · 决策优先</small></h2>' + radarEdgarHtml(8);
  html += '<p class="source-line">指数调整：EDGAR 全文检索关键词（index reconstitution 等）已接入服务端 ?q=index 模式，关键词命中不等于已确认调整，须核原文；指数公司官方调整公告无免费结构化源，不编名单。</p>';
  html += radarStockCommon("套利", false, true);
  html += '<details class="panel fold" style="margin-top:16px"><summary>价差队列（双重上市 / ETF 指示性价差 · 折叠）' + radarTierChip(3, "Yahoo 延迟行情") + '</summary><div class="fold-body">' + radarSpreadHtml() + "</div></details>";
  html += radarHoldingsEmpty();
  html += radarAccountFold("股票套利");
  html += radarRulesFold("规则与复盘（股票套利）", RADAR_GRADE_RULES +
    "<p>复盘窗口：事件窗口与 30 天。失效条件（价差扩大、事件取消）随信号落账，事后不改。</p>");
  return html;
}
function radarRenderDip() {
  let html = radarMarketFilterHtml();
  const watch = '<h2 class="radar-sec-title">抄底观察名单 ' + radarTierChip(3, "Yahoo 延迟行情") + '<small>示例名单 · 真实统计 · 同档按回撤相关度排序</small></h2>' + radarWatchlistHtml();
  if (radarStockMarket === "us") { html += radarStockCommon("抄底", true); html += watch; }
  else { html += watch; html += radarStockCommon("抄底", true); }
  html += radarHoldingsEmpty();
  html += radarAccountFold("主流股抄底");
  html += radarRulesFold("规则与复盘（主流股抄底）", RADAR_GRADE_RULES +
    "<p>复盘窗口：事件窗口与 30 天。美股/港股绿涨红跌，A股红涨绿跌，页角标注惯例。</p>");
  return html;
}

/* ----- 币安打新 ----- */
async function radarFetchLaunch() {
  try {
    const r = await fetchTimeout("/api/radar-launch", null, 12000);
    radarLaunch = await r.json();
  } catch (e) { radarLaunch = { ok: false, error: String(e && e.message || e), items: [] }; }
  if (radarTab === "launch") radarRender();
}
/* ----- 打新骨架：项目库留痕 / 雷达扫描入口 / 账号昵称（全本地） -----
   账号只记昵称，绝不存密码/验证码/助记词/私钥；项目库只存本浏览器。 */
const RADAR_LAUNCH_LIB_KEY = "actnow-radar-launch-lib-v1";
const RADAR_LAUNCH_ACCOUNTS_KEY = "actnow-radar-launch-accounts-v1";
const RADAR_LAUNCH_ACCOUNT_KEY = "actnow-radar-launch-account-v1";
const RADAR_LAUNCH_SCAN_KEY = "actnow-radar-launch-scan-v1";
const RADAR_LAUNCH_STATUS = ["关注", "已参与", "已领取", "已放弃", "过期"];
function radarLaunchLib() {
  try { const v = JSON.parse(localStorage.getItem(RADAR_LAUNCH_LIB_KEY) || "[]"); return Array.isArray(v) ? v : []; }
  catch (e) { return []; }
}
function radarLaunchLibSave(list) {
  try { localStorage.setItem(RADAR_LAUNCH_LIB_KEY, JSON.stringify(list.slice(0, 300))); } catch (e) {}
}
function radarLaunchLibAdd(item) {
  const list = radarLaunchLib();
  const dup = list.some((x) => x.name === item.name && (x.link || "") === (item.link || ""));
  if (dup) return false;
  list.unshift(Object.assign({ id: "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    savedAt: Date.now(), status: "关注", note: "", account: radarLaunchCurrentAccount() }, item));
  radarLaunchLibSave(list);
  return true;
}
function radarLaunchAccounts() {
  try { const v = JSON.parse(localStorage.getItem(RADAR_LAUNCH_ACCOUNTS_KEY) || "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string" && x) : []; }
  catch (e) { return []; }
}
function radarLaunchCurrentAccount() {
  try { return localStorage.getItem(RADAR_LAUNCH_ACCOUNT_KEY) || ""; } catch (e) { return ""; }
}
function radarLaunchLastScan() {
  if (radarLaunchScanAt) return radarLaunchScanAt;
  const times = [radarAlpha, radarLaunch, radarBinance]
    .map((x) => x && x.fetchedAt ? Date.parse(x.fetchedAt) : NaN).filter((x) => isFinite(x));
  if (times.length) return Math.max.apply(null, times);
  try { const v = Number(localStorage.getItem(RADAR_LAUNCH_SCAN_KEY)); return isFinite(v) && v > 0 ? v : null; }
  catch (e) { return null; }
}
function radarLaunchScanBarHtml() {
  const at = radarLaunchLastScan();
  return '<div class="panel radar-scanbar"><div><strong>打新雷达扫描</strong>' +
    '<span class="sig-sub"> Alpha 新闻 / 公告目录 / Alpha 代币全表</span></div>' +
    '<span class="sig-sub">上次扫描：' + (at ? "北京时间 " + bjDateTime(at) : "待接入（尚未扫描）") + "</span>" +
    (radarLaunchScanResult ? '<span class="sig-sub">' + escHtml(radarLaunchScanResult) + "</span>" : "") +
    '<button type="button" class="btn btn-ghost" data-radar-launch-scan="1"' + (radarLaunchScanning ? " disabled" : "") + ">" +
    (radarLaunchScanning ? "刷新中…" : "立即扫描") + "</button></div>";
}
function radarLaunchAccountHtml() {
  const accs = radarLaunchAccounts(), cur = radarLaunchCurrentAccount();
  return '<h2 class="radar-sec-title">打新账号<small>本地只记昵称</small></h2>' +
    '<div class="panel"><div class="radar-form">' +
    '<select class="radar-input" id="radarLaunchAccountSel">' +
    '<option value="">未选账号</option>' +
    accs.map((a) => '<option value="' + escHtml(a) + '"' + (a === cur ? " selected" : "") + ">" + escHtml(a) + "</option>").join("") +
    "</select>" +
    '<input class="radar-input" id="radarLaunchAccountName" placeholder="新账号昵称（如：主号 / 小号1）" maxlength="24">' +
    '<div class="sig-actions" style="margin-top:0"><button type="button" id="radarLaunchAccountAdd">添加昵称</button>' +
    (cur ? '<button type="button" id="radarLaunchAccountDel">删除当前昵称</button>' : "") + "</div>" +
    '<p class="source-line">只在本机浏览器记昵称用于项目库留痕区分，<b>不存密码、验证码、助记词、私钥</b>，也不要把它们填进任何输入框。参与确认仍在币安 App 本人操作。</p>' +
    "</div></div>";
}
/* 实战账号入口（雷达/账本页显眼处）：昵称+备注本地存储，与打新账号昵称统一
   （同名合并、当前账号共用 RADAR_LAUNCH_ACCOUNT_KEY）；绝不存密码/验证码/助记词/私钥。 */
const RADAR_ACCOUNTS_V2_KEY = "actnow-radar-accounts-v2";
function radarAccountsV2() {
  let list = [];
  try { const v = JSON.parse(localStorage.getItem(RADAR_ACCOUNTS_V2_KEY) || "[]"); if (Array.isArray(v)) list = v; } catch (e) {}
  const seen = new Set(list.map((x) => x.name));
  radarLaunchAccounts().forEach((name) => { if (!seen.has(name)) list.push({ name, note: "" }); });
  return list.filter((x) => x && x.name);
}
function radarAccountsV2Save(list) {
  try { localStorage.setItem(RADAR_ACCOUNTS_V2_KEY, JSON.stringify(list.slice(0, 20))); } catch (e) {}
  try { localStorage.setItem(RADAR_LAUNCH_ACCOUNTS_KEY, JSON.stringify(list.map((x) => x.name).slice(0, 20))); } catch (e) {}
}
function radarAccountEntryHtml() {
  const accs = radarAccountsV2(), cur = radarLaunchCurrentAccount();
  return '<div class="panel radar-account-entry"><div class="radar-account-head"><strong>实战账号</strong>' +
    '<span class="sig-sub">本地昵称 · 与打新账号统一</span>' +
    (cur ? '<span class="sig-chip ok">当前：' + escHtml(cur) + "</span>" : '<span class="sig-chip">未选账号</span>') + "</div>" +
    (accs.length ? '<div class="dog-pills">' + accs.map((a, i) =>
      '<span class="sig-chip' + (a.name === cur ? " ok" : "") + '">' + escHtml(a.name) +
      (a.note ? " · " + escHtml(a.note) : "") +
      ' <button type="button" class="radar-account-use" data-radar-account-use="' + escHtml(a.name) + '">设为当前</button>' +
      ' <button type="button" class="radar-account-use" data-radar-account-del="' + i + '">删</button></span>').join("") + "</div>" : "") +
    '<div class="radar-form radar-account-form">' +
    '<input class="radar-input" id="radarAccountName" placeholder="账号昵称（如：主号 / 小号1）" maxlength="24">' +
    '<input class="radar-input" id="radarAccountNote" placeholder="备注（可空，如：打狗专用）" maxlength="40">' +
    '<button type="button" class="btn btn-ghost" id="radarAccountAdd">添加实战账号</button></div>' +
    '<p class="source-line">只在本机浏览器记昵称/备注，<b>不存密码、验证码、助记词、私钥</b>，也不要把它们填进任何输入框；不上传、不进公开页。</p></div>';
}
function radarLaunchLibHtml() {
  const list = radarLaunchLib();
  let html = '<h2 class="radar-sec-title">项目库<small>已记录项目留痕 · 只存本浏览器</small></h2>';
  if (!list.length) html += '<div class="radar-empty">项目库为空。在下方项目卡点「存入项目库」，或手动添加；记录名/类型/时间/链接/状态/备注，事后可复盘。</div>';
  else {
    const libQ = radarLibQuery.trim().toLowerCase();
    const libTypes = Array.from(new Set(list.map((x) => x.type || "打新")));
    if (radarLibTypeFilter !== "all" && !libTypes.includes(radarLibTypeFilter)) radarLibTypeFilter = "all";
    const shown = list.map((x, i) => ({ x, i })).filter(({ x }) =>
      (radarLibStatusFilter === "all" || (x.status || "关注") === radarLibStatusFilter) &&
      (radarLibTypeFilter === "all" || (x.type || "打新") === radarLibTypeFilter) &&
      (!libQ || [x.name, x.type, x.note, x.account].some((v) => String(v || "").toLowerCase().includes(libQ))));
    html += '<div class="radar-search"><input class="radar-input" id="radarLibSearch" type="search" autocomplete="off" ' +
      'placeholder="搜项目名 / 备注 / 账号昵称" value="' + escHtml(radarLibQuery) + '">' +
      (radarLibQuery ? '<button type="button" data-radar-lib-search-clear="1">清除</button>' : "") + "</div>" +
      '<div class="radar-lib-filters"><select class="radar-input" id="radarLibStatusFilter" aria-label="按状态筛选">' +
      '<option value="all"' + (radarLibStatusFilter === "all" ? " selected" : "") + '>全部状态</option>' +
      RADAR_LAUNCH_STATUS.map((st) => '<option value="' + st + '"' + (st === radarLibStatusFilter ? " selected" : "") + ">" + st + "</option>").join("") +
      '</select><select class="radar-input" id="radarLibTypeFilter" aria-label="按类型筛选">' +
      '<option value="all"' + (radarLibTypeFilter === "all" ? " selected" : "") + '>全部类型</option>' +
      libTypes.map((t) => '<option value="' + escHtml(t) + '"' + (t === radarLibTypeFilter ? " selected" : "") + ">" + escHtml(t) + "</option>").join("") +
      "</select></div>";
    if (!shown.length) html += '<div class="radar-empty">项目库共 ' + list.length + ' 条，当前搜索/状态/类型筛选下暂无匹配。清掉关键词或换筛选再看。</div>';
    else html += shown.map(({ x, i }) =>
    '<div class="sig-card"><div class="sig-head"><span class="risk-chip mid">' + escHtml(x.type || "打新") + "</span>" +
    '<span class="sig-name">' + escHtml(x.name || "") + "</span>" +
    '<span class="sig-window">' + escHtml(x.status || "关注") + "</span></div>" +
    '<p class="sig-meta">记录于北京时间 ' + bjDateTime(x.savedAt) +
    (x.account ? " · 账号昵称 " + escHtml(x.account) : "") +
    (x.note ? "<br>备注：" + escHtml(x.note) : "") +
    (x.link ? '<br><a href="' + escHtml(x.link) + '" target="_blank" rel="noopener">项目链接 →</a>' : "") + "</p>" +
    '<div class="sig-actions"><select class="radar-input radar-lib-status" data-radar-lib-status="' + i + '">' +
    RADAR_LAUNCH_STATUS.map((st) => '<option value="' + st + '"' + (st === x.status ? " selected" : "") + ">" + st + "</option>").join("") +
    '</select><button type="button" data-radar-lib-del="' + i + '">删除</button></div></div>').join("");
  }
  html += '<div class="panel"><div class="radar-form">' +
    '<input class="radar-input" id="radarLibName" placeholder="项目名（手动添加）">' +
    '<select class="radar-input" id="radarLibType"><option>Alpha 空投</option><option>钱包 TGE</option><option>铸造/Mint</option><option>AI钱包打新</option><option>Launchpool</option><option>Megadrop</option><option>HODLer</option><option>Alpha 代币</option><option>其他</option></select>' +
    '<input class="radar-input" id="radarLibLink" placeholder="链接（官方公告/活动页，可空）">' +
    '<select class="radar-input" id="radarLibStatus">' + RADAR_LAUNCH_STATUS.map((st) => '<option value="' + st + '">' + st + "</option>").join("") + "</select>" +
    '<input class="radar-input" id="radarLibNote" placeholder="备注（门槛/窗口/参与情况，可空）">' +
    '<button type="button" class="btn btn-ghost" id="radarLibAdd">手动存入项目库（仅存本机）</button></div></div>';
  return html;
}
function radarLibSaveBtn(name, type, link) {
  const saved = radarLaunchLib().some((x) => x.name === name && (x.link || "") === (link || ""));
  return '<button type="button" data-radar-lib-save="1" data-lib-name="' + escHtml(name) +
    '" data-lib-type="' + escHtml(type) + '" data-lib-link="' + escHtml(link || "") + '"' +
    (saved ? " disabled" : "") + ">" + (saved ? "已在项目库" : "存入项目库") + "</button>";
}
function radarRenderLaunch() {
  const lines = [["alpha", "Alpha 空投"], ["tge", "钱包 TGE"], ["launchpool", "Launchpool"], ["megadrop", "Megadrop"], ["hodler", "HODLer"]];
  let html = radarLaunchScanBarHtml() + officialChannelsHtml("launch");
  html += '<h2 class="radar-sec-title">打新窗口 · Alpha 空投 / 钱包 TGE<small>新闻扫描 · 原文链接</small></h2>' + radarAlphaCardsHtml();
  html += radarMintHtml();
  html += radarLaunchLibHtml();
  html += radarLaunchAccountHtml();
  html += '<h2 class="radar-sec-title">Alpha 代币雷达<small>币安公开接口 · 最新上线 / 积分倍数</small></h2>' + radarBinanceAlphaHtml();
  html += '<h2 class="radar-sec-title">交易大赛 / 活动<small>币安公告目录 · 近 30 天</small></h2>' + radarBinanceActivitiesHtml();
  html += '<h2 class="radar-sec-title">项目卡队列<small>币安官方公告聚合 · 只读</small></h2>';
  if (!radarLaunch) html += '<div class="radar-empty">正在扫描币安官方公告…</div>';
  else if (!radarLaunch.ok) html += '<div class="radar-empty">币安公告接口暂不可达（' + escHtml(radarLaunch.error || "") + '），标待接入，不编项目名。</div>';
  else if (!(radarLaunch.items || []).length)
    html += '<div class="radar-empty">近 120 天币安公告目录中暂无 Launchpool / Megadrop / HODLer 类公告（更早的同类公告已过期，不冒充在售窗口）。注意：Alpha 空投与钱包 TGE 多由 Binance Wallet 在 X / 币安广场发布，不进公告目录，上方新闻扫描覆盖这两条线（新闻转述口径），仍不能据此判断没有 Alpha 项目，领取以币安 App 的 Alpha 活动页为准。</div>';
  else html += radarLaunch.items.map((it) =>
    '<div class="sig-card"><div class="sig-head"><span class="risk-chip mid">' + escHtml(it.lineLabel) + "</span>" +
    '<span class="sig-sub">' + escHtml(it.catalog) + " · 北京时间 " + bjDateTime(it.releaseDate) + "</span></div>" +
    '<p class="sig-title-line">' + escHtml(it.title) + "</p>" +
    '<div class="sig-actions"><a class="radar-trade-link" href="' + escHtml(it.announcementUrl) + '" target="_blank" rel="noopener">币安官方公告原文 →</a>' +
    radarLibSaveBtn(it.title, it.lineLabel || "打新公告", it.announcementUrl) + "</div></div>").join("");
  if (radarLaunch && radarLaunch.ok)
    html += '<p class="source-line">来源：' + escHtml(radarLaunch.source || "") + " · 拉取于北京时间 " +
      bjDateTime(Date.parse(radarLaunch.fetchedAt || "")) + "。" + escHtml(radarLaunch.note || "") + "</p>";
  html += radarHoldingsEmpty();
  html += '<details class="panel fold" style="margin-top:16px"><summary>五条打新线入口（折叠）</summary><div class="fold-body"><div class="cards">' + lines.map(([k, label]) =>
    '<a class="card" href="https://www.binance.com/en/support/announcement" target="_blank" rel="noopener"><h2>' + label +
    '</h2><p>官方公告与参与入口以币安 App / binance.com 为准，链接校验官方域名防钓鱼。</p><span class="card-go">去币安 →</span></a>').join("") + "</div></div></details>";
  html += radarAccountFold("币安打新");
  html += radarRulesFold("规则与复盘（币安打新）",
    "<p>本期只做项目卡聚合，不接代签、不承诺自动申购或自动领取。「一键打新」= 直达币安官方活动页，由你本人确认参与。</p>" +
    "<p>Alpha 积分口径：积分确认走币安 App 本人点（确认即扣积分）；用 Agentic Wallet 交易 Alpha 代币不计 Alpha 积分。</p>" +
    "<p>每张卡链接校验官方域名（binance.com），防钓鱼仿冒页；项目官网与合约浏览器链接随公告源接入后补齐。</p>" + RADAR_GRADE_RULES);
  return html;
}


/* ----- 活动策略（纯策略笔记记录库，不接交易接口） ----- */
const RADAR_STRATEGIES = [
  { name: "同价贴口单", how: "限价单价格贴着买一或卖一挂，与盘口同价、不挂价差", fit: "刷积分 / 交易活动（需成交笔数与 maker 活跃度类）",
    points: "同价贴口提高成交概率与 maker 活跃度；挂单前先确认活动计分口径（挂单量、成交量还是笔数）",
    risk: "成交后价格可能继续波动；手续费照常计；活动规则可能中途变动，以官方活动页为准", date: "2026-12-24" },
  { name: "限价挂单", how: "限价挂单等待成交，不追价", fit: "攒挂单数 / 成交笔数类活动任务",
    points: "价格挂在可接受区间内等成交，攒活动要求的挂单数或成交笔数；未成交及时撤单复核",
    risk: "长时间不成交占用资金；成交瞬间滑点与后续波动自担；规则变动可能使挂单不计分", date: "2026-12-24" },
  { name: "最优价跟随", how: "按当前最优买一 / 卖一价挂单，盘口变动后跟随刷新挂单价格", fit: "需保持盘口前排成交的积分 / 交易活动",
    points: "手动跟随盘口刷新价格，保持贴口状态；刷新频率与活动计分节奏对齐，不盲目追价",
    risk: "频繁撤改单可能触发风控或不计分；跟随滞后会挂到价差外；手续费与波动成本累积", date: "2026-12-24" },
  { name: "maker 挂单领返佣 / 积分", how: "靠挂单（maker）成交吃手续费返佣或活动积分", fit: "交易赛、积分活动、空投激励类任务",
    points: "以 maker 身份成交对应返佣 / 积分口径；先核对活动是否区分 maker/taker 计分再决定下单方式",
    risk: "返佣与积分价值不确定、不承诺收益；成交后持仓波动可能盖过返佣；活动规则与结算以官方为准", date: "2026-12-24" },
];
function radarRenderStrategy() {
  let html = '<h2 class="radar-sec-title" style="margin-top:0">活动策略记录<small>纯策略笔记 · 下次做活动翻出来对照</small></h2>' +
    '<p class="sig-meta">边界：只记录策略笔记，不接币安交易接口、不自动挂单 / 撤单、不代下单；不承诺收益、不给目标价、不编成交数据；公开页不露余额持仓。风险点含手续费、滑点与活动规则变动，参与前以官方活动页规则为准。</p>';
  html += RADAR_STRATEGIES.map((x) =>
    '<div class="sig-card"><div class="sig-head"><span class="sig-name">' + escHtml(x.name) + '</span>' +
    '<span class="sig-sub">记录日期 ' + escHtml(x.date) + '</span></div>' +
    '<p class="sig-meta">下单方式：' + escHtml(x.how) + '<br>适用活动类型：' + escHtml(x.fit) +
    '<br>要点：' + escHtml(x.points) + '<br>风险点：' + escHtml(x.risk) + '</p></div>').join("");
  /* 未核实的玩法不留空卡，核实后再新增条目 */
  return html;
}

/* ----- 复盘账本 ----- */
function radarRenderLedger() {
  const list = radarLedger();
  let html = radarAccountEntryHtml(); html += '<h2 class="radar-sec-title" style="margin-top:0">信号源 / 模型命中率<small>现价回填 · 决策优先</small></h2>' + radarLedgerStatsHtml();
  html += '<h2 class="radar-sec-title">落账记录<small>定级时刻快照 · 事后不改 · 只存本浏览器</small></h2>';
  if (!list.length) html += '<div class="radar-empty">账本为空。在打狗信号卡点「记入复盘账本」开始落账；每个信号源与模型的命中率长期累计，这是壁垒层。</div>';
  else html += list.map((x) =>
    '<div class="sig-card"><div class="sig-head"><span class="grade grade-' + escHtml(x.grade || "C") + '">' + escHtml(x.grade || "C") + "</span>" +
    '<span class="sig-name">' + escHtml(x.symbol || x.source || "记录") + "</span>" +
    '<span class="risk-chip' + (x.risk === "中" ? " mid" : x.risk === "低" ? " low" : "") + '">' + escHtml(x.risk || "高危") + "</span>" +
    '<span class="sig-sub">' + escHtml(x.kind || "模拟") + " · 北京时间 " + bjDateTime(x.recordedAt) + "</span>" +
    (x.priceUsd != null ? '<span class="sig-window">' + fmtPrice(x.priceUsd) + "</span>" : "") + "</div>" +
    '<details class="radar-subfold"><summary>快照与来源（次级）</summary><p class="sig-meta">' + escHtml(x.note || "") +
    (x.priceUsd != null ? "<br>落账价格快照 " + fmtPrice(x.priceUsd) + " · 流动性 " + fmtMoney(x.liquidityUsd) + " · 市值 " + fmtMoney(x.marketCap) : "") +
    (x.address ? "<br>合约 " + escHtml(x.address) + "（" + escHtml(x.chain || "") + "）" : "") +
    (x.security ? "<br>安全检查快照：" + escHtml(x.security.status === "hard" ? "硬伤未过（" + (x.security.hard || []).join("；") + "）" : x.security.status === "watch" ? "观察项（" + (x.security.watch || []).join("；") + "）" : x.security.status === "unknown" ? "待接入未查" : "通过") + " · " + escHtml(x.security.source || "") + " · 北京时间 " + bjDateTime(x.security.checkedAt) : "") +
    "<br>来源：" + escHtml((x.sources || []).join(" + ") || x.source || "--") +
    (x.address && x.priceUsd && radarLedgerPrices[x.chain + ":" + x.address] != null
      ? "<br>现价 " + fmtPrice(radarLedgerPrices[x.chain + ":" + x.address]) + " · 较落账 " +
        fmtPct((radarLedgerPrices[x.chain + ":" + x.address] / x.priceUsd - 1) * 100, 1)
      : "") + "</p></details></div>").join("");
  html += radarAccountFold("复盘账本");
  html += radarRulesFold("账本规则",
    "<p>每个信号在定级时刻落账：时间、等级、价格/市值快照、来源、模型结论，事后不改。</p>" +
    "<p>结果窗口：打狗 1 小时 / 24 小时 / 7 天；股票事件窗口与 30 天。模拟与真实参与分开记。</p>" +
    "<p>信号源（钱包、博主、新闻源）与模型命中率长期累计，反过来调整信号权重。真实参与记录只进个人区。</p>");
  return html;
}


/* ----- 待接入补齐：Alpha扫描/博主/EDGAR/股票统计/价差/钱包/持仓/账本回填 ----- */
let radarAlpha = null, radarBinance = null, radarBloggers = null, radarEdgar = null, radarStats = null, radarSpread = null;
let radarMint = null; // 铸造/Mint 组：复用 deals X 源 mint 分类字段
let radarAgentMint = null; // AI钱包打新：/api/radar-agentmint（Agentic Wallet+Agent ID 生态，与 Alpha 分开）
let radarAgentMintScanning = false;
let radarWalletTx = {};       // chain:address -> {ok, items, error}
let radarLedgerPrices = {};   // chain:address -> priceUsd
const RADAR_HOLDINGS_KEY = "actnow-radar-holdings-v1";
const RADAR_WALLETS_KEY = "actnow-radar-wallets-v1";
const radarLS = (k) => { try { const v = JSON.parse(localStorage.getItem(k) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
const radarLSSave = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v.slice(0, 200))); } catch (e) {} };

async function radarFetchExtra(url, set, tabs) {
  try {
    const r = await fetchTimeout(url, null, 12000);
    const d = await r.json().catch(() => null);
    set(d && typeof d === "object" ? d : { ok: false, error: "接口返回非 JSON（http " + r.status + "）", items: [] });
  } catch (e) { set({ ok: false, error: String(e && e.message || e), items: [] }); }
  if (tabs.includes(radarTab)) radarRender();
}
const radarFetchAlpha = () => radarFetchExtra("/api/radar-alpha", (v) => radarAlpha = v, ["launch"]);
async function radarFetchMint() {
  try {
    const r = await fetchTimeout("/api/deals", null, 12000);
    const d = await r.json().catch(() => null);
    if (!d || !d.ok) throw new Error((d && d.error) || ("http " + r.status));
    const mintRe = /\bmint\b|minting|铸造|free\s*mint|免费铸造|\bnft\b|\bnfd\b|铭文/i;
    const items = (d.deals || []).filter((x) => x.mint || x.category === "铸造/Mint" ||
      mintRe.test(String(x.title || "") + " " + String(x.summary || "")));
    radarMint = { ok: true, items, fetchedAt: d.fetchedAt || new Date().toISOString() };
  } catch (e) { radarMint = { ok: false, error: String(e && e.message || e), items: [] }; }
  if (radarTab === "launch") radarRender();
}
/* 铸造/Mint 单独成组（与 Alpha/钱包 TGE 分开）：数据来自 X KOL 帖 mint 分类，
   全部标博主线索·以官方为准；Mint 监控主力 wenxue600/ZF_lab/0xXIAOc/yupaopao0，
   KuiGas 丰密 Mint 占比低降为活动类（不进本组主力标注）。 */
function radarMintType(it) {
  if (it.mintType) return it.mintType;
  const t = String(it.title || "") + " " + String(it.summary || "");
  const kinds = [];
  if (/\bnft\b/i.test(t)) kinds.push("NFT");
  if (/\bnfd\b/i.test(t)) kinds.push("NFD");
  if (/free\s*mint|免费铸造/i.test(t)) kinds.push("免费铸造");
  return kinds.length ? kinds.join("·") : "铸造·类型待核实";
}
function radarMintHtml() {
  let html = '<h2 class="radar-sec-title">铸造 / NFT / NFD<small>X KOL 线索 · 与 Alpha/TGE 分开列</small></h2>';
  html += '<p class="source-line" style="margin-top:0">监控：链上达人 @wenxue600 / 追风Lab @ZF_lab / 小C @0xXIAOc / 鱼泡泡 @yupaopao0；丰密 @KuiGas 降为活动类。' +
    '受限：X 免钥只抓镜像 RSS，无官方 mint 名单接口。全部博主线索·以官方为准，不背书。</p>';
  if (!radarMint) return html + '<div class="radar-empty">正在扫描 X 铸造线索…</div>';
  if (!radarMint.ok) return html + '<div class="radar-empty">铸造线索源暂不可达（' + escHtml(radarMint.error || "") + '），标待接入，不编项目。</div>';
  if (!radarMint.items.length) return html + '<div class="radar-empty">本轮未扫到铸造/NFT/NFD 项目，不等于没有（近 72 小时 X 监控账号无命中），以官方渠道为准。</div>';
  return html + radarMint.items.map((it) => {
    const author = (it.kolName || "") + (it.kolHandle ? " @" + it.kolHandle : "");
    const title = String(it.title || "").replace(/^[^：:]{1,30}[：:]\s*/, "");
    return '<div class="sig-card"><div class="sig-head"><span class="risk-chip mid">' + escHtml(radarMintType(it)) + "</span>" +
    '<span class="sig-sub">' + escHtml(author || it.source || "") +
    (it.publishedAt ? " · " + escHtml(timeAgo(it.publishedAt)) : "") + "</span></div>" +
    '<p class="sig-title-line">' + (it.url
      ? '<a href="' + escHtml(it.url) + '" target="_blank" rel="noopener">' + escHtml(title) + "</a>"
      : escHtml(title)) + "</p>" +
    '<p class="sig-meta">博主线索·以官方为准，不背书。</p>' +
    '<div class="sig-actions">' +
    (it.url ? '<a class="radar-trade-link" href="' + escHtml(it.url) + '" target="_blank" rel="noopener">原帖 →</a>' : "") +
    radarLibSaveBtn(title || "铸造线索", "铸造/Mint", it.url || "") + "</div></div>";
  }).join("");
}

/* ----- AI钱包打新（Agentic Wallet + Agent ID .ai 生态，独立板块） -----
   与币安打新（Alpha 空投/钱包 TGE/Launchpool…）及通用铸造组分开，不混数据。
   官方名 Binance Agentic Wallet，身份 Agent ID（xxx.ai），只能 App 内领取；
   项目多为第三方「只有 .ai 钱包能打」的铭文铸造/打新币，官方目录明示
   第三方仅展示、不背书。只做信息聚合与提醒：不碰私钥、不自动签名/交易。 */
async function radarFetchAgentMint(fresh) {
  try {
    const r = await fetchTimeout("/api/radar-agentmint" + (fresh ? "?fresh=1" : ""), null, 15000);
    const d = await r.json().catch(() => null);
    radarAgentMint = d && typeof d === "object" ? d
      : { ok: false, error: "接口返回非 JSON（http " + r.status + "）", items: [], sources: [] };
  } catch (e) { radarAgentMint = { ok: false, error: String(e && e.message || e), items: [], sources: [] }; }
  if (radarTab === "agentmint") radarRender();
}
function radarRenderAgentMint() {
  const d = radarAgentMint;
  const off = (d && d.official) || {};
  let html = '<div class="panel radar-scanbar"><div><strong>AI钱包打新雷达</strong>' +
    '<span class="sig-sub"> Binance Agentic Wallet + Agent ID（.ai）生态 · 铭文铸造/打新币</span></div>' +
    '<span class="sig-sub">' + (d && d.fetchedAt ? "上次扫描：北京时间 " + bjDateTime(Date.parse(d.fetchedAt)) : "尚未扫描") + "</span>" +
    '<button type="button" class="btn btn-ghost" data-radar-agentmint-scan="1"' + (radarAgentMintScanning ? " disabled" : "") + ">" +
    (radarAgentMintScanning ? "刷新中…" : "立即扫描") + "</button></div>";
  html += '<p class="source-line" style="margin-top:0">这不是币安 Alpha：Alpha 是积分空投/TGE（在「币安打新」页）；' +
    '这里扫只有持有 Agent ID（xxx.ai）的 Agentic Wallet 才能参与的第三方铭文铸造/打新币。' +
    'Agent ID 只能在币安 App 内领取（Web3 Wallet → Agent ID），任何站外「领取/代领」都是诈骗。' +
    '本站只做信息聚合与提醒，不碰私钥、不自动签名/交易。</p>';
  html += '<div class="cards">' +
    '<a class="card" href="' + escHtml(off.directoryUrl || "https://web3.binance.com/en/agent-id") + '" target="_blank" rel="noopener"><h2>官方生态目录</h2>' +
    '<p>Built on Agent ID：币安官方列出的第三方项目（官方明示仅展示、不背书）。</p><span class="card-go">去官方目录 →</span></a>' +
    '<a class="card" href="' + escHtml(off.faqUrl || "https://www.binance.com/en/support/faq/detail/3ff00e2d488a41c4aaa4aabb6fc36763") + '" target="_blank" rel="noopener"><h2>Agentic Wallet 官方 FAQ</h2>' +
    '<p>钱包规则、限额与安全边界以币安官方说明为准。</p><span class="card-go">看官方 FAQ →</span></a>' +
    '<a class="card" href="' + escHtml(off.aiProUrl || "https://ai.binance.com/") + '" target="_blank" rel="noopener"><h2>Binance AI Pro</h2>' +
    '<p>官方 AI 入口；是否参与、签什么交易由你本人确认。</p><span class="card-go">去 AI Pro →</span></a></div>';
  if (!d) return html + '<div class="radar-empty">正在扫描 AI钱包打新线索（X 官方/KOL + 官方目录探测）…</div>';
  if (!d.ok) return html + '<div class="radar-empty">扫描源暂不可达（' + escHtml(d.error || "") + '），标 BLOCKED，不编项目。官方入口见上方卡片。</div>';
  const srcLine = (d.sources || []).map((x) =>
    escHtml(x.name) + "：" + (x.state === "ok" ? "正常 " + x.count + " 条"
      : x.state === "empty" ? "源通·本轮 0 条命中"
      : x.state === "blocked" ? "BLOCKED" : "失败") +
    (x.note ? "（" + escHtml(x.note) + "）" : "")).join("；");
  html += '<p class="source-line">数据源：' + srcLine + "。" + escHtml(d.note || "") + "</p>";
  const items = d.items || [];
  html += '<h2 class="radar-sec-title">项目线索队列<small>近 7 天 · 线索以官方为准</small></h2>';
  if (!items.length)
    html += '<div class="radar-empty">本轮已接 X 账号内未扫到 Agent ID 铭文/打新线索，不等于没有项目（无官方公开项目 API，覆盖有限）。去上方官方生态目录核对，或点「立即扫描」重试。</div>';
  else html += items.map((it) => {
    const field = (label, v) => "<div><span>" + label + "</span><strong>" +
      (v == null || v === "" ? "待核实" : escHtml(String(v))) + "</strong></div>";
    return '<div class="sig-card"><div class="sig-head">' +
      '<span class="risk-chip">' + escHtml(it.risk || "高危") + "</span>" +
      '<span class="sig-sub">' + escHtml(it.stage || "待核实") + " · " + escHtml(it.author || "") +
      (it.official ? " · 官方账号" : " · 线索") + (it.promo ? " · 疑似推广" : "") + "</span>" +
      '<span class="sig-window">北京时间 ' + bjDateTime(it.publishedAt) + "</span></div>" +
      '<p class="sig-title-line">' + escHtml(it.title || "") + "</p>" +
      '<div class="sig-nums">' +
      field("参与条件", it.condition) + field("成本", it.cost) +
      field("总量", it.supply) + field("截止", it.deadlineText) + "</div>" +
      '<p class="sig-meta">' + escHtml(it.note || "") +
      (it.contract ? "<br>合约（原文提取，未核实）：" + escHtml(it.contract) : "") + "</p>" +
      '<div class="sig-actions">' +
      (it.url ? '<a class="radar-trade-link" href="' + escHtml(it.url) + '" target="_blank" rel="noopener">原帖 →</a>' : "") +
      (it.projectUrl ? '<a class="radar-trade-link" href="' + escHtml(it.projectUrl) + '" target="_blank" rel="noopener">项目链接（第三方·未核实）→</a>' : "") +
      radarLibSaveBtn(it.title || "AI钱包打新线索", "AI钱包打新", it.url || "") + "</div></div>";
  }).join("");
  html += radarRulesFold("规则与风险（AI钱包打新）",
    "<p>参与条件底线：持有 Agent ID（.ai）的 Agentic Wallet；开发者模式开启后 AI 可代签第三方合约交易，风险自担——只放小额、打完关开发者模式/退出登录。</p>" +
    "<p>成本/限额/总量/截止为原文提取，提取不到标待核实；下单前核官方生态目录、项目合约与真实成交，不看挂单价当收益。</p>" +
    "<p>本站不碰私钥、不自动签名/交易、不承诺收益；C 级线索只记录不推送。参与记录存入项目库（类型 AI钱包打新）复盘。</p>");
  return html;
}
const radarFetchBinance = () => radarFetchExtra("/api/radar-binance", (v) => radarBinance = v, ["launch"]);
const radarFetchBloggers = () => radarFetchExtra("/api/radar-bloggers", (v) => radarBloggers = v, ["dogs"]);
const radarFetchEdgar = () => radarFetchExtra("/api/radar-edgar", (v) => radarEdgar = v, ["arbitrage", "dip"]);
const radarFetchStats = () => radarFetchExtra("/api/radar-stockstats", (v) => radarStats = v, ["arbitrage", "dip"]);
const radarFetchSpread = () => radarFetchExtra("/api/radar-spread", (v) => radarSpread = v, ["arbitrage"]);

/* Alpha 空投/钱包TGE 新闻扫描卡（与公告目录合并，来源标注区分） */
function radarAlphaCardsHtml() {
  if (!radarAlpha) return '<div class="radar-empty">正在扫描 Alpha 空投新闻源（PANews 等）…</div>';
  if (!radarAlpha.ok) return '<div class="radar-empty">Alpha 新闻扫描源暂不可达（' + escHtml(radarAlpha.error || "") + '），如实标注，不编项目。领取以币安 App Alpha 活动页为准。</div>';
  const items = radarAlpha.items || [];
  if (!items.length) return '<div class="radar-empty">近 7 天新闻源未扫到 Alpha 空投/钱包 TGE 条目（源：' + escHtml(radarAlpha.source || "") + '）。不等于没有项目，领取以币安 App 为准。</div>';
  return items.map((it) => {
    const ex = it.extracted || {};
    const field = (label, v, suffix) => "<div><span>" + label + "</span><strong>" +
      (v == null || v === "" ? "待核实" : escHtml(String(v)) + (suffix || "")) + "</strong></div>";
    return '<div class="sig-card"><div class="sig-head"><span class="risk-chip mid">' +
      escHtml(it.line === "tge" ? "钱包 TGE" : "Alpha 空投") + '</span>' +
      '<span class="sig-window">北京时间 ' + bjDateTime(it.publishedAt) + "</span></div>" +
      '<p class="sig-title-line">' + escHtml(it.title) + "</p>" +
      '<div class="sig-price-row"><span class="sig-chg">积分门槛 <b>' +
      (ex.pointsThreshold == null ? "待核实" : escHtml(String(ex.pointsThreshold)) + " 分") + "</b> · 截止/窗口 <b>" +
      (ex.deadlineText ? escHtml(String(ex.deadlineText)) : "待核实") + "</b></span></div>" +
      '<details class="radar-subfold"><summary>扣分/数量/来源（次级）</summary>' +
      '<div class="sig-nums sig-nums-sub">' + field("确认扣分", ex.pointsCost, " 分") +
      field("领取数量", ex.amount) + "</div>" +
      '<p class="sig-meta">新闻扫描 · ' + escHtml(it.source || "") + "。字段从新闻原文提取，提取不到标待核实；新闻转述口径，领取与扣分以币安 App Alpha 活动页为准，不自动申购。</p></details>" +
      '<div class="sig-actions">' +
      (it.link ? '<a class="radar-trade-link" href="' + escHtml(it.link) + '" target="_blank" rel="noopener">新闻原文 →</a>' : "") +
      radarLibSaveBtn(it.title, it.line === "tge" ? "钱包 TGE" : "Alpha 空投", it.link || "") + "</div></div>";
  }).join("");
}

/* Alpha 代币雷达（币安公开接口全表：最新上线 + 积分倍数币） */
function radarAlphaTokenCard(t, tag) {
  const chg = t.percentChange24h;
  const chgHtml = chg == null ? "--" :
    '<span style="color:' + (chg >= 0 ? "#2ecc71" : "#e74c3c") + '">' + (chg >= 0 ? "+" : "") + chg.toFixed(2) + "%</span>";
  return '<div class="sig-card"><div class="sig-head">' +
    (tag ? '<span class="risk-chip mid">' + escHtml(tag) + "</span>" : "") +
    '<span class="sig-name">' + escHtml(t.symbol) + "</span>" +
    '<span class="sig-chain">' + escHtml(t.chainName || "") + "</span>" +
    (t.onlineTge ? '<span class="sig-chip ok">TGE 标记</span>' : "") +
    (t.onlineAirdrop ? '<span class="sig-chip ok">空投标记</span>' : "") +
    '<span class="sig-window">上线 ' + bjDateTime(t.listingTime) + "</span></div>" +
    '<div class="sig-price-row"><strong class="sig-price">' + fmtPrice(t.price) + "</strong>" +
    '<span class="sig-chg">24h ' + chgHtml + "</span></div>" +
    '<details class="radar-subfold"><summary>量/流动性/市值/合约（次级）</summary>' +
    '<div class="sig-nums sig-nums-sub">' +
    "<div><span>24h 成交量</span><strong>" + fmtMoney(t.volume24h) + "</strong></div>" +
    "<div><span>流动性</span><strong>" + fmtMoney(t.liquidity) + "</strong></div>" +
    "<div><span>市值</span><strong>" + fmtMoney(t.marketCap) + "</strong></div>" +
    "<div><span>积分倍数</span><strong>" + (t.mulPoint == null ? "--" : "×" + t.mulPoint) + "</strong></div></div>" +
    (t.contractAddress ? '<p class="sig-meta" style="word-break:break-all">合约 ' + escHtml(t.contractAddress) + "</p>" : "") +
    "</details>" +
    '<div class="sig-actions">' + radarLibSaveBtn(t.symbol, "Alpha 代币", "") + "</div>" +
    radarTradeLinks(t.chainName, t.contractAddress, null, true) + "</div>";
}
function radarBinanceAlphaHtml() {
  if (!radarBinance) return '<div class="radar-empty">正在拉取币安 Alpha 代币全表（公开接口）…</div>';
  if (!radarBinance.ok || !radarBinance.alpha)
    return '<div class="radar-empty">币安 Alpha 公开接口暂不可达（' + escHtml(radarBinance.alphaError || radarBinance.error || "") + '），如实标注，不编代币。</div>';
  const a = radarBinance.alpha;
  let html = '<p class="source-line" style="margin-top:0">数据来自币安公开接口（免钥），共 ' + a.total +
    " 个 Alpha 代币；onlineTge 标记 " + a.onlineTgeCount + " 个、onlineAirdrop 标记 " + a.onlineAirdropCount +
    " 个。空投门槛积分/确认扣分/奖池状态公开接口里没有，靠上方新闻扫描与币安 App Alpha 活动页，不要据此判断能否领取。</p>";
  if ((a.mulPointTokens || []).length) {
    html += '<h3 class="radar-sec-title" style="font-size:15px">积分倍数币<small>mulPoint&gt;1 · 刷分重点</small></h3>' +
      a.mulPointTokens.map((t) => radarAlphaTokenCard(t, "×" + t.mulPoint + " 积分")).join("");
  }
  html += '<h3 class="radar-sec-title" style="font-size:15px">最新上线<small>listingTime 倒序前 20</small></h3>' +
    ((a.latest || []).length ? (a.latest || []).map((t) => radarAlphaTokenCard(t, (t.mulPoint || 1) > 1 ? "×" + t.mulPoint + " 积分" : "")).join("")
      : '<div class="radar-empty">Alpha 全表返回 0 个最新上线条目（接口 ok 但列表为空），不编代币。</div>');
  return html;
}

/* 交易大赛 / 活动（公告目录关键词过滤；排行榜需登录无公开接口） */
function radarBinanceActivitiesHtml() {
  if (!radarBinance) return '<div class="radar-empty">正在扫描币安活动公告…</div>';
  if (!radarBinance.ok)
    return '<div class="radar-empty">币安公告接口暂不可达（' + escHtml(radarBinance.error || "") + '），如实标注，不编活动。</div>';
  const items = radarBinance.activities || [];
  let html = '<p class="source-line" style="margin-top:0">来源：币安 Latest Activities 公告目录近 30 天关键词过滤，奖池/交易对从标题提取、提取不到不显示。' +
    "活动是否进行中以公告原文为准；交易大赛排行榜/个人排名需登录、无公开接口，本页不提供。</p>";
  if (!items.length) return html + '<div class="radar-empty">近 30 天公告目录未扫到交易大赛/活动条目，不等于没有活动，以币安 App 为准。</div>';
  const prizeNum = (it) => { const m = String(it.prize || "").replace(/,/g, "").match(/([\d.]+)\s*([KMB])?/i);
    return m ? parseFloat(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || "").toUpperCase()] || 1) : 0; };
  const ongoing = items.filter((it) => !/已过|结束|expired|ended/i.test(it.status || ""));
  const top = (ongoing.length ? ongoing : items).slice().sort((a, b) => prizeNum(b) - prizeNum(a)).slice(0, 3);
  const restAct = items.filter((it) => !top.includes(it));
  const actCard = (it) =>
    '<div class="sig-card"><div class="sig-head"><span class="risk-chip mid">' + escHtml(it.kind) + "</span>" +
    '<span class="sig-sub">北京时间 ' + bjDateTime(it.releaseDate) + " · " + escHtml(it.status) + "</span></div>" +
    '<p class="sig-title-line">' + escHtml(it.title) + "</p>" +
    ((it.prize || it.pair) ? '<div class="sig-nums">' +
      (it.prize ? "<div><span>奖池（标题提取）</span><strong>" + escHtml(it.prize) + "</strong></div>" : "") +
      (it.pair ? "<div><span>标的（标题提取）</span><strong>" + escHtml(it.pair) + "</strong></div>" : "") + "</div>" : "") +
    '<p class="sig-meta"><a href="' + escHtml(it.announcementUrl) + '" target="_blank" rel="noopener">币安官方公告原文（binance.com）→</a></p></div>';
  html += top.map(actCard).join("");
  if (restAct.length) html += '<details class="panel fold" style="margin-top:10px"><summary>其余活动公告（' + restAct.length + ' 条 · 折叠）</summary><div class="fold-body">' + restAct.map(actCard).join("") + "</div></details>";
  return html;
}

/* 博主动态（C 级线索） */
function radarBloggerCard(it) {
  return '<div class="sig-card"><div class="sig-head"><span class="grade grade-C">C</span>' +
    '<span class="sig-name">' + escHtml(it.account || it.handle || "") + '</span>' +
    '<span class="sig-sub">C 级线索 · 只记录不推送 · 北京时间 ' + bjDateTime(it.publishedAt) + "</span></div>" +
    '<p class="sig-title-line sig-text-sub">' + escHtml(it.text || "") + "</p>" +
    (it.link ? '<p class="sig-meta"><a href="' + escHtml(it.link) + '" target="_blank" rel="noopener">原文 →</a></p>' : "") + "</div>";
}
function radarBloggersHtml() {
  if (!radarBloggers) return '<div class="radar-empty">正在拉取权威博主动态（X RSS 镜像）…</div>';
  const items = (radarBloggers && radarBloggers.items) || [];
  if (!radarBloggers.ok || !items.length)
    return '<div class="radar-empty">博主 RSS 镜像暂无可用条目' +
      (radarBloggers.error ? "（" + escHtml(radarBloggers.error) + "）" : "") +
      '，如实标注，不编动态。镜像不稳定，靠新闻源转述兜底。</div>';
  const big = items.filter((it) => /lookonchain|whale/i.test((it.handle || "") + " " + (it.account || "")));
  const rest = items.filter((it) => !big.includes(it));
  let html = big.length ? big.slice(0, 10).map(radarBloggerCard).join("")
    : '<div class="radar-empty">暂无 lookonchain / Whale Alert 大额异动条目。</div>';
  if (rest.length) html += '<details class="panel fold" style="margin-top:10px"><summary>普通喊单 / 其他博主（' + rest.length + ' 条 · C 级线索，折叠）</summary><div class="fold-body">' + rest.slice(0, 15).map(radarBloggerCard).join("") + "</div></details>";
  return html;
}

/* 聪明钱钱包跟踪（用户自填地址，浏览器直连公共 RPC，不预置名单） */
async function radarFetchWalletTx(chain, address) {
  const key = chain + ":" + address;
  if (radarWalletTx[key] && radarWalletTx[key].loading) return;
  radarWalletTx[key] = { loading: true };
  try {
    const r = await fetchTimeout("/api/radar-wallet?chain=" + chain + "&address=" + encodeURIComponent(address));
    radarWalletTx[key] = await r.json();
  } catch (e) { radarWalletTx[key] = { ok: false, error: String(e && e.message || e), items: [] }; }
  if (radarTab === "dogs") radarRender();
}
function radarWalletsHtml() {
  const wallets = radarLS(RADAR_WALLETS_KEY);
  let html = wallets.map((w, i) => {
    const tx = radarWalletTx[w.chain + ":" + w.address];
    const txHtml = !tx || tx.loading ? '<p class="sig-meta">正在拉最近交易…</p>'
      : !tx.ok ? '<p class="sig-meta">RPC 暂不可达（' + escHtml(tx.error || "") + '），不编动态。</p>'
      : (tx.items || []).map((t) => '<p class="sig-meta">' + (t.time ? "北京时间 " + bjDateTime(t.time) + " · " : "") +
          escHtml(t.status) + (t.hash ? " · " + escHtml(t.hash.slice(0, 18)) + "…" : "") +
          (t.link ? ' <a href="' + escHtml(t.link) + '" target="_blank" rel="noopener">查验 →</a>' : "") + "</p>").join("");
    return '<div class="sig-card"><div class="sig-head"><span class="sig-name">' + escHtml(w.label || "钱包") + '</span>' +
      '<span class="sig-sub">' + (w.chain === "solana" ? "Solana" : "BSC") + " · " + escHtml(w.address.slice(0, 10)) + "…" + escHtml(w.address.slice(-6)) + "</span>" +
      '<span class="sig-window"><button type="button" data-radar-wallet-del="' + i + '">移除</button></span></div>' + txHtml + "</div>";
  }).join("");
  html += '<div class="panel"><div class="radar-form">' +
    '<input class="radar-input" id="radarWalletLabel" placeholder="备注名（如：某聪明钱）">' +
    '<input class="radar-input" id="radarWalletAddr" placeholder="钱包地址（Solana 或 BSC 0x…）">' +
    '<select class="radar-input" id="radarWalletChain"><option value="solana">Solana</option><option value="bsc">BSC</option></select>' +
    '<button type="button" class="btn btn-ghost" id="radarWalletAdd">添加钱包跟踪（只存本机）</button>' +
    '<p class="source-line">不预置任何钱包名单，地址由你填；Solana 公共 RPC 挡浏览器直连（403 实测），经本站代理拉最近 10 笔签名；BSC 查近2000块 Transfer，完整历史走 BscScan。</p></div></div>';
  return html;
}

/* EDGAR 事件卡 */
function radarEdgarHtml(limit) {
  if (!radarEdgar) return '<div class="radar-empty">正在拉取 SEC EDGAR 最近申报…</div>';
  const all = radarEdgar.items || [];
  if (!radarEdgar.ok || !all.length)
    return '<div class="radar-empty">SEC EDGAR 暂不可达' + (radarEdgar.error ? "（" + escHtml(radarEdgar.error) + "）" : "") + '，如实标注，不编申报。</div>';
  const WATCH = [/nvidia/i, /tesla/i, /apple/i, /spdr|state street/i, /invesco|qqq/i];
  const card = (it) =>
    '<div class="sig-card"><div class="sig-head"><span class="risk-chip mid">' + escHtml(it.form || "") + '</span>' +
    '<span class="sig-name">' + escHtml(it.company || "") + '</span>' +
    '<span class="sig-sub">申报 北京时间 ' + bjDateTime(typeof it.filedAt === 'number' ? it.filedAt : Date.parse(it.filedAt || '')) + "</span></div>" +
    (it.title ? '<p class="sig-title-line">' + escHtml(it.title) + "</p>" : "") +
    '<p class="sig-meta">' + radarTierChip(1, "SEC EDGAR 官方") + ' 来源 SEC EDGAR 官方申报' +
    (it.link ? ' · <a href="' + escHtml(it.link) + '" target="_blank" rel="noopener">原文（sec.gov）→</a>' : "") + "</p></div>";
  const mine = all.filter((it) => WATCH.some((re) => re.test((it.company || "") + " " + (it.title || ""))));
  let html = '<p class="source-line">同档排序：观察名单公司（NVDA/TSLA/AAPL/SPY/QQQ）相关度优先，其余折叠。</p>' + (mine.length ? mine.slice(0, limit || 8).map(card).join("")
    : '<div class="radar-empty">观察名单公司（NVDA/TSLA/AAPL/SPY/QQQ）近期无新申报；随机申报不进首屏，见下方折叠。</div>');
  html += '<details class="panel fold" style="margin-top:10px"><summary>全部最新申报（' + all.length + ' 条 · 折叠）</summary><div class="fold-body">' + all.slice(0, 15).map(card).join("") + "</div></details>";
  return html;

}

/* 泡泡图 + 资金流（真实统计，轴名写指标本身，无合并分） */
function radarStatsForMarket() {
  if (!radarStats || !radarStats.ok) return null;
  return (radarStats.items || []).filter((x) => x.ok !== false && x.market === radarStockMarket && x.vol20 != null);
}
function radarBubbleHtml() {
  const items = radarStatsForMarket();
  let html = '<div class="chart-card"><h3>风险 × 回撤泡泡图 ' + radarTierChip(3, "Yahoo 延迟行情") + '<small>日线真实计算 · 示例名单</small></h3>';
  if (!radarStats) html += '<div class="radar-empty" style="border:0">正在计算观察名单统计…</div>';
  else if (!items || !items.length) html += '<div class="radar-empty" style="border:0">统计源暂不可达' +
    (radarStats.error ? "（" + escHtml(radarStats.error) + "）" : "") + '，不画假气泡。</div>';
  else html += '<canvas class="kline-canvas" data-radar-bubble="1" style="height:230px"></canvas>' +
    '<p class="kline-note">横轴=近20日波动率（年化%，越右越险）；纵轴=距60日高点回撤%（越上跌得越深）；' +
    '泡泡大小=近5日均成交额；颜色=近5日动量（涨绿跌红，A股反之）。左上=低波动深回撤，抄底先看这里。无合并分，指标各自看。</p>' +
    '<div class="chart-legend">' + items.map((x) => "<span>" + escHtml(x.label || x.symbol) +
      " 波动" + x.vol20.toFixed(0) + "% 回撤" + x.drawdown60.toFixed(1) + "% 5日" + fmtPct(x.momentum5, 1) + "</span>").join("") + "</div>";
  return html + "</div>";
}
function radarDrawBubble(canvas) {
  const items = radarStatsForMarket();
  if (!canvas || !items || !items.length) return;
  const dpr = window.devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight;
  if (!W || !H) return;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const ctx = canvas.getContext("2d"); ctx.scale(dpr, dpr);
  const padL = 34, padB = 22, padT = 10, padR = 12;
  const xmax = Math.max.apply(null, items.map((x) => x.vol20).concat([10])) * 1.15;
  const ymax = Math.max.apply(null, items.map((x) => Math.abs(x.drawdown60)).concat([5])) * 1.15;
  const amax = Math.max.apply(null, items.map((x) => x.amount5 || 0).concat([1]));
  ctx.strokeStyle = "rgba(255,255,255,.15)"; ctx.fillStyle = "rgba(255,255,255,.45)"; ctx.font = "10px sans-serif";
  ctx.beginPath(); ctx.moveTo(padL, padT); ctx.lineTo(padL, H - padB); ctx.lineTo(W - padR, H - padB); ctx.stroke();
  ctx.fillText("回撤%↑", 2, padT + 8); ctx.fillText("波动率% →", W - 62, H - 6);
  const cn = radarStockMarket === "cn";
  items.forEach((x) => {
    const cx = padL + (x.vol20 / xmax) * (W - padL - padR);
    const cy = H - padB - (Math.abs(x.drawdown60) / ymax) * (H - padB - padT);
    const r = 7 + 13 * Math.sqrt((x.amount5 || 0) / amax);
    const up = (x.momentum5 || 0) >= 0;
    ctx.fillStyle = (up !== cn) ? "rgba(14,203,129,.55)" : "rgba(246,70,93,.55)";
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = "bold 10px sans-serif"; ctx.textAlign = "center";
    ctx.fillText(String(x.symbol).replace(/\..*$/, "").replace("^", ""), cx, cy + 3); ctx.textAlign = "left";
  });
}
function radarFundFlowHtml() {
  const items = radarStatsForMarket();
  let html = '<div class="chart-card"><h3>资金流 · 成交额变化 ' + radarTierChip(3, "Yahoo 延迟行情") + '<small>近5日均额 vs 前20日均额</small></h3>';
  if (!radarStats) html += '<div class="radar-empty" style="border:0">正在计算…</div>';
  else if (!items || !items.length) html += '<div class="radar-empty" style="border:0">统计源暂不可达，不画假柱。主力/北向净流入无免费权威源，此处用成交额变化作量能口径并写清，不冒充净流入。</div>';
  else {
    const maxAbs = Math.max.apply(null, items.map((x) => Math.abs(x.amountChg || 0)).concat([1]));
    html += '<div class="gamma-bars">' + items.map((x) => {
      const v = x.amountChg || 0, w = Math.max(1, Math.abs(v) / maxAbs * 50), left = v >= 0 ? 50 : 50 - w;
      const cn = radarStockMarket === "cn";
      const posCls = cn ? "neg" : "pos", negCls = cn ? "pos" : "neg";
      return '<div class="gamma-row"><span class="k">' + escHtml(String(x.symbol).replace(/\..*$/, "")) + '</span>' +
        '<span class="gamma-track"><span class="gamma-fill ' + (v >= 0 ? posCls : negCls) + '" style="left:' + left + "%;width:" + w + '%"></span></span>' +
        '<span class="v ' + (v >= 0 ? posCls : negCls) + '">' + fmtPct(v, 0) + "</span></div>";
    }).join("") + "</div>" +
    '<p class="kline-note">口径：近5日平均成交额（收盘价×成交量）相对前20日均额的变化%。放量=资金关注度上升，不等于净流入；主力/北向净流入无免费权威源，不编。</p>';
  }
  return html + "</div>";
}

/* 价差卡 */
function radarSpreadHtml() {
  if (!radarSpread) return '<div class="radar-empty">正在拉取价差数据（Yahoo 延迟行情）…</div>';
  const items = radarSpread.pairs || radarSpread.items || [];
  if (!radarSpread.ok || !items.length)
    return '<div class="radar-empty">价差源暂不可达' + (radarSpread.error ? "（" + escHtml(radarSpread.error) + "）" : "") + '，如实标注，不编价差。</div>';
  const scale = Math.max.apply(null, items.map((x) => Math.abs(x.spreadPct || 0)).concat([2]));
  const sorted = items.slice().sort((a, b) => Math.abs(b.spreadPct || 0) - Math.abs(a.spreadPct || 0));
  return sorted.map((it) => {
    const v = it.spreadPct, w = v == null ? 0 : Math.min(50, Math.abs(v) / scale * 50);
    const bar = '<div class="spread-bar"><span class="spread-zero"></span>' +
      (v == null ? '<span class="spread-na">偏离待核实</span>'
        : '<span class="spread-fill ' + (v >= 0 ? "pos" : "neg") + '" style="left:' + (v >= 0 ? 50 : 50 - w) + "%;width:" + w + '%"></span>' +
          '<span class="spread-val">' + fmtPct(v, 2) + "</span>") + "</div>";
    return '<div class="sig-card"><div class="sig-head"><span class="sig-name">' + escHtml(it.label || it.pair || "") + '</span>' +
    '<span class="sig-sub">' + escHtml(it.convertedLabel || it.note || "") + "</span></div>" +
    '<div class="sig-nums">' +
    (it.legs || []).map((l) => "<div><span>" + escHtml(l.symbol) + "</span><strong>" +
      (l.price == null ? "--" : l.price.toFixed(2) + " " + escHtml(l.currency || "")) + "</strong></div>").join("") +
    "<div><span>价差</span><strong>" + (it.spreadPct == null ? "待核实" : fmtPct(it.spreadPct, 2)) + "</strong></div></div>" +
    bar +
    '<p class="sig-meta">' + radarTierChip(3, "Yahoo 延迟行情") + " " + escHtml(it.method || radarSpread.note || "Yahoo 延迟行情换算，汇率时点以源为准；价差含延迟与汇率误差，不等于可套利。") + "</p></div>";
  }).join("") + '<p class="source-line">色条刻度：队列内最大偏离 ±' + scale.toFixed(1) + '% 为满格，中心为零偏离。</p>';
}

/* 本地持仓（localStorage，明确标注仅存本机） */
function radarHoldingPrice(h) {
  if (h.kind === "dog") {
    const sig = radarDogs && (radarDogs.signals || []).find((s) => s.address === h.address);
    if (sig && sig.priceUsd != null) return sig.priceUsd;
    return radarLedgerPrices[h.chain + ":" + h.address] != null ? radarLedgerPrices[h.chain + ":" + h.address] : null;
  }
  const st = radarStats && (radarStats.items || []).find((x) => x.symbol === h.address);
  return st && st.price != null ? st.price : null;
}
function radarHoldingsHtml() {
  const list = radarLS(RADAR_HOLDINGS_KEY);
  let html = '<h2 class="radar-sec-title">我的持仓<small>本地录入 · 仅存本机浏览器</small></h2>';
  if (!list.length) html += '<div class="radar-empty">暂无本地持仓。下方录入后按现价汇总市值；只存本机，不上传、不进公开页。</div>';
  else html += list.map((h, i) => {
    const p = radarHoldingPrice(h);
    const mv = p != null ? p * h.qty : null;
    const pnl = p != null && h.cost ? (p / h.cost - 1) * 100 : null;
    return '<div class="sig-card"><div class="sig-head"><span class="sig-name">' + escHtml(h.symbol) + '</span>' +
      '<span class="sig-sub">' + (h.kind === "dog" ? (h.chain === "solana" ? "Solana" : "BSC") + " · " + escHtml(String(h.address).slice(0, 10)) + "…" : escHtml(h.address)) + "</span>" +
      '<span class="sig-window"><button type="button" data-radar-holding-del="' + i + '">删除</button></span></div>' +
      '<div class="sig-price-row"><strong class="sig-price">' + (mv == null ? "--" : fmtMoney(mv)) + "</strong>" +
      '<span class="sig-chg">浮动 ' + (pnl == null ? "--" : fmtPct(pnl, 1)) + " · 现价 " + (p == null ? "待拉取" : fmtPrice(p)) + "</span></div>" +
      '<details class="radar-subfold"><summary>数量/成本（次级）</summary><div class="sig-nums sig-nums-sub">' +
      '<div><span>数量</span><strong>' + h.qty + '</strong></div>' +
      '<div><span>成本价</span><strong>' + (h.cost || "--") + "</strong></div></div></details></div>";
  }).join("");
  html += '<div class="panel"><div class="radar-form">' +
    '<select class="radar-input" id="radarHoldKind"><option value="dog">打狗代币</option><option value="stock">股票（观察名单代码）</option></select>' +
    '<input class="radar-input" id="radarHoldSymbol" placeholder="标的名（如 BONK / NVDA）">' +
    '<input class="radar-input" id="radarHoldAddr" placeholder="合约地址（打狗）或股票代码（如 NVDA / 0700.HK）">' +
    '<select class="radar-input" id="radarHoldChain"><option value="solana">Solana</option><option value="bsc">BSC</option></select>' +
    '<input class="radar-input" id="radarHoldQty" placeholder="数量" inputmode="decimal">' +
    '<input class="radar-input" id="radarHoldCost" placeholder="成本价（USD，可空）" inputmode="decimal">' +
    '<button type="button" class="btn btn-ghost" id="radarHoldAdd">录入本地持仓（仅存本机）</button></div></div>';
  return html;
}
async function radarRefreshHoldingPrices() {
  const list = radarLS(RADAR_HOLDINGS_KEY).filter((h) => h.kind === "dog" && h.address);
  for (const chain of ["solana", "bsc"]) {
    const addrs = list.filter((h) => h.chain === chain).map((h) => h.address);
    if (!addrs.length) continue;
    try {
      const pairs = await radarDexJson("https://api.dexscreener.com/tokens/v1/" + chain + "/" + addrs.join(","));
      (Array.isArray(pairs) ? pairs : []).forEach((p) => {
        if (p.baseToken && p.baseToken.address && p.priceUsd != null)
          radarLedgerPrices[chain + ":" + p.baseToken.address] = Number(p.priceUsd);
      });
    } catch (e) {}
  }
  radarRender();
}

/* 账本结果回填（浏览器直连 DexScreener 查现价） */
async function radarBackfillLedger() {
  const list = radarLedger().filter((x) => x.address && x.chain);
  for (const chain of ["solana", "bsc"]) {
    const addrs = [...new Set(list.filter((x) => x.chain === chain).map((x) => x.address))];
    if (!addrs.length) continue;
    try {
      const pairs = await radarDexJson("https://api.dexscreener.com/tokens/v1/" + chain + "/" + addrs.join(","));
      const best = {};
      (Array.isArray(pairs) ? pairs : []).forEach((p) => {
        if (!p.baseToken || p.priceUsd == null) return;
        const liq = (p.liquidity && p.liquidity.usd) || 0;
        if (!best[p.baseToken.address] || liq > best[p.baseToken.address].liq)
          best[p.baseToken.address] = { liq, price: Number(p.priceUsd) };
      });
      Object.keys(best).forEach((a) => radarLedgerPrices[chain + ":" + a] = best[a].price);
    } catch (e) {}
  }
  radarRender();
}
function radarLedgerStatsHtml() {
  const list = radarLedger().filter((x) => x.address && x.priceUsd);
  const now = Date.now();
  const bucket = (minAgeMs) => {
    const rows = list.filter((x) => now - x.recordedAt >= minAgeMs &&
      radarLedgerPrices[x.chain + ":" + x.address] != null);
    if (!rows.length) return null;
    const wins = rows.filter((x) => radarLedgerPrices[x.chain + ":" + x.address] > x.priceUsd).length;
    const avg = rows.reduce((a, x) => a + (radarLedgerPrices[x.chain + ":" + x.address] / x.priceUsd - 1) * 100, 0) / rows.length;
    return { n: rows.length, wins, avg };
  };
  const h1 = bucket(3600e3), h24 = bucket(24 * 3600e3);
  const line = (label, b) => "<div><span>" + label + "</span><strong>" +
    (b ? b.wins + "/" + b.n + " 上涨 · 均 " + fmtPct(b.avg, 1) : "样本不足") + "</strong></div>";
  return '<div class="sig-card"><div class="sig-nums">' + line("1h 窗口（落账满1h）", h1) +
    line("24h 窗口（落账满24h）", h24) +
    "<div><span>已落账信号</span><strong>" + list.length + "</strong></div></div>" +
    '<p class="sig-meta">回填口径：现价（DexScreener 浏览器直连）对比落账价格快照，上涨记命中；样本量如实标注，样本不足不下结论。模拟与真实分开记。</p>' +
    '<div class="sig-actions"><button type="button" id="radarBackfill">拉现价回填结果</button></div></div>';
}

/* 大户成交标记：GeckoTerminal trades 浏览器直连，方向按 to_token_address 判断 */
let radarTrades = {}; // chain:pool -> {ok, items:[{t,usd,buy,wallet}], error, fetchedAtMs}
async function radarFetchTrades(chain, pool, tokenAddress) {
  const key = chain + ":" + pool;
  const cur = radarTrades[key];
  if (cur && (cur.loading || (cur.ok && Date.now() - cur.fetchedAtMs < 60000))) return;
  radarTrades[key] = cur && cur.items && cur.items.length
    ? Object.assign({}, cur, { loading: true }) : { loading: true };
  try {
    let rows = null;
    try {
      const r = await fetch("https://api.geckoterminal.com/api/v2/networks/" + radarGtNetwork(chain) + "/pools/" + pool +
        "/trades?trade_volume_in_usd_greater_than=200",
        { headers: { accept: "application/json;version=20230302" } });
      if (!r.ok) throw new Error("GeckoTerminal http " + r.status);
      const d = await r.json();
      rows = (d && d.data) || [];
    } catch (eDirect) {
      // 直连跨域/限流失败走站内代理（同构：>$200、方向按 to_token_address、前12）
      const rp = await fetchTimeout("/api/radar-trades?chain=" + encodeURIComponent(chain) + "&pool=" +
        encodeURIComponent(pool) + "&tokenAddress=" + encodeURIComponent(tokenAddress || ""));
      const dp = await rp.json().catch(() => null);
      if (!rp.ok || !dp || !dp.ok) throw new Error((dp && dp.error) || ("trades 代理 http " + rp.status));
      radarTrades[key] = { ok: true, items: dp.items || [], fetchedAtMs: Date.now() };
      if (radarTab === "dogs") radarRender();
      return;
    }
    const items = rows.map((x) => {
      const a = x.attributes || {};
      return {
        t: Date.parse(a.block_timestamp || "") / 1000,
        usd: parseFloat(a.volume_in_usd),
        buy: String(a.to_token_address || "").toLowerCase() === String(tokenAddress || "").toLowerCase(),
        wallet: a.tx_from_address || "",
      };
    }).filter((x) => isFinite(x.t) && isFinite(x.usd)).sort((a, b) => b.usd - a.usd).slice(0, 30);
    radarTrades[key] = { ok: true, items, fetchedAtMs: Date.now() };
  } catch (e) {
    const prev = radarTrades[key];
    radarTrades[key] = prev && prev.items && prev.items.length
      ? Object.assign({}, prev, { loading: false, staleError: String(e && e.message || e) })
      : { ok: false, error: String(e && e.message || e), items: [], fetchedAtMs: Date.now() };
  }
  if (radarTab === "dogs") radarRender();
}
function radarTradesHtml(s) {
  if (!s.pairAddress) return "";
  const tr = radarTrades[s.chain + ":" + s.pairAddress];
  if (!tr || (tr.loading && !(tr.items || []).length)) return '<p class="kline-note">正在拉大额成交（GeckoTerminal trades，>$200）…</p>';
  if (!tr.ok) return '<p class="kline-note">大额成交源暂不可用（' + escHtml(tr.error || "") + '），不编标记。</p>';
  if (!tr.items.length) return '<p class="kline-note">近期无 &gt;$200 大额成交记录（GeckoTerminal trades 真实返回为空）。</p>';
  return '<p class="kline-note">大额成交标记（&gt;$200，GeckoTerminal trades，方向按目标代币判断）：' +
    tr.items.slice(0, 6).map((x, i) => "#" + (i + 1) + " " + (x.buy ? "买入" : "卖出") + " " + fmtMoney(x.usd) +
      " · " + bjDateTime(x.t * 1000).slice(5) + " · 钱包 " + escHtml(x.wallet.slice(0, 6)) + "…").join("；") + "</p>";
}


function radarWatchSparkHtml(x, cn) {
  const vs = (x.closes60 || []).filter((v) => v != null && isFinite(v) && v > 0);
  if (vs.length < 2) return '<div class="dog-mini dog-mini-empty">60日走势待接入（无历史序列）</div>';
  const w = 320, h = 48, pad = 3;
  const lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs);
  const peak = vs.indexOf(hi);
  const X = (i) => pad + i / (vs.length - 1) * (w - pad * 2);
  const Y = (v) => pad + (hi - v) / Math.max(1e-9, hi - lo) * (h - pad * 2);
  const pts = vs.map((v, i) => X(i).toFixed(1) + "," + Y(v).toFixed(1)).join(" ");
  const ddPts = vs.slice(peak).map((v, i) => X(peak + i).toFixed(1) + "," + Y(v).toFixed(1)).join(" ");
  const col = cn ? "#f6465d" : "#0ecb81";
  return '<div class="dog-mini"><svg class="spark" viewBox="0 0 ' + w + " " + h + '" preserveAspectRatio="none" aria-hidden="true">' +
    '<polygon points="' + pad + "," + h + " " + pts + " " + (w - pad) + "," + h + '" fill="' + col + '" opacity="0.12"/>' +
    (peak < vs.length - 1 ? '<polygon points="' + X(peak).toFixed(1) + "," + Y(hi).toFixed(1) + " " + ddPts + " " + (w - pad) + "," + Y(hi).toFixed(1) + '" fill="#f6465d" opacity="0.22"/>' : "") +
    '<line x1="0" x2="' + w + '" y1="' + Y(hi).toFixed(1) + '" y2="' + Y(hi).toFixed(1) + '" stroke="rgba(255,255,255,.3)" stroke-dasharray="3 3"/>' +
    '<polyline points="' + pts + '" fill="none" stroke="' + col + '" stroke-width="1.6"/></svg>' +
    '<span class="dog-mini-tag">60日收盘 · 虚线=60日高点 · 红区=回撤区间（Yahoo 日线）</span></div>';
}
function radarWatchlistHtml() {
  const items = radarStatsForMarket();
  if (!radarStats) return '<div class="radar-empty">正在拉取观察名单统计…</div>';
  if (!items || !items.length) return '<div class="radar-empty">统计源暂不可达，不编名单数据。触发档位（观察/分批）待你拍板，现只展示真实回撤与波动。</div>';
  const cn = radarStockMarket === "cn";
  return items.slice().sort((a,b)=>a.drawdown60-b.drawdown60).map((x) => {
    const upCls = cn ? "neg" : "pos", downCls = cn ? "pos" : "neg";
    return '<div class="sig-card"><div class="sig-head"><span class="sig-name">' + escHtml(x.label || x.symbol) + '</span>' +
    '<span class="sig-sub">示例名单 · ' + radarTierChip(3, "Yahoo 延迟行情") + '</span>' +
    '<span class="sig-window">距60日高点 ' + fmtPct(x.drawdown60,1) + "</span></div>" +
    '<div class="sig-price-row"><strong class="sig-price">' + x.price.toFixed(2) + "</strong>" +
    '<span class="sig-chg">日 <b class="' + ((x.changePct||0)>=0?upCls:downCls) + '">' + fmtPct(x.changePct,2) + "</b></span></div>" +
    radarWatchSparkHtml(x, cn) +
    '<details class="radar-subfold"><summary>波动/动量（次级）</summary><div class="sig-nums sig-nums-sub">' +
    "<div><span>20日波动率</span><strong>" + x.vol20.toFixed(0) + "%</strong></div>" +
    "<div><span>5日动量</span><strong>" + fmtPct(x.momentum5,1) + "</strong></div></div></details></div>";
  }).join("") + '<p class="source-line">按回撤深浅排序；触发档位待你定，不自动给买入结论。</p>';
}


/* ----- T35 Alpha 情报只读看板（/api/alpha/* 白名单） ----- */
let radarAlphaDash = { loading: false, loaded: false, error: null,
  events: [], nextCursor: null, generatedAt: null, health: [], cursors: [],
  loadingMore: false };
function radarAlphaDashBJ(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d)) return "—";
  return d.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai",
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    hour12: false }) + " BJ";
}
async function radarAlphaDashGet(path) {
  const r = await fetchTimeout(path, null, 15000);
  let j = null;
  try { j = await r.json(); } catch (e) { /* fallthrough */ }
  if (!r.ok || !j || j.status === "BLOCKED")
    throw new Error((j && (j.error || j.status)) || ("http_" + r.status));
  return j;
}
async function radarAlphaDashFetch() {
  if (radarAlphaDash.loading) return;
  radarAlphaDash.loading = true; radarAlphaDash.error = null;
  if (radarTab === "alpha") radarRender();
  try {
    const [ev, he, cu] = await Promise.all([
      radarAlphaDashGet("/api/alpha/events?limit=20"),
      radarAlphaDashGet("/api/alpha/health"),
      radarAlphaDashGet("/api/alpha/cursors"),
    ]);
    radarAlphaDash.events = Array.isArray(ev.items) ? ev.items : [];
    radarAlphaDash.nextCursor = ev.next_cursor != null ? ev.next_cursor : null;
    radarAlphaDash.generatedAt = ev.generated_at || null;
    radarAlphaDash.health = Array.isArray(he.items) ? he.items : [];
    radarAlphaDash.cursors = Array.isArray(cu.items) ? cu.items : [];
    radarAlphaDash.loaded = true;
  } catch (e) {
    radarAlphaDash.error = String(e && e.message || e);
  } finally {
    radarAlphaDash.loading = false;
    if (radarTab === "alpha") radarRender();
  }
}
async function radarAlphaDashMore() {
  if (radarAlphaDash.loadingMore || radarAlphaDash.nextCursor == null) return;
  radarAlphaDash.loadingMore = true;
  if (radarTab === "alpha") radarRender();
  try {
    const ev = await radarAlphaDashGet(
      "/api/alpha/events?limit=20&cursor=" + encodeURIComponent(radarAlphaDash.nextCursor));
    const seen = new Set(radarAlphaDash.events.map((x) => x.id));
    (ev.items || []).forEach((x) => { if (!seen.has(x.id)) radarAlphaDash.events.push(x); });
    radarAlphaDash.nextCursor = ev.next_cursor != null ? ev.next_cursor : null;
  } catch (e) {
    radarAlphaDash.error = String(e && e.message || e);
  } finally {
    radarAlphaDash.loadingMore = false;
    if (radarTab === "alpha") radarRender();
  }
}
function radarAlphaDashEventCard(e) {
  const addr = e.contract_address || "";
  const short = addr.length > 14 ? addr.slice(0, 8) + "…" + addr.slice(-6) : addr;
  const url = /^https?:\/\//i.test(e.official_url || "") ? e.official_url : null;
  const score = e.score
    ? "可信 " + escHtml(e.score.credibility == null ? "—" : e.score.credibility) +
      " · 价值 " + escHtml(e.score.value == null ? "—" : e.score.value) +
      " · v" + escHtml(e.score.score_version)
    : "未评分";
  return '<article class="alpha-dash-card">' +
    '<div class="alpha-dash-title">' + escHtml(e.title) + "</div>" +
    '<div class="alpha-dash-badges">' +
    [e.event_type, e.state, e.chain].filter(Boolean).map((x) =>
      '<span class="alpha-dash-badge">' + escHtml(x) + "</span>").join("") +
    "</div>" +
    (addr ? '<div class="alpha-dash-row"><span>合约</span><code>' + escHtml(short) +
      '</code><button type="button" class="alpha-dash-copy" data-alpha-copy="' +
      escHtml(addr) + '">复制</button></div>' : "") +
    (url ? '<div class="alpha-dash-row"><span>官方</span><a href="' + escHtml(url) +
      '" target="_blank" rel="noopener noreferrer">' + escHtml(url) + "</a></div>" : "") +
    '<div class="alpha-dash-row"><span>评分</span><strong>' + score + "</strong></div>" +
    '<div class="alpha-dash-row"><span>发现</span>' + escHtml(radarAlphaDashBJ(e.created_at)) +
    (e.deadline_at ? " · 截止 " + escHtml(radarAlphaDashBJ(e.deadline_at)) : "") +
    "</div></article>";
}
function radarAlphaDashRender() {
  const d = radarAlphaDash;
  if (d.loading && !d.loaded)
    return '<div class="alpha-dash"><p class="alpha-dash-loading">Alpha 情报加载中…（官方源事件 / 双评分 / 健康）</p></div>';
  if (d.error && !d.loaded)
    return '<div class="alpha-dash"><div class="alpha-dash-error">数据暂时不可用：' +
      escHtml(d.error) + '（不显示假空列表）<button type="button" data-alpha-retry="1">重试</button></div></div>';
  const counts = { ok: 0, degraded: 0, down: 0, stale: 0 };
  d.health.forEach((h) => { if (counts[h.status] != null) counts[h.status]++;
    if (h.stale) counts.stale++; });
  const healthRows = d.health.map((h) =>
    '<div class="alpha-dash-health-row"><span class="alpha-dash-dot alpha-dash-' +
    escHtml(h.status) + '"></span><code>' + escHtml(h.component) + "</code>" +
    '<span class="alpha-dash-badge">' + escHtml(h.status) + "</span>" +
    (h.stale ? '<span class="alpha-dash-badge alpha-dash-stale">超时未更新</span>' : "") +
    '<span class="alpha-dash-muted">最近正常 ' + escHtml(radarAlphaDashBJ(h.last_ok_at)) +
    " · 错误 " + escHtml(h.last_error || "—") + "</span></div>").join("");
  const cursorRows = d.cursors.map((c) =>
    "<tr><td><code>" + escHtml(c.source_name) + "</code></td><td>" +
    escHtml(c.last_block == null ? "—" : c.last_block) + "</td><td>" +
    escHtml(radarAlphaDashBJ(c.updated_at)) + "</td></tr>").join("");
  return '<div class="alpha-dash">' +
    (d.error ? '<div class="alpha-dash-error">刷新失败：' + escHtml(d.error) +
      '<button type="button" data-alpha-retry="1">重试</button></div>' : "") +
    '<div class="alpha-dash-head"><strong>事件 ' + d.events.length + " 条</strong>" +
    '<span class="alpha-dash-muted">生成 ' + escHtml(radarAlphaDashBJ(d.generatedAt)) + "</span>" +
    '<button type="button" data-alpha-refresh="1"' + (d.loading ? " disabled" : "") + ">" +
    (d.loading ? "刷新中…" : "刷新") + "</button></div>" +
    '<div class="alpha-dash-events">' +
    (d.events.length ? d.events.map(radarAlphaDashEventCard).join("")
      : '<p class="alpha-dash-muted">暂无事件（API 返回空列表）</p>') + "</div>" +
    (d.nextCursor != null
      ? '<button type="button" class="alpha-dash-more" data-alpha-more="1"' +
        (d.loadingMore ? " disabled" : "") + ">" +
        (d.loadingMore ? "加载中…" : "加载更多") + "</button>" : "") +
    '<details class="alpha-dash-fold" open><summary>采集健康：ok ' + counts.ok +
    " · degraded " + counts.degraded + " · down " + counts.down +
    " · 超时 " + counts.stale + "（共 " + d.health.length + " 组件）</summary>" +
    healthRows + "</details>" +
    '<details class="alpha-dash-fold"><summary>数据源游标（' + d.cursors.length +
    '）</summary><div class="alpha-dash-table-wrap"><table class="alpha-dash-table">' +
    "<thead><tr><th>source</th><th>last_block</th><th>updated</th></tr></thead><tbody>" +
    cursorRows + "</tbody></table></div></details>" +
    '<p class="alpha-dash-muted">只读白名单 API；评分缺输入如实为 0/未评分，不构成投资建议。</p></div>';
}

/* ----- 雷达渲染与事件 ----- */
function radarRender() {
  const body = $("radarBody");
  if (!body) return;
  // 板块顺序按决策优先级：打狗信号队列 > 打新窗口 > 套利事件 > 抄底观察 > 账本
  const tabsEl = $("radarTabs");
  if (tabsEl && !tabsEl.dataset.radarOrdered) {
    ["dogs", "launch", "alpha", "agentmint", "arbitrage", "dip", "strategy", "ledger"].forEach((k) => {
      const b = tabsEl.querySelector('[data-radar-tab="' + k + '"]');
      if (b) tabsEl.appendChild(b);
    });
    tabsEl.dataset.radarOrdered = "1";
  }
  document.querySelectorAll("#radarTabs button").forEach((b) =>
    b.classList.toggle("on", b.dataset.radarTab === radarTab));
  if (radarTab === "dogs") body.innerHTML = radarRenderDogs();
  else if (radarTab === "arbitrage") body.innerHTML = radarRenderArbitrage();
  else if (radarTab === "dip") body.innerHTML = radarRenderDip();
  else if (radarTab === "launch") body.innerHTML = radarRenderLaunch();
  else if (radarTab === "alpha") body.innerHTML = radarAlphaDashRender();
  else if (radarTab === "agentmint") body.innerHTML = radarRenderAgentMint();
  else if (radarTab === "strategy") body.innerHTML = radarRenderStrategy();
  else body.innerHTML = radarRenderLedger();
  radarBind();
  // 展开的打狗卡：拉 K 线并绘制
  if (radarTab === "dogs" && radarOpenDog) {
    const sig = ((radarDogs && radarDogs.signals) || []).find((x) => x.chain + ":" + x.address === radarOpenDog) || radarOpenDogSnapshot;
    if (sig) { radarFetchSec(sig.chain, sig.address); radarFetchTokenInfo(sig.chain, sig.address, true); radarFetchSameName(sig); radarFetchXFeed(); radarFetchAi(sig); }
    if (sig && sig.pairAddress) { radarFetchKline(sig.chain, sig.pairAddress, false, radarKlineTf, true, sig.address || (sig.contract && sig.contract.address)); radarFetchTrades(sig.chain, sig.pairAddress, sig.address); }
  }
  // 迷你图懒加载：IntersectionObserver 滚动到可见再补拉（含第7张以后），
  // 并发上限 2+GT节流门错峰；失败退避到期由 radarFetchKline 定时重拉
  if (radarTab === "dogs") radarObserveMinis();
  else if (radarMiniObserver) radarMiniObserver.disconnect();
  document.querySelectorAll("[data-radar-kline]").forEach((cv) => {
    const k = radarKline[cv.dataset.radarKline];
    const msig = ((radarDogs && radarDogs.signals) || []).find((x) => x.chain + ":" + x.address === radarOpenDog) || radarOpenDogSnapshot;
    if (k && k.ok) radarMountChart(cv, { key: "dog:" + cv.dataset.radarKline, candles: k.candles,
      markers: msig ? radarDogMarkers(msig) : [],
      up: RADAR_UP, down: RADAR_DOWN, tf: radarKlineTf, defCount: 90,
      fmtPrice: (n) => fmtPrice(n), fmtVol: (v) => fmtMoney(v) });
  });
  if (radarTab === "arbitrage" || radarTab === "dip") {
    radarFetchStock(radarStockSymbolNow());
    document.querySelectorAll("[data-radar-bubble]").forEach((cv) => radarDrawBubble(cv));
    document.querySelectorAll("[data-radar-stock-kline]").forEach((cv) => {
      const d = radarStock[cv.dataset.radarStockKline];
      if (d && d.ok) {
        const cn = radarStockMarket === "cn";
        radarMountChart(cv, { key: "stock:" + cv.dataset.radarStockKline, candles: d.candles,
          up: cn ? RADAR_DOWN : RADAR_UP, down: cn ? RADAR_UP : RADAR_DOWN, tf: radarStockTf,
          defCount: radarStockTf === "1d" ? 129 : 90,
          fmtPrice: (n) => n == null || !isFinite(n) ? "--" : n.toFixed(2),
          fmtVol: (v) => v ? Number(v).toLocaleString("en-US", { maximumFractionDigits: 0 }) : "--" });
      }
    });
  }
}
function radarBind() {
  document.querySelectorAll("[data-alpha-refresh],[data-alpha-retry]").forEach((b) =>
    b.addEventListener("click", () => radarAlphaDashFetch()));
  document.querySelectorAll("[data-alpha-more]").forEach((b) =>
    b.addEventListener("click", () => radarAlphaDashMore()));
  document.querySelectorAll("[data-alpha-copy]").forEach((b) =>
    b.addEventListener("click", () => {
      const v = b.dataset.alphaCopy;
      if (navigator.clipboard) navigator.clipboard.writeText(v).then(() => {
        b.textContent = "已复制"; setTimeout(() => { b.textContent = "复制"; }, 1200);
      }).catch(() => {});
    }));
  document.querySelectorAll("[data-p1-sheet]").forEach((b) =>
    b.addEventListener("click", () => { const sh = $(b.dataset.p1Sheet); if (sh) sh.hidden = false; }));
  document.querySelectorAll("[data-p1-sheet-close]").forEach((b) =>
    b.addEventListener("click", () => { const w = b.closest(".sheet-wrap"); if (w) w.hidden = true; }));
  const dogSearch = $("radarDogsSearch");
  if (dogSearch) {
    let dogSearchTimer = null;
    dogSearch.addEventListener("input", () => {
      radarDogsQuery = dogSearch.value;
      clearTimeout(dogSearchTimer);
      dogSearchTimer = setTimeout(() => radarRenderKeepFocus("radarDogsSearch"), 200);
    });
  }
  document.querySelectorAll("[data-radar-dogs-search-clear]").forEach((b) =>
    b.addEventListener("click", () => { radarDogsQuery = ""; radarRenderKeepFocus("radarDogsSearch"); }));
  const libSearch = $("radarLibSearch");
  if (libSearch) {
    let libSearchTimer = null;
    libSearch.addEventListener("input", () => {
      radarLibQuery = libSearch.value;
      clearTimeout(libSearchTimer);
      libSearchTimer = setTimeout(() => radarRenderKeepFocus("radarLibSearch"), 200);
    });
  }
  document.querySelectorAll("[data-radar-lib-search-clear]").forEach((b) =>
    b.addEventListener("click", () => { radarLibQuery = ""; radarRenderKeepFocus("radarLibSearch"); }));
  const libStatusFilter = $("radarLibStatusFilter");
  if (libStatusFilter) libStatusFilter.addEventListener("change", () => { radarLibStatusFilter = libStatusFilter.value; radarRender(); });
  const libTypeFilter = $("radarLibTypeFilter");
  if (libTypeFilter) libTypeFilter.addEventListener("change", () => { radarLibTypeFilter = libTypeFilter.value; radarRender(); });
  document.querySelectorAll("[data-radar-dog-filter]").forEach((b) =>
    b.addEventListener("click", () => { radarDogsFilter = b.dataset.radarDogFilter; radarRender(); }));
  document.querySelectorAll("[data-radar-dog-chain]").forEach((b) =>
    b.addEventListener("click", () => { radarDogsChainFilter = b.dataset.radarDogChain; radarRender(); }));
  document.querySelectorAll("[data-radar-dog-stage]").forEach((b) =>
    b.addEventListener("click", () => { radarDogsStageFilter = b.dataset.radarDogStage; radarRender(); }));
  document.querySelectorAll("[data-radar-dog-sort]").forEach((b) =>
    b.addEventListener("click", () => { radarDogsSort = b.dataset.radarDogSort; radarRender(); }));
  document.querySelectorAll("[data-radar-record]").forEach((b) =>
    b.addEventListener("click", () => {
      const s = Number(b.dataset.radarRecord) >= 0
        ? radarDogs && radarDogs.signals[Number(b.dataset.radarRecord)] : radarOpenDogSnapshot;
      if (!s) return;
      radarLedgerAdd({
        recordedAt: Date.now(), kind: "模拟", grade: s.grade, risk: s.risk,
        symbol: s.symbol, chain: s.chain, address: s.address,
        priceUsd: s.priceUsd, liquidityUsd: s.liquidityUsd, marketCap: s.marketCap,
        sources: s.sources, note: (s.reasons || []).join("；"), baseGrade: s.baseGrade || s.grade,
        security: (() => { const sec = radarSec[radarSecKey(s.chain, s.address)];
          return sec && !sec.loading ? { status: sec.status, hard: sec.hard, watch: sec.watch, items: sec.items, source: sec.source, checkedAt: sec.checkedAt } : null; })(),
      });
      radarRender();
    }));
  const manualAdd = $("radarManualAdd");
  if (manualAdd) manualAdd.addEventListener("click", () => {
    const src = ($("radarManualSource").value || "").trim();
    const note = ($("radarManualNote").value || "").trim();
    if (!src && !note) return;
    radarLedgerAdd({ recordedAt: Date.now(), kind: "模拟", grade: "C", risk: "高危", source: src || "人工录入", note: note || "人工录入信号，未核实，只记录不推送。", sources: [src || "人工录入"] });
    radarTab = "ledger";
    radarRender();
  });
  document.querySelectorAll("[data-radar-gamma-sym]").forEach((b) =>
    b.addEventListener("click", () => {
      radarGammaSymbol = b.dataset.radarGammaSym;
      radarRender();
      if (!radarGamma[radarGammaSymbol]) radarFetchGamma(radarGammaSymbol);
      radarFetchStock(radarGammaSymbol);
    }));
  document.querySelectorAll("[data-radar-market]").forEach((b) =>
    b.addEventListener("click", () => {
      radarStockMarket = b.dataset.radarMarket;
      radarRender();
      radarFetchStock(radarStockSymbolNow());
      if (radarStockMarket === "us" && !radarGamma[radarGammaSymbol]) radarFetchGamma(radarGammaSymbol);
    }));
  document.querySelectorAll("[data-radar-stock-sym]").forEach((b) =>
    b.addEventListener("click", () => {
      radarStockSymbol[radarStockMarket] = b.dataset.radarStockSym;
      radarRender();
      radarFetchStock(b.dataset.radarStockSym);
    }));
  document.querySelectorAll("[data-radar-dogs-retry]").forEach((b) =>
    b.addEventListener("click", () => { radarDogs = null; radarRender(); radarFetchDogs(); }));
  document.querySelectorAll("[data-radar-kline-retry]").forEach((b) =>
    b.addEventListener("click", () => {
      const parts = String(b.dataset.radarKlineRetry || "").split(":");
      if (parts.length >= 3) radarFetchKline(parts[0], parts.slice(1, -1).join(":"), true, parts[parts.length - 1]);
      else if (parts.length >= 2) radarFetchKline(parts[0], parts.slice(1).join(":"), true);
    }));
  document.querySelectorAll("[data-radar-kline-tf]").forEach((b) =>
    b.addEventListener("click", () => {
      radarKlineTf = b.dataset.radarKlineTf;
      radarRender();
      const sig = radarDogs && (radarDogs.signals || []).find((x) => x.chain + ":" + x.address === radarOpenDog);
      if (sig && sig.pairAddress) radarFetchKline(sig.chain, sig.pairAddress, false, radarKlineTf, false, sig.address || (sig.contract && sig.contract.address));
    }));
  document.querySelectorAll("[data-radar-stock-tf]").forEach((b) =>
    b.addEventListener("click", () => {
      radarStockTf = b.dataset.radarStockTf;
      radarRender();
      radarFetchStock(radarStockSymbolNow());
    }));
  document.querySelectorAll("[data-radar-stock-retry]").forEach((b) =>
    b.addEventListener("click", () => radarFetchStock(radarStockSymbolNow(), true)));
  document.querySelectorAll("[data-radar-chart-zoom]").forEach((b) =>
    b.addEventListener("click", () => {
      const cv = b.closest(".kline-wrap, .chart-card") && b.closest(".kline-wrap, .chart-card").querySelector("canvas.kline-chart");
      if (cv && cv._radarZoom) cv._radarZoom(Number(b.dataset.radarChartZoom));
    }));
  document.querySelectorAll("[data-radar-chart-reset]").forEach((b) =>
    b.addEventListener("click", () => {
      const wrap = b.closest(".kline-wrap, .chart-card");
      const cv = wrap && wrap.querySelector("canvas.kline-chart");
      if (cv && cv._radarReset) cv._radarReset();
    }));
  document.querySelectorAll("[data-radar-open]").forEach((b) =>
    b.addEventListener("click", () => {
      const sig = Number(b.dataset.radarOpen) >= 0
        ? radarDogs && radarDogs.signals[Number(b.dataset.radarOpen)]
        : radarOpenDogSnapshot;
      if (!sig) return;
      const key = sig.chain + ":" + sig.address;
      radarOpenDog = radarOpenDog === key ? null : key;
      if (radarOpenDog) {
        radarOpenDogSnapshot = sig;
        if (sig.pairCreatedAt && Date.now() - sig.pairCreatedAt < 15 * 60e3) radarKlineTf = "1m";
      } else radarOpenDogSnapshot = null;
      radarRender();
      if (radarOpenDog && sig.pairAddress) { radarFetchKline(sig.chain, sig.pairAddress, false, radarKlineTf, false, sig.address || (sig.contract && sig.contract.address)); radarFetchTrades(sig.chain, sig.pairAddress, sig.address); }
    }));
  const holdAdd = $("radarHoldAdd");
  if (holdAdd) holdAdd.addEventListener("click", () => {
    const symbol = ($("radarHoldSymbol").value || "").trim();
    const address = ($("radarHoldAddr").value || "").trim();
    const qty = parseFloat($("radarHoldQty").value);
    if (!symbol || !address || !isFinite(qty) || qty <= 0) return;
    const list = radarLS(RADAR_HOLDINGS_KEY);
    list.unshift({ kind: $("radarHoldKind").value, symbol, address, chain: $("radarHoldChain").value,
      qty, cost: parseFloat($("radarHoldCost").value) || null, addedAt: Date.now() });
    radarLSSave(RADAR_HOLDINGS_KEY, list);
    radarRender(); radarRefreshHoldingPrices();
  });
  document.querySelectorAll("[data-radar-holding-del]").forEach((b) =>
    b.addEventListener("click", () => {
      const list = radarLS(RADAR_HOLDINGS_KEY); list.splice(Number(b.dataset.radarHoldingDel), 1);
      radarLSSave(RADAR_HOLDINGS_KEY, list); radarRender();
    }));
  const walletAdd = $("radarWalletAdd");
  if (walletAdd) walletAdd.addEventListener("click", () => {
    const address = ($("radarWalletAddr").value || "").trim();
    if (!address) return;
    const chain = $("radarWalletChain").value;
    const list = radarLS(RADAR_WALLETS_KEY);
    list.unshift({ label: ($("radarWalletLabel").value || "").trim(), address, chain, addedAt: Date.now() });
    radarLSSave(RADAR_WALLETS_KEY, list);
    radarRender(); radarFetchWalletTx(chain, address);
  });
  document.querySelectorAll("[data-radar-wallet-del]").forEach((b) =>
    b.addEventListener("click", () => {
      const list = radarLS(RADAR_WALLETS_KEY); list.splice(Number(b.dataset.radarWalletDel), 1);
      radarLSSave(RADAR_WALLETS_KEY, list); radarRender();
    }));
  document.querySelectorAll("[data-radar-copy]").forEach((b) =>
    b.addEventListener("click", async () => {
      const addr = b.dataset.radarCopy;
      try { await navigator.clipboard.writeText(addr); b.textContent = "已复制 ✓"; }
      catch (e) { const ta = document.createElement("textarea"); ta.value = addr; document.body.appendChild(ta); ta.select();
        try { document.execCommand("copy"); b.textContent = "已复制 ✓"; } catch (e2) { b.textContent = addr; } ta.remove(); }
      setTimeout(() => { b.textContent = "复制合约"; }, 1600);
    }));
  document.querySelectorAll(".radar-bubble-fold").forEach((d) =>
    d.addEventListener("toggle", () => { if (d.open) d.querySelectorAll("[data-radar-bubble]").forEach((cv) => radarDrawBubble(cv)); }));
  document.querySelectorAll("[data-radar-agentmint-scan]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (radarAgentMintScanning) return;
      radarAgentMintScanning = true; radarRender();
      await radarFetchAgentMint(true);
      radarAgentMintScanning = false; radarRender();
    }));
  document.querySelectorAll("[data-radar-launch-scan]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (radarLaunchScanning) return;
      radarLaunchScanning = true; radarLaunchScanResult = "刷新中（Alpha 新闻/公告目录/Alpha 全表）…";
      radarRender();
      await Promise.allSettled([radarFetchLaunch(), radarFetchAlpha(), radarFetchBinance(), radarFetchMint()]);
      radarLaunchScanning = false;
      radarLaunchScanAt = Date.now();
      try { localStorage.setItem(RADAR_LAUNCH_SCAN_KEY, String(radarLaunchScanAt)); } catch (e) {}
      const cnt = (d, k) => d && d.ok ? ((d[k] || []).length) : null;
      const aN = cnt(radarAlpha, "items"), lN = cnt(radarLaunch, "items");
      const bN = radarBinance && radarBinance.ok && radarBinance.alpha ? radarBinance.alpha.total : null;
      const actN = cnt(radarBinance, "activities");
      radarLaunchScanResult = "扫描完成：Alpha 新闻 " + (aN == null ? "失败（" + ((radarAlpha && radarAlpha.error) || "未知") + "）" : aN + " 条") +
        " · 公告项目 " + (lN == null ? "失败（" + ((radarLaunch && radarLaunch.error) || "未知") + "）" : lN + " 条") +
        " · Alpha 全表 " + (bN == null ? "失败" : bN + " 个") +
        " · 活动公告 " + (actN == null ? "失败" : actN + " 条");
      radarRender();
    }));
  document.querySelectorAll("[data-radar-lib-save]").forEach((b) =>
    b.addEventListener("click", () => {
      radarLaunchLibAdd({ name: b.dataset.libName || "", type: b.dataset.libType || "打新", link: b.dataset.libLink || "" });
      radarRender();
    }));
  document.querySelectorAll("[data-radar-lib-del]").forEach((b) =>
    b.addEventListener("click", () => {
      const list = radarLaunchLib(); list.splice(Number(b.dataset.radarLibDel), 1);
      radarLaunchLibSave(list); radarRender();
    }));
  document.querySelectorAll("[data-radar-lib-status]").forEach((sel) =>
    sel.addEventListener("change", () => {
      const list = radarLaunchLib();
      const it = list[Number(sel.dataset.radarLibStatus)];
      if (it) { it.status = sel.value; radarLaunchLibSave(list); }
      radarRender();
    }));
  const libAdd = $("radarLibAdd");
  if (libAdd) libAdd.addEventListener("click", () => {
    const name = ($("radarLibName").value || "").trim();
    if (!name) return;
    radarLaunchLibAdd({ name, type: $("radarLibType").value, link: ($("radarLibLink").value || "").trim(),
      status: $("radarLibStatus").value, note: ($("radarLibNote").value || "").trim() });
    radarRender();
  });
  const accSel = $("radarLaunchAccountSel");
  if (accSel) accSel.addEventListener("change", () => {
    try { localStorage.setItem(RADAR_LAUNCH_ACCOUNT_KEY, accSel.value); } catch (e) {}
    radarRender();
  });
  const accAdd = $("radarLaunchAccountAdd");
  if (accAdd) accAdd.addEventListener("click", () => {
    const name = ($("radarLaunchAccountName").value || "").trim().slice(0, 24);
    if (!name) return;
    const accs = radarLaunchAccounts();
    if (!accs.includes(name)) accs.push(name);
    try {
      localStorage.setItem(RADAR_LAUNCH_ACCOUNTS_KEY, JSON.stringify(accs.slice(0, 20)));
      localStorage.setItem(RADAR_LAUNCH_ACCOUNT_KEY, name);
    } catch (e) {}
    radarRender();
  });
  const accDel = $("radarLaunchAccountDel");
  if (accDel) accDel.addEventListener("click", () => {
    const cur = radarLaunchCurrentAccount();
    try {
      localStorage.setItem(RADAR_LAUNCH_ACCOUNTS_KEY, JSON.stringify(radarLaunchAccounts().filter((a) => a !== cur)));
      localStorage.setItem(RADAR_LAUNCH_ACCOUNT_KEY, "");
    } catch (e) {}
    radarRender();
  });
  document.querySelectorAll("[data-radar-ai-retry]").forEach((b) =>
    b.addEventListener("click", () => {
      const parts = String(b.dataset.radarAiRetry || "").split(":");
      const sig = ((radarDogs && radarDogs.signals) || []).find((x) => x.chain === parts[0] && x.address === parts.slice(1).join(":")) || radarOpenDogSnapshot;
      if (sig) radarFetchAi(sig, true);
    }));
  const accountAdd = $("radarAccountAdd");
  if (accountAdd) accountAdd.addEventListener("click", () => {
    const name = ($("radarAccountName").value || "").trim().slice(0, 24);
    if (!name) return;
    const note = ($("radarAccountNote").value || "").trim().slice(0, 40);
    const list = radarAccountsV2();
    const exist = list.find((x) => x.name === name);
    if (exist) exist.note = note; else list.push({ name, note });
    radarAccountsV2Save(list);
    try { localStorage.setItem(RADAR_LAUNCH_ACCOUNT_KEY, name); } catch (e) {}
    radarRender();
  });
  document.querySelectorAll("[data-radar-account-use]").forEach((b) =>
    b.addEventListener("click", () => {
      try { localStorage.setItem(RADAR_LAUNCH_ACCOUNT_KEY, b.dataset.radarAccountUse); } catch (e) {}
      radarRender();
    }));
  document.querySelectorAll("[data-radar-account-del]").forEach((b) =>
    b.addEventListener("click", () => {
      const list = radarAccountsV2();
      const removed = list.splice(Number(b.dataset.radarAccountDel), 1)[0];
      radarAccountsV2Save(list);
      if (removed && radarLaunchCurrentAccount() === removed.name)
        try { localStorage.setItem(RADAR_LAUNCH_ACCOUNT_KEY, ""); } catch (e) {}
      radarRender();
    }));
  const backfill = $("radarBackfill");
  if (backfill) backfill.addEventListener("click", () => radarBackfillLedger());
}
document.querySelectorAll("#radarTabs button").forEach((b) =>
  b.addEventListener("click", () => {
    radarTab = b.dataset.radarTab;
    radarRender();
    if (radarTab === "dogs" && !radarDogs) radarFetchDogs();
    if (radarTab === "dogs" && !radarBloggers) radarFetchBloggers();
    if (radarTab === "dogs") radarLS(RADAR_WALLETS_KEY).forEach((w) => { if (!radarWalletTx[w.chain + ":" + w.address]) radarFetchWalletTx(w.chain, w.address); });
    if (radarTab === "launch" && !radarLaunch) radarFetchLaunch();
    if (radarTab === "launch" && !radarAlpha) radarFetchAlpha();
    if (radarTab === "launch" && !radarBinance) radarFetchBinance();
    if (radarTab === "launch" && !radarMint) radarFetchMint();
    if (radarTab === "alpha" && !radarAlphaDash.loaded && !radarAlphaDash.loading) radarAlphaDashFetch();
    if (radarTab === "agentmint" && !radarAgentMint) radarFetchAgentMint();
    if ((radarTab === "arbitrage" || radarTab === "dip") && !radarEdgar) radarFetchEdgar();
    if ((radarTab === "arbitrage" || radarTab === "dip") && !radarStats) radarFetchStats();
    if (radarTab === "arbitrage" && !radarSpread) radarFetchSpread();
    if (radarLS(RADAR_HOLDINGS_KEY).length) radarRefreshHoldingPrices();
    if ((radarTab === "arbitrage" || radarTab === "dip") && radarStockMarket === "us" && !radarGamma[radarGammaSymbol]) radarFetchGamma(radarGammaSymbol);
    if (radarTab === "arbitrage" || radarTab === "dip") radarFetchStock(radarStockSymbolNow());
  }));
radarRender();
radarFetchDogs();
radarRenderTicker(); // 默认折叠：只渲染展开按钮，不请求行情条
const radarTickerBtn = $("radarTickerToggle");
if (radarTickerBtn) radarTickerBtn.addEventListener("click", () => {
  radarTickerOpen = !radarTickerOpen;
  if (radarTickerOpen) {
    const el = $("radarTicker");
    if (el && !radarTicker) el.innerHTML = '<span class="rt-item">行情条拉取中…</span>';
    radarRenderTicker();
    radarFetchTicker();
  } else radarRenderTicker();
});
setInterval(() => {
  const page = $("page-radar");
  if (page && !page.hidden && radarTickerOpen) radarFetchTicker();
}, 60000);
// 打狗队列局部刷新：仅雷达页可见且停在打狗 tab 时每 60 秒重拉该区，不刷整页
setInterval(() => {
  const page = $("page-radar");
  if (page && !page.hidden && radarTab === "dogs") radarFetchDogs();
}, 60000);
setInterval(() => { // 实时状态行每秒走字，只改该行文本不重渲染
  const el = $("radarDogsUpdated");
  if (el) el.textContent = radarDogsUpdatedText() + " · 火标=1h量≥$100k或1h涨≥50% · 聪明钱持有无免费源标待接入";
}, 1000);

/* ---------- 今日羊毛 · 我的羊毛账本（一期：纯 localStorage，不登录不上云） ----------
   与雷达复盘账本数据不混：独立键命名空间。国内/海外子集页面后置，顶部仅占坑入口。
   一期不显示任何跨用户聚合数字，不占位假数据。 */
const WOOL_REC_KEY = "actnow-wool-ledger-v1";
const WOOL_ACC_KEY = "actnow-wool-accounts-v1";
const WOOL_LAST_ACC_KEY = "actnow-wool-last-account-v1";
const WOOL_STATUS = { todo: "待做", doing: "进行中", pending: "已完成·待发放", arrived: "已到账", withdrawn: "已提现", failed: "失败", abandoned: "已放弃" };
let woolListView = "today";

function wlLoad(key) {
  try { const v = JSON.parse(localStorage.getItem(key) || "[]"); return Array.isArray(v) ? v : []; }
  catch (e) { return []; }
}
function wlSave(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} }
function wlRecords() { return wlLoad(WOOL_REC_KEY); }
function wlAccounts() { return wlLoad(WOOL_ACC_KEY); }
function wlId() { return "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function wlNum(v) { const n = parseFloat(v); return isFinite(n) ? n : null; }
function wlTodayStr() { return bjDateStr(Date.now()); }
function wlDateAdd(dateStr, days) {
  const p = String(dateStr || "").split("-").map(Number);
  if (p.length !== 3 || p.some((x) => !isFinite(x))) return "";
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + days));
  const q = (x) => String(x).padStart(2, "0");
  return d.getUTCFullYear() + "-" + q(d.getUTCMonth() + 1) + "-" + q(d.getUTCDate());
}
/* 预计发放规则换算成具体日期：即时=做当天，T+7，次月15日，活动结束30天内=截止+30（无截止按做当天+30），自定义=所填日期 */
function wlComputeExpectedDate(rule, doneDateStr, deadlineStr, customStr) {
  const base = doneDateStr || wlTodayStr();
  if (rule === "immediate") return base;
  if (rule === "t7") return wlDateAdd(base, 7);
  if (rule === "next15") {
    const p = base.split("-").map(Number);
    const y = p[1] === 12 ? p[0] + 1 : p[0], m = p[1] === 12 ? 1 : p[1] + 1;
    return y + "-" + String(m).padStart(2, "0") + "-15";
  }
  if (rule === "end30") return wlDateAdd(deadlineStr || base, 30);
  if (rule === "custom") return customStr || "";
  return "";
}
/* 脱敏：手机号 138****1234；钱包只存前后几位；其他账号只留首尾。完整标识绝不入库 */
function wlMaskIdent(type, val) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (s.includes("*") || s.includes("…")) return s; // 已是脱敏版
  const digits = s.replace(/\D/g, "");
  if (type === "手机号" || /^1\d{10}$/.test(digits)) {
    if (digits.length >= 11) return digits.slice(0, 3) + "****" + digits.slice(-4);
    return digits.length > 4 ? digits.slice(0, 2) + "****" + digits.slice(-2) : "****";
  }
  if (type === "钱包地址" || /^0x[0-9a-fA-F]{20,}$/.test(s)) {
    return s.length > 12 ? s.slice(0, 6) + "…" + s.slice(-4) : s.slice(0, 4) + "…";
  }
  return s.length > 4 ? s.slice(0, 2) + "***" + s.slice(-2) : "***";
}
function wlIsOverdue(rec, todayStr) {
  return rec.status === "pending" && !!rec.expectedDate && rec.expectedDate < (todayStr || wlTodayStr());
}
function wlDiff(rec) {
  if (rec.expectedAmount == null || rec.actualAmount == null) return null;
  return Math.round((rec.actualAmount - rec.expectedAmount) * 100) / 100;
}
function wlAccountLabel(acc) {
  if (!acc) return "未选账号";
  return acc.alias + (acc.platform ? " · " + acc.platform : "") + (acc.identMasked ? " · " + acc.identMasked : "");
}
function wlFmtAmt(n, unit) { return n == null ? "—" : (unit === "元" ? "¥" + n : n + " " + (unit || "")); }

/* --- 顶部入口切换：全部/国内/海外真实分类筛选，我的账本 / 账号档案 --- */
function woolShowView(view) {
  $("dealsFeed").hidden = view !== "feed";
  $("woolLedger").hidden = view !== "ledger";
  $("woolAccounts").hidden = view !== "accounts";
  document.querySelectorAll("#woolTabs [data-wool-view]").forEach((b) =>
    b.classList.toggle("active", b.dataset.woolRegion
      ? view === "feed" && b.dataset.woolRegion === dealRegion
      : b.dataset.woolView === view));
  if (view === "ledger") woolRenderLedger();

  if (view === "accounts") woolRenderAccounts();
}
document.querySelectorAll("#page-deals [data-wool-view]").forEach((b) =>
  b.addEventListener("click", () => {
    if (b.dataset.woolRegion) { dealRegion = b.dataset.woolRegion; dealCat = "全部"; dealShown = 30; }
    woolShowView(b.dataset.woolView);
    const sheet = $("woolMySheet"); if (sheet) sheet.hidden = true;
    const myBtn = $("woolMyBtn"); if (myBtn) myBtn.setAttribute("aria-expanded", "false");
    if (b.dataset.woolRegion && dealsData) renderDeals();
  }));
const woolMyBtn = $("woolMyBtn");
if (woolMyBtn) woolMyBtn.addEventListener("click", () => {
  const sheet = $("woolMySheet");
  sheet.hidden = !sheet.hidden;
  woolMyBtn.setAttribute("aria-expanded", String(!sheet.hidden));
});
document.querySelectorAll("[data-wool-sheet-close]").forEach((b) =>
  b.addEventListener("click", () => {
    $("woolMySheet").hidden = true;
    if (woolMyBtn) woolMyBtn.setAttribute("aria-expanded", "false");
  }));

/* --- 情报卡「我做了」按钮（卡片链接内按钮不触发跳转，靠委托时 preventDefault） --- */
function woolDidBtn(d) {
  const idx = dealsData ? dealsData.deals.indexOf(d) : -1;
  return '<button type="button" class="wool-did-btn" data-wool-did="' + idx + '">我做了</button>';
}
document.addEventListener("click", (e) => {
  const btn = e.target.closest ? e.target.closest("[data-wool-did]") : null;
  if (!btn) return;
  e.preventDefault(); e.stopPropagation();
  const d = dealsData && dealsData.deals[Number(btn.dataset.woolDid)];
  if (!d) return;
  const catMap = { "外卖": "外卖红包", "出行": "出行酒店", "免费领": "海外免费领" };
  const overseas = dealRegionOf(d) === "海外";
  woolOpenForm({
    title: d.title || "", platform: d.platform && d.platform !== "其他" ? d.platform : "",
    region: overseas ? "海外" : "国内",
    category: catMap[d.category] || d.category || "",
    url: d.url || "", threshold: d.threshold || "",
    rewardRule: [d.discountText, d.priceText].filter(Boolean).join(" · "),
    deadline: d.expiresAt ? bjDateStr(d.expiresAt) : "",
    status: "pending",
  });
});

/* --- 记录表单 --- */
function woolFillAccountOptions(selectedId) {
  const sel = $("wrAccount");
  const accs = wlAccounts();
  sel.innerHTML = '<option value="">未选账号</option>' + accs.map((a) =>
    '<option value="' + esc(a.id) + '">' + esc(wlAccountLabel(a)) + "</option>").join("");
  const last = selectedId || localStorage.getItem(WOOL_LAST_ACC_KEY) || "";
  if (accs.some((a) => a.id === last)) sel.value = last;
}
function woolSyncExpectedDate() {
  const done = ($("wrDoneAt").value || "").slice(0, 10) || wlTodayStr();
  const rule = $("wrPayoutRule").value;
  if (rule !== "custom") $("wrExpectedDate").value = wlComputeExpectedDate(rule, done, $("wrDeadline").value, "");
}
function woolOpenForm(prefill) {
  const r = prefill || {};
  $("woolFormTitle").textContent = r.id ? "编辑羊毛记录" : "记一笔羊毛";
  $("wrId").value = r.id || "";
  $("wrTitle").value = r.title || "";
  $("wrPlatform").value = r.platform || "";
  $("wrRegion").value = r.region || "国内";
  $("wrCategory").value = r.category || "";
  $("wrStatus").value = r.status || "pending";
  $("wrUrl").value = r.url || "";
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  const p = (x) => String(x).padStart(2, "0");
  const nowLocal = now.getUTCFullYear() + "-" + p(now.getUTCMonth() + 1) + "-" + p(now.getUTCDate()) + "T" + p(now.getUTCHours()) + ":" + p(now.getUTCMinutes());
  $("wrDoneAt").value = r.doneAt || nowLocal;
  woolFillAccountOptions(r.accountId || "");
  $("wrExpectedAmount").value = r.expectedAmount != null ? r.expectedAmount : "";
  $("wrExpectedUnit").value = r.expectedUnit || (r.region === "海外" ? "积分" : "元");
  $("wrPayoutRule").value = r.payoutRule || "t7";
  $("wrDeadline").value = r.deadline || "";
  $("wrExpectedDate").value = r.expectedDate || "";
  if (!r.expectedDate) woolSyncExpectedDate();
  $("wrActualAmount").value = r.actualAmount != null ? r.actualAmount : "";
  $("wrActualAt").value = r.actualAt || "";
  $("wrWithdraw").value = r.withdrawStatus || "未提现";
  $("wrNewUserUsed").checked = !!r.newUserUsed;
  document.querySelectorAll("#wrSteps input").forEach((c) => { c.checked = (r.steps || []).includes(c.value); });
  $("wrCostSpend").value = r.costSpend != null ? r.costSpend : "";
  $("wrCostDeposit").value = r.costDeposit != null ? r.costDeposit : "";
  $("wrCostGas").value = r.costGas != null ? r.costGas : "";
  $("wrCostMinutes").value = r.costMinutes != null ? r.costMinutes : "";
  $("wrThreshold").value = r.threshold || "";
  $("wrRewardRule").value = r.rewardRule || "";
  $("wrNote").value = r.note || "";
  $("woolModal").hidden = false;
}
function woolCloseForm() { $("woolModal").hidden = true; }
$("woolFormClose").addEventListener("click", woolCloseForm);
$("woolFormCancel").addEventListener("click", woolCloseForm);
$("woolModal").addEventListener("click", (e) => { if (e.target === $("woolModal")) woolCloseForm(); });
["wrPayoutRule", "wrDoneAt", "wrDeadline"].forEach((id) => $(id).addEventListener("change", woolSyncExpectedDate));
$("woolAddBtn").addEventListener("click", () => woolOpenForm({ status: "pending" }));

$("woolRecordForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const accs = wlAccounts();
  const acc = accs.find((a) => a.id === $("wrAccount").value) || null;
  const rec = {
    id: $("wrId").value || wlId(),
    title: $("wrTitle").value.trim(),
    platform: $("wrPlatform").value.trim(),
    region: $("wrRegion").value,
    category: $("wrCategory").value.trim(),
    status: $("wrStatus").value,
    url: $("wrUrl").value.trim(),
    doneAt: $("wrDoneAt").value,
    accountId: acc ? acc.id : "",
    accountLabel: acc ? wlAccountLabel(acc) : "未选账号",
    expectedAmount: wlNum($("wrExpectedAmount").value),
    expectedUnit: $("wrExpectedUnit").value,
    payoutRule: $("wrPayoutRule").value,
    expectedDate: $("wrExpectedDate").value,
    actualAmount: wlNum($("wrActualAmount").value),
    actualAt: $("wrActualAt").value,
    withdrawStatus: $("wrWithdraw").value,
    newUserUsed: $("wrNewUserUsed").checked,
    steps: [...document.querySelectorAll("#wrSteps input:checked")].map((c) => c.value),
    costSpend: wlNum($("wrCostSpend").value),
    costDeposit: wlNum($("wrCostDeposit").value),
    costGas: wlNum($("wrCostGas").value),
    costMinutes: wlNum($("wrCostMinutes").value),
    threshold: $("wrThreshold").value.trim(),
    rewardRule: $("wrRewardRule").value.trim(),
    deadline: $("wrDeadline").value,
    note: $("wrNote").value.trim(),
    updatedAt: Date.now(),
  };
  if (!rec.title) return;
  if (rec.status === "withdrawn") rec.withdrawStatus = rec.withdrawStatus === "未提现" ? "已提现" : rec.withdrawStatus;
  const list = wlRecords();
  /* 同项目+同账号拦截：项目以链接优先、否则项目名判定 */
  if (rec.accountId) {
    const dup = list.find((x) => x.id !== rec.id && x.accountId === rec.accountId &&
      ((rec.url && x.url && x.url === rec.url) || x.title === rec.title));
    if (dup) { alert("这个号做过了：同一项目已用该账号记录过，已拦截保存。换账号可另记一条。"); return; }
  }
  const i = list.findIndex((x) => x.id === rec.id);
  if (i >= 0) { rec.createdAt = list[i].createdAt; list[i] = rec; }
  else { rec.createdAt = Date.now(); list.unshift(rec); }
  wlSave(WOOL_REC_KEY, list);
  if (rec.accountId) { try { localStorage.setItem(WOOL_LAST_ACC_KEY, rec.accountId); } catch (err) {} }
  woolCloseForm();
  woolShowView("ledger");
});

/* --- 账本视图 --- */
document.querySelectorAll("#woolViewTabs [data-wool-list]").forEach((b) =>
  b.addEventListener("click", () => {
    woolListView = b.dataset.woolList;
    document.querySelectorAll("#woolViewTabs [data-wool-list]").forEach((x) =>
      x.classList.toggle("active", x === b));
    woolRenderLedger();
  }));
["woolFilterRegion", "woolFilterPlatform", "woolFilterAccount", "woolFilterStatus"].forEach((id) =>
  $(id).addEventListener("change", woolRenderLedger));

function wlSum(list, region, unit, field) {
  return Math.round(list.filter((r) => r.region === region && r.expectedUnit === unit && r[field] != null)
    .reduce((s, r) => s + r[field], 0) * 100) / 100;
}
function woolRenderStats(list) {
  const today = wlTodayStr(), month = today.slice(0, 7);
  const arrived = list.filter((r) => (r.status === "arrived" || r.status === "withdrawn") && r.actualAmount != null);
  const arrivedMonth = arrived.filter((r) => (r.actualAt || "").slice(0, 7) === month);
  const pending = list.filter((r) => r.status === "pending");
  const overdue = pending.filter((r) => wlIsOverdue(r, today));
  const overseasArrived = ["积分", "代币", "券", "元"].map((u) => wlSum(arrivedMonth, "海外", u, "actualAmount") ? wlFmtAmt(wlSum(arrivedMonth, "海外", u, "actualAmount"), u) : "").filter(Boolean).join(" · ") || "—";
  const overseasPending = ["积分", "代币", "券", "元"].map((u) => wlSum(pending, "海外", u, "expectedAmount") ? wlFmtAmt(wlSum(pending, "海外", u, "expectedAmount"), u) : "").filter(Boolean).join(" · ") || "—";
  $("woolStats").innerHTML =
    '<div class="stat"><span class="label">本月已到账（国内）</span><strong>' + wlFmtAmt(wlSum(arrivedMonth, "国内", "元", "actualAmount"), "元") + "</strong></div>" +
    '<div class="stat"><span class="label">本月已到账（海外）</span><strong>' + esc(overseasArrived) + "</strong></div>" +
    '<div class="stat"><span class="label">待到账（国内预计）</span><strong>' + wlFmtAmt(wlSum(pending, "国内", "元", "expectedAmount"), "元") + "</strong></div>" +
    '<div class="stat"><span class="label">待到账（海外预计）</span><strong>' + esc(overseasPending) + "</strong></div>" +
    '<div class="stat"><span class="label">逾期未到账</span><strong class="' + (overdue.length ? "wool-overdue-text" : "") + '">' + overdue.length + " 笔</strong></div>";
  return { arrived, pending, overdue };
}
function woolRecordCard(r, today) {
  const overdue = wlIsOverdue(r, today);
  const diff = wlDiff(r);
  const costs = [];
  if (r.costSpend != null) costs.push("消费 ¥" + r.costSpend);
  if (r.costDeposit != null) costs.push("入金 " + r.costDeposit);
  if (r.costGas != null) costs.push("Gas " + r.costGas);
  if (r.costMinutes != null) costs.push("耗时 " + r.costMinutes + " 分钟");
  const titleHtml = r.url
    ? '<a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.title) + "</a>"
    : esc(r.title);
  return '<article class="wool-card' + (overdue ? " wool-card-overdue" : "") + '">' +
    '<div class="deal-title">' + titleHtml + "</div>" +
    '<div class="deal-meta">' +
    '<span class="badge">' + esc(r.region || "国内") + "</span>" +
    (r.category ? '<span class="badge">' + esc(r.category) + "</span>" : "") +
    (r.platform ? '<span class="badge grey">' + esc(r.platform) + "</span>" : "") +
    '<span class="badge ' + (overdue ? "wool-badge-overdue" : "warn") + '">' + (overdue ? "逾期未到账" : esc(WOOL_STATUS[r.status] || r.status)) + "</span>" +
    (r.newUserUsed ? '<span class="badge grey">新用户资格已用</span>' : "") +
    "</div>" +
    '<div class="wool-card-lines">' +
    "<span>做于 " + esc((r.doneAt || "").replace("T", " ") || "—") + "</span>" +
    "<span>账号 " + esc(r.accountLabel || "未选账号") + "</span>" +
    "<span>预计 " + wlFmtAmt(r.expectedAmount, r.expectedUnit) + (r.expectedDate ? " · 预计 " + esc(r.expectedDate) + " 发放" : "") + "</span>" +
    (r.actualAmount != null ? "<span>实际到账 " + wlFmtAmt(r.actualAmount, r.expectedUnit) + (r.actualAt ? " · " + esc(r.actualAt) : "") +
      (diff != null && diff !== 0 ? " · 差额 " + (diff > 0 ? "+" : "") + diff : "") + " · " + esc(r.withdrawStatus || "未提现") + "</span>" : "") +
    (costs.length ? "<span>成本 " + esc(costs.join(" · ")) + "</span>" : "") +
    ((r.steps || []).length ? "<span>步骤 " + esc(r.steps.join(" / ")) + "</span>" : "") +
    "</div>" +
    ((r.threshold || r.rewardRule || r.deadline || r.note)
      ? '<details class="panel fold wool-card-fold"><summary>规则快照与备注</summary><div class="fold-body">' +
        (r.threshold ? "<p>门槛：" + esc(r.threshold) + "</p>" : "") +
        (r.rewardRule ? "<p>奖励规则：" + esc(r.rewardRule) + "</p>" : "") +
        (r.deadline ? "<p>活动截止：" + esc(r.deadline) + "</p>" : "") +
        (r.note ? "<p>备注：" + esc(r.note) + "</p>" : "") + "</div></details>" : "") +
    '<div class="wool-card-btns">' +
    (["todo", "doing", "pending"].includes(r.status)
      ? '<button type="button" class="wool-mini-btn wool-mini-main" data-wool-arrived="' + esc(r.id) + '">到账了</button>' : "") +
    '<button type="button" class="wool-mini-btn" data-wool-edit="' + esc(r.id) + '">编辑</button>' +
    '<button type="button" class="wool-mini-btn" data-wool-del="' + esc(r.id) + '">删除</button>' +
    "</div></article>";
}
function woolRenderLedger() {
  const list = wlRecords();
  const today = wlTodayStr();
  const { arrived, pending } = woolRenderStats(list);
  $("woolFilters").hidden = woolListView !== "all";
  $("woolStatsDetail").innerHTML = "";
  let view = [];
  let emptyText = "还没有记录。在情报卡点「我做了」，或点上方手动新增记录。";
  if (woolListView === "today") {
    view = list.filter((r) => r.status === "todo" || r.status === "doing" ||
      (r.status === "pending" && r.expectedDate && r.expectedDate <= today));
    view.sort((a, b) => (wlIsOverdue(b, today) - wlIsOverdue(a, today)) || String(a.expectedDate || "").localeCompare(String(b.expectedDate || "")));
    emptyText = "今日没有待办：没有待做项目，也没有今天预计到账或逾期的记录。";
  } else if (woolListView === "pending") {
    view = [...pending].sort((a, b) => String(a.expectedDate || "9999").localeCompare(String(b.expectedDate || "9999")));
    emptyText = "没有待到账记录。";
  } else if (woolListView === "stats") {
    view = [...arrived].sort((a, b) => String(b.actualAt || "").localeCompare(String(a.actualAt || "")));
    emptyText = "还没有已到账记录，统计为空。";
    const dom = wlSum(arrived, "国内", "元", "actualAmount");
    const over = ["积分", "代币", "券", "元"].map((u) => wlSum(arrived, "海外", u, "actualAmount") ? wlFmtAmt(wlSum(arrived, "海外", u, "actualAmount"), u) : "").filter(Boolean).join(" · ") || "—";
    $("woolStatsDetail").innerHTML = '<p class="wool-note">累计已到账：国内 ' + wlFmtAmt(dom, "元") + "；海外 " + esc(over) + "。国内与海外、不同单位分开统计，不混算。</p>";
  } else {
    const platforms = [...new Set(list.map((r) => r.platform).filter(Boolean))];
    const pSel = $("woolFilterPlatform"), pVal = pSel.value;
    pSel.innerHTML = '<option value="">全部平台</option>' + platforms.map((p) => '<option>' + esc(p) + "</option>").join("");
    pSel.value = platforms.includes(pVal) ? pVal : "";
    const aSel = $("woolFilterAccount"), aVal = aSel.value;
    aSel.innerHTML = '<option value="">全部账号</option>' + wlAccounts().map((a) =>
      '<option value="' + esc(a.id) + '">' + esc(wlAccountLabel(a)) + "</option>").join("");
    aSel.value = aVal;
    const fr = $("woolFilterRegion").value, fp = pSel.value, fa = aSel.value, fs = $("woolFilterStatus").value;
    view = list.filter((r) =>
      (!fr || r.region === fr) && (!fp || r.platform === fp) && (!fa || r.accountId === fa) &&
      (!fs || (fs === "overdue" ? wlIsOverdue(r, today) : r.status === fs)));
    view.sort((a, b) => String(b.doneAt || "").localeCompare(String(a.doneAt || "")));
    emptyText = "没有符合筛选的记录。";
  }
  $("woolList").innerHTML = view.length
    ? view.map((r) => woolRecordCard(r, today)).join("")
    : '<p class="deals-status">' + emptyText + "</p>";
}
$("woolList").addEventListener("click", (e) => {
  const arrivedBtn = e.target.closest("[data-wool-arrived]");
  const editBtn = e.target.closest("[data-wool-edit]");
  const delBtn = e.target.closest("[data-wool-del]");
  const list = wlRecords();
  if (arrivedBtn) {
    const r = list.find((x) => x.id === arrivedBtn.dataset.woolArrived);
    if (r) woolOpenForm({ ...r, status: "arrived",
      actualAmount: r.actualAmount != null ? r.actualAmount : r.expectedAmount,
      actualAt: r.actualAt || wlTodayStr() });
  } else if (editBtn) {
    const r = list.find((x) => x.id === editBtn.dataset.woolEdit);
    if (r) woolOpenForm({ ...r });
  } else if (delBtn) {
    const r = list.find((x) => x.id === delBtn.dataset.woolDel);
    if (r && confirm("删除这条记录？「" + r.title + "」删除后不可恢复（已导出的备份不受影响）。")) {
      wlSave(WOOL_REC_KEY, list.filter((x) => x.id !== r.id));
      woolRenderLedger();
    }
  }
});

/* --- 账号档案 --- */
function woolRenderAccounts() {
  const accs = wlAccounts(), list = wlRecords();
  $("woolAccountList").innerHTML = accs.length ? accs.map((a) => {
    const mine = list.filter((r) => r.accountId === a.id);
    const newUsed = mine.filter((r) => r.newUserUsed);
    return '<article class="wool-card"><div class="deal-title">' + esc(wlAccountLabel(a)) + "</div>" +
      '<div class="wool-card-lines"><span>做过 ' + mine.length + " 笔</span>" +
      (newUsed.length ? "<span>新用户资格用在：" + esc(newUsed.map((r) => r.title).join("、")) + "</span>" : "<span>新用户资格未记录使用</span>") +
      (a.note ? "<span>备注 " + esc(a.note) + "</span>" : "") + "</div>" +
      (mine.length ? '<details class="panel fold wool-card-fold"><summary>这个号做过什么</summary><div class="fold-body">' +
        mine.map((r) => "<p>" + esc((r.doneAt || "").slice(0, 10)) + " · " + esc(r.title) + " · " + esc(WOOL_STATUS[r.status] || r.status) + "</p>").join("") +
        "</div></details>" : "") +
      '<div class="wool-card-btns"><button type="button" class="wool-mini-btn" data-wa-edit="' + esc(a.id) + '">编辑</button>' +
      '<button type="button" class="wool-mini-btn" data-wa-del="' + esc(a.id) + '">删除</button></div></article>';
  }).join("") : '<p class="deals-status">还没有账号档案。先在上方添加一个，如「主号」，之后记羊毛时选它即可。</p>';
}
$("woolAccountForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const accs = wlAccounts();
  const acc = {
    id: $("waId").value || wlId(),
    alias: $("waAlias").value.trim(),
    platform: $("waPlatform").value.trim(),
    identType: $("waIdentType").value,
    identMasked: wlMaskIdent($("waIdentType").value, $("waIdent").value),
    note: $("waNote").value.trim(),
  };
  if (!acc.alias) return;
  const i = accs.findIndex((a) => a.id === acc.id);
  if (i >= 0) {
    if (!acc.identMasked) acc.identMasked = accs[i].identMasked; // 编辑时不重填标识则保留原脱敏版
    accs[i] = acc;
  } else accs.unshift(acc);
  wlSave(WOOL_ACC_KEY, accs);
  e.target.reset(); $("waId").value = "";
  woolRenderAccounts();
});
$("waReset").addEventListener("click", () => { $("woolAccountForm").reset(); $("waId").value = ""; });
$("woolAccountList").addEventListener("click", (e) => {
  const editBtn = e.target.closest("[data-wa-edit]");
  const delBtn = e.target.closest("[data-wa-del]");
  const accs = wlAccounts();
  if (editBtn) {
    const a = accs.find((x) => x.id === editBtn.dataset.waEdit);
    if (!a) return;
    $("waId").value = a.id; $("waAlias").value = a.alias; $("waPlatform").value = a.platform || "";
    $("waIdentType").value = a.identType || "手机号"; $("waIdent").value = ""; $("waNote").value = a.note || "";
    $("waIdent").placeholder = "当前 " + (a.identMasked || "无") + "，不填则保留";
    window.scrollTo({ top: 0, behavior: "smooth" });
  } else if (delBtn) {
    const a = accs.find((x) => x.id === delBtn.dataset.waDel);
    if (a && confirm("删除账号档案「" + a.alias + "」？已有记录保留当时的账号标注，不会被删。")) {
      wlSave(WOOL_ACC_KEY, accs.filter((x) => x.id !== a.id));
      woolRenderAccounts();
    }
  }
});

/* --- 导出 / 导入 --- */
function woolDownload(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: type || "application/json;charset=utf-8" }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
$("woolExportJson").addEventListener("click", () => {
  woolDownload("actnow-wool-ledger-" + wlTodayStr() + ".json", JSON.stringify({
    version: 1, exportedAt: new Date().toISOString(), records: wlRecords(), accounts: wlAccounts(),
  }, null, 2));
});
$("woolExportCsv").addEventListener("click", () => {
  const head = ["项目名", "平台", "国内/海外", "分类", "状态", "做的时间", "账号", "预计奖励", "单位", "预计发放日期", "实际到账", "到账时间", "差额", "提现状态", "新用户资格已用", "步骤", "消费", "入金", "Gas", "耗时分钟", "门槛", "奖励规则", "活动截止", "链接", "备注"];
  const q = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
  const rows = wlRecords().map((r) => [r.title, r.platform, r.region, r.category,
    wlIsOverdue(r) ? "逾期未到账" : (WOOL_STATUS[r.status] || r.status), r.doneAt, r.accountLabel,
    r.expectedAmount, r.expectedUnit, r.expectedDate, r.actualAmount, r.actualAt, wlDiff(r),
    r.withdrawStatus, r.newUserUsed ? "是" : "否", (r.steps || []).join("/"),
    r.costSpend, r.costDeposit, r.costGas, r.costMinutes, r.threshold, r.rewardRule, r.deadline, r.url, r.note].map(q).join(","));
  woolDownload("actnow-wool-ledger-" + wlTodayStr() + ".csv", "﻿" + [head.map(q).join(","), ...rows].join("\n"), "text/csv;charset=utf-8");
});
$("woolImportFile").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";
  if (!file) return;
  file.text().then((text) => {
    let data;
    try { data = JSON.parse(text); } catch (err) { alert("导入失败：不是有效的 JSON 备份文件。"); return; }
    if (!data || !Array.isArray(data.records) || !Array.isArray(data.accounts)) {
      alert("导入失败：备份格式不对，需要含 records 与 accounts。"); return;
    }
    if (!confirm("导入将覆盖当前账本（" + wlRecords().length + " 条记录、" + wlAccounts().length +
      " 个账号档案），换成备份里的 " + data.records.length + " 条记录、" + data.accounts.length + " 个账号档案。继续？")) return;
    /* 导入的账号标识再脱敏一遍，防备份里混入完整手机号/钱包 */
    const accs = data.accounts.map((a) => ({ ...a, identMasked: wlMaskIdent(a.identType || "其他账号", a.identMasked || "") }));
    wlSave(WOOL_REC_KEY, data.records);
    wlSave(WOOL_ACC_KEY, accs);
    woolRenderLedger();
    alert("导入完成。");
  }).catch(() => alert("导入失败：文件读取出错。"));
});

/* 核心纯函数挂出，便于本地冒烟验证（脱敏/逾期/差额/日期换算） */
window.__woolLedgerTest = { wlMaskIdent, wlIsOverdue, wlDiff, wlComputeExpectedDate, wlLoad, wlSave, WOOL_REC_KEY, WOOL_ACC_KEY };
woolRenderLedger();
/* 横滑行右缘渐隐遮罩：溢出且未滚到最右才显示，滚到底/不溢出消失。
   动态渲染的行靠 MutationObserver 补判，滚动靠捕获阶段委托，不逐行绑定。 */
(function initScrollFades() {
  const SEL = ".nav,.radar-tabs,.radar-filter,.radar-ticker,.chip-row";
  const update = (el) => {
    if (!el || !el.classList) return;
    const more = el.scrollWidth > el.clientWidth + 4 &&
      el.scrollLeft < el.scrollWidth - el.clientWidth - 4;
    el.classList.toggle("has-more", more);
  };
  let queued = false;
  const updateAll = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      document.querySelectorAll(SEL).forEach(update);
    });
  };
  document.addEventListener("scroll", (e) => {
    if (e.target && e.target.matches && e.target.matches(SEL)) update(e.target);
  }, true);
  window.addEventListener("resize", updateAll);
  if (window.MutationObserver && document.body) {
    new MutationObserver(updateAll).observe(document.body, { childList: true, subtree: true });
  }
  updateAll();
  setTimeout(updateAll, 400);
  setTimeout(updateAll, 1500);
})();

/* 邮箱线索：口令提交后端校验（前端不硬编码、不比对口令），解锁后只读渲染。
   邮件内容一律 textContent 渲染防 XSS；仿冒官方域名链接不直达；退订链接后端已过滤。 */
(function initQqmail() {
  const group = document.getElementById("qqmailGroup");
  if (!group) return;
  const passInput = document.getElementById("qqmailPass");
  const unlockBtn = document.getElementById("qqmailUnlockBtn");
  const statusEl = document.getElementById("qqmailStatus");
  const listEl = document.getElementById("qqmailList");
  const moreBtn = document.getElementById("qqmailMore");
  let token = sessionStorage.getItem("qqmail-token") || "";
  let allItems = [];
  let expanded = false;

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const fmtTime = (iso) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d)) return "";
    const mins = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
    const rel = mins < 60 ? mins + " 分钟前" : mins < 1440 ? Math.round(mins / 60) + " 小时前" : Math.round(mins / 1440) + " 天前";
    return rel + " · " + d.toLocaleString("zh-CN", { hour12: false });
  };

  function render() {
    listEl.replaceChildren();
    const show = expanded ? allItems : allItems.slice(0, 20);
    for (const it of show) {
      const card = el("article", "qqmail-card");
      const meta = el("div", "qqmail-meta");
      meta.append(el("span", "", it.sourceLabel || "邮箱订阅 · 待核实"));
      meta.append(el("span", "", [it.fromName, it.fromAddrMasked].filter(Boolean).join(" ")));
      meta.append(el("span", "", fmtTime(it.date)));
      (it.tags || []).forEach((t) => meta.append(el("span", "", "#" + t)));
      card.append(meta, el("h3", "", it.subject || "（无主题）"), el("p", "qqmail-snippet", it.snippet || ""));
      const links = el("div", "qqmail-links");
      (it.links || []).forEach((l) => {
        if (l.suspicious) {
          links.append(el("span", "qqmail-warn", l.host + "（链接域名待核实，不直达）"));
        } else {
          const a = el("a", "", l.host);
          a.href = l.url; a.target = "_blank"; a.rel = "noopener noreferrer nofollow";
          links.append(a);
        }
      });
      if (links.childNodes.length) card.append(links);
      listEl.append(card);
    }
    moreBtn.hidden = expanded || allItems.length <= 20;
    moreBtn.textContent = "展开全部（" + allItems.length + " 条）";
  }

  async function load(body) {
    statusEl.hidden = false; statusEl.className = "qqmail-status"; statusEl.textContent = "加载中…";
    let data;
    try {
      const r = await fetch("/api/qqmail-items", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      data = await r.json().catch(() => null);
    } catch { data = null; }
    if (!data || !data.ok) {
      token = ""; sessionStorage.removeItem("qqmail-token");
      allItems = []; render();
      statusEl.className = "qqmail-status is-error";
      statusEl.textContent = (data && data.message) || "邮箱线索暂不可用";
      return;
    }
    if (data.token) { token = data.token; sessionStorage.setItem("qqmail-token", token); }
    passInput.value = "";
    allItems = Array.isArray(data.items) ? data.items : [];
    expanded = false;
    const s = data.sync;
    if (s && !s.ok) {
      statusEl.className = "qqmail-status is-error";
      statusEl.textContent = "同步失败：" + (s.errorHint || s.errorCode || "未知类别") +
        (s.lastSuccessAt ? " · 上次成功 " + fmtTime(s.lastSuccessAt) : "");
    } else if (s && s.lastRunAt) {
      const hhmm = new Date(s.lastRunAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
      statusEl.textContent = "上次同步 " + hhmm + " · 本轮新增 " + (s.added || 0) + " 条";
    } else {
      statusEl.textContent = allItems.length ? "" : "暂无线索（未配置或尚无邮件）";
    }
    statusEl.hidden = !statusEl.textContent;
    render();
  }

  unlockBtn.addEventListener("click", () => {
    const pass = passInput.value;
    if (!pass) { statusEl.hidden = false; statusEl.textContent = "需口令解锁"; return; }
    load({ pass });
  });
  passInput.addEventListener("keydown", (e) => { if (e.key === "Enter") unlockBtn.click(); });
  moreBtn.addEventListener("click", () => { expanded = true; render(); });
  if (token) load({ token });
})();

/* TG 群聊线索：与邮箱线索同口令体系（前端不硬编码、不比对口令），解锁后只读渲染。
   群聊内容一律 textContent 渲染防 XSS；来源统一标「TG 群聊 · 待核实」。 */
(function initTgmon() {
  const group = document.getElementById("tgmonGroup");
  if (!group) return;
  const passInput = document.getElementById("tgmonPass");
  const unlockBtn = document.getElementById("tgmonUnlockBtn");
  const statusEl = document.getElementById("tgmonStatus");
  const listEl = document.getElementById("tgmonList");
  const moreBtn = document.getElementById("tgmonMore");
  let token = sessionStorage.getItem("tgmon-token") || "";
  let allItems = [];
  let expanded = false;

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const fmtTime = (v) => {
    if (!v) return "";
    const d = new Date(v);
    if (isNaN(d)) return "";
    const mins = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
    const rel = mins < 60 ? mins + " 分钟前" : mins < 1440 ? Math.round(mins / 60) + " 小时前" : Math.round(mins / 1440) + " 天前";
    return rel + " · " + d.toLocaleString("zh-CN", { hour12: false });
  };

  function render() {
    listEl.replaceChildren();
    const show = expanded ? allItems : allItems.slice(0, 20);
    for (const it of show) {
      const card = el("article", "qqmail-card");
      const meta = el("div", "qqmail-meta");
      meta.append(el("span", "", it.sourceLabel || "TG 群聊 · 待核实"));
      if (it.category) meta.append(el("span", "", "#" + it.category));
      if (it.chain) meta.append(el("span", "", "#" + it.chain));
      if (it.fromUser) meta.append(el("span", "", it.fromUser));
      meta.append(el("span", "", fmtTime(it.publishedAt)));
      card.append(meta, el("h3", "", it.title || "（无标题）"));
      if (it.summary) card.append(el("p", "qqmail-snippet", it.summary));
      if (it.note) card.append(el("p", "qqmail-snippet", it.note));
      if (it.contract) card.append(el("p", "qqmail-snippet", "合约：" + it.contract));
      if (it.risk) card.append(el("p", "qqmail-warn", "风险：" + it.risk));
      if (it.url) {
        const links = el("div", "qqmail-links");
        const a = el("a", "", "原文链接（待核实）");
        a.href = it.url; a.target = "_blank"; a.rel = "noopener noreferrer nofollow";
        links.append(a);
        card.append(links);
      }
      listEl.append(card);
    }
    moreBtn.hidden = expanded || allItems.length <= 20;
    moreBtn.textContent = "展开全部（" + allItems.length + " 条）";
  }

  async function load(body) {
    statusEl.hidden = false; statusEl.className = "qqmail-status"; statusEl.textContent = "加载中…";
    let data;
    try {
      const r = await fetch("/api/tg-monitor-items", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      data = await r.json().catch(() => null);
    } catch { data = null; }
    if (!data || !data.ok) {
      token = ""; sessionStorage.removeItem("tgmon-token");
      allItems = []; render();
      statusEl.className = "qqmail-status is-error";
      statusEl.textContent = (data && data.message) || "TG 群聊线索暂不可用";
      return;
    }
    if (data.token) { token = data.token; sessionStorage.setItem("tgmon-token", token); }
    passInput.value = "";
    allItems = Array.isArray(data.items) ? data.items : [];
    expanded = false;
    const s = data.sync;
    if (s && s.lastRunAt) {
      const hhmm = new Date(s.lastRunAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
      statusEl.textContent = "上次采集 " + hhmm + " · 抓取 " + (s.fetched || 0) + " · 保留 " + (s.kept || 0) + " 条";
    } else {
      statusEl.textContent = allItems.length ? "" : "暂无线索（采集节点未上线或尚无消息）";
    }
    statusEl.hidden = !statusEl.textContent;
    render();
  }

  unlockBtn.addEventListener("click", () => {
    const pass = passInput.value;
    if (!pass) { statusEl.hidden = false; statusEl.textContent = "需口令解锁"; return; }
    load({ pass });
  });
  passInput.addEventListener("keydown", (e) => { if (e.key === "Enter") unlockBtn.click(); });
  moreBtn.addEventListener("click", () => { expanded = true; render(); });
  if (token) load({ token });
})();

/* Liquid Glass 第4批：桌面指针高光（仅精细指针，rAF 节流，只写 --mx/--my，不动业务逻辑） */
(() => {
  if (!window.matchMedia || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  let ticking = false, lastEvent = null;
  document.addEventListener("pointermove", (e) => {
    lastEvent = e;
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const ev = lastEvent;
      if (!ev || !ev.target || !ev.target.closest) return;
      const el = ev.target.closest(".panel, .card, .sig-card, .deal, .wool-card, .mr-card");
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", (ev.clientX - r.left) + "px");
      el.style.setProperty("--my", (ev.clientY - r.top) + "px");
    });
  }, { passive: true });
})();

/* Liquid Glass v3 第5批：首页扇形入口联动磨砂主卡（只读现有真实状态/DOM，取不到显示 —，不造数） */
(() => {
  const fan = document.querySelector(".lg3-fan");
  if (!fan) return;
  const title = $("lg3Title"), sub = $("lg3Sub"), big = $("lg3Big"), go = $("lg3Go");
  const axisDot = $("lg3AxisDot"), axisL = $("lg3AxisL"), axisR = $("lg3AxisR");
  let cur = "predict";
  const META = {
    predict: { title: "平台预测 · BTC 5分钟局", href: "#predict", go: "进入 →" },
    dogs: { title: "打狗 · 链上信号", href: "#radar", tab: "dogs", go: "进入打狗 →" },
    launch: { title: "币安打新", href: "#radar", tab: "launch", go: "进入打新 →" },
    deals: { title: "今日羊毛", href: "#deals", go: "进入羊毛 →" },
    arbitrage: { title: "股票套利", href: "#radar", tab: "arbitrage", go: "进入套利 →" },
  };
  function render() {
    const m = META[cur];
    title.textContent = m.title;
    go.textContent = m.go;
    go.setAttribute("href", m.href);
    axisDot.hidden = true; axisL.textContent = "—"; axisR.textContent = "—";
    if (cur === "predict") {
      /* 倒计时与本局时段只在上方倒计时主卡显示，lg3 退为不带重复数字的轻量入口 */
      big.textContent = "2分半决策";
      sub.textContent = "开盘后 2 分半出方向，距 4 分钟截止留 1 分半";
      axisL.textContent = "决策 2:30"; axisR.textContent = "截止 4:00";
    } else if (cur === "dogs") {
      const n = radarDogs && radarDogs.ok && Array.isArray(radarDogs.signals) ? radarDogs.signals.length : null;
      big.textContent = n == null ? "—" : String(n);
      sub.textContent = n == null ? "雷达信号加载中，取不到不造数" : "条链上信号（雷达实时计数）";
    } else if (cur === "launch") {
      const n = radarLaunch && radarLaunch.ok && Array.isArray(radarLaunch.items) ? radarLaunch.items.length : null;
      big.textContent = n == null ? "—" : String(n);
      sub.textContent = n == null ? "进入后拉取币安公告项目" : "个公告项目（币安公告）";
    } else if (cur === "deals") {
      const n = dealsData && Array.isArray(dealsData.deals) ? dealsData.deals.length : null;
      big.textContent = n == null ? "—" : String(n);
      sub.textContent = n == null ? "情报加载中，取不到不造数" : "条今日情报（去重评分后）";
    } else if (cur === "arbitrage") {
      const n = radarEdgar && radarEdgar.ok && Array.isArray(radarEdgar.items) ? radarEdgar.items.length : null;
      big.textContent = n == null ? "—" : String(n);
      sub.textContent = n == null ? "进入后拉取 SEC EDGAR 申报" : "条 SEC EDGAR 申报（事件队列）";
    }
  }
  fan.querySelectorAll("[data-lg3]").forEach((b) => b.addEventListener("click", () => {
    cur = b.dataset.lg3;
    fan.querySelectorAll("[data-lg3]").forEach((x) => {
      const on = x === b;
      x.classList.toggle("is-active", on);
      x.setAttribute("aria-pressed", on ? "true" : "false");
    });
    render();
  }));
  go.addEventListener("click", () => {
    const tab = META[cur].tab;
    if (!tab) return;
    setTimeout(() => {
      const b = document.querySelector('#radarTabs button[data-radar-tab="' + tab + '"]');
      if (b) b.click();
    }, 0);
  });
  render();
  setInterval(render, 1000);
})();
