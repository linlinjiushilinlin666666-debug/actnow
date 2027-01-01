// GET /api/office/agent-inbox?agentId=muse-1 —— 内部 Agent 的待处理任务收件箱
// 鉴权：Authorization: Bearer <AGENT_TASK_TOKEN>（不是用户登录态；普通用户 token 一律 403）
// 只返回 pending / claimed / in_progress / submitted 任务；不返回 owner 账号、邮箱、收益明细等隐私字段。
import { json, nowIso, isSupaConfigured, currentUser } from '../_handoff-lib.js';
import { officeError, fail, str, agentTokenOk, isKnownAgent, agentDisplayName } from '../_office-lib.js';
import { listAgentInbox } from '../_office-task-lib.js';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization',
  'access-control-max-age': '86400',
};

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    if (!isSupaConfigured(env)) return json({ ok: false, code: 'store_not_configured', error: '服务端存储未配置' }, 503);
    const token = (function () {
      const h = request.headers.get('authorization') || '';
      const m = /^Bearer\s+(.+)$/i.exec(h.trim());
      return m ? m[1].trim() : '';
    })();
    const configured = typeof env.AGENT_TASK_TOKEN === 'string' && env.AGENT_TASK_TOKEN.trim().length > 0;
    if (!configured) fail(403, 'agent_token_not_configured', '服务端未配置 AGENT_TASK_TOKEN，内部 Agent 收件箱接口未启用');
    if (!agentTokenOk(env, token)) {
      // 区分「登录用户 token 越权调用 → 403」与「无有效凭据 → 401」
      const user = token ? await currentUser(env, request).catch(() => null) : null;
      if (user && user.id) fail(403, 'agent_token_required', '收件箱只接受内部 Agent token（用户登录态不可调用）');
      fail(401, 'unauthorized', '未授权的 Agent token（请确认 AGENT_TASK_TOKEN 配置一致）');
    }
    const url = new URL(request.url);
    const agentId = str(url.searchParams.get('agentId'), 40);
    if (!agentId) fail(400, 'agent_required', '缺少 agentId');
    if (!isKnownAgent(agentId) || agentId === 'owner') {
      fail(400, 'unknown_agent', 'agentId 必须是已注册的内部 Agent（doubao / workbuddy / muse-1 / muse-2）');
    }
    const out = await listAgentInbox(env, agentId);
    return json({
      ok: true, agentId, agentName: agentDisplayName(agentId),
      tasks: out.tasks, counts: out.counts, serverNow: nowIso(),
    });
  } catch (e) {
    return officeError(e);
  }
}
