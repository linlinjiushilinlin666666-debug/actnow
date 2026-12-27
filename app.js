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
/* 决策语音播报：自然女声预录片段拼接（无狗叫）；每局决策时点播一次，skip 也播 */
const VOICE_CLIPS = {"本局建议押涨": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjM3OjU2WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjQ5NzFmY2U5LTZiYWYtNDlmYy1hZWE2LTFjNjc3YmM4YzhjZjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "本局建议押跌": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjM3OjU4WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjIxYzkzYmZhLTkyNTYtNDYwMi04NmIxLWM1NGI4ZjJiMGJiZTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "模拟押": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjM4OjAxWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmUyZmNlYzVlLWZlOTEtNGFkYy05ODA3LWFiZmJiYTc3MjQ1ZjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "分偏离": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjM4OjAzWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmY2NjJkN2Q4LTExNzUtNDgzNC1hOWZmLTVmYjJmZjAwNjA0NjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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1S4M//NUxHsX8p6qfsmEqJ6Tod7WHimeaUxvpjyleUlU/6aHSmqnqRUPROd1KaUj7a7lwh4z/yBJlA1X/0DxACgf/9Um5//9IdcHEimuRCv+u1ZbiSf0/KQ+4o7hH3anS50FKtDugMo+TVlqbkgsE2n25pmle0nGTHZ///NUxIYWMZqzHssEVNkTb9FyqQv8yAAlKGYgJ9ka1E//++XUTMZysXt///9UINCCv/DDf//ZBYDjAo4lhDl1u+acjSf5ZJPN/y+kdA7c4Q/4YSEVnSdSirPVIdVXcGBACEnV91IG7BVtL5Ck/6NksRTvdklcdC3n//NUxJgW+p7KXnmEsv6oVyf//+/bqS////2MjCjKv/fq//8pINCzEMSqRClZFeNXLY2/nDcDzvWIfxrxop6gSjhZ8sOmJRR/8WcwbSMqMeKQjVIf9T9nyKyqGNiM5aG3SWl9g7//VIHOv5MAFCjAD/L7q6P//H7w//NUxKcWCpLOXsDEztF99QAkVLUVMQ/GmmzC1AYbzJqy3B16dFGU6OUchP/tySxl3IxzyMQqtS6hZ8HYvL9ys0YVXm3KqxlBnSzL6gyAiBkWArdWtWsTId/+oRBcJvWUOLRYLoS9f//qbIFWk58mCPce+KliROtI//NUxLkUGRrWfnjEzjXgUghAMRFRNG5UpnDdGojTzrSWQ5GQEa0QQ6Iw5TEVAntsG/9qFBEfv1FMYr71l7GR67Pan//501vb///36GeiTaysqfr9E/////++Q7nPFEUfHL0AECIMoKwQ4VjweiwVBACKhOCRYOhw//NUxNMXuValvMmGci31ALCRysKB3DVQzWAxg/w6z9VJ3f8NRDooD9LaPSpv/xbB0BhljY0KSJ/FuIN//29vssC6ALUGsKC9e///hyDmMQIGXNVsjEon37E2///9gWy6FsYD/lor1arbWlhPldB////8ePEgQdTu//NUxN8Xa8K1v1EQAw/j1hVxBesMK3xaFX/////9jZGTZisEdyQpdl2ZHiLL6cOsZrW1t/2zWv////////9IUaFGcnc0UvsJFGkqk7EVTExBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NUxOwwU3KGf5R4AFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NUxJQAAANIAcAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV", "点": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjM4OjA1WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjRiZjNmNGY4LTJmZDQtNDA0MS05NDNmLWU4MjEwNjRiMzI0ZjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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VRhN//NUxA4XIXK9d88wAm4aorpNPsvot4W427faxWpY/fDuXM16bH716bZjnNsXsem3/v6Z8V/3x8x3eESIQCg5oMCDe/d///qSIBQ41BSnz98l/WJQ0sXFxsFXKqWGQUkrf+P0/ypGNMyBkGTwBLa0nib3WCFcoAZJ//NUxBwXGrq0/sDEkHTexXOwQBCJJpfr2I8FQ1Zt/KgMSv//u6TFcrMyqy88jKT//////9zKYkeZCEYOOkyYg3CoPBg/PhF9UhHJzTWKEbFgfjgMlBFggHFiDtEDPFBoKR7XWxKXRFaPYkaLcn0UQQizamqMhNma//NUxCoXoeaoFspEkEHrOqI2jK6ojrY27ZtKsCZf/+yTssE+MiXVWHqIEAIxirhCWCoSHRN/+wXIi6Bjzvde08JaAj9ev5JL/VdA+3NhOkKCLhKnQFBvVJAmSbw83viGrrSt39JEcUmiDKIow9ke1zoz9Vi2qIxk//NUxDYWqULJlnpGen0nHBiHFvzZkgFRKwqgcVUFCQz//+yih6fdoJrrff//+ozQEF0ApXSSOW2i7f5hiRUiZGiKF48giwbYJESIzlrckdnymeUmUwoJHysG8HEZTQRlGonGvS60tMlVVpXqWzqQW06cN1y7/Ygn//NUxEYXOUrWX09oAg8q+5Ihin////9OxxJTzzfv6mTdeGoqAAGchAkkigUCDDA0IN3QLTZgjdKENESBGCQ6yv2fZMNpDTCTRBGOJxAQsDyKY0c8iE4jX0hxNLc4vwqXF6D0jndzE5mP////F3Al3+CAD//lAT1k//NUxFQYWW61vZhAAM5//yjvp////w+XD4IVHsIy1FVUFAOQN1iIo5INCooeXJC2dPM62EVqyLM6wfrVHt7TpMpJIfW2co842HQeSdA12ZVgKvLfVatLWzX1//042WepPEtj/hq3tb7XOt0///X//nmiL//yrP2f//NUxF0aMeq09ZhYAP/1MEQagr8n/yyELYsAgxKFA6MIABZoAGqfC+pPGKOSA61PrYOV+Yl0xDa/xxjGLxkbOY6Xzw/mhWXEknRWyX7JD+OZkUFOYoskr+fRmSmXW67KU6//MkExZQbb/9bki4CWRnf//LHhERVM//NUxF8XYeaM/ZJoAEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NUxGwAAANIAcAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV", "主押档": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjM4OjA4WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjk5ZTI5NzZlLTc0NjUtNDQ4MC04YWZiLWMyMDFkNjNlMjEyZjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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ZnPo//NUxDwW4YLdnkmGliB4qd6AN/8QP/9BpnayTcOe0SqJFagCEXG0FQLtapKF42QeX7ZJC0zYjJ7ICBQ0MR6dwg8ZL++UgOZBFA6ywuLt1ghKhOZlFMAJxbvEQ0L97lrF9hHDUrtgy4RWnQaz0R0DYlxcmCp38UPf//NUxEsX4cLFnkmGdv8WYJyZAXBADtkkKHrsYSBVriRixcVkCc1uSc2gVYYEQmg+7V9ph5+PHNxqb7Xsdd2zS4+VfNplV439vJpDiFTj8I6+DABEzCACVg4t08//66P/0f69ev0///+jJVBQlQkNEf/oBokCg8RN//NUxFYXGqa9nmDFLjy+hm6SZSoIAm3Gj8JVNKXgUaM4m6RSK3KmltNyeTdZE86zJtcjoQoQSDohPIn+X1mC0nSpglPERxkKsDg6ZKolsFDyBhec9j/2mFf9rMwnwGSMcH9Gln1gGAtcj////80BAcoT8A/JurvL//NUxGQXIXKk+sJYmsVUztfDXl1K/jEhhbNo0Xx/1chNLyfRanZJyc8WQgzCpiBYu+O37vfb+10MRFESdGaqv9ZzuBBYeJh8DidQDB9sTg+H5cL/ikEAQwgQ/9ZV5MemCAItOSNz/lIq7VjBAOeyDfIEyMBSSbMf//NUxHIWcWacFMsKlA67MzMcL6dFJqIpSM6hh7GSu1V9lCkQqAlYS16f5Cs6HFBnvoY3/2b2VWbYpSlb/Qxit7v/90TsVUQoZ7H////cqJbkIekAtV007XBP7gdSHsykDKQij7D2C9euV4YXCjR8RqRqZpCewBCN//NUxIMXgp6k/spEWBaVuZzmGGEC0Laz6v9mcQYM3UlP1Zcpkb9k6ftdpHWn///0Ujh0saOBsiLmTv////hph0BB48FWDAlVAmVZJSRxz93CRLWo9aaO12SV3Ym+eCovMwX5x2L17Cu2LLPm14BdWxrs17btd6i0//NUxJAXypq1nnjKurw177MRtn0aAYiyvV/7eZWqmqHWv+y/f7////dkUjoYTpOiB6P//7JJWumBZAVjVQG0CfpW6GVyD0X9ji3lyOo7uYJOnNTwo6cSNqNEJFNEqhB4XEUjx2NEbKRs12Z0oq7qHBrz92yazuzt//NUxJsX0q6lnsGKnp/Dyi8nqdzPNySHstYbkjCUaTdhw8ikRzyX73X/7//f2TIcwLkhJRHGP03kudK6dK5+ElJG4dhK0TrRam2WdrRBikjcJOiddPLbMUbpJviXGU04mwlymmKkksksxVFljLMcVYS5SiirDWMs//NUxKYXKUZ4FMpMdcc2x+7m+xjr/sTY1b7lWNfa5zGVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NUxLQXKN5YDHmMcVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV", "小押档": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjM4OjEzWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjNiNmMyMjYwLTY4MDctNGU3Yy1iYjVhLWFjOTFiZTljOTNiYzwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "模拟操作非投资建议": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjM4OjE2WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjE4ZTcxMjE2LTNmODMtNDdjOS1hYWRhLWZlOGM3NTgzOTFhMTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "未达门槛这局放过不押": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjM4OjIxWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjM1YmIwNDg4LTc1YzEtNDRmMS05Nzg0LWUzNWZlMmQ0NzUyNzwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "偏离": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjM4OjIzWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmFiNDYwZGZhLTg0OTQtNGU3OS05YTYxLWEyYWYwOGMzODc2NTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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T1ZW//NUxMYXgZrKXnjEtmCqYJcIsx1ugDLmrUJV2J4QoxeqnskdeGWKq9f1RM1UXnFxjiQEFndIwUYsiJPzv9xsVBD//qR/8oNDwIDRA0IuaKjigeCrk///oB1yD4EecM1AuW72JzNFfFEyG+5HOAPR+CqaoDEj6MOz//NUxNMXOaK+XnmQWp+l8ZB8SNjhAtmrOuRZlgwNtrvT3f2U70QcVEIKiJQHdnZ7G6CDvPqvtlBBqiym7/9Xas7MjbdCsn//9mbo9T9d3X9r/X/////6rQW2V1GerD4q0nsl1icrQX4VnxM0ledus/A23zxmW8t8//NUxOEXKY7ifkrK4q0vq02MpMF2GB8AHLuJ6qlctwaHu7XrX/vpFNSpFn2NEOrLpmHVXjDieiyoWo3XrVwcOhIPI+xFb1/zW//+//Wh1fZBzPNa22mzVW37V/////+mec7EYoot7T1hlWR36KStBZtLgIUBQPAS//NUxO8ay6bBvnpKX+ENLIde5nxzEc4L44khkOSIQDEhm1J5gAUUCDQZ2uVLUSXQg6lASCnOVnbZ7mUUxjEfW3qyN//2+W+2mn/r+z3sczWMVdbr2XVltdtaf/////8oFvqLYKaq7SpCG3W/aS6tp/+tvUuUik1G//NUxO4cq9bBvsIK3wawHri6KS/NehBEypFehoeH9Mv12nFj9lAdhnkppTR2FoFy/P0C2hhhAmPHK6wCUI5HFhl8VxkIWpl1awIdk+jhgQdX9h1PNsXUo+Z///2jSYJguo6doAOBeSb6SWBgVkfxS7Bqjye4i+uN//NUxOYai6rGXnmEp9YUOIysT9xfNsSeLBpO9kujTmSLGjTSTJYB/DdMAyyxDdKBbOk/lOlTSXS2qRGhGBC4ZhEz4uwpxNBJhI0BA3EgQMQKAQg4EFCDgIJxMjqGMBEgESrcW//0tE0qRUWw6kxBTUUzLjEwMKqq//NUxOYZ+Z7SXsMGWqqqqqqqqqqqqqpaFDGIJXsqFmrKGCggQdA8oWFdTdYqLNxdmLM4pxZmKijf1C7PxUUb/FP6hfiot/+KdTP1iottF0xBTUUzLjEwMKqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq//NUxOkcqerJvnhHaqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq//NUxMwOAFYoFgjGEKqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq", "零": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjExOjM2WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjJiNTk0MTQyLWVjYzgtNGU4OS1hNzQ1LTljYzg3ZmY0NGQxYjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "一": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjExOjM4WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjk2YzA0NzNlLWJiNWEtNDg1ZS1hNWE4LTNiZWFiM2E1OTRjZTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "二": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjExOjQxWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmNhMDI4YmVjLWUyOTAtNDE2NS04OWNlLWViZjBmMTQ4NjdkYjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "三": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjExOjQzWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmY4YTNlZWZhLWEyMDAtNGNkMi1hOWQ3LTEzNTNhMmVkODBmODwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "四": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjExOjQ1WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjE5ZTViZTRhLWQ2YzYtNGE2Yi05MjhhLThiM2MxNzliOWZkODwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "五": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjExOjQ4WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjJlOGQzZTZmLWRlMzMtNGEwOC05ZDhiLTc2OTU5OTRlODUwNTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "六": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjExOjUxWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjZiMWZiMTdmLTAxYjEtNDNiMS04Njk5LTE5Njc5NDYyNWQ5ZTwvZGM6aWRlbnRpZmllcj4KPHhtcE1NOkluc3RhbmNlSUQ+eG1wLmlpZDo2YjFmYjE3Zi0wMWIxLTQzYjEtODY5OS0xOTY3OTQ2MjVkOWU8L3htcE1NOkluc3RhbmNlSUQ+CjwvcmRmOkRlc2NyaXB0aW9uPjwvcmRmOlJERj48L3g6eG1wbWV0YT4KPD94cGFja2V0IGVuZD0ndyc/PlRTU0UAAAAPAAADTGF2ZjYzLjE2LjEwMAAAAAAAAAAAAAAA//OExAAAAAAAAAAAAEluZm8AAAAPAAAAEQAAByAAKCgoKCg1NTU1NTVDQ0NDQ0NQUFBQUFBeXl5eXl5ra2tra2t5eXl5eXmGhoaGhoaUlJSUlKGhoaGhoa+vr6+vr7y8vLy8vMrKysrKytfX19fX1+Xl5eXl5fLy8vLy8v//////AAAAAExhdmM2My4yNAAAAAAAAAAAAAAAAAL0PgAAAAAAAAcgBEmuoQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//NExAAR6FaMFUkYAFg9BBi4XBMEw2jn5oxWK0bc5oGIAgCBzB8HwcDGUB8H3lwICHP8CAh8Tg+DgIYIA+D4P/y4Pn0CA5jwfB8HwICAIO//5QEAwgJ/+QGJaMobQWCz//NExAsVGYqoy5ooAMBEhvSJeE7oIRHA8GOmEz6JZ1lUGTkE1IzmIUVu9SFpIYfhMIthQi/zKuphXqV36iNa6kE73IHDHMcY+sFztQCd///+Kt/gx/HVYZk21slcsAHo//NExAkT2QLeX89AAvsWBkAGx5IVmEf4GijawOr1isjxtVMOBNDDyzyE1Rx6BOrIKVR8fLUk//5Re1+qesao+5iR5syBBjlDXiMTAAbCIfduz/1qACrnoDA/+ZxAEoGb//NExAwVMoq9lMpKnBlA85IZcyMLCI0VC7tgVNXdTGAI3djIo754rII59ysx6pYQi4rJxIFw8YI2/+UFC6xTBwaBLdf/////////6lR+9qtWiq4ut6aACzzQmz636xX0//NExAoUuZK9stPUXGKhL+u+qhBdALdq/sQihH0tfeBX4sbGIpfErn+tVe4Xz25gTuH4xZ0eUBwv4yG855ylm9P//0Ljhw1n////WKhYclldLxVIKC2sAu3a1uURgN5h//NExAoUiRruXlvYbuKYB6377DO+Pgg4aTuuIcY/RxFm2r3B3U2xs7HMW93UWLrT+U38ZjJDhme0uvcdXPXX3CwaiYNegiqLBwwAzn////WJCP6bjCqgAKpuAF4IKf3R//NExAoTcRrKXA4MFBpL9b1qZC5wLBf2+1IcU0k+F08HBkrcHAZ1fxmVemGr5BOCfaPEonHUcq0awxSZo5YPhd/6vMgSAG//////iBJJpwkmgDnUiAZxm87WYGAThEXJ//NExA8RgSbAqA4MEqsEOSq+HBjlCSjuQGEYab50dCwMeOMFijwKE4S5GWik1S2loP64BSrbPfJ/9KAbZ//////9pK+BAOAQD/Nw4zVfMg3D+Qp4XQNAJEAZEVKqqrll//NExBwSmZLIvnpElEywSIGpKLlFEx8mJXGUZLJEtCVsVHUpt/XsBGdzJ/n5va6B6I45gNO///////JV0AAOtuXMDEr5kJs1SpeDBYRGmsHAWVtoS1m5pFDo4puV8WOa//NExCQRAS7VnnoEXlW9Srvp7fL0IYMXR9JpjSpUAnez/qDAIo+l99MWZ//ogABJM20euAFvK5K+4rDaYD1S6Tz0Z1GEI44wQCSs+zy7ChzoXW3+Xles8M/258PDRlcv//NExDMSUbrWXmFGkv/+w9fg5t3scoOCSc9+JSwqCoSR/duVAU20duAHzBiISuiSlhlfoUpFahrXmXrZaaISjQBnJmRPDyqdRkR/8vtQtM1qjeCoSETtIhI6MQJC0m/+//NExDwQiQ7IfnmGjtlA/2fW1ioALbN7AAYxFdo0E2clBFKQy7BAigojkzZoDHxOMm1xAGs4jdWx+AxmtjFx8oh3mX/cSAR4SKkfxELuSBXJ1udU+DS/8NAEJArVBcsm//NExEwSCOKcfssGiJrAB8QQdr48yjAEEODFZS/I69iqjyj1NWp7CE0fbXN1Zy3Wz79OpepXf+kzL3Vk9So4Iyo6uPLCEBGRGGj3zs0h47/61jWFty3a22AfxwxS0eth//NExFYSMWqwfnoElu+MPt2tuXGYL5m1Dxa0B600hnpzPlTR9Z/83Nj/mcMZrIvY4vJvUvWl48EkIDC97SgQWz393/VUlr/23cVVwBsI5gmUNT3+eXcg1jl/g4sl7vX+//NExGASkP6tH08wAgAtBEAo2vhNhbEoHJ1fHoNw4hpHJXq+IyG0JWI0MUTxVa6vyVHcP5eJEmGv/+XiamSpkZEsYmP//5YXicfLpiaHySTNCR////QL5JGZoXThmXlm//NExGgagqZQCZpoAAYqTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NExFEAAANIAcAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV", "七": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjExOjUyWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjk0NTg3NDJmLWM4NGEtNGIwOC04MzM0LTE3NDA3MTlmYTcxNTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "八": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjExOjU0WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjBmNGVmMzI2LWM4MGUtNDZlNS04MjQ5LTkzNzBmOTg1MjUwODwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "九": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjExOjU2WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjZkNGI3MmFkLTBiZGEtNDc3OC04OGQ5LThlZGZjY2YzMzZjYTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "十": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjExOjU4WjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOmVmYzdlMjQ3LTMzODMtNDhkOS04NDU2LWYwMDUyZDQ0NWMxMTwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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", "百": "data:audio/mpeg;base64,SUQzBAAAAAAIJUNPTU0AAAASAAADZW5nAEFJIEdlbmVyYXRlZABQUklWAAAHXAAAWE1QADw/eHBhY2tldCBiZWdpbj0nJyBpZD0nVzVNME1wQ2VoaUh6cmVTek5UY3prYzlkJz8+Cjx4OnhtcG1ldGEgeG1sbnM6eD0nYWRvYmU6bnM6bWV0YS8nPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0nJyB4bWxuczpJcHRjNHhtcEV4dD0naHR0cDovL2lwdGMub3JnL3N0ZC9JcHRjNHhtcEV4dC8yMDA4LTAyLTI5LycgeG1sbnM6ZGM9J2h0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvJyB4bWxuczp4bXA9J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC8nIHhtbG5zOnhtcE1NPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvbW0vJz4KPElwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPmh0dHA6Ly9jdi5pcHRjLm9yZy9uZXdzY29kZXMvZGlnaXRhbHNvdXJjZXR5cGUvdHJhaW5lZEFsZ29yaXRobWljTWVkaWE8L0lwdGM0eG1wRXh0OkRpZ2l0YWxTb3VyY2VUeXBlPgo8ZGM6cHVibGlzaGVyPjxyZGY6QmFnPjxyZGY6bGk+TWV0YTwvcmRmOmxpPjwvcmRmOkJhZz48L2RjOnB1Ymxpc2hlcj4KPElwdGM0eG1wRXh0OkFJU3lzdGVtVXNlZD5NdXNlPC9JcHRjNHhtcEV4dDpBSVN5c3RlbVVzZWQ+CjxJcHRjNHhtcEV4dDpBSVN5c3RlbVZlcnNpb25Vc2VkPjE8L0lwdGM0eG1wRXh0OkFJU3lzdGVtVmVyc2lvblVzZWQ+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI0VDA3OjEyOjAxWjwveG1wOkNyZWF0ZURhdGU+CjxkYzppZGVudGlmaWVyPnVybjp1dWlkOjE3MGQ4MTZiLTMyNjktNDgyNi04NjQ0LTEwMzY0ZTJmMjhlMjwvZGM6aWRlbnRpZmllcj4KPHhtcE1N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"};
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

function renderPredict() {
  const now = Date.now();
  const roundStart = Math.floor(now / ROUND_MS) * ROUND_MS;
  if (roundStart !== currentRoundStart) {
    currentRoundStart = roundStart;
    openPrice = null;
    lockedDecision = null;
    voiceAnnouncedRound = null;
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
    const dev = ((decidePx - open) / open) * 100;
    const close = m5.c; // 结算价 = 结束K线收盘价，实际窗口比标注晚1分钟
    const stake = stakeForDeviation(dailyInitial(start), Math.abs(dev));
    let dir = "skip", result = "不押", pnl = 0, ev = 0, betStake = 0;
    if (stake > 0) {
      dir = dev > 0 ? "up" : "down";
      betStake = stake;
      ev = evEstimate(stake, Math.abs(dev));
      // 相同以涨结算
      if ((dir === "up") === (close >= open)) { result = "胜"; pnl = stake * NET_PAYOUT_RATIO; }
      else { result = "负"; pnl = -stake; }
    }
    rows.push({ start, open, dev, dir, stake: betStake, ev, result, pnl });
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
    if (!rows.length) throw new Error("no rows");
    recordsForRound = roundStart;
    renderRecords(rows, source);
    applyPlanSettlements(rows);
  } catch (e) {
    $("recordsSummary").textContent = "记录（数据暂不可用）";
    $("recordsStats").textContent = "记录数据暂时拿不到（公开 K 线接口连接失败），自动重试中；不编造记录。";
    $("recordsList").innerHTML = "";
    $("recordsNote").textContent = "";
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
    "口径（TopNod 结算规则）：" + source + " 按现行分档规则（≥0.08% 主押10%、0.05%–0.08% 小押4%、<0.05% 不押）回溯重建最近 " + rows.length + " 局；开盘价为起始 1 分钟 K 线收盘价，结算比较起始与结束两根 K 线收盘价（相同判涨），实际价格窗口比标注窗口晚 1 分钟。决策价用第 2、3 根 K 线收盘均值近似开盘后 2 分半价格，与实时记录可能有细微差异。模拟盈亏按净赔付比率 0.542 估算（赢 +" +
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
