"use strict";

/* ---------- 路由 ---------- */
const routes = ["home", "predict", "longshort", "deals", "tutorials"];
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
/* 每日初始分：2026-12-14 起 50；12-15..20 每天50，12-21 为200；之后7天一轮（前6天50，第7天200） */
function dailyInitial(ts) {
  const dayMs = 86400000;
  const bjDay = Math.floor((ts + 8 * 3600 * 1000) / dayMs);
  const anchor = Math.floor(Date.UTC(2026, 11, 15) / dayMs); // 2026-12-15 为本轮第1天
  if (bjDay < anchor) return 50;
  return (bjDay - anchor) % 7 === 6 ? 200 : 50;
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
let openFetchAt = 0;
/* EV 估算：胜率取正确结算口径回测（959局，2026-12-15 15:37 至 12-18 23:37，
   决策价用第2、3根K线收盘均值近似2分半，基准为起始K线收盘价）；
   净赔付比率 0.542 为真实结算样本校准中位（赢净赚押注×0.542，输亏全部押注） */
const NET_PAYOUT_RATIO = 0.542;
function backtestWinRate(absDev) {
  if (absDev >= 0.15) return 0.899; // 138局
  if (absDev >= 0.12) return 0.849; // ≥0.12% 共212局
  if (absDev >= 0.08) return 0.802; // ≥0.08% 共374局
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
    const res = await fetch("https://api.hyperliquid.xyz/info", {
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
  }
  // 开盘价要等起始K线收盘（开盘后1分钟）才定格，之前不取、之后重试直到拿到
  if (openPrice == null && now - roundStart >= 60000 && now - openFetchAt > 3000) {
    openFetchAt = now;
    fetchOpenPrice(roundStart).then(renderPredict);
  }
  const elapsed = now - roundStart;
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
  const stake = Math.round(initial * 0.1);
  $("stake").textContent = stake + " 分（初始 " + initial + "）";

  // EV 估算：决策前按当前偏离预览，锁定后按决策时点偏离；不押为 0
  const evEl = $("evValue");
  const evNote = $("evNote");
  const evDev = lockedDecision && lockedDecision.roundStart === roundStart ? lockedDecision.deviation : dev;
  if (evDev == null) {
    evEl.textContent = "—";
    evEl.className = "";
    evNote.textContent = "期望值估算，非已证实收益";
  } else if (Math.abs(evDev) < 0.12) {
    evEl.textContent = "0 分（不押）";
    evEl.className = "";
    evNote.textContent = "未达 0.12% 门槛，本局不押";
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
      dir: Math.abs(dev) < 0.12 ? "skip" : dev > 0 ? "up" : "down",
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
      "当前偏离 " + fmtPct(dev) + "（预览，会变）。偏离绝对值 ≥0.12% 才模拟押 " + stake +
      " 分，否则本局不押、EV 为 0。";
  } else if (lockedDecision) {
    const d = lockedDecision;
    box.classList.add(d.dir);
    if (d.dir === "skip") {
      tag.textContent = elapsed < CUTOFF_AT ? "本局建议" : "本局已截止";
      main.textContent = "不押";
      sub.textContent = "决策时点偏离 " + fmtPct(d.deviation) + "，未达 0.12% 门槛，这局放过，模拟押 0 分、EV 0。";
    } else {
      tag.textContent = elapsed < CUTOFF_AT ? "本局建议 · 截止前下注" : "本局已截止";
      main.textContent = (d.dir === "up" ? "押涨 ↑" : "押跌 ↓") + " · 模拟押 " + stake + " 分";
      sub.textContent =
        "决策时点偏离 " + fmtPct(d.deviation) + "，顺偏离方向，固定押当日初始分 10%。" +
        "本局 EV 估算 " + fmtSigned(evEstimate(stake, Math.abs(d.deviation))) +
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
    const stake = Math.round(dailyInitial(start) * 0.1);
    let dir = "skip", result = "不押", pnl = 0, ev = 0, betStake = 0;
    if (Math.abs(dev) >= 0.12) {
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
    "口径（TopNod 结算规则）：" + source + " 回溯重建最近 " + rows.length + " 局；开盘价为起始 1 分钟 K 线收盘价，结算比较起始与结束两根 K 线收盘价（相同判涨），实际价格窗口比标注窗口晚 1 分钟。决策价用第 2、3 根 K 线收盘均值近似开盘后 2 分半价格，与实时记录可能有细微差异。模拟盈亏按净赔付比率 0.542 估算（赢 +" +
    "押分×0.542，输 −押分），EV 按回测胜率分档估算，均为估算、非已证实收益；彩池制实际赔付不锁定。";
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
    const res = await fetch(
      "https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=BTCUSDT&period=5m&limit=1"
    );
    if (!res.ok) throw new Error("bn " + res.status);
    const data = await res.json();
    const row = data[data.length - 1];
    const longPct = parseFloat(row.longAccount) * 100;
    const shortPct = parseFloat(row.shortAccount) * 100;
    $("lsRatio").textContent =
      "多头账户 " + longPct.toFixed(1) + "% / 空头账户 " + shortPct.toFixed(1) +
      "%（Binance BTCUSDT，5分钟）";
  } catch (e) {
    $("lsRatio").textContent = "待接入（公开接口暂不可达）";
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
function dealBadges(d) {
  const b = [];
  if (d.priceText) b.push('<span class="badge price">' + esc(d.priceText) + "</span>");
  if (d.discountText) b.push('<span class="badge price">' + esc(d.discountText) + "</span>");
  b.push('<span class="badge">' + esc(d.category) + "</span>");
  if (d.platform && d.platform !== "其他") b.push('<span class="badge grey">' + esc(d.platform) + "</span>");
  if (d.threshold) b.push('<span class="badge warn">' + esc(d.threshold) + "</span>");
  if (d.expiresAt) b.push('<span class="badge warn">' + esc(expiryText(d.expiresAt)) + "</span>");
  return b.join("");
}
function dealSub(d) {
  const parts = [esc(d.source) + (d.sourceCount > 1 ? " 等 " + d.sourceCount + " 个来源" : "")];
  if (d.publishedAt) parts.push(timeAgo(d.publishedAt));
  parts.push("价值分 " + d.score);
  return parts.join(" · ");
}
function topPicks(deals, n) {
  // 今日必薅：按价值分取，同一分类最多 2 条，保证多样性
  const picks = [], perCat = {};
  for (const d of [...deals].sort((a, b) => b.score - a.score)) {
    if ((perCat[d.category] || 0) >= 2) continue;
    picks.push(d); perCat[d.category] = (perCat[d.category] || 0) + 1;
    if (picks.length >= n) break;
  }
  return picks;
}
function renderDeals() {
  if (!dealsData) return;
  const deals = dealsData.deals;
  const upd = new Date(dealsData.updatedAt + 8 * 3600 * 1000);
  const p = (x) => String(x).padStart(2, "0");
  const okCount = dealsData.sources.filter((s) => s.status === "正常").length;
  $("dealsStatus").textContent =
    "共 " + deals.length + " 条情报 · " + okCount + "/" + dealsData.sources.length +
    " 个数据源正常 · 更新于北京时间 " + p(upd.getUTCHours()) + ":" + p(upd.getUTCMinutes());
  $("dealsStatus").classList.remove("err");
  $("dealsMain").hidden = false;

  $("topDeals").innerHTML = topPicks(deals, 6).map((d) =>
    '<a class="top-deal" href="' + esc(d.url) + '" target="_blank" rel="noopener">' +
    '<div class="deal-title">' + esc(d.title) + "</div>" +
    '<div class="deal-meta">' + dealBadges(d) + "</div>" +
    '<div class="deal-sub">' + dealSub(d) + "</div></a>"
  ).join("");

  const expiring = deals.filter((d) => d.expiresAt && d.expiresAt > Date.now())
    .sort((a, b) => a.expiresAt - b.expiresAt).slice(0, 6);
  $("expiringWrap").hidden = !expiring.length;
  $("expiringList").innerHTML = expiring.map((d) =>
    '<a class="expiring-item" href="' + esc(d.url) + '" target="_blank" rel="noopener">' +
    '<span class="deal-title">' + esc(d.title) + "</span>" +
    '<span class="exp-count">' + esc(expiryText(d.expiresAt)) + "</span></a>"
  ).join("");

  const cats = ["全部", ...new Set(deals.map((d) => d.category))];
  $("dealCats").innerHTML = cats.map((c) =>
    '<button class="chip' + (c === dealCat ? " active" : "") + '" data-cat="' + esc(c) + '">' + esc(c) + "</button>"
  ).join("");
  document.querySelectorAll("#dealCats .chip").forEach((el) =>
    el.addEventListener("click", () => { dealCat = el.dataset.cat; dealShown = 30; renderDeals(); })
  );

  $("dealSources").innerHTML = dealsData.sources.map((s) =>
    '<div class="source-row"><span>' + esc(s.name) + "</span>" +
    (s.status === "正常"
      ? '<span class="source-ok">正常 · ' + s.count + " 条</span>"
      : '<span class="source-bad">抓取失败' + (s.error ? "（" + esc(s.error) + "）" : "") + "</span>") +
    "</div>"
  ).join("") +
    '<p style="margin-top:12px">银行、外卖等定向券多在 APP 内发放，公开渠道抓不到；淘宝/京东/拼多多/美团联盟 API 需站长申请密钥后接入。</p>';

  renderDealList();

  // 首页今日必薅
  const home = topPicks(deals, 3);
  if (home.length) {
    $("homeDeals").hidden = false;
    $("homeDealsList").innerHTML = home.map((d) =>
      '<a class="top-deal" href="' + esc(d.url) + '" target="_blank" rel="noopener">' +
      '<div class="deal-title">' + esc(d.title) + "</div>" +
      '<div class="deal-meta">' + dealBadges(d) + "</div>" +
      '<div class="deal-sub">' + dealSub(d) + "</div></a>"
    ).join("");
  }
}
function filteredDeals() {
  const q = $("dealSearch").value.trim().toLowerCase();
  let list = dealsData.deals.filter((d) => {
    if (dealCat !== "全部" && d.category !== dealCat) return false;
    if ($("dealFreeOnly").checked && !d.free) return false;
    if ($("dealTodayOnly").checked && !isTodayDeadline(d.expiresAt)) return false;
    if (q && !(d.title + d.platform + d.category + d.source + (d.summary || "")).toLowerCase().includes(q)) return false;
    return true;
  });
  const sort = $("dealSort").value;
  if (sort === "new") list.sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));
  else if (sort === "hot") list.sort((a, b) => (b.hot || 0) - (a.hot || 0) || b.score - a.score);
  else list.sort((a, b) => b.score - a.score);
  return list;
}
function renderDealList() {
  const list = filteredDeals();
  $("dealsCount").textContent = "筛选后 " + list.length + " 条";
  $("dealList").innerHTML = list.slice(0, dealShown).map((d) =>
    '<article class="deal">' +
    (d.image ? '<img class="deal-thumb" src="' + esc(d.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : "") +
    '<div class="deal-body"><div class="deal-title"><a href="' + esc(d.url) + '" target="_blank" rel="noopener">' +
    esc(d.title) + "</a></div>" +
    '<div class="deal-meta">' + dealBadges(d) + "</div>" +
    '<div class="deal-sub">' + dealSub(d) + "</div></div>" +
    '<a class="deal-go" href="' + esc(d.url) + '" target="_blank" rel="noopener">去看看 →</a></article>'
  ).join("") || '<p class="deals-status">没有符合条件的情报，换个筛选试试。</p>';
  $("dealsMore").hidden = list.length <= dealShown;
}
async function fetchDeals() {
  try {
    const res = await fetch("/api/deals");
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    if (!data.ok || !data.deals || !data.deals.length) throw new Error("empty");
    dealsData = data;
    renderDeals();
  } catch (e) {
    if (!dealsData) {
      $("dealsStatus").textContent = "情报接口暂时连不上，正在自动重试；不会用假数据填充。";
      $("dealsStatus").classList.add("err");
    }
  }
}
["dealSearch", "dealFreeOnly", "dealTodayOnly", "dealSort"].forEach((id) =>
  $(id).addEventListener("input", () => { dealShown = 30; if (dealsData) renderDealList(); })
);
$("dealsMore").addEventListener("click", () => { dealShown += 30; renderDealList(); });

/* ---------- 启动 ---------- */
applyRoute();
renderTutorials();
renderPredict();
fetchLivePrice().then(renderPredict);
fetchLongShort();
setInterval(renderPredict, 250);
setInterval(() => fetchLivePrice().then(renderPredict), 2000);
setInterval(fetchLongShort, 30000);
fetchDeals();
setInterval(fetchDeals, 10 * 60 * 1000);
fetchRecords();
setInterval(fetchRecords, 30000); // 跨局后自动刷新记录（同局内不重复抓）
