// S2 待复核处理：POST /api/hub-items-review
//  单条 {id, action:confirm|merge|discard, mergeIntoId, note, force}
//  批量 {items:[{id,action,mergeIntoId?,note?,force?}]}（逐条可不同动作，上限 100）
//       或 {ids:[...], action, mergeIntoId?, note?, force?}（同动作套用全部）
// 站长鉴权；每条走一次 DB 函数 hub.review_item（各自事务）。
// 批量语义：逐条顺序执行、逐条回报结果，部分失败不回滚已成功条目
// （人工确认/合并/丢弃各自独立，失败条留在 needs_review 可重试）；
// 响应 {ok, batch, total, succeeded, failed, results:[{id,action,ok,item?|error,pgCode?}]}。
// 整批入参非法（空/超上限/形态错）才 400；单条参数非法记该条失败、其余照常。
import { checkOwnerAuth, hubRest, parseReviewBatch } from "./_hub-lib.js";
const json = (o, s = 200) => new Response(JSON.stringify(o),
  { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
export async function onRequestPost(context) {
  const deny = checkOwnerAuth(context);
  if (deny) return json({ ok: false, error: deny.error }, deny.status);
  let body; try { body = await context.request.json(); } catch { return json({ ok: false, error: "bad_json" }, 400); }
  const parsed = parseReviewBatch(body);
  if (parsed.error) return json({ ok: false, error: parsed.error,
    ...(parsed.max ? { max: parsed.max } : {}) }, 400);
  const rest = hubRest(context.env);
  const results = [];
  for (const e of parsed.entries) {
    if (e.error) { results.push({ id: e.id, action: e.action, ok: false, error: e.error }); continue; }
    try {
      const item = await rest.reviewItem({
        p_id: e.id, p_action: e.action, p_merge_into: e.mergeInto,
        p_note: e.note, p_force: e.force });
      results.push({ id: e.id, action: e.action, ok: true, item });
    } catch (err) {
      results.push({ id: e.id, action: e.action, ok: false,
        error: String(err && err.message || err),
        ...(err && err.pgCode ? { pgCode: err.pgCode } : {}) });
    }
  }
  const succeeded = results.filter((r) => r.ok).length;
  const failed = results.length - succeeded;
  // 单条形态保持旧响应形状（{ok,item} / 失败带状态码），批量恒 200 逐条看 results
  if (!parsed.batch) {
    const r = results[0];
    if (r.ok) return json({ ok: true, item: r.item });
    return json({ ok: false, error: r.error, ...(r.pgCode ? { pgCode: r.pgCode } : {}) },
      r.pgCode === "23514" ? 409 : (["bad_id", "bad_action", "merge_target_required",
        "merge_into_self"].includes(r.error) ? 400 : 502));
  }
  return json({ ok: failed === 0, batch: true, total: results.length,
    succeeded, failed, results });
}
