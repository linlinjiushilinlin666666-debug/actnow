// AI 协作办公室 · 后端接口冒烟测试（真实 Pages Functions + 真实 Postgres 引擎 PGlite）
// 运行：node scripts/office/api-smoke.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRuntime } from '../handoff/runtime.mjs';
import { DARKHORSE, ACTIVE_PROJECT } from './fixtures.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const rt = await startRuntime({});
const BASE = rt.pagesUrl;
let passed = 0, failed = 0;
const fails = [];
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
async function step(name, fn) {
  try { const d = await fn(); passed++; console.log('PASS | ' + name + (d ? ' | ' + d : '')); }
  catch (e) { failed++; fails.push(name + ': ' + e.message); console.log('FAIL | ' + name + ' | ' + e.message); }
}

const OWNER = 'office-owner@test.local';
const ownerUser = rt.supabase.createConfirmedUser(OWNER, 'Passw0rd!23', [DARKHORSE, ACTIVE_PROJECT]);
const ownerToken = rt.supabase.signIn(OWNER, 'Passw0rd!23').access_token;

async function state(token) {
  const r = await fetch(BASE + '/api/office/state', { headers: token ? { authorization: 'Bearer ' + token } : {} });
  return { status: r.status, j: await r.json().catch(() => ({})) };
}
async function act(token, body) {
  const r = await fetch(BASE + '/api/office/action', {
    method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body),
  });
  return { status: r.status, j: await r.json().catch(() => ({})) };
}
function metaProjects() {
  const u = rt.supabase.getUserByEmail(OWNER);
  return (u.user_metadata && u.user_metadata.actnow_projects) || [];
}

try {
  await step('未登录访问 state 返回 401；OPTIONS 预检 204', async () => {
    const r = await state('');
    assert(r.status === 401 && r.j.code === 'unauthorized', 'GET state 未登录应 401: ' + r.status + JSON.stringify(r.j));
    const p = await fetch(BASE + '/api/office/state', { method: 'OPTIONS' });
    assert(p.status === 204 && p.headers.get('access-control-allow-origin') === '*', 'state 预检失败');
    return '401 / 204';
  });

  await step('state：真实项目记录派生（黑马 7 步 / 不可估值 / 提醒 / 角色默认）', async () => {
    const r = await state(ownerToken);
    assert(r.status === 200 && r.j.ok, 'state 应 200: ' + r.status + JSON.stringify(r.j).slice(0, 200));
    const j = r.j;
    assert(j.agents.length === 5, '应有 5 个注册 Agent');
    assert(j.agents.every((a) => a.online === false && a.status === 'offline'), '无心跳的 Agent 必须标离线');
    const p = j.projects.find((x) => x.id === DARKHORSE.id);
    assert(p, '缺少黑马项目');
    assert(p.stepsTrack.length === 7, '黑马应有 7 步: ' + p.stepsTrack.length);
    assert(p.stepsTrack.every((s) => s.status === 'done'), '已完成项目步骤应为 done');
    assert(p.roles.recorder === 'doubao' && p.roles.coach === 'doubao' && p.roles.estimator === 'workbuddy' && p.roles.executor === 'muse-1' && p.roles.notifier === 'muse-2' && p.roles.reviewer === 'muse-2', '默认角色不符: ' + JSON.stringify(p.roles));
    assert(p.earnings.invested === 0 && p.earnings.realized === null, '投入/已实现不符');
    assert(p.earnings.expected.kind === 'unvaluable' && p.earnings.expected.amount === null && /未发币/.test(p.earnings.expected.reason), '预计收益应为不可估值: ' + JSON.stringify(p.earnings.expected));
    const kinds = p.earnings.items.map((i) => i.kind);
    assert(p.earnings.items.some((i) => i.kind === 'pending' && /UDA/.test(i.text)), '应识别出 UDA 待发放');
    assert(p.earnings.items.some((i) => i.kind === 'claimed' && /1,000 马蹄铁/.test(i.text)), '应识别出 1,000 马蹄铁已领取');
    assert(p.earnings.items.some((i) => i.kind === 'recurring' && /25 马蹄铁/.test(i.text)), '应识别出每日约 25 马蹄铁');
    assert(p.reminders.some((x) => x.kind === 'recurring_claim') && p.reminders.some((x) => x.kind === 'pending_grant'), '提醒缺少周期领取/待发放');
    assert(j.kpis.activeProjects === 1 && j.kpis.dueSoon === 1, 'KPI 应来自真实记录: ' + JSON.stringify(j.kpis));
    const act = j.projects.find((x) => x.id === ACTIVE_PROJECT.id);
    assert(act.stepsTrack.length === 3 && act.stepsTrack[0].status === 'pending', '进行中项目步骤应为 pending');
    assert(act.earnings.expected.kind === 'unvaluable', '进行中项目预计收益也不可估值');
    assert(j.events.some((e) => e.kind === 'deadline' && e.severity === 'urgent' && /测试网交互/.test(e.title)), '应有紧急截止提醒事件');
    assert(j.events.some((e) => e.kind === 'recurring' && /黑马骑士/.test(e.title)), '应有每日领取提醒事件');
    for (const e of j.events) assert(/项目：|需要你：/.test(e.body), '通知必须包含项目与需要你做什么: ' + e.title);
    return '7 步 / 不可估值（' + p.earnings.expected.reason + '）/ 提醒 ' + p.reminders.length + ' 条 / 事件 ' + j.events.length + ' 条';
  });

  await step('state 重复读取：事件按 dedupe_key 去重，不重复轰炸', async () => {
    const a = await state(ownerToken);
    const b = await state(ownerToken);
    const ids1 = a.j.events.map((e) => e.dedupeKey).sort().join('|');
    const ids2 = b.j.events.map((e) => e.dedupeKey).sort().join('|');
    assert(ids1 === ids2, '两次 state 事件集合应一致');
    const rows = await rt.supabase.query('select count(*)::int as c from public.office_events where owner_user_id = $1', [ownerUser.id]);
    assert(rows.rows[0].c === a.j.events.length, '事件行数应等于去重后数量: ' + rows.rows[0].c + ' vs ' + a.j.events.length);
    return '事件 ' + rows.rows[0].c + ' 条，无重复';
  });

  await step('教练：卡住了 → 步骤 blocked + 指派 Muse-1 + 进度日志真实写回账号记录', async () => {
    const r = await act(ownerToken, { action: 'coach', projectId: DARKHORSE.id, stepId: 's7', op: 'stuck', text: '每日领取总是忘记，想要自动提醒' });
    assert(r.status === 200 && r.j.ok, 'coach stuck 失败: ' + r.status + JSON.stringify(r.j).slice(0, 300));
    const p = r.j.project;
    const s7 = p.stepsTrack.find((s) => s.id === 's7');
    assert(s7.status === 'blocked' && s7.assignee === 'muse-1', '步骤应 blocked 且指派 muse-1: ' + JSON.stringify(s7));
    const log = p.progressLogs[p.progressLogs.length - 1];
    assert(log.kind === 'stuck' && log.actor === 'owner' && log.actorName === '你' && log.assignee === 'muse-1' && log.status === 'open' && /自动提醒/.test(log.text) && log.at, '进度日志字段不完整: ' + JSON.stringify(log));
    assert(log.next && /Muse-1/.test(log.next), '日志应带下一步: ' + log.next);
    const saved = metaProjects().find((x) => x.id === DARKHORSE.id);
    assert(saved.progressLogs && saved.progressLogs.length === 1 && saved.stepsTrack.find((s) => s.id === 's7').status === 'blocked', '记录未写回 user_metadata');
    const st = await state(ownerToken);
    assert(st.j.kpis.blocked === 1, 'KPI blocked 应为 1: ' + JSON.stringify(st.j.kpis));
    const ev = st.j.events.find((e) => e.kind === 'blocked');
    assert(ev && ev.severity === 'urgent' && /Muse-1/.test(ev.body) && /s?7|设置每日领取提醒/.test(ev.title + ev.body), '阻塞事件缺失或不完整: ' + JSON.stringify(ev && ev.title));
    return 's7=blocked → Muse-1；日志 ' + log.id + '；事件「' + ev.title + '」';
  });

  await step('教练：做完了（无证据=自报完成待补证据；有证据=待核验；核验通过=已完成）', async () => {
    const a = await act(ownerToken, { action: 'coach', projectId: ACTIVE_PROJECT.id, op: 'done' });
    assert(a.status === 200 && a.j.ok, 'done 失败: ' + JSON.stringify(a.j).slice(0, 200));
    const s1 = a.j.project.stepsTrack[0];
    assert(s1.status === 'self_reported', '无证据应 self_reported: ' + s1.status);
    assert(/待补证据/.test(a.j.log.text), '日志应说明待补证据: ' + a.j.log.text);
    const b = await act(ownerToken, { action: 'coach', projectId: ACTIVE_PROJECT.id, stepId: 's1', op: 'done', evidenceUrl: 'https://example.com/proof/1.png', text: '水龙头领取成功截图' });
    assert(b.status === 200 && b.j.project.stepsTrack[0].status === 'verify_pending', '带证据应 verify_pending');
    assert(b.j.project.stepsTrack[0].evidenceUrl === 'https://example.com/proof/1.png', '证据链接未记录');
    const bad = await act(ownerToken, { action: 'coach', projectId: ACTIVE_PROJECT.id, stepId: 's1', op: 'evidence', evidenceUrl: 'javascript:alert(1)' });
    assert(bad.status === 400 && bad.j.code === 'bad_evidence_url', '非法证据链接应 400: ' + bad.status);
    const c = await act(ownerToken, { action: 'coach', projectId: ACTIVE_PROJECT.id, stepId: 's1', op: 'verify' });
    assert(c.status === 200 && c.j.project.stepsTrack[0].status === 'done' && c.j.project.stepsTrack[0].verifiedBy === 'owner', '核验通过后应 done + verifiedBy=owner');
    assert(c.j.project.currentStepId === 's2', '核验后当前步骤应推进到 s2: ' + c.j.project.currentStepId);
    const d = await act(ownerToken, { action: 'coach', projectId: ACTIVE_PROJECT.id, stepId: 's2', op: 'skip', text: '今天没时间跨链' });
    assert(d.status === 200 && d.j.project.stepsTrack[1].status === 'skipped', '跳过应 skipped');
    return 'self_reported → verify_pending → done(verifiedBy=owner) → 当前步骤 s2 → s2 skipped';
  });

  await step('教练：让 Muse 代做 / 非法操作 / 不存在项目 的错误处理', async () => {
    const a = await act(ownerToken, { action: 'coach', projectId: ACTIVE_PROJECT.id, stepId: 's2', op: 'assign_muse', text: '让 Muse 帮我跨链' });
    assert(a.status === 200 && a.j.project.stepsTrack[1].assignee === 'muse-1' && a.j.project.stepsTrack[1].status === 'blocked', 'assign_muse 应 blocked + assignee');
    const b = await act(ownerToken, { action: 'coach', projectId: ACTIVE_PROJECT.id, stepId: 'nope', op: 'done' });
    assert(b.status === 404 && b.j.code === 'step_not_found', '不存在的步骤应 404: ' + b.status + JSON.stringify(b.j));
    const c = await act(ownerToken, { action: 'coach', projectId: 'p-missing', op: 'done' });
    assert(c.status === 404 && c.j.code === 'project_not_found', '不存在的项目应 404');
    const d = await act(ownerToken, { action: 'coach', projectId: ACTIVE_PROJECT.id, op: 'hack' });
    assert(d.status === 400 && d.j.code === 'bad_op', '非法 op 应 400');
    return 'assign_muse / step_not_found / project_not_found / bad_op 均符合预期';
  });

  await step('角色分派：update_roles 记录指派时间与操作人；未注册 Agent 拒绝', async () => {
    const a = await act(ownerToken, { action: 'update_roles', projectId: DARKHORSE.id, roles: { director: 'workbuddy', coach: 'muse-2' } });
    assert(a.status === 200 && a.j.changed === 2, 'update_roles 失败: ' + JSON.stringify(a.j).slice(0, 200));
    assert(a.j.project.roles.director === 'workbuddy' && a.j.project.roleMeta.director.assignedBy === 'owner' && a.j.project.roleMeta.director.assignedAt, '指派记录缺失');
    const b = await act(ownerToken, { action: 'update_roles', projectId: DARKHORSE.id, roles: { director: 'hacker-agent' } });
    assert(b.status === 400 && b.j.code === 'unknown_agent', '未注册 Agent 应 400');
    const saved = metaProjects().find((x) => x.id === DARKHORSE.id);
    assert(saved.roles.director === 'workbuddy', '角色变更未写回记录');
    return 'director→workbuddy（assignedBy=owner）；hacker-agent 被拒';
  });

  await step('Agent 心跳：AGENT_TASK_TOKEN 心跳后在线；用户 token 不能代发心跳；Agent token 不能改记录', async () => {
    const no = await act(ownerToken, { action: 'heartbeat', agentId: 'muse-1', status: 'working', currentTask: '排查每日领取' });
    assert(no.status === 403 && no.j.code === 'agent_token_required', '用户 token 心跳应 403: ' + no.status + JSON.stringify(no.j));
    const bad = await act('wrong-token', { action: 'heartbeat', agentId: 'muse-1' });
    assert(bad.status === 401, '错误 token 应 401: ' + bad.status);
    const ok = await act('local-agent-task-token', { action: 'heartbeat', agentId: 'muse-1', status: 'working', currentTask: '排查每日领取提醒' });
    assert(ok.status === 200 && ok.j.agent.online === true && ok.j.agent.status === 'working', '心跳后应在线: ' + JSON.stringify(ok.j));
    const st = await state(ownerToken);
    const m1 = st.j.agents.find((a) => a.id === 'muse-1');
    assert(m1.online && m1.status === 'working' && m1.currentTask === '排查每日领取提醒', 'state 应反映真实心跳: ' + JSON.stringify(m1));
    const m2 = st.j.agents.find((a) => a.id === 'muse-2');
    assert(!m2.online, '未心跳的 muse-2 仍应离线');
    const forbid = await act('local-agent-task-token', { action: 'coach', projectId: DARKHORSE.id, op: 'done' });
    assert(forbid.status === 403 && forbid.j.code === 'owner_only', 'Agent token 不应能改项目记录: ' + forbid.status);
    const unk = await act('local-agent-task-token', { action: 'heartbeat', agentId: 'ghost' });
    assert(unk.status === 400 && unk.j.code === 'unknown_agent', '未注册 agent 心跳应 400');
    return 'muse-1 online/working；muse-2 offline；越权均被拒';
  });

  await step('事件收件箱：ack_event 标记已读；已处理的阻塞自动归档', async () => {
    const st = await state(ownerToken);
    const blockedEv = st.j.events.find((e) => e.kind === 'blocked' && /黑马/.test(e.title));
    assert(blockedEv, '缺少黑马阻塞事件');
    const ack = await act(ownerToken, { action: 'ack_event', eventId: blockedEv.id });
    assert(ack.status === 200 && ack.j.acked === 1, 'ack_event 失败: ' + JSON.stringify(ack.j));
    // 解除阻塞（skip）→ 事件应自动归档（不再是 unread；仍保留 48h 内记录）
    const res = await act(ownerToken, { action: 'coach', projectId: DARKHORSE.id, stepId: 's7', op: 'skip', text: '改为手动提醒' });
    assert(res.status === 200 && res.j.project.stepsTrack.find((s) => s.id === 's7').status === 'skipped', 'skip 失败');
    const st2 = await state(ownerToken);
    // 另一个项目（测试网）还有 1 个 blocked 步骤，所以 KPI=1；黑马已不再是阻塞项
    assert(st2.j.kpis.blocked === 1, 'KPI blocked 应为 1（只剩测试网项目）: ' + JSON.stringify(st2.j.kpis));
    const still = st2.j.events.find((e) => e.kind === 'blocked' && /黑马/.test(e.title));
    assert(!still || still.status === 'read', '已解除的阻塞事件应为已读: ' + JSON.stringify(still && still.status));
    const otherBlocked = st2.j.events.find((e) => e.kind === 'blocked' && /测试网/.test(e.title));
    assert(otherBlocked && otherBlocked.status === 'unread', '测试网项目的阻塞事件应仍未读');
    const badEv = await act(ownerToken, { action: 'ack_event', eventId: 'abc' });
    assert(badEv.status === 400, '非法事件 id 应 400');
    return 'ack 成功；阻塞解除后事件自动归档';
  });

  await step('权限隔离：第二个账号只能看到自己的项目与事件', async () => {
    const other = rt.supabase.createConfirmedUser('office-other@test.local', 'Passw0rd!23', [{ id: 'p-other', name: '别人的项目', status: 'watch', completed: false, steps: '1. 别人的步骤', logs: [], updatedAt: Date.now() }]);
    void other;
    const tok = rt.supabase.signIn('office-other@test.local', 'Passw0rd!23').access_token;
    const st = await state(tok);
    assert(st.status === 200 && st.j.projects.length === 1 && st.j.projects[0].id === 'p-other', '隔离失败: ' + st.j.projects.map((p) => p.id).join(','));
    assert(!st.j.events.some((e) => /黑马|测试网/.test(e.title)), '不应看到他人事件');
    const hack = await act(tok, { action: 'coach', projectId: DARKHORSE.id, op: 'done' });
    assert(hack.status === 404, '不能操作他人项目: ' + hack.status);
    const ackOther = await act(tok, { action: 'ack_event', eventId: blockedEvIdFromDb() });
    assert(ackOther.status === 404, '不能 ack 他人事件: ' + ackOther.status);
    return '项目 / 事件 / 写操作均按账号隔离';
  });

  await step('agent_message：真实 Agent 推送气泡写入 bubble_* 并在 state 读出；用户 token 403；非法入参被拒', async () => {
    // 用户登录态不能代发
    const asUser = await act(ownerToken, { action: 'agent_message', agentId: 'doubao', kind: 'status', text: '用户想冒充 Agent' });
    assert(asUser.status === 403 && asUser.j.code === 'agent_token_required', '用户 token 调 agent_message 应 403: ' + asUser.status + JSON.stringify(asUser.j));
    // 未注册 / 非内部 Agent
    const ghost = await act('local-agent-task-token', { action: 'agent_message', agentId: 'ghost', text: 'x' });
    assert(ghost.status === 400 && ghost.j.code === 'unknown_agent', '未知 Agent 应 400: ' + ghost.status + JSON.stringify(ghost.j));
    const ownerAgent = await act('local-agent-task-token', { action: 'agent_message', agentId: 'owner', text: 'x' });
    assert(ownerAgent.status === 400 && ownerAgent.j.code === 'unknown_agent', 'owner 不是内部 Agent，应 400');
    // 文本长度 / 空文本 / kind 枚举
    const tooLong = await act('local-agent-task-token', { action: 'agent_message', agentId: 'doubao', text: '长'.repeat(501) });
    assert(tooLong.status === 400 && tooLong.j.code === 'bubble_text_too_long', '超长 text 应 400: ' + tooLong.status + JSON.stringify(tooLong.j));
    const empty = await act('local-agent-task-token', { action: 'agent_message', agentId: 'doubao', text: '   ' });
    assert(empty.status === 400 && empty.j.code === 'bubble_text_required', '空 text 应 400');
    const badKind = await act('local-agent-task-token', { action: 'agent_message', agentId: 'doubao', kind: 'hack', text: 'hi' });
    assert(badKind.status === 400 && badKind.j.code === 'bad_bubble_kind', '非法 kind 应 400: ' + badKind.status + JSON.stringify(badKind.j));
    // 合法推送（先心跳再消息）
    const hb = await act('local-agent-task-token', { action: 'heartbeat', agentId: 'doubao', status: 'working', currentTask: '带教第 2 步' });
    assert(hb.status === 200 && hb.j.agent.online, 'doubao 心跳失败');
    const okBody = await act('local-agent-task-token', {
      action: 'agent_message', agentId: 'doubao', projectId: DARKHORSE.id, kind: 'guide',
      text: '  请先完成第 2 步：绑定 X 账号并提交截图链接  ', cta: { label: '我需要协助', action: 'coach', evil: 'drop-me' },
    });
    assert(okBody.status === 200 && okBody.j.ok && okBody.j.agent, '合法 agent_message 失败: ' + okBody.status + JSON.stringify(okBody.j).slice(0, 300));
    const b = okBody.j.agent.bubble;
    assert(b && b.text === '请先完成第 2 步：绑定 X 账号并提交截图链接' && b.kind === 'guide' && b.projectId === DARKHORSE.id && !!b.updatedAt, 'bubble 字段不符: ' + JSON.stringify(b));
    assert(b.cta && b.cta.label === '我需要协助' && b.cta.action === 'coach' && Object.keys(b.cta).length === 2, 'CTA 应只保留白名单字段: ' + JSON.stringify(b.cta));
    // CTA 非法 action 被丢弃为空对象
    const wb = await act('local-agent-task-token', { action: 'agent_message', agentId: 'workbuddy', kind: 'status', text: '真实数据已核对', cta: { label: '删库', action: 'delete_all' } });
    assert(wb.status === 200 && wb.j.ok && JSON.stringify(wb.j.agent.bubble.cta) === '{}', '非法 CTA action 应被清空: ' + JSON.stringify(wb.j.agent && wb.j.agent.bubble));
    // 数据库真正落列
    const row = (await rt.supabase.query("select bubble_text, bubble_kind, bubble_cta, bubble_project_id, bubble_updated_at from public.office_agents where agent_id = 'doubao'")).rows[0];
    assert(row && row.bubble_text === b.text && row.bubble_kind === 'guide' && row.bubble_cta && row.bubble_cta.action === 'coach' && row.bubble_project_id === DARKHORSE.id && !!row.bubble_updated_at, 'office_agents.bubble_* 未正确写入: ' + JSON.stringify(row));
    // state 读出 bubble；未推送过的 Agent 回退默认空文本 / welcome
    const st = await state(ownerToken);
    const all = st.j.agents;
    assert(all.every((a) => a.bubble && typeof a.bubble.text === 'string' && typeof a.bubble.kind === 'string' && a.bubble.cta), 'state.agents 每个都应带 bubble: ' + JSON.stringify(all.map((a) => a.bubble)));
    const d = all.find((a) => a.id === 'doubao');
    assert(d.bubble.text === b.text && d.bubble.kind === 'guide' && d.bubble.cta.action === 'coach' && d.online === true, 'state 里 doubao.bubble 不符: ' + JSON.stringify(d));
    const m1 = all.find((a) => a.id === 'muse-1');
    assert(m1.bubble.text === '' && m1.bubble.kind === 'welcome' && JSON.stringify(m1.bubble.cta) === '{}', '未推送 Agent 应回退空文本: ' + JSON.stringify(m1.bubble));
    return 'doubao←guide（CTA 仅保留 label/action，落库 bubble_*）；workbuddy 非法 CTA 被清空；用户 token 403；未知/超长/空/坏 kind 均 400';
  });

  await step('未配置 AGENT_TASK_TOKEN：心跳 / agent_message 返回清晰 403，不假装成功；恢复配置后正常', async () => {
    const saved = rt.env.AGENT_TASK_TOKEN;
    try {
      rt.env.AGENT_TASK_TOKEN = '';
      const hb = await act('local-agent-task-token', { action: 'heartbeat', agentId: 'muse-2', status: 'idle' });
      assert(hb.status === 403 && hb.j.code === 'agent_token_not_configured', '未配置时心跳应 403 agent_token_not_configured: ' + hb.status + JSON.stringify(hb.j));
      const msg = await act('local-agent-task-token', { action: 'agent_message', agentId: 'muse-2', text: '不会成功' });
      assert(msg.status === 403 && msg.j.code === 'agent_token_not_configured', '未配置时 agent_message 应 403 agent_token_not_configured: ' + msg.status + JSON.stringify(msg.j));
      const st = await state(ownerToken);
      const m2 = st.j.agents.find((a) => a.id === 'muse-2');
      assert(m2.bubble.text === '' && m2.online === false, '未配置时不应写入任何消息/在线状态: ' + JSON.stringify(m2));
    } finally {
      rt.env.AGENT_TASK_TOKEN = saved;
    }
    const after = await act('local-agent-task-token', { action: 'agent_message', agentId: 'muse-2', kind: 'alert', text: '配置已恢复，实时消息可用' });
    assert(after.status === 200 && after.j.ok && after.j.agent.bubble.text === '配置已恢复，实时消息可用', '恢复配置后应可推送');
    return '未配置 → 心跳/消息均 403 agent_token_not_configured；恢复后推送成功';
  });

  await step('静态资源：office.html 资源版本统一为 20270106a；主题含折叠胶囊/磨砂玻璃；4 张 PNG 与最新 base64 字节一致且 1024×1024 RGBA', async () => {
    const html = fs.readFileSync(path.join(REPO, 'office.html'), 'utf8');
    for (const f of ['office.css', 'office-agent-theme.css', 'office3d.js', 'office.js']) {
      assert(html.includes(f + '?v=20270106a'), f + ' 未引用 20270106a 版本');
    }
    const css = fs.readFileSync(path.join(REPO, 'office-agent-theme.css'), 'utf8');
    assert(css.includes('.of-bubble--collapsed'), '主题缺少折叠胶囊样式段');
    assert(css.includes('backdrop-filter:blur(16px) saturate(1.3)'), '主题缺少展开气泡磨砂玻璃');
    assert(css.includes('backdrop-filter:blur(14px) saturate(1.3)'), '主题缺少折叠胶囊磨砂玻璃');
    assert(css.includes('left:var(--tail-x,50%)'), '主题尾巴未使用 --tail-x 对齐头部');
    for (const id of ['doubao', 'workbuddy', 'muse-1', 'muse-2']) {
      const png = fs.readFileSync(path.join(REPO, 'assets/office/agents', id + '.png'));
      const b64 = fs.readFileSync(path.join(REPO, 'docs/office-agent-visuals/agents-png-b64', id + '.png.b64.txt'));
      const dec = Buffer.from(b64.toString('utf8').replace(/\s+/g, ''), 'base64');
      assert(png.equals(dec), id + '.png 与最新 base64 解码不一致');
      const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
      assert(png.slice(0, 8).equals(sig), id + '.png 不是合法 PNG');
      assert(png.readUInt32BE(16) === 1024 && png.readUInt32BE(20) === 1024 && png[24] === 8 && png[25] === 6, id + '.png 应为 1024×1024 8bit RGBA');
    }
    const off = await fetch(BASE + '/office.html');
    assert(off.status === 200 && /20270106a/.test(await off.text()), '本地站点 office.html 未返回新版本资源');
    return '4 个资源版本 20270106a；主题含折叠/玻璃/--tail-x；4 张 PNG 与 base64 解码字节一致（1024×1024 RGBA）';
  });

  function blockedEvIdFromDb() { return '1'; }
} catch (e) {
  failed++; fails.push('脚本异常: ' + (e && e.stack || e));
  console.error(e);
} finally {
  await rt.close().catch(() => {});
}
console.log('\n==== OFFICE API SMOKE: ' + passed + ' passed, ' + failed + ' failed ====');
if (failed) { console.log(fails.join('\n')); process.exit(1); }
