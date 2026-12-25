// 打新调度 V1 · Supabase REST(PostgREST) 仓库接线（2026-12-26，MS-A）
// 选型（主管已定）：优先 REST，不引 pg 直连驱动（CF Pages Functions 受限）。
// 现有 db.js 的 createPostgresRepository 是参数化 SQL（$1,$2…），PostgREST 不跑自由 SQL，
// 故按任务二选一的 (b)：把各方法改写为对应 REST 端点调用（select/insert/update +
// Prefer 头），保留与 SQL 仓库相同的方法签名与返回形状；
// transition_task / consume_action_token / invalidate_task_tokens 走 RPC。
// 表与函数都在 launchpad schema（非 public），REST 请求必须带 profile 头：
//   读 Accept-Profile: launchpad，写 Content-Profile: launchpad（本模块两者都带）。
//   前提：Supabase 项目 API 设置里已把 launchpad 加入 Exposed schemas 并给
//   service_role 授权；未暴露时 PostgREST 返回 PGRST106，错误结构化抛出、不假成功。
// 鉴权：apikey = SUPABASE_SERVICE_ROLE_KEY，Authorization: Bearer 同值，只走 env，
//   绝不硬编码、不进日志/响应。新版 sb_secret_ key 若 REST 不识别（401），需在
//   Supabase 控制台 /settings/api-keys/legacy 取 legacy JWT 替换 env（本人操作）。
// 红线：resume_url / token_hash 永不出现在任何 select 里；本库不存私钥/助记词/
//   签名会话/提现密钥。
import { readDbConfig, DbNotConfiguredError } from "./db.js";
import { createMemoryRepository } from "./repository.js";

export const LAUNCHPAD_SCHEMA = "launchpad";

export class DbRestError extends Error {
  constructor({ status, pgCode, message, code }) {
    super(message || "Supabase REST 请求失败");
    this.name = "DbRestError";
    this.code = code || "db_rest_error";
    this.status = status ?? null;
    this.pgCode = pgCode || null;
  }
}

const asJson = (v, fallback) => {
  if (v == null) return fallback;
  if (typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
  return v;
};

// REST 仓库：方法签名/返回形状与 db.js createPostgresRepository 一致。
export function createSupabaseRestRepository({ env, fetchImpl } = {}) {
  const cfg = readDbConfig(env);
  const doFetch = fetchImpl || globalThis.fetch;
  const base = env && typeof env.SUPABASE_URL === "string"
    ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const key = env && typeof env.SUPABASE_SERVICE_ROLE_KEY === "string"
    ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";

  async function request(method, path, { body, prefer } = {}) {
    if (!cfg.configured || cfg.mode !== "supabase" || !base || !key) {
      throw new DbNotConfiguredError(cfg.missing && cfg.missing.length ? cfg.missing : ["SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY"]);
    }
    let res;
    try {
      res = await doFetch(`${base}/rest/v1/${path}`, {
        method,
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          "Accept-Profile": LAUNCHPAD_SCHEMA,
          "Content-Profile": LAUNCHPAD_SCHEMA,
          "Content-Type": "application/json",
          ...(prefer ? { Prefer: prefer } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) {
      throw new DbRestError({ code: "db_rest_unreachable", message: "Supabase REST 不可达: " + String(e && e.message || e).slice(0, 160) });
    }
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = null; } }
    if (!res.ok) {
      throw new DbRestError({
        status: res.status,
        pgCode: data && data.code ? String(data.code) : null,
        message: ("Supabase REST " + res.status + ": " +
          String((data && (data.message || data.hint)) || text || "").slice(0, 200)).trim(),
      });
    }
    return data;
  }
  const rows = async (method, path, opts) => {
    const d = await request(method, path, opts);
    return Array.isArray(d) ? d : (d == null ? [] : [d]);
  };
  const one = async (method, path, opts) => (await rows(method, path, opts))[0] || null;
  const REP = "return=representation";
  const IGNORE_DUP = "resolution=ignore-duplicates,return=representation";
  const eq = (col, v) => `${col}=eq.${encodeURIComponent(v)}`;

  return {
    kind: "postgres",
    transport: "rest",
    config: () => ({ configured: cfg.configured, mode: cfg.mode }),
    rawItems: {
      // on conflict(content_hash) do nothing returning id：重复时返回 null（与 SQL 版一致）
      insert: (row) => one("POST", "raw_items?on_conflict=content_hash&select=id", {
        prefer: IGNORE_DUP,
        body: { source: row.source, url: row.url ?? null, content: row.content,
                content_hash: row.content_hash, fetched_at: row.fetched_at },
      }),
      findByHash: (hash) => one("GET",
        `raw_items?${eq("content_hash", hash)}&select=id,event_id,source,url,fetched_at&limit=1`),
      attachToEvent: (rawId, eventId) => one("PATCH",
        `raw_items?${eq("id", rawId)}&select=id,event_id`,
        { prefer: REP, body: { event_id: eventId } }),
      // 仅供受控联调清理自己的测试行：source+hash 双条件，删不到别人的行。
      removeTestRow: async (source, hash) => (await rows("DELETE",
        `raw_items?${eq("source", source)}&${eq("content_hash", hash)}&select=id`,
        { prefer: REP })).length,
    },
    events: {
      create: (item) => one("POST", "events?select=*", {
        prefer: REP,
        body: { launch_type: item.launchType, round: item.round ?? null, chain: item.chain ?? null,
                contract: item.contract ?? null, deadline_at: item.deadlineAt ?? null },
      }),
      get: (id) => one("GET", `events?${eq("id", id)}&select=*&limit=1`),
      list: () => rows("GET", "events?select=*&order=id.desc&limit=200"),
    },
    eventKeys: {
      add: (eventId, k) => one("POST", "event_keys?on_conflict=key_type,key_value&select=event_id", {
        prefer: IGNORE_DUP,
        body: { event_id: eventId, key_type: k.key_type, key_value: k.key_value },
      }),
      lookup: async (keyType, keyValue) => {
        const r = await one("GET",
          `event_keys?${eq("key_type", keyType)}&${eq("key_value", keyValue)}&select=event_id&limit=1`);
        return r ? r.event_id : null;
      },
      forEvent: (eventId) => rows("GET", `event_keys?${eq("event_id", eventId)}&select=key_type,key_value`),
    },
    assessments: {
      insert: (row) => one("POST", "assessments?select=id,created_at", {
        prefer: REP,
        body: { event_id: row.event_id, event_version: row.event_version,
                model_version: row.model_version, prompt_version: row.prompt_version,
                dimensions: asJson(row.dimensions, {}), score: row.score,
                risks: asJson(row.risks, []), veto: asJson(row.veto, []),
                suggested_pct: row.suggested_pct ?? 0 },
      }),
      latestForEvent: (eventId) => one("GET",
        `assessments?${eq("event_id", eventId)}&select=*&order=created_at.desc&limit=1`),
    },
    decisions: {
      insert: (row) => one("POST", "decisions?select=id,decided_at", {
        prefer: REP,
        body: { task_id: row.task_id, assessment_id: row.assessment_id ?? null,
                choice: row.choice, actual_pct: row.actual_pct ?? null, tx_hash: row.tx_hash ?? null },
      }),
    },
    outcomes: {
      insert: (row) => one("POST", "outcomes?on_conflict=event_id,checked_at&select=event_id,checked_at", {
        prefer: IGNORE_DUP,
        body: { event_id: row.event_id, price_change: row.price_change ?? null,
                broke_issue: row.broke_issue ?? null, refunded: row.refunded ?? null,
                unlock_note: row.unlock_note ?? null },
      }),
    },
    taskLogs: {
      append: (row) => one("POST", "task_logs?select=id,at", {
        prefer: REP,
        body: { task_id: row.task_id, from_state: row.from_state ?? null, to_state: row.to_state,
                actor: row.actor, payload: asJson(row.payload, {}) },
      }),
    },
    tasks: {
      // 注意：不 select resume_url，服务端专用字段不进任何返回前端的查询。
      get: (id) => one("GET",
        `tasks?${eq("id", id)}&select=id,event_id,sop_id,sop_version,state,state_version,state_changed_at&limit=1`),
      listWaiting: () => rows("GET",
        "waiting_reconcile_candidates?select=task_id,event_id,state_changed_at,deadline_at,has_live_token"),
      transition: async (taskId, from, fromVersion, to, actor, payload) => {
        const d = await request("POST", "rpc/transition_task", {
          body: { p_task_id: taskId, p_from: from, p_from_version: fromVersion,
                  p_to: to, p_actor: actor, p_payload: asJson(payload, {}) },
        });
        return d === true;
      },
    },
    actionTokens: {
      // 原子消费：返回 [{task_id, assessment_id}]，空数组=令牌无效/已用/过期/版本漂移。
      // 只传 hash，明文 token 永不落库、不进日志。
      consume: (tokenHash, eventVersion) => rows("POST", "rpc/consume_action_token", {
        body: { p_token_hash: tokenHash, p_event_version: eventVersion },
      }),
      invalidateForTask: async (taskId) => {
        const d = await request("POST", "rpc/invalidate_task_tokens", { body: { p_task_id: taskId } });
        return typeof d === "number" ? d : 0;
      },
    },
  };
}

// 仓库接线总入口：
// - SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY 就位 → postgres(REST) 仓库；
// - 只有 DATABASE_URL（无 pg 驱动/执行器）→ executor_missing，回退内存仓库（仅离线/单测）；
// - 未配置 → memory 回退 + 结构化 DbNotConfiguredError。
// 生产端点必须看 wiring：非 "postgres" 时如实报错，不得拿内存仓库假装已落库。
export function resolveRepository({ env, fetchImpl } = {}) {
  const cfg = readDbConfig(env);
  if (cfg.configured && cfg.mode === "supabase") {
    return { wiring: "postgres", transport: "rest", fallbackReason: null, error: null,
             repo: createSupabaseRestRepository({ env, fetchImpl }) };
  }
  if (cfg.configured && cfg.mode === "database_url") {
    const e = new Error("DATABASE_URL 已配置但 pg 执行器未接入（本轮走 Supabase REST，需 SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY）");
    e.code = "db_executor_missing";
    return { wiring: "executor_missing", transport: null, fallbackReason: "db_executor_missing",
             error: e, repo: createMemoryRepository() };
  }
  return { wiring: "memory", transport: null, fallbackReason: "db_not_configured",
           error: new DbNotConfiguredError(cfg.missing), repo: createMemoryRepository() };
}
