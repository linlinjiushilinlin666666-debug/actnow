// 夏雨文章已发布打勾：状态存 kvdb.io 免费 KV（与已推新闻历史同一 bucket，不同 key），换设备也能同步。
const KV_URL = "https://kvdb.io/ECbA2cUeQ6NNwHRrKN7ezo/toutiao-published-v1";
async function readMap() {
  try {
    const r = await fetch(KV_URL);
    if (!r.ok) return {};
    const d = await r.json();
    return (d && typeof d === "object") ? d : {};
  } catch (e) { return {}; }
}
export async function onRequest(context) {
  const req = context.request;
  if (req.method === "POST") {
    let body = {};
    try { body = await req.json(); } catch (e) {}
    const title = String(body.title || "").slice(0, 200);
    if (!title) return new Response(JSON.stringify({ ok: false, error: "no title" }), { status: 400, headers: { "content-type": "application/json" } });
    const map = await readMap();
    if (body.published) map[title] = new Date().toISOString();
    else delete map[title];
    const r = await fetch(KV_URL, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(map) });
    if (!r.ok) return new Response(JSON.stringify({ ok: false, error: "kv http " + r.status }), { status: 502, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ ok: true, published: map }), { headers: { "content-type": "application/json; charset=utf-8" } });
  }
  const map = await readMap();
  return new Response(JSON.stringify({ ok: true, published: map }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
