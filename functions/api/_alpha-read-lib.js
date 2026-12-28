// T31 Alpha Radar read-only public API lib (gaps 6+10).
// Server env only: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY never enter
// responses/logs. Strict field whitelists; missing env / DB failure =
// 503 BLOCKED, never an empty list pretending no data.

export const EVENT_FIELDS = ["id", "title", "event_type", "state", "chain",
  "contract_address", "official_url", "deadline_at", "created_at",
  "detected_at", "published_at", "published_source", "module", "score"];
// 链上新币/新池事件(PumpPortal/four.meme token_create、PancakeSwap
// liquidity)每秒刷屏,不是 Alpha 内容:默认 scope=alpha 在 DB 层隔离,
// 不进列表、不算 content_age/latest_published(假新鲜),只单列
// onchain_latest_* 明示;?scope=all 才混排查看。
export const ONCHAIN_EVENT_TYPES = ["token_create", "liquidity"];
// Alpha 新鲜度只认官方公告原文发布时间:official_domain 为
// binance.com/okx.com(含子域)的事件;Foresight/PANews/AlphaCoinLab
// 等转述聚合再新也不算 Alpha 官方新鲜,只单列 latest_alpha_item_at。
export function isOfficialEvent(row) {
  const d = String(row?.official_domain || "").trim().toLowerCase();
  return d === "binance.com" || d.endsWith(".binance.com") ||
    d === "okx.com" || d.endsWith(".okx.com") ||
    d === "t.me/binance_wallet_announcements";
}
export function isOnchainEvent(row) {
  return ONCHAIN_EVENT_TYPES.includes(row?.event_type) ||
    /token_create|新交易对|新代币创建|PumpPortal/i.test(String(row?.title || ""));
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-allow-headers": "content-type",
};
export function json(body, status = 200, maxAge = null) {
  return new Response(JSON.stringify(body), { status, headers: {
    "content-type": "application/json; charset=utf-8", ...CORS,
    "cache-control": maxAge == null ? "no-store"
      : `public, max-age=${maxAge}`,
  } });
}
export const blocked = (error) => json({ status: "BLOCKED", error }, 503);

export function methodGate(request) {
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: CORS });
  if (!["GET", "HEAD"].includes(request.method))
    return json({ status: "FAIL", error: "method_not_allowed" }, 405);
  return null;
}

export function dbClient(env, fetchImpl = globalThis.fetch) {
  const url = env?.SUPABASE_URL, key = env?.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const base = `${String(url).replace(/\/$/, "")}/rest/v1`;
  return async (path) => {
    const res = await fetchImpl(`${base}/${path}`, { headers: {
      apikey: key, authorization: `Bearer ${key}`,
      "Accept-Profile": "alpha_radar", accept: "application/json",
    } });
    if (!res.ok) throw new Error(`postgrest_${res.status}`);
    return res.json();
  };
}

export function officialUrl(domain) {
  if (!domain || typeof domain !== "string") return null;
  const d = domain.trim().toLowerCase();
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/
      .test(d)) return null;
  return `https://${d}`;
}

// 真实发布日期:created_at 是建事件时刻(回填旧公告时≈采集时刻),拿它算
// 内容年龄会把 12-24 的公告报成几小时新。published_at 优先 detected_at
// (采集时写入的原文 source_time,须明显早于 created_at 才算原文时间,
// 与 created_at 贴近的是无 source_time 时的 checkedAt 回退,不采信);
// 其次标题尾部日期 (YYYY-MM-DD)(只有日期精度,按 +08:00 当天零点);
// 都没有才回退 created_at 并明示 source。
export function eventPublishedAt(row) {
  const createdMs = Date.parse(row?.created_at || "");
  const detectedMs = Date.parse(row?.detected_at || "");
  if (Number.isFinite(detectedMs) &&
      (!Number.isFinite(createdMs) || createdMs - detectedMs > 3600000))
    return { published_at: new Date(detectedMs).toISOString(),
      published_source: "detected_at" };
  const m = String(row?.title || "").match(/(\d{4}-\d{2}-\d{2})\D*$/);
  if (m) {
    const titleMs = Date.parse(m[1] + "T00:00:00+08:00");
    if (Number.isFinite(titleMs))
      return { published_at: new Date(titleMs).toISOString(),
        published_source: "title_date" };
  }
  if (Number.isFinite(detectedMs))
    return { published_at: new Date(detectedMs).toISOString(),
      published_source: "detected_at" };
  return { published_at: Number.isFinite(createdMs)
      ? new Date(createdMs).toISOString() : null,
    published_source: "created_at_fallback" };
}

export function pickEvent(row, scoreRow) {
  return {
    id: row.id, title: row.title, event_type: row.event_type,
    state: row.state, chain: row.chain ?? null,
    contract_address: row.contract_address ?? null,
    official_url: officialUrl(row.official_domain),
    deadline_at: row.deadline_at ?? null,
    created_at: row.created_at,
    detected_at: row.detected_at ?? null,
    module: row.module ?? null,
    ...eventPublishedAt(row),
    score: scoreRow ? {
      credibility: scoreRow.credibility_score ?? null,
      value: scoreRow.value_score ?? null,
      score_version: scoreRow.score_version,
    } : null,
  };
}

const EVENT_SELECT =
  "id,title,event_type,state,chain,contract_address,official_domain,deadline_at,created_at,detected_at,module";
const SCORE_SELECT =
  "event_id,credibility_score,value_score,score_version,scored_at";

async function latestScores(db, eventIds) {
  if (!eventIds.length) return new Map();
  const rows = await db(
    `scores?event_id=in.(${eventIds.join(",")})&select=${SCORE_SELECT}&order=scored_at.desc&limit=500`);
  const map = new Map();
  for (const r of rows) if (!map.has(r.event_id)) map.set(r.event_id, r);
  return map;
}


// 采集 meta(2026-12-28 official_gap):TG/CMS 源把最新帖/最新Alpha帖写入
// system_health.error 的 "meta:{json}" 前缀(ok 时),读侧解析明示官方空窗,
// 不拿普通钱包帖/链上建池冒充 Alpha 新鲜。
export function parseHealthMeta(error) {
  if (typeof error !== "string" || !error.startsWith("meta:")) return null;
  try { return JSON.parse(error.slice(5)); } catch { return null; }
}
export function officialGap({ contentStale, pipelineStale, tgMeta, cmsMeta, latestPublishedAt }) {
  if (!contentStale) return { gap_reason: null, official_gap: false };
  if (pipelineStale) return { gap_reason: "collect_overdue:采集管道逾期,无法判定官方空窗", official_gap: false };
  const tg = tgMeta ? `TG最新帖#${tgMeta.latest_tg_post_id ?? "?"}@${tgMeta.latest_tg_post_at ?? "未知"}(非Alpha),最新Alpha帖#${tgMeta.latest_tg_alpha_id ?? "?"}@${tgMeta.latest_tg_alpha_at ?? "未知"}` : "TG meta未上报";
  const cms = cmsMeta ? `CMS最新公告@${cmsMeta.latest_cms_article_at ?? "未知"},最新Alpha公告@${cmsMeta.latest_cms_alpha_at ?? "无"}` : "CMS meta未上报";
  return { official_gap: true,
    gap_reason: `official_gap:官方Alpha空窗,最新官方Alpha公告@${latestPublishedAt ?? "未知"};${tg};${cms};采集管道正常(CF每15分钟直轮询TG+CMS),非漏抓,不降级口径` };
}

export async function handleEvents({ request, env, fetchImpl }) {
  const gate = methodGate(request); if (gate) return gate;
  const u = new URL(request.url);
  const limitRaw = u.searchParams.get("limit");
  let limit = 20;
  if (limitRaw != null) {
    if (!/^\d+$/.test(limitRaw)) return json(
      { status: "FAIL", error: "bad_limit" }, 400);
    limit = Number(limitRaw);
    if (limit < 1 || limit > 100) return json(
      { status: "FAIL", error: "bad_limit" }, 400);
  }
  const cursorRaw = u.searchParams.get("cursor");
  let cursor = null;
  if (cursorRaw != null) {
    if (!/^\d+$/.test(cursorRaw)) return json(
      { status: "FAIL", error: "bad_cursor" }, 400);
    cursor = Number(cursorRaw);
  }
  const scope = u.searchParams.get("scope") || "alpha";
  if (!["alpha", "all"].includes(scope)) return json(
    { status: "FAIL", error: "bad_scope" }, 400);
  const db = dbClient(env, fetchImpl);
  if (!db) return blocked("db_not_configured");
  try {
    const scopeFilter = scope === "alpha"
      ? `&event_type=not.in.(${ONCHAIN_EVENT_TYPES.join(",")})` : "";
    const q = cursor != null
      ? `events?id=lt.${cursor}${scopeFilter}&select=${EVENT_SELECT}&order=id.desc&limit=${limit + 1}`
      : `events?select=${EVENT_SELECT}${scopeFilter}&order=id.desc&limit=${limit + 1}`;
    const rows = await db(q);
    const page = rows.slice(0, limit);
    const scores = await latestScores(db, page.map((r) => r.id));
    // stale 对齐源节奏(2026-12-28):CF采集每15分钟一轮,无新事件时
    // latest_event 年龄必然>900s,按事件年龄判=结构性恒stale。stale 改判
    // 采集管道:collector-cf-* 最近 checked_at 超期望900s+900s grace;
    // 内容年龄单列 content_age_sec/content_stale,不冒充内容新鲜。
    // content_age 按真实发布日期(latest_published_at=本页 published_at
    // 最大值)算,不按 created_at(回填建事件时刻):12-24 公告在 12-28
    // 回填时年龄≈92h+而非 created_at 的几小时。latest_event_at 保留
    // 建事件时刻口径,latest_created_at 同值明示。
    const byPublishedDesc = (rows2) => rows2
      .filter((r) => !isOnchainEvent(r))
      .map((r) => eventPublishedAt(r)).filter((x) => x.published_at)
      .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
    const latestAlphaItem = byPublishedDesc(page)[0] || null;
    // 官方公告单独查(不依赖本页是否含官方条目),取原文发布时间最大值
    let officialRows = page.filter(isOfficialEvent);
    try {
      const oq = await db("events?official_domain=in." +
        "(www.binance.com,binance.com,www.okx.com,okx.com,t.me%2Fbinance_wallet_announcements)" +
        `&event_type=not.in.(${ONCHAIN_EVENT_TYPES.join(",")})` +
        `&select=${EVENT_SELECT}&order=id.desc&limit=20`);
      if (Array.isArray(oq) && oq.length) officialRows = oq;
    } catch { /* 官方查询失败用本页官方条目兜底 */ }
    const latestPublished = byPublishedDesc(officialRows)[0] || null;
    const latestAt = page.length ? page[0].created_at : null;
    const ageSec = latestPublished
      ? Math.max(0, Math.round((Date.now() - Date.parse(latestPublished.published_at)) / 1000))
      : null;
    let collectAt = null, tgMeta = null, cmsMeta = null;
    try {
      const h = await db("system_health?select=component,checked_at,error&component=like.collector-cf-*&order=checked_at.desc&limit=30");
      collectAt = h && h[0] ? h[0].checked_at : null;
      for (const r of h || []) {
        if (!tgMeta && r.component === "collector-cf-binance-wallet-tg") tgMeta = parseHealthMeta(r.error);
        if (!cmsMeta && r.component === "collector-cf-binance-cms") cmsMeta = parseHealthMeta(r.error);
      }
    } catch { /* health读失败按无采集如实stale */ }
    const collectAgeSec = collectAt
      ? Math.max(0, Math.round((Date.now() - Date.parse(collectAt)) / 1000)) : null;
    const pipelineStale = collectAgeSec == null || collectAgeSec > 1800;
    const contentStale = ageSec == null || ageSec > 900;
    // 链上隔离事件的最新时刻单列,不参与 Alpha 新鲜度
    let onchainLatest = null;
    if (scope === "alpha") {
      try {
        const oc = await db(`events?event_type=in.(${ONCHAIN_EVENT_TYPES.join(",")})` +
          "&select=id,event_type,created_at&order=id.desc&limit=1");
        if (oc && oc[0]) onchainLatest = oc[0];
      } catch { /* 隔离计数读失败不阻断 Alpha 列表 */ }
    }
    return json({
      generated_at: new Date().toISOString(),
      scope,
      // stale 按 Alpha 真实发布时间判:12-24 APR 公告在 12-28 即
      // content_age≈92h=stale,即使采集管道与链上新币都在刷也不假新鲜。
      stale: pipelineStale || contentStale,
      pipeline_stale: pipelineStale,
      alpha_content_stale: contentStale,
      stale_reason: [
        pipelineStale
          ? "collect_overdue:CF采集(期望900s+grace900s)距今" + (collectAgeSec ?? "未知") + "s"
          : "collect_ok:采集管道在期望周期内",
        contentStale
          ? "alpha_content_stale:最新官方公告发布于" +
            (latestPublished ? latestPublished.published_at : "未知") +
            ",content_age≈" + (ageSec == null ? "未知" : Math.round(ageSec / 360) / 10 + "h")
          : "alpha_content_fresh",
        scope === "alpha"
          ? "onchain_isolated:token_create/liquidity已隔离,不算Alpha内容新鲜"
          : "scope=all含链上事件",
      ].join(";"),
      last_collect_at: collectAt, collect_age_sec: collectAgeSec,
      content_stale: contentStale,
      latest_tg_post_at: tgMeta?.latest_tg_post_at ?? null,
      latest_tg_post_id: tgMeta?.latest_tg_post_id ?? null,
      latest_tg_alpha_at: tgMeta?.latest_tg_alpha_at ?? null,
      latest_tg_alpha_id: tgMeta?.latest_tg_alpha_id ?? null,
      latest_cms_article_at: cmsMeta?.latest_cms_article_at ?? null,
      latest_cms_alpha_at: cmsMeta?.latest_cms_alpha_at ?? null,
      ...officialGap({ contentStale, pipelineStale, tgMeta, cmsMeta,
        latestPublishedAt: latestPublished ? latestPublished.published_at : null }),
      onchain_latest_at: onchainLatest ? onchainLatest.created_at : null,
      onchain_latest_type: onchainLatest ? onchainLatest.event_type : null,
      latest_published_at: latestPublished ? latestPublished.published_at : null,
      latest_published_source: latestPublished ? latestPublished.published_source : null,
      official_latest_published_at: latestPublished ? latestPublished.published_at : null,
      latest_alpha_item_at: latestAlphaItem ? latestAlphaItem.published_at : null,
      freshness_basis: "Alpha新鲜度只认官方公告(binance.com/okx.com/币安钱包官方TG频道)原文发布时间latest_published_at;转述聚合最新条目见latest_alpha_item_at,不算官方新鲜;token_create/liquidity建池已隔离",
      content_age_hours: ageSec == null ? null : Math.round(ageSec / 360) / 10,
      latest_event_at: latestAt, latest_created_at: latestAt,
      latest_age_sec: ageSec, content_age_sec: ageSec,
      content_age_note: "content_age按官方公告原文发布时间latest_published_at(detected_at原文时间优先,其次标题日期)算;latest_event_at/latest_created_at是建事件时刻,链上建池/转述聚合都不代表Alpha官方新鲜",
      items: page.map((r) => pickEvent(r, scores.get(r.id))),
      next_cursor: rows.length > limit ? page[page.length - 1].id : null,
    }, 200, 60);
  } catch { return blocked("db_unreachable"); }
}

export async function handleEventById({ request, env, params, fetchImpl }) {
  const gate = methodGate(request); if (gate) return gate;
  const idRaw = String(params?.id ?? "");
  if (!/^[1-9]\d*$/.test(idRaw)) return json(
    { status: "FAIL", error: "bad_id" }, 400);
  const db = dbClient(env, fetchImpl);
  if (!db) return blocked("db_not_configured");
  try {
    const rows = await db(
      `events?id=eq.${idRaw}&select=${EVENT_SELECT}&limit=1`);
    if (!rows.length) return json({ status: "NOT_FOUND" }, 404);
    const scores = await latestScores(db, [rows[0].id]);
    return json({ generated_at: new Date().toISOString(), stale: false,
      item: pickEvent(rows[0], scores.get(rows[0].id)) }, 200, 60);
  } catch { return blocked("db_unreachable"); }
}

export function errorCategory(error) {
  if (!error) return null;
  const s = String(error).toLowerCase();
  if (/timeout|timed out|abort/.test(s)) return "timeout";
  if (/429|rate.?limit|too many/.test(s)) return "rate_limit";
  if (/401|403|unauthorized|forbidden|auth/.test(s)) return "auth";
  if (/http[_ ]?5\d\d|status 5\d\d|\b5\d\d\b/.test(s)) return "http_5xx";
  if (/parse|json|bad_shape|invalid/.test(s)) return "parse";
  if (/postgrest|database|sql|relation|column/.test(s)) return "db";
  if (/fetch|network|econn|socket|dns|unreachable|connect/.test(s))
    return "network";
  return "unknown";
}

export async function handleHealth({ request, env, fetchImpl, now }) {
  const gate = methodGate(request); if (gate) return gate;
  const db = dbClient(env, fetchImpl);
  if (!db) return blocked("db_not_configured");
  const staleSec = Number(env?.ALPHA_HEALTH_STALE_SEC) > 0
    ? Number(env.ALPHA_HEALTH_STALE_SEC) : 600;
  try {
    const rows = await db(
      "system_health?select=component,status,error,checked_at&order=checked_at.desc&limit=200");
    const byComponent = new Map();
    for (const r of rows) {
      if (!byComponent.has(r.component))
        byComponent.set(r.component, { latest: r, lastOk: null });
      const entry = byComponent.get(r.component);
      if (!entry.lastOk && r.status === "ok") entry.lastOk = r.checked_at;
    }
    const at = now ? new Date(now).getTime() : Date.now();
    // Round4 per-component期望表:统一600s与30/60m调度脱节致结构性恒stale。
    // expected=调度周期,grace=容忍迟到;探针/冒烟不进prod summary分母;
    // 无定时源标manual不判stale,如实明示非常驻,不造heartbeat假新鲜。
    // 2026-12-28核workflow:alpha-collect.yml(*/30)只有EVM
    // pairs/v3/launchpad/clanker/security/orchestrate/notify步骤,
    // alpha-snapshot.yml(hourly)只有snapshot;collect-sources的
    // tg/x与collect-solana-pump无任何cron步骤,旧正则tg-/^x-锚不住
    // collector-tg/collector-x、pump规则又抢先把solana-pump判prod,
    // 三者误入分母(线上fresh_ok 0/19)。精确集排最前;将来真加了
    // 定时步骤,必须同步把对应组件移出此集,不得靠改名绕过。
    const MANUAL_NO_CRON = new Set(["collector-tg", "collector-x",
      "collector-solana-pump"]);
    // 2026-12-28 换源定版:prod分母只算CF hub-ingest 5源(现行常驻采集)。
    // 旧GitHub Actions 16组件停跑后移出分母,kind=overdue保留在items与
    // summary.actions_*明示(组件/workflow/cron/最后采集/原因全露,不隐藏);
    // manual只给真无cron步骤的源。Actions若恢复常驻,须把kind改回prod
    // 重新进分母,不得长期挂overdue充数。
    const ACTIONS_EVM = new Set(["collector-chain-launchpad",
      "collector-chain-launchpad-grad", "collector-chain-pairs",
      "collector-chain-v3-pools", "collector-base-pairs",
      "collector-base-v3-pools", "collector-eth-pairs",
      "collector-eth-v3-pools", "collector-base-clanker"]);
    const expectOf = (c) => {
      const n = String(c).toLowerCase();
      // collector-cf-* 由 hub-ingest 搭车采集(Worker scheduled 每15分钟)
      if (/^collector-cf-/.test(n)) return { kind: "prod", expected_sec: 900,
        runner: "cf-hub-ingest", workflow: "hub-ingest", schedule: "*/15 * * * *" };
      if (MANUAL_NO_CRON.has(n)) return { kind: "manual", expected_sec: null,
        runner: "manual", workflow: null, schedule: null };
      if (/probe|smoke|test|t0\d|selfcheck/.test(n)) return { kind: "probe",
        expected_sec: null, runner: "probe", workflow: null, schedule: null };
      if (ACTIONS_EVM.has(n)) return { kind: "overdue", expected_sec: 1800,
        runner: "github-actions", workflow: "alpha-collect.yml",
        schedule: "*/30 * * * *" };
      if (/^collector-snapshot-/.test(n)) return { kind: "overdue",
        expected_sec: 3600, runner: "github-actions",
        workflow: "alpha-snapshot.yml", schedule: "17 * * * *" };
      // pumpportal真cron是alpha-solana-ws.yml每5分钟(旧期望1800s写宽了)
      if (n === "collector-solana-pumpportal") return { kind: "overdue",
        expected_sec: 300, runner: "github-actions",
        workflow: "alpha-solana-ws.yml",
        schedule: "*/5 * * * *" };
      if (/ann|telegram|twitter|github/.test(n)) return { kind: "manual",
        expected_sec: null, runner: "manual", workflow: null, schedule: null };
      return { kind: "prod", expected_sec: 1800, runner: "unknown-prod",
        workflow: null, schedule: null };
    };
    const items = [...byComponent.values()].map(({ latest, lastOk }) => {
      const exp = expectOf(latest.component);
      const ageSec = Math.max(0, Math.round((at - new Date(latest.checked_at).getTime()) / 1000));
      const stale = (exp.kind === "prod" || exp.kind === "overdue") && ageSec > exp.expected_sec + 900;
      const overdueReason = stale
        ? exp.runner === "github-actions"
          ? `actions_overdue:${exp.workflow} cron[${exp.schedule}]有定时但停跑,距最后采集${ageSec}s>期望${exp.expected_sec}s+900s grace;旧Actions已移出prod分母标overdue,查Actions runs或手动workflow_dispatch`
          : `overdue:runner=${exp.runner}距最后采集${ageSec}s>期望周期${exp.expected_sec}s+900s grace`
        : null;
      return { component: latest.component, status: latest.status,
        last_checked_at: latest.checked_at ?? null,
        last_ok_at: lastOk, last_error: parseHealthMeta(latest.error) ? null : errorCategory(latest.error),
        meta: parseHealthMeta(latest.error),
        kind: exp.kind, runner: exp.runner, workflow: exp.workflow,
        schedule: exp.schedule, expected_sec: exp.expected_sec,
        age_sec: ageSec, stale, overdue: stale,
        overdue_reason: overdueReason,
        stale_reason: stale ? overdueReason
          : exp.kind === "manual" ? "manual_no_cron:无定时步骤,不判stale"
          : null };
    }).sort((a, b) => a.component.localeCompare(b.component));
    const prod = items.filter((i) => i.kind === "prod");
    const staleProd = prod.filter((i) => i.stale);
    const freshOf = (list) => list.filter((i) => !i.stale && i.status === "ok").length;
    const rateOf = (list) => list.length
      ? Math.round(freshOf(list) / list.length * 10000) / 10000 : null;
    const cf = prod.filter((i) => i.runner === "cf-hub-ingest");
    const actions = items.filter((i) => i.runner === "github-actions");
    const actionsOverdue = actions.filter((i) => i.stale);
    const lastOf = (list) => list.reduce((m, i) =>
      i.last_checked_at && (!m || Date.parse(i.last_checked_at) > Date.parse(m))
        ? i.last_checked_at : m, null);
    // 最后采集时间只看prod:manual偶尔手跑不能掩盖定时采集已停。
    const lastCollectAt = lastOf(prod);
    const summary = { total: items.length,
      prod_total: prod.length,
      manual: items.filter((i) => i.kind === "manual").length,
      overdue_total: items.filter((i) => i.kind === "overdue").length,
      probe: items.filter((i) => i.kind === "probe").length,
      fresh_ok: freshOf(prod),
      fresh_rate: rateOf(prod),
      cf_total: cf.length, cf_fresh_ok: freshOf(cf), cf_fresh_rate: rateOf(cf),
      actions_total: actions.length, actions_fresh_ok: freshOf(actions),
      actions_fresh_rate: rateOf(actions),
      actions_overdue: actionsOverdue.length,
      actions_overdue_components: actionsOverdue.map((i) => i.component),
      actions_last_collect_at: lastOf(actions),
      actions_overdue_reason: actionsOverdue.length
        ? `actions_stopped:${actionsOverdue.length}/${actions.length}个Actions组件有cron但超过期望+900s grace未上报(Actions停跑/调度未触发),最后Actions采集${lastOf(actions) ?? "无"};旧Actions已移出prod分母(kind=overdue),组件清单与原因保留明示不隐藏`
        : null,
      latest_tg_post_at: items.find((i) => i.component === "collector-cf-binance-wallet-tg")?.meta?.latest_tg_post_at ?? null,
      latest_tg_post_id: items.find((i) => i.component === "collector-cf-binance-wallet-tg")?.meta?.latest_tg_post_id ?? null,
      latest_tg_alpha_at: items.find((i) => i.component === "collector-cf-binance-wallet-tg")?.meta?.latest_tg_alpha_at ?? null,
      latest_tg_alpha_id: items.find((i) => i.component === "collector-cf-binance-wallet-tg")?.meta?.latest_tg_alpha_id ?? null,
      latest_cms_article_at: items.find((i) => i.component === "collector-cf-binance-cms")?.meta?.latest_cms_article_at ?? null,
      gap_reason: cf.length && freshOf(cf) === cf.length
        ? "official_gap判定见/api/alpha/events gap_reason:CF源全fresh但Alpha内容旧=官方空窗(TG最新帖非Alpha/CMS无新Alpha公告),非漏抓"
        : "collect_issue:CF源未全fresh,先查采集",
      stale: staleProd.length,
      degraded: prod.filter((i) => i.status !== "ok").length,
      stale_threshold_sec: staleSec,
      last_collect_at: lastCollectAt,
      last_collect_age_sec: lastCollectAt
        ? Math.max(0, Math.round((at - Date.parse(lastCollectAt)) / 1000))
        : null,
      stale_components: staleProd.map((i) => i.component),
      stale_reason: !prod.length ? "no_prod_components:无prod组件上报"
        : staleProd.length
          ? `prod_overdue:${staleProd.length}/${prod.length}个prod组件超过期望周期+900s grace未上报,最后prod采集${lastCollectAt ?? "无"}`
          : null,
      denominator_note: "prod分母仅cf-hub-ingest现行5源,fresh_rate按此算;旧github-actions 16组件移出分母kind=overdue,actions_fresh_rate/overdue清单单独明示不隐藏;manual仅真无cron源",
      note: "stale按per-component期望周期+900s grace判定;manual=无cron步骤非常驻源不进分母不判stale;probe不进分母;last_collect_at=prod组件最新checked_at" };
    return json({ generated_at: new Date(at).toISOString(), summary, items }, 200, 30);
  } catch { return blocked("db_unreachable"); }
}

export async function handleCursors({ request, env, fetchImpl }) {
  const gate = methodGate(request); if (gate) return gate;
  const db = dbClient(env, fetchImpl);
  if (!db) return blocked("db_not_configured");
  try {
    const rows = await db(
      "source_cursors?select=source_name,last_block,updated_at&order=source_name.asc&limit=200");
    return json({ generated_at: new Date().toISOString(),
      items: rows.map((r) => ({ source_name: r.source_name,
        last_block: r.last_block ?? null, updated_at: r.updated_at })) },
      200, 30);
  } catch { return blocked("db_unreachable"); }
}
