// S2 待复核处理：POST /api/hub-items-review {id, action:confirm|merge|discard, mergeIntoId, note, force}
// 站长鉴权；DB 函数 hub.review_item 原子执行，人工结果锁定不被采集改回。
import { checkOwnerAuth, hubRest } from "./_hub-lib.js";
const json = (o, s = 200) => new Response(JSON.stringify(o),
  { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
export async function onRequestPost(context) {
  const deny = checkOwnerAuth(context);
  if (deny) return json({ ok: false, error: deny.error }, deny.status);
  let body; try { body = await context.request.json(); } catch { return json({ ok: false, error: "bad_json" }, 400); }
  const id = Number(body && body.id);
  const action = String((body && body.action) || "");
  if (!Number.isInteger(id) || id <= 0) return json({ ok: false, error: "bad_id" }, 400);
  if (!["confirm", "merge", "discard"].includes(action)) return json({ ok: false, error: "bad_action" }, 400);
  const mergeInto = body.mergeIntoId != null ? Number(body.mergeIntoId) : null;
  if (action === "merge" && (!Number.isInteger(mergeInto) || mergeInto <= 0))
    return json({ ok: false, error: "merge_target_required" }, 400);
  try {
    const item = await hubRest(context.env).reviewItem({
      p_id: id, p_action: action, p_merge_into: mergeInto,
      p_note: String(body.note || "").slice(0, 500), p_force: body.force === true });
    return json({ ok: true, item });
  } catch (e) {
    const status = e && e.pgCode === "23514" ? 409 : 502;
    return json({ ok: false, error: String(e && e.message || e),
      ...(e && e.pgCode ? { pgCode: e.pgCode } : {}) }, status);
  }
}
