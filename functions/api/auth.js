// 账号登录同步：邮箱+密码（Supabase Auth，密码只存哈希）+ 项目记录云端同步。
// 项目数据存账号 user_metadata.actnow_projects，无需新建表；私有数据只经本接口按登录态读写，不进公开页面。
// env 未配置时 503，不敞开放行。service role key 只在服务端使用，永不下发前端。

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

function supa(env) {
  const url = env && typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim().replace(/\/+$/, "") : "";
  const key = env && typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  return url && key ? { url, key } : null;
}

async function supaFetch(s, path, opts) {
  const o = opts || {};
  const headers = Object.assign({ apikey: s.key, "content-type": "application/json" }, o.headers || {});
  const r = await fetch(s.url + path, { method: o.method || "GET", headers, body: o.body ? JSON.stringify(o.body) : undefined });
  let data = null;
  try { data = await r.json(); } catch (e) { /* 非 JSON 响应按空处理 */ }
  return { status: r.status, data };
}

function bearer(request) {
  const h = request.headers.get("authorization") || "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : "";
}

async function currentUser(s, request) {
  const token = bearer(request);
  if (!token) return null;
  const r = await supaFetch(s, "/auth/v1/user", { headers: { authorization: "Bearer " + token } });
  if (r.status !== 200 || !r.data || !r.data.id) return null;
  return r.data;
}

function sessionOut(data) {
  return {
    ok: true,
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: data.expires_at || null,
    email: data.user && data.user.email ? data.user.email : ""
  };
}

async function signIn(s, email, password) {
  return supaFetch(s, "/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const s = supa(env);
  if (!s) return json({ ok: false, error: "账号服务待接入（服务端未配置）" }, 503);

  let body = {};
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: "请求格式不正确" }, 400); }
  const action = String(body.action || "");

  try {
    if (action === "register" || action === "login") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ ok: false, error: "邮箱格式不正确" }, 400);
      if (password.length < 6) return json({ ok: false, error: "密码至少 6 位" }, 400);

      if (action === "register") {
        const created = await supaFetch(s, "/auth/v1/admin/users", {
          method: "POST",
          headers: { authorization: "Bearer " + s.key },
          body: { email, password, email_confirm: true, user_metadata: { actnow_projects: [], actnow_projects_updated_at: 0 } }
        });
        if (created.status >= 400) {
          const msg = (created.data && (created.data.msg || created.data.message || created.data.error_description)) || "";
          if (/already|exists|registered/i.test(msg)) return json({ ok: false, error: "这个邮箱已注册，请直接登录" }, 409);
          return json({ ok: false, error: "注册失败：" + (msg || created.status) }, 400);
        }
      }
      const signed = await signIn(s, email, password);
      if (signed.status !== 200 || !signed.data || !signed.data.access_token) {
        return json({ ok: false, error: action === "login" ? "邮箱或密码不对" : "注册成功但自动登录失败，请手动登录" }, 401);
      }
      return json(sessionOut(signed.data));
    }

    if (action === "refresh") {
      const refreshToken = String(body.refreshToken || "");
      if (!refreshToken) return json({ ok: false, error: "缺少刷新令牌" }, 400);
      const r = await supaFetch(s, "/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: refreshToken } });
      if (r.status !== 200 || !r.data || !r.data.access_token) return json({ ok: false, error: "登录已过期，请重新登录" }, 401);
      return json(sessionOut(r.data));
    }

    if (action === "me" || action === "projects-get" || action === "projects-save") {
      const user = await currentUser(s, request);
      if (!user) return json({ ok: false, error: "未登录或登录已过期" }, 401);
      const meta = user.user_metadata || {};

      if (action === "me") return json({ ok: true, email: user.email || "" });

      if (action === "projects-get") {
        return json({
          ok: true,
          email: user.email || "",
          projects: Array.isArray(meta.actnow_projects) ? meta.actnow_projects : [],
          updatedAt: typeof meta.actnow_projects_updated_at === "number" ? meta.actnow_projects_updated_at : 0
        });
      }

      // projects-save
      const projects = Array.isArray(body.projects) ? body.projects : null;
      if (!projects) return json({ ok: false, error: "项目数据格式不正确" }, 400);
      if (JSON.stringify(projects).length > 900000) return json({ ok: false, error: "项目数据过大，云端同步上限约 900KB" }, 413);
      const updatedAt = typeof body.updatedAt === "number" && isFinite(body.updatedAt) ? body.updatedAt : Date.now();
      const mergedMeta = Object.assign({}, meta, { actnow_projects: projects, actnow_projects_updated_at: updatedAt });
      const saved = await supaFetch(s, "/auth/v1/admin/users/" + encodeURIComponent(user.id), {
        method: "PUT",
        headers: { authorization: "Bearer " + s.key },
        body: { user_metadata: mergedMeta }
      });
      if (saved.status >= 400) {
        const msg = (saved.data && (saved.data.msg || saved.data.message)) || saved.status;
        return json({ ok: false, error: "云端保存失败：" + msg }, 502);
      }
      return json({ ok: true, updatedAt, count: projects.length });
    }

    return json({ ok: false, error: "未知操作" }, 400);
  } catch (e) {
    return json({ ok: false, error: "账号服务暂时不可用，请稍后重试" }, 502);
  }
}
