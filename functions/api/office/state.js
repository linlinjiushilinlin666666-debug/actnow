// GET /api/office/state —— AI 协作办公室只读状态（登录用户）
// 数据来源（全部真实，无演示数字）：
//  - 项目主记录：账号 user_metadata.actnow_projects（实时读取 + 派生角色/步骤/收益/提醒/进度）
//  - Agent 在岗：office_agents（真实心跳 last_seen_at；超时即离线）
//  - 对外交接：project_handoff_*（会话、待确认问题、待审核反馈）
//  - 事件：office_events（按 dedupe_key 去重；来源已处理的事件自动标已读）
import { json, nowIso, isSupaConfigured, currentUser } from '../_handoff-lib.js';
import {
  readProjects, enrichProject, ensureAgents, agentView, loadHandoffAgg, buildDesiredEvents, syncAndListEvents,
  dayDiffFromToday, todayCN, officeError, OFFICE,
} from '../_office-lib.js';
import { templateSummaries } from '../_office-templates.js';
import { loadCommunityCatalog } from '../_office-shared-lib.js';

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
    const user = await currentUser(env, request);
    if (!user || !user.id) return json({ ok: false, code: 'unauthorized', error: '登录已失效，请重新登录' }, 401);

    const now = nowIso();
    const rawProjects = await readProjects(env, user.id);
    const enriched = rawProjects.map(enrichProject);
    const agentRows = await ensureAgents(env);
    const agents = agentRows.map((r) => agentView(r, now));
    const handoff = await loadHandoffAgg(env, user.id);
    const projects = enriched.map((p) => Object.assign({}, p, { handoff: handoff.byProject[p.id] || null }));
    // 跨用户互通：脱敏聚合所有账号项目；失败时只降级共享池，不影响个人项目/在岗/会客区
    let community;
    try {
      community = await loadCommunityCatalog(env, user.id, rawProjects);
    } catch (e) {
      community = { loaded: false, projects: [], total: 0, todoCount: 0, sharedCount: 0, mineOnlyCount: 0 };
    }

    const desired = buildDesiredEvents(projects, handoff, now);
    const ev = await syncAndListEvents(env, user.id, desired);

    const activeProjects = projects.filter((p) => !p.completed && p.status !== 'ended' && p.status !== 'dropped');
    const blockedProjects = projects.filter((p) => (p.stepsTrack || []).some((s) => s.status === 'blocked'));
    const due = [];
    projects.forEach((p) => {
      if (p.completed || p.status === 'ended' || p.status === 'dropped') return;
      const d = dayDiffFromToday(p.nextDate, Date.parse(now));
      if (d != null && d <= OFFICE.DUE_SOON_DAYS) due.push({ projectId: p.id, name: p.name, date: p.nextDate, days: d });
    });
    due.sort((a, b) => a.days - b.days);

    return json({
      ok: true,
      serverNow: now,
      today: todayCN(Date.parse(now)),
      owner: { email: user.email || '' },
      agents,
      projects,
      community,
      handoff: {
        loaded: handoff.loaded,
        spaces: handoff.spaces,
        sessions: handoff.sessions,
        pendingQuestions: handoff.pendingQuestions,
        pendingFeedback: handoff.pendingFeedback,
        activeVisitors: handoff.activeVisitors,
      },
      events: ev.events,
      eventsLoaded: ev.loaded,
      templates: templateSummaries(),
      kpis: {
        activeProjects: activeProjects.length,
        totalProjects: projects.length,
        pendingOwner: handoff.pendingQuestions.length,
        pendingFeedback: handoff.pendingFeedback.length,
        blocked: blockedProjects.length,
        dueSoon: due.length,
        unreadEvents: ev.unread,
        communityTodo: community.todoCount || 0,
        communityShared: community.sharedCount || 0,
      },
      due,
    });
  } catch (e) {
    return officeError(e);
  }
}
