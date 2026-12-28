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
const VOICE_CLIPS = {"本局建议押涨": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjEwOjU1WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmFkNDc1MjY0LWRjNDgtNDlhOC1hYWZmLWU0MDIxNjYyMTUxMTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "本局建议押跌": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjAwWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjc4YTc4ZWJjLTdhNjMtNGVhNi05MTg0LWRhZTI3ODVjNjIyYTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "模拟押": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjA0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmJiYmZkZmUwLTE5MzYtNGVlYi05MTQxLTZiY2IxNTViY2U1MjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "分偏离": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjA4WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjBjNGFhMjA0LTgxYjgtNGJkNS1iYjg5LTEzMDBkZTI5NTVhYzwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "点": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjExWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmNmYjBlMDE2LTZiZWYtNDBhNC1hNzIzLTQ2MjEwZjUyYmUxYTwvZGM6aWRlbnRpZmllcj4KPHhtcE1NOkluc3RhbmNlSUQ+eG1wLmlpZDpjZmIwZTAxNi02YmVmLTQwYTQtYTcyMy00NjIxMGY1MmJlMWE8L3htcE1NOkluc3RhbmNlSUQ+CjwvcmRmOkRlc2NyaXB0aW9uPjwvcmRmOlJERj48L3g6eG1wbWV0YT4KPD94cGFja2V0IGVuZD0ndyc/PlRTU0UAAAAPAAADTGF2ZjYzLjE2LjEwMAAAAAAAAAAAAAAA//OExAAAAAAAAAAAAEluZm8AAAAPAAAAEgAACTAAISEhISEvLy8vLy88PDw8PElJSUlJSVZWVlZWY2NjY2NjcHBwcHB9fX19fX2KioqKipeXl5eXl6SkpKSkpLGxsbGxvr6+vr6+y8vLy8vY2NjY2Njl5eXl5fLy8vLy8v//////AAAAAExhdmM2My4yNAAAAAAAAAAAAAAAAALzvgAAAAAAAAkwlJuWPgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//NUxAAVcpI4AUIQAAARDgYGLOcnnP5CEI05CEIQhCf+f///6EIc5/qQhCehz/+c/Ic//kIQhCHO/zkIQhCN+pz+QhM5wAgY9YPv4PgQEAQdBDlw+oEDjL5cHwfB99YPg/hh2fzGfj7fj8Xa9XZzAZTwqGy5G3xO//NUxBUbcbLiX4lAAiBQ1+ybQyh6sODBhwO9zIpWhKGp7VaUiI45Dzdbe7gUQgykc2JXt+YORNE6iarWuuLZ9qr8eGG2MWPLjT8U0XADKsOi7Xa0twxgQAJf7Lf/5N8/R8WNUvWlBt9aUuNQL+OGMqMGJDqBgz8T//NUxBIbCcq2VdsoAAEKJcSZKxCQgMeagmqSvfwyxzsY+jMOKy3LaVUMYjH9DKzb21kZyEpdUKosxtRfTdaVL/+zhMWLKSH/JAi0J7V5HBrEvPWteoKA1scpMu4NbuhxtOitsAgstaqACtuf8tlwpbyq6fE5hVpp//NUxBAbIh6+XsGKrP6yRgk1K2pYuyd+ayAQSRzscRI52G0vN2SsyKWx9qqcv+wmKAwsMtM9xBRE7jhhhEPocgfH0L//owuUMUzu6LRaNyKLwsLSac+m+pU5p/0qMmIBDZFDPyD+0WJgGiAO5LvAQCG3q7QLZDzI//NUxA4aoc62XMsEjHXwirCQzN1UUnVtisPXaMAgfPXbHMSmeu2jdogspakchkIL++T/oJFKiEKZzuwNKswYiqp7pr6fd3uOEINLDDeq6fSI6P5Facp/rmxCfeouxAgs1fsiVhAypo9oylBQaFVnjgAmkr/3qPD0//NUxA4aEh7DHsDE7HT+p8Izj5b8ESylXpE6kcRsjOt13T1twgCBETw1WsuiFsEPy68v57GdDf5GQ6ETNN//T2oqiujfXKnQOGBBYmCBxJhomI1DB4mPNvalTfyo55oqnfpt/AEl42oBgeTa8MX/1VEJSIsSiUaC//NUxBAbCU66UsPMrMdkuWddc4Dg8zpgMgjOX7MQhCo+WEmVmBQIYgN0hv/piBBXs8e3jMcWAwGu04AaFYUR3/73+RlVKeLDahDA/h9JQQBgIBy30pQFmg/R///yAqST69LsaMZ6F9TF1cajHHkgdXc64iPHX/f+//NUxA4aOca5rMMG7HASCYhyxANBLbGMPRSYjDkF2lYIYawHYix/KVA6BtS/M2Z22nsE4wtcSGZwOypAxqx0gzVJVFH4wEDFGa//OEn5f1WNgY9pAQ9zet1uLgyQchkY9zN3////r9LZkWSZSpXwEYjH4MdSgojo//NUxBAXEO7JlnpGjlKhB0qFnOEkCo7X5rUQMsClIo3I/AMrDOuRXx9pJXB7GChF48Y+rBoGEoRvNL5EjR6dxHecJuDT9FNgb4hR2rcraWLFP/9E0IRAg1rqgEK6eK8lMm8aZSJxgZUVLJV1Z4tT0hPVYrWDbYgo//NUxB4Wu6a41njE7QGGitamXdyI1jtR1LIlnX3uurOrs5dv7z/Zz3u0TPf//pRSKEWR2OM7X7J9SQRkX9v//v//////7PNDAtOJHXvbrXZFhJ49AEdkFEz6Yz4rFudbI83KwpLm5v/meC0aijfkCM5m9aFXdySw//NUxC4XY5rM9jDFK2VTP7Ld+yrylKFKUrnexG+//0M4llIqmVL/TZZX/oqun//vb3///2puxjsMYsXxRQrCGRLpzKM7CQAg/BJGdRGZpC4x5f27t/OoYVELNXoJCkj+egCEbZejJGY//5AMUgsoxuZ7/mMok5Bm//NUxDsXO6q83mBFFP///qxjWmfT/u8rPpKrHv/U79/3////57BkMiKRTOIPN9ChsP3QdGOETWKwTAKHRp86e1L4bbNzkPKrXUwyc7pPorUCsbcmwoQ5woAL1Z5pl6L/2cxkI6t//+6HrHaX//789Nf/1VC1DIdv//NUxEkXE4KoqsMEcP/////p6+vEDAyOjgnQFhxBCvoqCM43EcqX3naQK4HDiUDL0ftQ4oraaB9GOJcJCiFaqCClPSlg+qAsUMdC+okpkLBwcsm7//7OWR5PsugYRf/LuEh/R8iAgq9/60CglDv+md0TBpX+VFH2//NUxFcX4UadfssGbM85pYQjD255aoiv+tlewloOxFgnQaGPBnI0UqMXwciCFHQtGS+ncUBTVSw+jsrmQxLoCV5MlEmMp+/VnUuyf///9WZNSZJCI1UiRKxKCHy4ZBcHzl3////4YFxOXBxRnzcNpJVdnv7c92Qu//NUxGIV+g7BnpMEitjiipu5+K5onS/MHSN35SsJ7GeqtVoZwJhiYROjm3RK9gdtUlI+QelLk/SzniDVLcNsFrVLICryAooPqMEB7xCMMkxhhDzU4ZnP/1PWRYRHNEhgmKvDiwAhCQ3fWY5XJ+HACgoEmDBBhGBk//NUxHUYQL6YXtGEhLNsyRb1mr4yqxr1Yx1VXZnATiURZWWHPEoiJQVIw3kRLJZ0FQVWdgrEp0S7iqnlQC6vVEpVwdJafo2bNoisJTx6dDs8GlHjwlUANI1FKWyzgQMIMyZBURmU6YsL/MxZvFmTKhdmLM62Yt/i//NUxH8XILpxtMJGTN/+sUa/bxTiotNLFG4q2gVFGoAoqLf///qFlUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NUxI0PEBHlvhBGAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV", "主押档": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjE0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjQxZjg3MzQ4LTM1YTgtNDgxYS1iNTM4LTBhNTI4NmMzNDlkNjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "小押档": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjE3WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjQxMDE1OGU2LTJjZWItNDAzMi04NWMxLWQ0NzI4MGE1ZjY4ZjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "模拟操作非投资建议": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjIwWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjQwYTcxZjhhLTBlNWUtNDA0Ny1iYjFkLWJlZGQ5OGY5NjUxODwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "未达门槛这局放过不押": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjI0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjQzMGFmMjMwLWY4MjYtNDZjOS05MDNlLWRiMjM4MzMwYzQ0ZDwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "偏离": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjI2WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmIyM2YxMjJjLWI2NzQtNGQzYS1iODFiLThiNTA4NmEyODBjMTwvZGM6aWRlbnRpZmllcj4KPHhtcE1NOkluc3RhbmNlSUQ+eG1wLmlpZDpiMjNmMTIyYy1iNjc0LTRkM2EtYjgxYi04YjUwODZhMjgwYzE8L3htcE1NOkluc3RhbmNlSUQ+CjwvcmRmOkRlc2NyaXB0aW9uPjwvcmRmOlJERj48L3g6eG1wbWV0YT4KPD94cGFja2V0IGVuZD0ndyc/PlRTU0UAAAAPAAADTGF2ZjYzLjE2LjEwMAAAAAAAAAAAAAAA//OExAAAAAAAAAAAAEluZm8AAAAPAAAAHAAADeAAFhYWHx8fHycnJzAwMDA5OTlBQUFBSkpKU1NTU1tbW1tkZGRsbGxsdXV1fn5+foaGho+Pj4+YmJiYoKCgqampqbKysrq6urrDw8PMzMzM1NTU1N3d3ebm5ubu7u739/f3////AAAAAExhdmM2My4yNAAAAAAAAAAAAAAAAALzgwAAAAAAAA3g5hxlCQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//NUxAAUmCIoQUYAACBtjAQAAAIIHFAgCAIB/IcQAgD4fkPg/KBgocggcqBAMFFh9QIP/B/8EAQBA5l9YPvh+UDFYPv4IHOJw+4uD4P8Tv+UOYP4Pg4CAIHNQIcHwfPqkMiEYkEYiEAgDJppsfCEJ1dY1xxhBJb///NUxBgc0ubSXY84Aqg1P+yuYY3uKBICcfEkanfMUBgkKxSY/4kCsJxINEtDjibGfzT3NLmJPPIMv/oz3Gg0MnpoiW//zxuTLHzzz2Sx7KZr///1fPMNPLHgU/1Zj/6Q+hIRC59/1vpqclmmUU4NsurZc1kZVSrW//NUxA8bCkLKdck4AMdxNusIHBg2JBSP6Myp3PT1frvTnPupqDzmL5q3uWF4BgpC4tB+GxxBWNyZ5yv/+w+cUIWMOWajIxiqhZXY08rHyKMYQguUUYHpYES5wz/9HW6XTtTa+hHa5kaxlVVZhnmISH9AI9/ogwWR//NUxA0bCk7LHDBFYEUAGDaPoiZ5PshhGDFuvMj5RUtKrnPBv8l2fL5pWKRpGm4wf+paoYdAoCKMIQt3Yn/0atzpWjau5NVb1M5gbFIOCaB7YZCTR6wOp06JQ9UWcDDaQ+2g9uJUW+tDPcgCqodminZ4n6hIlz+M//NUxAsZMjbLHjIE0LneUs25kgEyLZOlxMpnPYUH1vespRI514ZaVeXmDLZlzFab+znTtyhjCjnEOQM9j2299++eWhS2hcynARbBVuqStCjTqiVnQH71yRHLaNGssop6zblJZSDAloRVaFZojthFtzkcf3s2u8gQ//NUxBEbktq/HsDKnHrQKo3z/v+/cSfgWYWIHA5mAuAGrNGf6dmoLCsdeebsV7/eKBn9lehj380WEAKaWaZ/1veVXOjsv9PSqoKuUjlqaZ9ddH9St9Ct9I211ha58kykVegKWo5HF7Q1BqpWIKxzaG9UQFfnOzsl//NUxA0aSc6/FtLE1BQEMulVXl/WAtRM38F9gkWARB3sl9rtZtXmgJgZn5lw8BHX6hD6vmnfwymS/TJZsi5+uNpQjslgaPU4Ib1+3//zqEBhAt+dFTB1QGknfd///2OUk6zFf0MDFGXM1awr5NpEm1Altd5iB+ua//NUxA4ZmPLeXl7QdjwEPjvoUMbU01C5XQhcXZtLq+9Ogr9jznWdxNFaV3rn4WWPzzlgs3nxIIJJJjZNa5dIApQn6N0BgsCgJgaGv9WoFCguLLwAz///8cHqEJYY1pQXDBhCELNKrBdbukcbdqdGwuAhuaDiRn01//NUxBIWuoLmXjvEeurDkYtV+IA8zUmnrEEVGO5eFGsNb5x8tygqynBscjafq2qSGeDBFYZ7/1t/6OS60p9G/1oZ9msZW6lm6K1Q4/3//s//7p0wR9MAMCMA8bWGH1nBNeFPeHpHlL0nlNoTJ4a3pRalvNcHhCDV//NUxCIXM3aplMoE0D8aBA5ZmSRzV8ANEzrSoDYVro/6f/QM9ub5n/r/vUvvN++vN6f/+ikf/////////ThnuAQNFrA11uiVBCpAkWon93qeILHHyJGfb2owmC1lAou8q1GiaEWCCuUWlYYnQVyllvlgZkI+IFGs//NUxDAXecKNFtPKlLyt6rWNIh4P7L6UbRXO/o2rVV//n/9TC8PvtN0UVF3//EReHv26P//niWe/rDSsFY4VDlun/GbowiLg7lr/P2nXaENbj4QuUxNVYaKGgMw6Z7b3tgaXo6D4FdtEE4y2d6R4qfLtqYRFuhYx//NUxD0XedrSflvUOtv/U7/VTWJxUMS8eQdcmdYVHXf+3df/G0ypf//9HoUHEwAhgANkgD/V2OQ2mQO7AOLGXw+5EKgILBjHpbX7bmxAHy2/dhyXwgLU26KYem7D+HITao6Zgqpov4kdDdxLoYHbSUPI/v/9Gsx2//NUxEoXab6FtttK6BMQEQNQ45sLE//9z//////UADFahGAuMKCTLG5VmmGhNRNpL6seoIDKCtc7zeSsVvP4AoJXf1RJv/8kLOe/iF3/3///35WlGoj5JP02IweJScKHhWuphRlGpTDkdeF1/rVnT5Rwfc6f7f7f//NUxFceY6qU/spK3fsux86NP////////+ecXEAsDAjAGEBo8OCYkKC0YCOL4To6YCMMkVjicriSKqQrgDdJ3SIgFjWZ9tbf5oyZm05g6OPZC/KNLLdJVZ/9CJufU7vqAAOHBZ8xx5nRkb/X9UPchP////91RWSM//NUxEgXi3rCXopKUiEZ7////9qf//ptvF2gQ8+KqA+gksxVBe+gHw/vLj+FiYGIH02qojgwdl+XKeGrc809khFnSn609/+uX4RIDgBQBQPJ9LhKVURlZXQju59P+//rI8hDu5BD53I3I05/8m/ac7o4QIQhx5JG//NUxFQY2xKc9NIEnPT/Tz/JOhCiwsfKcvvE/SpgrRyWxqtuN/3DsEMJbNal1Yw1Hkk221fnOgy/dPHg3NGgrAluXBI6x9WtfNWm319Eio3UoWtb2e5mf/n7GWC4Pxd2GSWtvYvM//UrGRi2oRLKfrYity/9vrfL//NUxFseixbOXsIE3jP/fbISjWo63WVnDgZhR4Hh6wA5i7CbbusLgApE7otVAQVSdshRabO4IpJnQW9sRCwlYqtTkzKYdrBBNocMKqcpWnLfeiPyt2NUpUMGe5gJ2ZCf1KwUadIhBpBzPyJ+5L3DTxUqGp++v83t//NUxEsXmUq2XA4EEv39IcMHwAef/6i2RQEhKGgEbjVqAAVtmtiJZHTKgG/EUjvCRiOxK7XCOWnzkQ9gVcAw11Fmq3y//Yo7UIuMfkRZz9T82aQixEJxg+tRVNZ1IKlnP/qOpPjTqNobRMW/saNaE//4+///3jjC//NUxFcWKSKqXJPGOpN1AAMcotRAx+7j1gj2M5V1DSteLY2SFq2ipTW6kzSsebR7KqHquP7uyuiOR+qBjf9GdFdTk29ey4ZFRjJ/1nSeXmBkGgUHXNrBYPf7Y2R/9fg+fpo/9SRCkLGUKiCJbLtWiai0SwA6SS1i//NUxGkWieqaWsvEcrgaFsALGnaVh9QnEU/FYhjOt3WlIiRTS/snf+yS1M7Ps7/q8Gbf/2q6mZnuwdjMdHo6NZG7EXZdt6el6ob//k/81qFI3/////ucYaIByXt2ICm23/rT+r5tUE3XfSAKRls9Kl/G3omzHduT//NUxHkXc7qqXJrEbya7/NG70/oqVDUYCPZFCI/PHJDI6GNqSz/HIgr/+d1JHchmCSABAd4EqFUHWjXam4qElXf/xE401P/7mAtBoYMqAAVkl0JAx+6kNmw41uUZukDEtPy7axHQ6QwoWZ/h/Mdc+8H5m1rQ168w//NUxIYW0ca6XHhHFnfGSPpkjfoFXiAHr1U7Qmn9ZZjFzbypGgCTIROt/tp/////4VFWCyClBKbksQAR+GMSFTxywqhb2Mpj5eKDgmqmYrJgqwjbkqgRseRVpxuqfgqElNnPh0iNP43OV8gQg8EtYWUEB02n7hVA//NUxJUUqL6eWsPMbh3UaN9gnNj/T7P//qzkefei1u9L3EnCgsLF1YItlVoj2RyRzyMfhFECArNKT0xD3gduOtEBdNSfb0EkLfyj6JWBoLDlGyydjHqfIX7EJfFCU3iR0IwyCTgalXG/1HjwKhNCLxNcmCoaUFGP//NUxK0XESKVutJGcvRZ/q//yKf/tHCJIZUlIAGCE0mMgDcH3K9vYkcibYxsS1iL1NvAn4UNbevx7zDjKPPWaNFULRIRpIUaCKFthPxlCbNQnt7Ub1RBNilVpNDhOTew2Bf+wWWIlaFmECyeNI0EnImVm3MqRJs///NUxLsXcWbKfnmGqn3KAAo4Y8AAwoAAjphrN8vL/hkkKhAcBUp17ouQHAVgv8L2FYCDGFMh28kEy8tMeo/GvkwwHAI0PIewzmwckYT5kJ6eHOJkBhF04PYmjCjl/D8H8LkCsC0JEjOJKB6kkdJVH+PMvl8ujtEy//NUxMgXmR6XHVhIABvBdFip0nRRQHEY/8YQvEdEOcPIsKpqSZcNTExHqSJkXjrok4u//opOikgz1IqVqr1IqdXr///dS7qu23/13zFjF2qvMzjGgEJgkAiVmkgES0iAUWJAICJIMBCqFBo8Cp0GQ0oOlf///UDR//NUxNQqu6ZllZpoAFBVQKnQaPAsDRUFSwKnRE8TB1YaUJXCK3///1StYaUHYilfxE8S1hqeTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NUxJQUgJE8AcYYAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV", "零": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjMwWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjRkZDc3YjAxLTE1YjYtNDljYS1iZjY4LTQ5ZWQ0ZThiZmQ0MTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "一": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjMyWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjBlZDIxN2Q0LWI1NDEtNDM4Zi1iMDExLWY4MWY4Yzg4OTAwNTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "二": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjM0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjIwZTkzZGM3LWNlMGEtNDlmNS1iOWQ2LTgyZDc3ODA0MDJlZTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "三": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjM3WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjU2N2U1ZDUxLTI0OTktNDkxYy1iNjc3LTc3ODNmMzMzNWVhZTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "四": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjQwWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjQ2MGZmZThhLWEzYzMtNGZmMy04M2RiLWY5MDg3ZDJiY2Y2OTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "五": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjQyWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjZmNDQxNTRhLTlkN2YtNDE3Ni04ZThkLTVhOTYwYTU3OGFmMjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "六": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjQ0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjhkODQ5ZWE5LTQ4ZTgtNGJmMy04Yjc5LThkZDYxOWQ2OWFiNDwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "七": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjQ3WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjBhMWEwYTBmLTkxMTAtNGZhZC1hMWM3LTk1NzJmNWRjMWYxODwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "八": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjQ5WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmE3OGQ5NTg4LTY0ZDYtNGU3Zi1hYjZlLTk1OWE1M2YxNDY4YTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "九": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjUxWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjJmMDFjYjE3LTFiOGYtNDc0OC1hYzU4LWEyNTQ5YWRmOTQ0NTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "十": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjU0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmViMDAyYjc2LTk5NGYtNDhhMS1hMWIyLTQ0MWFiZWIzMmMzOTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "两":"data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjQ1OjUyWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjM2MDI3YzkyLTJkNDgtNDc4OC1iNDA5LWQwMGNkMzM1YjcyODwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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","分":"data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjQ0OjAyWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjdmZDMzMDMzLWY0MDctNDhkZi04MGEzLWVkMjgyZGZiMGZlMTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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","百": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjExOjU2WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjRkZDcxMWMxLTViNGItNDZlNS1iYzQ5LTM0NzkyNGM4ZjUwNzwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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"};
let voiceAnnouncedRound = null;
const barkMuted = () => { try { return localStorage.getItem("predictBarkMuted") === "1"; } catch (e) { return false; } };
function voiceNumClips(n) {
  const d = ["零","一","两","三","四","五","六","七","八","九"];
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
let voicePlayToken = 0;
let currentVoiceAudio = null;
function stopVoiceAudio() { if (currentVoiceAudio) { try { currentVoiceAudio.pause(); } catch (e) {} currentVoiceAudio = null; } }
function voicePlaySeq(keys) {
  const token = ++voicePlayToken;
  let i = 0;
  const next = () => {
    if (token !== voicePlayToken || i >= keys.length) return;
    stopVoiceAudio();
    const au = new Audio(VOICE_CLIPS[keys[i++]]);
    currentVoiceAudio = au;
    au.onended = next;
    const p = au.play(); if (p && p.catch) p.catch(() => {});
  };
  next();
}

/* Edge TTS 浏览器直连（免费免Key，晓晓整句合成）；失败回退预录片段 */
async function edgeSpeak(text) {
  const TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
  let ticks = (BigInt(Math.floor(Date.now() / 1000)) + 11644473600n) * 10000000n;
  ticks -= ticks % 3000000000n;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ticks.toString() + TOKEN));
  const gec = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  const cid = crypto.randomUUID().replace(/-/g, "");
  const url = "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=" + TOKEN + "&Sec-MS-GEC=" + gec + "&Sec-MS-GEC-Version=1-143.0.3650.75&ConnectionId=" + cid;
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    const chunks = [];
    const timer = setTimeout(() => { try { ws.close(); } catch (e) {} reject(new Error("timeout")); }, 10000);
    ws.onopen = () => {
      const ts = new Date().toISOString();
      ws.send("X-Timestamp:" + ts + "\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n" + JSON.stringify({ context: { synthesis: { audio: { metadataoptions: { sentenceBoundaryEnabled: "false", wordBoundaryEnabled: "false" }, outputFormat: "audio-24khz-48kbitrate-mono-mp3" } } } }));
      let esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      esc = esc.replace(/分/g, "<phoneme alphabet='sapi' ph='fen 1'>分</phoneme>");
      const ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'><voice name='zh-CN-XiaoxiaoNeural'><prosody pitch='+0Hz' rate='+8%' volume='+0%'>" + esc + "</prosody></voice></speak>";
      ws.send("X-RequestId:" + crypto.randomUUID().replace(/-/g, "") + "\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:" + ts + "Z\r\nPath:ssml\r\n\r\n" + ssml);
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        if (ev.data.includes("Path:turn.end")) {
          clearTimeout(timer); try { ws.close(); } catch (e) {}
          if (!chunks.length) return reject(new Error("empty"));
          const blob = new Blob(chunks, { type: "audio/mpeg" });
          stopVoiceAudio();
          const au = new Audio(URL.createObjectURL(blob));
          currentVoiceAudio = au;
          au.play().then(resolve).catch(reject);
        }
      } else {
        const buf = new Uint8Array(ev.data);
        const headerLen = (buf[0] << 8) | buf[1];
        const header = new TextDecoder().decode(buf.slice(2, 2 + headerLen));
        if (header.includes("Path:audio")) chunks.push(buf.slice(2 + headerLen));
      }
    };
    ws.onerror = () => { clearTimeout(timer); reject(new Error("ws error")); };
  });
}
function voiceSentence(dec, stake) {
  if (dec.dir === "skip") return "这局不押。";
  const cn = ["零","一","两","三","四","五","六","七","八","九","十"];
  const n = Math.round(stake);
  const numTxt = n <= 10 ? cn[n] : n < 20 ? "十" + cn[n - 10] : n < 100 ? cn[Math.floor(n / 10)] + "十" + (n % 10 ? cn[n % 10] : "") : String(n);
  return "本局建议" + (dec.dir === "up" ? "押涨" : "押跌") + "，模拟押" + numTxt + "分。";
}

const VOICE_FULL = {"down2": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjU2OjIyWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmE1ODc3MTViLWEyYWItNGQyYi04ZGEzLTQzMTZmYjMyZGQzNTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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lw7SiyS07rNjWteYlyowFGEIr1o6LUz2OQPgoqK/5ZU2UVqZO0YIX3cJdZVuFCIBwBioQzl+ePUs0UDAEcty//NUxIAYEh7qXHjLoms56fRdAE5NROqoEhWvQ4GVsyixD07amYAEMrmQVCF7fUoosDZF7KT7foakuJjXsNnAuyLf///////Id1CwhaVx08qBMt58ziCjTa2v1+CnQukDbpLvza/mmTEv3UVUDcTU48FVGqhAY3U7//NUxIoW+T6+9NrExPpOJEvU4pWZqf3IuUIdnXcyKy3/9EZD5n/+/mX7McjfVHmQqghTu5EJ///////////NIc4siFMIzU8MpACK1j40VLUN0AGp5LTNwCRGahUX6JGWF1bfySpXnC1TyuBe6WzrC4Axy8ge+VSo//NUxJkaQ87eVsKE52GjwKYRyDWpaYxp2GFZ5aao6/80x8tJTkoqTzco+no/PetE8ntQnP///3+rM5X/5D9v3//VjoZDFikccTV4ASRWus4TdDKXMSuGIAMF7miiT9d5d3HBIOPL34umki1doL9T8tESFYu97VtR//NUxJsbG8a2RJvKdEEqzrBn5jFr/mfoKompSsZnHsMrYRlX9K5bUEjGOQqaG6JqbLtSVv/////////+3dpjb99v86O5jKIdxkIGgRKs1YKxvWerqbRUfSZ1+T7387zt96HO/n8uMpnZqL6qrnX7W/W4g6tkjZyZ//NUxJka+8LDHIYKdYJKXcZYrfVmyr56cxZ2RGc4j7dCIiJVmhAzDhpzSRVi3JOxGn///+d/LLsA9PyawEfDF3RVjETNHePm24E/ul3gcYlt9ga5i47/1czFqv+Nnltti4oP2JVVQwe6WTc1KDafqf6ruXblX2b6//NUxJgYSdK1usDFJtXov/6dFQ7pT6V9L+xDI2v//////////a/f//ThDFc4gogtR3qKwmV22iSsW1ZMyDRCCV+LHqIFv/4OrW/S56kO3d7kwC13r2bD9dWRArR/SUv/qtX4pm+16OiiyKW9Nna3RQRTGLdlbdDu//NUxKEW28rafnpFB/aTnMrjTxsuESv////ckjfV+aNsH011xDulJAYDUshwbKCK6eXOB+Yhi+mSPypyDOX7aLODeV1KxigDVHE+9D20Xqcrp/6lkI4lkZGXq/KdZt//f2T7kymIpWuQc9bAWLOEzkK0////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ntizH17pREiMYorpcV6idx2TRS+0zE8mvVuzKQc9G4hKGY459zeOz/+Qx1LBGUooOKYrhptEynFBjudzO9VK//NUxEoj88KIXt4KdFTJXyMceQoQFEdTu/N93ehUISONM5jrOPLd7zr/qpm3etEFioznI55DCBTlFLNonfdeT/86cxLboVFQpRMC0EhUGFha5qUMgZ40jU29bmCw7BRYZIswRGVWB4dq72VLQ9ufw+qYAtTvX8E+//NUxCUfw66lnNYKdlfxtOp+WM+gGR85DE/3/EhRKh+cwmDAQ+TV5zkyP69RczKxURUbjAIYPDRYQSk79H/QijlFT+zCliv/////bREvVSp0c57rvV5VXkInnksvpyN09qj0j4c3FyKMAbbtnaK9s4f0BmEyG5yC//NUxBEa287GXo4EPYUEDiMVo4Nf1+7e9QE/cv7hASGxQZx6kdUiAhoprrhU4/9PTnQRn2/0/9PBMDeYqt/3ozmCOOy/VnWjM8yf3fO////////+dCuT/Ojd1/////WHM1QMEURsjIrAggOeRXBFfOLp0RcFYt0g//NUxBAaG669vnsEfZIgJMCDjFiqFxORQWaLR5py8mPziDQaqAmacW4UkEAilVaOGNZndS1KWRvYIRmQo6MqMwTfT72dit/9zaPQvo+7GfUv////////l+1Fbuye+n//9qKHuJE1B9TcgB/W+PSIAJSARWnqXB6V//NUxBIXs7ao1tJEx4qk7WFeWtxTolmMwqwalUkyWr2CsFPhgIVaFEsVDKXahtVmfBFKUpSlblKX6t/+l3RyO/tfyq23+3Rf/KWomjX///////////2KolxJBiWABP+tyhmbRjWYAeSFTzjoShfZhYRM5X9ZNGUJ//NUxB4WUUqQdNrGzKd74MRRGlib3mYTn95FL/6aTzld3NHDnu5xHMk/dg5/EoGOBs/9PEDFHA/////1Ot/7EIhb/0ok5c+GFf/7i8SoFgGnCF3sdpGlKKGOBMYyymmBg4DVb3+ytpbpO/pAha9WuRpP//9///ZR//NUxC8im9qQANpK9ft5SLfyxtycCOaxg03hwLkgZAEEiCphpkIyoqdypXVhbahmFBEzqKkjBAjHf6N2/6b///9KMMFQ+QhKpnfzp9BdRdA6Kiw4oeBR6nGvjXcmyE3WQTIgozqZ1H5q/+4OmQkTrin7qU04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", "up2": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjU2OjI2WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmZkZDI3YzBkLWNkODgtNGQ0Mi1hMWJjLWE3YTkyY2FhOWFhMDwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "down5": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjU2OjMwWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjBlODYxYmNhLWQxNWEtNDBiZC1iY2Q4LTU5NzZhMGJmYWRjNDwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "up5": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjU2OjMzWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjk5MjM0OTExLTk1YjctNGE5Yi05Y2U2LTA1NTAzM2UxOTY2ZTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "down4": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjU2OjM3WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmYyM2E2OTVkLWI4NjUtNGY3MC05Yjk4LWJhMjBmOTg3OGMzNzwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "up4": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjU2OjQwWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjFmYjFjMzBlLTNjZDgtNDg1MC05ZGFjLTFhMjllMDI3Y2VmYzwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "down10": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjU2OjQzWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjk3MDA0NTM5LWYxZWItNDY2OC05MjZlLTI0ZjhjOTMxNTgyNDwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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4MKy//NUxNQW6bq++mGEWHdy1qTmNkE3OjRY1QTOcBaFM5fyJUxaGUOVneSPT5h25S9RmqWu2arAp7HdyadVxo1a1WoRqRxwVjYbEske2dLXFQrDhPWhAzYxFpa2jr/tgYwhjCRG8hWbwgh6qo/dqLFST6lr3stf2V7Q//NUxOMcqhal9NJGzOxRPtpIABQERMQWv/aRDvixm35RYH0x58YCBRYXPoAExajRAuK0JwE0gLK7zoDh4P+j2AxFsBEUrrIYpJNb8ujE1XwzdR8a24Rdixu8UwkiduevCbqUxUp2zGEHm+gsZBVDTJpMvlV/QhlU//NUxNsjelqddsnTTAUYHEVSt0f0dDmHiTlbmkFkmUhFKVXa4mkYn++v//9bX/07utXnV+/xmxxXYTaf0FWgBhGwzyJXKY5WO4DJxGnr/0vmCJvn6tLbs/qR5ABOXJqUDMGaqTUghy+eEhzXMD0P1f7dstRNXRMx//NUxLgfS5KmPqPKfS3UviQeDo52mdpSlan/VlFBAGs85WXbVlEg8Z2lb/o37OgkYrP/////zPv/7NIYxrUq4i3aWVlGqTNsNgS68am/tu81Dlai+MYGVAul2cuigU+irQi8Wo3IUN5DJrvS+kxRlWXKFC7lyUl9//NUxKUeA66mXsrK1T5Slw3qww4An0v869xpmSViQ+jAMIC5GdjGmKxnEjf+axRdG0ZH+i2YeDJ4qIvwaEoSBp////+oGdXKjQEDRVqjpVWBZOxOStwNqWlOBuwXQTrjFdjqtXkBaf7B1c0wQQM8mLRnf9cjD6py//NUxJgb0g69vovKsqsHzrRcIvUjegBtB8H4OAgCAg0veFwYQEGH5d8oxyD8Dg/UIHROKgUTo///t1VFNJsvOMiPbuVgFWX2222wCToxYfQ1i7pIdPZM2xSeMiSJUpI0iZ+Mq7FVCmLBeaHtVKLRKlxmY5sqqvqF//NUxJMXoM6lvpoMUgWg0DR4SgrEoLPLA0OKjXCJR4SqiJ8RHrXVB3PNWCuDX/////PVu31BRXrW2q1DTMFKBMj4HkoaInFosSWCloJGqrZ6PWbzKXRwFExUioedEoiQVEqgqd9CP/rGu1Wf//0+9jdRX//rdyqP//NUxJ8XYUKyXlmGcjodRqVMQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NUxKwRIL48DHmKUFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV", "up10": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjU2OjQ4WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjMxMDlmMGQ3LWNhYTctNDk2OS05YTY0LTNhODhmNGVkMGE2MjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "down20": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjU2OjUxWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjU3MWEwMWEzLWY2Y2UtNDM1OS1hNTIzLTE3YjVkZjMwNzRhZjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "up20": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjU2OjU0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmNhMzFiOTRmLTg4NzUtNDI4Yi04NGU3LTdkNjUyZmZhN2ZjOTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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HqNFBRKsbxEyu5QLA4AIAuPt66H93zEROtOoo6e0o48p6JtJqvuPi///qv//30r63RE5k+54r4+PniPv5iq5//NUxI4pi850AOaQcetLuY5lXi5JiWOx4iCGhAh0GTzhj2CTyyoAwDTeF26B45TMBDDE20xlKiUfnTgzHQWPDr4FVALBNW6Zo5jiUipK+KTghALth+hRjeU+80FZC8aRCzNKnybUMpGbZEf8fcx///qVfBqfZXSb//NUxFIpy76VvtLLHYyKiCI4fAHggjMjD+bycLTA0M2KL0HwAgfCGJgYH3GppJPUTYZLqZY6n/bsvq31RnRrJWHK7Ja5BMwoqD6FkUlCSDP/9f1pk6IvFgFDou5QES4KcM1VQYqKl20cmkn+PAFpMiO45IDHLsnW//NUxBUcG8raXn4E5zO4iJv+crv5yWYFeHDi9PKYw3Nt6SrLJZiLSANVRun7Loeq++dnRArf/uVlFKGLSyXpVgo7NXvq71yW/yN/lVFf9vr/OVwTOy+pyKgj6N367/+39EIzscEN0PIqCNAEkiKiH//b4B1isERp//NUxA8ZwTLBvMMNIrJmJEddcupaBoTaZayiT38/cphqf3zuzss3iZLLabNtA7D+xmoi88IZ3Jp70LTtn1NZoOdBDFw9lsd/RUh8wvQuo400OMuf//6yOmFaXbibmf/+o0ZCJmthKNKSeyW0J5xDxkJaBDNBVqom//NUxBMcE7raXnsKnyHIHIg3BsQQAV297LvTOLlWX5457N6z013OKx8Eo+tAqUAHVKw0nsFuafOr414iUBRAc4dQ3mlKUrUKX2+pZUMisYRFZbI5S/5v////1f///////9///7soeOKxQ2qCW3/e27/YabJitQZ2//NUxA0W0eLJvosKsnc8IXG8/JQPzatOAup2fYFla6yuCE57Ps/b8xqEGu5kF5qS9ykapDDtU7v/t7NvQyow4joq+04g9csbt3/LjqGMCzOyyJEelYo9NaGf+mq//5Y2pa35hDQTjTabsL7BJq6tivlMrrrfh+pN//NUxBwec8KYKtoK/J6+i3/nO/m+4/S/9+O6eFdWMPSndheDCxADIjDsw8FBowOBwwyWFDHSbkUQUW04ohEMFxhI8OA4gQOMc6ud///+3//+j5MinnP//V9RNyEIKOpznSnkI3/nnciBxqL86kTQQGCSwGHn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", "skip": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI3VDE2OjU2OjU2WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjMwOWZjOGYzLTA2ZDctNGZlNi1iYTMyLWNlMWFiYjYxNTNmODwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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"};
let lastVoiceAt = 0, lastVoiceText = "";
function voiceAnnounceDecision(dec, stake) {
  if (!dec || barkMuted()) return;
  const txt = voiceSentence(dec, stake);
  if (txt === lastVoiceText && Date.now() - lastVoiceAt < 8000) return;
  lastVoiceText = txt; lastVoiceAt = Date.now();
  const fullKey = dec.dir === "skip" ? "skip" : dec.dir + Math.round(stake);
  if (VOICE_FULL[fullKey]) { stopVoiceAudio(); const au = new Audio(VOICE_FULL[fullKey]); currentVoiceAudio = au; au.play().catch(() => {}); return; }
  const token = ++voicePlayToken;
  edgeSpeak(voiceSentence(dec, stake)).catch(() => { if (token === voicePlayToken) voiceAnnounceClips(dec, stake); });
}
function voiceAnnounceClips(dec, stake) {
  if (dec.dir === "skip") { voicePlaySeq(["未达门槛这局放过不押"]); return; }
  voicePlaySeq([dec.dir === "up" ? "本局建议押涨" : "本局建议押跌", "模拟押"].concat(voiceNumClips(stake), ["分"]));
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
    if (savedLock) { lockedDecision = { roundStart, deviation: savedLock.deviation, dir: savedLock.dir, stake: savedLock.stake }; if (savedLock.announced) voiceAnnouncedRound = roundStart; }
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
  }
  if (lockedDecision && voiceAnnouncedRound !== roundStart && elapsed < ROUND_MS) {
    voiceAnnouncedRound = roundStart;
    let vs = lockedDecision.stake;
    try {
      const plan = loadPlan();
      if (plan && parseFloat(plan.balance) > 0) {
        const ps = planStakeFor(plan, Math.abs(lockedDecision.deviation));
        if (ps.stake > 0) vs = ps.stake;
      }
    } catch (e) {}
    voiceAnnounceDecision(lockedDecision, vs);
    try { const all = loadLocked(); if (all[roundStart]) { all[roundStart].announced = true; localStorage.setItem(LOCKED_KEY, JSON.stringify(all)); } } catch (e) {}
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
/* ---------- 羊毛卡字段补全 + 本地标记（收藏/已领/已投） ----------
   dealMeta/jobMeta 为后端新字段，可能不存在：多别名兼容读取，
   缺失时用 freeMeta/instantCash/note/joinWay/priceText 等旧字段兜底，
   抽不到就不显示该行，绝不编值（job 卡例外：四项固定展示，缺失明示原文未明写）。 */
const DEAL_MARKS_KEY = "actnow-deal-marks-v1";
const DEAL_MARK_DEFS = [["fav", "收藏"], ["claimed", "已领"], ["applied", "已投"]];
let dealMarksCache = null;
function dealMarksLoad() {
  if (dealMarksCache) return dealMarksCache;
  try {
    const v = JSON.parse(localStorage.getItem(DEAL_MARKS_KEY) || "{}");
    dealMarksCache = v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch (e) { dealMarksCache = {}; }
  return dealMarksCache;
}
function dealMarksSave() {
  try { localStorage.setItem(DEAL_MARKS_KEY, JSON.stringify(dealMarksCache || {})); } catch (e) { /* 隐私模式等写不进时仅本次会话有效 */ }
}
/* 按 url 存 mark：{ [url]: { fav:true, claimed:true, applied:true, updatedAt } }；
   兼容旧/外部写入的字符串形态（"fav"）与数组形态（["fav","claimed"]） */
function dealMarkState(d) {
  const url = d && d.url;
  const raw = url ? dealMarksLoad()[url] : null;
  const st = { fav: false, claimed: false, applied: false };
  if (typeof raw === "string") { if (raw in st) st[raw] = true; }
  else if (Array.isArray(raw)) raw.forEach((m) => { if (m in st) st[m] = true; });
  else if (raw && typeof raw === "object") DEAL_MARK_DEFS.forEach(([m]) => { st[m] = !!raw[m]; });
  return st;
}
function dealMarkToggle(url, mark) {
  if (!url || !DEAL_MARK_DEFS.some(([m]) => m === mark)) return null;
  const marks = dealMarksLoad();
  const cur = dealMarkState({ url });
  cur[mark] = !cur[mark];
  const next = {};
  DEAL_MARK_DEFS.forEach(([m]) => { if (cur[m]) next[m] = true; });
  if (Object.keys(next).length) { next.updatedAt = Date.now(); marks[url] = next; }
  else delete marks[url];
  dealMarksSave();
  return cur;
}
function dealMarkBtns(d) {
  if (!d || !d.url) return "";
  const st = dealMarkState(d);
  return DEAL_MARK_DEFS.map(([mark, label]) =>
    '<button type="button" class="deal-mark-btn mark-' + mark + (st[mark] ? " active" : "") +
    '" data-deal-mark="' + mark + '" data-deal-url="' + esc(d.url) +
    '" aria-pressed="' + (st[mark] ? "true" : "false") + '">' +
    (st[mark] ? "✓ " : "") + label + "</button>").join("");
}
/* 卡片动作行：本地标记 + 既有「我做了」（记账本） */
function dealActions(d) {
  return '<div class="deal-actions">' + dealMarkBtns(d) + woolDidBtn(d) + "</div>";
}
document.addEventListener("click", (e) => {
  const btn = e.target.closest ? e.target.closest("[data-deal-mark]") : null;
  if (!btn) return;
  e.preventDefault(); e.stopPropagation();
  const url = btn.dataset.dealUrl, mark = btn.dataset.dealMark;
  const st = dealMarkToggle(url, mark);
  if (!st) return;
  /* 同一条可能同时出现在必薅/即将截止/全部列表/首页，全部同步状态，不整页重渲染 */
  document.querySelectorAll("[data-deal-mark]").forEach((b) => {
    if (b.dataset.dealUrl !== url || b.dataset.dealMark !== mark) return;
    const label = (DEAL_MARK_DEFS.find(([m]) => m === mark) || [])[1] || mark;
    b.classList.toggle("active", !!st[mark]);
    b.setAttribute("aria-pressed", st[mark] ? "true" : "false");
    b.textContent = (st[mark] ? "✓ " : "") + label;
  });
});
function metaText(v) {
  if (v == null || v === "") return "";
  if (Array.isArray(v)) return v.map(metaText).filter(Boolean).join(" → ");
  if (typeof v === "boolean") return v ? "是" : "否";
  if (typeof v === "object") return "";
  return String(v).trim();
}
function metaPick(obj, keys) {
  if (!obj || typeof obj !== "object") return "";
  for (const k of keys) {
    const t = metaText(obj[k]);
    if (t && !/^(原文未提|原文未明写|未明写|未提及|原文未提及)$/.test(t)) return t;
  }
  return "";
}
function dealIsJob(d) {
  if (d.jobMeta && typeof d.jobMeta === "object") return true;
  const hay = [d.source, d.category, d.platform, (d.tags || []).join("/")].join(" ");
  return /外包|接单|电鸭|悬赏任务/.test(hay);
}
function dealJobType(d) {
  const jt = d.jobType || (d.jobMeta && d.jobMeta.jobType);
  if (jt === "gig" || jt === "fulltime" || jt === "headhunter") return jt;
  if (!dealIsJob(d) && !d.publicContact) return "";
  const t = [d.title,d.summary,d.note,d.source,(d.tags||[]).join("/")].join(" ");
  if (/猎头|内推|猎聘|futuretalent/i.test(t)) return "headhunter";
  if (/兼职|外包|按单|零活|电鸭|周结|日结(?!束)|\d+\s*元\s*\/\s*(?:小时|天|条)/.test(t)) return "gig";
  if (/全职|总监|月薪|年薪|薪资|招聘/.test(t)) return "fulltime";
  return dealIsJob(d) ? "gig" : "";
}
function dealJobTypeLabel(d) {
  return { gig: "外包/兼职/按单", fulltime: "全职招聘", headhunter: "内推/猎头" }[dealJobType(d)] || "";
}
function dealApplyLabel(d){return {not_contacted:"未联系",applied:"已投递·等回执",replied:"已回执",paid:"已到账"}[d.applyStatus]||"未联系";}
function dealEmailRow(d){const t=d.applyTemplate||{};return d.publicContact.email+"（"+dealApplyLabel(d)+(d.applyNote?"·"+d.applyNote:"")+"）投递:点邮箱 "+(t.mailto||("mailto:"+d.publicContact.email))+" 主题「"+(t.subject||"投递咨询")+"」模板见接口applyTemplate";}
function dealFields(d) {
  const dm = d.dealMeta && typeof d.dealMeta === "object" ? d.dealMeta : null;
  const jm = d.jobMeta && typeof d.jobMeta === "object" ? d.jobMeta : null;
  const fm = d.freeMeta && typeof d.freeMeta === "object" ? d.freeMeta : {};
  const ic = d.instantCash && typeof d.instantCash === "object" ? d.instantCash : {};
  const profile = ic.profile && typeof ic.profile === "object" ? ic.profile : {};
  const rows = []; // [label, value, wide]
  if (dealIsJob(d)) {
    rows.push(["类型", dealJobTypeLabel(d) || "外包/兼职/按单"]);
    if (d.publicContact && d.publicContact.email)
      rows.push(["公开邮箱", dealEmailRow(d), true]);
    if (d.publicContact && d.publicContact.form)
      rows.push(["投递入口", (d.publicContact.channel || "公开表单") + "（只登记·未自动投递）", true]);
    const notePay = ((d.note || "").match(/原文报酬信号[:：]\s*([^·]+)/) || [])[1];
    const pay = metaPick(jm, ["pay", "reward", "salary", "budget", "amount", "payText", "rewardText", "报酬", "预算"]) ||
      metaText(ic.amountText) || (notePay ? notePay.trim() : "");
    rows.push(["报酬", pay || "原文未明写", true]);
    const duration = metaPick(jm, ["duration", "period", "workPeriod", "工期", "周期"]);
    if (duration) rows.push(["工期", duration]);
    else if (profile.settlementCycle && profile.settlementCycle !== "未明写")
      rows.push(["工期/结算", "工期原文未明写 · 结算：" + profile.settlementCycle]);
    else rows.push(["工期", "原文未明写"]);
    let comments = metaPick(jm, ["commentCount", "comments", "replies", "replyCount", "评论数"]);
    if (!comments && /V2EX/i.test(d.source || "") && d.hot) comments = String(d.hot);
    rows.push(["评论数", comments || "原文未明写"]);
    const competition = metaPick(jm, ["competition", "competitionHeat", "heat", "hotLevel", "竞争热度", "热度"]);
    if (competition) rows.push(["竞争热度", competition]);
    else if (!comments && d.hot) rows.push(["竞争热度", "浏览/热度 " + d.hot + "（非投递人数）"]);
    else rows.push(["竞争热度", "原文未明写（需投递竞争，不保证中选）"]);
  } else {
    if (d.publicContact && d.publicContact.email)
      rows.push(["公开邮箱", dealEmailRow(d), true]);
    const finalPrice = metaPick(dm, ["finalPrice", "paidPrice", "price", "priceText", "到手价", "实付价"]) ||
      (d.free ? "0元（免费/0元权益，门槛待核实）" : metaText(d.priceText));
    if (finalPrice) rows.push(["到手价", finalPrice]);
    const steps = metaPick(dm, ["claimSteps", "steps", "claimMethod", "howTo", "领取步骤", "参与方式"]) ||
      metaText(d.joinWay) || metaText(fm.claimMethod);
    if (steps) rows.push(["领取步骤", steps, true]);
    let deadline = metaPick(dm, ["deadline", "deadlineText", "截止", "截止时间"]);
    if (!deadline && dm && typeof dm.expiresAt === "number") deadline = expiryText(dm.expiresAt);
    if (!deadline && d.expiresAt) deadline = expiryText(d.expiresAt);
    if (!deadline && fm.deadlineText && fm.deadlineText !== "原文未提") deadline = fm.deadlineText;
    if (deadline) rows.push(["截止", deadline]);
    let realName = "";
    if (dm && typeof dm.realName === "boolean") realName = dm.realName ? "需实名" : "无需实名（原文）";
    else realName = metaPick(dm, ["realName", "needRealName", "realNameRequired", "实名"]);
    if (!realName && fm.realName && fm.realName !== "原文未提") realName = fm.realName;
    if (!realName && profile.realName && /^需/.test(profile.realName)) realName = profile.realName;
    if (realName) rows.push(["实名", realName]);
    const quota = metaPick(dm, ["quota", "limit", "stock", "名额", "限量"]) ||
      (fm.quota && fm.quota !== "原文未提" ? fm.quota : "");
    if (quota) rows.push(["名额", quota]);
    if (fm.advance && /垫资|凑单/.test(fm.advance)) rows.push(["垫资", fm.advance + "，0撸红线慎入"]);
  }
  if (!rows.length && d.note) rows.push(["备注", d.note, true]);
  if (!rows.length) return "";
  return '<div class="deal-fields">' + rows.map(([label, value, wide]) =>
    '<div class="deal-field' + (wide ? " deal-field-wide" : "") + '"><span>' + esc(label) +
    "</span><b>" + esc(value) + "</b></div>").join("") + "</div>";
}
/* 真实反馈总览：只展示 dealsData summary/sources 的真实状态，不编数；
   summary 缺失（旧缓存）时按 deals 明细现算，口径与后端 summary 一致。 */
function renderDealOverview() {
  const el = $("dealOverview");
  if (!el || !dealsData) return;
  const all = Array.isArray(dealsData.deals) ? dealsData.deals : [];
  const sm = dealsData.summary && typeof dealsData.summary === "object" ? dealsData.summary : {};
  const sources0 = Array.isArray(dealsData.sources) ? dealsData.sources : [];
  // 页面计数一律按 deals 明细现算(与后端 buildDealSummary 同口径),
  // summary 计数只作对照:两者不一致时以明细为准,页面不出现对不上的数。
  const total = all.length;
  const free = all.filter((d) => d.free).length;
  const possible = all.filter((d) => d.instantCash && d.instantCash.level === "possible").length;
  // possible 拆分与后端 buildDealSummary 同口径:只认显式 jobType/jobMeta.jobType
  // (全职含猎头),不靠标题猜;旧缓存无拆分字段时按明细现算,三类合计=possible。
  const possibleOf = (pred) => all.filter((d) =>
    d.instantCash && d.instantCash.level === "possible" &&
    pred(d.jobType || (d.jobMeta && d.jobMeta.jobType))).length;
  const possibleGig = possibleOf((jt) => jt === "gig");
  const possibleFulltime = possibleOf((jt) => jt === "fulltime" || jt === "headhunter");
  const possibleOther = possible - possibleGig - possibleFulltime;
  const confirmed = all.filter((d) => d.instantCash && d.instantCash.level === "confirmed").length;
  const sourceItems = sources0.reduce((s, x) => s + (x.count || 0), 0);
  const deduped = Math.max(0, sourceItems - total);
  const sources = sources0;
  const srcState = (s) => s.state || (s.status === "正常" ? (s.count ? "ok" : "empty") : "failed");
  const isStale = (s) => s.stale === true || s.state === "stale" || /stale|沿用缓存/.test(String(s.note || "") + String(s.status || ""));
  const failed = sources.filter((s) => srcState(s) === "failed");
  const stale = sources.filter(isStale);
  const okCount = sources.filter((s) => srcState(s) === "ok").length;
  const emptyCount = sources.filter((s) => srcState(s) === "empty").length;
  const filteredCount = sources.filter((s) => srcState(s) === "filtered").length;
  const p = (x) => String(x).padStart(2, "0");
  let updated = "更新时间未知";
  if (dealsData.updatedAt) {
    const bj = new Date(dealsData.updatedAt + 8 * 3600 * 1000);
    updated = "更新于北京时间 " + (bj.getUTCMonth() + 1) + "月" + bj.getUTCDate() + "日 " +
      p(bj.getUTCHours()) + ":" + p(bj.getUTCMinutes()) + "（" + timeAgo(dealsData.updatedAt) + "）";
  }
  const stat = (label, value, sub, cls) =>
    '<div class="deal-ov-stat' + (cls ? " " + cls : "") + '"><span>' + esc(label) + "</span><strong>" +
    esc(value) + "</strong>" + (sub ? "<small>" + esc(sub) + "</small>" : "") + "</div>";
  const names = (list) => list.map((s) => s.name || s.key || "未知源").join("、");
  el.innerHTML =
    '<div class="deal-ov-head"><strong>真实反馈总览</strong><span>全量口径，不随地区/分类筛选变化</span></div>' +
    '<div class="deal-ov-grid">' +
    stat("情报总数", total + " 条", deduped ? "各源合计 " + sourceItems + " 条·跨源去重 " + deduped + " 条" : "") +
    stat("free / 0元", free + " 条", "真0元非现金·真领条件见卡面") +
    stat("possible", possible + " 条",
      "现金线索·非即时到账·须人工核；外包/兼职/按单 " + possibleGig +
      " · 全职/猎头 " + possibleFulltime + " · 其他 " + possibleOther) +
    stat("confirmed", confirmed + " 条", "原文写明当天结算") +
    stat("现金收入", "0 元", "0元权益非收入，未到账不计", "deal-ov-cash") +
    stat("源失败", failed.length + " 个", failed.length ? names(failed) : "无失败源", failed.length ? "deal-ov-bad" : "") +
    stat("stale 源", stale.length + " 个", stale.length ? names(stale) : "无沿用缓存源", stale.length ? "deal-ov-warn" : "") +
    "</div>" +
    '<p class="deal-ov-line">' + esc(updated) + " · 源状态：" + okCount + " 正常" +
    (emptyCount ? " · " + emptyCount + " 零命中" : "") +
    (filteredCount ? " · " + filteredCount + " 已过滤不进流" : "") +
    (failed.length ? " · " + failed.length + " 失败" : "") + "（共 " + sources.length + " 源）</p>" +
    (sm.note ? '<p class="deal-ov-line">' + esc(sm.note) + "</p>" : "");
  el.hidden = false;
}
function dealBadges(d) {
  const v = dealVerify(d);
  // 现金线索徽标置于所有分支之前:电鸭等国内聚合接单源也走电商精简分支,
  // 徽标不能被精简吞掉(首页首条须一眼看出是现金线索·须人工核/投递)
  const jt = dealJobType(d);
  const cashBadge = dealCashJobRank(d) <= 1
    ? '<span class="badge cash-badge">现金线索·须人工核/投递</span>' +
      (jt ? '<span class="badge jobtype-badge">外包/兼职/按单</span>' : "")
    : (jt === "fulltime" || jt === "headhunter")
      ? '<span class="badge jobtype-badge jobtype-fulltime">' + (jt === "headhunter" ? "全职/猎头" : "全职招聘") + '</span>' : "";
  // 电商好价卡精简:卡面只留实付价+优惠方式,类型/地区/门槛/可信度收折叠
  if (dealIsEcomAgg(d)) {
    const eb = cashBadge ? [cashBadge] : [];
    if (d.free) eb.push('<span class="badge free-badge">免费 / 0元</span>');
    else if (d.priceText) eb.push('<span class="badge price">' + esc(d.priceText) + "</span>");
    if (d.discountText) eb.push('<span class="badge warn">' + esc(d.discountText) + "</span>");
    if (!d.expiresAt) eb.push('<span class="badge grey">时效未知</span>');
    if (d.promo) eb.push('<span class="badge promo-badge">疑似推广</span>');
    return eb.join("");
  }
  // 卡片精简:首屏只留类型/地区/价格门槛/状态/强信号,明细收折叠
  const b = [];
  if (cashBadge) b.push(cashBadge);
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
function dealCashJobRank(d) {
  // confirmed 0 > 外包/兼职/按单 1 > 全职/猎头 2 > 其他必薅 3 > 0元权益 4
  const lv = d.instantCash && d.instantCash.level;
  const jt = dealJobType(d);
  if (lv === "confirmed" && jt !== "fulltime" && jt !== "headhunter") return 0;
  if ((lv === "possible" || dealIsJob(d)) && jt !== "fulltime" && jt !== "headhunter") return 1;
  if (jt === "fulltime" || jt === "headhunter") return 2;
  if (d.free) return 4;
  return 3;
}
function dealMustPick(d) {
  // 今日必薅收录(P1):只有「明确奖励 + 参与方式」才进;投票/问话/周边讨论类留在普通情报
  const t = (d.title || "") + " " + (d.summary || "");
  if (/投票|你觉得|你认为|怎么看|大家觉得|选哪个|支持谁|问一下|求助|讨论/.test(t)) return false;
  const lv = d.instantCash && d.instantCash.level;
  if ((lv === "confirmed" || lv === "possible" || dealIsJob(d)) && d.joinWay) return true;
  const reward = d.free || d.priceText || d.discountText ||
    /奖励|红包|空投|返现|补贴|积分|免费|0元|券|赠|抽奖|瓜分|奖池|立减|满减|折扣|好价|秒杀|领取/.test(t);
  const join = d.joinWay || /参与|领取|注册|下载|下单|报名|做任务|签到|兑换|申请|开通|购买|抢|领/.test(t);
  return !!(reward && join);
}
function topPicks(deals, n) {
  // 今日必薅:现金接单线索优先(标需人工核投递),0元权益后排;
  // 同档官方提权排序,同一分类最多 2 条保证多样性(接单类不受分类上限挤掉)
  const picks = [], perCat = {};
  const sorted = deals.filter(dealMustPick).sort((a, b) =>
    dealCashJobRank(a) - dealCashJobRank(b) || dealSortTierTime(a, b));
  for (const d of sorted) {
    const g = dealGroup(d);
    if (dealCashJobRank(d) > 1 && (perCat[g] || 0) >= 2) continue;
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
  const staleCount = dealsData.sources.filter((s) => srcState(s) === "stale" || s.stale === true).length;
  markDataUpdated(dealsData.updatedAt);
  $("dealsStatus").textContent =
    (failSrc.length ? "部分数据源异常" : "数据源") + " " + okCount + " 正常" +
    (emptyCount ? " · " + emptyCount + " 零命中" : "") +
    (failSrc.length ? " · " + failSrc.length + " 失败" : "") +
    ((dealsData.summary?.staleItems||staleCount) ? " · stale条目 " + (dealsData.summary?.staleItems ?? staleCount) + " 条快照兜底" : "") +
    (filteredCount ? " · " + filteredCount + " 已过滤" : "") +
    " · 共 " + allDeals.length + " 条" +
    " · 更新于北京时间 " + p(upd.getUTCHours()) + ":" + p(upd.getUTCMinutes());
  $("dealsStatus").classList.remove("err");
  $("dealsMain").hidden = false;
  renderDealOverview();

  const mustPicks = topPicks(deals, 6);
  $("topDeals").innerHTML = (mustPicks.length ? "" :
    '<div class="deals-empty">当前无同时满足「明确奖励 + 参与方式」的必薅条目，普通情报见下方全部列表。</div>') +
    mustPicks.map((d) =>
    '<article class="' + dealCardClass("top-deal", d) + '">' +
    dealAuthor(d) + '<div class="deal-title"><a href="' + esc(d.url) + '" target="_blank" rel="noopener">' + esc(dealTitleText(d)) + "</a></div>" +
    '<div class="deal-meta">' + dealBadges(d) + "</div>" + dealJoinWayLine(d) + dealFields(d) + dealCountdown(d) + dealFold(d) +
    '<div class="deal-sub">' + dealSub(d) + "</div>" + dealActions(d) + "</article>"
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
    dealCountdown(d) + dealFields(d) + dealActions(d) + "</article>"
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
    '<p class="source-legend"><span class="source-ok">● 正常出条</span> <span class="source-empty">○ 零命中（源通，无新鲜活动）</span> <span class="source-filtered">◌ 已过滤不进流（游戏/币圈类不推）</span> <span class="source-stale">◐ stale 快照兜底（本轮失败沿用上轮）</span> <span class="source-bad">✕ 失败（限流/被拦/超时）</span></p>' +
    hubStatusLineHtml() +
    dealsData.sources.map((s) => {
      const st = srcState2(s);
      const right = st === "filtered"
        ? '<span class="source-filtered">◌ 已过滤不进流' + (s.note ? "（" + esc(s.note) + "）" : "") + "</span>"
        : st === "ok"
        ? '<span class="source-ok">● 正常 · ' + s.count + " 条" + (s.note ? "（" + esc(s.note) + "）" : "") + "</span>"
        : st === "empty"
        ? '<span class="source-empty">○ 零命中 · 源通但无新鲜活动' + (s.note ? "（" + esc(s.note) + "）" : "") + "</span>"
        : st === "stale" || s.stale === true
        ? '<span class="source-stale">◐ stale 快照兜底 · ' + (s.count || 0) + " 条" + (s.note ? "（" + esc(s.note) + "）" : "") + "</span>" +
          '<button type="button" class="source-retry" data-retry-source="' + esc(s.key || "") + '">重试</button>'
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
      howEl.hidden = false;
      howEl.textContent = "外包/兼职优先 · 全职/猎头后排 · 公开邮箱只登记未投递";
    }
    $("homeDealsList").innerHTML = home.map((d) =>
      '<article class="' + dealCardClass("top-deal", d) + '">' +
      dealAuthor(d) + '<div class="deal-title"><a href="' + esc(d.url) + '" target="_blank" rel="noopener">' + esc(dealTitleText(d)) + "</a></div>" +
      '<div class="deal-meta">' + dealBadges(d) + "</div>" + dealFields(d) + dealCountdown(d) + dealFold(d) +
      '<div class="deal-sub">' + dealSub(d) + "</div>" + dealActions(d) + "</article>"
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
    '<div class="deal-meta">' + dealBadges(d) + "</div>" + dealJoinWayLine(d) + dealFields(d) + dealCountdown(d) + dealFold(d) +
    '<div class="deal-sub">' + dealSub(d) + "</div>" + dealActions(d) + "</div>" +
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
function radarGradeDog(p, opts) {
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
  // FCR复核(与后端一致):GT单源新池<1h未跨源复核、市值/流动性>100x异常,不得进A/B
  const mcap = p.marketCap != null ? p.marketCap : (p.fdv != null ? p.fdv : null);
  const anomaly = mcap != null && liq > 0 && mcap / liq > 100;
  const unverified = !!(opts && opts.gtNewPool) && (ageMs == null || ageMs < 3600000);
  // RUSHPAD -100%复盘(2026-12-28):价归零/短时崩盘(疑似撤池流动性骤降)/
  // 池龄<10分钟/卖单洪流一律降C只记录;只加严过滤,不降A/B硬门槛。
  const changeM5 = p.priceChange && typeof p.priceChange.m5 === "number" ? p.priceChange.m5 : null;
  const priceZero = p.priceUsd != null && !(Number(p.priceUsd) > 0);
  const crash = priceZero || (changeM5 != null && changeM5 <= -50) ||
    (changeH1 != null && changeH1 <= -70);
  const tooNew = ageMs != null && ageMs < 600000;
  const sellFlood = txH1.sells >= 30 && txH1.sells >= txH1.buys * 3 &&
    changeH1 != null && changeH1 < 0;
  const drawdownRisk = changeH1 != null && changeH1 <= -50 && !crash;
  const trueRug = crash || sellFlood;
  const rugRisk = trueRug;
  const newPoolWatch = tooNew && !trueRug && !drawdownRisk;
  const recheckAt = newPoolWatch && p.pairCreatedAt ? p.pairCreatedAt + 600000 : null;
  const rugLabel = priceZero ? "价归零" : crash ? "短时崩盘·疑似撤池/流动性骤降"
    : sellFlood ? "卖单洪流" : drawdownRisk ? "1h大跌≤-50%·回撤风险"
    : newPoolWatch ? "池龄<10分钟·新池观察" : null;
  const reasons = [];
  let grade;
  const bRelaxed = thin && !trueRug && !drawdownRisk && !tooNew && !chase &&
    !anomaly && !unverified && liq != null &&
    ((liq >= 20000 && volH1 >= 10000) || (liq >= 30000 && volH1 >= 5000)) &&
    txH1.buys >= txH1.sells * 0.5;
  if (newPoolWatch) {
    grade = "C";
    reasons.push("新池观察（池龄<10分钟）：不判崩盘/撤池，进10分钟复核队列，复核时刻 " +
      new Date(recheckAt).toISOString() + " 后按当时流动性/量/涨跌自动重评，只记录不进 A/B");
  } else if (drawdownRisk && !rugRisk) {
    grade = "C";
    reasons.push("短时大跌·回撤风险（1h " + changeH1.toFixed(0) + "%）：流动性/量达标也不进 A/B，待回撤企稳复核，不预测反弹");
  } else if (bRelaxed) {
    grade = "B";
    reasons.push("B观察（跨源放宽口径：流动性 $" + Math.round(liq) + " / 1h量 $" + Math.round(volH1) +
      "，无真撤池/卖单洪流/追高，池龄≥10分钟；标准门为流动性≥$30k且1h量≥$10k）");
  } else if (rugRisk) {
    grade = "C";
    reasons.push("崩盘/撤池风险（" + rugLabel + "）：只记录不进 A/B，待价格/流动性/池龄复核稳定后再评，不预测反弹");
  } else if (thin) {
    grade = "C";
    reasons.push(thinLabel + "（流动性 " + (liq == null ? "待接入" : fmtMoney(liq)) +
      (liqLow ? "，未达 $30k" : "，已达 $30k") + " / 1h量 " + fmtMoney(volH1) +
      (volLow ? "，未达 $10k" : "，已达 $10k") + "），只记录不进 A/B 推荐位");
  } else if (anomaly || unverified) {
    grade = "C";
    reasons.push((anomaly ? "数据异常·市值/流动性>100x（" + Math.round(mcap / liq) + "x）" : "单源新池未跨源复核") +
      "：待 DexScreener 同代币主池复核后才可进 A/B，只记录");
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
  // 观察池接近达标（与后端 gradeSignal 同口径，不降硬门槛、等级不变）：
  // B 硬门=流动性≥$30k/1h量≥$10k/不追高/跨源复核；无高危是 A 门不计 B 差项。
  const gates = [
    { key: "liquidity", ok: !liqLow, label: "流动性≥$30k", current: liq, threshold: 30000 },
    { key: "volume", ok: !volLow, label: "1h量≥$10k", current: volH1, threshold: 10000 },
    { key: "noChase", ok: !chase, label: "不追高" },
    { key: "noRug", ok: !trueRug && !drawdownRisk && !newPoolWatch, label: newPoolWatch ? "新池观察·待10分钟复核" : "无真崩盘/撤池/卖单洪流/1h大跌" },
    { key: "noHighRisk", ok: !highRisk, label: "无高危（流动性≥$100k且池龄≥1h）" },
    { key: "crossSource", ok: !anomaly && !unverified,
      label: anomaly && opts && opts.crossVerified ? "市值/流动性>100x需人工复核（已Dex主池复核）"
        : anomaly ? "跨源复核（数据异常·市值/流动性>100x）" : "跨源复核（Dex主池）" },
  ];
  const missing = gates.filter((x) => !x.ok);
  const bMissing = missing.filter((x) => x.key !== "noHighRisk");
  const near = grade === "C" && (newPoolWatch ? bMissing.length <= 2 : bMissing.length === 1) &&
    (bMissing[0].key === "liquidity" ? liq != null && liq >= 15000
      : bMissing[0].key === "volume" ? volH1 >= 5000 : true);
  const nearLabel = !near ? null : "观察池·接近达标 差" + (
    bMissing[0].key === "liquidity" ? "流动性（" + fmtMoney(liq) + "/$30k）"
    : bMissing[0].key === "volume" ? "1h量（" + fmtMoney(volH1) + "/$10k）"
    : bMissing[0].key === "noChase" ? "不追高（等急涨窗口过去再复核）"
    : newPoolWatch ? "10分钟复核（复核时刻后自动重评）"
    : bMissing[0].key === "noRug" ? "无真崩盘/撤池/大跌（等价格/流动性稳定再复核）"
    : anomaly && opts && opts.crossVerified ? "市值/流动性>100x需人工复核（已Dex主池复核）"
    : anomaly ? "跨源复核（数据异常·市值/流动性>100x，待Dex主池值）" : "跨源复核（待Dex主池值）");
  const watch = { gates, missing: missing.map((x) => x.label),
    bMissing: bMissing.map((x) => x.key), near, nearLabel };
  const primaryReason = newPoolWatch ? "新池观察·待10分钟复核" : rugRisk ? "崩盘/撤池风险"
    : drawdownRisk ? "短时大跌·回撤风险" : bRelaxed ? "B观察·跨源放宽" : thin ? thinLabel : anomaly ? "数据异常·待复核"
    : unverified ? "单源新池未跨源复核" : chase ? "追高" : grade === "A" ? "A达标" : "B观察";
  const metricsMasked = !!(opts && opts.gtNewPool) && (anomaly || unverified);
  return { grade, risk, reasons, liq, volH1, ageMs, chase, thin, thinLabel, liqLow, volLow,
    anomaly, unverified, highRisk, watch, primaryReason, metricsMasked,
    rugRisk, trueRug, crash, tooNew, sellFlood, rugLabel, newPoolWatch, recheckAt,
    drawdownRisk, bRelaxed };
}
/* 漏斗审计（与后端 dogsFunnel 同口径）：raw→independent→returned；
   primaryReasons 互斥合计=independent，interceptions 可重叠分开计。 */
function radarDogsFunnel(signals, rawCount, returnedCount) {
  const fresh = (signals || []).filter((x) => !x.stale);
  const grades = { A: 0, B: 0, C: 0 };
  const primaryReasons = {};
  const interceptions = { liquidityLow: 0, liquidityMissing: 0, volumeLow: 0,
    thinDoubleLow: 0, chase: 0, rugRisk: 0, trueRug: 0, newPoolWatch: 0, drawdownRisk: 0,
    bRelaxed: 0, anomalyOrUnverified: 0, metricsMasked: 0,
    promoted: 0, highRisk: 0 };
  let nearWatch = 0, blockedFromAB = 0;
  fresh.forEach((x) => {
    if (grades[x.grade] != null) grades[x.grade]++;
    const pr = x.primaryReason || (x.thinLabel || (x.chase ? "追高" : x.grade === "A" ? "A达标" : "B观察"));
    primaryReasons[pr] = (primaryReasons[pr] || 0) + 1;
    if (x.liquidityUsd == null && !x.metricsMasked) interceptions.liquidityMissing++;
    if (x.liqLow || x.thinLabel === "流动性不足" || x.thinLabel === "薄池双低") interceptions.liquidityLow++;
    if (x.volLow || x.thinLabel === "成交量不足·防假流动性" || x.thinLabel === "薄池双低") interceptions.volumeLow++;
    if (x.thinLabel === "薄池双低") interceptions.thinDoubleLow++;
    if (x.chase) interceptions.chase++;
    if (x.rugRisk || x.primaryReason === "崩盘/撤池风险") interceptions.rugRisk++;
    if (x.trueRug || x.rugRisk) interceptions.trueRug++;
    if (x.newPoolWatch || x.primaryReason === "新池观察·待10分钟复核") interceptions.newPoolWatch++;
    if (x.drawdownRisk) interceptions.drawdownRisk++;
    if (x.bRelaxed) interceptions.bRelaxed++;
    if (x.anomaly || x.unverified) interceptions.anomalyOrUnverified++;
    if (x.metricsMasked) interceptions.metricsMasked++;
    if (x.promoted) interceptions.promoted++;
    if (x.risk === "高危") interceptions.highRisk++;
    if (x.watch && x.watch.near && !x.promoted) nearWatch++;
    if (x.grade === "C" || x.promoted) blockedFromAB++;
  });
  return { raw: rawCount != null ? rawCount : null, independent: fresh.length,
    returned: returnedCount != null ? returnedCount : (signals || []).length,
    stale: (signals || []).length - fresh.length, grades, primaryReasons,
    interceptions, nearWatch, blockedFromAB,
    note: "primaryReasons互斥合计=independent；interceptions可重叠。接近达标只标注差哪条，不降A/B硬门槛、等级不变。" };
}
/* GT 单池未跨源复核/数据异常：大数隐藏标待复核，不拿池内口径冒充主池值；
   查到 Dex 主池则整卡换主池值（GT 段跨源复核）。 */
function radarMaskUnverifiedMetrics(signal) {
  signal.metricsMasked = true;
  signal.metricsNote = "单池大数待复核·已隐藏（GT池内口径不可复核，待DexScreener同代币主池值）";
  signal.priceUsd = null; signal.liquidityUsd = null; signal.marketCap = null;
  signal.volumeH1 = null; signal.volumeH24 = null;
  signal.changeH1 = null; signal.changeH24 = null; signal.changeM5 = null;
  signal.buysH1 = null; signal.sellsH1 = null; signal.buysH24 = null; signal.sellsH24 = null;
  return signal;
}
/* Dex 主池信号构造（直连队列与 GT 跨源复核共用） */
function radarDexDogSignal(chain, p, meta, fetchedAt, extraSources, opts) {
  const g = radarGradeDog(p, opts);
  const sources = Array.from((meta && meta.sources) || []).concat(extraSources || []);
  const socials = [];
  ((p.info && p.info.websites) || []).forEach((w) => socials.push(["官网", w.url || w]));
  ((p.info && p.info.socials) || []).forEach((x) => socials.push(
    [x.type === "twitter" ? "X" : x.type === "telegram" ? "Telegram" : x.type, x.url]));
  ((meta && meta.links) || []).forEach((l) => socials.push(
    [l.type === "twitter" ? "X" : l.type === "telegram" ? "Telegram" : l.type === "website" ? "官网" : l.type, l.url]));
  return {
    chain, address: p.baseToken.address,
    symbol: p.baseToken.symbol || "?", name: p.baseToken.name || "",
    icon: (p.info && p.info.imageUrl) || (meta && meta.icon) || null, socials,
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
    chase: g.chase, rugRisk: g.rugRisk, trueRug: g.trueRug, rugLabel: g.rugLabel,
    newPoolWatch: g.newPoolWatch, recheckAt: g.recheckAt, drawdownRisk: g.drawdownRisk, bRelaxed: g.bRelaxed, thinPool: g.thin, thinLabel: g.thinLabel, fetchedAt, stale: false,
    liqLow: g.liqLow, volLow: g.volLow, anomaly: g.anomaly, unverified: g.unverified,
    watch: g.watch, primaryReason: g.primaryReason, metricsMasked: false,
    promoted: sources.some((x) => /Boost/.test(x)),
    sources, grade: g.grade, risk: g.risk, reasons: g.reasons,
  };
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
/* A/B 结果跟踪同步：只把本轮 A/B 候选 chain/address/grade 声明 POST 给
   /api/radar-dogs-outcomes，服务端用 Dex 主池价复核硬门槛后记触发价并回写
   1/6/24h 采样最大涨/回撤（Supabase快照为主、kvdb兜底）；客户端价格不采信。
   节流 5 分钟（A/B 候选集变化立即同步）；快照 stale/降级明示，失败标待接入不编命中率。 */
let radarOutcomeSyncing = false, radarOutcomeLastSyncAt = 0, radarOutcomeLastKeys = "";
async function radarSyncDogOutcomes() {
  if (radarOutcomeSyncing || !radarDogs || !radarDogs.ok) return;
  const claimed = (radarDogs.signals || [])
    .filter((x) => !x.stale && !x.promoted && !x.metricsMasked &&
      (x.grade === "A" || x.grade === "B"))
    .map((x) => ({ chain: x.chain, address: x.address, grade: x.grade }));
  const keys = claimed.map((x) => x.chain + ":" + x.address + ":" + x.grade).sort().join(",");
  if (keys === radarOutcomeLastKeys && Date.now() - radarOutcomeLastSyncAt < 5 * 60000) return;
  radarOutcomeSyncing = true;
  try {
    const r = await fetchTimeout("/api/radar-dogs-outcomes", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ signals: claimed.slice(0, 40) }),
    }, 12000);
    const d = await r.json().catch(() => null);
    radarOutcomeLastSyncAt = Date.now(); radarOutcomeLastKeys = keys;
    if (!d) return;
    radarDogs.outcomes = { ok: !!d.ok, added: d.added || 0, error: d.error || null,
      source: d.source || null, stale: !!d.stale, degraded: !!d.degraded,
      savedAt: d.savedAt || null, cachedAt: d.cachedAt || null,
      snapshotAgeSec: d.snapshotAgeSec ?? null, summary: d.summary || null };
    if (d.summary) {
      const recByKey = {};
      (d.summary.recent || []).forEach((rec) => { recByKey[rec.key] = rec; });
      (radarDogs.signals || []).forEach((x) => {
        const k = x.chain + ":" + (x.chain === "solana" ? x.address : String(x.address).toLowerCase());
        if (recByKey[k]) x.outcome = recByKey[k];
      });
    }
    if (radarTab === "dogs") radarRender();
  } catch (e) {
    radarDogs.outcomes = { ok: false, error: String(e && e.message || e), summary: null };
  } finally { radarOutcomeSyncing = false; }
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
      if (s.watch) { s.watch.near = false; s.watch.nearLabel = null;
        if (!s.watch.missing.includes("安全检查硬伤")) s.watch.missing.push("安全检查硬伤"); }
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
      signals.push(radarDexDogSignal(chain, p,
        byChain[chain].get(addr) || { sources: new Set(), icon: null, links: [] }, fetchedAt));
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
      const gtCandidates = [];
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
          marketCap: num(a.market_cap_usd) != null ? num(a.market_cap_usd) : num(a.fdv_usd),
        };
        const g = radarGradeDog(fakePair, { gtNewPool: true });
        gtCandidates.push({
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
          chase: g.chase, rugRisk: g.rugRisk, trueRug: g.trueRug, rugLabel: g.rugLabel,
    newPoolWatch: g.newPoolWatch, recheckAt: g.recheckAt, drawdownRisk: g.drawdownRisk, bRelaxed: g.bRelaxed, thinPool: g.thin, thinLabel: g.thinLabel, fetchedAt, stale: false,
          liqLow: g.liqLow, volLow: g.volLow, anomaly: g.anomaly, unverified: g.unverified,
          watch: g.watch, primaryReason: g.primaryReason, metricsMasked: g.metricsMasked,
          promoted: false,
          sources: ["GeckoTerminal new_pools 新池流"], grade: g.grade, risk: g.risk, reasons: g.reasons,
        });
      });
      // 跨源复核：未复核/异常候选查 Dex 同代币主池，查到整卡换主池值重分级
      // （FCR 大数不上屏）；查不到/源失败隐藏大数标待复核，等级保持 C。
      const needCheck = gtCandidates.filter((x) => x.metricsMasked);
      if (needCheck.length) {
        const dexBest = new Map();
        for (let i = 0; i < needCheck.length; i += 15) {
          const batch = needCheck.slice(i, i + 15).map((x) => x.address);
          const rr = await radarFetchJsonStatus(
            "https://api.dexscreener.com/tokens/v1/" + chain + "/" + batch.join(","), 1);
          sourcesStatus.push({ source: "DexScreener 主池复核·" + chain, ok: rr.ok,
            status: rr.status, count: rr.ok && Array.isArray(rr.data) ? rr.data.length : 0,
            error: rr.error, fetchedAt });
          if (!rr.ok) continue;
          (Array.isArray(rr.data) ? rr.data : []).forEach((pair) => {
            if (!pair.baseToken || !pair.baseToken.address) return;
            const cur = dexBest.get(pair.baseToken.address);
            const liq = (pair.liquidity && pair.liquidity.usd) || 0;
            if (!cur || liq > ((cur.liquidity && cur.liquidity.usd) || 0))
              dexBest.set(pair.baseToken.address, pair);
          });
        }
        for (let i = 0; i < gtCandidates.length; i++) {
          const cand = gtCandidates[i];
          if (!cand.metricsMasked) continue;
          const pair = dexBest.get(cand.address);
          if (pair) {
            const replaced = radarDexDogSignal(chain, pair,
              { sources: new Set(["GeckoTerminal new_pools 新池流"]), icon: cand.icon, links: [] },
              fetchedAt, ["DexScreener 主池复核"], { crossVerified: true });
            replaced.fromNewPools = true; replaced.crossVerified = true;
            gtCandidates[i] = replaced;
          } else radarMaskUnverifiedMetrics(cand);
        }
      }
      gtCandidates.forEach((cand) => signals.push(cand));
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
  const deduped = radarAnnotateDogs(signals, fetchedAt);
  radarSaveDogsPrev(deduped, fetchedAt); // 截断前全量落快照，靠后链不被 slice 截掉兜底源
  const outSignals = deduped.slice(0, 80);
  chainStatus.forEach((cs) => { cs.count = outSignals.filter((x) => x.chain === cs.chain).length; });
  const rawCount = profiles.length + boosts.length + gtRawCount;
  return { ok: true, source: "DexScreener 公开 API + GeckoTerminal new_pools（SOL/BSC/Base/ETH，浏览器直连）",
    fetchedAt, sourcesStatus, chainStatus, stale: false,
    note: "流动性不足（<$30k）/成交量不足·防假流动性（1h量<$10k）/双低才标薄池双低，与追高（24h≥+200% 或池龄<1h 且 1h≥+50%）降 C 只记录、不进首屏 A/B；A 须无高危标签。DexScreener Boost 为付费推广，卡面明示、排序降权、不作背书。单源最高 A，S 需独立来源共振。聪明钱/KOL 无免费源待接入，不编条目。状态分档：内盘进度<50% 新池 / 50–99% 临近上线 / 100% 已上线 DEX（GT graduation_percentage）；无进度按池龄/流动性近似并标注。观察池接近达标只标差哪条（流动性≥$30k/1h量≥$10k/不追高/无高危/跨源复核），不降硬门槛；GT单池未复核大数隐藏标待复核或换Dex主池值。A/B结果跟踪记触发价与1/6/24h采样最大涨/回撤（kvdb回写）。",
    rawCount, signals: outSignals,
    funnel: radarDogsFunnel(deduped, rawCount, outSignals.length),
    independentCount: deduped.filter((s) => !s.stale).length,
    staleCount: deduped.filter((s) => s.stale).length };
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
  radarSyncFirstSeen(); radarSyncDogOutcomes();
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
  if (s.metricsMasked) seeParts.push("单池大数待复核·已隐藏（待Dex主池值）");
  else {
    seeParts.push(s.volumeH1 != null && s.volumeH1 > 0 ? "1h量 " + fmtMoney(s.volumeH1) : "1h量 待接入");
    seeParts.push(buyPct != null ? "买单占 " + buyPct + "%" : "买卖比 待接入");
    seeParts.push(s.liquidityUsd != null ? "流动性 " + fmtMoney(s.liquidityUsd) : "流动性 待接入");
  }
  if (s.watch && s.watch.near && !s.promoted) seeParts.push(s.watch.nearLabel);
  const naturalSources = (s.sources || []).filter((x) => !/Boost/.test(x));
  if (naturalSources.length >= 2) seeParts.push("多源共振 " + naturalSources.length + " 源（不含推广位）");
  let risk;
  if (s.metricsMasked) risk = "单源新池未跨源复核/数据异常，池内大数已隐藏，只记录待Dex主池复核";
  else if (sec && !sec.loading && sec.status === "hard") risk = "安全硬伤：" + (sec.hard[0] || "未过") + "，已降 C";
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
  if (s.metricsMasked)
    basis = "单池大数待复核·已隐藏：GT池内流动性/市值口径不可复核，待DexScreener同代币主池复核（流动性≥$30k/1h量≥$10k/不追高）后才可进A/B → C只记录";
  else if (liq == null || liq < 30000 || (vol || 0) < 10000) {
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
    (s.watch ? "<div><span>观察池差哪条</span><div>" +
      (s.watch.missing.length ? "差：" + escHtml(s.watch.missing.join(" · ")) : "五门全过（流动性≥$30k/1h量≥$10k/不追高/无高危/跨源复核）") +
      (s.watch.near && !s.promoted ? "；" + escHtml(s.watch.nearLabel) + "（不降硬门槛、等级不变）" : "") +
      "</div></div>" : "") +
    (s.outcome ? "<div><span>结果跟踪</span><div>触发 " + escHtml(s.outcome.grade) +
      " 级 · 触发价 " + fmtPrice(s.outcome.triggerPrice) + " · 北京时间 " + bjDateTime(s.outcome.triggeredAt) +
      [["h1", "1h"], ["h6", "6h"], ["h24", "24h"]].map(([k, label]) => {
        const h = s.outcome.horizons[k];
        return " · " + label + " 最大涨 " + fmtPct(h.maxGainPct, 1) + "/回撤 " +
          fmtPct(h.maxDrawdownPct, 1) + (h.complete ? "（已到期）" : "（进行中）");
      }).join("") + "。采样口径，非逐笔极值。</div></div>" : "") +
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
    '<div class="dog-subrow"><span>' + (s.metricsMasked ? "流动性/量 待复核（大数已隐藏）"
      : (s.pairCreatedAt && Date.now() - s.pairCreatedAt < 3600e3 ? "量·开盘至今（单池）" : "1h量（单池）") + " " + fmtMoney(s.volumeH1) + " · 流动性 " + fmtMoney(s.liquidityUsd)) + "</span>" + (holders.n != null ? "<span>" + escHtml(holders.text) + "</span>" : "") +
    "<span>单池价 " + fmtPrice(s.priceUsd) + radarChangeRows(s).map((r) => ' · <span class="dog-chg">' + r[0] + " " + chg(r[1]) + "</span>").join("") +
    " · 价源 " + escHtml((s.priceSource || "待接入").replace("（pairAddress）", "")) +
    " · 抓取 " + radarHm(Date.parse(s.fetchedAt || "")) + "</span></div>" +
    '<div class="dog-pills">' +
    (s.promoted ? '<span class="badge promo-badge dog-promo-badge">付费推广</span>' : "") +
    '<span class="risk-chip' + riskCls + '">' + s.risk + "风险</span>" +
    '<span class="sig-chip stage-' + st.stage + '">' + st.label +
      (st.grad != null ? " " + st.grad.toFixed(0) + "%" : st.approx ? "（近似）" : "") + "</span>" +
    (s.chase ? '<span class="sig-chip bad">追高风险·短期急涨</span>' : "") +
    (s.metricsMasked ? '<span class="sig-chip bad">单池大数待复核·已隐藏</span>' : "") +
    (s.watch && s.watch.near && !s.promoted && !s.stale
      ? '<span class="sig-chip ok">' + escHtml(s.watch.nearLabel) + "</span>" : "") +
    (s.outcome ? '<span class="sig-chip">结果跟踪 触发价 ' + fmtPrice(s.outcome.triggerPrice) +
      " · 1h最大涨 " + fmtPct(s.outcome.horizons.h1.maxGainPct, 1) +
      "/回撤 " + fmtPct(s.outcome.horizons.h1.maxDrawdownPct, 1) + "</span>" : "") +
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
  // 漏斗审计：raw→independent→returned + 等级/主拦截原因/拦截计数（可重叠）
  const funnel = radarDogs.funnel || radarDogsFunnel(sigAll, radarDogs.rawCount, sigAll.length);
  const prText = Object.entries(funnel.primaryReasons || {})
    .sort((a, b) => b[1] - a[1]).map(([k, v]) => k + " " + v).join(" · ");
  const ic = funnel.interceptions || {};
  html += '<p class="source-line">漏斗：原始 ' + (funnel.raw != null ? funnel.raw : "待接入") +
    " → 独立 " + funnel.independent + " → 返回 " + funnel.returned +
    "（A " + funnel.grades.A + " / B " + funnel.grades.B + " / C " + funnel.grades.C +
    "，接近达标观察 " + funnel.nearWatch + "，拦在 A/B 外 " + funnel.blockedFromAB + "）" +
    (prText ? "<br>主拦截原因（互斥）： " + escHtml(prText) : "") +
    "<br>拦截计数（可重叠）：流动性不足 " + (ic.liquidityLow || 0) +
    "（其中待接入 " + (ic.liquidityMissing || 0) + "）· 1h量不足 " + (ic.volumeLow || 0) +
    " · 薄池双低 " + (ic.thinDoubleLow || 0) + " · 追高 " + (ic.chase || 0) +
    " · 未跨源复核/异常 " + (ic.anomalyOrUnverified || 0) +
    "（大数已隐藏 " + (ic.metricsMasked || 0) + "）· 推广 " + (ic.promoted || 0) +
    " · 高危 " + (ic.highRisk || 0) + "。</p>";
  // A/B 结果跟踪汇总：只统计已到期窗口，未到期不进命中率分母
  const oc = radarDogs.outcomes;
  if (!oc) html += '<p class="source-line">A/B 结果跟踪：同步中（触发价/1·6·24h 最大涨回撤 Supabase快照回写）…</p>';
  else if (!oc.summary)
    html += '<p class="source-line">A/B 结果跟踪待接入（' + escHtml(oc.error || "快照存储不可达") + "），不编命中率。</p>";
  else {
    const sm = oc.summary, hz = sm.horizons || {};
    const hzText = [["h1", "1h"], ["h6", "6h"], ["h24", "24h"]].map(([k, label]) => {
      const h = hz[k] || {};
      return label + " 已到期 " + (h.complete || 0) + " · 曾达+20% " + (h.hit20 || 0) +
        (h.hit20Rate != null ? "（" + Math.round(h.hit20Rate * 100) + "%）" : "") +
        " · 曾跌-20% " + (h.drawdown20 || 0) +
        (h.medianMaxGainPct != null ? " · 中位最大涨 " + fmtPct(h.medianMaxGainPct, 1) +
          "/回撤 " + fmtPct(h.medianMaxDrawdownPct, 1) : "");
    }).join("；");
    // 快照新鲜度明示：stale/降级/落库失败(!ok)不冒充实时结算
    const ocSavedMs = Date.parse(oc.savedAt || oc.cachedAt || "");
    const ocStale = oc.stale || oc.degraded || !oc.ok;
    const ocAgeMin = oc.snapshotAgeSec != null ? Math.round(oc.snapshotAgeSec / 60)
      : (ocSavedMs ? Math.max(0, Math.round((Date.now() - ocSavedMs) / 60000)) : null);
    const ocMeta = (ocStale ? "⚠ stale快照" : "快照") +
      (ocSavedMs ? "·保存于北京时间 " + bjDateTime(ocSavedMs) : "") +
      (ocAgeMin != null ? "（约" + ocAgeMin + "分钟前）" : "") +
      (oc.source ? "·源 " + escHtml(oc.source) : "") +
      (ocStale && oc.error ? "·" + escHtml(oc.error) : "") +
      (ocStale ? "，非实时结算" : "");
    const pl = sm.paperLedger || null;
    const plText = pl ? "模拟账本（每笔" + (pl.stakeUsd ?? 10) + "U·往返成本" +
      (pl.costPct ?? 2) + "%假设）：已结算 " + (pl.settled || 0) + " 笔" +
      (pl.settledWinRate != null ? "·胜率" + Math.round(pl.settledWinRate * 100) + "%" : "") +
      "·已实现 " + (pl.settledPnlUsd ?? 0) + "U，未到期盯市 " + (pl.open || 0) +
      " 笔·盯市合计 " + (pl.markToMarketPnlUsd ?? 0) + "U（样本<100不谈策略正收益）。严格门槛：B 暂不加仓/只观察，等 A 或新样本。" +
      ((pl.recentTrades || []).filter((t) => t.stoppedOut).length
        ? "止损复盘：" + (pl.recentTrades || []).filter((t) => t.stoppedOut)
          .map((t) => t.symbol + "(" + ({ liquidity_zero_rug: "流动性归零·疑似撤池/rug", price_zero: "价归零", liquidity_crash: "流动性骤降", drawdown_20: "回撤-20%" }[t.stopReason] || "回撤-20%") +
            "·原始" + t.rawExitPct + "%·按-20%止损假设成交,撤池跳空实际可能亏满)").join("、") + "。" : "") : "";
    html += '<p class="source-line">A/B 结果跟踪（' + ocMeta + "）：自然已触发 " + sm.triggered +
      "（A " + ((sm.byGrade || {}).A || {}).triggered + " / B " + ((sm.byGrade || {}).B || {}).triggered +
      "，未到期 " + sm.open + "；付费推广单列 " + (sm.promotedTriggered || 0) +
      " 不计自然 A/B）。" + hzText + "。" + plText +
      "采样口径（≥5分钟轮次、Dex主池价），非逐笔极值、非收益承诺。</p>";
  }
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
    "漏斗审计在数据源折叠内：原始→独立→返回、A/B/C、主拦截原因（互斥）与拦截计数（可重叠，如追高+薄池双计）。" +
    "观察池接近达标：C 级只差一条 B 硬门（流动性≥$30k/1h量≥$10k/不追高/跨源复核）且量/流动性已达阈值 50% 时标差哪条，无高危为 A 门一并列出；只标注不降门槛、等级不变。" +
    "GT 单池未跨源复核/市值流动性异常：先查 Dex 同代币主池，查到整卡换主池值，查不到大数隐藏标待复核。" +
    "A/B 结果跟踪：首次 A/B（Dex 主池价源、非推广）记触发价，1/6/24h 窗口采样（≥5 分钟轮次）最大涨/回撤回写 kvdb，命中率只算已到期窗口（曾达+20%），采样口径非逐笔极值、非收益承诺。" +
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
  html += '<h2 class="radar-sec-title">打新窗口 · Alpha 空投 / 钱包 TGE<small>近 30 天事件 · 状态推算 · 原文链接</small></h2>' + radarAlphaCardsHtml();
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
  else {
    const card=(it)=>'<div class="sig-card"><div class="sig-head"><span class="risk-chip mid">'+escHtml(it.lineLabel||it.line||"打新")+"</span>"+
    '<span class="sig-chip'+(it.zone==="expired"?"":" ok")+'">'+escHtml(it.statusLabel||it.zoneLabel||"状态待核实")+"</span>"+
    '<span class="sig-sub">'+escHtml(it.catalog||it.source||"")+" · "+escHtml(it.calendarDate||"")+"</span></div>"+
    '<p class="sig-title-line">'+escHtml(it.title)+"</p>"+
    '<div class="sig-nums"><div><span>积分门槛</span><strong>'+(it.pointsThreshold==null?"待核实":escHtml(String(it.pointsThreshold))+" 分")+"</strong></div>"+
    '<div><span>确认扣分</span><strong>'+(it.pointsCost==null?"待核实":escHtml(String(it.pointsCost))+" 分")+"</strong></div>"+
    '<div><span>数量</span><strong>'+escHtml(it.amount||"待核实")+"</strong></div>"+
    '<div><span>预估价值</span><strong>'+(it.estimatedValue==null?"待核实":escHtml(String(it.estimatedValue)))+"</strong></div></div>"+
    '<div class="sig-actions">'+((it.announcementUrl||it.link)?'<a class="radar-trade-link" href="'+escHtml(it.announcementUrl||it.link)+'" target="_blank" rel="noopener">原文 →</a>':"")+
    radarLibSaveBtn(it.title,it.lineLabel||"打新",it.announcementUrl||it.link||"")+"</div></div>";
    const part=radarLaunch.participableItems||radarLaunch.items.filter(i=>i.zone==="participable");
    const info=radarLaunch.listedInfoItems||radarLaunch.items.filter(i=>i.zone==="listed_info");
    const exp=radarLaunch.expiredItems||radarLaunch.items.filter(i=>i.zone==="expired");
    html+='<h3 class="radar-sec-title" style="font-size:15px">可参与/即将开始<small>'+part.length+' 条</small></h3>'+(part.length?part.map(card).join(""):'<div class="radar-empty">可参与区暂无条目（市场空窗或源未覆盖），不编项目。</div>');
    html+='<h3 class="radar-sec-title" style="font-size:15px">已上线·仅资讯<small>'+info.length+' 条 · 不算机会</small></h3>'+(info.length?info.map(card).join(""):'<div class="radar-empty">资讯区暂无条目。</div>');
    html+='<h3 class="radar-sec-title" style="font-size:15px">已过期·不可参与<small>'+exp.length+' 条 · 日历留痕</small></h3>'+(exp.length?exp.map(card).join(""):'<div class="radar-empty">过期区暂无条目。</div>');
  }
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
let radarQqLaunch = null; // QQ邮箱打新/预售/launchpad 线索（口令解锁，与羊毛页同 token）
let radarQqLaunchLoading = false;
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

/* QQ邮箱打新线索整合：只取打新/预售/launchpad 相关，口令解锁（与羊毛页同 token，
   不公开泄漏邮箱内容）；保留来源/时间/原始链接+「邮箱订阅·待核实」，去重后展示。
   邮箱是二手线索：一律待一手核实，付费预售只记录，符合底线才派下属。 */
const QQ_LAUNCH_RE = /打新|预售|presale|pre-sale|launchpad|launch|mint|铸造|铭文|空投|airdrop|\btge\b|\bido\b|\bieo\b|申购|认购|agent\s*id|agentic|birc|jagent|羊羊得亿/i;
const QQ_LAUNCH_EXCLUDE_RE = /no new .*signals|暂无新|无新信号/i;
function radarQqLaunchFilter(items) {
  const seen = new Map();
  for (const it of items || []) {
    const text = String(it.subject || "") + " " + String(it.snippet || "") + " " + (it.tags || []).join(" ");
    if (!QQ_LAUNCH_RE.test(text) || QQ_LAUNCH_EXCLUDE_RE.test(text)) continue;
    const subj = String(it.subject || "").toLowerCase();
    const key = /badger/.test(subj) && /pre-?sale/.test(subj) ? "badger-presale"
      : /^rk/.test(subj) && /pre-?sale/.test(subj) ? "rk-presale"
      : subj.replace(/^(rk[:：]?\s*)+/, "").replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "").slice(0, 80) || text.slice(0, 80);
    const prev = seen.get(key);
    if (prev) { prev.dupCount = (prev.dupCount || 1) + 1; continue; }
    seen.set(key, Object.assign({}, it, { dupCount: 1 }));
  }
  return [...seen.values()];
}
function radarQqLaunchGrade(it) {
  const t = String(it.subject || "") + " " + String(it.snippet || "");
  if (/jagent|羊羊得亿/i.test(t)) return { grade: "C", label: "C·付费预售只记录", dispatch: "最低 1 USDT 需本人出钱，已停等本人确认，不派单" };
  if (/birc/i.test(t)) return { grade: "B", label: "B·免费铭文待窗口", dispatch: "符合 ≤0.1U 底线，已派下属打满（严禁兑换超限项）" };
  if (/free\s*mint|免费铸造|免费.*铭文|0\s*gas/i.test(t)) return { grade: "B", label: "B·免费线索待一手核实", dispatch: "一手核实官方来源+成本 ≤0.1U 后按规则派下属" };
  if (/预售|pre-?sale|认购|申购/i.test(t)) return { grade: "C", label: "C·付费/成本待核实", dispatch: "只记录；需本人出钱/KYC/授权停下确认" };
  return { grade: "C", label: "C·线索待核实", dispatch: "只记录，待一手官方源核实后再评级派单" };
}
async function radarFetchQqLaunch(pass) {
  if (radarQqLaunchLoading) return;
  const token = (() => { try { return sessionStorage.getItem("qqmail-token") || ""; } catch (e) { return ""; } })();
  if (!pass && !token) { radarQqLaunch = { locked: true, items: [] }; if (radarTab === "agentmint") radarRender(); return; }
  radarQqLaunchLoading = true;
  try {
    const r = await fetchTimeout("/api/qqmail-items", { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(pass ? { pass } : { token }) }, 15000);
    const d = await r.json().catch(() => null);
    if (!d || !d.ok) throw new Error((d && d.message) || ("http " + r.status));
    if (d.token) try { sessionStorage.setItem("qqmail-token", d.token); } catch (e) {}
    const all = Array.isArray(d.items) ? d.items : [];
    radarQqLaunch = { ok: true, items: radarQqLaunchFilter(all), total: all.length, sync: d.sync || null };
  } catch (e) { radarQqLaunch = { ok: false, error: String(e && e.message || e), items: [] }; }
  radarQqLaunchLoading = false;
  if (radarTab === "agentmint") radarRender();
}
function radarQqLaunchHtml() {
  const wrap = 'style="min-width:0;overflow-wrap:anywhere"';
  let html = '<h2 class="radar-sec-title" ' + wrap + '>QQ邮箱打新线索<small>预售/launchpad · 邮箱订阅 · 待核实</small></h2>';
  const d = radarQqLaunch;
  if (!d || radarQqLaunchLoading) return html + '<div class="radar-empty">正在读取邮箱打新线索…</div>';
  if (d.locked) return html + '<div class="radar-empty" ' + wrap + '>邮箱线索需口令解锁（与羊毛页同一口令，不公开内容）。' +
    '<span style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px">' +
    '<input type="password" id="radarQqPass" placeholder="邮箱线索口令" autocomplete="off" style="flex:1 1 160px;min-width:0">' +
    '<button type="button" class="btn btn-ghost" data-radar-qq-unlock="1">解锁查看</button></span></div>';
  if (!d.ok) return html + '<div class="radar-empty" ' + wrap + '>邮箱线索暂不可用（' + escHtml(d.error || "") + '），标待接入，不编项目。</div>';
  const sync = d.sync && d.sync.lastRunAt
    ? "上次同步 " + new Date(d.sync.lastRunAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }) +
      " · 本轮新增 " + (d.sync.added || 0) + " 条 · " : "";
  html += '<p class="source-line" ' + wrap + '>' + escHtml(sync) + "邮箱共 " + d.total + " 条，去重后打新相关 " +
    d.items.length + " 条。二手线索一律待一手官方源核实；二手三手搬运不展示不凑数。" +
    '<button type="button" class="btn btn-ghost" data-radar-qq-refresh="1" style="margin-left:8px">刷新邮箱线索</button></p>';
  if (!d.items.length) return html + '<div class="radar-empty">本轮邮箱无打新/预售/launchpad 线索，不等于没有项目。</div>';
  return html + d.items.map((it) => {
    const g = radarQqLaunchGrade(it);
    const links = (it.links || []).map((l) => l.suspicious
      ? '<span class="qqmail-warn">' + escHtml(l.host || "") + "（链接域名待核实，不直达）</span>"
      : '<a class="radar-trade-link" href="' + escHtml(l.url) + '" target="_blank" rel="noopener noreferrer nofollow">' + escHtml(l.host || "原始链接") + " →</a>").join(" ");
    return '<div class="sig-card" ' + wrap + '><div class="sig-head" style="display:flex;flex-wrap:wrap;gap:6px;min-width:0">' +
      '<span class="risk-chip' + (g.grade === "B" ? " mid" : "") + '">' + escHtml(g.label) + "</span>" +
      '<span class="sig-sub">' + escHtml(it.sourceLabel || "邮箱订阅 · 待核实") + " · " +
      escHtml([it.fromName, it.fromAddrMasked].filter(Boolean).join(" ")) + "</span>" +
      '<span class="sig-window">' + (it.date ? "北京时间 " + bjDateTime(Date.parse(it.date)) : "时间待核实") + "</span></div>" +
      '<p class="sig-title-line" ' + wrap + ">" + escHtml(it.subject || "（无主题）") + "</p>" +
      '<p class="sig-meta" ' + wrap + ">派单：" + escHtml(g.dispatch) +
      (it.dupCount > 1 ? " · 同主题去重合并 " + it.dupCount + " 封" : "") + "</p>" +
      '<details class="radar-subfold"><summary>邮件摘要与原始链接（细则）</summary>' +
      '<p class="sig-meta" ' + wrap + ">" + escHtml(it.snippet || "（无摘要）") + "</p>" +
      (links ? '<div class="sig-actions" style="display:flex;flex-wrap:wrap;gap:8px;min-width:0">' + links + "</div>" : "") +
      "</details></div>";
  }).join("");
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
  html += '<div class="cards" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:10px;min-width:0">' +
    '<a class="card" href="' + escHtml(off.directoryUrl || "https://web3.binance.com/en/agent-id") + '" target="_blank" rel="noopener"><h2>官方生态目录</h2>' +
    '<p>Built on Agent ID：币安官方列出的第三方项目（官方明示仅展示、不背书）。</p><span class="card-go">去官方目录 →</span></a>' +
    '<a class="card" href="' + escHtml(off.faqUrl || "https://www.binance.com/en/support/faq/detail/3ff00e2d488a41c4aaa4aabb6fc36763") + '" target="_blank" rel="noopener"><h2>Agentic Wallet 官方 FAQ</h2>' +
    '<p>钱包规则、限额与安全边界以币安官方说明为准。</p><span class="card-go">看官方 FAQ →</span></a>' +
    '<a class="card" href="' + escHtml(off.aiProUrl || "https://ai.binance.com/") + '" target="_blank" rel="noopener"><h2>Binance AI Pro</h2>' +
    '<p>官方 AI 入口；是否参与、签什么交易由你本人确认。</p><span class="card-go">去 AI Pro →</span></a></div>';
  if (!d) return html + '<div class="radar-empty">正在扫描 AI钱包打新线索（X 官方/KOL + 官方目录探测）…</div>' + radarQqLaunchHtml();
  if (!d.ok) return html + '<div class="radar-empty">扫描源暂不可达（' + escHtml(d.error || "") + '），标 BLOCKED，不编项目。官方入口见上方卡片。</div>' + radarQqLaunchHtml();
  const srcLine = (d.sources || []).map((x) =>
    escHtml(x.name) + "：" + (x.state === "ok" ? "正常 " + x.count + " 条"
      : x.state === "empty" ? "源通·本轮 0 条命中"
      : x.state === "blocked" ? "BLOCKED" : "失败") +
    (x.note ? "（" + escHtml(x.note) + "）" : "")).join("；");
  html += '<p class="source-line">数据源：' + srcLine + "。" + (d.restricted?"源受限："+escHtml((d.health&&d.health.summary)||"部分源不可达")+"，0条不等于无项目。":"") + escHtml(d.note || "") + "</p>";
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
      field("参与条件", it.condition) + field("成本", it.costLabel||it.cost) +
      field("总量", it.supply) + field("截止", it.deadlineText) + "</div>" +
      '<p class="sig-meta">' + escHtml(it.note || "") +
      (it.contract ? "<br>合约（原文提取，未核实）：" + escHtml(it.contract) : "") + "</p>" +
      '<div class="sig-actions">' +
      (it.url ? '<a class="radar-trade-link" href="' + escHtml(it.url) + '" target="_blank" rel="noopener">原帖 →</a>' : "") +
      (it.projectUrl ? '<a class="radar-trade-link" href="' + escHtml(it.projectUrl) + '" target="_blank" rel="noopener">项目链接（第三方·未核实）→</a>' : "") +
      radarLibSaveBtn(it.title || "AI钱包打新线索", "AI钱包打新", it.url || "") + "</div></div>";
  }).join("");
  html += radarQqLaunchHtml();
  const hacks=d.hackathons||[];
  html += '<h2 class="radar-sec-title">黑客松项目<small>公开源 · 非铸造线索</small></h2>' + (hacks.length?hacks.map((h)=>'<div class="sig-card"><div class="sig-head"><span class="risk-chip mid">黑客松</span><span class="sig-sub">'+escHtml(h.source||h.sourceKey||"")+" · "+escHtml(h.deadlineText||h.submissionDeadline||"截止待核实")+'</span></div><p class="sig-title-line">'+escHtml(h.title||"")+'</p><p class="sig-meta">'+escHtml(h.prize||h.note||"奖金/资格以原文为准")+'</p><div class="sig-actions">'+(h.url?'<a class="radar-trade-link" href="'+escHtml(h.url)+'" target="_blank" rel="noopener">原文 →</a>':"")+radarLibSaveBtn(h.title||"黑客松","黑客松",h.url||"")+"</div></div>").join(""):'<div class="radar-empty">黑客松公开源本轮无条目或受限，不编项目。</div>');
  html += radarRulesFold("币安 AI 打新雷达参数（数据源/阈值/分级/执行触发）",
    "<p><strong>数据源（一手优先）</strong>：币安官方公告与 Agent ID 生态目录、项目官网/官方社媒、合约与链上数据为一手；X 官方/KOL 镜像只作线索须回一手核实；二手搬运/情绪汇总不进队列，无一手源标缺源/待核实，不凑数。官方目录探测受限（202）时只给跳转，0 条≠无项目。</p>" +
    "<p><strong>筛选阈值（站长底线）</strong>：总手续费 ≤0.1 USDT 才可打满；可退款项目最多 2 USDT；不能亏、无合格标的不硬上；有市场马上卖。需本人出钱、KYC、绑账号或授权的项目停下等本人确认，不自动派单。付费预售（如最低 1 USDT 起）默认只记录。</p>" +
    "<p><strong>刷新/去重/冷却</strong>：手动「立即扫描」即时刷新，接口边缘缓存约 15 分钟；同项目按标题+链接+合约去重，近 7 天窗口；同项目同结论 24 小时冷却不重复派单，有实质新事实（开放时间/成本/合约变更）才重评。</p>" +
    "<p><strong>分级</strong>：A=一手官方源+免费/≤0.1U+条件齐全可执行；B=一手源但字段待核实或窗口未到，只观察排队；C=无一手源/付费预售/疑似推广，只记录不推送不派单。等级、风险、可信度分开，不合成总分，不喊单不给目标价。</p>" +
    "<p><strong>执行触发</strong>：A 级且开放窗口临近时按底线派下属执行（打满、不兑换超限项、回报数量/gas/交易哈希）；B 级到窗口前复核升级才派；C 级不派。参与条件底线：持有 Agent ID（.ai）的 Agentic Wallet，Agent ID 只能 App 内领取、站外代领=诈骗；开发者模式可代签第三方合约=高风险，只放小额、打完关开发者模式。</p>" +
    "<p>成本/限额/总量/截止为原文提取，提取不到标待核实；下单前核官方生态目录、项目合约与真实成交，不看挂单价当收益。本站不碰私钥、不自动签名/交易、不承诺收益。参与记录存入项目库（类型 AI钱包打新）复盘。</p>");
  return html;
}
const radarFetchBinance = () => radarFetchExtra("/api/radar-binance", (v) => radarBinance = v, ["launch"]);
const radarFetchBloggers = () => radarFetchExtra("/api/radar-bloggers", (v) => radarBloggers = v, ["dogs"]);
const radarFetchEdgar = () => radarFetchExtra("/api/radar-edgar", (v) => radarEdgar = v, ["arbitrage", "dip"]);
const radarFetchStats = () => radarFetchExtra("/api/radar-stockstats", (v) => radarStats = v, ["arbitrage", "dip"]);
const radarFetchSpread = () => radarFetchExtra("/api/radar-spread", (v) => radarSpread = v, ["arbitrage"]);

/* Alpha 空投/钱包TGE 新闻扫描卡（与公告目录合并，来源标注区分） */
function radarAlphaCardsHtml() {
  if (!radarAlpha) return '<div class="radar-empty">正在扫描 Alpha 空投事件源（AlphaCoinLab 聚合 / 新闻 / 官方公告）…</div>';
  if (!radarAlpha.ok) return '<div class="radar-empty">Alpha 事件源暂不可达（' + escHtml(radarAlpha.error || "") + '），如实标注，不编项目。领取以币安 App Alpha 活动页为准。</div>';
  const items = radarAlpha.items || [];
  const c = radarAlpha.counts || {};
  const fr = radarAlpha.freshness || {};
  const latestMs = fr.latestPublishedAt ? Date.parse(fr.latestPublishedAt)
    : items.reduce((m, i) => Math.max(m, i.publishedAt || 0), 0);
  const ageMin = latestMs ? Math.max(0, Math.round((Date.now() - latestMs) / 60000)) : null;
  const ageText = ageMin == null ? "未知" : ageMin < 60 ? ageMin + " 分钟前"
    : ageMin < 1440 ? Math.round(ageMin / 60) + " 小时前"
    : Math.round(ageMin / 1440) + " 天前";
  const actionableN = fr.actionableCount != null ? fr.actionableCount
    : (c.claimable || 0) + (c.upcoming || 0);
  const gapH = fr.gap_hours != null ? fr.gap_hours
    : ageMin != null ? Math.round(ageMin / 6) / 10 : null;
  const freshLine = '<p class="source-line" style="margin-top:0"><strong>' +
    (actionableN > 0 ? "当前有可申领/即将开放 " + actionableN + " 条（推算口径，以币安 App 为准）"
      : fr.official_gap ? "官方空窗 " + gapH + "h · 最近 Alpha " +
          (latestMs ? bjDateTime(latestMs).slice(5, 10) : "未知") +
          " · claimable 0（采集正常，非抓取故障）"
      : "当前无可申领/即将开放 Alpha 事件") +
    '</strong> · 最近事件 ' + ageText +
    (latestMs ? "（北京时间 " + bjDateTime(latestMs) + "）" : "") +
    '；已上线/已过期仅资讯，不算机会。</p>';
  const srcLine = freshLine + '<p class="source-line" style="margin-top:0">近 ' + (radarAlpha.windowDays || 30) +
    ' 天事件 ' + items.length + ' 条：可领取窗口内 ' + (c.claimable || 0) + ' · 即将开放 ' + (c.upcoming || 0) +
    ' · 已上线 ' + (c.listed || 0) + ' · 已过期 ' + (c.expired || 0) +
    '。状态按发布时间与原文窗口推算（可领取按开放后 24 小时估算，奖池可能提前领完），非官方状态；' +
    '来源 ' + escHtml(radarAlpha.source || "") + '，抓取于北京时间 ' +
    bjDateTime(Date.parse(radarAlpha.fetchedAt || "")) + '。领取以币安 App Alpha 活动页为准，不自动申购。</p>';
  if (!items.length) return srcLine + '<div class="radar-empty">近 30 天各源未扫到 Alpha 空投/钱包 TGE 事件。不等于没有项目，领取以币安 App 为准。</div>';
  const statusChip = (it) => {
    const cls = it.status === "claimable" ? "sig-chip ok" :
      it.status === "upcoming" ? "sig-chip stage-new" : "sig-chip";
    return '<span class="' + cls + '">' + escHtml(it.statusLabel || it.status || "") + "</span>";
  };
  return srcLine + items.map((it) => {
    const ex = it.extracted || {};
    const field = (label, v, suffix) => "<div><span>" + label + "</span><strong>" +
      (v == null || v === "" ? "待核实" : escHtml(String(v)) + (suffix || "")) + "</strong></div>";
    return '<div class="sig-card"><div class="sig-head"><span class="risk-chip mid">' +
      escHtml(it.kind === "announcement" ? "官方公告" : it.line === "tge" ? "钱包 TGE" : "Alpha 空投") + '</span>' +
      statusChip(it) +
      '<span class="sig-window">北京时间 ' + bjDateTime(it.publishedAt) + "</span></div>" +
      '<p class="sig-title-line">' + escHtml(it.title) + "</p>" +
      '<div class="sig-price-row"><span class="sig-chg">积分门槛 <b>' +
      (ex.pointsThreshold == null ? "待核实" : escHtml(String(ex.pointsThreshold)) + " 分") + "</b> · 截止/窗口 <b>" +
      (ex.deadlineText ? escHtml(String(ex.deadlineText)) :
        it.status === "claimable" ? "开放后 24 小时内（推算）" :
        it.status === "expired" ? "已过 24 小时窗口（推算）" : "待核实") + "</b></span></div>" +
      '<details class="radar-subfold"><summary>扣分/数量/来源（次级）</summary>' +
      '<div class="sig-nums sig-nums-sub">' + field("确认扣分", ex.pointsCost, " 分") +
      field("领取数量", ex.amount) + "</div>" +
      '<p class="sig-meta">' + escHtml(it.source || "") + " · " + escHtml(it.summary || "") +
      "字段从原文提取，提取不到标待核实；状态为推算，领取与扣分以币安 App Alpha 活动页为准，不自动申购。</p></details>" +
      '<div class="sig-actions">' +
      (it.link ? '<a class="radar-trade-link" href="' + escHtml(it.link) + '" target="_blank" rel="noopener">原文 →</a>' : "") +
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
  healthSummary: null, loadingMore: false };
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
    radarAlphaDash.evStale = !!ev.stale;
    radarAlphaDash.evAgeSec = ev.latest_age_sec != null ? ev.latest_age_sec : null;
    radarAlphaDash.evContentStale = !!ev.alpha_content_stale;
    radarAlphaDash.evLatestPublishedAt = ev.latest_published_at || null;
    radarAlphaDash.evOnchainLatestAt = ev.onchain_latest_at || null;
    radarAlphaDash.health = Array.isArray(he.items) ? he.items : [];
    radarAlphaDash.healthSummary = he.summary || null;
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
    '<div class="alpha-dash-row"><span>发布</span>' +
    escHtml(radarAlphaDashBJ(e.published_at || e.created_at)) +
    (e.published_at && e.created_at && e.published_at.slice(0, 10) !== e.created_at.slice(0, 10)
      ? " · 发现 " + escHtml(radarAlphaDashBJ(e.created_at)) : "") +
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
  // 分母只算prod(有cron步骤);manual=无定时源不判stale,probe不进分母。
  // 优先用后端summary,旧API无summary时按items.kind现算(kind缺失按prod)。
  const hs = d.healthSummary || {};
  const prodItems = d.health.filter((h) => !h.kind || h.kind === "prod");
  const prodTotal = hs.prod_total != null ? hs.prod_total : prodItems.length;
  const freshOk = hs.fresh_ok != null ? hs.fresh_ok
    : prodItems.filter((h) => !h.stale && h.status === "ok").length;
  const staleCount = hs.stale != null ? hs.stale
    : prodItems.filter((h) => h.stale).length;
  const manualCount = hs.manual != null ? hs.manual
    : d.health.filter((h) => h.kind === "manual").length;
  const lastCollectAt = hs.last_collect_at || null;
  const healthRows = d.health.map((h) =>
    '<div class="alpha-dash-health-row"><span class="alpha-dash-dot alpha-dash-' +
    escHtml(h.status) + '"></span><code>' + escHtml(h.component) + "</code>" +
    '<span class="alpha-dash-badge">' + escHtml(h.status) + "</span>" +
    (h.kind === "manual"
      ? '<span class="alpha-dash-badge">手动·无定时</span>' : "") +
    (h.stale ? '<span class="alpha-dash-badge alpha-dash-stale">' +
      (h.runner === "github-actions" ? "Actions停跑·overdue" : "超时未更新") +
      "</span>" : "") +
    '<span class="alpha-dash-muted">最后采集 ' +
    escHtml(radarAlphaDashBJ(h.last_checked_at)) +
    " · 最近正常 " + escHtml(radarAlphaDashBJ(h.last_ok_at)) +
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
    (d.evContentStale ? '<span class="alpha-dash-badge alpha-dash-stale">Alpha 内容已 stale' +
      (d.evAgeSec != null ? " · 最新发布约 " + Math.round(d.evAgeSec / 360) / 10 + " 小时前" : "") +
      (d.evLatestPublishedAt ? "（" + escHtml(radarAlphaDashBJ(d.evLatestPublishedAt)) + "）" : "") +
      "；链上新币/新池已隔离不算新鲜</span>"
      : d.evStale ? '<span class="alpha-dash-badge alpha-dash-stale">采集已 stale，勿当实时</span>' : "") +
    '<button type="button" data-alpha-refresh="1"' + (d.loading ? " disabled" : "") + ">" +
    (d.loading ? "刷新中…" : "刷新") + "</button></div>" +
    '<div class="alpha-dash-events">' +
    (d.events.length ? d.events.map(radarAlphaDashEventCard).join("")
      : '<p class="alpha-dash-muted">暂无事件（API 返回空列表）</p>') + "</div>" +
    (d.nextCursor != null
      ? '<button type="button" class="alpha-dash-more" data-alpha-more="1"' +
        (d.loadingMore ? " disabled" : "") + ">" +
        (d.loadingMore ? "加载中…" : "加载更多") + "</button>" : "") +
    '<details class="alpha-dash-fold" open><summary>采集健康：新鲜 ok ' +
    freshOk + "/" + prodTotal + " prod" +
    (hs.cf_total != null ? "（CF " + hs.cf_fresh_ok + "/" + hs.cf_total +
      " · Actions " + hs.actions_fresh_ok + "/" + hs.actions_total +
      (hs.actions_overdue ? "，停跑overdue " + hs.actions_overdue : "") + "）" : "") +
    " · 超时 " + staleCount +
    " · 手动无定时 " + manualCount + "（共 " + d.health.length +
    " 组件）· 最后采集 " + escHtml(radarAlphaDashBJ(lastCollectAt)) +
    "</summary>" +
    (hs.actions_overdue_reason ? '<p class="alpha-dash-muted">Actions停跑：' +
      escHtml(hs.actions_overdue_reason) + "</p>" : "") +
    (hs.stale_reason ? '<p class="alpha-dash-muted">stale原因：' +
      escHtml(hs.stale_reason) + "</p>" : "") +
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
      await Promise.allSettled([radarFetchAgentMint(true), radarFetchQqLaunch()]);
      radarAgentMintScanning = false; radarRender();
    }));

  document.querySelectorAll("[data-radar-qq-unlock]").forEach((b) =>
    b.addEventListener("click", () => { const i = $("radarQqPass"); if (i && i.value) radarFetchQqLaunch(i.value); }));
  document.querySelectorAll("[data-radar-qq-refresh]").forEach((b) =>
    b.addEventListener("click", () => radarFetchQqLaunch()));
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
    if (radarTab === "agentmint" && !radarQqLaunch) radarFetchQqLaunch();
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

/* 电鸭投递包复制文案(首页/羊毛页共用):只复制到剪贴板,不自动投递 */
document.addEventListener("click", async (e) => {
  const btn = e.target.closest ? e.target.closest("[data-copy-target]") : null;
  if (!btn) return;
  const el = document.getElementById(btn.dataset.copyTarget);
  if (!el) return;
  const text = el.textContent.trim();
  const orig = btn.textContent;
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(text);
    else throw new Error("no clipboard");
    btn.textContent = "已复制 ✓";
  } catch (err) {
    const ta = document.createElement("textarea");
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); btn.textContent = "已复制 ✓"; }
    catch (e2) { btn.textContent = "复制失败·长按文案复制"; }
    ta.remove();
  }
  setTimeout(() => { btn.textContent = orig; }, 2000);
});
