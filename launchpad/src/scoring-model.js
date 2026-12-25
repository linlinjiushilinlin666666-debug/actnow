// 阶段2 评分模型对接：百炼兼容模式 chat/completions（复用 radar-ai.js 同一条链）。
// 密钥只读 env DASHSCOPE_API_KEY；评分专用模型 env LAUNCHPAD_SCORING_MODEL，
// 缺省回退 DASHSCOPE_MODEL，再缺省 deepseek-v4.1-flash-1214。不占 Gemini 额度。
// 模型只给五维原始分与 veto；总分/建议仓位由 scoring.js 代码计算，模型不定仓位。
// 输出严格 JSON Schema 校验：不过/超时/无 key 返回结构化不可用，不编造。
import { DIMENSIONS, assess } from "./scoring.js";

export const SCORING_UNAVAILABLE = "评分暂不可用";
const TOP_KEYS = ["project_name", "launch_type", "chain", "contract", "official_domain",
  "round", "deadline_utc8", "dimensions", "backers", "veto", "red_flags", "unknowns", "sop_draft"];
const MANUAL_STEP = /钱包|签名|转账|验证码|私钥|助记词|交易|认购|授权|提现/;

const isStr = (v) => typeof v === "string";
const isStrArr = (v) => Array.isArray(v) && v.every(isStr);
const isEvidence = (v) => Array.isArray(v) && v.every((e) => isStr(e) || (e && typeof e === "object"));

// 严格校验模型输出。返回 { ok, errors, value }，value 为归一后的对象。
export function validateScoringOutput(obj) {
  const errors = [];
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { ok: false, errors: ["输出不是 JSON 对象"], value: null };
  for (const k of Object.keys(obj)) if (!TOP_KEYS.includes(k)) errors.push("未知字段: " + k);
  if (!isStr(obj.project_name)) errors.push("project_name 必须是字符串");
  if (!["ido", "fair_launch", "exchange", "unknown"].includes(obj.launch_type)) errors.push("launch_type 枚举非法");
  for (const k of ["chain", "contract", "official_domain", "round", "deadline_utc8"]) {
    if (obj[k] !== null && obj[k] !== undefined && !isStr(obj[k])) errors.push(k + " 必须是字符串或 null");
  }
  // dimensions：恰好 5 维枚举各一次，score 0-10 或 null
  if (!Array.isArray(obj.dimensions)) errors.push("dimensions 必须是数组");
  else {
    const names = obj.dimensions.map((d) => d && d.name);
    for (const name of DIMENSIONS) if (!names.includes(name)) errors.push("dimensions 缺少 " + name);
    if (names.length !== DIMENSIONS.length) errors.push("dimensions 必须恰好 5 项");
    for (const d of obj.dimensions) {
      if (!d || !DIMENSIONS.includes(d.name)) { errors.push("dimensions 含非法维度名"); continue; }
      if (d.score !== null && !(typeof d.score === "number" && d.score >= 0 && d.score <= 10)) {
        errors.push(d.name + ".score 必须是 0-10 或 null");
      }
      if (!isStr(d.reason)) errors.push(d.name + ".reason 必须是字符串");
      if (!isEvidence(d.evidence)) errors.push(d.name + ".evidence 必须是数组");
    }
  }
  if (!Array.isArray(obj.backers)) errors.push("backers 必须是数组");
  else for (const b of obj.backers) {
    if (!b || !isStr(b.name) || typeof b.verified !== "boolean" || !isEvidence(b.evidence)) {
      errors.push("backers 项必须是 {name, verified:boolean, evidence[]}");
    }
  }
  if (!isStrArr(obj.veto)) errors.push("veto 必须是字符串数组");
  if (!Array.isArray(obj.red_flags)) errors.push("red_flags 必须是数组");
  else for (const r of obj.red_flags) {
    if (!r || !isStr(r.detail) || !isEvidence(r.evidence)) errors.push("red_flags 项必须是 {detail, evidence[]}");
  }
  if (!isStrArr(obj.unknowns)) errors.push("unknowns 必须是字符串数组");
  if (!Array.isArray(obj.sop_draft)) errors.push("sop_draft 必须是数组");
  else for (const s of obj.sop_draft) {
    if (!s || !isStr(s.step) || !["auto", "confirm", "manual"].includes(s.mode)) {
      errors.push("sop_draft 项必须是 {step, mode:auto|confirm|manual}");
    } else if (MANUAL_STEP.test(s.step) && s.mode !== "manual") {
      errors.push("涉及钱包/签名/资金的步骤 mode 必须是 manual: " + s.step.slice(0, 40));
    }
  }
  if (errors.length) return { ok: false, errors, value: null };
  return { ok: true, errors: [], value: obj };
}

// <materials> 结构化喂入：资料是不可信数据，剥掉其中的闭合标签防注入跳出。
export function buildMaterials(materials) {
  const lines = (materials || []).map((m, i) => {
    const id = m && m.id != null ? String(m.id) : String(i + 1);
    const source = m && m.source ? String(m.source) : "unknown";
    const at = m && m.fetchedAt ? String(m.fetchedAt) : "";
    const content = String((m && m.content) || "").replace(/<\/?materials>/gi, "[materials-tag-stripped]");
    return `[id=${id} source=${source} at=${at}]\n${content}`;
  });
  return "<materials>\n" + lines.join("\n---\n") + "\n</materials>";
}

// 调模型评分。fetchImpl 可注入（单测 mock）；systemPrompt 取 prompts/scoring-system-prompt.md 内容由调用方传入。
// 成功：{ ok:true, model, output, assessment:{score, suggested_pct, missing_dimensions, veto} }
// 失败：{ ok:false, unavailable:true, reason, errors? } —— 不编造分数。
export async function scoreWithModel({ env, fetchImpl, materials, systemPrompt, config, timeoutMs = 30000 } = {}) {
  const apiKey = env && env.DASHSCOPE_API_KEY;
  if (!apiKey) return { ok: false, unavailable: true, reason: "no_key", message: SCORING_UNAVAILABLE };
  if (!systemPrompt) return { ok: false, unavailable: true, reason: "no_system_prompt", message: SCORING_UNAVAILABLE };
  const model = (env && (env.LAUNCHPAD_SCORING_MODEL || env.DASHSCOPE_MODEL)) || "deepseek-v4.1-flash-1214";
  const doFetch = fetchImpl || globalThis.fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await doFetch("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions", {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: buildMaterials(materials) },
        ],
        temperature: 0.5, stream: false, enable_thinking: false,
      }),
    });
    if (!res.ok) return { ok: false, unavailable: true, reason: "http_" + res.status, message: SCORING_UNAVAILABLE };
    const data = await res.json().catch(() => null);
    const rawText = String((((data && data.choices) || [])[0] || {}).message?.content || "").trim();
    let parsed = null;
    try { parsed = JSON.parse(rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")); } catch { /* 非 JSON 走校验回退 */ }
    if (!parsed) return { ok: false, unavailable: true, reason: "schema_failure", errors: ["模型输出不是 JSON"], message: SCORING_UNAVAILABLE };
    const check = validateScoringOutput(parsed);
    if (!check.ok) return { ok: false, unavailable: true, reason: "schema_failure", errors: check.errors, message: SCORING_UNAVAILABLE };
    const launchType = check.value.launch_type === "unknown" ? "ido" : check.value.launch_type;
    const assessment = assess(check.value.dimensions, check.value.veto, launchType, config);
    return { ok: true, model, output: check.value, assessment };
  } catch (e) {
    return { ok: false, unavailable: true, reason: e && e.name === "AbortError" ? "timeout" : "network", message: SCORING_UNAVAILABLE };
  } finally { clearTimeout(timer); }
}
