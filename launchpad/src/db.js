// 阶段2 DB 访问层骨架：Postgres（Supabase）选型已定，本轮只落代码层，不连真实库。
// env 名：DATABASE_URL（直连串，优先）或 SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY。
// 密钥只走 env：本模块对外只报告“是否已配置”，绝不回显连接串/密钥值。
// 无真实库时所有仓库方法抛结构化 DbNotConfigured，不抛假成功。

export const DB_ENV_NAMES = ["DATABASE_URL", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
export const MIGRATION_FILES = ["db/migrations/0001_init.sql"];

export class DbNotConfiguredError extends Error {
  constructor(missing) {
    super("数据库未配置，缺少 env: " + missing.join(", "));
    this.name = "DbNotConfiguredError";
    this.code = "db_not_configured";
    this.missing = missing;
  }
}

// 只返回配置状态与缺失项，不返回任何密钥值。
export function readDbConfig(env) {
  const has = (k) => !!(env && typeof env[k] === "string" && env[k].trim() !== "");
  if (has("DATABASE_URL")) return { configured: true, mode: "database_url", missing: [] };
  if (has("SUPABASE_URL") && has("SUPABASE_SERVICE_ROLE_KEY")) return { configured: true, mode: "supabase", missing: [] };
  const missing = [];
  if (!has("SUPABASE_URL")) missing.push("SUPABASE_URL");
  if (!has("SUPABASE_SERVICE_ROLE_KEY")) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  return { configured: false, mode: null, missing: ["DATABASE_URL 或 (" + missing.join(" + ") + ")"] };
}

// 迁移计划：连接串就位后由 scripts/migrate.mjs 按序执行 MIGRATION_FILES。
export function planMigrations(env) {
  const cfg = readDbConfig(env);
  return {
    ready: cfg.configured,
    mode: cfg.mode,
    files: [...MIGRATION_FILES],
    blockedBy: cfg.configured ? [] : cfg.missing,
    note: cfg.configured
      ? "连接串已就位，可运行 node launchpad/scripts/migrate.mjs 执行迁移"
      : "Supabase 项目与连接串未就位（本人创建后填 CF secret / 本地 env），迁移未执行",
  };
}

// Postgres 仓库：query(text, params) => Promise<{rows}> 由部署层注入（pg 驱动或 Supabase RPC 封装）。
// 方法签名与 repository.js 内存仓库一致；SQL 全部参数化，resume_url/token_hash 永不出现在 SELECT 里。
export function createPostgresRepository({ env, query } = {}) {
  const cfg = readDbConfig(env);
  const q = async (text, params) => {
    if (!cfg.configured) throw new DbNotConfiguredError(cfg.missing);
    if (typeof query !== "function") {
      const e = new Error("Postgres query 执行器未注入（真实库联调待连接串与驱动就位）");
      e.code = "db_executor_missing";
      throw e;
    }
    return query(text, params);
  };
  const one = async (text, params) => (await q(text, params)).rows[0] || null;

  return {
    kind: "postgres",
    config: () => ({ configured: cfg.configured, mode: cfg.mode }),
    rawItems: {
      insert: (row) => one(
        "insert into launchpad.raw_items(source,url,content,content_hash,fetched_at) values($1,$2,$3,$4,$5) " +
        "on conflict(content_hash) do nothing returning id",
        [row.source, row.url, row.content, row.content_hash, row.fetched_at]),
      findByHash: (hash) => one("select id,event_id,source,url,fetched_at from launchpad.raw_items where content_hash=$1", [hash]),
      attachToEvent: (rawId, eventId) => one("update launchpad.raw_items set event_id=$2 where id=$1 returning id,event_id", [rawId, eventId]),
    },
    events: {
      create: (item) => one(
        "insert into launchpad.events(launch_type,round,chain,contract,deadline_at) values($1,$2,$3,$4,$5) returning *",
        [item.launchType, item.round, item.chain, item.contract, item.deadlineAt]),
      get: (id) => one("select * from launchpad.events where id=$1", [id]),
      list: async () => (await q("select * from launchpad.events order by id desc limit 200")).rows,
    },
    eventKeys: {
      add: (eventId, key) => one(
        "insert into launchpad.event_keys(event_id,key_type,key_value) values($1,$2,$3) " +
        "on conflict(key_type,key_value) do nothing returning event_id",
        [eventId, key.key_type, key.key_value]),
      lookup: async (keyType, keyValue) => {
        const r = await one("select event_id from launchpad.event_keys where key_type=$1 and key_value=$2", [keyType, keyValue]);
        return r ? r.event_id : null;
      },
      forEvent: async (eventId) => (await q("select key_type,key_value from launchpad.event_keys where event_id=$1", [eventId])).rows,
    },
    assessments: {
      insert: (row) => one(
        "insert into launchpad.assessments(event_id,event_version,model_version,prompt_version,dimensions,score,risks,veto,suggested_pct) " +
        "values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id,created_at",
        [row.event_id, row.event_version, row.model_version, row.prompt_version,
         JSON.stringify(row.dimensions), row.score, JSON.stringify(row.risks || []),
         JSON.stringify(row.veto || []), row.suggested_pct ?? 0]),
      latestForEvent: (eventId) => one(
        "select * from launchpad.assessments where event_id=$1 order by created_at desc limit 1", [eventId]),
    },
    decisions: {
      insert: (row) => one(
        "insert into launchpad.decisions(task_id,assessment_id,choice,actual_pct,tx_hash) values($1,$2,$3,$4,$5) returning id,decided_at",
        [row.task_id, row.assessment_id ?? null, row.choice, row.actual_pct ?? null, row.tx_hash ?? null]),
    },
    outcomes: {
      insert: (row) => one(
        "insert into launchpad.outcomes(event_id,price_change,broke_issue,refunded,unlock_note) values($1,$2,$3,$4,$5) " +
        "on conflict(event_id,checked_at) do nothing returning event_id,checked_at",
        [row.event_id, row.price_change ?? null, row.broke_issue ?? null, row.refunded ?? null, row.unlock_note ?? null]),
    },
    taskLogs: {
      append: (row) => one(
        "insert into launchpad.task_logs(task_id,from_state,to_state,actor,payload) values($1,$2,$3,$4,$5) returning id,at",
        [row.task_id, row.from_state ?? null, row.to_state, row.actor, JSON.stringify(row.payload || {})]),
    },
    tasks: {
      // 注意：不 SELECT resume_url，服务端专用字段不进任何返回前端的查询。
      get: (id) => one(
        "select id,event_id,sop_id,sop_version,state,state_version,state_changed_at from launchpad.tasks where id=$1", [id]),
      listWaiting: async () => (await q(
        "select task_id,event_id,state_changed_at,deadline_at,has_live_token from launchpad.waiting_reconcile_candidates")).rows,
      transition: async (taskId, from, fromVersion, to, actor, payload) => {
        const r = await one("select launchpad.transition_task($1,$2,$3,$4,$5,$6) as ok",
          [taskId, from, fromVersion, to, actor, JSON.stringify(payload || {})]);
        return !!(r && r.ok);
      },
    },
  };
}
