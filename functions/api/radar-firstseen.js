// 雷达首次捕获时间同步（P6-1）：前端浏览器直连路径（DexScreener/GT 直连，
// 不经 /api/radar-dogs）把本轮 chain:address 列表 POST 过来，服务端读写
// kvdb key radar-dogs-firstseen-v1 后回填跨会话首次捕获时间。
// 只接受 chain:address 键（上限 80、格式校验），时间一律服务端生成，
// 客户端传的时间不采信；KV 不可达回 ok:false，前端回退会话内并标待接入。
import { resolveFirstSeen } from "./_radar-firstseen-lib.js";

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store" },
  });
}

export async function onRequest(context) {
  if (context.request.method !== "POST")
    return json({ ok: false, error: "method-not-allowed" }, 405);
  let raw = null;
  try { raw = await context.request.json(); } catch (e) { /* 非 JSON 按空处理 */ }
  const keys = raw && Array.isArray(raw.keys) ? raw.keys : [];
  const res = await resolveFirstSeen(keys);
  return json({ ok: res.ok, firstSeen: res.firstSeen, added: res.added,
    source: res.ok ? "kvdb radar-dogs-firstseen-v1" : null, error: res.error });
}
