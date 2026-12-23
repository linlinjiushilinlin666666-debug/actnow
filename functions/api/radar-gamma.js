// AI 机会雷达 · 美股伽马（GEX）自算
// 数据源：CBOE 公开延迟期权链 JSON（免费免钥，约 15 分钟延迟，OI 每日更新）。
// https://cdn.cboe.com/api/global/delayed_quotes/options/{代码}.json
// 无浏览器 UA 会被 403，故带常规 UA + referer。接口未公开文档化，可能变更；
// 失败时如实返回 ok:false，前端标「待接入」，绝不编数。
// 口径：GEX = gamma × OI × 100 × 现价² × 0.01（每 1% 变动的美元对冲量），
// call 记正、put 记负（做市商方向惯例假设，OI 不含持仓方信息）。
// 零伽马位：用各合约 IV 以 Black-Scholes 重定价 gamma，扫描现价 ±20% 找净 GEX 符号翻转点。
// 调整后合约（root 非纯代码，如 B1SPY）剔除，避免 OI 重复计算。

const SYMBOLS = ["SPY", "QQQ", "NVDA", "TSLA", "AAPL"];
const HEADERS = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  accept: "application/json",
  referer: "https://www.cboe.com/",
};

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function normPdf(x) { return Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI); }
function bsGamma(S, K, T, iv) {
  if (!(S > 0) || !(K > 0) || !(T > 0) || !(iv > 0)) return 0;
  const d1 = (Math.log(S / K) + 0.5 * iv * iv * T) / (iv * Math.sqrt(T));
  return normPdf(d1) / (S * iv * Math.sqrt(T));
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  let symbol = (url.searchParams.get("symbol") || "SPY").toUpperCase();
  if (!SYMBOLS.includes(symbol)) symbol = "SPY";
  try {
    const r = await fetch("https://cdn.cboe.com/api/global/delayed_quotes/options/" + symbol + ".json", { headers: HEADERS });
    if (!r.ok) throw new Error("CBOE http " + r.status);
    const payload = await r.json();
    const data = payload.data || {};
    const spot = typeof data.current_price === "number" ? data.current_price : null;
    if (!spot) throw new Error("CBOE 无现价字段");
    const now = Date.now();
    const re = new RegExp("^" + symbol + "(\\d{6})([CP])(\\d{8})$");
    const contracts = [];
    for (const o of data.options || []) {
      const m = re.exec(o.option || "");
      if (!m) continue;
      const expiry = Date.UTC(2000 + Number(m[1].slice(0, 2)), Number(m[1].slice(2, 4)) - 1, Number(m[1].slice(4, 6)), 21, 0, 0);
      const T = (expiry - now) / (365.25 * 86400000);
      if (T <= 0) continue;
      const strike = Number(m[3]) / 1000;
      const oi = typeof o.open_interest === "number" ? o.open_interest : 0;
      if (!(oi > 0)) continue;
      const iv = typeof o.iv === "number" && o.iv > 0.01 && o.iv < 3 ? o.iv : null;
      const gamma = typeof o.gamma === "number" && o.gamma > 0 ? o.gamma : (iv ? bsGamma(spot, strike, T, iv) : 0);
      if (!(gamma > 0)) continue;
      contracts.push({ strike, call: m[2] === "C", oi, iv, T, gamma });
    }
    if (!contracts.length) throw new Error("CBOE 链无可用合约");
    const gexAt = (S, useBs) => {
      let net = 0;
      for (const c of contracts) {
        const g = useBs ? (c.iv ? bsGamma(S, c.strike, c.T, c.iv) : 0) : c.gamma;
        net += (c.call ? 1 : -1) * g * c.oi * 100 * S * S * 0.01;
      }
      return net;
    };
    const byStrike = new Map();
    for (const c of contracts) {
      if (Math.abs(c.strike / spot - 1) > 0.3) continue;
      const v = (c.call ? 1 : -1) * c.gamma * c.oi * 100 * spot * spot * 0.01;
      byStrike.set(c.strike, (byStrike.get(c.strike) || 0) + v);
    }
    const allBars = Array.from(byStrike.entries()).map(([strike, gex]) => ({ strike, gex }));
    const bars = allBars.slice()
      .sort((a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot))
      .slice(0, 41)
      .sort((a, b) => a.strike - b.strike);
    let callWall = null, putWall = null;
    for (const b of allBars) {
      if (b.gex > 0 && (!callWall || b.gex > callWall.gex)) callWall = b;
      if (b.gex < 0 && (!putWall || b.gex < putWall.gex)) putWall = b;
    }
    // 零伽马位：BS 重定价扫描符号翻转
    let zeroGamma = null;
    let prevS = spot * 0.8, prevV = gexAt(prevS, true);
    for (let i = 1; i <= 80; i++) {
      const S = spot * (0.8 + 0.4 * i / 80);
      const v = gexAt(S, true);
      if (prevV === 0) { zeroGamma = prevS; break; }
      if ((prevV < 0 && v > 0) || (prevV > 0 && v < 0)) {
        zeroGamma = prevS + (S - prevS) * Math.abs(prevV) / (Math.abs(prevV) + Math.abs(v));
        break;
      }
      prevS = S; prevV = v;
    }
    return json({
      ok: true,
      symbol,
      spot,
      iv30: typeof data.iv30 === "number" ? data.iv30 : null,
      chainTimestamp: payload.timestamp || null,
      lastTradeTime: data.last_trade_time || null,
      contractsUsed: contracts.length,
      netGex: gexAt(spot, false),
      zeroGamma,
      callWall: callWall ? callWall.strike : null,
      putWall: putWall ? putWall.strike : null,
      bars,
      source: "CBOE 公开延迟期权链（约15分钟延迟，OI 每日更新）",
      note: "GEX 按 call 正 / put 负的做市商方向惯例假设自算，OI 不含持仓方信息；仅美股，A股/港股不画伽马。",
    });
  } catch (e) {
    return json({ ok: false, symbol, error: String(e && e.message || e) }, 502);
  }
}
