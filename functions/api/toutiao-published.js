// 夏雨文章已发布打勾：状态存 kvdb.io 免费 KV（与已推新闻历史同一 bucket，不同 key），换设备也能同步。
const KV_URL = "https://kvdb.io/ECbA2cUeQ6NNwHRrKN7ezo/toutiao-published-v1";
// 读失败必须和「合法空表」分开：404 才是空表；429/5xx/网络错误返回 null，
// 调用方据此报错停写，绝不能把空表写回冲掉已有已发布标记。
async function readMap() {
  try {
    const r = await fetch(KV_URL);
    if (r.status === 404) return {};
    if (!r.ok) return null;
    const d = await r.json();
    return (d && typeof d === "object") ? d : null;
  } catch (e) { return null; }
}
export async function onRequest(context) {
  const req = context.request;
  if (req.method === "POST") {
    let body = {};
    try { body = await req.json(); } catch (e) {}
    const title = String(body.title || "").slice(0, 200);
    if (!title) return new Response(JSON.stringify({ ok: false, error: "no title" }), { status: 400, headers: { "content-type": "application/json" } });
    const map = await readMap();
    if (!map) return new Response(JSON.stringify({ ok: false, error: "kv read failed, not writing" }), { status: 502, headers: { "content-type": "application/json" } });
    if (body.published) map[title] = new Date().toISOString();
    else delete map[title];
    const r = await fetch(KV_URL, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(map) });
    if (!r.ok) return new Response(JSON.stringify({ ok: false, error: "kv http " + r.status }), { status: 502, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ ok: true, published: map }), { headers: { "content-type": "application/json; charset=utf-8" } });
  }
  const map = await readMap();
  if (!map) return new Response(JSON.stringify({ ok: false, error: "kv read failed" }), { status: 502, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  return new Response(JSON.stringify({ ok: true, published: map }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
