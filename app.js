"use strict";

/* ---------- 路由 ---------- */
const routes = ["home", "radar", "predict", "longshort", "deals", "automation", "tutorials"];
function applyRoute() {
  let r = location.hash.replace("#", "") || "home";
  if (!routes.includes(r)) r = "home";
  routes.forEach((name) => {
    document.getElementById("page-" + name).hidden = name !== r;
  });
  document.querySelectorAll("#nav a").forEach((a) => {
    a.classList.toggle("active", a.dataset.route === r);
  });
  window.scrollTo({ top: 0 });
}
window.addEventListener("hashchange", applyRoute);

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
/* 决策狗叫：真实录音（CC0），进入决策时点播两遍；静音开关本地存 */
const BARK_SRC = "/assets/sfx/dog-bark.mp3";
let barkAudio = null;
let barkAnnouncedRound = null;
const barkMuted = () => { try { return localStorage.getItem("predictBarkMuted") === "1"; } catch (e) { return false; } };
function barkEnsureAudio() {
  if (!barkAudio && typeof Audio !== "undefined") { barkAudio = new Audio(BARK_SRC); barkAudio.preload = "auto"; }
  return barkAudio;
}
function barkPlayOnce() {
  const au = barkEnsureAudio(); if (!au) return;
  try { au.currentTime = 0; const p = au.play(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
}
function barkPlayTwice() { barkPlayOnce(); setTimeout(barkPlayOnce, 190); }
function barkSyncToggle() {
  const b = $("barkToggle"); if (!b) return;
  const muted = barkMuted();
  b.textContent = muted ? "🔇 提示音关" : "🔊 决策狗叫";
  b.classList.toggle("off", muted);
}
if (typeof document !== "undefined") {
  const barkUnlock = () => { barkEnsureAudio(); };
  document.addEventListener("pointerdown", barkUnlock, { once: true });
  document.addEventListener("keydown", barkUnlock, { once: true });
  document.addEventListener("click", (e) => {
    if (!e.target || e.target.id !== "barkToggle") return;
    const next = !barkMuted();
    try { localStorage.setItem("predictBarkMuted", next ? "1" : "0"); } catch (err) {}
    barkSyncToggle();
    if (!next) barkPlayTwice();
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
    barkAnnouncedRound = null;
  }
  // 开盘价要等起始K线收盘（开盘后1分钟）才定格，之前不取、之后重试直到拿到
  if (openPrice == null && now - roundStart >= 60000 && now - openFetchAt > 3000) {
    openFetchAt = now;
    fetchOpenPrice(roundStart).then(renderPredict);
  }
  const elapsed = now - roundStart;
  barkSyncToggle();
  if (elapsed >= DECIDE_AT && barkAnnouncedRound !== roundStart) {
    barkAnnouncedRound = roundStart;
    if (!barkMuted()) barkPlayTwice();
  }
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
      ([q, a]) =>
        '<details class="panel fold"><summary>' + q + '</summary><div class="fold-body"><p>' +
        a + "</p></div></details>"
    )
    .join("");
}

/* ---------- 撸毛情报 ---------- */
let dealsData = null;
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
    "有效期:" + (d.expiresAt ? expiryText(d.expiresAt) : "原文未提及")];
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
function topPicks(deals, n) {
  // 今日必薅:官方提权排序取,同一分类最多 2 条保证多样性
  const picks = [], perCat = {};
  for (const d of [...deals].sort(dealSortTierTime)) {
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
    ? "国内电商/开户/到店任务以商家官网/公众号/App 为准，本站聚合线索不背书；公众号/站内定向活动无公开免钥接口，不编条目。Telegram 币安中英官方频道本站服务端已自动读取，上方链接可直达原帖，其它交易所 TG 句柄未逐一核实暂不列。空投聚合站线索不背书，谨防仿冒与付费任务。"
    : "未自动接入：微信公众号无公开免钥搜索接口，需在微信内搜官方公众号关注；Telegram 币安中英官方频道本站服务端已自动读取，上方链接可直达原帖，其它交易所 TG 句柄未逐一核实暂不列；Bitget/Bybit/Gate 公告站出口 403/503，去对应官网公告页或 App 查看；微博及其它社媒暂未接入。外链只跳转不代领；Alpha/钱包 TGE 积分与资格以币安 App 活动页为准。空投聚合站线索不背书，谨防仿冒与付费任务。";
  const head = variant === "deals"
    ? "官方渠道：海外官方活动已接币安/OKX 公告、官方 TG 频道 + 官方 X（外链跳转）"
    : "官方渠道（已自动接入：币安/OKX 公告、官方 TG 频道 + 官方 X 镜像，外链跳转）";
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
  $("dealsStatus").textContent =
    "共 " + allDeals.length + " 条情报" + (dealRegion === "全部" ? "" : " · " + dealRegion + "羊毛 " + deals.length + " 条") + " · 数据源 " + okCount + " 正常" +
    (emptyCount ? " / " + emptyCount + " 零命中" : "") +
    (failSrc.length ? " / " + failSrc.length + " 失败（" + failSrc.map((s) => s.name).join("、") + "，见下方数据源状态可重试）" : "") +
    (filteredCount ? " / " + filteredCount + " 游戏源已过滤" : "") +
    " · 更新于北京时间 " + p(upd.getUTCHours()) + ":" + p(upd.getUTCMinutes());
  $("dealsStatus").classList.remove("err");
  $("dealsMain").hidden = false;

  $("topDeals").innerHTML = officialChannelsHtml("deals") + topPicks(deals, 6).map((d) =>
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
    (filteredCount ? " · " + filteredCount + " 游戏源已过滤不进流" : "") +
    (failSrc.length ? " · " + failSrc.length + " 失败（点开看原因/重试）" : "（点开看）");
  const srcFold = document.querySelector(".deals-sources");
  if (srcFold && failSrc.length) srcFold.open = true;
  $("dealSources").innerHTML =
    '<p class="source-legend"><span class="source-ok">● 正常出条</span> <span class="source-empty">○ 零命中（源通，无新鲜活动）</span> <span class="source-filtered">◌ 已过滤不进流（游戏类不推）</span> <span class="source-bad">✕ 失败（限流/被拦/超时）</span></p>' +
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
    $("homeDealsList").innerHTML = home.map((d) =>
      '<article class="' + dealCardClass("top-deal", d) + '">' +
      dealAuthor(d) + '<div class="deal-title"><a href="' + esc(d.url) + '" target="_blank" rel="noopener">' + esc(dealTitleText(d)) + "</a></div>" +
      '<div class="deal-meta">' + dealBadges(d) + "</div>" + dealJoinWayLine(d) + dealCountdown(d) + dealFold(d) +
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
}

// AI 手发帖内部平台子集：今日头条 / B站 / X，各平台规则互不混用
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
  const orderedCoins = [
    ...firstCoins.filter((h) => h.token.toUpperCase() === primary),
    ...firstCoins.filter((h) => h.token.toUpperCase() !== primary),
  ];
  const keep = new Set(orderedCoins.slice(0, 3));
  let topicBudget = Math.max(0, 4 - keep.size);
  const seenTopics = new Set();
  for (const h of hits) {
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
  for (const k of ["coin","headline","event","impact","action","stance","px","chg24","funding","bias","mood"])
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
    status.textContent = "扫描失败：" + e.message + "。不会用假数据填充。";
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
  status.textContent = "扫描完成（" + bjTime(Date.now()) + "）：新触发 " + fresh.length + " 条" +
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
    st.textContent = "发布失败：" + e.message;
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
    $("pushStatus").textContent = "浏览器直发失败（" + e.message + "），可能是跨域限制。改用 Worker 网址加 /?test=1 验证（WxPusher/ntfy 全文）。";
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

// 夏雨写文区：入口页签（写文区 / 规则与定位）
document.querySelectorAll("[data-tt-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const key = btn.getAttribute("data-tt-tab");
    document.querySelectorAll("[data-tt-tab]").forEach((b) =>
      b.classList.toggle("active", b === btn));
    document.querySelectorAll("[data-tt-panel]").forEach((panel) => {
      panel.hidden = panel.getAttribute("data-tt-panel") !== key;
    });
  });
});

// 夏雨写文区：文章数据在 toutiao-articles.json，每天生成后更新该文件与配图即可上站
async function ttLoad() {
  const box = $("ttArticles"), status = $("ttStatus");
  if (!box) return;
  try {
    const res = await fetch("/toutiao-articles.json", { cache: "no-cache" });
    if (!res.ok) throw new Error("http " + res.status);
    const data = await res.json();
    const list = data.articles || [];
    let pubMap = {};
    try { const pr = await fetch("/api/toutiao-published", { cache: "no-store" }); if (pr.ok) pubMap = (await pr.json()).published || {}; } catch (e) {}
    status.textContent = "共 " + list.length + " 篇 · 最近更新 " + (data.updated || "") + " · 发过的点「标记已发」打 √，方便统计";
    const statsEl = $("ttStats");
    const renderStats = () => {
      const done = list.filter((a) => pubMap[a.title]).length;
      if (statsEl) statsEl.textContent = "统计：共 " + list.length + " 篇 · 已发 √ " + done + " 篇 · 未发 " + (list.length - done) + " 篇";
    };
    renderStats();
    let ttFilter = "all";
    document.querySelectorAll("[data-tt-filter]").forEach((b) => b.addEventListener("click", () => {
      ttFilter = b.dataset.ttFilter;
      document.querySelectorAll("[data-tt-filter]").forEach((x) => x.classList.toggle("primary", x === b));
      box.querySelectorAll(".tt-article").forEach((c) => {
        const pub = c.dataset.published === "1";
        c.style.display = (ttFilter === "all" || (ttFilter === "pub") === pub) ? "" : "none";
      });
    }));
    box.innerHTML = "";
    list.forEach((a) => {
      const card = document.createElement("article");
      card.className = "tt-article";
      card.dataset.published = pubMap[a.title] ? "1" : "0";
      const head = document.createElement("div");
      head.className = "tt-author";
      head.innerHTML = '<img src="/toutiao-avatar.jpg" alt="夏雨头像"><div><div class="tt-author-name">夏雨</div><div class="tt-author-sub">AI 实操派 · ' + esc(a.date || "") + '</div></div><span class="tt-status">' + esc(a.status || "") + "</span>";
      card.appendChild(head);
      const title = document.createElement("h3");
      title.className = "tt-title"; title.textContent = a.title || "";
      card.appendChild(title);
      const body = document.createElement("div");
      body.className = "tt-body";
      const imgs = (a.images && a.images.length) ? a.images
        : (a.image ? [{ src: a.image, alt: a.imageAlt || "", after: 0, kind: "配图" }] : []);
      (a.paragraphs || []).forEach((p, i) => {
        const el = document.createElement("p");
        el.textContent = p;
        body.appendChild(el);
        imgs.filter((im) => (im.after || 0) === i).forEach((im) => {
          const img = document.createElement("img");
          img.src = im.src; img.alt = im.alt || ""; img.loading = "lazy";
          body.appendChild(img);
        });
      });
      card.appendChild(body);
      const tags = document.createElement("p");
      tags.className = "tt-tags"; tags.textContent = a.tags || "";
      card.appendChild(tags);
      const actions = document.createElement("div");
      actions.className = "tt-actions";
      const bodyText = (a.paragraphs || []).join("\n\n") + "\n\n" + (a.tags || "");
      const copyBtn = document.createElement("button");
      copyBtn.type = "button"; copyBtn.className = "tt-btn primary"; copyBtn.textContent = "复制正文";
      copyBtn.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(bodyText); copyBtn.textContent = "已复制，去头条粘贴"; }
        catch (e) { copyBtn.textContent = "复制失败，长按正文复制"; }
        setTimeout(() => { copyBtn.textContent = "复制正文"; }, 2500);
      });
      const copyAllBtn = document.createElement("button");
      copyAllBtn.type = "button"; copyAllBtn.className = "tt-btn"; copyAllBtn.textContent = "复制标题+正文";
      copyAllBtn.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText((a.title || "") + "\n\n" + bodyText); copyAllBtn.textContent = "已复制"; }
        catch (e) { copyAllBtn.textContent = "复制失败"; }
        setTimeout(() => { copyAllBtn.textContent = "复制标题+正文"; }, 2500);
      });
      const pubBtn = document.createElement("button");
      pubBtn.type = "button"; pubBtn.className = "tt-btn" + (pubMap[a.title] ? " primary" : "");
      pubBtn.textContent = pubMap[a.title] ? "√ 已发布" : "☐ 标记已发";
      pubBtn.addEventListener("click", async () => {
        const next = !pubMap[a.title];
        pubBtn.textContent = "保存中…";
        try {
          const r = await fetch("/api/toutiao-published", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: a.title, published: next }) });
          const d = await r.json();
          if (!d.ok) throw new Error(d.error || "save failed");
          pubMap = d.published || {};
          card.dataset.published = pubMap[a.title] ? "1" : "0";
          pubBtn.className = "tt-btn" + (pubMap[a.title] ? " primary" : "");
          pubBtn.textContent = pubMap[a.title] ? "√ 已发布" : "☐ 标记已发";
          renderStats();
        } catch (e) { pubBtn.textContent = "保存失败，再点一次"; }
      });
      actions.appendChild(pubBtn);
      actions.appendChild(copyBtn); actions.appendChild(copyAllBtn);
      imgs.forEach((im, i) => {
        const dl = document.createElement("a");
        dl.className = "tt-btn"; dl.href = im.src; dl.download = "";
        dl.textContent = "下载" + (im.kind || ("配图" + (i + 1)));
        actions.appendChild(dl);
      });
      card.appendChild(actions);
      box.appendChild(card);
    });
  } catch (e) {
    status.textContent = "文章加载失败，刷新再试。";
  }
}
ttLoad();

// 夏雨选题台账：防撞文，规则与定位页展示已用选题
async function ttLoadTopics() {
  const box = $("ttTopics"), status = $("ttTopicStatus");
  if (!box) return;
  try {
    const res = await fetch("/toutiao-topics.json", { cache: "no-cache" });
    if (!res.ok) throw new Error("http " + res.status);
    const data = await res.json();
    const list = data.topics || [];
    status.textContent = "选题台账共 " + list.length + " 条 · 最近更新 " + (data.updated || "") + "（最新在前）";
    box.innerHTML = "";
    list.slice().reverse().forEach((t) => {
      const li = document.createElement("li");
      li.textContent = t.date + " · [" + (t.category || "") + "] " + (t.title || "") + " —— 角度：" + (t.angle || "");
      box.appendChild(li);
    });
  } catch (e) {
    status.textContent = "选题台账加载失败，刷新再试。";
  }
}
ttLoadTopics();

// 夏雨今日AI热选题池
async function ttLoadHot() {
  const box = $("ttHot"), status = $("ttHotStatus");
  if (!box) return;
  try {
    const res = await fetch("/api/toutiao-hot2", { cache: "no-cache" });
    if (!res.ok) throw new Error("http " + res.status);
    const data = await res.json();
    const src = (data.sources || []).map((s) => s.name + (s.ok ? "✓" + s.count : "✗")).join(" · ");
    status.textContent = "更新 " + new Date(data.updated).toLocaleString("zh-CN", { hour12: false }) + " · " + src;
    box.innerHTML = "";
    const list = data.candidates || [];
    if (!list.length) { box.innerHTML = "<li>这一刻各榜没有 AI 相关热点，今天用常青实操/避坑/生活类补齐，不硬蹭。</li>"; return; }
    list.forEach((t, i) => {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = t.url || "#"; a.target = "_blank"; a.rel = "noopener"; a.textContent = t.title;
      li.append((i + 1) + ". ", a, "（" + (t.sources || []).join("、") + "）切入：" + (t.angle || ""));
      box.appendChild(li);
    });
  } catch (e) {
    status.textContent = "热选题池加载失败，刷新再试。";
  }
}
ttLoadHot();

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
  try {
    const r = await fetchTimeout("/api/radar-ticker", null, 12000);
    radarTicker = await r.json();
  } catch (e) { radarTicker = { ok: false, items: [] }; }
  radarRenderTicker();
}
function radarRenderTicker() {
  const el = $("radarTicker");
  if (!el) return;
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
function radarGradeDog(p) {
  const liq = p.liquidity && typeof p.liquidity.usd === "number" ? p.liquidity.usd : null;
  const volH1 = p.volume && typeof p.volume.h1 === "number" ? p.volume.h1 : 0;
  const txH1 = (p.txns && p.txns.h1) || { buys: 0, sells: 0 };
  const ageMs = p.pairCreatedAt ? Date.now() - p.pairCreatedAt : null;
  const reasons = [];
  let grade;
  if (liq == null || liq < 10000) {
    grade = "C";
    reasons.push("流动性过低或缺失，风险检查未过，只记录不推送");
  } else if (liq >= 50000 && volH1 >= 20000 && txH1.buys > txH1.sells) {
    grade = "A";
    reasons.push("单源异动：流动性与 1h 量能达标、买单占优（S 需多源共振，本源最高 A）");
  } else {
    grade = "B";
    reasons.push("通过流动性检查，量能或买卖比未达 A 档，进观察池");
  }
  let risk = "低";
  if (liq == null || liq < 100000 || (ageMs != null && ageMs < 3600000)) risk = "高危";
  else if (liq < 300000) risk = "中";
  return { grade, risk, reasons, liq, volH1, ageMs };
}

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
  if (changed) {
    const order = { S: 0, A: 1, B: 2, C: 3 };
    radarDogs.signals.sort((a, b) => order[a.grade] - order[b.grade] || (b.liquidityUsd || 0) - (a.liquidityUsd || 0));
  }
}
async function radarSecScanQueue() {
  if (!radarDogs || !radarDogs.signals) return;
  const front = radarDogs.signals.filter((s) => s.grade === "A" || s.grade === "B").slice(0, RADAR_SEC.queueScanMax);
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
  const [profiles, boosts] = await Promise.all([
    radarDexJson("https://api.dexscreener.com/token-profiles/latest/v1"),
    radarDexJson("https://api.dexscreener.com/token-boosts/latest/v1").catch(() => []),
  ]);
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
    const addrs = Array.from(byChain[chain].keys()).slice(0, 30);
    if (!addrs.length) continue;
    let pairs = [];
    try {
      pairs = await radarDexJson("https://api.dexscreener.com/tokens/v1/" + chain + "/" + addrs.join(","));
      anyPairs = true;
    } catch (e) { pairs = []; }
    const best = new Map();
    (Array.isArray(pairs) ? pairs : []).forEach((p) => {
      if (!p.baseToken || !p.baseToken.address) return;
      const cur = best.get(p.baseToken.address);
      const liq = (p.liquidity && p.liquidity.usd) || 0;
      if (!cur || liq > ((cur.liquidity && cur.liquidity.usd) || 0)) best.set(p.baseToken.address, p);
    });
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
        sources: Array.from(meta.sources), grade: g.grade, risk: g.risk, reasons: g.reasons,
      });
    });
  }
  // GT new_pools 新池流（四链浏览器直连，失败不拖垮队列）
  const seenKey = new Set(signals.map((s) => radarSecKey(s.chain, s.address)));
  await Promise.all(CHAINS.map(async (chain) => {
    try {
      const r = await radarGtGate(() => fetchTimeout("https://api.geckoterminal.com/api/v2/networks/" + radarGtNetwork(chain) +
        "/new_pools?include=base_token&page=1", { headers: { accept: "application/json;version=20230302" } }, 10000));
      if (!r.ok) return;
      const d = await r.json();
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
          pairCreatedAt: a.pool_created_at ? Date.parse(a.pool_created_at) : null,
        };
        const g = radarGradeDog(fakePair);
        signals.push({
          chain, address: addr, symbol: bt.symbol || (a.name || "?").split(" / ")[0],
          name: bt.name || "", icon: bt.image_url || null, socials: [],
          priceUsd: num(a.base_token_price_usd), liquidityUsd: g.liq,
          marketCap: num(a.market_cap_usd) != null ? num(a.market_cap_usd) : num(a.fdv_usd),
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
          sources: ["GeckoTerminal new_pools 新池流"], grade: g.grade, risk: g.risk, reasons: g.reasons,
        });
      });
    } catch (e) { /* 新池流单链失败如实缺席，不编 */ }
  }));
  if (!anyPairs && !signals.length) throw new Error("DexScreener 直连无返回");
  const order = { S: 0, A: 1, B: 2, C: 3 };
  signals.sort((a, b) => order[a.grade] - order[b.grade] || (b.liquidityUsd || 0) - (a.liquidityUsd || 0));
  return { ok: true, source: "DexScreener 公开 API + GeckoTerminal new_pools（SOL/BSC/Base/ETH，浏览器直连）",
    fetchedAt: new Date().toISOString(),
    note: "单源异动最高 A；S 需聪明钱/博主等独立来源共振。C 级只记录不推送。状态分档：内盘进度<50% 新池 / 50–99% 临近上线 / 100% 已上线 DEX（GT graduation_percentage）；无进度按池龄/流动性近似并标注。",
    signals: signals.slice(0, 80) };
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
    return { n: ex.holderCount, text: "持有人 " + Number(ex.holderCount).toLocaleString("en-US") + "（" + (ex.holderSource || "安全检查") + "）" };
  const info = radarTokenInfo[radarSecKey(s.chain, s.address)];
  if (info && info.holdersCount != null)
    return { n: info.holdersCount, text: "持有人 " + Number(info.holdersCount).toLocaleString("en-US") + "（GeckoTerminal）" };
  return { n: null, text: "持有人待接入" };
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
  if ((s.sources || []).length >= 2) seeParts.push("多源共振 " + s.sources.length + " 源");
  let risk;
  if (sec && !sec.loading && sec.status === "hard") risk = "安全硬伤：" + (sec.hard[0] || "未过") + "，已降 C";
  else if (s.liquidityUsd == null || s.liquidityUsd < 10000) risk = "流动性 " + (s.liquidityUsd == null ? "待接入" : fmtMoney(s.liquidityUsd)) + "，过低易被砸穿";
  else if (sec && !sec.loading && sec.status === "watch") risk = "安全观察项：" + (sec.watch[0] || "");
  else if (!sec) risk = "安全检查未查（展开自动查），未查不等于通过";
  else if (sec.loading) risk = "安全检查中…，结果出来前别动手";
  else if (sec.status === "unknown") risk = "安全检查待接入（源不可达），未查不等于通过";
  else if (buyPct != null && buyPct < 45) risk = "卖单占优（买单仅 " + buyPct + "%），承接弱";
  else if (s.pairCreatedAt && Date.now() - s.pairCreatedAt < 3600000) risk = "链上年龄 " + fmtAge(s.pairCreatedAt) + "，新池波动极大";
  else risk = "安全检查通过；" + s.risk + "风险，仓位按小额口径";
  let next;
  if (s.grade === "C") next = "只记录不碰（C 级只记录不推送）";
  else if (sec && !sec.loading && sec.status === "hard") next = "只记录不碰（安全硬伤）";
  else if (!sec || sec.loading || sec.status === "unknown") next = "观察（安全未查清，先展开看检查）";
  else if (s.changeM5 != null && s.changeM5 <= -10) next = "观察（5m 急跌 " + fmtPct(s.changeM5, 1) + "，等企稳再看）";
  else if (s.grade === "A" || s.grade === "S") next = "可小额试（跳 GMGN 看盘口，本人确认）";
  else next = "观察（等量能或共振确认）";
  return { see: seeParts.join(" · "), risk, next };
}
/* 分级依据数值对照（可回看）：指标实值 vs 阈值；等级与风险两轴分开写。
   规则同 radarGradeDog：流动性<$10k→C；≥$50k且1h量≥$20k且买>卖→A；其余B；S需共振。 */
function radarGradeBasis(s) {
  const liq = s.liquidityUsd, vol = s.volumeH1, buys = s.buysH1, sells = s.sellsH1;
  const m = (v) => v == null ? "待接入" : fmtMoney(v);
  let basis;
  if (liq == null || liq < 10000)
    basis = "流动性 " + m(liq) + " < $10k 门槛 → C（只记录不推送）";
  else if (liq >= 50000 && (vol || 0) >= 20000 && buys != null && sells != null && buys > sells)
    basis = "流动性 " + m(liq) + "≥$50k · 1h量 " + m(vol) + "≥$20k · 买/卖 " + buys + "/" + sells + " → A（单源最高 A，S 需多源共振）";
  else {
    const miss = [];
    if (liq < 50000) miss.push("流动性 " + m(liq) + "<$50k");
    if ((vol || 0) < 20000) miss.push("1h量 " + m(vol) + "<$20k");
    if (buys == null || sells == null) miss.push("买卖笔数待接入");
    else if (buys <= sells) miss.push("买/卖 " + buys + "/" + sells + " 未占优");
    basis = "流动性 " + m(liq) + "≥$10k 过 C 门槛；未达 A：" + (miss.join(" · ") || "—") + " → B 观察";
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
function radarIntervalChangeHtml(s) {
  const rows = [["5m", s.changeM5], ["1h", s.changeH1], ["24h", s.changeH24]]
    .filter((r) => r[1] != null && isFinite(r[1]));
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
  const boost = (s.sources || []).some((x) => /Boost/.test(x));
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
  let statHtml = '<div class="kline-statbar kline-statbar-slim">' +
    "<div><span>最新价</span><strong>" + fmtPrice(lastPrice) + "</strong></div>" +
    "<div><span>5m / 1h涨跌</span><strong>" + chg(s.changeM5) + " / " + chg(s.changeH1) + "</strong></div>" +
    "<div><span>1h成交额</span><strong>" + fmtMoney(s.volumeH1) + "</strong></div></div>";
  let klineHtml = radarTfBarHtml("kline", RADAR_DOG_TFS, tf) + statHtml;
  if (!s.pairAddress) klineHtml += '<div class="radar-empty">K线待接入（无交易池地址）</div>' + radarIntervalChangeHtml(s);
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
  return '<div class="kline-wrap">' + klineHtml + radarDogAiHtml(s) +
    '<div class="sig-detail">' + radarSecHtml(s) + "</div>" + radarRiskStructHtml(s) + radarSameNameHtml(s) +
    '<details class="radar-subfold"><summary>参数与依据（流动性/市值/实例/背书/来源/触发/失效）</summary><div class="sig-detail">' +
    rangeHtml +
    "<div><span>流动性 / 市值</span><div>" + fmtMoney(s.liquidityUsd) + " / " + fmtMoney(s.marketCap) + "</div></div>" +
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
    "<div><span>定级时间</span><div>北京时间 " + bjDateTime(Date.parse((radarDogs && radarDogs.fetchedAt) || "")) + " 拉取定级</div></div>" +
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
  const key = s.chain + ":" + String(s.symbol || "").toLowerCase();
  const d = radarSameName[key];
  if (!d || d.loading) return '<p class="kline-note">同名代币核查中（DexScreener search）…</p>';
  if (!d.ok) return '<p class="kline-note">同名核查源暂不可达（' + escHtml(d.error || "") + '），待接入。</p>';
  const others = (d.items || []).filter((x) => radarSecKey(s.chain, x.address) !== radarSecKey(s.chain, s.address));
  if (!others.length) return '<p class="kline-note">同名核查：' + escHtml(radarChainLabel(s.chain)) + ' 上未发现其他同 symbol 代币（DexScreener search，北京时间 ' + bjDateTime(d.fetchedAtMs) + '）。</p>';
  return '<p class="kline-note">⚠ 同名假币提醒：' + escHtml(radarChainLabel(s.chain)) + ' 上另有 ' + others.length +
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
    const wins = [["5m", s.changeM5], ["1h", s.changeH1], ["24h", s.changeH24]].filter((r) => r[1] != null);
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
  return '<div class="sig-card sig-card-dog"><div class="dog-gate-row">' +
    '<span class="grade grade-' + s.grade + '">' + s.grade + "</span>" +
    '<span class="dog-avatar-wrap"><span class="dog-avatar dog-avatar-fallback" style="background:hsl(' +
      (Array.from(String(s.symbol || "?")).reduce((a, c) => a + c.charCodeAt(0), 0) % 360) + ',45%,32%)">' +
      escHtml(String(s.symbol || "?").slice(0, 1).toUpperCase()) + "</span>" +
      (icon ? '<img class="dog-avatar dog-avatar-img" src="' + escHtml(icon) + '" alt="" loading="lazy" onerror="this.remove()">' : "") + "</span>" +
    '<span class="dog-gate-left"><span class="sig-name" title="' + escHtml((s.name || s.symbol || "") + " (" + (s.symbol || "") + ")") + '">' +
      escHtml(s.name || s.symbol || "?") + (s.name && s.symbol ? ' <small class="sig-ticker">' + escHtml(s.symbol) + "</small>" : "") +
      (radarDogHot(s) ? ' <span class="dog-fire" title="热度：1h量≥$100k 或 1h涨幅≥50%">火</span>' : "") + "</span>" +
    '<span class="dog-gate-sub"><span class="sig-chain">' + escHtml(radarChainLabel(s.chain)) + "</span> 池龄 " + fmtAge(s.pairCreatedAt) + "</span></span>" +
    '<span class="dog-gate-right"><span class="dog-gate-mcap">' + fmtMoney(s.marketCap) + '</span>' +
    '<span class="dog-gate-chg">1h ' + chg(s.changeH1) + "</span></span></div>" +
    '<div class="dog-subrow"><span>1h量 ' + fmtMoney(s.volumeH1) + " · 流动性 " + fmtMoney(s.liquidityUsd) + "</span><span>" + escHtml(holders.text) + "</span>" +
    "<span>最新价 " + fmtPrice(s.priceUsd) + " · 5m " + chg(s.changeM5) + " · 24h " + chg(s.changeH24) + "</span></div>" +
    '<div class="dog-pills"><span class="risk-chip' + riskCls + '">' + s.risk + "风险</span>" +
    '<span class="sig-chip stage-' + st.stage + '">' + st.label +
      (st.grad != null ? " " + st.grad.toFixed(0) + "%" : st.approx ? "（近似）" : "") + "</span>" +
    (recorded || inHoldings ? '<span class="sig-chip ok">持续关注中（本地' + (recorded ? "账本" : "持仓") + "）</span>" : "") +
    "</div>" +
    radarDogMiniHtml(s, pos) +
    '<div class="sig-brief">' +
    '<p><b class="brief-risk">风险</b>' + escHtml(brief.risk) + "</p>" +
    '<p><b class="brief-next">下一步</b>' + escHtml(brief.next) + "</p>" +
    radarAiStrategyHtml(s, brief) + "</div>" +
    (open ? radarDogDetail(s) : "") +
    '<div class="sig-actions"><button type="button" data-radar-open="' + idx + '">' + (open ? "收起 K线" : "展开 K线") + "</button>" +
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
  let html = accountEntry + '<div class="radar-search"><input class="radar-input" id="radarDogsSearch" type="search" autocomplete="off" ' +
    'placeholder="搜币种 / 名称 / 合约地址（已加载信号内过滤）" value="' + escHtml(radarDogsQuery) + '">' +
    (radarDogsQuery ? '<button type="button" data-radar-dogs-search-clear="1">清除</button>' : "") + "</div>";
  html += '<div class="radar-filter">' + chains.map(([k, label]) =>
    '<button type="button" data-radar-dog-chain="' + k + '"' + (radarDogsChainFilter === k ? ' class="on"' : "") + ">" + label + chainCount(k) + "</button>").join("") + "</div>";
  html += '<div class="radar-filter">' + stages.map(([k, label]) =>
    '<button type="button" data-radar-dog-stage="' + k + '"' + (radarDogsStageFilter === k ? ' class="on"' : "") + ">" + label + stageCount(k) + "</button>").join("") + "</div>";
  html += '<div class="radar-filter">' + filters.map(([k, label]) =>
    '<button type="button" data-radar-dog-filter="' + k + '"' + (radarDogsFilter === k ? ' class="on"' : "") + ">" + label + "</button>").join("") +
    '<span class="sig-sub" style="align-self:center">排序</span>' + sorts.map(([k, label]) =>
    '<button type="button" data-radar-dog-sort="' + k + '"' + (radarDogsSort === k ? ' class="on"' : "") + ">" + label + "</button>").join("") + "</div>";
  html += '<h2 class="radar-sec-title">信号队列<small>DexScreener 真实数据 · 每60秒局部刷新</small></h2>' +
    '<p class="dog-live" id="radarDogsUpdated">' + radarDogsUpdatedText() +
    ' · 火标=1h量≥$100k或1h涨≥50% · 聪明钱持有无免费源标待接入</p>';
  if (!radarDogs) html += '<div class="radar-empty">正在拉取 DexScreener 信号…</div>';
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
      : gradeOrder[a.grade] - gradeOrder[b.grade] || (b.liquidityUsd || 0) - (a.liquidityUsd || 0));
    // 展开状态跨刷新保留：仅首次(undefined)自动展开第一张；用户收起(null)不重开；
    // 已展开信号本轮未再出现时用快照置顶保留，K 线/周期/视图都不消失
    if (radarOpenDog === undefined) {
      const first = list.find((x) => x.grade === "A" || x.grade === "B") || list[0];
      radarOpenDog = first ? first.chain + ":" + first.address : null;
    }
    const openNow = radarOpenDog ? (radarDogs.signals || []).find((x) => x.chain + ":" + x.address === radarOpenDog) : null;
    if (openNow) radarOpenDogSnapshot = openNow;
    const chainLabel = radarDogsChainFilter === "all" ? "全部链" : radarChainLabel(radarDogsChainFilter);
    if (radarDogs.staleError)
      html += '<p class="source-line">本轮刷新失败（' + escHtml(radarDogs.staleError) + '），以下为上一轮信号，展开的 K 线保留。</p>';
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
    '<select class="radar-input" id="radarLibType"><option>Alpha 空投</option><option>钱包 TGE</option><option>铸造/Mint</option><option>Launchpool</option><option>Megadrop</option><option>HODLer</option><option>Alpha 代币</option><option>其他</option></select>' +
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

/* ----- 雷达渲染与事件 ----- */
function radarRender() {
  const body = $("radarBody");
  if (!body) return;
  // 板块顺序按决策优先级：打狗信号队列 > 打新窗口 > 套利事件 > 抄底观察 > 账本
  const tabsEl = $("radarTabs");
  if (tabsEl && !tabsEl.dataset.radarOrdered) {
    ["dogs", "launch", "arbitrage", "dip", "ledger"].forEach((k) => {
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
      if (radarOpenDog) radarOpenDogSnapshot = sig; else radarOpenDogSnapshot = null;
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
    if ((radarTab === "arbitrage" || radarTab === "dip") && !radarEdgar) radarFetchEdgar();
    if ((radarTab === "arbitrage" || radarTab === "dip") && !radarStats) radarFetchStats();
    if (radarTab === "arbitrage" && !radarSpread) radarFetchSpread();
    if (radarLS(RADAR_HOLDINGS_KEY).length) radarRefreshHoldingPrices();
    if ((radarTab === "arbitrage" || radarTab === "dip") && radarStockMarket === "us" && !radarGamma[radarGammaSymbol]) radarFetchGamma(radarGammaSymbol);
    if (radarTab === "arbitrage" || radarTab === "dip") radarFetchStock(radarStockSymbolNow());
  }));
radarRender();
radarFetchDogs();
radarFetchTicker();
setInterval(() => {
  const page = $("page-radar");
  if (page && !page.hidden) radarFetchTicker();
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
document.querySelectorAll("#woolTabs [data-wool-view]").forEach((b) =>
  b.addEventListener("click", () => {
    if (b.dataset.woolRegion) { dealRegion = b.dataset.woolRegion; dealCat = "全部"; dealShown = 30; }
    woolShowView(b.dataset.woolView);
    if (b.dataset.woolRegion && dealsData) renderDeals();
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
