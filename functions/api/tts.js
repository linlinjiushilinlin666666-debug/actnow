/* Edge TTS 免费神经音色代理（免 Key 免注册）：晓晓 zh-CN-XiaoxiaoNeural。
   非官方接口，失败返回 502，前端回退浏览器朗读。 */
const TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const VOICE = "zh-CN-XiaoxiaoNeural";
const cache = new Map();

async function secMsGec() {
  let ticks = (BigInt(Math.floor(Date.now() / 1000)) + 11644473600n) * 10000000n;
  ticks -= ticks % 3000000000n;
  const data = new TextEncoder().encode(`${ticks.toString()}${TOKEN}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}
const uuid = () => crypto.randomUUID().replace(/-/g, "");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function onRequestGet({ request }) {
  const text = (new URL(request.url).searchParams.get("text") || "").slice(0, 80).trim();
  if (!text) return new Response("missing text", { status: 400 });
  if (cache.has(text)) return new Response(cache.get(text), { headers: { "content-type": "audio/mpeg", "cache-control": "public, max-age=3600" } });
  try {
    const gec = await secMsGec();
    const url = `https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TOKEN}&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=1-143.0.3650.75&ConnectionId=${uuid()}`;
    const resp = await fetch(url, { headers: { Upgrade: "websocket", "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0", Origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold" } });
    const ws = resp.webSocket;
    if (!ws) return new Response("tts unavailable status=" + resp.status, { status: 502 });
    ws.accept();
    const chunks = [];
    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), 12000);
      ws.addEventListener("message", (ev) => {
        if (typeof ev.data === "string") {
          if (ev.data.includes("Path:turn.end")) { clearTimeout(timer); resolve(); }
        } else {
          const buf = new Uint8Array(ev.data);
          const headerLen = (buf[0] << 8) | buf[1];
          const header = new TextDecoder().decode(buf.slice(2, 2 + headerLen));
          if (header.includes("Path:audio")) chunks.push(buf.slice(2 + headerLen));
        }
      });
      ws.addEventListener("error", () => { clearTimeout(timer); reject(new Error("ws error")); });
      ws.addEventListener("close", () => { clearTimeout(timer); resolve(); });
    });
    const ts = new Date().toISOString();
    ws.send(`X-Timestamp:${ts}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}`);
    const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'><voice name='${VOICE}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${esc(text)}</prosody></voice></speak>`;
    ws.send(`X-RequestId:${uuid()}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts}Z\r\nPath:ssml\r\n\r\n${ssml}`);
    await done;
    try { ws.close(); } catch (e) {}
    if (!chunks.length) return new Response("tts empty", { status: 502 });
    const total = chunks.reduce((a, c) => a + c.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    if (cache.size > 50) cache.clear();
    cache.set(text, out);
    return new Response(out, { headers: { "content-type": "audio/mpeg", "cache-control": "public, max-age=3600" } });
  } catch (e) {
    return new Response("tts failed " + (e && e.message), { status: 502 });
  }
}
