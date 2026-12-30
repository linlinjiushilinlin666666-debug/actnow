// 项目记录 · 自动云备份
// POST /api/projects-backup
//   { action: "save", id: "AN-XXXX-...", projects: [...] }  → 整份覆盖保存（云端保留最新一份 + 历史行）
//   { action: "get",  id: "AN-XXXX-..." }                   → 拉取该备份码最新一份快照
// 存储：Supabase PostgREST → alpha_radar.snapshot_runs（现有 append-only 表，detail jsonb 存整份快照）
// 复用现有表，不需要新建表或跑 DDL；该 schema 仅 service_role 可读写，密钥只在服务端环境变量里。
// 备份码由浏览器随机生成（80 bit），服务端不提供列表接口，不知道备份码就取不到对应记录。

const SCHEMA = "alpha_radar";
const TARGET_PREFIX = "projects-backup-v1-";
const ID_RE = /^AN(?:-[0-9A-F]{4}){5}$/;
const MAX_PROJECTS = 500;
const MAX_BODY_BYTES = 320 * 1024;
const SITE_URL = "https://actnow-cwi.pages.dev/#projects";

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

function supaConfigured(env) {
  return !!(env && typeof env.SUPABASE_URL === "string" && env.SUPABASE_URL.trim() &&
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" && env.SUPABASE_SERVICE_ROLE_KEY.trim());
}

async function supaFetch(env, fetchImpl, method, path, body, prefer) {
  const base = String(env.SUPABASE_URL).trim().replace(/\/+$/, "");
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY).trim();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  let res;
  try {
    res = await fetchImpl(base + "/rest/v1/" + path, {
      method,
      headers: {
        apikey: key,
        Authorization: "Bearer " + key,
        "Accept-Profile": SCHEMA,
        "Content-Profile": SCHEMA,
        "Content-Type": "application/json",
        accept: "application/json",
        ...(prefer ? { Prefer: prefer } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: ctrl.signal
    });
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text().catch(() => "");
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
  if (!res.ok) {
    let code = data && (data.code || (data.error && data.error.code));
    const err = new Error("supabase-http-" + res.status + (code ? ":" + code : ""));
    err.status = res.status;
    err.pgCode = code ? String(code) : null;
    throw err;
  }
  return data;
}

function normalizeId(raw) {
  return String(raw == null ? "" : raw).trim().toUpperCase();
}

function readProjects(raw) {
  if (!Array.isArray(raw)) return { error: "projects 必须是数组" };
  if (raw.length > MAX_PROJECTS) return { error: "项目数量超过上限（" + MAX_PROJECTS + "）" };
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    if (!p || typeof p !== "object" || Array.isArray(p)) return { error: "第 " + (i + 1) + " 条项目格式不正确" };
    if (typeof p.name !== "string" || !p.name.trim()) return { error: "第 " + (i + 1) + " 条项目缺少名称" };
    out.push(p);
  }
  return { projects: out };
}

async function handleSave(env, fetchImpl, id, rawProjects) {
  const checked = readProjects(rawProjects);
  if (checked.error) return json({ ok: false, error: checked.error }, 400);
  const projects = checked.projects;
  const now = new Date().toISOString();
  const payload = {
    v: 1,
    app: "ActNow",
    type: "projects-backup",
    savedAt: now,
    count: projects.length,
    projects
  };
  if (JSON.stringify(payload).length > MAX_BODY_BYTES) {
    return json({ ok: false, error: "项目记录太大，超过云备份单份 320KB 上限；请导出 JSON 本地保存。" }, 413);
  }
  await supaFetch(env, fetchImpl, "POST", "snapshot_runs", [{
    target_id: TARGET_PREFIX + id,
    url: SITE_URL,
    kind: "json",
    status: "ok",
    http: 200,
    changed: true,
    changed_counts: { count: projects.length },
    detail: payload
  }], "return=minimal");
  return json({
    ok: true,
    id,
    savedAt: now,
    count: projects.length,
    source: "supabase alpha_radar.snapshot_runs"
  });
}

async function handleGet(env, fetchImpl, id) {
  const rows = await supaFetch(env, fetchImpl, "GET",
    "snapshot_runs?target_id=eq." + encodeURIComponent(TARGET_PREFIX + id) +
    "&status=eq.ok&select=detail,created_at&order=id.desc&limit=1");
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row || !row.detail || typeof row.detail !== "object") {
    return json({ ok: true, found: false, id });
  }
  const d = row.detail;
  if (d.type !== "projects-backup" || !Array.isArray(d.projects)) {
    return json({ ok: true, found: false, id });
  }
  return json({
    ok: true,
    found: true,
    id,
    savedAt: d.savedAt || row.created_at || null,
    count: typeof d.count === "number" ? d.count : d.projects.length,
    projects: d.projects,
    source: "supabase alpha_radar.snapshot_runs"
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const fetchImpl = (env && env.__FETCH_FOR_TEST) || fetch;
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { allow: "POST, OPTIONS" } });
  }
  if (request.method !== "POST") return json({ ok: false, error: "只支持 POST" }, 405);
  if (!supaConfigured(env)) {
    return json({ ok: false, error: "云备份服务未配置（缺少 Supabase 环境变量）" }, 503);
  }
  let raw;
  try { raw = await request.text(); }
  catch (e) { return json({ ok: false, error: "读取请求失败" }, 400); }
  if (raw.length > MAX_BODY_BYTES) return json({ ok: false, error: "请求太大（超过 320KB）" }, 413);
  let body;
  try { body = JSON.parse(raw || "{}"); }
  catch (e) { return json({ ok: false, error: "请求不是合法 JSON" }, 400); }
  const action = String((body && body.action) || "").trim();
  const id = normalizeId(body && body.id);
  if (!ID_RE.test(id)) {
    return json({ ok: false, error: "备份码格式不正确，应为 AN-XXXX-XXXX-XXXX-XXXX-XXXX" }, 400);
  }
  try {
    if (action === "save") return await handleSave(env, fetchImpl, id, body.projects);
    if (action === "get") return await handleGet(env, fetchImpl, id);
    return json({ ok: false, error: "action 只支持 save / get" }, 400);
  } catch (e) {
    console.error("[projects-backup]", action, (e && e.message) || e);
    return json({ ok: false, error: "云备份服务暂时不可用，本地记录不受影响，请稍后重试" }, 502);
  }
}

/* 单测用（生产不调用） */
export const _test = { ID_RE, TARGET_PREFIX, normalizeId, readProjects };
