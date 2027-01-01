// ActNow · AI 协作办公室（2027-01-08）Agent 任务队列投影
// office_agent_tasks 只是把「卡住 / 指派」落成 Agent 可领取的任务队列；
// 项目主记录（stepsTrack / progressLogs）仍是唯一事实源：领取 / 进度 / 回传都写回主记录，最终核验仍归用户。
import { supa, nowIso, safeHttpUrl, enc } from './_handoff-lib.js';
import {
  str, fail, agentDisplayName, isKnownAgent, readProjects, enrichProject, STEP_STATUS_LABELS,
} from './_office-lib.js';

export const TASK_STATUSES = ['pending', 'claimed', 'in_progress', 'submitted', 'verified', 'cancelled'];
export const TASK_OPEN = ['pending', 'claimed', 'in_progress', 'submitted'];
export const TASK_INBOX = ['pending', 'claimed', 'in_progress', 'submitted'];
export const AGENT_TASK_TEXT_MAX = 500;

export function isMissingTaskTable(e) {
  if (!e) return false;
  const code = String(e.pgCode || '');
  const msg = String(e.message || '');
  return e.status === 404 || code === '42P01' || code === 'PGRST205' || /office_agent_tasks|unknown table|does not exist/i.test(msg);
}

export function taskStoreMissingError() {
  return fail(503, 'store_not_configured', 'Agent 任务表尚未初始化：请先在 Supabase 执行 20270108000000_office_agent_tasks.sql');
}

export async function assertTaskTable(env) {
  try {
    await supa.get(env, 'office_agent_tasks?select=id&limit=1');
  } catch (e) {
    if (isMissingTaskTable(e)) taskStoreMissingError();
    throw e;
  }
}

export function requireInternalAgent(body) {
  const agentId = str(body && body.agentId, 40);
  if (!isKnownAgent(agentId) || agentId === 'owner') {
    fail(400, 'unknown_agent', 'agentId 必须是已注册的内部 Agent（doubao / workbuddy / muse-1 / muse-2）');
  }
  return agentId;
}

export function requireTaskText(v, max) {
  const raw = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (!raw) fail(400, 'text_required', '缺少 text');
  if (raw.length > max) fail(400, 'text_too_long', 'text 最多 ' + max + ' 个字符');
  return raw;
}

export async function getTask(env, taskId) {
  const id = String(taskId == null ? '' : taskId).trim();
  if (!/^\d+$/.test(id)) fail(400, 'bad_task_id', 'taskId 不正确');
  let rows;
  try {
    rows = await supa.get(env, 'office_agent_tasks?id=eq.' + enc(id) + '&select=*&limit=1');
  } catch (e) {
    if (isMissingTaskTable(e)) taskStoreMissingError();
    throw e;
  }
  if (!Array.isArray(rows) || !rows[0]) fail(404, 'task_not_found', '任务不存在');
  return rows[0];
}

export function ensureTaskOwned(task, agentId) {
  if (String(task.agent_id) !== String(agentId)) fail(403, 'task_not_owned', '这个任务不是分配给该 Agent 的');
}

export function taskView(row, live) {
  const ctx = row && row.context && typeof row.context === 'object' ? row.context : {};
  const lv = live || {};
  const num = (v) => (v == null || v === '' || !isFinite(Number(v)) ? null : Number(v));
  return {
    id: String(row.id),
    projectId: row.project_id,
    stepId: row.step_id,
    agentId: row.agent_id,
    agentName: agentDisplayName(row.agent_id),
    projectName: lv.projectName || str(ctx.projectName, 200),
    stepTitle: lv.stepTitle || str(row.title, 200) || str(ctx.stepTitle, 200),
    stepIndex: num(lv.stepIndex != null ? lv.stepIndex : ctx.stepIndex),
    totalSteps: num(lv.totalSteps != null ? lv.totalSteps : ctx.totalSteps),
    chain: str(ctx.chain, 60),
    sector: str(ctx.sector, 60),
    instruction: str(row.instruction, 600) || str(ctx.instruction, 600),
    evidenceRequired: row.evidence_required === true,
    note: str(ctx.note, AGENT_TASK_TEXT_MAX),
    status: row.status,
    claimedAt: row.claimed_at || null,
    progressText: row.progress_text || '',
    evidenceUrl: safeHttpUrl(row.evidence_url) || '',
    resultText: row.result_text || '',
    stepStatus: lv.stepStatus || '',
    stepStatusLabel: lv.stepStatus ? (STEP_STATUS_LABELS[lv.stepStatus] || lv.stepStatus) : '',
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

// 卡住 / 指派 → upsert 一条 pending 任务（同 owner+project+step 未关闭任务不重复建）
export async function upsertTaskForStep(env, ownerUserId, projectId, info) {
  await assertTaskTable(env);
  const openList = '(' + TASK_OPEN.join(',') + ')';
  const path = 'office_agent_tasks?owner_user_id=eq.' + enc(ownerUserId) +
    '&project_id=eq.' + enc(projectId) + '&step_id=eq.' + enc(info.stepId) +
    '&status=in.' + enc(openList) + '&select=*&order=created_at.desc&limit=5';
  let existing = [];
  try { existing = await supa.get(env, path); } catch (e) { if (isMissingTaskTable(e)) taskStoreMissingError(); throw e; }
  if (!Array.isArray(existing)) existing = [];
  const now = nowIso();
  const fields = {
    agent_id: info.agentId,
    title: str(info.title, 200),
    instruction: str(info.instruction, 600),
    evidence_required: info.evidenceRequired === true,
    context: info.context && typeof info.context === 'object' ? info.context : {},
    updated_at: now,
  };
  const cur = existing[0] || null;
  if (cur) {
    const patch = Object.assign({}, fields);
    if (String(cur.agent_id) === String(info.agentId)) {
      // 同一 Agent 重试：已回传(submitted)的重新排队；已认领/处理中的保留进度
      if (cur.status === 'submitted') {
        patch.status = 'pending'; patch.claimed_at = null; patch.progress_text = ''; patch.result_text = ''; patch.evidence_url = null;
      }
    } else {
      // 改派给其它 Agent：重置为待领取
      patch.status = 'pending'; patch.claimed_at = null; patch.progress_text = ''; patch.result_text = ''; patch.evidence_url = null;
    }
    const rows = await supa.patch(env, 'office_agent_tasks?id=eq.' + enc(cur.id), patch);
    const row = Array.isArray(rows) && rows[0] ? rows[0] : Object.assign({}, cur, patch);
    return { task: row, created: false };
  }
  const insert = Object.assign({
    owner_user_id: ownerUserId, project_id: projectId, step_id: info.stepId,
    status: 'pending', claimed_at: null, progress_text: '', evidence_url: null, result_text: '',
    created_at: now,
  }, fields);
  try {
    const rows = await supa.post(env, 'office_agent_tasks', insert, 'return=representation');
    if (Array.isArray(rows) && rows[0]) return { task: rows[0], created: true };
  } catch (e) {
    // 并发插入撞唯一索引：重新读未关闭任务并按更新处理
    const again = await supa.get(env, path).catch(() => []);
    const hit = Array.isArray(again) && again[0];
    if (hit) {
      const rows = await supa.patch(env, 'office_agent_tasks?id=eq.' + enc(hit.id), fields);
      return { task: Array.isArray(rows) && rows[0] ? rows[0] : Object.assign({}, hit, fields), created: false };
    }
    throw e;
  }
  fail(500, 'task_write_failed', '任务写入失败，请稍后重试');
}

export async function resolveAgentResultEvents(env, userId, taskIds) {
  const ids = (taskIds || []).filter(Boolean);
  if (!ids.length) return;
  const keys = ids.map((id) => 'agent_result:' + id);
  try {
    await supa.patch(env, 'office_events?owner_user_id=eq.' + enc(userId) + '&status=eq.unread&dedupe_key=in.' + enc('(' + keys.join(',') + ')'), { status: 'read', read_at: nowIso() });
  } catch (e) { /* 归档失败不影响主流程 */ }
}

// verify / skip / done 后关闭对应未关闭任务（verify 且已 submitted → verified；其余 → cancelled）
// done 时 submitted 任务保留（仍待用户核验），pending/claimed/in_progress 任务取消。
export async function closeTasksForStep(env, userId, projectId, stepId, outcome, opts) {
  const optional = !!(opts && opts.optional);
  let rows = [];
  try {
    rows = await supa.get(env, 'office_agent_tasks?owner_user_id=eq.' + enc(userId) +
      '&project_id=eq.' + enc(projectId) + '&step_id=eq.' + enc(stepId) +
      '&status=in.' + enc('(' + TASK_OPEN.join(',') + ')') + '&select=*&limit=10');
  } catch (e) {
    if (isMissingTaskTable(e)) { if (optional) return []; taskStoreMissingError(); }
    if (optional) return [];
    throw e;
  }
  if (!Array.isArray(rows) || !rows.length) return [];
  const changed = [];
  for (const t of rows) {
    let next = 'cancelled';
    if (outcome === 'verify') next = t.status === 'submitted' ? 'verified' : 'cancelled';
    else if (outcome === 'done') { if (t.status === 'submitted') continue; next = 'cancelled'; }
    else next = 'cancelled';
    try {
      const patched = await supa.patch(env, 'office_agent_tasks?id=eq.' + enc(t.id) + '&status=eq.' + enc(t.status), { status: next, updated_at: nowIso() });
      if (Array.isArray(patched) && patched.length) changed.push({ id: t.id, status: next });
    } catch (e) { /* 单条失败忽略 */ }
  }
  const resolvedIds = changed.filter((c) => c.status === 'verified' || c.status === 'cancelled').map((c) => c.id);
  if (resolvedIds.length) await resolveAgentResultEvents(env, userId, resolvedIds);
  return changed;
}

// 给 owner 生成「Agent 已回传，待你核验」提醒事件（按任务去重）
export async function createAgentResultEvent(env, ownerUserId, task, project, stepId, stepTitle, stepIndex, totalSteps) {
  const name = agentDisplayName(task.agent_id);
  const ev = safeHttpUrl(task.evidence_url);
  const body = [
    '项目：' + project.name,
    '步骤：第 ' + stepIndex + '/' + totalSteps + ' 步 · ' + stepTitle,
    '回传 Agent：' + name,
    '回传结果：' + (task.result_text || '已回传结果'),
    '证据：' + (ev || '未附证据（自报完成 · 待补证据）'),
    '需要你：打开作战桌查看结果与证据，点「核验通过」后才算完成（Agent 不能替你核验）。',
  ].join('\n');
  const dedupeKey = 'agent_result:' + task.id;
  try {
    const rows = await supa.post(env, 'office_events', {
      owner_user_id: ownerUserId, project_id: project.id, kind: 'agent_result', severity: 'urgent',
      title: '「' + project.name + '」' + name + ' 已回传，待你核验：' + stepTitle,
      body, actor: task.agent_id, dedupe_key: dedupeKey, status: 'unread',
      meta: { projectId: project.id, projectName: project.name, stepId, stepTitle, agentId: task.agent_id, taskId: String(task.id), evidenceUrl: ev || '' },
    }, 'return=representation');
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  } catch (e) {
    // 已存在（唯一键）时返回已有行
    try {
      const rows = await supa.get(env, 'office_events?owner_user_id=eq.' + enc(ownerUserId) + '&dedupe_key=eq.' + enc(dedupeKey) + '&select=*&limit=1');
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    } catch (e2) { return null; }
  }
}

// GET /api/office/agent-inbox：只返回该 Agent 待处理任务，不返回 owner 账号 / 收益明细等隐私字段
export async function listAgentInbox(env, agentId) {
  await assertTaskTable(env);
  let rows;
  try {
    rows = await supa.get(env, 'office_agent_tasks?agent_id=eq.' + enc(agentId) +
      '&status=in.' + enc('(' + TASK_INBOX.join(',') + ')') + '&select=*&order=created_at.desc&limit=50');
  } catch (e) {
    if (isMissingTaskTable(e)) taskStoreMissingError();
    throw e;
  }
  if (!Array.isArray(rows)) rows = [];
  const ownerIds = Array.from(new Set(rows.map((r) => r.owner_user_id).filter(Boolean)));
  const projectsByOwner = {};
  for (const uid of ownerIds) {
    try {
      const list = await readProjects(env, uid);
      projectsByOwner[uid] = list.map((p) => enrichProject(p));
    } catch (e) { projectsByOwner[uid] = []; }
  }
  const counts = { pending: 0, claimed: 0, in_progress: 0, submitted: 0 };
  const tasks = rows.map((row) => {
    if (counts[row.status] != null) counts[row.status]++;
    const proj = (projectsByOwner[row.owner_user_id] || []).find((p) => p && p.id === row.project_id) || null;
    let live = {};
    if (proj) {
      const steps = proj.stepsTrack || [];
      const idx = steps.findIndex((s) => s.id === row.step_id);
      const step = idx >= 0 ? steps[idx] : null;
      live = {
        projectName: proj.name,
        stepTitle: step ? step.title : '',
        stepIndex: idx >= 0 ? idx + 1 : null,
        totalSteps: steps.length,
        stepStatus: step ? step.status : '',
      };
    }
    return taskView(row, live);
  });
  return { agentId, agentName: agentDisplayName(agentId), tasks, counts };
}
