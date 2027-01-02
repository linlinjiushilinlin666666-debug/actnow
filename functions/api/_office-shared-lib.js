// ActNow · AI 协作办公室（2027-01-08）跨用户项目互通
// 只读聚合各账号 user_metadata.actnow_projects，生成脱敏的共享任务池：
//  - 其他成员记录过、当前账号没有同名项目 → 状态 todo（前端标注「未做任务」）
//  - 当前账号自己的项目：其他成员也记录过 → shared（已互通）；没人记录 → mine_only（对方未做）
//  - 永不向其他账号输出邮箱 / 手机 / 钱包 / 收益 / 私密备注 / 证据链接 / 用户 id
import { scrubText } from './_handoff-lib.js';
import {
  adminListUsers, enrichProject, str, DEFAULT_ROLES, agentDisplayName, newLogId,
} from './_office-lib.js';

export const SHARED_STEP_MAX = 20;
const STATUSES = ['watch', 'interact', 'farm', 'snapshot', 'tge', 'claimed', 'ended', 'dropped'];

export function normalizeProjectKey(name) {
  let s = String(name == null ? '' : name);
  try { s = s.normalize('NFKC'); } catch (e) { /* ignore */ }
  return s
    .toLowerCase()
    .replace(/[\s\u3000·•\-_—–:：,，.。!！?？'"“”‘’()（）\[\]【】\/\\|]+/g, '')
    .slice(0, 120);
}

// 公开文本脱敏：复用交接包 scrubText（邮箱/手机/钱包/收益/密钥/备份码等），再清掉邀请码与长令牌
function cleanPublic(raw, max) {
  let s = String(raw == null ? '' : raw);
  try { s = scrubText(s).text; } catch (e) { s = s.replace(/\S+@\S+/g, '[已移除邮箱]'); }
  s = s
    .replace(/((?:邀请码|invite\s*code|referral\s*code|推荐码)\s*[:：=]?\s*)[A-Za-z0-9_\-]{4,}/gi, '$1[已隐藏]')
    .replace(/\b[A-Za-z0-9_\-]{28,}\b/g, '[已隐藏长码]')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return s.slice(0, max || 400);
}

function publicTags(raw) {
  const arr = Array.isArray(raw) ? raw : String(raw || '').split(/[\s,，]+/);
  const out = [];
  for (let i = 0; i < arr.length && out.length < 8; i++) {
    const t = cleanPublic(arr[i], 20);
    if (t && out.indexOf(t) < 0) out.push(t);
  }
  return out;
}

// 把一条个人项目记录转成可公开给其他成员的「任务模板」；不包含任何个人字段
export function buildPublicTask(raw, key) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const view = enrichProject(p);
  const name = cleanPublic(p.name, 80) || '未命名项目';
  const steps = [];
  (view.stepsTrack || []).slice(0, SHARED_STEP_MAX).forEach((s) => {
    const title = cleanPublic(s && s.title, 120);
    if (!title) return;
    const step = {
      title,
      instruction: cleanPublic((s && s.instruction) || title, 600) || title,
      evidenceRequired: s && s.evidenceRequired === true,
    };
    const hint = cleanPublic(s && s.evidenceHint, 300);
    const prep = cleanPublic(s && s.prep, 300);
    const risks = cleanPublic(s && s.risks, 400);
    if (hint) step.evidenceHint = hint;
    if (prep) step.prep = prep;
    if (risks) step.risks = risks;
    steps.push(step);
  });
  return {
    key: key || normalizeProjectKey(name),
    name,
    platform: cleanPublic(p.platform, 40),
    chain: cleanPublic(p.chain, 40),
    sector: cleanPublic(p.sector, 40),
    tags: publicTags(p.tags),
    status: STATUSES.indexOf(p.status) >= 0 ? p.status : 'watch',
    isCompleted: p.completed === true,
    // 不共享项目 URL：部分项目 URL 可能是带个人 token 的订阅/邀请链接，步骤里已包含公开玩法
    url: '',
    stepCount: steps.length,
    steps,
    missingSteps: cleanPublic(p.missingSteps, 600),
    caution: cleanPublic(p.caution, 800),
  };
}

// 读取全站账号并构建当前用户视角的共享项目目录（脱敏）
export async function loadCommunityCatalog(env, viewerId, viewerProjects) {
  let users = [];
  try { users = await adminListUsers(env); } catch (e) { users = []; }
  if (!Array.isArray(users)) users = [];
  const byId = new Map();
  users.forEach((u) => { if (u && u.id) byId.set(String(u.id), u); });
  const vid = String(viewerId || '');
  if (vid && !byId.has(vid)) {
    byId.set(vid, { id: vid, user_metadata: { actnow_projects: Array.isArray(viewerProjects) ? viewerProjects : [] } });
  }

  const groups = new Map();
  byId.forEach((u, uid) => {
    const meta = (u && u.user_metadata) || {};
    const arr = Array.isArray(meta.actnow_projects) ? meta.actnow_projects : [];
    arr.forEach((p) => {
      if (!p || typeof p !== 'object') return;
      const key = normalizeProjectKey(p.name);
      if (!key) return;
      const pub = buildPublicTask(p, key);
      let g = groups.get(key);
      if (!g) { g = { key, entries: [] }; groups.set(key, g); }
      const idx = g.entries.findIndex((x) => x.ownerId === uid);
      if (idx < 0) g.entries.push({ ownerId: uid, pub });
      else if ((pub.stepCount || 0) > (g.entries[idx].pub.stepCount || 0)) g.entries[idx].pub = pub;
    });
  });

  const projects = [];
  groups.forEach((g) => {
    const owners = Array.from(new Set(g.entries.map((e) => e.ownerId)));
    const mine = owners.indexOf(vid) >= 0;
    const otherOwners = owners.filter((x) => x !== vid);
    const mineEntry = g.entries.find((e) => e.ownerId === vid) || null;
    const sorted = g.entries.slice().sort((a, b) =>
      ((b.pub.stepCount || 0) - (a.pub.stepCount || 0)) ||
      ((b.pub.caution || '').length - (a.pub.caution || '').length) ||
      ((b.pub.missingSteps || '').length - (a.pub.missingSteps || '').length));
    const base = (mine && mineEntry ? mineEntry.pub : sorted[0].pub);
    const completedOwners = new Set(g.entries.filter((e) => e.pub.isCompleted).map((e) => e.ownerId)).size;
    const status = mine ? (otherOwners.length ? 'shared' : 'mine_only') : 'todo';
    projects.push(Object.assign({}, base, {
      key: g.key,
      mine,
      status,
      ownerCount: owners.length,
      otherOwnersCount: otherOwners.length,
      completedOwners,
    }));
  });

  const rank = (s) => (s === 'todo' ? 0 : s === 'shared' ? 1 : 2);
  projects.sort((a, b) => {
    const r = rank(a.status) - rank(b.status);
    if (r) return r;
    return String(a.name).localeCompare(String(b.name), 'zh-CN');
  });
  return {
    loaded: true,
    projects,
    total: projects.length,
    todoCount: projects.filter((p) => p.status === 'todo').length,
    sharedCount: projects.filter((p) => p.status === 'shared').length,
    mineOnlyCount: projects.filter((p) => p.status === 'mine_only').length,
  };
}

// 从其他成员的记录里找出某个共享任务的最新公开版本（返回脱敏后的 pub；不返回 owner id 给前端）
export async function findSharedSource(env, viewerId, rawKey) {
  const key = normalizeProjectKey(rawKey);
  if (!key) return null;
  const users = await adminListUsers(env);
  const vid = String(viewerId || '');
  let best = null;
  (users || []).forEach((u) => {
    if (!u || !u.id || String(u.id) === vid) return;
    const meta = u.user_metadata || {};
    const arr = Array.isArray(meta.actnow_projects) ? meta.actnow_projects : [];
    arr.forEach((p) => {
      if (!p || typeof p !== 'object') return;
      if (normalizeProjectKey(p.name) !== key) return;
      const pub = buildPublicTask(p, key);
      if (!best ||
        (pub.stepCount || 0) > (best.stepCount || 0) ||
        ((pub.stepCount || 0) === (best.stepCount || 0) && (pub.caution || '').length > (best.caution || '').length)) {
        best = pub;
      }
    });
  });
  return best;
}

// 生成本地项目副本：只写公开任务字段，不复制别人账号/钱包/收益/备注/证据
export function buildAdoptedProject(pub, agentId, nowMs) {
  const now = nowMs || Date.now();
  let steps = (pub.steps || []).slice(0, SHARED_STEP_MAX).map((s, i) => {
    const step = {
      id: 's' + (i + 1),
      title: s.title,
      instruction: s.instruction || s.title,
      status: 'pending',
      evidenceRequired: s.evidenceRequired === true,
      evidenceUrl: '',
      evidenceNote: '',
      completedAt: null,
      verifiedBy: '',
      assignee: i === 0 ? agentId : '',
      updatedAt: now,
    };
    if (s.evidenceHint) step.evidenceHint = s.evidenceHint;
    if (s.prep) step.prep = s.prep;
    if (s.risks) step.risks = s.risks;
    return step;
  });
  // 对方只记了项目名、没有写步骤：仍允许选择 Agent 协助，生成「查清规则 → 给出可执行清单」的第 1 步
  if (!steps.length) {
    steps = [{
      id: 's1',
      title: '查清任务规则并给出可执行步骤',
      instruction: '先检索该项目公开信息，确认参与条件、截止时间、所需账号/钱包与奖励；输出下一步可执行清单，并把不确定项标注为需用户确认。',
      status: 'pending',
      evidenceRequired: true,
      evidenceHint: '公开规则链接或截图 + 可执行步骤清单',
      evidenceUrl: '',
      evidenceNote: '',
      completedAt: null,
      verifiedBy: '',
      assignee: agentId,
      updatedAt: now,
    }];
  }
  const roles = Object.assign({}, DEFAULT_ROLES, { executor: agentId });
  if (agentId === 'doubao') { roles.coach = 'doubao'; roles.director = 'doubao'; roles.recorder = 'doubao'; }
  if (agentId === 'muse-2') { roles.notifier = 'muse-2'; roles.reviewer = 'muse-2'; }
  const nowIsoStr = new Date(now).toISOString();
  const firstStep = steps[0] || null;
  const log = {
    id: newLogId(), at: nowIsoStr,
    stepId: firstStep ? firstStep.id : '', stepTitle: firstStep ? firstStep.title : '',
    actor: 'owner', actorName: agentDisplayName('owner'), kind: 'assign',
    text: '从共享任务池领取「' + pub.name + '」，指派 ' + agentDisplayName(agentId) + ' 协助完成第 1 步',
    evidence: '',
    next: agentDisplayName(agentId) + ' 会从任务收件箱接单；完成后回传结果与证据，由你核验。',
    assignee: agentId, status: 'open',
  };
  const id = 'p' + now.toString(36) + Math.random().toString(36).slice(2, 7);
  return {
    id,
    name: pub.name,
    platform: pub.platform || '',
    chain: pub.chain || '',
    sector: pub.sector || '',
    status: 'watch',
    priority: '',
    cost: null, wear: null, gain: null,
    rewardText: '', rewardUsd: null,
    startDate: '', endDate: '', nextDate: '', event: '',
    url: pub.url || '',
    wallet: '', accountEmail: '', accountX: '', accountWallet: '', accountPhone: '', doneSummary: '',
    logoUrl: '',
    eligibility: null,
    tags: Array.isArray(pub.tags) ? pub.tags.slice(0, 8) : [],
    note: '从 ActNow 协作办公室共享任务池领取；只复制公开任务信息，不含其他成员的账号、钱包、收益或私密备注。',
    steps: steps.map((s) => s.title).join('\n').slice(0, 1600),
    missingSteps: pub.missingSteps || '',
    caution: pub.caution || '',
    cautionSources: [], cautionAt: null, aiAt: null, aiProvider: '',
    completed: false, completedAt: null, editCount: 0, logs: [],
    roles,
    stepsTrack: steps,
    progressLogs: [log],
    currentStepId: firstStep ? firstStep.id : '',
    sharedFrom: { key: pub.key, adoptedAt: now, source: 'community' },
    createdAt: now,
    updatedAt: now,
  };
}

export function sharedTaskText(v, max) {
  return str(v, max || 80);
}
