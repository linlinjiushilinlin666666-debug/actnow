// 快捷预测推送中转：网页开着时，决策时点把押注建议推到用户自己的 WxPusher。
// SPT 只随请求传入、不落服务端存储；服务端只做转发，避免浏览器跨域。
export async function onRequestPost({ request }) {
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }
  const spt = String(body.spt || "").trim();
  const content = String(body.content || "").slice(0, 500);
  const summary = String(body.summary || content).slice(0, 100);
  if (!/^SPT_[A-Za-z0-9]+$/.test(spt) || !content) return json({ ok: false, error: "spt/content invalid" }, 400);
  const url = "https://wxpusher.zjiecode.com/api/send/message/simple-push?spt=" +
    encodeURIComponent(spt) + "&content=" + encodeURIComponent(content) +
    "&summary=" + encodeURIComponent(summary);
  try {
    const r = await fetch(url);
    const data = await r.json().catch(() => ({}));
    return json({ ok: data.code === 1000, code: data.code, msg: data.msg || "" });
  } catch (e) {
    return json({ ok: false, error: "wxpusher unreachable" }, 502);
  }
}
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}
