// 信息调度层 S1 纯函数库（2026-12-26）：归一化 / 时效 / 优先级 / 去重计划。
// 无 IO、无密钥，可单测（hub/test/*.test.mjs）。落库口径与公开流一致：
// 输入是 deals.js collectDeals() 已过滤（币圈/游戏/账号交易/导购）后的 deals + sources。
// 优先级只给高/中/低 + 必填理由，不合成总分（价值分/可信度/风险仍是各自的轴）。

export const HUB_SCHEMA = "hub";
export const EXPIRING_WINDOW_MS = 48 * 3600 * 1000;
export const NO_DEADLINE_REVIEW_MS = 7 * 86400 * 1000;
export const SIMILAR_THRESHOLD = 0.82;

const TRACKING_PARAMS = /^(utm_|spm|from|ref|referrer|source|share_|_ga|gclid|fbclid|mc_|yclid|igshid)/i;

/** 归一化链接：协议统一 https、host 小写去 www、去跟踪参数/片段、参数排序、去尾斜杠。非法返回 ""。 */
export function normalizeUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  let u;
  try { u = new URL(s); } catch { return ""; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "";
  u.protocol = "https:";
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
  u.hash = "";
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAMS.test(k))
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1));
  u.search = "";
  for (const [k, v] of params) u.searchParams.append(k, v);
  if (u.pathname.length > 1 && u.pathname.endsWith("/")) u.pathname = u.pathname.slice(0, -1);
  return u.toString();
}

export function urlDomain(raw) {
  const n = normalizeUrl(raw);
  if (!n) return "";
  try { return new URL(n).hostname; } catch { return ""; }
}

/** 标题键：小写、去空白与标点符号，只留汉字/字母/数字，供精确比对与相似度计算。 */
export function titleKey(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .trim();
}

function bigrams(s) {
  const set = new Map();
  for (let i = 0; i + 2 <= s.length; i++) {
    const g = s.slice(i, i + 2);
    set.set(g, (set.get(g) || 0) + 1);
  }
  return set;
}

/** 标题相似度：标题键的二元组 Dice 系数，0..1。完全相同=1。 */
export function titleSimilarity(a, b) {
  const ka = titleKey(a), kb = titleKey(b);
  if (!ka || !kb) return 0;
  if (ka === kb) return 1;
  if (ka.length < 2 || kb.length < 2) return 0;
  const ga = bigrams(ka), gb = bigrams(kb);
  let inter = 0;
  for (const [g, n] of ga) inter += Math.min(n, gb.get(g) || 0);
  return (2 * inter) / ((ka.length - 1) + (kb.length - 1));
}

const toMs = (v) => {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};
export const toIso = (ms) => (ms == null ? null : new Date(ms).toISOString());

/**
 * 时效状态：截止已过=expired；截止在 48h 内=expiring；
 * 无截止且 first_seen 满 7 天=needs_review（时效未知、待人工确认是否还有效）；其余 active。
 * duplicate=true（标题相似疑似重复）时除 expired 外一律 needs_review，不自动合并。
 */
export function computeStatus({ deadlineAt, firstSeenAt, duplicate } = {}, now = Date.now()) {
  const deadline = toMs(deadlineAt);
  const firstSeen = toMs(firstSeenAt) ?? now;
  if (deadline != null && deadline <= now) return "expired";
  if (duplicate) return "needs_review";
  if (deadline != null && deadline - now < EXPIRING_WINDOW_MS) return "expiring";
  if (deadline == null && now - firstSeen >= NO_DEADLINE_REVIEW_MS) return "needs_review";
  return "active";
}

/** 时效展示文案：无截止如实标「时效未知」，不编截止时间。 */
export function deadlineLabel(deadlineAt, now = Date.now()) {
  const deadline = toMs(deadlineAt);
  if (deadline == null) return "时效未知";
  if (deadline <= now) return "已截止";
  if (deadline - now < EXPIRING_WINDOW_MS) return "48小时内截止";
  return "有明确截止";
}

/**
 * 优先级高/中/低 + 必填理由（规则命中即写明依据，不算总分、不引用价值分合成）。
 * deal 为 collectDeals 归一化条目（free/expiresAt/sourceTier/sourceCount/threshold 等）。
 */
export function computePriority(deal, now = Date.now()) {
  const deadline = toMs(deal && (deal.expiresAt ?? deal.deadlineAt ?? deal.deadline_at));
  const reasons = [];
  let level = "低";
  if (deadline != null && deadline > now && deadline - now < EXPIRING_WINDOW_MS) {
    level = "高";
    reasons.push("48小时内截止，错过即失效");
  }
  if (deal && deal.free && deal.sourceTier === "official") {
    level = "高";
    reasons.push("免费/0元且为官方来源");
  }
  if (level !== "高") {
    if (deal && deal.free) { level = "中"; reasons.push("免费/0元"); }
    if (deadline != null && deadline > now && deadline - now < 7 * 86400 * 1000) {
      level = "中"; reasons.push("7天内截止");
    }
    if (deal && deal.sourceCount >= 2) { level = "中"; reasons.push("多源印证（" + deal.sourceCount + "个来源）"); }
    if (deal && /立减|满\d+减|红包|返现|免单/.test(deal.discountText || "")) {
      level = "中"; reasons.push("有明确立减/红包/返现信号");
    }
  } else {
    if (deal && deal.free && !reasons.some((r) => r.includes("免费"))) reasons.push("免费/0元");
    if (deal && deal.sourceCount >= 2) reasons.push("多源印证（" + deal.sourceCount + "个来源）");
  }
  if (!reasons.length) {
    reasons.push(deadline == null
      ? "无明确截止时间（时效未知）且无免费/立减强信号，常规跟进"
      : "截止尚远且无免费/立减强信号，常规跟进");
  }
  return { priority: level, priorityReason: reasons.join("；") };
}

/** content_hash：sha256(归一化链接|标题键|分类)，同内容重跑恒定。 */
export async function contentHash(deal) {
  const payload = [normalizeUrl(deal && deal.url), titleKey(deal && deal.title),
    String((deal && deal.category) || "")].join("|");
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** collectDeals 条目 -> hub.items 行（不含 id/first_seen_at 由计划决定）。 */
export async function dealToItem(deal, now = Date.now()) {
  const deadline = toMs(deal.expiresAt);
  const { priority, priorityReason } = computePriority(deal, now);
  return {
    source: String(deal.source || "未知来源"),
    source_url: String(deal.url || ""),
    normalized_url: normalizeUrl(deal.url) || null,
    domain: urlDomain(deal.url),
    title: String(deal.title || "").trim(),
    title_key: titleKey(deal.title),
    category: String(deal.category || "其他"),
    audience: deal.region === "海外" ? "海外" : "国内",
    published_at: toIso(toMs(deal.publishedAt)),
    deadline_at: toIso(deadline),
    status: computeStatus({ deadlineAt: deadline, firstSeenAt: now }, now),
    priority,
    priority_reason: priorityReason,
    content_hash: await contentHash(deal),
    duplicate_of: null,
    note: String(deal.note || ""),
  };
}

const rowField = (row, snake, camel) => (row[snake] !== undefined ? row[snake] : row[camel]);

/**
 * 去重计划（三级）：
 *  1) 归一化链接相同 -> 已有条目，只更新 last_seen 等，不新增；
 *  2) 标题键+域名相同 -> 同上；
 *  3) 标题相似度 >= 阈值（且非 1/2 级）-> 新增但 status=needs_review、duplicate_of 指向疑似原条目，不自动合并。
 * existing 为 DB 现有行（snake_case）或同批已计划插入的行；同批重跑（existing 含上批全部）不新增。
 * 返回 { inserts, updates, skipped }：inserts 带 client_ref，duplicate_of_ref 指向同批先插入的 client_ref
 * （DB 函数 apply_ingest 解析为真实 id）；updates 为 {id, patch}（同批内重复命中只更新一次）。
 */
export async function planIngest(existing, deals, now = Date.now()) {
  const pool = (existing || []).map((r) => ({
    id: r.id ?? null,
    clientRef: r.client_ref ?? null,
    normalizedUrl: rowField(r, "normalized_url", "normalizedUrl") || normalizeUrl(rowField(r, "source_url", "sourceUrl")) || null,
    titleKey: rowField(r, "title_key", "titleKey") || titleKey(r.title),
    domain: r.domain || urlDomain(rowField(r, "source_url", "sourceUrl")),
    title: r.title || "",
    firstSeenAt: toMs(rowField(r, "first_seen_at", "firstSeenAt")) ?? now,
    deadlineAt: toMs(rowField(r, "deadline_at", "deadlineAt")),
    status: r.status || "active",
    manualStatus: rowField(r, "manual_status", "manualStatus") ?? null,
    duplicateOf: rowField(r, "duplicate_of", "duplicateOf") ?? null,
  }));
  const inserts = [];
  const updates = [];
  const updatedIds = new Set();
  let skipped = 0;
  let refSeq = 0;

  for (const deal of deals || []) {
    if (!deal || !String(deal.title || "").trim() || !String(deal.url || "").trim()) { skipped++; continue; }
    const item = await dealToItem(deal, now);
    const exact = pool.find((p) =>
      (item.normalized_url && p.normalizedUrl && p.normalizedUrl === item.normalized_url) ||
      (item.title_key && p.titleKey === item.title_key && p.domain && p.domain === item.domain));
    if (exact) {
      skipped++;
      if (exact.id != null && !updatedIds.has(exact.id)) {
        updatedIds.add(exact.id);
        if (exact.manualStatus === "merged" || exact.manualStatus === "discarded") {
          // 人工终态锁定：只记 last_seen，不被采集改回、不复活
          updates.push({ id: exact.id, patch: { last_seen_at: toIso(now) } });
        } else if (exact.manualStatus === "confirmed") {
          // 人工确认：不打回待复核，但接收后来抓到的截止时间并据此转临期/过期
          const deadline = toMs(item.deadline_at) ?? exact.deadlineAt;
          updates.push({ id: exact.id, patch: { last_seen_at: toIso(now),
            deadline_at: toIso(deadline),
            status: computeStatus({ deadlineAt: deadline, firstSeenAt: exact.firstSeenAt }, now) } });
        } else {
          const deadline = toMs(item.deadline_at) ?? exact.deadlineAt;
          updates.push({
            id: exact.id,
            patch: {
              last_seen_at: toIso(now),
              deadline_at: toIso(deadline),
              status: computeStatus(
                { deadlineAt: deadline, firstSeenAt: exact.firstSeenAt, duplicate: exact.duplicateOf != null }, now),
              priority: item.priority,
              priority_reason: item.priority_reason,
              note: item.note || null,
            },
          });
        }
      }
      continue;
    }
    // 三级：标题相似（只比标题键长度接近的，省算力且防短标题误判）
    let similar = null, bestSim = 0;
    if (item.title_key.length >= 8) {
      for (const p of pool) {
        if (p.manualStatus === "merged" || p.manualStatus === "discarded") continue;
        if (!p.titleKey || p.titleKey.length < 8) continue;
        const ratio = Math.min(p.titleKey.length, item.title_key.length) /
          Math.max(p.titleKey.length, item.title_key.length);
        if (ratio < 0.6) continue;
        const sim = titleSimilarity(p.title, item.title);
        if (sim >= SIMILAR_THRESHOLD && sim > bestSim) { bestSim = sim; similar = p; }
      }
    }
    const clientRef = "ins-" + (++refSeq);
    const row = {
      ...item,
      client_ref: clientRef,
      first_seen_at: toIso(now),
      last_seen_at: toIso(now),
      duplicate_of: similar && similar.id != null ? similar.id : null,
      duplicate_of_ref: similar && similar.id == null ? similar.clientRef : null,
      status: computeStatus(
        { deadlineAt: item.deadline_at, firstSeenAt: now, duplicate: !!similar }, now),
      note: similar
        ? [item.note, "疑似与已有条目重复（标题相似度 " + bestSim.toFixed(2) + "），待人工确认，未自动合并"]
            .filter(Boolean).join("；")
        : item.note,
    };
    inserts.push(row);
    pool.push({
      id: null, clientRef, normalizedUrl: item.normalized_url, titleKey: item.title_key,
      domain: item.domain, title: item.title, firstSeenAt: now,
      deadlineAt: toMs(item.deadline_at), status: row.status, duplicateOf: row.duplicate_of,
    });
  }
  return { inserts, updates, skipped };
}

/** collectDeals sources -> source_runs 行（失败源名/原因原样保留，页面可见）。 */
export function sourceRunsFrom(sources, now = Date.now()) {
  return (sources || []).map((s) => ({
    run_at: toIso(now),
    source_key: String(s.key || ""),
    source_name: String(s.name || s.key || "未知来源"),
    state: ["ok", "empty", "failed", "filtered"].includes(s.state)
      ? s.state
      : (s.status === "正常" ? (s.count ? "ok" : "empty") : s.status === "已过滤" ? "filtered" : "failed"),
    item_count: Number.isFinite(s.count) ? s.count : 0,
    error: String(s.error || ""),
    note: String(s.note || ""),
  }));
}

/** 最近 source_runs（已按 run_at desc）-> 每源最新一条 + 失败源清单。 */
export function summarizeSourceRuns(runs) {
  const latest = new Map();
  for (const r of runs || []) {
    if (!latest.has(r.source_key)) latest.set(r.source_key, r);
  }
  const latestRuns = [...latest.values()];
  return {
    latestRuns,
    failedSources: latestRuns.filter((r) => r.state === "failed")
      .map((r) => ({ key: r.source_key, name: r.source_name, error: r.error || "抓取失败", runAt: r.run_at })),
    lastRunAt: latestRuns.length
      ? latestRuns.map((r) => r.run_at).sort().slice(-1)[0] : null,
  };
}

/* ---------- Supabase REST（只服务端，service_role；密钥只走 env） ---------- */
export function hubConfigured(env) {
  return !!(env && typeof env.SUPABASE_URL === "string" && env.SUPABASE_URL.trim() &&
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" && env.SUPABASE_SERVICE_ROLE_KEY.trim());
}
export class HubStoreError extends Error {
  constructor(status, pgCode, message) {
    super(message || "hub store error");
    this.status = status ?? null; this.pgCode = pgCode || null;
  }
}
export function hubRest(env, fetchImpl) {
  const base = String(env.SUPABASE_URL).trim().replace(/\/+$/, "");
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY).trim();
  const doFetch = fetchImpl || globalThis.fetch;
  async function request(method, path, { body, prefer } = {}) {
    let res;
    try {
      res = await doFetch(base + "/rest/v1/" + path, {
        method,
        headers: { apikey: key, Authorization: "Bearer " + key,
          "Accept-Profile": HUB_SCHEMA, "Content-Profile": HUB_SCHEMA,
          "Content-Type": "application/json", ...(prefer ? { Prefer: prefer } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) {
      throw new HubStoreError(null, null,
        "hub store unreachable: " + String(e && e.message || e).slice(0, 160));
    }
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = null; } }
    if (!res.ok) {
      // schema 未暴露（PGRST106）/表未建（42P01 等）如实抛，不假成功
      throw new HubStoreError(res.status, data && data.code ? String(data.code) : null,
        ("hub store " + res.status + ": " +
          String((data && (data.message || data.hint)) || text || "").slice(0, 200)).trim());
    }
    return { data, headers: res.headers };
  }
  return {
    async listExisting(limit = 1000) {
      const { data } = await request("GET",
        "items?select=id,normalized_url,title_key,domain,title,first_seen_at,deadline_at,status,manual_status,duplicate_of,content_hash" +
        "&order=last_seen_at.desc&limit=" + limit);
      return Array.isArray(data) ? data : [];
    },
    async insertSourceRuns(rows) {
      const { data } = await request("POST", "source_runs",
        { body: rows, prefer: "return=minimal" });
      return data;
    },
    async applyIngest(payload) {
      const { data } = await request("POST", "rpc/apply_ingest", { body: { p_payload: payload } });
      return data || {};
    },
    async latestSourceRuns(limit = 300) {
      const { data } = await request("GET",
        "source_runs?select=run_at,source_key,source_name,state,item_count,error,note" +
        "&order=run_at.desc,id.desc&limit=" + limit);
      return Array.isArray(data) ? data : [];
    },
    async countByStatus(status) {
      const { headers } = await request("GET",
        "items?select=id&limit=1&status=eq." + encodeURIComponent(status),
        { prefer: "count=exact" });
      const range = headers && typeof headers.get === "function"
        ? headers.get("content-range") : null;
      const total = range && range.includes("/") ? Number(range.split("/")[1]) : NaN;
      if (!Number.isFinite(total)) throw new HubStoreError(null, null, "hub store count missing");
      return total;
    },
    async listItems({ status, priority, category, limit, offset }) {
      let q = "items?select=*&order=priority.asc,last_seen_at.desc&limit=" + limit + "&offset=" + offset;
      if (status) q += "&status=eq." + encodeURIComponent(status);
      if (priority) q += "&priority=eq." + encodeURIComponent(priority);
      if (category) q += "&category=eq." + encodeURIComponent(category);
      const { data } = await request("GET", q);
      return Array.isArray(data) ? data : [];
    },
    async getItem(id) {
      const { data } = await request("GET", "items?id=eq." + encodeURIComponent(id) + "&select=*&limit=1");
      return Array.isArray(data) ? (data[0] || null) : null;
    },
    async reviewItem(args) {
      const { data } = await request("POST", "rpc/review_item", { body: args });
      return data;
    },
    async insertTask(row) {
      const { data } = await request("POST", "tasks?select=*",
        { body: row, prefer: "return=representation" });
      return Array.isArray(data) ? data[0] : data;
    },
    async listTasks(status) {
      let q = "tasks?select=*&order=created_at.desc&limit=200";
      if (status) q += "&status=eq." + encodeURIComponent(status);
      const { data } = await request("GET", q);
      return Array.isArray(data) ? data : [];
    },
    async transitionTask(args) {
      const { data } = await request("POST", "rpc/transition_task", { body: args });
      return data;
    },
    async claimTask(args) {
      const { data } = await request("POST", "rpc/claim_task", { body: args });
      return data;
    },
    async updateTaskDraft(args) {
      const { data } = await request("POST", "rpc/update_task_draft", { body: args });
      return data;
    },
    async approveTaskReview(args) {
      const { data } = await request("POST", "rpc/approve_task_review", { body: args });
      return data;
    },
  };
}

/* ---------- S2：站长鉴权 / 待复核 / 任务草稿（分支，S1 验收前不上线） ---------- */
export function checkOwnerAuth(context) {
  const env = context.env || {};
  const token = typeof env.AGENT_TASK_TOKEN === "string" ? env.AGENT_TASK_TOKEN.trim() : "";
  if (!token) return { status: 503, error: "auth_not_configured" };
  const m = /^Bearer\s+(.+)$/.exec(context.request.headers.get("authorization") || "");
  const given = m ? m[1].trim() : "";
  let diff = given.length ^ token.length;
  const n = Math.max(given.length, token.length);
  for (let i = 0; i < n; i++)
    diff |= (given.charCodeAt(i % (given.length || 1)) || 0) ^ (token.charCodeAt(i % (token.length || 1)) || 0);
  if (!m || diff !== 0 || given.length !== token.length) return { status: 401, error: "unauthorized" };
  if (!hubConfigured(env)) return { status: 503, error: "hub_store_not_configured" };
  return null;
}
export const ITEM_STATUSES = ["active","expiring","expired","needs_review","merged","discarded"];
export const ITEM_PRIORITIES = ["高","中","低"];
export function parseItemFilters(params) {
  const status = params.get("status") || "";
  const priority = params.get("priority") || "";
  if (status && !ITEM_STATUSES.includes(status)) return { error: "bad_status" };
  if (priority && !ITEM_PRIORITIES.includes(priority)) return { error: "bad_priority" };
  const limit = Math.min(200, Math.max(1, parseInt(params.get("limit") || "50", 10) || 50));
  const offset = Math.max(0, parseInt(params.get("offset") || "0", 10) || 0);
  return { status, priority, category: params.get("category") || "", limit, offset };
}

export const SENSITIVE_STEP_RE = /(支付|付款|充值|提现|下单|购买|账号|注册|登录|登陆|交易|发布|发帖|转账|授权|验证码|密码|pay|login|register|trade|publish|checkout)/i;
/** A 白名单按固定动作类型字段判定，不按 action 子串（防“整理资料后绑卡…”借子串标 A）。
 *  action_type 枚举：organize 整理 / copywriting 写文案 / remind 提醒 / other 其他。
 *  只有前三类可标 A；缺失/非法类型一律 other。敏感词仍强制 C 兜底。 */
export const STEP_ACTION_TYPES = ["organize", "copywriting", "remind", "other"];
export const AUTO_A_ACTION_TYPES = ["organize", "copywriting", "remind"];
/** 借白名单类型夹带危险动作（绑卡/续费/抢购等）时 A 降 B 兜底。 */
export const AUTO_A_DANGER_RE = /(绑卡|银行卡|实名|自动续费|续费|扫码|抢购|充值|下单)/;
/** 代码强制：敏感步骤一律 C；非白名单类型 A 降 B。改动记录 forced，与 DB 触发器同口径。 */
export function forceSensitiveSteps(steps) {
  const forced = [];
  const out = (steps || []).map((s, i) => {
    const step = { seq: Number(s.seq) || i + 1, action: String(s.action || ""),
      action_type: STEP_ACTION_TYPES.includes(s.action_type) ? s.action_type : "other",
      automation: ["A","B","C"].includes(s.automation) ? s.automation : "C",
      evidence_url: String(s.evidence_url || s.evidenceUrl || ""),
      artifact: String(s.artifact || ""), blocker: String(s.blocker || "") };
    if (SENSITIVE_STEP_RE.test(step.action) && step.automation !== "C") {
      forced.push(step.seq); step.automation = "C";
    } else if (step.automation === "A" && (!AUTO_A_ACTION_TYPES.includes(step.action_type)
        || AUTO_A_DANGER_RE.test(step.action))) {
      forced.push(step.seq); step.automation = "B";
    }
    return step;
  });
  return { steps: out, forced };
}
/**
 * 草稿校验（代码把关，模型只出草稿）：字段齐全、每步有依据链接且域名与条目同源
 * （抓来内容当数据不当指令，模型编的外链不通过）、截止只取条目。
 * 返回 {ok, errors, draft}；不通过由调用方落 draft+review_needed。
 */
export function validateTaskDraft(draft, item) {
  const errors = [];
  const d = draft || {};
  if (!String(d.goal || "").trim()) errors.push("goal 缺失");
  if (!Array.isArray(d.steps) || !d.steps.length) errors.push("steps 缺失");
  const itemDomain = item ? (item.domain || urlDomain(item.source_url)) : "";
  const { steps, forced } = forceSensitiveSteps(d.steps || []);
  for (const s of steps) {
    if (!s.action.trim()) errors.push("step " + s.seq + " action 缺失");
    if (!normalizeUrl(s.evidence_url)) errors.push("step " + s.seq + " 依据链接缺失/非法");
    else if (itemDomain && urlDomain(s.evidence_url) !== itemDomain)
      errors.push("step " + s.seq + " 依据链接与条目不同源（疑似模型编造）");
  }
  if (!String(d.skip_if ?? d.skipIf ?? "").trim()) errors.push("skip_if 缺失");
  return { ok: errors.length === 0, errors, forced,
    draft: { goal: String(d.goal || "").trim() || ("处理情报：" + String((item && item.title) || "未命名条目")), // 缺 goal 用条目标题兜底落待复核，不报错丢草稿
      prerequisites: Array.isArray(d.prerequisites) ? d.prerequisites.map(String) : [],
      steps, risks: String(d.risks || ""), skip_if: String(d.skip_if ?? d.skipIf ?? ""),
      artifacts: Array.isArray(d.artifacts) ? d.artifacts.map(String) : [],
      resume_step: Math.max(1, parseInt(d.resume_step ?? d.resumeStep ?? 1, 10) || 1),
      deadline_at: item ? (item.deadline_at ?? null) : null } };
}
/** 无模型/模型失败时的确定性模板草稿：只用条目已核实字段，不编活动细节。 */
export function templateTaskDraft(item) {
  const url = item.source_url || "";
  return { goal: "处理情报：" + (item.title || ""),
    prerequisites: ["打开原文确认活动规则与截止时间"],
    steps: [
      { seq: 1, action: "打开原文核对规则、门槛与截止", action_type: "other", automation: "B", evidence_url: url, artifact: "", blocker: "" },
      { seq: 2, action: "按原文要求完成参与（涉及账号/登录/支付时人工操作）", action_type: "other", automation: "C", evidence_url: url, artifact: "", blocker: "" },
      { seq: 3, action: "记录结果与产物，归档为 SOP", action_type: "organize", automation: "B", evidence_url: url, artifact: "", blocker: "" },
    ],
    risks: item.note || "规则以原文为准，未核实细节不假设",
    skip_if: "原文已下线、已过期或门槛不满足时直接跳过",
    artifacts: [], resume_step: 1 };
}
export const REVIEW_ACTIONS = ["confirm", "merge", "discard"];
export const REVIEW_BATCH_MAX = 100;
/**
 * 待复核批量入参归一化。两种形态：
 *  {items:[{id,action,mergeIntoId?,note?,force?}]} 逐条可不同动作；
 *  {ids:[1,2],action,mergeIntoId?,note?,force?} 同动作套用到全部 id（merge 时共用目标）。
 * 返回 {batch:true, entries:[{id,action,mergeInto,note,force}]} 或 {error}；
 * 单条形态返回 {batch:false, entries:[一条]}，调用方共用同一执行路径。
 * 逐条参数非法不整批拒绝：该条带 error 占位，执行时记失败、其余照常（部分失败不回滚）。
 */
export function parseReviewBatch(body) {
  const b = body || {};
  let raw;
  if (Array.isArray(b.items)) raw = b.items;
  else if (Array.isArray(b.ids)) raw = b.ids.map((id) => ({ id, action: b.action,
    mergeIntoId: b.mergeIntoId, note: b.note, force: b.force }));
  else if (b.id != null) raw = [b];
  else return { error: "bad_body" };
  if (!raw.length) return { error: "empty_batch" };
  if (raw.length > REVIEW_BATCH_MAX) return { error: "batch_too_large", max: REVIEW_BATCH_MAX };
  const seen = new Set();
  const entries = raw.map((r) => {
    const id = Number(r && r.id);
    const action = String((r && r.action) || "");
    const mergeInto = r && r.mergeIntoId != null ? Number(r.mergeIntoId) : null;
    let error = null;
    if (!Number.isInteger(id) || id <= 0) error = "bad_id";
    else if (!REVIEW_ACTIONS.includes(action)) error = "bad_action";
    else if (action === "merge" && (!Number.isInteger(mergeInto) || mergeInto <= 0))
      error = "merge_target_required";
    else if (action === "merge" && mergeInto === id) error = "merge_into_self";
    else if (seen.has(id)) error = "duplicate_id_in_batch";
    if (Number.isInteger(id) && id > 0) seen.add(id);
    return { id: Number.isInteger(id) ? id : null, action, mergeInto,
      note: String((r && r.note) || "").slice(0, 500), force: !!(r && r.force), error };
  });
  return { batch: Array.isArray(b.items) || Array.isArray(b.ids), entries };
}
export const TASK_TRANSITIONS = {
  draft: ["ready","cancelled"], ready: ["cancelled"], // ready->running 只走 claim（计重试），transition 直转拒绝
  running: ["blocked","done","failed","cancelled"],
  blocked: ["running","cancelled","failed"],
  failed: ["ready","blocked","cancelled"], done: [], cancelled: [],
};
export function isLegalTaskTransition(from, to, attempts = 0) {
  if (from === "failed" && to === "ready") return attempts < 3;
  return (TASK_TRANSITIONS[from] || []).includes(to);
}
