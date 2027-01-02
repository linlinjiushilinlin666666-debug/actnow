// ActNow · AI 协作办公室（2027-01-03）共享服务端库
// 职责：
//  1) Agent 注册表（office_agents）：默认角色、真实心跳/在线判定
//  2) 项目记录派生（角色 / 步骤状态 / 收益模型 / 提醒 / 进度日志）——主记录仍是 user_metadata.actnow_projects
//  3) 事件/收件箱（office_events）：截止、阻塞、待确认问题、待审核反馈，按 dedupe_key 去重合并
//  4) 对外交接数据聚合（只读复用 project_handoff_* 表）
// 不把 service_role 暴露给前端；所有写入都带 agent_id（actor）。
import {
  supa, json, currentUser, isSupaConfigured, nowIso, safeHttpUrl, enc, supabaseBase, timingSafeEqualStr,
} from './_handoff-lib.js';

export const OFFICE = {
  MAX_BODY_BYTES: 32 * 1024,
  HEARTBEAT_OFFLINE_SEC: 300,
  DUE_SOON_DAYS: 3,
  MAX_PROGRESS_LOGS: 300,
  MAX_EVENTS_KEEP: 400,
  VISITOR_ACTIVE_MIN: 30,
  COACH_TEXT_MAX: 500,
  EVIDENCE_URL_MAX: 400,
  BUBBLE_TEXT_MAX: 500,
  BUBBLE_CTA_LABEL_MAX: 40,
  COACH_CHAT_KEEP: 20,
};

// Agent 气泡消息（真实 Agent 通过 agent_message 推送；不是演示文案）
export const BUBBLE_KINDS = ['welcome', 'guide', 'status', 'alert', 'reply'];
export const BUBBLE_CTA_ACTIONS = ['coach', 'desk', 'visitors', 'reminders'];

export const ROLE_KEYS = ['recorder', 'director', 'notifier', 'estimator', 'executor', 'coach', 'reviewer'];
export const ROLE_LABELS = {
  recorder: '记录人', director: '总控', notifier: '通知人', estimator: '收益测算',
  executor: '执行', coach: '教练', reviewer: '质检',
};

// 默认值班表（可在 office_agents 表 / 项目 roles 字段里改；这里只是初始值）
export const AGENT_DEFAULTS = [
  { agent_id: 'owner', name: '你', role: '人工负责人 / 最终审核官', kind: 'owner', desk_index: 6, color: '#ffc857' },
  { agent_id: 'doubao', name: '豆包', role: '项目总控 / 任务教练', kind: 'internal', desk_index: 0, color: '#ff9a62' },
  { agent_id: 'workbuddy', name: 'WorkBuddy', role: '系统与数据 / 收益测算', kind: 'internal', desk_index: 1, color: '#5aa7ff' },
  { agent_id: 'muse-1', name: 'Muse-1', role: '执行员 / 取证', kind: 'internal', desk_index: 2, color: '#a78bfa' },
  { agent_id: 'muse-2', name: 'Muse-2', role: '监控 / 质检 / 播报', kind: 'internal', desk_index: 3, color: '#3ee08f' },
];
export const AGENT_IDS = AGENT_DEFAULTS.map((a) => a.agent_id);

export const DEFAULT_ROLES = {
  recorder: 'doubao', director: 'doubao', notifier: 'muse-2', estimator: 'workbuddy',
  executor: 'muse-1', coach: 'doubao', reviewer: 'muse-2',
};

export const STEP_STATUSES = ['pending', 'in_progress', 'self_reported', 'verify_pending', 'done', 'blocked', 'skipped'];
export const STEP_STATUS_LABELS = {
  pending: '待办', in_progress: '进行中', self_reported: '自报完成 · 待补证据', verify_pending: '待核验',
  done: '已完成', blocked: '卡住', skipped: '已跳过',
};

export const LOG_KINDS = ['done', 'stuck', 'skip', 'evidence', 'verify', 'assign', 'note', 'agent_claim', 'agent_progress', 'agent_result', 'template'];
export const LOG_KIND_LABELS = {
  done: '上报完成', stuck: '上报卡住', skip: '跳过', evidence: '补充证据', verify: '核验通过', assign: '指派', note: '备注',
  agent_claim: 'Agent 接单', agent_progress: 'Agent 进度', agent_result: 'Agent 回传', template: '套用模板',
};

export class OfficeError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status || 400; this.code = code || 'bad_request'; }
}
export function fail(status, code, message) { throw new OfficeError(status, code, message); }

export function officeJson(data, status) {
  return json(data, status || 200);
}
export function officeError(e) {
  if (e instanceof OfficeError) return json({ ok: false, code: e.code, error: e.message || e.code }, e.status);
  const msg = String((e && e.message) || e || 'server_error');
  // 不把底层细节/密钥回给前端
  console.error('[office] internal error:', msg.slice(0, 200));
  return json({ ok: false, code: 'server_error', error: '服务暂时不可用，请稍后重试' }, 500);
}

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */
export function str(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max || 200);
}
export function numOrNull(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  if (!isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}
export function pad2(n) { return (n < 10 ? '0' : '') + n; }
export function validDateStr(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
// 业务日期按北京时间（UTC+8）
export function todayCN(nowMs) {
  const d = new Date((nowMs || Date.now()) + 8 * 3600 * 1000);
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
}
export function dayDiffFromToday(dateStr, nowMs) {
  if (!validDateStr(dateStr)) return null;
  const p = dateStr.split('-').map(Number);
  const t = todayCN(nowMs).split('-').map(Number);
  return Math.round((Date.UTC(p[0], p[1] - 1, p[2]) - Date.UTC(t[0], t[1] - 1, t[2])) / 86400000);
}
export function listLines(text, max) {
  const arr = String(text || '').split(/\r?\n/);
  const out = [];
  for (let i = 0; i < arr.length && out.length < (max || 12); i++) {
    const t = arr[i].replace(/^\s*(?:\d+[.、)）]|[一二三四五六七八九十]+[.、)）]|[•·\-*])\s*/, '').trim();
    if (t) out.push(t);
  }
  return out;
}
export function nowMs() { return Date.now(); }
export function isoOrNull(v) {
  if (!v) return null;
  const t = Date.parse(String(v));
  return isFinite(t) ? new Date(t).toISOString() : null;
}

/* ------------------------------------------------------------------ */
/* Agent 注册表                                                        */
/* ------------------------------------------------------------------ */
export function defaultAgent(id) {
  return AGENT_DEFAULTS.find((a) => a.agent_id === id) || null;
}
export function isKnownAgent(id) { return AGENT_IDS.indexOf(id) >= 0; }
export function agentDisplayName(id) {
  const a = defaultAgent(id);
  return a ? a.name : String(id || '');
}

export async function ensureAgents(env) {
  let rows = [];
  try { rows = await supa.get(env, 'office_agents?select=*'); } catch (e) { rows = []; }
  if (!Array.isArray(rows)) rows = [];
  const byId = {};
  rows.forEach((r) => { if (r && r.agent_id) byId[r.agent_id] = r; });
  const missing = AGENT_DEFAULTS.filter((a) => !byId[a.agent_id]);
  for (const a of missing) {
    try {
      const r = await supa.post(env, 'office_agents', {
        agent_id: a.agent_id, name: a.name, role: a.role, kind: a.kind, desk_index: a.desk_index, color: a.color,
        status: 'offline', current_task: '', meta: {}, updated_at: nowIso(),
      }, 'return=representation');
      if (Array.isArray(r) && r[0]) byId[a.agent_id] = r[0];
    } catch (e) { /* 并发插入冲突可忽略 */ }
  }
  // 按注册表顺序输出，附默认值兜底
  return AGENT_DEFAULTS.map((d) => {
    const r = byId[d.agent_id] || {};
    return {
      agent_id: d.agent_id, name: str(r.name, 40) || d.name, role: str(r.role, 80) || d.role,
      kind: r.kind || d.kind, desk_index: r.desk_index == null ? d.desk_index : r.desk_index,
      color: r.color || d.color, status: r.status || 'offline', current_task: r.current_task || '',
      last_seen_at: r.last_seen_at || null, updated_at: r.updated_at || null, meta: r.meta || {},
      bubble_text: r.bubble_text || '', bubble_kind: r.bubble_kind || 'welcome',
      bubble_cta: r.bubble_cta || {}, bubble_project_id: r.bubble_project_id || null,
      bubble_updated_at: r.bubble_updated_at || null,
    };
  });
}

// CTA 白名单：只保留 { label, action } 且 action 必须在 BUBBLE_CTA_ACTIONS 内，其余字段全部丢弃
export function normalizeBubbleCta(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const label = str(src.label, OFFICE.BUBBLE_CTA_LABEL_MAX);
  const action = str(src.action, 20);
  if (!label || BUBBLE_CTA_ACTIONS.indexOf(action) < 0) return {};
  return { label, action };
}

export function agentView(row, now) {
  const t = now ? Date.parse(now) : Date.now();
  const seen = row.last_seen_at ? Date.parse(row.last_seen_at) : 0;
  const online = !!seen && isFinite(seen) && (t - seen) <= OFFICE.HEARTBEAT_OFFLINE_SEC * 1000;
  let status = 'offline';
  if (online) status = row.status === 'working' ? 'working' : 'idle';
  const bubbleText = str(row.bubble_text, OFFICE.BUBBLE_TEXT_MAX) || '';
  return {
    id: row.agent_id, name: row.name, role: row.role, kind: row.kind, deskIndex: row.desk_index, color: row.color,
    status, online, currentTask: row.current_task || '', lastSeenAt: row.last_seen_at || null,
    bubble: {
      text: bubbleText,
      kind: BUBBLE_KINDS.indexOf(row.bubble_kind) >= 0 ? row.bubble_kind : 'welcome',
      cta: normalizeBubbleCta(row.bubble_cta),
      projectId: row.bubble_project_id || '',
      updatedAt: row.bubble_updated_at || null,
    },
  };
}

// 真实 Agent 推送气泡消息（只允许已注册的内部 Agent；校验文本长度 / kind / CTA 白名单）
export async function setAgentBubble(env, body) {
  const agentId = str(body.agentId, 40);
  const def = defaultAgent(agentId);
  if (!isKnownAgent(agentId) || !def || def.kind !== 'internal') {
    fail(400, 'unknown_agent', 'agentId 必须是已注册的内部 Agent（doubao / workbuddy / muse-1 / muse-2）');
  }
  const rawText = String(body.text == null ? '' : body.text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (!rawText) fail(400, 'bubble_text_required', 'text 不能为空');
  if (rawText.length > OFFICE.BUBBLE_TEXT_MAX) fail(400, 'bubble_text_too_long', 'text 最多 ' + OFFICE.BUBBLE_TEXT_MAX + ' 个字符');
  const kind = str(body.kind || 'status', 20);
  if (BUBBLE_KINDS.indexOf(kind) < 0) fail(400, 'bad_bubble_kind', 'kind 只支持：' + BUBBLE_KINDS.join(' / '));
  const cta = normalizeBubbleCta(body.cta);
  const projectId = str(body.projectId, 80) || null;
  const now = nowIso();
  const patch = {
    bubble_text: rawText, bubble_kind: kind, bubble_cta: cta,
    bubble_project_id: projectId, bubble_updated_at: now, updated_at: now,
  };
  let rows = [];
  try { rows = await supa.patch(env, 'office_agents?agent_id=eq.' + enc(agentId), patch); } catch (e) { rows = []; }
  if (!Array.isArray(rows) || !rows.length) {
    await ensureAgents(env);
    try { rows = await supa.patch(env, 'office_agents?agent_id=eq.' + enc(agentId), patch); } catch (e) { rows = []; }
  }
  if (!Array.isArray(rows) || !rows[0]) fail(500, 'bubble_write_failed', '气泡消息写入失败，请稍后重试');
  return agentView(rows[0], now);
}

export async function heartbeat(env, body) {
  const agentId = str(body.agentId, 40);
  if (!isKnownAgent(agentId)) fail(400, 'unknown_agent', '未注册的 agent_id');
  const status = body.status === 'working' ? 'working' : 'idle';
  const task = str(body.currentTask, 160);
  const now = nowIso();
  const patch = { status, current_task: task, last_seen_at: now, updated_at: now };
  let rows = [];
  try { rows = await supa.patch(env, 'office_agents?agent_id=eq.' + enc(agentId), patch); } catch (e) { rows = []; }
  if (!Array.isArray(rows) || !rows.length) {
    const d = defaultAgent(agentId);
    try {
      rows = await supa.post(env, 'office_agents', Object.assign({
        agent_id: agentId, name: d ? d.name : agentId, role: d ? d.role : '', kind: d ? d.kind : 'internal',
        desk_index: d ? d.desk_index : null, color: d ? d.color : '', meta: {},
      }, patch), 'return=representation');
    } catch (e) { fail(500, 'heartbeat_failed', '心跳写入失败'); }
  }
  return rows && rows[0] ? agentView(rows[0], now) : null;
}

/* ------------------------------------------------------------------ */
/* 项目记录派生：角色 / 步骤 / 收益 / 提醒 / 进度日志                    */
/* ------------------------------------------------------------------ */
export function normalizeRoles(raw, base) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  ROLE_KEYS.forEach((k) => {
    const want = str(src[k], 40);
    out[k] = isKnownAgent(want) ? want : DEFAULT_ROLES[k];
  });
  return out;
}

export function normalizeRoleMeta(raw, baseTime) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  const at = baseTime ? new Date(baseTime).toISOString() : nowIso();
  ROLE_KEYS.forEach((k) => {
    const m = src[k] && typeof src[k] === 'object' ? src[k] : {};
    out[k] = { assignedAt: isoOrNull(m.assignedAt) || at, assignedBy: str(m.assignedBy, 40) || 'system-default' };
  });
  return out;
}

export function normalizeSteps(raw, p) {
  const out = [];
  if (Array.isArray(raw) && raw.length) {
    raw.slice(0, 40).forEach((s, i) => {
      if (!s || typeof s !== 'object') return;
      const title = str(s.title, 200);
      if (!title) return;
      const step = {
        id: str(s.id, 24) || ('s' + (i + 1)),
        title,
        instruction: str(s.instruction, 600) || title,
        status: STEP_STATUSES.indexOf(s.status) >= 0 ? s.status : 'pending',
        evidenceRequired: s.evidenceRequired === true,
        evidenceUrl: safeHttpUrl(s.evidenceUrl) || '',
        evidenceNote: str(s.evidenceNote, 300),
        completedAt: isoOrNull(s.completedAt),
        verifiedBy: isKnownAgent(str(s.verifiedBy, 40)) ? str(s.verifiedBy, 40) : str(s.verifiedBy, 40),
        assignee: isKnownAgent(str(s.assignee, 40)) ? str(s.assignee, 40) : '',
        updatedAt: isoOrNull(s.updatedAt),
      };
      // 流程模板步骤的附加说明（证据提示 / 准备 / 风险）：仅非空时保留，兼容旧步骤结构
      const hint = str(s.evidenceHint, 300);
      const prep = str(s.prep, 300);
      const risks = str(s.risks, 400);
      if (hint) step.evidenceHint = hint;
      if (prep) step.prep = prep;
      if (risks) step.risks = risks;
      out.push(step);
    });
    if (out.length) return out;
  }
  // 兼容旧记录：由 AI 生成的标准步骤文本派生（1. 2. 3. …）
  const lines = listLines(p && p.steps, 14);
  const completed = !!(p && p.completed === true);
  const doneAt = completed ? new Date((p && (p.completedAt || p.updatedAt)) || Date.now()).toISOString() : null;
  lines.forEach((t, i) => {
    out.push({
      id: 's' + (i + 1), title: t.slice(0, 200), instruction: t.slice(0, 600),
      status: completed ? 'done' : 'pending',
      evidenceRequired: /领取|提交|验证|绑定|完成|签名|质押|KYC|截图|记录/i.test(t) || i === lines.length - 1,
      evidenceUrl: '', evidenceNote: '', completedAt: completed ? doneAt : null,
      verifiedBy: completed ? 'doubao' : '', assignee: '', updatedAt: null,
    });
  });
  return out;
}

export function currentStepOf(steps) {
  const list = Array.isArray(steps) ? steps : [];
  for (const s of list) {
    if (s.status !== 'done' && s.status !== 'skipped') return s;
  }
  return null;
}

export function stepsProgress(steps) {
  const list = Array.isArray(steps) ? steps : [];
  const count = (st) => list.filter((s) => s.status === st).length;
  const done = count('done');
  const skipped = count('skipped');
  return {
    total: list.length, done, skipped,
    pending: count('pending'), inProgress: count('in_progress'), selfReported: count('self_reported'),
    verifyPending: count('verify_pending'), blocked: count('blocked'),
    percent: list.length ? Math.round(((done + skipped) / list.length) * 100) : 0,
  };
}

/* ---- 收益模型：只按已核实数据算；没有公开价格就明确“不可估值”，不编金额 ---- */
export function itemsFromRewardText(text) {
  const out = [];
  // 真实项目记录里多项奖励常用「）+下一项」或「 + 下一项」连写；先拆成独立项，避免整段被首个状态（如待发放）吞掉。
  const src = String(text || '')
    .replace(/[）)]\s*[+＋]\s*/g, '）；')
    .replace(/\s*[+＋]\s*(?=[\u4e00-\u9fa5])/g, '；');
  const parts = src.split(/[；;\n]+/);
  for (let i = 0; i < parts.length && out.length < 12; i++) {
    const t = parts[i].replace(/^[\s•·\-*]+/, '').trim();
    if (!t) continue;
    let kind = 'info';
    if (/待.{0,6}(发放|到账|领取|解锁|结算)|未发放|尚未发放|待平台发放/.test(t)) kind = 'pending';
    else if (/已领取|已到账|已发放|已变现|已提现|已收益/.test(t)) kind = 'claimed';
    else if (/每日|每天|周期|定期|每周|产[出矿]|挖矿|需.{0,8}领取|持续领取|自动产/.test(t)) kind = 'recurring';
    out.push({ text: t.slice(0, 160), kind });
  }
  return out;
}

export function unvaluableReason(p) {
  const text = [p && p.rewardText, p && p.note, p && p.caution, p && p.doneSummary].join(' ');
  if (/未发币|未上市|无公开价格|无市场价格|没有公开价格|暂无价格|无价格|积分凭证|非现金/.test(text)) return '未发币、无公开价格';
  return '暂无公开价格或官方兑换规则';
}

export function normalizeEarnings(raw, p) {
  const e = raw && typeof raw === 'object' ? raw : {};
  const invested = e.invested !== undefined ? numOrNull(e.invested) : numOrNull(p && p.cost);
  const realized = e.realized !== undefined ? numOrNull(e.realized) : numOrNull(p && p.gain);
  let items;
  if (Array.isArray(e.items) && e.items.length) {
    items = e.items.slice(0, 16).map((it) => ({
      text: str(it && it.text, 160),
      kind: ['pending', 'claimed', 'recurring', 'info'].indexOf(it && it.kind) >= 0 ? it.kind : 'info',
    })).filter((it) => it.text);
  } else {
    items = itemsFromRewardText(p && p.rewardText);
  }
  let expected;
  if (e.expected && typeof e.expected === 'object') {
    const kind = e.expected.kind === 'estimated' ? 'estimated' : 'unvaluable';
    expected = {
      kind,
      amount: kind === 'estimated' ? numOrNull(e.expected.amount) : null,
      reason: str(e.expected.reason, 160),
      confidence: ['high', 'medium', 'low'].indexOf(e.expected.confidence) >= 0 ? e.expected.confidence : 'low',
      formula: str(e.expected.formula, 300),
      sources: Array.isArray(e.expected.sources) ? e.expected.sources.slice(0, 6).map((s) => ({ label: str(s && s.label, 120), url: safeHttpUrl(s && s.url) || '' })) : [],
    };
  } else if (p && p.rewardUsd != null && p.rewardUsd !== '' && isFinite(Number(p.rewardUsd))) {
    expected = {
      kind: 'estimated', amount: numOrNull(p.rewardUsd), reason: '', confidence: 'medium',
      formula: '沿用项目记录里已有的预计金额；未附公开价格来源，请人工核验', sources: [],
    };
  } else {
    expected = { kind: 'unvaluable', amount: null, reason: unvaluableReason(p || {}), confidence: 'low', formula: '', sources: [] };
  }
  if (expected.kind === 'estimated' && expected.amount == null) {
    expected.kind = 'unvaluable';
    expected.reason = expected.reason || '缺少可核实的数值';
  }
  const invalid = [];
  if (Array.isArray(e.invalidConditions)) {
    e.invalidConditions.slice(0, 8).forEach((x) => { const t = str(x, 160); if (t) invalid.push(t); });
  }
  if (!invalid.length) {
    if (expected.kind === 'unvaluable') invalid.push('未发币/无公开价格，不计入现金收益；发币或公布兑换规则后需重新测算');
    items.forEach((it) => {
      if (it.kind === 'recurring' && /销毁|失效|清零|过期/.test(it.text)) invalid.push('周期产出需按时领取：' + it.text.slice(0, 80));
      if (it.kind === 'pending') invalid.push('待发放权益以平台实际到账为准：' + it.text.slice(0, 80));
    });
  }
  return {
    invested: invested == null ? 0 : invested,
    realized,
    items,
    expected,
    invalidConditions: invalid.slice(0, 8),
    updatedAt: isoOrNull(e.updatedAt) || nowIso(),
  };
}

export function normalizeReminders(raw, p, earnings) {
  const out = [];
  const seen = {};
  const add = (r) => { if (!r || seen[r.key]) return; seen[r.key] = 1; out.push(r); };
  (earnings.items || []).forEach((it) => {
    if (it.kind === 'pending') add({ key: 'pending:' + it.text, kind: 'pending_grant', title: it.text, cadence: 'once', note: '等待平台发放 / 到账，到账后更新状态', due: '' });
    if (it.kind === 'recurring') add({ key: 'recurring:' + it.text, kind: 'recurring_claim', title: it.text, cadence: 'daily', note: '需定期领取，未领取部分会失效 / 销毁', due: '' });
  });
  if (p && validDateStr(p.nextDate) && !p.completed && p.status !== 'ended' && p.status !== 'dropped') {
    add({ key: 'deadline:' + p.nextDate, kind: 'deadline', title: '关键日期 ' + p.nextDate, cadence: 'once', note: p.event ? String(p.event).slice(0, 60) : '截止 / 领取日期', due: p.nextDate });
  }
  return out.slice(0, 12);
}

export function normalizeProgressLogs(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  raw.slice(-OFFICE.MAX_PROGRESS_LOGS).forEach((l, i) => {
    if (!l || typeof l !== 'object') return;
    const kind = LOG_KINDS.indexOf(l.kind) >= 0 ? l.kind : 'note';
    const text = str(l.text, OFFICE.COACH_TEXT_MAX);
    out.push({
      id: str(l.id, 40) || ('pl' + i),
      at: isoOrNull(l.at) || nowIso(),
      stepId: str(l.stepId, 24),
      stepTitle: str(l.stepTitle, 200),
      actor: str(l.actor, 40) || 'owner',
      actorName: str(l.actorName, 40) || agentDisplayName(l.actor || 'owner'),
      kind,
      text,
      evidence: safeHttpUrl(l.evidence) || '',
      next: str(l.next, 240),
      assignee: isKnownAgent(str(l.assignee, 40)) ? str(l.assignee, 40) : '',
      status: l.status === 'open' ? 'open' : 'done',
    });
  });
  return out;
}

// 豆包教练对话记录（随项目主记录保存，最近 20 条；只保留 role/text/at/stepId）
export function normalizeCoachChat(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  raw.slice(-80).forEach((m, i) => {
    if (!m || typeof m !== 'object') return;
    const role = m.role === 'user' || m.role === 'assistant' ? m.role : '';
    if (!role) return;
    const text = str(m.text, OFFICE.COACH_TEXT_MAX);
    if (!text) return;
    out.push({ id: str(m.id, 40) || ('cc' + i), role, text, at: isoOrNull(m.at) || '', stepId: str(m.stepId, 24) });
  });
  return out.slice(-OFFICE.COACH_CHAT_KEEP);
}

export function newLogId() {
  return 'pl' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export function enrichProject(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const roles = normalizeRoles(p.roles, p.createdAt);
  const roleMeta = normalizeRoleMeta(p.roleMeta, p.createdAt);
  const stepsTrack = normalizeSteps(p.stepsTrack, p);
  const earnings = normalizeEarnings(p.earnings, p);
  const reminders = normalizeReminders(p.reminders, p, earnings);
  const progressLogs = normalizeProgressLogs(p.progressLogs);
  const coachChat = normalizeCoachChat(p.coachChat);
  const cur = currentStepOf(stepsTrack);
  const roleNames = {};
  ROLE_KEYS.forEach((k) => { roleNames[k] = agentDisplayName(roles[k]); });
  return Object.assign({}, p, {
    roles, roleMeta, roleNames, stepsTrack,
    stepsProgress: stepsProgress(stepsTrack),
    currentStepId: cur ? cur.id : '',
    earnings, reminders, progressLogs, coachChat,
  });
}

/* 把派生字段写回记录（调用方负责保存） */
export function applyDerivedToRecord(record, view) {
  record.roles = view.roles;
  record.roleMeta = view.roleMeta;
  record.stepsTrack = view.stepsTrack;
  record.earnings = view.earnings;
  record.reminders = view.reminders;
  record.progressLogs = view.progressLogs;
  return record;
}

/* ------------------------------------------------------------------ */
/* 账号 user_metadata 读写（项目主记录唯一事实源）                        */
/* ------------------------------------------------------------------ */
async function authAdmin(env, method, path, body) {
  const base = supabaseBase(env);
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch(base + '/auth/v1' + path, {
      method,
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', accept: 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const text = await res.text().catch(() => '');
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
    if (!res.ok) {
      const err = new Error('auth-admin-' + res.status);
      err.status = res.status;
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export async function adminGetUser(env, userId) {
  return authAdmin(env, 'GET', '/admin/users/' + enc(userId));
}

// 跨用户项目池：只读列出账号（GoTrue Admin API 分页，最多 10 页 × 200 条）
// 项目主记录仍保存在各账号 user_metadata.actnow_projects，不另建第二事实源。
export async function adminListUsers(env) {
  const out = [];
  const perPage = 200;
  for (let page = 1; page <= 10; page++) {
    const data = await authAdmin(env, 'GET', '/admin/users?page=' + page + '&per_page=' + perPage);
    const list = Array.isArray(data) ? data : (data && Array.isArray(data.users) ? data.users : []);
    out.push(...list);
    if (list.length < perPage) break;
  }
  return out;
}

export async function readProjects(env, userId) {
  const u = await adminGetUser(env, userId);
  const meta = (u && u.user_metadata) || {};
  return Array.isArray(meta.actnow_projects) ? meta.actnow_projects.filter((p) => p && typeof p === 'object') : [];
}

// 读-改-写：fn(list) 可原地修改 list；写回前保留 user_metadata 其它键
export async function mutateProjects(env, userId, fn) {
  const u = await adminGetUser(env, userId);
  const meta = (u && u.user_metadata) || {};
  const list = Array.isArray(meta.actnow_projects) ? JSON.parse(JSON.stringify(meta.actnow_projects)) : [];
  const result = await fn(list);
  await authAdmin(env, 'PUT', '/admin/users/' + enc(userId), {
    user_metadata: Object.assign({}, meta, { actnow_projects: list, actnow_projects_updated_at: Date.now() }),
  });
  return result;
}

/* ------------------------------------------------------------------ */
/* 对外交接聚合（只读）                                                  */
/* ------------------------------------------------------------------ */
export async function loadHandoffAgg(env, userId) {
  const out = {
    spaces: [], sessions: [], pendingQuestions: [], pendingFeedback: [], activeVisitors: 0,
    byProject: {}, loaded: true,
  };
  let spaces = [];
  try {
    spaces = await supa.get(env, 'project_handoff_spaces?owner_user_id=eq.' + enc(userId) + '&select=*&order=updated_at.desc');
  } catch (e) {
    // 未执行交接迁移时返回空聚合，不影响办公室其它功能
    out.loaded = false;
    return out;
  }
  if (!Array.isArray(spaces)) spaces = [];
  const spaceById = {};
  spaces.forEach((s) => { spaceById[s.id] = s; });
  const ids = spaces.map((s) => s.id);
  let sessions = [], msgs = [], replies = [], feedback = [];
  if (ids.length) {
    const inList = '(' + ids.join(',') + ')';
    try { sessions = await supa.get(env, 'project_handoff_sessions?space_id=in.' + enc(inList) + '&select=*&order=created_at.desc&limit=80'); } catch (e) { sessions = []; }
    const sessIds = (sessions || []).map((s) => s.id).filter(Boolean);
    if (sessIds.length) {
      const inSess = enc('(' + sessIds.join(',') + ')');
      try { msgs = await supa.get(env, 'project_handoff_messages?session_id=in.' + inSess + '&role=eq.guest&need_owner=eq.true&select=*&order=created_at.asc&limit=200'); } catch (e) { msgs = []; }
      try { replies = await supa.get(env, 'project_handoff_messages?session_id=in.' + inSess + '&role=eq.owner&select=id,session_id,meta&limit=400'); } catch (e) { replies = []; }
    }
    try { feedback = await supa.get(env, 'project_handoff_feedback?space_id=in.' + enc(inList) + '&select=*&order=created_at.desc&limit=100'); } catch (e) { feedback = []; }
  }
  if (!Array.isArray(sessions)) sessions = [];
  if (!Array.isArray(msgs)) msgs = [];
  if (!Array.isArray(replies)) replies = [];
  if (!Array.isArray(feedback)) feedback = [];

  const replied = {};
  replies.forEach((r) => { const m = r && r.meta; if (m && m.replyTo != null) replied[String(m.replyTo)] = true; });
  const sessionById = {};
  sessions.forEach((s) => { sessionById[s.id] = s; });

  const pendingBySession = {};
  msgs.forEach((m) => {
    if (!m || replied[String(m.id)]) return;
    const sp = spaceById[m.space_id] || spaceById[(sessionById[m.session_id] || {}).space_id];
    const sess = sessionById[m.session_id] || {};
    const item = {
      messageId: m.id, sessionId: m.session_id, spaceId: sess.space_id || (sp && sp.id) || '',
      projectId: sp ? sp.project_id : '', projectName: sp ? sp.project_name : '',
      content: String(m.content || '').slice(0, 500), createdAt: m.created_at, guestLabel: sess.guest_label || '羊毛同事',
    };
    out.pendingQuestions.push(item);
    pendingBySession[m.session_id] = (pendingBySession[m.session_id] || 0) + 1;
  });

  feedback.forEach((f) => {
    if (!f || f.status !== 'pending') return;
    const sp = spaceById[f.space_id] || {};
    out.pendingFeedback.push({
      id: f.id, spaceId: f.space_id, sessionId: f.session_id || '', projectId: sp.project_id || '',
      projectName: sp.project_name || '', content: String(f.content || '').slice(0, 500), createdAt: f.created_at,
    });
  });

  const nowT = Date.now();
  let activeVisitors = 0;
  out.sessions = sessions.map((s) => {
    const sp = spaceById[s.space_id] || {};
    const last = s.last_active_at ? Date.parse(s.last_active_at) : 0;
    const active = !!last && (nowT - last) <= OFFICE.VISITOR_ACTIVE_MIN * 60 * 1000;
    if (active && sp.status === 'published') activeVisitors++;
    return {
      id: s.id, spaceId: s.space_id, projectId: sp.project_id || '', projectName: sp.project_name || '',
      guestLabel: s.guest_label || '羊毛同事', createdAt: s.created_at, lastActiveAt: s.last_active_at || s.created_at,
      pendingCount: pendingBySession[s.id] || 0, active: active && sp.status === 'published',
      spaceStatus: sp.status || '', packageVersion: sp.current_version || 0,
    };
  });
  out.activeVisitors = activeVisitors;

  out.spaces = spaces.map((s) => {
    const sessOf = out.sessions.filter((x) => x.spaceId === s.id);
    const pq = out.pendingQuestions.filter((x) => x.spaceId === s.id);
    const pf = out.pendingFeedback.filter((x) => x.spaceId === s.id);
    const view = {
      spaceId: s.id, projectId: s.project_id, projectName: s.project_name, status: s.status,
      currentVersion: s.current_version || 0, expiresAt: s.expires_at || null, allowFeedback: s.allow_feedback !== false,
      publishedAt: s.published_at || null, revokedAt: s.revoked_at || null, updatedAt: s.updated_at || s.created_at,
      sessionsCount: sessOf.length, pendingQuestionCount: pq.length, pendingFeedbackCount: pf.length,
      hasDraft: (s.current_version || 0) > 0,
    };
    out.byProject[s.project_id] = view;
    return view;
  });
  return out;
}

/* ------------------------------------------------------------------ */
/* 事件 / 通知（去重合并）                                               */
/* ------------------------------------------------------------------ */
export function buildDesiredEvents(enrichedProjects, handoff, nowIsoStr) {
  const desired = [];
  const nowT = Date.parse(nowIsoStr);
  const agentName = agentDisplayName;
  (enrichedProjects || []).forEach((p) => {
    const roles = p.roles || {};
    const executor = agentName(roles.executor);
    const coach = agentName(roles.coach);
    const cur = (p.stepsTrack || []).find((s) => s.id === p.currentStepId) || null;
    const nextStep = cur ? ('第 ' + ((p.stepsTrack || []).indexOf(cur) + 1) + ' 步：' + cur.title) : '全部步骤已走完';
    // 1) 截止临近
    const d = dayDiffFromToday(p.nextDate, nowT);
    if (d != null && d <= OFFICE.DUE_SOON_DAYS && !p.completed && p.status !== 'ended' && p.status !== 'dropped') {
      const when = d < 0 ? ('已逾期 ' + (-d) + ' 天') : d === 0 ? '今天到期' : ('还有 ' + d + ' 天到期');
      desired.push({
        projectId: p.id, kind: 'deadline', severity: d <= 1 ? 'urgent' : 'normal',
        title: '「' + p.name + '」' + when,
        body: '项目：' + p.name + '\n截止：' + p.nextDate + '（' + when + '）\n当前步骤：' + nextStep + '\n负责人：' + executor + ' / 教练：' + coach + '\n需要你：确认是否继续跟进，并在到期前处理领取或收尾。',
        actor: roles.notifier || 'muse-2', dedupeKey: 'deadline:' + p.id + ':' + p.nextDate,
        meta: { projectId: p.id, projectName: p.name, due: p.nextDate, days: d },
      });
    }
    // 2) 卡住 / 阻塞
    (p.stepsTrack || []).forEach((s) => {
      if (s.status !== 'blocked') return;
      const logs = (p.progressLogs || []).filter((l) => l.kind === 'stuck' && l.stepId === s.id);
      const lastLog = logs.length ? logs[logs.length - 1] : null;
      const assignee = s.assignee || 'muse-1';
      desired.push({
        projectId: p.id, kind: 'blocked', severity: 'urgent',
        title: '「' + p.name + '」卡在：' + s.title,
        body: '项目：' + p.name + '\n步骤：' + s.title + '\n发生了什么：' + ((lastLog && lastLog.text) || '用户上报卡住') + (lastLog && lastLog.actorName ? '（上报人：' + lastLog.actorName + '）' : '') + '\n已指派：' + agentName(assignee) + '\n需要你：等待 ' + agentName(assignee) + ' 排查结果，或改派他人。',
        actor: 'owner', dedupeKey: 'blocked:' + p.id + ':' + s.id + ':' + ((lastLog && lastLog.id) || '0'),
        meta: { projectId: p.id, projectName: p.name, stepId: s.id, stepTitle: s.title, assignee },
      });
    });
    // 3) 周期领取提醒（每天一条，按天去重）
    const dayKey = todayCN(nowT);
    (p.reminders || []).forEach((r) => {
      if (r.kind !== 'recurring_claim') return;
      desired.push({
        projectId: p.id, kind: 'recurring', severity: 'normal',
        title: '「' + p.name + '」记得领取：' + r.title,
        body: '项目：' + p.name + '\n提醒：' + r.title + '\n说明：' + (r.note || '周期产出需按时领取') + '\n下一步：到项目页面完成今日领取并回填进度（教练：' + coach + '）。',
        actor: roles.notifier || 'muse-2', dedupeKey: 'recurring:' + p.id + ':' + dayKey,
        meta: { projectId: p.id, projectName: p.name, reminder: r.title, day: dayKey },
      });
    });
  });
  // 4) 对外交接：待本人确认的问题 / 待审核反馈
  (handoff && handoff.pendingQuestions || []).forEach((q) => {
    desired.push({
      projectId: q.projectId, kind: 'pending_question', severity: 'urgent',
      title: '羊毛同事提问待你确认（' + (q.projectName || '项目') + '）',
      body: '项目：' + (q.projectName || '') + '\n对方问题：' + q.content + '\n需要你：到「羊毛同事会客区」亲自回复，回复后对方 Agent 会看到。',
      actor: 'doubao', dedupeKey: 'question:' + q.messageId,
      meta: { projectId: q.projectId, messageId: q.messageId, sessionId: q.sessionId, spaceId: q.spaceId },
    });
  });
  (handoff && handoff.pendingFeedback || []).forEach((f) => {
    desired.push({
      projectId: f.projectId, kind: 'pending_feedback', severity: 'normal',
      title: '羊毛同事提交了实操反馈（' + (f.projectName || '项目') + '）',
      body: '项目：' + (f.projectName || '') + '\n反馈内容：' + f.content + '\n需要你：审核通过（生成交接包新版本）或驳回；不会改动原始项目记录。',
      actor: 'doubao', dedupeKey: 'feedback:' + f.id,
      meta: { projectId: f.projectId, feedbackId: f.id, spaceId: f.spaceId },
    });
  });
  return desired;
}

export function eventView(row) {
  return {
    id: row.id, projectId: row.project_id || '', kind: row.kind, severity: row.severity, title: row.title,
    body: row.body || '', actor: row.actor || 'system', status: row.status, dedupeKey: row.dedupe_key,
    meta: row.meta || {}, createdAt: row.created_at, readAt: row.read_at || null,
  };
}

export async function syncAndListEvents(env, userId, desired) {
  let existing = [];
  try {
    existing = await supa.get(env, 'office_events?owner_user_id=eq.' + enc(userId) + '&select=*&order=created_at.desc&limit=' + OFFICE.MAX_EVENTS_KEEP);
  } catch (e) {
    return { events: [], unread: 0, loaded: false };
  }
  if (!Array.isArray(existing)) existing = [];
  const have = {};
  existing.forEach((e) => { have[e.dedupe_key] = e; });
  const desiredKeys = {};
  desired.forEach((d) => { desiredKeys[d.dedupeKey] = 1; });
  let inserted = 0;
  for (const d of desired) {
    if (have[d.dedupeKey]) continue;
    try {
      const r = await supa.post(env, 'office_events', {
        owner_user_id: userId, project_id: d.projectId || null, kind: d.kind, severity: d.severity,
        title: d.title, body: d.body, actor: d.actor || 'system', dedupe_key: d.dedupeKey, status: 'unread', meta: d.meta || {},
      }, 'return=representation');
      if (Array.isArray(r) && r[0]) { existing.unshift(r[0]); have[d.dedupeKey] = r[0]; inserted++; }
    } catch (e) { /* 并发/唯一键冲突忽略 */ }
  }
  // 待处理类事件：来源已处理（作者已回复/反馈已审/阻塞已解除）→ 自动标为已读
  const AUTO_RESOLVE = { pending_question: 1, pending_feedback: 1, blocked: 1 };
  const now = nowIso();
  for (const e of existing) {
    if (e.status === 'unread' && AUTO_RESOLVE[e.kind] && !desiredKeys[e.dedupe_key]) {
      try {
        await supa.patch(env, 'office_events?id=eq.' + enc(e.id), { status: 'read', read_at: now, meta: Object.assign({}, e.meta || {}, { autoResolved: true }) });
        e.status = 'read'; e.read_at = now;
      } catch (err) { /* 忽略单条失败 */ }
    }
  }
  const nowT = Date.now();
  const recentReadCut = nowT - 48 * 3600 * 1000;
  const views = existing
    .filter((e) => e.status === 'unread' || (e.created_at && Date.parse(e.created_at) >= recentReadCut))
    .map(eventView)
    .sort((a, b) => {
      const ua = a.status === 'unread' ? 0 : 1, ub = b.status === 'unread' ? 0 : 1;
      if (ua !== ub) return ua - ub;
      const sa = a.severity === 'urgent' ? 0 : 1, sb = b.severity === 'urgent' ? 0 : 1;
      if (sa !== sb) return sa - sb;
      return String(b.createdAt).localeCompare(String(a.createdAt));
    })
    .slice(0, 60);
  const unread = existing.filter((e) => e.status === 'unread').length;
  return { events: views, unread, inserted, loaded: true };
}

/* ------------------------------------------------------------------ */
/* 鉴权：用户 token 或内部 Agent token                                  */
/* ------------------------------------------------------------------ */
export async function readBody(request) {
  const r = await readJsonBodySafe(request, OFFICE.MAX_BODY_BYTES);
  return r;
}
async function readJsonBodySafe(request, maxBytes) {
  let raw;
  try { raw = await request.text(); } catch (e) { fail(400, 'bad_body', '读取请求失败'); }
  if (String(raw || '').length > maxBytes) fail(413, 'body_too_large', '请求太大');
  let body;
  try { body = JSON.parse(raw || '{}'); } catch (e) { fail(400, 'bad_json', '请求不是合法 JSON'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'bad_body', '请求格式不正确');
  return body;
}

export function bearerToken(request) {
  const h = request.headers.get('authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : '';
}

export function agentTokenOk(env, token) {
  const want = typeof env.AGENT_TASK_TOKEN === 'string' ? env.AGENT_TASK_TOKEN.trim() : '';
  return !!(want && token && timingSafeEqualStr(token, want));
}

export async function requireUser(env, request) {
  if (!isSupaConfigured(env)) fail(503, 'store_not_configured', '服务端存储未配置');
  const user = await currentUser(env, request);
  if (!user || !user.id) fail(401, 'unauthorized', '登录已失效，请重新登录');
  return user;
}
