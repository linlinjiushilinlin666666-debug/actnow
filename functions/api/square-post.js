// 币安广场发帖代理：只转发，不存储、不记录 Key。
// Key 由用户浏览器 localStorage 保存，发布时随请求传入，转发给币安官方接口后即丢弃。
export async function onRequestPost({ request }) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ ok: false, message: "请求格式错误" }, 400);
  }
  const key = (body.key || "").trim();
  const text = (body.text || "").trim();
  if (!key) return json({ ok: false, message: "缺少 Square OpenAPI Key" }, 400);
  if (!text) return json({ ok: false, message: "帖子内容为空" }, 400);
  if (text.length > 4000) return json({ ok: false, message: "帖子内容过长" }, 400);

  let res, raw;
  try {
    res = await fetch(
      "https://www.binance.com/bapi/composite/v1/public/pgc/openApi/content/add",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Square-OpenAPI-Key": key,
          clienttype: "binanceSkill",
        },
        body: JSON.stringify({ bodyTextOnly: text }),
      }
    );
    raw = await res.json().catch(() => null);
  } catch (e) {
    return json({ ok: false, message: "连接币安接口失败：" + e.message }, 502);
  }

  const id = raw && raw.data && (raw.data.id || raw.data.contentId);
  if (id) {
    return json({ ok: true, id: String(id), url: "https://www.binance.com/square/post/" + id, raw });
  }
  const message =
    (raw && (raw.message || raw.msg)) || "币安接口返回异常（HTTP " + res.status + "）";
  return json({ ok: false, message, raw }, 200);
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
