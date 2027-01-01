// POST /api/office/action —— AI 协作办公室写操作
// 登录用户（Bearer 用户 access token）：coach / update_roles / ack_event
// 内部 Agent（Bearer AGENT_TASK_TOKEN）：heartbeat / agent_message
// 所有写入都带 agent_id（actor）；项目主记录仍是 user_metadata.actnow_projects，不另建第二事实源。
import { json, nowIso, isSupaConfigured, currentUser, safeHttpUrl, enc, supa } from '../_handoff-lib.js';
import {
  OFFICE, ROLE_KEYS, ensureAgents, agentView, heartbeat, setAgentBubble, mutateProjects, enrichProject, applyDerivedToRecord,
  currentStepOf, isKnownAgent, agentDisplayName, str, officeError, fail, readBody, bearerToken, agentTokenOk,
} from '../_office-lib.js';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization',
  'access-control-max-age': '86400',
};

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    if (!isSupaConfigured(env)) return json({ ok: false, code: 'store_not_configured', error: '服务端存储未配置' }, 503);
    const body = await readBody(request);
    const action = str(body.action, 40);
    const token = bearerToken(request);
    const agentTokenConfigured = typeof env.AGENT_TASK_TOKEN === 'string' && env.AGENT_TASK_TOKEN.trim().length > 0;
    const isAgent = agentTokenOk(env, token);
    const agentOnly = action === 'heartbeat' || action === 'agent_message';
    // 未配置 AGENT_TASK_TOKEN：Agent 相关接口给出清晰 403，不假装成功（用户侧接口不受影响）
    if (agentOnly && !agentTokenConfigured) {
      fail(403, 'agent_token_not_configured', '服务端未配置 AGENT_TASK_TOKEN，内部 Agent 心跳与实时消息接口未启用');
    }
    let user = null;
    if (!isAgent) {
      user = await currentUser(env, request);
      if (!user || !user.id) {
        if (agentOnly) fail(401, 'unauthorized', '未授权的 Agent token（请确认 AGENT_TASK_TOKEN 配置一致）');
        fail(401, 'unauthorized', '登录已失效，请重新登录');
      }
    }
    if (action === 'heartbeat') {
      if (!isAgent) fail(403, 'agent_token_required', '心跳只接受内部 Agent token');
      const view = await heartbeat(env, body);
      return json({ ok: true, agent: view, serverNow: nowIso() });
    }
    if (action === 'agent_message') {
      if (!isAgent) fail(403, 'agent_token_required', '实时消息只接受内部 Agent token（用户登录态不可代发）');
      const view = await setAgentBubble(env, body);
      return json({ ok: true, agent: view });
    }
    if (isAgent) fail(403, 'owner_only', '该操作只允许登录用户本人执行');
    switch (action) {
      case 'coach': return json(await handleCoach(env, user, body));
      case 'update_roles': return json(await handleUpdateRoles(env, user, body));
      case 'ack_event': return json(await handleAckEvent(env, user, body));
      case 'agents': {
        const rows = await ensureAgents(env);
        const now = nowIso();
        return json({ ok: true, agents: rows.map((r) => agentView(r, now)), serverNow: now });
      }
      default: fail(400, 'unknown_action', '不支持的 action');
    }
  } catch (e) {
    return officeError(e);
  }
}

function findRecord(list, projectId) {
  const idx = list.findIndex((p) => p && p.id === projectId);
  if (idx < 0) fail(404, 'project_not_found', '项目记录不存在（请确认已同步到云端）');
  return idx;
}

/* ---------------------------- 教练：一步一教动作 ---------------------------- */
async function handleCoach(env, user, body) {
  const projectId = str(body.projectId, 80);
  const stepId = str(body.stepId, 24);
  const op = str(body.op, 20);
  const OPS = ['done', 'stuck', 'skip', 'evidence', 'verify', 'assign_muse'];
  if (!projectId) fail(400, 'project_required', '缺少 projectId');
  if (OPS.indexOf(op) < 0) fail(400, 'bad_op', '不支持的教练操作');
  const text = str(body.text, OFFICE.COACH_TEXT_MAX);
  let evidenceUrl = '';
  if (body.evidenceUrl) {
    evidenceUrl = safeHttpUrl(body.evidenceUrl);
    if (!evidenceUrl) fail(400, 'bad_evidence_url', '证据链接只支持 http(s) 地址');
  }
  const out = await mutateProjects(env, user.id, (list) => {
    const idx = findRecord(list, projectId);
    const record = applyDerivedToRecord(list[idx], enrichProject(list[idx]));
    const view = enrichProject(record);
    const steps = view.stepsTrack;
    if (!steps.length) fail(400, 'no_steps', '这个项目还没有可执行的步骤（请先在项目记录里补齐标准步骤）');
    let step = stepId ? steps.find((s) => s.id === stepId) : (steps.find((s) => s.id === view.currentStepId) || steps[steps.length - 1]);
    if (!step) fail(404, 'step_not_found', '步骤不存在');
    if (op === 'evidence' && !evidenceUrl) fail(400, 'evidence_required', '请填写证据链接（http/https）');

    const now = nowIso();
    const actor = 'owner';
    const actorName = agentDisplayName('owner');
    const nextOf = () => {
      const cur = currentStepOf(steps);
      if (!cur) return '全部步骤已走完；如有周期领取，按提醒日期继续打卡。';
      return '第 ' + (steps.indexOf(cur) + 1) + ' 步：' + cur.title;
    };
    let logKind = op === 'assign_muse' ? 'assign' : op;
    let logText = text;
    let next = '';
    let assignee = '';
    let logStatus = 'done';

    if (op === 'done') {
      if (evidenceUrl) {
        step.status = 'verify_pending';
        step.evidenceUrl = evidenceUrl;
        logText = logText || '提交完成并附上证据，等待核验';
      } else {
        step.status = 'self_reported';
        logText = logText || '用户自报完成，待补证据（未核验前不算已核实）';
      }
      step.assignee = '';
      step.updatedAt = now;
      next = nextOf();
    } else if (op === 'stuck') {
      step.status = 'blocked';
      step.assignee = 'muse-1';
      step.updatedAt = now;
      assignee = 'muse-1';
      logStatus = 'open';
      logText = logText || '卡在这一步，需要协助';
      next = '已生成阻塞任务并指派 Muse-1 排查：' + logText;
    } else if (op === 'skip') {
      step.status = 'skipped';
      step.updatedAt = now;
      logText = logText || '先跳过这一步';
      next = nextOf();
    } else if (op === 'evidence') {
      step.evidenceUrl = evidenceUrl;
      step.updatedAt = now;
      if (step.status !== 'done') step.status = 'verify_pending';
      logText = logText || '补充了证据链接';
      next = nextOf();
    } else if (op === 'verify') {
      step.status = 'done';
      step.completedAt = now;
      step.verifiedBy = 'owner';
      step.assignee = '';
      step.updatedAt = now;
      logText = logText || '核验通过';
      next = nextOf();
    } else if (op === 'assign_muse') {
      step.status = 'blocked';
      step.assignee = 'muse-1';
      step.updatedAt = now;
      assignee = 'muse-1';
      logStatus = 'open';
      logText = logText || '指派 Muse-1 代为执行';
      next = 'Muse-1 接手执行，完成后把证据回传主记录';
    }

    const log = {
      id: 'pl' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      at: now, stepId: step.id, stepTitle: step.title,
      actor, actorName, kind: logKind, text: logText,
      evidence: evidenceUrl || step.evidenceUrl || '', next, assignee, status: logStatus,
    };
    record.stepsTrack = steps;
    record.progressLogs = (record.progressLogs || []).concat([log]).slice(-OFFICE.MAX_PROGRESS_LOGS);
    record.currentStepId = (currentStepOf(steps) || {}).id || '';
    record.updatedAt = Date.now();
    list[idx] = record;
    return { project: enrichProject(record), log };
  });
  return { ok: true, project: out.project, log: out.log, actor: 'owner' };
}

/* ---------------------------- 角色分派（可配置） ---------------------------- */
async function handleUpdateRoles(env, user, body) {
  const projectId = str(body.projectId, 80);
  const input = body.roles && typeof body.roles === 'object' ? body.roles : {};
  if (!projectId) fail(400, 'project_required', '缺少 projectId');
  const out = await mutateProjects(env, user.id, (list) => {
    const idx = findRecord(list, projectId);
    const record = applyDerivedToRecord(list[idx], enrichProject(list[idx]));
    const now = nowIso();
    let changed = 0;
    ROLE_KEYS.forEach((k) => {
      const want = str(input[k], 40);
      if (!want) return;
      if (!isKnownAgent(want)) fail(400, 'unknown_agent', '未注册的 agent：' + want);
      if (record.roles[k] !== want) {
        record.roles[k] = want;
        record.roleMeta = record.roleMeta || {};
        record.roleMeta[k] = { assignedAt: now, assignedBy: 'owner' };
        changed++;
      }
    });
    if (!changed) fail(400, 'no_change', '没有需要变更的角色');
    record.updatedAt = Date.now();
    list[idx] = record;
    return { project: enrichProject(record), changed };
  });
  return { ok: true, project: out.project, changed: out.changed, actor: 'owner' };
}

/* ---------------------------- 事件收件箱 ---------------------------- */
async function handleAckEvent(env, user, body) {
  const now = nowIso();
  if (body.all === true) {
    const rows = await supa.patch(env, 'office_events?owner_user_id=eq.' + enc(user.id) + '&status=eq.unread', { status: 'read', read_at: now });
    return { ok: true, acked: Array.isArray(rows) ? rows.length : 0 };
  }
  const id = str(body.eventId, 40);
  if (!/^\d+$/.test(id)) fail(400, 'bad_event_id', '事件 id 不正确');
  const rows = await supa.patch(env, 'office_events?id=eq.' + enc(id) + '&owner_user_id=eq.' + enc(user.id), { status: 'read', read_at: now });
  if (!Array.isArray(rows) || !rows.length) fail(404, 'event_not_found', '事件不存在');
  return { ok: true, acked: rows.length, eventId: id };
}
