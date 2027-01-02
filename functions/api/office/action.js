// POST /api/office/action —— AI 协作办公室写操作
// 登录用户（Bearer 用户 access token）：coach / apply_template / adopt_shared / update_roles / ack_event / agents
// 内部 Agent（Bearer AGENT_TASK_TOKEN）：heartbeat / agent_message / agent_claim / agent_progress / agent_result
// 所有写入都带 agent_id（actor）；项目主记录仍是 user_metadata.actnow_projects，不另建第二事实源。
// office_agent_tasks 只是任务队列投影（见 _office-task-lib.js）；最终核验仍归登录用户本人。
import { json, nowIso, isSupaConfigured, currentUser, safeHttpUrl, enc, supa } from '../_handoff-lib.js';
import {
  OFFICE, ROLE_KEYS, ensureAgents, agentView, heartbeat, setAgentBubble, mutateProjects, readProjects, enrichProject, applyDerivedToRecord,
  currentStepOf, isKnownAgent, agentDisplayName, str, officeError, fail, readBody, bearerToken, agentTokenOk, newLogId, eventView,
} from '../_office-lib.js';
import {
  AGENT_TASK_TEXT_MAX, assertTaskTable, requireInternalAgent, requireTaskText, getTask, ensureTaskOwned, taskView,
  upsertTaskForStep, closeTasksForStep, createAgentResultEvent,
} from '../_office-task-lib.js';
import { getTemplate, templateSummaries, mergeTemplateSteps, TEMPLATE_MODES } from '../_office-templates.js';
import { normalizeProjectKey, findSharedSource, buildAdoptedProject } from '../_office-shared-lib.js';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization',
  'access-control-max-age': '86400',
};

const AGENT_ONLY_ACTIONS = ['heartbeat', 'agent_message', 'agent_claim', 'agent_progress', 'agent_result'];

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
    const agentOnly = AGENT_ONLY_ACTIONS.indexOf(action) >= 0;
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
    if (action === 'agent_claim') {
      if (!isAgent) fail(403, 'agent_token_required', '任务认领只接受内部 Agent token（用户登录态不可代调）');
      return json(await handleAgentClaim(env, body));
    }
    if (action === 'agent_progress') {
      if (!isAgent) fail(403, 'agent_token_required', '任务进度只接受内部 Agent token（用户登录态不可代调）');
      return json(await handleAgentProgress(env, body));
    }
    if (action === 'agent_result') {
      if (!isAgent) fail(403, 'agent_token_required', '任务回传只接受内部 Agent token（用户登录态不可代调）');
      return json(await handleAgentResult(env, body));
    }
    if (isAgent) fail(403, 'owner_only', '该操作只允许登录用户本人执行');
    switch (action) {
      case 'coach': return json(await handleCoach(env, user, body));
      case 'apply_template': return json(await handleApplyTemplate(env, user, body));
      case 'adopt_shared': return json(await handleAdoptShared(env, user, body));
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

function failProjectStepMissing(list, task) {
  const idx = list.findIndex((p) => p && p.id === task.project_id);
  if (idx < 0) fail(404, 'project_not_found', '任务对应的项目不存在');
  return idx;
}

function liveOfTask(project, step, log) {
  const steps = project.stepsTrack || [];
  const idx = step ? steps.indexOf(step) : -1;
  return {
    projectName: project.name,
    stepTitle: step ? step.title : (log ? log.stepTitle : ''),
    stepIndex: idx >= 0 ? idx + 1 : null,
    totalSteps: steps.length,
    stepStatus: step ? step.status : '',
  };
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
  const needsTask = op === 'stuck' || op === 'assign_muse';
  // 表缺失时必须在写项目记录之前诚实报错，避免「项目已改但任务没建」的假成功
  if (needsTask) await assertTaskTable(env);

  const out = await mutateProjects(env, user.id, (list) => {
    const idx = findRecord(list, projectId);
    const record = applyDerivedToRecord(list[idx], enrichProject(list[idx]));
    const view = enrichProject(record);
    const steps = view.stepsTrack;
    if (!steps.length) fail(400, 'no_steps', '这个项目还没有可执行的步骤（请先在项目记录里补齐标准步骤）');
    let step = stepId ? steps.find((s) => s.id === stepId) : (steps.find((s) => s.id === view.currentStepId) || steps[steps.length - 1]);
    if (!step) fail(404, 'step_not_found', '步骤不存在');
    if (op === 'evidence' && !evidenceUrl) fail(400, 'evidence_required', '请填写证据链接（http/https）');

    // 执行角色可配置：stuck / assign_muse 默认给 executor（默认 muse-1）
    const execRole = view.roles && view.roles.executor && isKnownAgent(view.roles.executor) ? view.roles.executor : 'muse-1';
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
    let assignedAgent = '';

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
      step.assignee = execRole;
      step.updatedAt = now;
      assignee = execRole;
      assignedAgent = execRole;
      logStatus = 'open';
      logText = logText || '卡在这一步，需要协助';
      next = '已生成阻塞任务并指派 ' + agentDisplayName(execRole) + ' 排查：' + logText;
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
      step.assignee = execRole;
      step.updatedAt = now;
      assignee = execRole;
      assignedAgent = execRole;
      logStatus = 'open';
      logText = logText || '指派执行 Agent 代为执行';
      next = agentDisplayName(execRole) + ' 接手执行，完成后把证据回传主记录';
    }

    const log = {
      id: newLogId(),
      at: now, stepId: step.id, stepTitle: step.title,
      actor, actorName, kind: logKind, text: logText,
      evidence: evidenceUrl || step.evidenceUrl || '', next, assignee, status: logStatus,
    };
    record.stepsTrack = steps;
    record.progressLogs = (record.progressLogs || []).concat([log]).slice(-OFFICE.MAX_PROGRESS_LOGS);
    record.currentStepId = (currentStepOf(steps) || {}).id || '';
    record.updatedAt = Date.now();
    list[idx] = record;
    const enriched = enrichProject(record);
    const savedStep = enriched.stepsTrack.find((s) => s.id === step.id) || step;
    const stepIndex = enriched.stepsTrack.indexOf(savedStep) + 1;
    return {
      project: enriched, log, stepIndex, totalSteps: enriched.stepsTrack.length,
      assignedAgent, stepTitle: savedStep.title, stepInstruction: savedStep.instruction || savedStep.title,
      evidenceRequired: savedStep.evidenceRequired === true,
    };
  });

  const result = { ok: true, project: out.project, log: out.log, actor: 'owner' };

  if (needsTask && out.assignedAgent) {
    // 同步 upsert 一条 pending 任务给被指派 Agent（默认 muse-1；executor 角色改动后跟随）
    const up = await upsertTaskForStep(env, user.id, out.project.id, {
      stepId: out.log.stepId, agentId: out.assignedAgent,
      title: out.stepTitle, instruction: out.stepInstruction, evidenceRequired: out.evidenceRequired,
      context: {
        projectName: out.project.name, stepTitle: out.stepTitle, stepIndex: out.stepIndex, totalSteps: out.totalSteps,
        chain: out.project.chain || '', sector: out.project.sector || '', note: out.log.text,
        instruction: out.stepInstruction,
      },
    });
    result.agentTask = taskView(up.task, {
      projectName: out.project.name, stepTitle: out.stepTitle, stepIndex: out.stepIndex, totalSteps: out.totalSteps,
      stepStatus: 'blocked',
    });
    result.taskCreated = up.created === true;
  } else if (op === 'verify' || op === 'skip' || op === 'done') {
    // verify → 已回传任务 verified / 其余 cancelled；skip → cancelled；done → 取消未完成的任务（已回传的保留待核验）
    result.closedTasks = await closeTasksForStep(env, user.id, out.project.id, out.log.stepId, op, { optional: true });
  }
  return result;
}

/* ---------------------------- 流程模板：幂等套用（只合并，不覆盖已完成/已有证据/日志） ---------------------------- */
async function handleApplyTemplate(env, user, body) {
  const projectId = str(body.projectId, 80);
  const templateId = str(body.templateId, 60);
  const mode = str(body.mode, 24) || 'append';
  if (!projectId) fail(400, 'project_required', '缺少 projectId');
  if (!templateId) fail(400, 'template_required', '缺少 templateId');
  const tpl = getTemplate(templateId);
  if (!tpl) fail(400, 'unknown_template', '未知的流程模板：' + templateId + '（可用：' + templateSummaries().map((t) => t.id).join('、') + '）');
  if (TEMPLATE_MODES.indexOf(mode) < 0) fail(400, 'bad_mode', 'mode 只支持 append 或 replace_pending');

  const out = await mutateProjects(env, user.id, (list) => {
    const idx = findRecord(list, projectId);
    const record = applyDerivedToRecord(list[idx], enrichProject(list[idx]));
    const view = enrichProject(record);
    const merged = mergeTemplateSteps(view.stepsTrack, tpl, mode); // 结构非法时在这里抛错，尚未改任何记录
    const added = merged.addedIds.length;
    const skipped = merged.skippedIds.length;
    const replaced = merged.replacedIds.length;
    const template = { id: tpl.id, name: tpl.name, shortName: tpl.shortName || tpl.name, stepCount: tpl.steps.length };
    if (!added && !replaced) {
      // 幂等：重复套用不产生重复步骤，不改步骤 / 日志 / updatedAt（保持「已完成步骤与日志」原样）
      return {
        project: view, unchanged: true, template,
        addedIds: [], skippedIds: merged.skippedIds, replacedIds: [], added: 0, skipped, replaced: 0,
      };
    }
    const now = nowIso();
    const steps = merged.steps;
    const nextCur = currentStepOf(steps);
    const parts = [];
    if (added) parts.push('新增 ' + added + ' 步');
    if (skipped) parts.push('保留 ' + skipped + ' 步');
    if (replaced) parts.push('刷新 ' + replaced + ' 个待办步骤');
    const logName = tpl.logName || String(tpl.name || tpl.id).replace(' · ', '模板 ');
    const log = {
      id: newLogId(), at: now, stepId: '', stepTitle: '',
      actor: 'owner', actorName: agentDisplayName('owner'), kind: 'template',
      text: '套用' + logName + '，' + parts.join('，'),
      evidence: '',
      next: nextCur ? ('第 ' + (steps.indexOf(nextCur) + 1) + ' 步：' + nextCur.title) : '全部步骤已走完；如有周期领取，按提醒日期继续打卡。',
      assignee: '', status: 'done',
    };
    record.stepsTrack = steps;
    record.progressLogs = (record.progressLogs || []).concat([log]).slice(-OFFICE.MAX_PROGRESS_LOGS);
    record.currentStepId = nextCur ? nextCur.id : '';
    record.updatedAt = Date.now();
    // 不修改 completed 与任何已完成 / 已有证据的步骤；只补缺失（或 replace_pending 刷新纯待办步骤）
    list[idx] = record;
    const enriched = enrichProject(record);
    return {
      project: enriched, unchanged: false, log, template,
      addedIds: merged.addedIds, skippedIds: merged.skippedIds, replacedIds: merged.replacedIds,
      added, skipped, replaced, currentStepId: enriched.currentStepId,
    };
  });

  return {
    ok: true, project: out.project, template: out.template,
    addedIds: out.addedIds, skippedIds: out.skippedIds, replacedIds: out.replacedIds,
    added: out.added, skipped: out.skipped, replaced: out.replaced,
    noChange: out.unchanged === true, log: out.log || null, actor: 'owner',
  };
}

/* ---------------------------- 共享任务：未做任务领取并选择 Agent 协助 ---------------------------- */
async function handleAdoptShared(env, user, body) {
  const key = normalizeProjectKey(str(body.key || body.sharedKey, 180));
  const agentId = str(body.agentId, 40) || 'doubao';
  if (!key) fail(400, 'shared_key_required', '缺少共享任务标识');
  if (!isKnownAgent(agentId) || agentId === 'owner') {
    fail(400, 'unknown_agent', 'agentId 必须是已注册的内部 Agent（doubao / workbuddy / muse-1 / muse-2）');
  }
  // 任务表缺失时在写项目记录之前诚实报错，避免假成功
  await assertTaskTable(env);
  const ownBefore = await readProjects(env, user.id);
  if (ownBefore.some((p) => normalizeProjectKey(p && p.name) === key)) {
    fail(409, 'already_recorded', '你的项目记录里已经有这个任务，无需重复领取');
  }
  const pub = await findSharedSource(env, user.id, key);
  if (!pub) fail(404, 'shared_task_not_found', '共享任务池里找不到这个任务（可能已被删除或更新）');
  if (!Array.isArray(pub.steps) || !pub.steps.length) {
    fail(400, 'no_steps', '这个共享任务还没有可执行步骤，暂时不能交给 Agent 协助');
  }
  const record = buildAdoptedProject(pub, agentId, Date.now());
  const project = await mutateProjects(env, user.id, (list) => {
    if (list.some((p) => normalizeProjectKey(p && p.name) === key)) {
      fail(409, 'already_recorded', '你的项目记录里已经有这个任务，无需重复领取');
    }
    list.unshift(record);
    return enrichProject(record);
  });
  const first = project.stepsTrack[0];
  let up;
  try {
    up = await upsertTaskForStep(env, user.id, project.id, {
      stepId: first.id, agentId,
      title: first.title, instruction: first.instruction || first.title,
      evidenceRequired: first.evidenceRequired === true,
      context: {
        projectName: project.name, stepTitle: first.title, stepIndex: 1, totalSteps: project.stepsTrack.length,
        chain: project.chain || '', sector: project.sector || '',
        note: '从共享任务池领取，由用户选择 ' + agentDisplayName(agentId) + ' 协助完成',
        instruction: first.instruction || first.title,
      },
    });
  } catch (e) {
    // 任务入队失败：回滚刚创建的项目副本，保持「要么都成功，要么都不写」
    try {
      await mutateProjects(env, user.id, (list) => {
        const i = list.findIndex((p) => p && p.id === record.id);
        if (i >= 0) list.splice(i, 1);
      });
    } catch (e2) { /* 回滚失败时保留项目，交由错误返回，不伪装成功 */ }
    throw e;
  }
  const task = taskView(up.task, {
    projectName: project.name, stepTitle: first.title, stepIndex: 1,
    totalSteps: project.stepsTrack.length, stepStatus: first.status,
  });
  return {
    ok: true, project, task, taskCreated: up.created === true,
    agentId, agentName: agentDisplayName(agentId),
  };
}

/* ---------------------------- Agent 任务动作（仅内部 Agent token） ---------------------------- */
async function handleAgentClaim(env, body) {
  const agentId = requireInternalAgent(body);
  const task = await getTask(env, body.taskId);
  ensureTaskOwned(task, agentId);
  if (task.status !== 'pending') fail(409, 'task_state_conflict', '任务当前状态为 ' + task.status + '，只有 pending 才能领取');
  const note = body.text != null && String(body.text).trim() !== '' ? requireTaskText(body.text, AGENT_TASK_TEXT_MAX) : '';
  const now = nowIso();
  // 先按 pending 条件原子领取，避免两个调用同时领取同一任务
  const claimedRows = await supa.patch(env, 'office_agent_tasks?id=eq.' + enc(task.id) + '&status=eq.pending', {
    status: 'claimed', claimed_at: now, updated_at: now,
  });
  if (!Array.isArray(claimedRows) || !claimedRows.length) fail(409, 'task_state_conflict', '任务已被领取或状态已变化');
  let out;
  try {
    out = await mutateProjects(env, task.owner_user_id, (list) => {
      const idx = failProjectStepMissing(list, task);
      const record = applyDerivedToRecord(list[idx], enrichProject(list[idx]));
      const view = enrichProject(record);
      const steps = view.stepsTrack;
      const step = steps.find((s) => s.id === task.step_id);
      if (!step) fail(404, 'step_not_found', '任务对应的步骤不存在');
      if (step.status === 'done' || step.status === 'skipped') fail(409, 'task_state_conflict', '步骤已完成或已跳过，任务不可领取');
      const name = agentDisplayName(agentId);
      step.status = 'in_progress';
      step.assignee = agentId;
      step.updatedAt = now;
      const log = {
        id: newLogId(), at: now, stepId: step.id, stepTitle: step.title,
        actor: agentId, actorName: name, kind: 'agent_claim',
        text: note || ('已接单：' + step.title),
        evidence: '',
        next: 'Agent 处理中：' + name + ' 正在处理这一步，完成后会回传结果与证据。',
        assignee: agentId, status: 'open',
      };
      record.stepsTrack = steps;
      record.progressLogs = (record.progressLogs || []).concat([log]).slice(-OFFICE.MAX_PROGRESS_LOGS);
      record.currentStepId = (currentStepOf(steps) || {}).id || '';
      record.updatedAt = Date.now();
      list[idx] = record;
      const enriched = enrichProject(record);
      const savedStep = enriched.stepsTrack.find((s) => s.id === step.id) || step;
      return { project: enriched, log, stepIndex: enriched.stepsTrack.indexOf(savedStep) + 1, total: enriched.stepsTrack.length, stepTitle: savedStep.title };
    });
  } catch (e) {
    // 回滚领取状态，任务回到 pending 可再次领取
    try { await supa.patch(env, 'office_agent_tasks?id=eq.' + enc(task.id) + '&status=eq.claimed', { status: 'pending', claimed_at: null, updated_at: nowIso() }); } catch (e2) { /* ignore */ }
    throw e;
  }
  const updatedTask = Object.assign({}, task, { status: 'claimed', claimed_at: now, updated_at: now });
  const view = taskView(updatedTask, { projectName: out.project.name, stepTitle: out.stepTitle, stepIndex: out.stepIndex, totalSteps: out.total, stepStatus: 'in_progress' });
  let agent = null;
  try {
    agent = await setAgentBubble(env, {
      agentId, kind: 'status', projectId: out.project.id,
      text: ('已接单：第 ' + out.stepIndex + '/' + out.total + ' 步「' + out.stepTitle + '」，正在处理，完成后回传结果与证据。').slice(0, OFFICE.BUBBLE_TEXT_MAX),
      cta: { label: '查看作战桌', action: 'desk' },
    });
  } catch (e) { agent = null; }
  return { ok: true, task: view, project: out.project, log: out.log, agent };
}

async function handleAgentProgress(env, body) {
  const agentId = requireInternalAgent(body);
  const task = await getTask(env, body.taskId);
  ensureTaskOwned(task, agentId);
  if (task.status !== 'claimed' && task.status !== 'in_progress') {
    fail(409, 'task_state_conflict', '任务当前状态为 ' + task.status + '，只有 claimed / in_progress 才能更新进度');
  }
  const text = requireTaskText(body.text, AGENT_TASK_TEXT_MAX);
  const now = nowIso();
  const out = await mutateProjects(env, task.owner_user_id, (list) => {
    const idx = failProjectStepMissing(list, task);
    const record = applyDerivedToRecord(list[idx], enrichProject(list[idx]));
    const view = enrichProject(record);
    const steps = view.stepsTrack;
    const step = steps.find((s) => s.id === task.step_id);
    if (!step) fail(404, 'step_not_found', '任务对应的步骤不存在');
    if (step.status === 'done' || step.status === 'skipped') fail(409, 'task_state_conflict', '步骤已完成或已跳过，不能再更新进度');
    const name = agentDisplayName(agentId);
    step.status = 'in_progress';
    step.assignee = agentId;
    step.updatedAt = now;
    const log = {
      id: newLogId(), at: now, stepId: step.id, stepTitle: step.title,
      actor: agentId, actorName: name, kind: 'agent_progress', text,
      evidence: '',
      next: '等待 ' + name + ' 继续处理并回传结果与证据。',
      assignee: agentId, status: 'open',
    };
    record.stepsTrack = steps;
    record.progressLogs = (record.progressLogs || []).concat([log]).slice(-OFFICE.MAX_PROGRESS_LOGS);
    record.currentStepId = (currentStepOf(steps) || {}).id || '';
    record.updatedAt = Date.now();
    list[idx] = record;
    const enriched = enrichProject(record);
    const savedStep = enriched.stepsTrack.find((s) => s.id === step.id) || step;
    return { project: enriched, log, stepIndex: enriched.stepsTrack.indexOf(savedStep) + 1, total: enriched.stepsTrack.length, stepTitle: savedStep.title };
  });
  const patched = await supa.patch(env, 'office_agent_tasks?id=eq.' + enc(task.id) + '&status=in.' + enc('(claimed,in_progress)'), {
    status: 'in_progress', progress_text: text, updated_at: now,
  });
  if (!Array.isArray(patched) || !patched.length) fail(409, 'task_state_conflict', '任务状态已变化，请重新读取任务');
  const view = taskView(patched[0], { projectName: out.project.name, stepTitle: out.stepTitle, stepIndex: out.stepIndex, totalSteps: out.total, stepStatus: 'in_progress' });
  let agent = null;
  try {
    agent = await setAgentBubble(env, {
      agentId, kind: 'status', projectId: out.project.id,
      text: ('进度更新：' + text).slice(0, OFFICE.BUBBLE_TEXT_MAX),
      cta: { label: '查看作战桌', action: 'desk' },
    });
  } catch (e) { agent = null; }
  return { ok: true, task: view, project: out.project, log: out.log, agent };
}

async function handleAgentResult(env, body) {
  const agentId = requireInternalAgent(body);
  const task = await getTask(env, body.taskId);
  ensureTaskOwned(task, agentId);
  if (task.status !== 'pending' && task.status !== 'claimed' && task.status !== 'in_progress') {
    fail(409, 'task_state_conflict', '任务当前状态为 ' + task.status + '，不能重复回传或已经关闭');
  }
  const text = requireTaskText(body.text, AGENT_TASK_TEXT_MAX);
  let evidenceUrl = '';
  if (body.evidenceUrl != null && String(body.evidenceUrl).trim() !== '') {
    evidenceUrl = safeHttpUrl(body.evidenceUrl);
    if (!evidenceUrl) fail(400, 'bad_evidence_url', '证据链接只支持 http(s) 地址（不能是 localhost / 内网 / javascript:）');
  }
  const now = nowIso();
  // 先写回项目主记录（步骤状态 + 进度日志）；Agent 不得把步骤标 done/verified
  const out = await mutateProjects(env, task.owner_user_id, (list) => {
    const idx = failProjectStepMissing(list, task);
    const record = applyDerivedToRecord(list[idx], enrichProject(list[idx]));
    const view = enrichProject(record);
    const steps = view.stepsTrack;
    const step = steps.find((s) => s.id === task.step_id);
    if (!step) fail(404, 'step_not_found', '任务对应的步骤不存在');
    if (step.status === 'done' || step.status === 'skipped') fail(409, 'task_state_conflict', '步骤已完成或已跳过，不能再回传');
    const name = agentDisplayName(agentId);
    if (evidenceUrl) {
      step.status = 'verify_pending';
      step.evidenceUrl = evidenceUrl;
    } else {
      step.status = 'self_reported';
    }
    step.assignee = agentId;
    step.updatedAt = now;
    const next = evidenceUrl
      ? 'Agent 已回传结果与证据，等待你核验；核验通过后才算完成。'
      : 'Agent 已回传结果但未附证据（自报完成 · 待补证据），等待你核验或补充证据。';
    const log = {
      id: newLogId(), at: now, stepId: step.id, stepTitle: step.title,
      actor: agentId, actorName: name, kind: 'agent_result', text,
      evidence: evidenceUrl, next, assignee: agentId, status: 'open',
    };
    record.stepsTrack = steps;
    record.progressLogs = (record.progressLogs || []).concat([log]).slice(-OFFICE.MAX_PROGRESS_LOGS);
    record.currentStepId = (currentStepOf(steps) || {}).id || '';
    record.updatedAt = Date.now();
    list[idx] = record;
    const enriched = enrichProject(record);
    const savedStep = enriched.stepsTrack.find((s) => s.id === step.id) || step;
    return { project: enriched, log, stepIndex: enriched.stepsTrack.indexOf(savedStep) + 1, total: enriched.stepsTrack.length, stepTitle: savedStep.title };
  });
  const patched = await supa.patch(env, 'office_agent_tasks?id=eq.' + enc(task.id) + '&status=in.' + enc('(pending,claimed,in_progress)'), {
    status: 'submitted', result_text: text, evidence_url: evidenceUrl || null,
    claimed_at: task.claimed_at || now, updated_at: now,
  });
  if (!Array.isArray(patched) || !patched.length) fail(409, 'task_state_conflict', '任务状态已变化，请重新读取任务');
  const updatedTask = patched[0];
  const eventRow = await createAgentResultEvent(env, task.owner_user_id, updatedTask, out.project, task.step_id, out.stepTitle, out.stepIndex, out.total);
  const event = eventRow ? eventView(eventRow) : null;
  const view = taskView(updatedTask, { projectName: out.project.name, stepTitle: out.stepTitle, stepIndex: out.stepIndex, totalSteps: out.total, stepStatus: evidenceUrl ? 'verify_pending' : 'self_reported' });
  let agent = null;
  try {
    agent = await setAgentBubble(env, {
      agentId, kind: 'status', projectId: out.project.id,
      text: ('已完成第 ' + out.stepIndex + '/' + out.total + ' 步「' + out.stepTitle + '」，' + (evidenceUrl ? '已附证据，请核验：' : '未附证据，请核验：') + text).slice(0, OFFICE.BUBBLE_TEXT_MAX),
      cta: { label: '打开作战桌核验', action: 'desk' },
    });
  } catch (e) { agent = null; }
  return { ok: true, task: view, project: out.project, log: out.log, event, agent };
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
