// POST /api/office/coach-chat —— 豆包 AI 对话教练（登录用户本人 Bearer）
// 只基于当前用户自己的项目记录 + 当前步骤做教学；不编造收益/价格/承诺/未提供的步骤；
// 不代替用户操作或核验（按钮操作才写回 stepsTrack）；最近 20 条对话保存到项目记录 coachChat（主记录，非第二事实源）。
import { json, isSupaConfigured, currentUser, callModel, enforceRate, nowIso } from '../_handoff-lib.js';
import {
  OFFICE, readProjects, enrichProject, currentStepOf, mutateProjects, normalizeCoachChat, officeError, fail, readBody, str,
} from '../_office-lib.js';
import {
  COACH, sanitizeCoachMessage, sanitizeCoachHistory, buildCoachContext, buildCoachPrompts, buildCoachUserPrompt, finalizeCoachReply,
} from '../_office-coach-lib.js';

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
    const user = await currentUser(env, request);
    if (!user || !user.id) return json({ ok: false, code: 'unauthorized', error: '登录已失效，请重新登录' }, 401);

    const body = await readBody(request);
    const projectId = str(body.projectId, 80);
    if (!projectId) fail(400, 'project_required', '缺少 projectId');
    const message = sanitizeCoachMessage(body.message);
    if (!message) fail(400, 'message_required', '请输入想问豆包的内容');
    if (message.length > COACH.MESSAGE_MAX) fail(400, 'message_too_long', '单条消息最多 ' + COACH.MESSAGE_MAX + ' 个字符');
    const history = sanitizeCoachHistory(body.history);
    const stepId = str(body.stepId, 24);

    // 基础频率限制（每用户每分钟 20 次；不记录敏感日志）
    const gate = await enforceRate(env, 'coach-chat:' + user.id, COACH.RATE_LIMIT, COACH.RATE_WINDOW_SEC);
    if (!gate.allowed) {
      return json({ ok: false, code: 'rate_limited', error: '对话太频繁，请稍后再试', retryAfter: gate.retryAfter || 60 }, 429, { 'retry-after': String(gate.retryAfter || 60) });
    }

    // 只读当前用户自己的项目记录（越权 / 不存在一律 404）
    const rawList = await readProjects(env, user.id);
    const rawIdx = rawList.findIndex((p) => p && p.id === projectId);
    if (rawIdx < 0) fail(404, 'project_not_found', '项目记录不存在（只能与自己账号下的项目对话）');
    const project = enrichProject(rawList[rawIdx]);
    const steps = project.stepsTrack || [];
    if (!steps.length) fail(400, 'no_steps', '这个项目还没有可执行的步骤，请先在项目记录里补全标准步骤');
    let step = null;
    if (stepId) {
      step = steps.find((s) => s.id === stepId) || null;
      if (!step) fail(404, 'step_not_found', '步骤不存在');
    } else {
      step = currentStepOf(steps) || steps[steps.length - 1];
    }

    const ctx = buildCoachContext(project, step);
    const system = buildCoachPrompts(ctx);
    const userPrompt = buildCoachUserPrompt(history, message);
    const llm = await callModel(env, system, userPrompt, {
      maxTokens: COACH.MODEL_MAX_TOKENS, temperature: 0.3, timeoutMs: COACH.MODEL_TIMEOUT_MS,
    });
    if (!llm.ok) {
      if (llm.error === 'model_not_configured') {
        return json({ ok: false, code: 'model_not_configured', error: '豆包教练模型未配置，暂时无法自由对话；你仍可使用下方按钮完成步骤并写回记录。' }, 503);
      }
      return json({ ok: false, code: 'model_failed', error: '豆包教练暂时没回复成功，请稍后重试；你仍可使用下方按钮完成步骤。' }, 502);
    }
    const reply = finalizeCoachReply(llm.content);
    if (!reply) {
      return json({ ok: false, code: 'model_failed', error: '豆包教练暂时没回复成功，请稍后重试；你仍可使用下方按钮完成步骤。' }, 502);
    }

    // 最近 20 条对话随项目主记录保存（只改 coachChat，不触碰 stepsTrack / progressLogs）
    const at = nowIso();
    const mkId = () => 'cc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const userMsg = { id: mkId(), role: 'user', text: message, at, stepId: step.id };
    const botMsg = { id: mkId(), role: 'assistant', text: reply, at, stepId: step.id };
    let saved = false;
    let chat = project.coachChat || [];
    try {
      const out = await mutateProjects(env, user.id, (list) => {
        const idx = list.findIndex((p) => p && p.id === projectId);
        if (idx < 0) return { saved: false, chat: project.coachChat || [] };
        const rec = list[idx];
        const merged = normalizeCoachChat((Array.isArray(rec.coachChat) ? rec.coachChat : []).concat([userMsg, botMsg]));
        rec.coachChat = merged.slice(-OFFICE.COACH_CHAT_KEEP);
        rec.updatedAt = Date.now(); // 让云端记录在 auth-gate 的 mergeProjects 里胜过旧的本地副本（重载不丢对话）
        list[idx] = rec;
        return { saved: true, chat: rec.coachChat };
      });
      saved = out.saved === true;
      chat = out.chat || chat;
    } catch (e) {
      // 保存失败不影响本次回复；前端仍可通过 history 续聊
      saved = false;
    }

    return json({
      ok: true, reply, stepId: step.id,
      remainingStep: ctx.remainingStep,
      saved,
      chat: normalizeCoachChat(chat),
      serverNow: nowIso(),
    });
  } catch (e) {
    return officeError(e);
  }
}

