// 打新调度 V1 阶段2 · 配置健康检查（只报 env 是否就位，绝不回显密钥值）
// GET /api/launchpad-health
import { readDbConfig, planMigrations } from "../../launchpad/src/db.js";
import { resolveRepository } from "../../launchpad/src/supabase-rest.js";
import { wxpusherConfigured } from "../../launchpad/src/notify.js";

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function onRequest(context) {
  const env = context.env || {};
  const db = readDbConfig(env);
  return json({
    ok: true,
    service: "launchpad",
    stage: 2,
    db: { configured: db.configured, mode: db.mode, missing: db.missing, schema: "launchpad" },
    // 仓库接线状态：postgres(REST 已接线) / executor_missing(只有 DATABASE_URL) / memory(未配置回退)
    repo: (() => { const r = resolveRepository({ env }); return { kind: r.wiring, transport: r.transport, fallbackReason: r.fallbackReason }; })(),
    migrations: planMigrations(env),
    scoringModel: {
      configured: !!env.DASHSCOPE_API_KEY,
      model: env.LAUNCHPAD_SCORING_MODEL || env.DASHSCOPE_MODEL || "deepseek-v4.1-flash-1214",
    },
    notify: { wxpusherConfigured: wxpusherConfigured(env), telegramBot: "not_created_optional" },
    orchestration: { callbackSecretConfigured: !!env.LAUNCHPAD_CALLBACK_SECRET, n8n: "stage5_not_deployed" },
  });
}
