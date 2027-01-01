// 项目对外交接室 · 访客 / 对方 Agent 接口
// POST /api/project-handoff-chat  （CORS 开放给外部 Agent 服务端调用；鉴权只用 token + inviteCode，不依赖 Cookie）
// body: { token, inviteCode, sessionId?, message?, action?, guestLabel? }
//   action = message（默认）: 提问；返回 { ok, sessionId, reply, needOwner, messageId, guestMessageId }
//   action = poll   : 轮询会话新消息 / 总结 / 反馈状态（需要 sessionId, after?）
//   action = summary: 生成结构化双方总结（需要 sessionId）
//   action = feedback: 提交实操反馈（需要 sessionId 或自动新建；content）
// 安全：token + 邀请码只对应一个 space；sessionId 必须属于该 space；所有输出经过清洗，不返回 token/哈希/owner id。

import {
  HANDOFF, corsJson, corsPreflight, isSupaConfigured, supa, enc, nowIso,
  ipHash, resolvePublishedSpace, verifyInvite, ratePeek, rateAdd, enforceRate, audit,
  loadLatestPackage, publicContentView, buildChatSystemPrompt, buildChatUserPrompt, callModel, parseModelJson,
  policyPrecheck, answerHasHardLeak, scrubText, cleanBlock, cleanLine, generateSummaryContent,
  decorateMessages, feedbackView,
} from './_handoff-lib.js';

const ASSIST_FALLBACK = '交接助手这会儿没能确认答案，已经把你的问题记下来转给项目作者本人，作者回复后会显示在这里。';

function corsLimited(peek) {
  return new Response(JSON.stringify({ ok: false, code: 'rate_limited', error: '操作太频繁，请稍后再试', retryAfter: peek.retryAfter || 60 }), {
    status: 429,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
      'retry-after': String(peek.retryAfter || 60),
    },
  });
}

function corsFail(status, code, error, extra) {
  return corsJson(Object.assign({ ok: false, code, error }, extra || {}), status);
}

function guestLabelOf(body) {
  const given = cleanLine(body && body.guestLabel, HANDOFF.GUEST_LABEL_MAX);
  if (given) return given;
  const buf = new Uint8Array(2);
  crypto.getRandomValues(buf);
  const code = Array.from(buf).map((b) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');
  return '访客-' + code;
}

// 校验 token + 邀请码；返回 { space, ip } 或 { error: Response }
async function authorizeGuest(env, request, body) {
  const ip = await ipHash(env, request);
  const resolved = await resolvePublishedSpace(env, body.token);
  if (!resolved.ok) return { error: corsFail(resolved.status, resolved.code, resolved.error) };
  const inv = await verifyInvite(env, resolved.space, body.inviteCode, ip);
  if (!inv.ok) {
    const headers = inv.retryAfter ? { 'retry-after': String(inv.retryAfter) } : null;
    const res = corsJson({ ok: false, code: inv.code, error: inv.error, retryAfter: inv.retryAfter || undefined }, inv.status || 403);
    if (headers) { const h = new Headers(res.headers); h.set('retry-after', headers['retry-after']); return { error: new Response(res.body, { status: res.status, headers: h }) }; }
    return { error: res };
  }
  return { space: resolved.space, ip };
}

async function findSession(env, space, sessionId) {
  const id = String(sessionId || '').trim();
  if (!/^[0-9a-fA-F-]{36}$/.test(id)) return null;
  const rows = await supa.get(env, 'project_handoff_sessions?id=eq.' + enc(id) + '&space_id=eq.' + enc(space.id) + '&select=*&limit=1');
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

async function readPkg(env, space) {
  const pkg = await loadLatestPackage(env, space);
  if (!pkg) return null;
  return { row: pkg, version: pkg.version, content: publicContentView(pkg.content_json || {}) };
}

async function handleMessage(env, request, body, space, ip) {
  const message = cleanBlock(body.message, 4000);
  if (!message) return corsFail(400, 'message_required', '请输入问题内容');
  if (message.length > HANDOFF.MSG_MAX) return corsFail(400, 'message_too_long', '问题太长了（最多 ' + HANDOFF.MSG_MAX + ' 字）');

  const pkg = await readPkg(env, space);
  if (!pkg) return corsFail(409, 'package_not_ready', '这份交接资料还没准备好，请稍后再试');

  let session = null;
  if (body.sessionId) {
    session = await findSession(env, space, body.sessionId);
    if (!session) return corsFail(404, 'invalid_session', '会话不存在或不属于这个项目');
  }

  // 限流
  const ipMin = await enforceRate(env, 'chat:msg:ip:' + ip, HANDOFF.MSG_PER_MIN_PER_IP, 60);
  if (!ipMin.allowed) return corsLimited(ipMin);
  if (session) {
    const sMin = await enforceRate(env, 'chat:msg:s:' + session.id, HANDOFF.MSG_PER_MIN_PER_SESSION, 60);
    if (!sMin.allowed) return corsLimited(sMin);
    const count = await supa.get(env, 'project_handoff_messages?session_id=eq.' + enc(session.id) + '&role=eq.guest&select=id&limit=' + (HANDOFF.MAX_GUEST_MESSAGES_PER_SESSION + 1));
    if (Array.isArray(count) && count.length >= HANDOFF.MAX_GUEST_MESSAGES_PER_SESSION) {
      return corsFail(429, 'session_limit', '本会话的提问次数已达上限（' + HANDOFF.MAX_GUEST_MESSAGES_PER_SESSION + ' 条），可以继续查看资料与总结；如需继续提问请联系作者重新发起会话');
    }
  } else {
    const perIp = await enforceRate(env, 'chat:new:ip:' + ip, 20, 3600);
    if (!perIp.allowed) return corsLimited(perIp);
    const perDay = await enforceRate(env, 'chat:new:ipday:' + ip, 40, 86400);
    if (!perDay.allowed) return corsLimited(perDay);
    const inserted = await supa.post(env, 'project_handoff_sessions', [{
      space_id: space.id, guest_label: guestLabelOf(body), ip_hash: ip,
    }], 'return=representation');
    session = Array.isArray(inserted) ? inserted[0] : null;
    if (!session) return corsFail(502, 'session_create_failed', '创建会话失败，请稍后重试');
    await audit(env, space.id, 'guest', 'session_started', { sessionId: session.id });
  }

  // 1) 先落访客消息
  const gIns = await supa.post(env, 'project_handoff_messages', [{
    session_id: session.id, role: 'guest', content: message, need_owner: false, meta: {},
  }], 'return=representation');
  const guestRow = Array.isArray(gIns) ? gIns[0] : null;
  const guestId = guestRow ? guestRow.id : null;

  // 2) 确定性预检（明显套取隐私 / 注入 / 越界），命中就不调用模型
  let pending = false, reason = '', reply = '', generatedBy = 'rules';
  const pre = policyPrecheck(message);
  if (pre) {
    pending = true; reason = pre;
    reply = '这个问题涉及到交接资料之外的信息，我需要向项目作者本人确认后再回复你。';
  } else {
    // 历史上下文：最近 8 条（不含刚插入的这条）
    let histRows = [];
    try {
      histRows = await supa.get(env, 'project_handoff_messages?session_id=eq.' + enc(session.id) +
        '&select=role,content,meta,id&order=id.desc&limit=9');
    } catch (e) { histRows = []; }
    const history = (Array.isArray(histRows) ? histRows : []).filter((m) => guestId == null || m.id !== guestId).slice(0, 8).reverse();
    const llm = await callModel(env, buildChatSystemPrompt(pkg.content), buildChatUserPrompt(history, message), { maxTokens: 700, temperature: 0.15 });
    const parsed = llm.ok ? parseModelJson(llm.content) : null;
    if (!llm.ok || !parsed || typeof parsed !== 'object') {
      pending = true; reason = 'assistant_unavailable';
      reply = ASSIST_FALLBACK;
    } else {
      const rawAns = cleanBlock(parsed.answer, 1600);
      const leaked = answerHasHardLeak(rawAns); // 必须在清洗之前判断，否则检测不到原始泄露
      const ans = scrubText(rawAns).text.slice(0, 1000);
      if (leaked) {
        pending = true; reason = 'output_guard';
        reply = '这个问题需要向项目作者本人确认后再回复你。';
      } else if (parsed.needOwner === true) {
        pending = true; reason = cleanLine(parsed.reason, 30) || '需本人确认';
        reply = ans || '这个问题需要向项目作者本人确认后再回复你。';
      } else if (!ans) {
        pending = true; reason = 'empty_answer';
        reply = '这个问题需要向项目作者本人确认后再回复你。';
      } else {
        reply = ans; generatedBy = 'model';
      }
    }
  }

  // 3) 落库：待本人确认 → 访客消息标记 need_owner
  if (pending && guestId != null) {
    try { await supa.patch(env, 'project_handoff_messages?id=eq.' + enc(guestId), { need_owner: true }); } catch (e) { /* ignore */ }
  }
  const aIns = await supa.post(env, 'project_handoff_messages', [{
    session_id: session.id, role: 'owner_agent', content: reply, need_owner: false,
    meta: { pendingOwner: pending, reason: pending ? reason : '', generatedBy },
  }], 'return=representation');
  const assistantRow = Array.isArray(aIns) ? aIns[0] : null;
  await supa.patch(env, 'project_handoff_sessions?id=eq.' + enc(session.id), { last_active_at: nowIso() });

  await audit(env, space.id, pending ? 'system' : 'assistant', pending ? 'question_flagged' : 'question_answered', {
    sessionId: session.id, pending, reason: pending ? reason : undefined, generatedBy,
  });

  return corsJson({
    ok: true,
    sessionId: session.id,
    guestMessageId: guestId,
    messageId: assistantRow ? assistantRow.id : null,
    reply,
    needOwner: pending,
    // 回答必须带当前公开交接包版本（外部 Agent 据此判断是否需要刷新资料）
    packageVersion: pkg ? pkg.version : 0,
  });
}

async function handlePoll(env, body, space) {
  const session = await findSession(env, space, body.sessionId);
  if (!session) return corsFail(404, 'invalid_session', '会话不存在或不属于这个项目');
  const rl = await enforceRate(env, 'chat:poll:s:' + session.id, 150, 60);
  if (!rl.allowed) return corsLimited(rl);
  const after = Number(body.after);
  const pkg = await readPkg(env, space);
  let msgs;
  if (isFinite(after) && after > 0) {
    msgs = await supa.get(env, 'project_handoff_messages?session_id=eq.' + enc(session.id) + '&id=gt.' + enc(Math.floor(after)) + '&select=*&order=id.asc&limit=100');
  } else {
    msgs = await supa.get(env, 'project_handoff_messages?session_id=eq.' + enc(session.id) + '&select=*&order=id.desc&limit=60');
    msgs = (Array.isArray(msgs) ? msgs : []).reverse();
  }
  const [sums, fb] = await Promise.all([
    supa.get(env, 'project_handoff_summaries?session_id=eq.' + enc(session.id) + '&select=*&order=created_at.desc&limit=1').catch(() => []),
    supa.get(env, 'project_handoff_feedback?space_id=eq.' + enc(space.id) + '&session_id=eq.' + enc(session.id) + '&select=*&order=created_at.desc&limit=20').catch(() => []),
  ]);
  const summaryRow = Array.isArray(sums) && sums[0] ? sums[0] : null;
  const decorated = decorateMessages(Array.isArray(msgs) ? msgs : []);
  return corsJson({
    ok: true,
    sessionId: session.id,
    packageVersion: pkg ? pkg.version : 0,
    messages: decorated.map((m) => ({
      id: m.id, role: m.role, content: m.content, needOwner: m.needOwner, pendingQuestion: m.pendingQuestion,
      pendingOwnerReply: m.pendingOwnerReply, replyTo: m.replyTo, createdAt: m.createdAt,
    })),
    summary: summaryRow ? { content: summaryRow.content_json, createdAt: summaryRow.created_at } : null,
    feedback: (Array.isArray(fb) ? fb : []).map(feedbackView),
  });
}

async function handleSummary(env, body, space) {
  const session = await findSession(env, space, body.sessionId);
  if (!session) return corsFail(404, 'invalid_session', '会话不存在或不属于这个项目');
  const rl = await enforceRate(env, 'chat:summary:s:' + session.id, 4, 600);
  if (!rl.allowed) return corsLimited(rl);
  const pkg = await readPkg(env, space);
  if (!pkg) return corsFail(409, 'package_not_ready', '这份交接资料还没准备好');
  const [msgs, fb] = await Promise.all([
    supa.get(env, 'project_handoff_messages?session_id=eq.' + enc(session.id) + '&select=*&order=id.asc&limit=1000'),
    supa.get(env, 'project_handoff_feedback?space_id=eq.' + enc(space.id) + '&session_id=eq.' + enc(session.id) + '&select=*&order=created_at.asc&limit=50').catch(() => []),
  ]);
  if (!Array.isArray(msgs) || !msgs.length) return corsFail(400, 'empty_session', '还没有对话，暂时没有可以总结的内容');
  const content = await generateSummaryContent(env, pkg.content, msgs, Array.isArray(fb) ? fb : []);
  const inserted = await supa.post(env, 'project_handoff_summaries', [{ session_id: session.id, content_json: content, status: 'final' }], 'return=representation');
  const row = Array.isArray(inserted) ? inserted[0] : null;
  await audit(env, space.id, 'guest', 'summary_generated', { sessionId: session.id, generatedBy: content.generatedBy });
  return corsJson({ ok: true, sessionId: session.id, summary: { id: row && row.id, content, createdAt: row && row.created_at }, packageVersion: pkg.version });
}

async function handleFeedback(env, body, space, ip) {
  if (space.allow_feedback === false) return corsFail(403, 'feedback_closed', '作者已关闭这个项目的实操反馈');
  const content = cleanBlock(body.content, 2000);
  if (!content) return corsFail(400, 'feedback_required', '请填写实操反馈内容');
  if (content.length > HANDOFF.FEEDBACK_MAX) return corsFail(400, 'feedback_too_long', '反馈内容太长了（最多 ' + HANDOFF.FEEDBACK_MAX + ' 字）');

  let session = null;
  if (body.sessionId) {
    session = await findSession(env, space, body.sessionId);
    if (!session) return corsFail(404, 'invalid_session', '会话不存在或不属于这个项目');
  } else {
    const perIp = await enforceRate(env, 'chat:new:ip:' + ip, 20, 3600);
    if (!perIp.allowed) return corsLimited(perIp);
    const ins = await supa.post(env, 'project_handoff_sessions', [{ space_id: space.id, guest_label: guestLabelOf(body), ip_hash: ip }], 'return=representation');
    session = Array.isArray(ins) ? ins[0] : null;
    if (!session) return corsFail(502, 'session_create_failed', '创建会话失败，请稍后重试');
  }
  const rlIp = await enforceRate(env, 'chat:fb:ip:' + ip, 10, 86400);
  if (!rlIp.allowed) return corsLimited(rlIp);
  const existing = await supa.get(env, 'project_handoff_feedback?space_id=eq.' + enc(space.id) + '&session_id=eq.' + enc(session.id) + '&select=id&limit=6');
  if (Array.isArray(existing) && existing.length >= 5) return corsFail(429, 'feedback_limit', '本会话提交的反馈已达上限');

  const ins = await supa.post(env, 'project_handoff_feedback', [{
    space_id: space.id, session_id: session.id, content, status: 'pending',
  }], 'return=representation');
  const row = Array.isArray(ins) ? ins[0] : null;
  await supa.patch(env, 'project_handoff_sessions?id=eq.' + enc(session.id), { last_active_at: nowIso() });
  await audit(env, space.id, 'guest', 'feedback_submitted', { feedbackId: row && row.id, sessionId: session.id });
  return corsJson({
    ok: true, sessionId: session.id,
    feedback: row ? { id: row.id, status: row.status, content: row.content, createdAt: row.created_at } : null,
    message: '反馈已提交。作者确认后才会并入交接资料的下一版，不会自动修改作者的原始项目记录。',
  });
}

export async function onRequestOptions() {
  return corsPreflight();
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!isSupaConfigured(env)) return corsFail(503, 'service_unavailable', '服务尚未配置完成');
  let raw;
  try { raw = await request.text(); } catch (e) { return corsFail(400, 'bad_request', '读取请求失败'); }
  if (raw.length > 32 * 1024) return corsFail(413, 'body_too_large', '请求太大');
  let body;
  try { body = JSON.parse(raw || '{}'); } catch (e) { return corsFail(400, 'bad_json', '请求不是合法 JSON'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return corsFail(400, 'bad_request', '请求格式不正确');
  const action = String(body.action || 'message').trim() || 'message';

  try {
    const ip = await ipHash(env, request);
    const gate = await ratePeek(env, 'chat:req:' + ip, 160, 60);
    if (!gate.allowed) return corsLimited(gate);
    await rateAdd(env, 'chat:req:' + ip);

    const auth = await authorizeGuest(env, request, body);
    if (auth.error) return auth.error;
    const space = auth.space;

    if (action === 'message') return await handleMessage(env, request, body, space, auth.ip);
    if (action === 'poll') return await handlePoll(env, body, space);
    if (action === 'summary') return await handleSummary(env, body, space);
    if (action === 'feedback') return await handleFeedback(env, body, space, auth.ip);
    return corsFail(400, 'unknown_action', '未知操作，action 只支持 message / poll / summary / feedback');
  } catch (e) {
    console.error('[project-handoff-chat]', action, (e && e.message) || e);
    return corsFail(502, 'server_error', '服务暂时不可用，请稍后重试');
  }
}

export async function onRequest(context) {
  const { request } = context;
  if (request.method === 'OPTIONS') return onRequestOptions();
  if (request.method !== 'POST') return corsFail(405, 'method_not_allowed', '只支持 POST');
  return onRequestPost(context);
}
