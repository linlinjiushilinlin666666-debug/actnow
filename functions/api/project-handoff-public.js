// 项目对外交接室 · 公开交接包读取（游客页 / 外部 Agent 用）
// GET /api/project-handoff-public?token=<分享 token>&inviteCode=<邀请码>
// 必须同时满足：token 命中某个 space、status=published、未过期、邀请码正确。
// 已撤销 → 410 revoked；已过期 → 410 expired；token 无效 → 404 invalid_link；邀请码错误 → 403 invalid_invite（带限流）。
// 只返回白名单字段（publicContentView），绝不返回 owner_user_id、哈希、其他项目或原始项目记录。

import {
  HANDOFF, json, CORS_HEADERS, corsJson, corsPreflight, isSupaConfigured, enc, ipHash, resolvePublishedSpace, verifyInvite,
  ratePeek, rateAdd, loadLatestPackage, publicContentView,
} from './_handoff-lib.js';

function fail(status, code, error, extra, headers) {
  return json(Object.assign({ ok: false, code, error }, extra || {}), status, Object.assign({}, CORS_HEADERS, headers || {}));
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!isSupaConfigured(env)) return fail(503, 'service_unavailable', '服务尚未配置完成');
  let url;
  try { url = new URL(request.url); } catch (e) { return fail(400, 'bad_request', '请求地址不正确'); }
  const token = String(url.searchParams.get('token') || '').trim();
  const inviteCode = String(url.searchParams.get('inviteCode') || url.searchParams.get('code') || '').trim();

  try {
    const ip = await ipHash(env, request);
    const gate = await ratePeek(env, 'pub:req:' + ip, 120, 60);
    if (!gate.allowed) return fail(429, 'rate_limited', '请求太频繁，请稍后再试', { retryAfter: gate.retryAfter }, { 'retry-after': String(gate.retryAfter || 60) });
    await rateAdd(env, 'pub:req:' + ip);

    const resolved = await resolvePublishedSpace(env, token);
    if (!resolved.ok) return fail(resolved.status, resolved.code, resolved.error);
    const space = resolved.space;
    const inv = await verifyInvite(env, space, inviteCode, ip);
    if (!inv.ok) {
      return fail(inv.status || 403, inv.code, inv.error,
        inv.retryAfter ? { retryAfter: inv.retryAfter } : null,
        inv.retryAfter ? { 'retry-after': String(inv.retryAfter) } : null);
    }

    const pkg = await loadLatestPackage(env, space);
    if (!pkg) return fail(404, 'package_not_ready', '交接资料还没准备好，请稍后再试');
    const content = publicContentView(pkg.content_json || {});

    return corsJson({
      ok: true,
      project: { name: space.project_name || '' },
      package: {
        version: pkg.version,
        updatedAt: pkg.created_at || null,
        content,
      },
      expiresAt: space.expires_at || null,
      allowFeedback: space.allow_feedback !== false,
      notice: '回答仅基于对方公开提供的项目交接资料',
      handoff: {
        title: '项目交接室',
        assistantName: '交接助手',
      },
    });
  } catch (e) {
    console.error('[project-handoff-public]', (e && e.message) || e);
    return fail(502, 'server_error', '服务暂时不可用，请稍后重试');
  }
}

export async function onRequest(context) {
  const { request } = context;
  if (request.method === 'OPTIONS') return corsPreflight();
  if (request.method === 'GET') return onRequestGet(context);
  return corsJson({ ok: false, code: 'method_not_allowed', error: '只支持 GET' }, 405);
}
