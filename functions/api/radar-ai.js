// AI 机会雷达 · 打狗 AI 速读
// 复用天猫精灵 genie.js 同一条 DashScope 链：密钥只读 Cloudflare 环境变量
// DASHSCOPE_API_KEY（模型 DASHSCOPE_MODEL 可覆盖，默认 deepseek-v4.1-flash-1214），
// 密钥绝不写进代码。只收前端传来的已核实事实白名单字段，2-3 句客观速读；
// P6-4 速读去重：卡面已直接呈现的流动性/1h量/涨幅/市值/价/买卖笔数/火标
// 数字一律不复述，速读只给研判视角与风险要点；输出含数字/$/% 校验不过。
// 不喊单、不给目标价、不预测涨跌。无 key / 超时 / 空 / 输出校验不过一律回
// 「AI 分析暂不可用」，不编。前端展开卡时按需请求并缓存，不自动批量调用。

const UNAVAILABLE = "AI 分析暂不可用";
const BANNED = /买入|卖出|加仓|减仓|抄底|止损|止盈|荐股|喊单|目标价|保证收益|必涨|必跌|会涨|会跌|看涨|看跌|做多|做空|梭哈|全仓|上车|冲[！!。]|翻倍|暴涨|暴跌将|预测.*涨|预测.*跌/;

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
const str = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max || 80);

/* 白名单：只保留已核实事实字段，其余一律丢弃 */
function whitelistFacts(raw) {
  const f = raw && typeof raw === "object" ? raw : {};
  return {
    chain: str(f.chain, 20), symbol: str(f.symbol, 30), name: str(f.name, 60),
    grade: ["S", "A", "B", "C"].includes(f.grade) ? f.grade : "",
    risk: str(f.risk, 10),
    priceUsd: num(f.priceUsd), marketCap: num(f.marketCap), liquidityUsd: num(f.liquidityUsd),
    volumeH1: num(f.volumeH1), changeM5: num(f.changeM5), changeH1: num(f.changeH1),
    changeH24: num(f.changeH24), buysH1: num(f.buysH1), sellsH1: num(f.sellsH1),
    poolAge: str(f.poolAge, 20), holders: str(f.holders, 60),
    gradeBasis: str(f.gradeBasis, 300), stage: str(f.stage, 30),
  };
}
const STRATEGY_LEVELS = ["观察", "小额试", "只记录"];
/* 规则硬门槛：安全硬伤（分级依据含安全硬伤）/ 流动性<$10k / C 级 → 强制只记录，AI 不得更激进 */
const hardGate = (f) => /安全硬伤/.test(f.gradeBasis || "") ||
  f.liquidityUsd == null || f.liquidityUsd < 10000 || f.grade === "C";
function templateStrategy(f) {
  if (hardGate(f)) return { level: "只记录", reason: "规则硬门槛（安全硬伤/流动性<$10k/C级），只记录" };
  if (f.grade === "A" || f.grade === "S") return { level: "小额试", reason: "规则回退：等级达标，本人确认" };
  return { level: "观察", reason: "规则回退：等量能或共振确认" };
}
function clampStrategy(f, st) {
  if (!st || !STRATEGY_LEVELS.includes(st.level)) return templateStrategy(f);
  const reason = str(st.reason, 60);
  if (hardGate(f) && st.level !== "只记录")
    return { level: "只记录", reason: "规则硬门槛优先，AI 档位已钳制为只记录" };
  if (!reason || BANNED.test(reason) || /[0-9$%]/.test(reason)) return templateStrategy(f);
  return { level: st.level, reason };
}
function factsText(f) {
  const m = (v) => (v == null ? "待接入" : "$" + Math.round(v).toLocaleString("en-US"));
  const p = (v) => (v == null ? "待接入" : (v >= 0 ? "+" : "") + v.toFixed(1) + "%");
  return [
    "链：" + (f.chain || "待接入") + "；代币：" + (f.name || f.symbol || "待接入") +
      (f.symbol ? "（" + f.symbol + "）" : "") + "；状态：" + (f.stage || "待接入") +
      "；池龄：" + (f.poolAge || "待接入"),
    "等级：" + (f.grade || "待接入") + "；风险标签：" + (f.risk || "待接入"),
    "最新价：" + (f.priceUsd == null ? "待接入" : "$" + f.priceUsd) +
      "；市值：" + m(f.marketCap) + "；流动性：" + m(f.liquidityUsd) + "；1h成交额：" + m(f.volumeH1),
    "涨跌 5m " + p(f.changeM5) + " / 1h " + p(f.changeH1) + " / 24h " + p(f.changeH24) +
      "；1h买/卖笔数：" + (f.buysH1 == null || f.sellsH1 == null ? "待接入" : f.buysH1 + "/" + f.sellsH1),
    "持有人：" + (f.holders || "待接入"),
    "分级依据：" + (f.gradeBasis || "待接入"),
  ].join("\n");
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== "POST") return json({ ok: false, error: UNAVAILABLE }, 405);
  let raw = null;
  try { raw = await request.json(); } catch (e) { /* 非 JSON 直接不可用 */ }
  const facts = whitelistFacts(raw && raw.facts);
  if (!facts.symbol && !facts.name) return json({ ok: false, error: UNAVAILABLE });
  if (!env || !env.DASHSCOPE_API_KEY) return json({ ok: false, error: UNAVAILABLE, reason: "no-key", strategy: templateStrategy(facts) });

  const prompt = [
    "你是加密市场数据速读员。只根据下面的已核实事实，写 2-3 句客观速读（总长不超过 160 字）。",
    "去重硬规则：卡面已经直接呈现流动性、成交量、涨跌幅、市值、价格、买卖笔数与热度标记，速读禁止复述这些数字，也禁止出现任何阿拉伯数字、美元符号与百分号；只写研判视角：等级与风险标签意味着什么、当前阶段的主要风险点、下一步应核验什么（合约安全/持有人/同名地址/社交来源等缺失项如实说待接入）。",
    "硬规则：不补充清单外事实、不换算编造；不喊单、不荐股、不给目标价、不预测涨跌方向、不承诺收益；不用 markdown、不用表情、不分点。strategy.reason 同样禁止数字。",
    '只输出 JSON：{"text":"2-3句客观速读","strategy":{"level":"观察|小额试|只记录","reason":"一句话依据，只引用事实清单"}}。strategy 档位：安全硬伤/流动性<$10k/C级只能只记录；不确定就观察。',
    "已核实事实清单：",
    factsText(facts),
  ].join("\n");

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions", {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.DASHSCOPE_API_KEY },
      body: JSON.stringify({
        model: env.DASHSCOPE_MODEL || "deepseek-v4.1-flash-1214",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.5, max_tokens: 300, stream: false, enable_thinking: false,
      }),
    });
    if (!res.ok) return json({ ok: false, error: UNAVAILABLE, reason: "http-" + res.status, strategy: templateStrategy(facts) });
    const data = await res.json().catch(() => null);
    const rawText = String((((data && data.choices || [])[0] || {}).message || {}).content || "").trim();
    let parsed = null;
    try { parsed = JSON.parse(rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")); } catch (e) { /* 非 JSON 走校验回退 */ }
    const text = String((parsed && parsed.text) || "")
      .replace(/[*#>`]/g, "").replace(/\s+/g, " ").trim();
    if (!text || text.length < 10 || text.length > 320 || BANNED.test(text) || /[0-9$%]/.test(text))
      return json({ ok: false, error: UNAVAILABLE, reason: "validation", strategy: templateStrategy(facts) });
    return json({ ok: true, text, strategy: clampStrategy(facts, parsed.strategy),
      source: "DashScope（复用 genie 模型链）· 仅已核实事实" });
  } catch (e) {
    return json({ ok: false, error: UNAVAILABLE, reason: "timeout-or-network", strategy: templateStrategy(facts) });
  } finally { clearTimeout(timer); }
}
