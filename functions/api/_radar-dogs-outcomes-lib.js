// 打狗信号结果跟踪（A/B 命中记录）：存储 2026-12-28 起 Supabase 快照为主
// （env SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY，服务端 PostgREST，口径同
// _hub-lib hubRest：apikey+Bearer+Accept/Content-Profile），kvdb.io 同 bucket
// key radar-dogs-outcomes-v1 降为兜底（CF 出口打 kvdb 429 自我维持，见下方
// 存储层注释）。Supabase 未配置时仍走 kvdb，行为与旧版一致。
// 设计口径（写死、前端同文案）：
// - 触发：信号首次以 A/B（非 stale、Dex 主池价源）出现记触发价/时间/等级；
//   GT 单池未跨源复核不触发（价源口径不一致，FCR 教训），复核成 Dex 主池后才记。
//   cron claim 含付费推广 A/B（如 INFI Boost B）但 record.promoted=true 明示、
//   summary 单列 promotedTriggered，复盘可剔除，不与自然信号混算。
// - 采样：后续每轮（后端 radar-dogs 或前端 POST /api/radar-dogs-outcomes，
//   服务端用 Dex 主池价复核）同合约价格回写；单记录采样间隔 ≥5 分钟，
//   是轮次采样不是逐笔/K线极值，最大涨/回撤为「采样口径」如实标注。
// - 窗口：1h/6h/24h 各记窗口内采样最大涨幅 maxGainPct、最大回撤
//   maxDrawdownPct（相对触发价的最低采样涨跌，负数）、末值、采样数；
//   窗口到期标 complete。hit20=窗口内采样曾达 +20%，drawdown20=曾跌 -20%
//   （复盘阈值，非收益承诺/非喊单）。
// - 汇总只统计已到期窗口（complete），未到期不进命中率分母；样本数明示。
// - 记录上限 300 条、保留 7 天（到期且超 7 天淘汰）；读写失败不阻断信号队列，
//   有旧快照回 stale summary 明示、没有才 ok:false，前端标待接入不编命中率。
import { OUTCOMES_KVDB_SEED } from "./_radar-dogs-outcomes-seed.js";

const KV_BASE = "https://kvdb.io/ECbA2cUeQ6NNwHRrKN7ezo";
const OUTCOMES_URL = KV_BASE + "/radar-dogs-outcomes-v1";
const TTL_SEC = 30 * 24 * 3600;
const MAX_RECORDS = 300;
const KEEP_MS = 7 * 24 * 3600000;
export const OUTCOME_HORIZONS = [["h1", 3600000], ["h6", 6 * 3600000], ["h24", 24 * 3600000]];
export const OUTCOME_CHAINS = ["solana", "bsc", "base", "ethereum"];

export function outcomeKey(chain, address) {
  if (!OUTCOME_CHAINS.includes(chain) || !address) return null;
  const addr = String(address).trim();
  if (!/^[A-Za-z0-9]{20,64}$/.test(addr)) return null;
  return chain + ":" + (chain === "solana" ? addr : addr.toLowerCase());
}

function blankHorizons() {
  const h = {};
  OUTCOME_HORIZONS.forEach(([k]) => {
    h[k] = { maxGainPct: 0, maxDrawdownPct: 0, lastPct: 0, samples: 1,
      complete: false, hit20: false, drawdown20: false };
  });
  return h;
}

/* 纯函数（单测覆盖）：records 为 {key: record}；triggers 为本轮 A/B 触发候选
   [{chain,address,symbol,pairAddress,grade,priceUsd}]（调用方已过滤推广/stale/
   价源并服务端复核）；prices 为同合约最新价 [{chain,address,priceUsd}]
   （含已降 C 的，仍回写结果）。返回 {records, changed, added}，不改入参。 */
export function applyOutcomeSamples(recordsIn, triggers, prices, nowMs) {
  const now = nowMs || Date.now();
  const records = {};
  Object.entries(recordsIn || {}).forEach(([k, v]) => {
    if (v && typeof v === "object" && v.triggerPrice > 0 && isFinite(v.triggeredAt))
      records[k] = JSON.parse(JSON.stringify(v));
  });
  let changed = false, added = 0, sampled = 0; const sampledKeys = [], throttledKeys = [], carryKeys = [];
  (triggers || []).forEach((t) => {
    const k = outcomeKey(t.chain, t.address);
    if (!k || !(t.priceUsd > 0) || (t.grade !== "A" && t.grade !== "B")) return;
    const cur = records[k];
    // 已有未到期记录不重置触发价；到期（>24h）后再次 A/B 记新一轮 episode
    if (cur && now - cur.triggeredAt <= 24 * 3600000) return;
    records[k] = { key: k, chain: t.chain, address: t.address,
      symbol: t.symbol || "?", pairAddress: t.pairAddress || null,
      grade: t.grade, promoted: !!t.promoted,
      triggerPrice: t.priceUsd, triggeredAt: now,
      triggerLiquidityUsd: t.liquidityUsd > 0 ? t.liquidityUsd : null,
      lastLiquidityUsd: t.liquidityUsd > 0 ? t.liquidityUsd : null,
      liquidityCrash: false, priceZero: false,
      lastPrice: t.priceUsd, lastSampledAt: now, samples: 1,
      episode: cur ? (cur.episode || 1) + 1 : 1, horizons: blankHorizons() };
    changed = true; added++;
  });
  (prices || []).forEach((p) => {
    const k = outcomeKey(p.chain, p.address);
    const r = k && records[k];
    // 价归零必须采样记-100%(RUSHPAD教训:旧版>0过滤把归零样本吞掉,账本假装没亏满)
    if (!r || p.priceUsd == null || !(p.priceUsd >= 0)) return;
    if (now - r.triggeredAt > 24 * 3600000) return; // 24h 后不再采样
    if (now - (r.lastSampledAt || 0) < 5 * 60000) { throttledKeys.push(k); return; } // 节流未写入,不算sampled
    // 旧价carry:主池抽干(liq<=1)且报价与上一样本逐字相同=死池冻结价,
    // 标carry_stale不刷lastSampledAt/不增samples(13:22 Chndrg/HAVSTOP核实:
    // Dex真报价但liq0/0成交;INFI liq27万同价属真采样不carry)。
    if (p.priceUsd === r.lastPrice && p.liquidityUsd != null && p.liquidityUsd <= 1) {
      if (!r.priceCarry) { r.priceCarry = true; r.carrySince = r.lastSampledAt; changed = true; }
      r.lastPriceSource = p.priceSource || r.lastPriceSource || null;
      carryKeys.push(k); return;
    }
    const pct = Math.max(-100, (p.priceUsd / r.triggerPrice - 1) * 100);
    r.lastPrice = p.priceUsd; r.lastSampledAt = now; r.samples = (r.samples || 1) + 1;
    r.priceCarry = false; r.carrySince = null; r.lastPriceSource = p.priceSource || null;
    if (p.priceUsd === 0) r.priceZero = true;
    if (p.liquidityUsd != null && p.liquidityUsd >= 0) {
      r.lastLiquidityUsd = p.liquidityUsd;
      if ((r.triggerLiquidityUsd > 0 && p.liquidityUsd <= r.triggerLiquidityUsd * 0.3) ||
          p.liquidityUsd <= 1)
        r.liquidityCrash = true; // 骤降≥70%或主池抽干(liq<=1)
    }
    OUTCOME_HORIZONS.forEach(([hk, ms]) => {
      if (now - r.triggeredAt > ms) return; // 窗口外采样不进该窗口极值
      const h = r.horizons[hk];
      h.maxGainPct = Math.max(h.maxGainPct, pct);
      h.maxDrawdownPct = Math.min(h.maxDrawdownPct, pct);
      h.lastPct = pct; h.samples = (h.samples || 1) + 1;
      h.hit20 = h.maxGainPct >= 20; h.drawdown20 = h.maxDrawdownPct <= -20;
    });
    changed = true; sampled++; sampledKeys.push(k);
  });
  // 到期标记 + 淘汰（>7 天）；到期标记变化也需写回
  Object.keys(records).forEach((k) => {
    const r = records[k];
    if (now - r.triggeredAt > KEEP_MS) { delete records[k]; changed = true; return; }
    OUTCOME_HORIZONS.forEach(([hk, ms]) => {
      const done = now - r.triggeredAt >= ms;
      if (r.horizons[hk].complete !== done) { r.horizons[hk].complete = done; changed = true; }
    });
  });
  const keys = Object.keys(records).sort((a, b) => records[b].triggeredAt - records[a].triggeredAt);
  keys.slice(MAX_RECORDS).forEach((k) => { delete records[k]; changed = true; });
  return { records, changed, added, sampled, sampledKeys, throttledKeys, carryKeys };
}

/* 纯函数：汇总只算已到期窗口；命中率分母明示，未到期单列 open。
   付费推广触发（promoted，如 INFI Boost B）单列 promotedTriggered，
   不计入自然 A/B 的 triggered/byGrade/open/horizons 命中统计。 */
/* 纯函数:止损档位回测对照(同批自然A/B记录,每笔10U,成本2%)。
   stopPct=null无止损;-20/-50为采样回撤触及即按该档结算(假设能成交,
   撤池跳空实际可能亏满-100%,RUSHPAD rawExit=-100即此例)。 */
export function paperStopBacktest(list, nowMs, stops) {
  const now = nowMs || Date.now();
  return (stops || [null, -20, -50]).map((stopPct) => {
    let pnl = 0, settledPnl = 0, settled = 0, stoppedOut = 0, wins = 0;
    (list || []).forEach((r) => {
      const isSettled = now - r.triggeredAt >= 24 * 3600000;
      const exitPct = isSettled && r.horizons && r.horizons.h24
        ? r.horizons.h24.lastPct
        : (r.lastPrice > 0 ? (r.lastPrice / r.triggerPrice - 1) * 100 : -100);
      const dd = r.horizons && r.horizons.h24 ? r.horizons.h24.maxDrawdownPct : exitPct;
      const deadPool = r.lastLiquidityUsd != null && r.lastLiquidityUsd <= 1; // 死池:撤池无法成交,冻结价+67%是假象
      const hit = deadPool || (stopPct != null && (dd <= stopPct || r.liquidityCrash || r.priceZero || (stopPct === -20 && isStoppedOutRecord(r))));
      if (hit) stoppedOut++;
      const eff = deadPool ? -100 : hit ? stopPct : Math.max(-100, exitPct); // 死池一律-100压力口径,不按stopPct/冻结价
      const net = Math.max(-100, eff - 2);
      pnl += 10 * net / 100;
      if (isSettled) { settled++; settledPnl += 10 * net / 100; if (net > 0) wins++; }
    });
    return { stopPct, trades: (list || []).length, settled, stoppedOut,
      pnlUsd: +pnl.toFixed(4), settledPnlUsd: +settledPnl.toFixed(4),
      settledWinRate: settled ? wins / settled : null };
  });
}
/* 已止损判定(与 paperLedger 同口径):回撤触及-20%/流动性骤降/价归零。
   止损即平仓,不再进采样 wanted 分母(死池价源天然缺价会拖 partial)。 */
export function isStoppedOutRecord(r) {
  if (!r || !(r.triggerPrice > 0)) return false;
  const exitPct = r.lastPrice > 0 ? (r.lastPrice / r.triggerPrice - 1) * 100 : -100;
  const dd = r.horizons && r.horizons.h24 ? r.horizons.h24.maxDrawdownPct : exitPct;
  // lastLiquidityUsd<=1:主池已抽干(Chndrg/HAVSTOP liq~0价冻结),liquidityCrash止损移出
  return dd <= -20 || !!r.liquidityCrash || !!r.priceZero ||
    (r.lastLiquidityUsd != null && r.lastLiquidityUsd <= 1);
}
export function summarizeOutcomes(recordsIn, nowMs) {
  const now = nowMs || Date.now();
  const all = Object.values(recordsIn || {})
    .filter((r) => r && r.triggerPrice > 0)
    .sort((a, b) => b.triggeredAt - a.triggeredAt);
  const list = all.filter((r) => !r.promoted);
  const byGrade = {};
  ["A", "B"].forEach((g) => { byGrade[g] = { triggered: 0 }; });
  const horizons = {};
  OUTCOME_HORIZONS.forEach(([hk, ms]) => {
    const done = list.filter((r) => now - r.triggeredAt >= ms && r.horizons && r.horizons[hk]);
    const med = (vals) => {
      if (!vals.length) return null;
      const v = vals.slice().sort((a, b) => a - b);
      return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
    };
    horizons[hk] = { complete: done.length,
      hit20: done.filter((r) => r.horizons[hk].hit20).length,
      hit20Rate: done.length ? done.filter((r) => r.horizons[hk].hit20).length / done.length : null,
      drawdown20: done.filter((r) => r.horizons[hk].drawdown20).length,
      medianMaxGainPct: med(done.map((r) => r.horizons[hk].maxGainPct)),
      medianMaxDrawdownPct: med(done.map((r) => r.horizons[hk].maxDrawdownPct)) };
  });
  list.forEach((r) => { if (byGrade[r.grade]) byGrade[r.grade].triggered++; });
  // 模拟盘逐笔扣成本账本:自然A/B每笔固定10U,触发价入场,
  // h24到期按窗口末采样价结算,未到期盯市;往返成本2%(费+滑点假设,明示非实测)。
  const PAPER_STAKE = 10, PAPER_COST_PCT = 2, PAPER_STOP_PCT = -20;
  const paperTrades = list.map((r) => {
    const settled = now - r.triggeredAt >= 24 * 3600000;
    const exitPct = settled && r.horizons && r.horizons.h24
      ? r.horizons.h24.lastPct
      : (r.lastPrice > 0 ? (r.lastPrice / r.triggerPrice - 1) * 100 : 0);
    // 止损规则:采样回撤触及-20%或流动性骤降≥70%/价归零即按-20%止损结算
    // (采样口径假设能成交;撤池跳空实际可能无法成交、亏满-100%,明示不美化)。
    // 未止损的归零样本exit=-100,净亏封顶-100%(不亏超本金,旧版-102%已修)。
    const dd = r.horizons && r.horizons.h24 ? r.horizons.h24.maxDrawdownPct : exitPct;
    const stoppedOut = isStoppedOutRecord(r);
    const effExit = stoppedOut ? PAPER_STOP_PCT : Math.max(-100, exitPct); // 触发即离场,反弹不回补
    const netPct = Math.max(-100, effExit - PAPER_COST_PCT);
    return { symbol: r.symbol, grade: r.grade, triggeredAt: r.triggeredAt,
      stakeUsd: PAPER_STAKE, exitPct: +effExit.toFixed(2),
      rawExitPct: +Math.max(-100, exitPct).toFixed(2), stoppedOut,
      liquidityCrash: !!r.liquidityCrash, priceZero: !!r.priceZero,
      lastLiquidityUsd: r.lastLiquidityUsd ?? null,
      // 止损原因复盘:Hedwig类价-99.9%+流动性归零=撤池/rug,止损价假设能成交
      stopReason: !stoppedOut ? null
        : r.priceZero ? "price_zero"
        : (r.lastLiquidityUsd === 0 && exitPct <= -90) ? "liquidity_zero_rug"
        : r.liquidityCrash ? "liquidity_crash" : "drawdown_20",
      costPct: PAPER_COST_PCT, netPct: +netPct.toFixed(2),
      pnlUsd: +(PAPER_STAKE * netPct / 100).toFixed(4), settled };
  });
  const paperSettled = paperTrades.filter((t) => t.settled);
  const paperLedger = { stakeUsd: PAPER_STAKE, costPct: PAPER_COST_PCT,
    stopLossPct: PAPER_STOP_PCT,
    stoppedOut: paperTrades.filter((t) => t.stoppedOut).length,
    trades: paperTrades.length, settled: paperSettled.length,
    // open 只算未结算且未止损的活仓;已止损单列 closedStopped 不再采样
    closedStopped: paperTrades.filter((t) => t.stoppedOut && !t.settled).length,
    open: paperTrades.filter((t) => !t.settled && !t.stoppedOut).length,
    settledPnlUsd: +paperSettled.reduce((s, t) => s + t.pnlUsd, 0).toFixed(4),
    markToMarketPnlUsd: +paperTrades.reduce((s, t) => s + t.pnlUsd, 0).toFixed(4),
    settledWinRate: paperSettled.length
      ? paperSettled.filter((t) => t.pnlUsd > 0).length / paperSettled.length : null,
    deadPoolCount: paperTrades.filter((t) => t.lastLiquidityUsd != null && t.lastLiquidityUsd <= 1).length,
    // 死池按净-100%重算的最坏盯市(其余笔同paperLedger口径)
    deadPoolWorstCasePnlUsd: +paperTrades.reduce((sum, t) => sum + ((t.lastLiquidityUsd != null && t.lastLiquidityUsd <= 1) ? -PAPER_STAKE : t.pnlUsd), 0).toFixed(4),
    gradeBreakdown: Object.fromEntries(["A", "B"].map((g) => {
      const ts = paperTrades.filter((t) => t.grade === g);
      return [g, { trades: ts.length,
        stopped: ts.filter((t) => t.stoppedOut).length,
        open: ts.filter((t) => !t.settled && !t.stoppedOut).length,
        mtmPnlUsd: +ts.reduce((sum, t) => sum + t.pnlUsd, 0).toFixed(4) }];
    })),
    backtest: paperStopBacktest(list, now),
    note: "模拟账本:每笔10U触发价入场,h24末采样价结算,往返成本2%假设(费+滑点,非实测);止损-20%(采样回撤触及/流动性骤降≥70%/价归零按-20%结算,假设能成交,撤池跳空实际可能亏满-100%);净亏封顶-100%;backtest为同批记录无止损/-20%/-50%三档对照(采样口径;死池lastLiquidityUsd<=1一律按-100%压力口径计,撤池无法成交,不按冻结价/止损档美化;deadPoolWorstCasePnlUsd同口径);未到期为盯市不算已实现;样本<100不谈策略正收益",
    recentTrades: paperTrades.slice(0, 20) };
  return { triggered: list.length, paperLedger,
    totalTriggered: all.length,
    promotedTriggered: all.filter((r) => r.promoted).length,
    promotedOpen: all.filter((r) => r.promoted &&
      now - r.triggeredAt < 24 * 3600000).length,
    // open 与 paperLedger.open 同口径:未到期且未止损活仓;含止损另列
    open: list.filter((r) => now - r.triggeredAt < 24 * 3600000 && !isStoppedOutRecord(r)).length,
    openIncludingStopped: list.filter((r) => now - r.triggeredAt < 24 * 3600000).length,
    byGrade, horizons,
    note: "触发价为首次 A/B（Dex主池价源）采样价；triggered/byGrade/horizons 只计自然 A/B，付费推广单列 promotedTriggered 不计入；1/6/24h 最大涨/回撤为≥5分钟轮次采样口径，非逐笔极值；hit20=窗口内采样曾达+20%，只统计已到期窗口，未到期不进分母。复盘用，非收益承诺。",
    recent: all.slice(0, 20), tracks: all.slice(0, 20) };
}

/* ---------- 存储层：Supabase 快照为主，kvdb 兜底（2026-12-28） ----------
   背景：CF 出口共享 IP 打 kvdb.io 持续 429，GET/POST 采样恢复不了。
   主存：Supabase PostgREST（env SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY，
   只服务端，请求头口径同 _hub-lib hubRest）。
   - 专用表 hub.snapshots(key,payload jsonb,updated_at) 单行 upsert，
     DDL 见 hub/db/migrations/0004_hub_snapshots.sql，需主管在 SQL Editor
     执行（本代码不跑 DDL）；表未建（404/PGRST205/42P01）时自动降到
     现有 alpha_radar.snapshot_runs（detail jsonb 存快照，append-only，
     target_id=radar-dogs-outcomes 隔离，不进 snapshot 目标清单/公开 API），
     DDL 落地后 30 分钟内 isolate 自动切回专用表。alpha 快照写入节流
     ≥10 分钟（新触发除外），防 append-only 表被采样行刷爆；专用表
     upsert 无此问题、每次 changed 都写。
   - kvdb 降兜底：Supabase 未配置/失败/无快照时才读；Supabase 写成功后
     至多每 30 分钟 waitUntil 镜像一份到 kvdb 保兜底新鲜，不再每轮打。
   - 快照 payload 统一 {v:1,key,savedAt,records}；kvdb 旧格式（裸 records）
     兼容解析，savedAt 未知按 0 处理（新旧比较时让位于带时间戳的快照）。
   - 退避负缓存：kvdb 与 Supabase 各自指数退避（120s 起、翻倍、封顶
     15min），窗口内不打上游；有 isolate 旧记录回 stale 明示，不假新鲜。
   - stale 口径：降级兜底（旧缓存/镜像）或快照保存时间距今 >30 分钟
     （正常采样 ≤15 分钟一轮）标 stale 并回 savedAt/age，前端明示。
   - 空主存/无变化心跳（2026-12-28 修）：旧版只在 records 变化或读自
     kvdb 时写，Supabase snapshot_runs 为空且本轮无 A/B 过硬门槛时
     POST 永不落库、GET 恒 stale；现空快照（savedAt 无）或快照龄
     >20 分钟时 syncOutcomes 强制把当前真实 records（可为空集，
     mergePending 保留）回写主存刷新 savedAt，不编触发/采样，
     records 内 lastSampledAt 不变。
   - 空快照/待合并（2026-12-28 补充）：主存无行或 records 为空且
     mergePending（旧 kvdb 账本未迁）一律 degraded+stale，不冒充
     新鲜空账本；旧 9 条经 _radar-dogs-outcomes-seed 原样种子在
     mergePending 时并入、随 sync 写回 Supabase 保留账本，
     mergePending 不清（kvdb 可达后仍合并更新采样才清）。
     mergePending 的 kvdb 合并探针每 isolate 至多 30 分钟一次
     （叠加失败退避），不每次读都打 kvdb 加重 429；mergePending
     期间禁止 kvdb 镜像/直写覆盖未迁旧账本。 */
export const OUTCOMES_SNAPSHOT_KEY = "radar-dogs-outcomes-v1";
export const OUTCOMES_CACHE_MS = 240000;
export const OUTCOMES_NEG_MS = 120000;
export const OUTCOMES_STALE_MS = 30 * 60000;
export const OUTCOMES_REFRESH_MS = 20 * 60000;
export const OUTCOMES_MERGE_PROBE_MS = 30 * 60000;
const OUTCOMES_BACKOFF_MAX_MS = 15 * 60000;
const DEDICATED_MISSING_MS = 30 * 60000;
const ALPHA_SNAPSHOT_MIN_MS = 5 * 60000; // 2026-12-28降5m:hub每15m一轮,10m节流曾使10:47轮距上写9m40s被deferred,savedAt不刷新
const KV_MIRROR_MIN_MS = 30 * 60000;
const SNAPSHOT_HEAL_MS = 45 * 60000;

/** 纯函数：连续失败 n 次的负缓存退避（120s 起翻倍封顶 15min）。 */
export function outcomeBackoffMs(failCount) {
  const n = Math.max(1, Math.floor(failCount) || 1);
  return Math.min(OUTCOMES_NEG_MS * 2 ** (n - 1), OUTCOMES_BACKOFF_MAX_MS);
}

/** 纯函数：快照 payload 归一化。兼容 {v,savedAt,records} 与 kvdb 裸 records。 */
export function parseOutcomeSnapshot(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (raw.records && typeof raw.records === "object" && !Array.isArray(raw.records))
    return { records: raw.records,
      savedAt: Number.isFinite(raw.savedAt) ? raw.savedAt : 0,
      mergePending: !!raw.kvdbMergePending };
  return { records: raw, savedAt: 0, mergePending: false };
}
export function outcomeSnapshotPayload(records, savedAt, mergePending) {
  return { v: 1, key: OUTCOMES_SNAPSHOT_KEY, savedAt, records,
    ...(mergePending ? { kvdbMergePending: true } : {}) };
}
/** 纯函数：kvdb 历史并入 Supabase 快照（同 key 高 episode 优先，
    同 episode 保留更早触发的原始记录，不重置触发价）。 */
export function mergeOutcomeRecords(primary, secondary) {
  const out = { ...(secondary || {}) };
  Object.entries(primary || {}).forEach(([k, r]) => {
    const old = out[k];
    if (!old) { out[k] = r; return; }
    const epR = r.episode || 1, epO = old.episode || 1;
    if (epR > epO || (epR === epO && r.triggeredAt < old.triggeredAt)) out[k] = r;
  });
  return out;
}
/** 纯函数：PostgREST 表/视图不存在（专用表 DDL 未跑）判定。 */
export function isMissingTableError(status, code) {
  return status === 404 || code === "PGRST205" || code === "42P01" ||
    code === "PGRST106";
}

function supabaseConfigured(env) {
  return !!(env && typeof env.SUPABASE_URL === "string" && env.SUPABASE_URL.trim() &&
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" &&
    env.SUPABASE_SERVICE_ROLE_KEY.trim());
}

let cacheRecords = null, cacheAt = 0, cacheSource = null, cacheSavedAt = 0;
let cacheMergePending = false, cacheMerged = false, cacheSeeded = false;
let cacheEmpty = false, cacheDegraded = false, cacheError = null;
let lastTrackAt = 0, lastKvMirrorAt = 0, lastAlphaWriteAt = 0;
let lastKvMergeProbeAt = 0;
// 迁移种子开关: undefined=生产真种子; 单测 reset 后默认关, 显式开启。
let seedOverride;
let kvFailCount = 0, kvFailUntil = 0, supaFailCount = 0, supaFailUntil = 0;
let dedicatedMissingUntil = 0;
/** 单测隔离模块状态用（生产不调用）。 */
export function _resetOutcomesStoreForTest() {
  cacheRecords = null; cacheAt = 0; cacheSource = null; cacheSavedAt = 0;
  cacheMergePending = false; cacheMerged = false; cacheSeeded = false;
  cacheEmpty = false; cacheDegraded = false; cacheError = null;
  lastTrackAt = 0; lastKvMirrorAt = 0; lastAlphaWriteAt = 0;
  lastKvMergeProbeAt = 0; seedOverride = null;
  kvFailCount = 0; kvFailUntil = 0; supaFailCount = 0; supaFailUntil = 0;
  dedicatedMissingUntil = 0;
}
/** 单测用: undefined=真种子, 对象=自定义种子, null=关（生产不调用）。 */
export function _setOutcomesSeedForTest(v) { seedOverride = v; }
function activeSeed() {
  return seedOverride === undefined ? OUTCOMES_KVDB_SEED : seedOverride;
}
function setCache(records, source, savedAt, now, extra) {
  cacheRecords = records; cacheAt = now; cacheSource = source;
  cacheSavedAt = savedAt || 0;
  cacheMergePending = !!(extra && extra.mergePending);
  cacheMerged = !!(extra && extra.merged);
  cacheSeeded = !!(extra && extra.seeded);
  cacheEmpty = !!(extra && extra.empty);
  cacheDegraded = !!(extra && extra.degraded);
  cacheError = (extra && extra.error) || null;
}
function snapshotMeta(records, source, savedAt, now, extra) {
  const ageMs = savedAt ? Math.max(0, now - savedAt) : null;
  // 空快照（主存无行）或空 records 且旧账本待合并: degraded+stale,
  // 不把未迁移的空集冒充新鲜账本。
  const emptySnap = !!(extra && extra.empty) ||
    (!Object.keys(records || {}).length && !!(extra && extra.mergePending));
  return { records, source, savedAt: savedAt || null,
    snapshotAgeSec: ageMs == null ? null : Math.round(ageMs / 1000),
    stale: emptySnap || !!(extra && extra.stale) ||
      (ageMs != null && ageMs > OUTCOMES_STALE_MS),
    degraded: emptySnap || !!(extra && extra.degraded),
    error: (extra && extra.error) || null,
    mergePending: !!(extra && extra.mergePending),
    merged: !!(extra && extra.merged),
    seeded: !!(extra && extra.seeded),
    empty: !!(extra && extra.empty) };
}

async function timedFetch(fetchImpl, url, init) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try { return await fetchImpl(url, { ...init, signal: ctrl.signal }); }
  finally { clearTimeout(timer); }
}
async function kvFetch(fetchImpl, url, init) {
  return timedFetch(fetchImpl, url, { ...init,
    headers: { "User-Agent": "Mozilla/5.0 ActNow", "Cache-Control": "no-cache" } });
}
/* Supabase PostgREST 请求（同 hubRest 头口径；schema 走 Accept/Content-Profile）。
   非 2xx 抛带 status/pgCode 的 Error，表未建由调用方 isMissingTableError 分流。 */
async function supaFetch(env, fetchImpl, schema, method, path, body, prefer) {
  const base = String(env.SUPABASE_URL).trim().replace(/\/+$/, "");
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY).trim();
  let res;
  try {
    res = await timedFetch(fetchImpl, base + "/rest/v1/" + path, {
      method,
      headers: { apikey: key, Authorization: "Bearer " + key,
        "Accept-Profile": schema, "Content-Profile": schema,
        "Content-Type": "application/json", accept: "application/json",
        ...(prefer ? { Prefer: prefer } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (e) {
    const err = new Error("supabase-unreachable:" +
      String((e && e.message) || e).slice(0, 120));
    err.status = null; throw err;
  }
  const text = await res.text().catch(() => "");
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
  if (!res.ok) {
    const err = new Error("supabase-http-" + res.status +
      (data && data.code ? ":" + data.code : ""));
    err.status = res.status;
    err.pgCode = data && data.code ? String(data.code) : null;
    throw err;
  }
  return data;
}

async function readSupabaseSnapshot(env, fetchImpl, now) {
  // 专用表优先；DDL 未跑（表缺失）30 分钟内不再探，降 alpha 现有表。
  if (now >= dedicatedMissingUntil) {
    try {
      const rows = await supaFetch(env, fetchImpl, "hub", "GET",
        "snapshots?key=eq." + encodeURIComponent(OUTCOMES_SNAPSHOT_KEY) +
        "&select=payload,updated_at&limit=1");
      const row = Array.isArray(rows) ? rows[0] : null;
      if (row) {
        const snap = parseOutcomeSnapshot(row.payload);
        if (snap) return { ...snap,
          savedAt: snap.savedAt || Date.parse(row.updated_at) || 0,
          source: "supabase hub.snapshots" };
      }
      // 表在但无快照：主存可达的空快照（kvdb 可达时旧记录作种子，
      // kvdb 429 时以空起步写回主存恢复采样，不卡死在读失败）
      return { records: {}, savedAt: 0, empty: true, mergePending: true,
        source: "supabase hub.snapshots(empty)" };
    } catch (e) {
      if (!isMissingTableError(e.status, e.pgCode)) throw e;
      dedicatedMissingUntil = now + DEDICATED_MISSING_MS;
    }
  }
  const rows = await supaFetch(env, fetchImpl, "alpha_radar", "GET",
    "snapshot_runs?target_id=eq.radar-dogs-outcomes&status=eq.ok" +
    "&select=detail,created_at&order=id.desc&limit=1");
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return { records: {}, savedAt: 0, empty: true, mergePending: true,
    source: "supabase alpha_radar.snapshot_runs(empty)" };
  const snap = parseOutcomeSnapshot(row.detail);
  if (!snap) return { records: {}, savedAt: 0, empty: true, mergePending: true,
    source: "supabase alpha_radar.snapshot_runs(empty)" };
  return { ...snap, savedAt: snap.savedAt || Date.parse(row.created_at) || 0,
    source: "supabase alpha_radar.snapshot_runs" };
}

async function readKvSnapshot(fetchImpl) {
  const r = await kvFetch(fetchImpl, OUTCOMES_URL + "?t=" + Date.now());
  if (r.status === 404) return { records: {}, savedAt: 0, source: "kvdb radar-dogs-outcomes-v1" };
  if (!r.ok) throw new Error("kvdb-http-" + r.status);
  const snap = parseOutcomeSnapshot(JSON.parse(await r.text()));
  if (!snap) throw new Error("kvdb-bad-payload");
  return { ...snap, source: "kvdb radar-dogs-outcomes-v1" };
}

/* 读快照：isolate 缓存(240s) -> Supabase -> kvdb 兜底 -> isolate 旧缓存 stale。
   Supabase 快照超 45 分钟未更新时 best-effort 对一次 kvdb（退避窗口内不打），
   取 savedAt 新者并在下次写时回种子 Supabase，治 Supabase 故障期 kvdb 独写分叉。
   全失败且无旧缓存才抛（error 含各源原因，kvdb-only 时保持旧错误串）。 */
export async function readOutcomeSnapshot(env, opts) {
  const now = (opts && opts.now) || Date.now();
  const fetchImpl = (opts && opts.fetchImpl) || globalThis.fetch;
  // GET 一致性(2026-12-28主管核验):不同 isolate 的 240s 缓存版本不同,
  // 连读在新旧 savedAt 间跳动。opts.noCache 绕 isolate 快照缓存直读
  // Supabase(缓存只留写入/内部读);opts.cacheTtlMs 可缩 TTL(如15000)。
  const cacheTtlMs = opts && opts.noCache ? 0
    : (opts && Number.isFinite(opts.cacheTtlMs) ? opts.cacheTtlMs
      : OUTCOMES_CACHE_MS);
  if (cacheRecords && cacheTtlMs > 0 && now - cacheAt < cacheTtlMs)
    return snapshotMeta(cacheRecords, cacheSource, cacheSavedAt, now,
      { mergePending: cacheMergePending, merged: cacheMerged,
        seeded: cacheSeeded, empty: cacheEmpty,
        degraded: cacheDegraded, error: cacheError });
  const errors = [];
  let supaSnap = null;
  if (supabaseConfigured(env)) {
    if (now < supaFailUntil && !(opts && opts.noCache))
      errors.push("supabase-negative-cache");
    else {
      try {
        supaSnap = await readSupabaseSnapshot(env, fetchImpl, now);
        supaFailCount = 0; supaFailUntil = 0;
      } catch (e) {
        supaFailCount++; supaFailUntil = now + outcomeBackoffMs(supaFailCount);
        errors.push(String((e && e.message) || e));
      }
    }
  }
  // 旧 kvdb 9 条种子并入（仅 mergePending; kvdb 429 期间保账本,
  // 下次 sync 写回 Supabase; mergePending 保留待 kvdb 更新采样合并）。
  if (supaSnap && supaSnap.mergePending && activeSeed()) {
    const seeded = mergeOutcomeRecords(supaSnap.records, activeSeed());
    if (Object.keys(seeded).length > Object.keys(supaSnap.records).length) {
      supaSnap = { ...supaSnap, records: seeded, seeded: true,
        source: supaSnap.source + "+kvdb-seed" };
    }
  }
  // 主存快照新鲜且无待合并 kvdb 历史：直接用，不打 kvdb。
  if (supaSnap && !supaSnap.empty && !supaSnap.mergePending &&
      now - supaSnap.savedAt <= SNAPSHOT_HEAL_MS) {
    setCache(supaSnap.records, supaSnap.source, supaSnap.savedAt, now);
    return snapshotMeta(supaSnap.records, supaSnap.source, supaSnap.savedAt, now);
  }
  let kvSnap = null;
  // mergePending/heal 的 kvdb 探针节流: 主存可达时至多 30 分钟探一次,
  // 不每次读都打 kvdb 加重 429; 主存不可达时 kvdb 是兜底主源不节流。
  const probeThrottled = !!supaSnap &&
    now - lastKvMergeProbeAt < OUTCOMES_MERGE_PROBE_MS;
  if (probeThrottled) errors.push("kvdb-merge-probe-throttled");
  else if (now < kvFailUntil) errors.push("kvdb-negative-cache");
  else {
    if (supaSnap) lastKvMergeProbeAt = now;
    try {
      kvSnap = await readKvSnapshot(fetchImpl);
      kvFailCount = 0; kvFailUntil = 0;
    } catch (e) {
      kvFailCount++; kvFailUntil = now + outcomeBackoffMs(kvFailCount);
      errors.push(String((e && e.message) || e));
    }
  }
  if (supaSnap && kvSnap && supaSnap.mergePending && !supaSnap.empty) {
    // 空起步后 kvdb 恢复：历史并入主存快照，下次写持久化并清标记。
    const merged = mergeOutcomeRecords(supaSnap.records, kvSnap.records);
    setCache(merged, supaSnap.source + "+kvdb-merged", supaSnap.savedAt, now,
      { merged: true });
    return snapshotMeta(merged, supaSnap.source + "+kvdb-merged",
      supaSnap.savedAt, now, { merged: true });
  }
  // 主存为空时 kvdb 旧记录作种子优先；其余取 savedAt 新者。
  const best = (supaSnap && supaSnap.empty && kvSnap) ? kvSnap
    : [supaSnap, kvSnap].filter(Boolean)
        .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))[0] || null;
  if (best) {
    const extra = { degraded: errors.length > 0 || !!best.mergePending,
      error: errors.join(";") || null,
      stale: !!best.empty, mergePending: !!best.mergePending,
      seeded: !!best.seeded, empty: !!best.empty };
    setCache(best.records, best.source, best.savedAt, now, extra);
    return snapshotMeta(best.records, best.source, best.savedAt, now, extra);
  }
  if (cacheRecords)
    return snapshotMeta(cacheRecords, cacheSource, cacheSavedAt, now,
      { stale: true, degraded: true,
        error: errors.join(";") || "outcomes-unreachable",
        mergePending: cacheMergePending, merged: cacheMerged,
        seeded: cacheSeeded, empty: cacheEmpty });
  throw new Error(errors.join(";") || "outcomes-unreachable");
}

export async function readOutcomeRecords(env, opts) {
  return (await readOutcomeSnapshot(env, opts)).records;
}

async function writeSupabaseSnapshot(env, fetchImpl, records, now, opts) {
  const payload = outcomeSnapshotPayload(records, now,
    !!(opts && opts.mergePending));
  if (now >= dedicatedMissingUntil) {
    try {
      await supaFetch(env, fetchImpl, "hub", "POST",
        "snapshots?on_conflict=key",
        [{ key: OUTCOMES_SNAPSHOT_KEY, payload,
           updated_at: new Date(now).toISOString() }],
        "resolution=merge-duplicates,return=minimal");
      return { source: "supabase hub.snapshots", persistedAt: now };
    } catch (e) {
      if (!isMissingTableError(e.status, e.pgCode)) throw e;
      dedicatedMissingUntil = now + DEDICATED_MISSING_MS;
    }
  }
  // alpha append-only 过渡：采样写节流 ≥5 分钟，新触发/强制立即写；
  // deferred 时 persistedAt 仍是上一份真落库快照时间，不冒充已写。
  const lastPersisted = Math.max(lastAlphaWriteAt,
    (opts && String(opts.prevSource || "").includes("alpha_radar"))
      ? (opts.prevSavedAt || 0) : 0);
  if (!(opts && (opts.added > 0 || opts.force)) &&
      now - lastPersisted < ALPHA_SNAPSHOT_MIN_MS)
    return { source: "supabase alpha_radar.snapshot_runs(deferred<5m)",
      persistedAt: lastPersisted || null, deferred: true };
  await supaFetch(env, fetchImpl, "alpha_radar", "POST", "snapshot_runs",
    [{ target_id: "radar-dogs-outcomes",
       url: "https://actnow-cwi.pages.dev/api/radar-dogs-outcomes",
       kind: "json", status: "ok", http: 200, changed: true,
       changed_counts: { records: Object.keys(records).length },
       detail: payload }],
    "return=minimal");
  lastAlphaWriteAt = now;
  return { source: "supabase alpha_radar.snapshot_runs", persistedAt: now };
}

async function writeKvSnapshot(fetchImpl, records, now, mergePending) {
  const w = await kvFetch(fetchImpl, OUTCOMES_URL + "?ttl=" + TTL_SEC,
    { method: "PUT",
      body: JSON.stringify(outcomeSnapshotPayload(records, now, mergePending)) });
  if (!w.ok) throw new Error("kvdb-put-http-" + w.status);
  lastKvMirrorAt = now;
}

/* 写快照：Supabase 主写；成功后 kvdb 至多每 30 分钟 waitUntil 镜像保兜底
   （无 waitUntil 不阻塞响应等 kvdb）；Supabase 未配置/退避/失败降 kvdb 直写。
   双失败抛错但 isolate 缓存保留最新记录供 stale 展示。返回存储元信息。 */
export async function writeOutcomeRecords(records, env, opts) {
  const now = (opts && opts.now) || Date.now();
  const fetchImpl = (opts && opts.fetchImpl) || globalThis.fetch;
  const errors = [];
  if (supabaseConfigured(env)) {
    if (now < supaFailUntil) errors.push("supabase-negative-cache");
    else {
      try {
        const w = await writeSupabaseSnapshot(env, fetchImpl, records, now, opts);
        supaFailCount = 0; supaFailUntil = 0;
        setCache(records, w.source, w.persistedAt || now, now,
          { mergePending: !!(opts && opts.mergePending) });
        // mergePending 时禁止镜像覆盖 kvdb 未迁旧账本（子集写会毁 9 条）
        if (opts && opts.waitUntil && !opts.mergePending &&
            now - lastKvMirrorAt >= KV_MIRROR_MIN_MS &&
            now >= kvFailUntil) {
          lastKvMirrorAt = now; // 先占位防并发镜像；失败走退避不重试本轮
          opts.waitUntil(writeKvSnapshot(fetchImpl, records, now,
            !!(opts && opts.mergePending)).catch((e) => {
            kvFailCount++; kvFailUntil = Date.now() + outcomeBackoffMs(kvFailCount);
          }));
        }
        const emptyPending = !Object.keys(records || {}).length &&
          !!(opts && opts.mergePending);
        return { source: w.source, savedAt: w.persistedAt || null,
          stale: !!w.deferred || emptyPending,
          degraded: emptyPending || !!(opts && opts.mergePending),
          error: null };
      } catch (e) {
        supaFailCount++; supaFailUntil = now + outcomeBackoffMs(supaFailCount);
        errors.push(String((e && e.message) || e));
      }
    }
  }
  if (opts && opts.mergePending)
    errors.push("kvdb-write-skipped-merge-pending");
  else if (now < kvFailUntil) errors.push("kvdb-negative-cache");
  else {
    try {
      await writeKvSnapshot(fetchImpl, records, now,
        !!(opts && opts.mergePending));
      kvFailCount = 0; kvFailUntil = 0;
      const degraded = supabaseConfigured(env);
      setCache(records, "kvdb radar-dogs-outcomes-v1", now, now,
        { mergePending: !!(opts && opts.mergePending) });
      return { source: "kvdb radar-dogs-outcomes-v1", savedAt: now,
        stale: false, degraded, error: errors.join(";") || null };
    } catch (e) {
      kvFailCount++; kvFailUntil = now + outcomeBackoffMs(kvFailCount);
      errors.push(String((e && e.message) || e));
    }
  }
  setCache(records, cacheSource || "isolate-cache", cacheSavedAt || now, now,
    { mergePending: !!(opts && opts.mergePending) || cacheMergePending });
  throw new Error(errors.join(";") || "outcomes-write-unreachable");
}

/* 通用回写：triggers/prices 已由调用方服务端复核价源。节流：isolate 内
   4 分钟内重复调用只回缓存汇总（新触发除外由调用方 force）。
   opts: {env, waitUntil, force, fetchImpl, now}。持久化双失败时 ok:false
   但仍回 summary+stale/degraded，前端展示快照并明示，不冒充已落库。 */
export async function syncOutcomes(triggers, prices, opts) {
  const now = (opts && opts.now) || Date.now();
  const env = opts && opts.env;
  let snap;
  try { snap = await readOutcomeSnapshot(env, opts); }
  catch (e) {
    return { ok: false, added: 0, source: null, stale: true, degraded: true,
      savedAt: null, error: String((e && e.message) || e), summary: null };
  }
  const before = snap.records;
  const hasNew = (triggers || []).some((t) => {
    const k = outcomeKey(t.chain, t.address);
    return k && (!before[k] || now - before[k].triggeredAt > 24 * 3600000);
  });
  // 必须回写主存的情形（无变化也写，force 绕 alpha append 节流）：
  // 读自 kvdb/旧缓存回种子（迁移/治分叉）、kvdb 历史刚合并、
  // Supabase 空快照尚无 savedAt（旧版此处永不写、GET 恒 stale）、
  // 快照龄 >20 分钟心跳刷新（无 A/B/无未到期采样时防自然变 stale）。
  const needSeed = supabaseConfigured(env) && snap.source &&
    (!String(snap.source).startsWith("supabase") || snap.merged ||
     snap.seeded || !snap.savedAt ||
     now - snap.savedAt > OUTCOMES_REFRESH_MS);
  if (!hasNew && !needSeed && !(opts && opts.force) &&
      now - lastTrackAt < 4 * 60000)
    return { ok: true, added: 0, sampled: 0, skipped: true, source: snap.source,
      stale: snap.stale, degraded: snap.degraded, savedAt: snap.savedAt,
      snapshotAgeSec: snap.snapshotAgeSec, error: snap.error,
      summary: summarizeOutcomes(before, now) };
  const { records, changed, added, sampled, throttledKeys, carryKeys } = applyOutcomeSamples(before, triggers, prices, now);
  lastTrackAt = now;
  if (!changed && !needSeed && !(opts && opts.force))
    return { ok: true, added, sampled, carry: carryKeys.length, carryKeys, throttled: throttledKeys.length, skipped: false, source: snap.source,
      stale: snap.stale, degraded: snap.degraded, savedAt: snap.savedAt,
      snapshotAgeSec: snap.snapshotAgeSec, error: snap.error,
      summary: summarizeOutcomes(records, now) };
  try {
    const w = await writeOutcomeRecords(records, env, { ...opts, now, added,
      force: !!(opts && opts.force) || needSeed,
      mergePending: !!snap.mergePending && !snap.merged,
      prevSavedAt: snap.savedAt, prevSource: snap.source });
    return { ok: true, added, sampled, carry: carryKeys.length, carryKeys, throttled: throttledKeys.length, skipped: false, source: w.source,
      stale: w.stale, degraded: w.degraded, savedAt: w.savedAt,
      snapshotAgeSec: w.savedAt ? Math.max(0, Math.round((now - w.savedAt) / 1000)) : null,
      error: w.error,
      summary: summarizeOutcomes(records, now) };
  } catch (e) {
    return { ok: false, added, sampled: 0, sampledApplied: sampled, carry: carryKeys.length, carryKeys, throttled: throttledKeys.length, skipped: false, source: snap.source,
      stale: true, degraded: true, savedAt: snap.savedAt,
      snapshotAgeSec: snap.snapshotAgeSec,
      error: String((e && e.message) || e),
      summary: summarizeOutcomes(records, now) };
  }
}

/* 纯函数（单测覆盖）：cron 每轮从当前信号队列选 A/B claim 候选。
   含付费推广（promoted 明示透传），排除 stale/metricsMasked/无价/C 级；
   按 outcomeKey 去重（同合约多池只 claim 一次）。价格仅作声明，
   服务端 Dex 主池复核后才记触发价（syncOpenOutcomes）。 */
export function selectOutcomeClaims(signals) {
  const seen = new Set(), out = [];
  (signals || []).forEach((s) => {
    if (!s || s.stale || s.metricsMasked || !(s.priceUsd > 0)) return;
    if (s.grade !== "A" && s.grade !== "B") return;
    const k = outcomeKey(s.chain, s.address);
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push({ chain: s.chain, address: s.address, grade: s.grade,
      promoted: !!s.promoted });
  });
  return out;
}

/* 后端 radar-dogs 直用：只认 Dex 主池价源信号触发/采样（GT 单池不记，
   跨源复核替换为 Dex 信号后 sources 含 DexScreener 才记）。 */
export async function trackDogOutcomes(signals, env, waitUntil) {
  const fresh = (signals || []).filter((s) => !s.stale && !s.promoted && !s.metricsMasked &&
    s.priceUsd > 0 && (s.sources || []).some((x) => /DexScreener/.test(x) && !/Boost/.test(x)));
  const triggers = fresh.filter((s) => s.grade === "A" || s.grade === "B")
    .map((s) => ({ chain: s.chain, address: s.address, symbol: s.symbol,
      pairAddress: s.pairAddress, grade: s.grade, priceUsd: s.priceUsd,
      liquidityUsd: s.liquidityUsd }));
  const prices = fresh.map((s) => ({ chain: s.chain, address: s.address,
    priceUsd: s.priceUsd, liquidityUsd: s.liquidityUsd }));
  return syncOutcomes(triggers, prices, { env, waitUntil });
}
