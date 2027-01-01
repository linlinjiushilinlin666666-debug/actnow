// 测试专用：一键启动本地运行时（真实 Postgres 引擎 + 模型桩 + 真实 Pages Functions）
import { startLocalSupabase } from './local-supabase.mjs';
import { startModelStub } from './local-model-stub.mjs';
import { startLocalPages } from './local-pages.mjs';

export async function startRuntime(opts) {
  const o = opts || {};
  const ports = Object.assign({ pages: 8790, supabase: 8791, model: 8792 }, o.ports || {});
  const supabase = await startLocalSupabase(ports.supabase);
  const model = await startModelStub(ports.model);
  const env = Object.assign({
    SUPABASE_URL: supabase.url,
    SUPABASE_SERVICE_ROLE_KEY: 'local-service-role-key',
    HANDOFF_MODEL_BASE_URL: 'http://127.0.0.1:' + ports.model + '/v1',
    HANDOFF_MODEL_API_KEY: 'local-model-key',
    HANDOFF_MODEL: 'actnow-local-stub',
    HANDOFF_SITE_URL: 'http://127.0.0.1:' + ports.pages,
    HANDOFF_IP_SALT: 'local-test-salt',
    AGENT_TASK_TOKEN: 'local-agent-task-token',
  }, o.env || {});
  const pages = await startLocalPages(ports.pages, env);
  return {
    supabase, model, pages, env,
    pagesUrl: 'http://127.0.0.1:' + ports.pages,
    async close() {
      await new Promise((r) => pages.close().then(r));
      await new Promise((r) => model.close().then(r));
      await supabase.close();
    },
  };
}
