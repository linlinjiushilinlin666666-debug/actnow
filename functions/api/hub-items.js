// S2 站长鉴权条目列表：GET /api/hub-items?status=&priority=&category=&limit=&offset=
// Bearer AGENT_TASK_TOKEN；无/错 401，未配置 503。访客不可见（公开汇总走 hub-status）。
import { checkOwnerAuth, hubRest, parseItemFilters, deadlineLabel } from "./_hub-lib.js";
const json = (o, s = 200) => new Response(JSON.stringify(o),
  { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
export async function onRequestGet(context) {
  const deny = checkOwnerAuth(context);
  if (deny) return json({ ok: false, error: deny.error }, deny.status);
  const f = parseItemFilters(new URL(context.request.url).searchParams);
  if (f.error) return json({ ok: false, error: f.error }, 400);
  try {
    const items = await hubRest(context.env).listItems(f);
    return json({ ok: true, filters: f, count: items.length,
      items: items.map((i) => ({ ...i, deadline_label: deadlineLabel(i.deadline_at) })) });
  } catch (e) {
    return json({ ok: false, error: String(e && e.message || e),
      ...(e && e.pgCode ? { pgCode: e.pgCode } : {}) }, 502);
  }
}
