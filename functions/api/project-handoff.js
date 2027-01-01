// 项目对外交接室 · 作者（登录用户）接口
// POST /api/project-handoff   Authorization: Bearer <Supabase access token>
// body: { action, ... }
// action: create_draft / generate_package / save_package / publish / revoke / update_settings / list /
//         get_sessions / get_session / reply_pending / approve_feedback / reject_feedback / generate_summary
// 所有操作都按 owner_user_id 校验归属；博主项目记录只从当前登录用户自己的 user_metadata.actnow_projects 读取。

import {
  HANDOFF, json, isSupaConfigured, supa, enc, nowIso, currentUser,
  genShareToken, genInviteSalt, genInviteCode, hashInviteCode, sha256Hex,
  scrubText, cleanBlock, cleanLine, extractProjectFacts, buildPackagePrompt, callModel, parseModelJson,
  normalizePackageContent, publicContentView, packageIsPublishable, emptyPackage,
  loadLatestPackage, savePackageVersion, spaceView, packageView, feedbackView, decorateMessages,
  generateSummaryContent, audit, readJsonBody, enforceRate, rateLimitedResponse, genShareUrlBase,
  ratePeek, rateAdd, modelConfig,
} from './_handoff-lib.js';

function fail(status, error, code) {
  return json({ ok: false, error, code: code || undefined }, status);
}

function parseExpiry(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, expiresAt: fallback === undefined ? null : fallback };
  const days = Number(raw);
  if (!isFinite(days) || days < 0 || days > HANDOFF.MAX_EXPIRY_DAYS) {
    return { ok: false, error: '有效期只能是 0（永久）到 ' + HANDOFF.MAX_EXPIRY_DAYS + ' 天' };
  }
  if (days === 0) return { ok: true, expiresAt: null };
  return { ok: true, expiresAt: new Date(Date.now() + Math.round(days * 86400 * 1000)).toISOString() };
}

async function getOwnedSpace(env, user, spaceId) {
  const id = String(spaceId || '').trim();
  if (!/^[0-9a-fA-F-]{36}$/.test(id)) return null;
  const rows = await supa.get(env, 'project_handoff_spaces?id=eq.' + enc(id) + '&owner_user_id=eq.' + enc(user.id) + '&select=*&limit=1');
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

function findOwnProject(user, projectId) {
  const meta = (user && user.user_metadata) || {};
  const list = Array.isArray(meta.actnow_projects) ? meta.actnow_projects : [];
  const id = String(projectId || '').trim();
  for (let i = 0; i < list.length; i++) {
    if (list[i] && String(list[i].id) === id) return list[i];
  }
  return null;
}

// --------------------------- actions ---------------------------
async function handleCreateDraft(env, user, body) {
  const projectId = cleanLine(body.projectId, 60);
  if (!projectId) return fail(400, '缺少项目 id');
  const project = findOwnProject(user, projectId);
  if (!project) {
    return fail(404, '没有在你已同步到云端的项目记录里找到这个项目。请在项目记录页稍等云同步完成后重试，或先点「立即备份」。', 'project_not_found');
  }
  const name = cleanLine(project.name, 80) || '未命名项目';
  const rows = await supa.get(env, 'project_handoff_spaces?owner_user_id=eq.' + enc(user.id) + '&project_id=eq.' + enc(projectId) + '&select=*&limit=1');
  let space = Array.isArray(rows) && rows[0] ? rows[0] : null;
  if (!space) {
    const inserted = await supa.post(env, 'project_handoff_spaces', [{
      owner_user_id: user.id,
      project_id: projectId,
      project_name: name,
      status: 'draft',
    }], 'return=representation');
    space = Array.isArray(inserted) ? inserted[0] : null;
    if (!space) return fail(502, '创建交接空间失败，请稍后重试');
    await audit(env, space.id, 'owner', 'draft_created', { projectId });
  } else if (space.project_name !== name) {
    const patched = await supa.patch(env, 'project_handoff_spaces?id=eq.' + enc(space.id), { project_name: name, updated_at: nowIso() });
    if (Array.isArray(patched) && patched[0]) space = patched[0];
  }
  const pkg = space.current_version > 0 ? await loadLatestPackage(env, space) : null;
  return json({
    ok: true,
    space: spaceView(space),
    package: pkg ? packageView(pkg) : null,
    project: { id: projectId, name },
    modelConfigured: modelConfig(env).configured,
  });
}

async function handleGeneratePackage(env, user, body) {
  const space = await getOwnedSpace(env, user, body.spaceId);
  if (!space) return fail(404, '交接空间不存在');
  if (space.status === 'published') return fail(409, '已发布中：请先撤销分享，再重新生成交接包（撤销后旧链接立即失效）', 'published_locked');
  const project = findOwnProject(user, space.project_id);
  if (!project) return fail(404, '原项目记录不存在或尚未同步到云端', 'project_not_found');

  const pkgLimit = await ratePeek(env, 'pkg:gen:' + user.id, 30, 3600);
  if (!pkgLimit.allowed) return json({ ok: false, code: 'rate_limited', error: '生成太频繁，请稍后再试', retryAfter: pkgLimit.retryAfter }, 429);
  await rateAdd(env, 'pkg:gen:' + user.id);

  const { facts, redactions } = extractProjectFacts(project);
  const extra = body.notes ? scrubText(cleanBlock(body.notes, 600)).text.slice(0, 500) : '';
  const prompts = buildPackagePrompt(facts, extra);
  const llm = await callModel(env, prompts.system, prompts.user, { maxTokens: 2000, temperature: 0.2 });
  if (!llm.ok) {
    const code = llm.error === 'model_not_configured' ? 'model_not_configured' : 'model_failed';
    return json({ ok: false, code, error: 'AI 生成暂时失败（' + llm.error + '），请稍后重试或手动填写交接包。', redactions }, 502);
  }
  const parsed = parseModelJson(llm.content);
  if (!parsed || typeof parsed !== 'object') {
    return json({ ok: false, code: 'model_unparsable', error: 'AI 返回内容无法解析，请稍后重试或手动填写。', redactions }, 502);
  }

  // 保留作者此前已确认的实操补充、联系方式
  const prev = await loadLatestPackage(env, space);
  const prevRaw = prev && prev.content_json ? prev.content_json : {};
  const prevPublic = publicContentView(prevRaw);
  const draftRaw = {
    summary: parsed.summary, audience: parsed.audience, prep: parsed.prep, steps: parsed.steps,
    pitfalls: parsed.pitfalls, acceptance: parsed.acceptance, faq: parsed.faq, resources: parsed.resources,
    fieldNotes: prevPublic.fieldNotes || [], contact: prevRaw.contactConfirmed ? prevPublic.contact || '' : '',
  };
  const saved = await savePackageVersion(env, space, draftRaw, prevRaw.contactConfirmed === true);
  const aiRedactions = saved.normalized.redactions;
  const merged = {};
  redactions.concat(aiRedactions).forEach((r) => { merged[r.category] = (merged[r.category] || 0) + r.count; });
  await audit(env, space.id, 'assistant', 'package_generated', { version: saved.package.version, redactionKinds: Object.keys(merged).length });
  return json({
    ok: true,
    space: spaceView(saved.space),
    package: packageView(saved.package),
    redactions: Object.keys(merged).map((category) => ({ category, count: merged[category] })),
    generatedBy: 'model',
  });
}

async function handleSavePackage(env, user, body) {
  const space = await getOwnedSpace(env, user, body.spaceId);
  if (!space) return fail(404, '交接空间不存在');
  if (space.status === 'published') return fail(409, '已发布中：请先撤销分享，再修改交接包（撤销后旧链接立即失效）', 'published_locked');
  const raw = body.content && typeof body.content === 'object' && !Array.isArray(body.content) ? body.content : null;
  if (!raw) return fail(400, '交接包内容格式不正确');
  const confirmContact = body.confirmContact === true;
  const saved = await savePackageVersion(env, space, raw, confirmContact);
  const c = saved.normalized.content;
  const isEmpty = !c.summary && !c.audience && !c.steps.length && !c.prep.length && !c.pitfalls.length && !c.acceptance.length && !c.faq.length && !c.resources.length;
  if (isEmpty) return fail(400, '交接包还是空的，至少填写项目简介或操作步骤');
  await audit(env, space.id, 'owner', 'package_saved', { version: saved.package.version, redacted: saved.normalized.redactions.length, confirmContact: !!saved.package.content.contactConfirmed });
  return json({
    ok: true,
    space: spaceView(saved.space),
    package: packageView(saved.package),
    redactions: saved.normalized.redactions,
    redacted: saved.normalized.redacted,
  });
}

async function handlePublish(env, user, body, request) {
  const space = await getOwnedSpace(env, user, body.spaceId);
  if (!space) return fail(404, '交接空间不存在');
  const pkg = await loadLatestPackage(env, space);
  if (!pkg) return fail(400, '还没有交接包，先生成或编辑一份并保存', 'package_missing');
  const content = publicContentView(pkg.content_json || {});
  const check = packageIsPublishable(content);
  if (!check.ok) return fail(400, check.reason, 'package_incomplete');

  const exp = parseExpiry(body.expiresInDays, space.expires_at || null);
  if (!exp.ok) return fail(400, exp.error);
  const allowFeedback = body.allowFeedback === undefined ? space.allow_feedback !== false : body.allowFeedback === true;

  const token = genShareToken();
  const tokenHash = await sha256Hex('handoff-token|' + token);
  const inviteCode = genInviteCode();
  const salt = genInviteSalt();
  const codeHash = await hashInviteCode(salt, inviteCode);
  const now = nowIso();
  const rotated = space.status === 'published';

  let rows;
  try {
    rows = await supa.patch(env, 'project_handoff_spaces?id=eq.' + enc(space.id), {
      status: 'published',
      share_token_hash: tokenHash,
      invite_code_hash: codeHash,
      invite_code_salt: salt,
      expires_at: exp.expiresAt,
      allow_feedback: allowFeedback,
      published_at: now,
      revoked_at: null,
      updated_at: now,
    });
  } catch (e) {
    return fail(502, '发布失败，请稍后重试');
  }
  const updated = Array.isArray(rows) && rows[0] ? rows[0] : space;
  await audit(env, space.id, 'owner', rotated ? 'republish' : 'publish', {
    version: space.current_version, expiresAt: exp.expiresAt, allowFeedback,
  });
  const base = genShareUrlBase(env, request);
  return json({
    ok: true,
    space: spaceView(updated),
    version: space.current_version,
    shareUrl: base + '/handoff.html?t=' + token,
    inviteCode,
    expiresAt: exp.expiresAt,
    allowFeedback,
    rotated,
    notice: '链接和邀请码只在这一次响应中显示，服务器只保存哈希；请立即复制保存，遗失后只能点「重置链接与邀请码」。',
  });
}

async function handleUpdateSettings(env, user, body) {
  const space = await getOwnedSpace(env, user, body.spaceId);
  if (!space) return fail(404, '交接空间不存在');
  const patch = { updated_at: nowIso() };
  if (body.expiresInDays !== undefined) {
    const exp = parseExpiry(body.expiresInDays, undefined);
    if (!exp.ok) return fail(400, exp.error);
    patch.expires_at = exp.expiresAt;
  }
  if (body.allowFeedback !== undefined) patch.allow_feedback = body.allowFeedback === true;
  const rows = await supa.patch(env, 'project_handoff_spaces?id=eq.' + enc(space.id), patch);
  const updated = Array.isArray(rows) && rows[0] ? rows[0] : space;
  await audit(env, space.id, 'owner', 'settings_updated', { expiresAt: patch.expires_at, allowFeedback: patch.allow_feedback });
  return json({ ok: true, space: spaceView(updated) });
}

async function handleRevoke(env, user, body) {
  const space = await getOwnedSpace(env, user, body.spaceId);
  if (!space) return fail(404, '交接空间不存在');
  const now = nowIso();
  // 保留 share_token_hash（只是哈希）以便旧链接命中后能明确返回「已撤销」(410)，
  // 而不是含糊的「链接无效」；邀请码哈希立即清空，无法再进入。
  const rows = await supa.patch(env, 'project_handoff_spaces?id=eq.' + enc(space.id), {
    status: 'revoked',
    invite_code_hash: null,
    invite_code_salt: null,
    revoked_at: now,
    updated_at: now,
  });
  const updated = Array.isArray(rows) && rows[0] ? rows[0] : space;
  await audit(env, space.id, 'owner', 'revoke', {});
  return json({ ok: true, space: spaceView(updated) });
}

async function handleList(env, user) {
  const spaces = await supa.get(env, 'project_handoff_spaces?owner_user_id=eq.' + enc(user.id) + '&select=*&order=updated_at.desc&limit=100');
  const list = Array.isArray(spaces) ? spaces : [];
  if (!list.length) return json({ ok: true, spaces: [] });
  const ids = list.map((s) => s.id);
  const inList = 'in.(' + ids.map(enc).join(',') + ')';
  const [sessions, feedback] = await Promise.all([
    supa.get(env, 'project_handoff_sessions?space_id=' + inList + '&select=id,space_id&limit=2000').catch(() => []),
    supa.get(env, 'project_handoff_feedback?space_id=' + inList + '&select=id,space_id,status&limit=2000').catch(() => []),
  ]);
  const sessionCount = {}, feedbackPending = {};
  (sessions || []).forEach((s) => { sessionCount[s.space_id] = (sessionCount[s.space_id] || 0) + 1; });
  (feedback || []).forEach((f) => { if (f.status === 'pending') feedbackPending[f.space_id] = (feedbackPending[f.space_id] || 0) + 1; });
  return json({
    ok: true,
    spaces: list.map((s) => Object.assign(spaceView(s), {
      sessionCount: sessionCount[s.id] || 0,
      pendingFeedback: feedbackPending[s.id] || 0,
    })),
  });
}

async function handleGetSessions(env, user, body) {
  const space = await getOwnedSpace(env, user, body.spaceId);
  if (!space) return fail(404, '交接空间不存在');
  const sessions = await supa.get(env, 'project_handoff_sessions?space_id=eq.' + enc(space.id) + '&select=*&order=last_active_at.desc&limit=100');
  const list = Array.isArray(sessions) ? sessions : [];
  let messages = [], summaries = [];
  if (list.length) {
    const inList = 'in.(' + list.map((s) => enc(s.id)).join(',') + ')';
    const [m, s] = await Promise.all([
      supa.get(env, 'project_handoff_messages?session_id=' + inList + '&select=*&order=id.asc&limit=4000').catch(() => []),
      supa.get(env, 'project_handoff_summaries?session_id=' + inList + '&select=id,session_id,content_json,created_at&order=created_at.desc&limit=300').catch(() => []),
    ]);
    messages = Array.isArray(m) ? m : [];
    summaries = Array.isArray(s) ? s : [];
  }
  const feedback = await supa.get(env, 'project_handoff_feedback?space_id=eq.' + enc(space.id) + '&select=*&order=created_at.desc&limit=100').catch(() => []);
  const bySession = {};
  messages.forEach((m) => { (bySession[m.session_id] = bySession[m.session_id] || []).push(m); });
  const summarySet = {};
  summaries.forEach((s) => { if (!summarySet[s.session_id]) summarySet[s.session_id] = { createdAt: s.created_at, content: s.content_json }; });
  const pendingQuestions = [];
  const sessionsOut = list.map((s) => {
    const msgs = decorateMessages(bySession[s.id] || []);
    const pend = msgs.filter((m) => m.pendingQuestion);
    pend.forEach((m) => pendingQuestions.push({
      sessionId: s.id, guestLabel: s.guest_label || '访客', messageId: m.id, content: m.content, createdAt: m.createdAt,
    }));
    const last = msgs.length ? msgs[msgs.length - 1] : null;
    return {
      id: s.id,
      guestLabel: s.guest_label || '访客',
      createdAt: s.created_at,
      lastActiveAt: s.last_active_at,
      messageCount: msgs.length,
      pendingCount: pend.length,
      hasSummary: !!summarySet[s.id],
      lastMessage: last ? { role: last.role, content: String(last.content || '').slice(0, 120), createdAt: last.createdAt } : null,
    };
  });
  pendingQuestions.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  return json({
    ok: true,
    space: spaceView(space),
    sessions: sessionsOut,
    pendingQuestions,
    feedback: (Array.isArray(feedback) ? feedback : []).map(feedbackView),
    pendingFeedback: (Array.isArray(feedback) ? feedback : []).filter((f) => f.status === 'pending').length,
  });
}

async function handleGetSession(env, user, body) {
  const space = await getOwnedSpace(env, user, body.spaceId);
  if (!space) return fail(404, '交接空间不存在');
  const sessionId = String(body.sessionId || '').trim();
  if (!/^[0-9a-fA-F-]{36}$/.test(sessionId)) return fail(404, '会话不存在');
  const sRows = await supa.get(env, 'project_handoff_sessions?id=eq.' + enc(sessionId) + '&space_id=eq.' + enc(space.id) + '&select=*&limit=1');
  const session = Array.isArray(sRows) ? sRows[0] : null;
  if (!session) return fail(404, '会话不存在');
  const [msgs, sums, fb] = await Promise.all([
    supa.get(env, 'project_handoff_messages?session_id=eq.' + enc(sessionId) + '&select=*&order=id.asc&limit=1000'),
    supa.get(env, 'project_handoff_summaries?session_id=eq.' + enc(sessionId) + '&select=*&order=created_at.desc&limit=1'),
    supa.get(env, 'project_handoff_feedback?space_id=eq.' + enc(space.id) + '&session_id=eq.' + enc(sessionId) + '&select=*&order=created_at.desc&limit=50').catch(() => []),
  ]);
  const summaryRow = Array.isArray(sums) && sums[0] ? sums[0] : null;
  return json({
    ok: true,
    session: { id: session.id, guestLabel: session.guest_label || '访客', createdAt: session.created_at, lastActiveAt: session.last_active_at },
    messages: decorateMessages(Array.isArray(msgs) ? msgs : []),
    summary: summaryRow ? { id: summaryRow.id, content: summaryRow.content_json, createdAt: summaryRow.created_at } : null,
    feedback: (Array.isArray(fb) ? fb : []).map(feedbackView),
  });
}

async function handleReplyPending(env, user, body) {
  const space = await getOwnedSpace(env, user, body.spaceId);
  if (!space) return fail(404, '交接空间不存在');
  const sessionId = String(body.sessionId || '').trim();
  const messageId = Number(body.messageId);
  if (!/^[0-9a-fA-F-]{36}$/.test(sessionId) || !isFinite(messageId)) return fail(400, '参数不正确');
  const content = cleanBlock(body.content, 2000);
  if (!content) return fail(400, '回复内容不能为空');
  if (content.length > HANDOFF.MSG_MAX) return fail(400, '回复内容过长（最多 ' + HANDOFF.MSG_MAX + ' 字）');

  const sRows = await supa.get(env, 'project_handoff_sessions?id=eq.' + enc(sessionId) + '&space_id=eq.' + enc(space.id) + '&select=id,space_id&limit=1');
  if (!Array.isArray(sRows) || !sRows[0]) return fail(404, '会话不存在');
  const qRows = await supa.get(env, 'project_handoff_messages?id=eq.' + enc(messageId) + '&session_id=eq.' + enc(sessionId) + '&select=*&limit=1');
  const question = Array.isArray(qRows) ? qRows[0] : null;
  if (!question) return fail(404, '要回复的问题不存在');
  if (question.role !== 'guest') return fail(400, '只能回复访客的提问');

  const inserted = await supa.post(env, 'project_handoff_messages', [{
    session_id: sessionId,
    role: 'owner',
    content,
    need_owner: false,
    meta: { replyTo: question.id },
  }], 'return=representation');
  const row = Array.isArray(inserted) ? inserted[0] : null;
  await supa.patch(env, 'project_handoff_sessions?id=eq.' + enc(sessionId), { last_active_at: nowIso() });
  await audit(env, space.id, 'owner', 'owner_reply', { sessionId, messageId: question.id });
  const decorated = row ? decorateMessages([row])[0] : null;
  return json({ ok: true, message: decorated });
}

async function handleApproveFeedback(env, user, body) {
  const space = await getOwnedSpace(env, user, body.spaceId);
  if (!space) return fail(404, '交接空间不存在');
  const feedbackId = String(body.feedbackId || '').trim();
  if (!/^[0-9a-fA-F-]{36}$/.test(feedbackId)) return fail(400, '反馈 id 不正确');
  const fbRows = await supa.get(env, 'project_handoff_feedback?id=eq.' + enc(feedbackId) + '&space_id=eq.' + enc(space.id) + '&select=*&limit=1');
  const fb = Array.isArray(fbRows) ? fbRows[0] : null;
  if (!fb) return fail(404, '反馈不存在');
  if (fb.status !== 'pending') return fail(409, '这条反馈已经审核过了', 'already_decided');

  const pkg = await loadLatestPackage(env, space);
  if (!pkg) return fail(400, '当前没有交接包，无法并入反馈');
  const raw = pkg.content_json || {};
  const base = publicContentView(raw);
  const cleanedFb = scrubText(cleanBlock(fb.content, 800)).text.slice(0, 320);
  const note = '实操补充（作者已确认）：' + cleanedFb;
  let fieldNotes = Array.isArray(base.fieldNotes) ? base.fieldNotes.slice() : [];
  if (fieldNotes.indexOf(note) < 0) {
    if (fieldNotes.length >= 30) fieldNotes = fieldNotes.slice(fieldNotes.length - 29);
    fieldNotes.push(note);
  }
  const nextRaw = Object.assign({}, base, {
    fieldNotes,
    contact: raw.contactConfirmed ? base.contact || '' : '',
  });
  const saved = await savePackageVersion(env, space, nextRaw, raw.contactConfirmed === true);
  const now = nowIso();
  const ownerNote = cleanLine(body.note, 200);
  const upd = await supa.patch(env, 'project_handoff_feedback?id=eq.' + enc(feedbackId), {
    status: 'approved',
    owner_note: ownerNote,
    package_version: saved.package.version,
    decided_at: now,
  });
  const updatedFb = Array.isArray(upd) && upd[0] ? upd[0] : Object.assign({}, fb, { status: 'approved' });
  await audit(env, space.id, 'owner', 'feedback_approved', { feedbackId, version: saved.package.version });
  return json({
    ok: true,
    feedback: feedbackView(updatedFb),
    space: spaceView(saved.space),
    package: packageView(saved.package),
    version: saved.package.version,
  });
}

async function handleRejectFeedback(env, user, body) {
  const space = await getOwnedSpace(env, user, body.spaceId);
  if (!space) return fail(404, '交接空间不存在');
  const feedbackId = String(body.feedbackId || '').trim();
  if (!/^[0-9a-fA-F-]{36}$/.test(feedbackId)) return fail(400, '反馈 id 不正确');
  const fbRows = await supa.get(env, 'project_handoff_feedback?id=eq.' + enc(feedbackId) + '&space_id=eq.' + enc(space.id) + '&select=*&limit=1');
  const fb = Array.isArray(fbRows) ? fbRows[0] : null;
  if (!fb) return fail(404, '反馈不存在');
  if (fb.status !== 'pending') return fail(409, '这条反馈已经审核过了', 'already_decided');
  const now = nowIso();
  const upd = await supa.patch(env, 'project_handoff_feedback?id=eq.' + enc(feedbackId), {
    status: 'rejected', owner_note: cleanLine(body.note, 200), decided_at: now,
  });
  await audit(env, space.id, 'owner', 'feedback_rejected', { feedbackId });
  return json({ ok: true, feedback: feedbackView(Array.isArray(upd) && upd[0] ? upd[0] : fb) });
}

async function handleGenerateSummary(env, user, body) {
  const space = await getOwnedSpace(env, user, body.spaceId);
  if (!space) return fail(404, '交接空间不存在');
  const sessionId = String(body.sessionId || '').trim();
  if (!/^[0-9a-fA-F-]{36}$/.test(sessionId)) return fail(400, '会话 id 不正确');
  const sRows = await supa.get(env, 'project_handoff_sessions?id=eq.' + enc(sessionId) + '&space_id=eq.' + enc(space.id) + '&select=*&limit=1');
  const session = Array.isArray(sRows) ? sRows[0] : null;
  if (!session) return fail(404, '会话不存在');
  const rl = await enforceRate(env, 'summary:owner:' + sessionId, 10, 600);
  if (!rl.allowed) return rateLimitedResponse(rl);

  const [msgs, pkg, fb] = await Promise.all([
    supa.get(env, 'project_handoff_messages?session_id=eq.' + enc(sessionId) + '&select=*&order=id.asc&limit=1000'),
    loadLatestPackage(env, space),
    supa.get(env, 'project_handoff_feedback?space_id=eq.' + enc(space.id) + '&session_id=eq.' + enc(sessionId) + '&select=*&order=created_at.asc&limit=50').catch(() => []),
  ]);
  const content = await generateSummaryContent(env, publicContentView(pkg ? pkg.content_json : {}), Array.isArray(msgs) ? msgs : [], Array.isArray(fb) ? fb : []);
  const inserted = await supa.post(env, 'project_handoff_summaries', [{ session_id: sessionId, content_json: content, status: 'final' }], 'return=representation');
  const row = Array.isArray(inserted) ? inserted[0] : null;
  await audit(env, space.id, 'owner', 'summary_generated', { sessionId, generatedBy: content.generatedBy });
  return json({ ok: true, summary: { id: row && row.id, content, createdAt: row && row.created_at } });
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: { allow: 'POST, OPTIONS' } });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!isSupaConfigured(env)) return json({ ok: false, error: '服务端尚未配置 Supabase 环境变量' }, 503);
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const body = parsed.body;
  const action = String(body.action || '').trim();

  try {
    const user = await currentUser(env, request);
    if (!user) return json({ ok: false, error: '未登录或登录已过期，请重新登录', code: 'unauthorized' }, 401);

    switch (action) {
      case 'create_draft': return await handleCreateDraft(env, user, body);
      case 'generate_package': return await handleGeneratePackage(env, user, body);
      case 'save_package': return await handleSavePackage(env, user, body);
      case 'publish': return await handlePublish(env, user, body, request);
      case 'revoke': return await handleRevoke(env, user, body);
      case 'update_settings': return await handleUpdateSettings(env, user, body);
      case 'list': return await handleList(env, user);
      case 'get_sessions': return await handleGetSessions(env, user, body);
      case 'get_session': return await handleGetSession(env, user, body);
      case 'reply_pending': return await handleReplyPending(env, user, body);
      case 'approve_feedback': return await handleApproveFeedback(env, user, body);
      case 'reject_feedback': return await handleRejectFeedback(env, user, body);
      case 'generate_summary': return await handleGenerateSummary(env, user, body);
      default: return json({ ok: false, error: '未知操作' }, 400);
    }
  } catch (e) {
    console.error('[project-handoff]', action, (e && e.message) || e);
    return json({ ok: false, error: '服务暂时不可用，请稍后重试', code: 'server_error' }, 502);
  }
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return onRequestOptions();
  if (request.method !== 'POST') return json({ ok: false, error: '只支持 POST' }, 405);
  return onRequestPost(context);
}
