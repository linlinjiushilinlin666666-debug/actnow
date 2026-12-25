// 评分与建议仓位：后端代码计算，LLM 只给五维原始分与 veto（阶段1骨架）
// 规则（规格定版）：
// - 固定 5 维枚举 security/team_backing/tokenomics/terms/market，每项 0-10，无证据 null。
// - 权重按 launch_type 放配置文件（config/scoring.config.json），不写死 Prompt。
// - 缺失维度（null/缺项）按 0 分；总分 0-100。
// - 命中任意 veto 一票否决，建议仓位强制 0。
// - 仓位档位未在配置显式设定前一律返回 0（positionTiers=null 即未设定）。
// 本模块不喊单、不给目标价；suggested_pct 只是配置档位的机械映射。

export const DIMENSIONS = ["security", "team_backing", "tokenomics", "terms", "market"];

export function computeScore(dimensions, weights) {
  const byName = new Map();
  for (const d of dimensions || []) {
    if (d && DIMENSIONS.includes(d.name)) byName.set(d.name, d.score);
  }
  let totalWeight = 0;
  let weighted = 0;
  const missing = [];
  for (const name of DIMENSIONS) {
    const w = Number(weights?.[name] ?? 0);
    totalWeight += w;
    const raw = byName.get(name);
    if (raw == null || !Number.isFinite(Number(raw))) {
      missing.push(name); // 缺失按 0 分
      continue;
    }
    const clamped = Math.min(10, Math.max(0, Number(raw)));
    weighted += (clamped / 10) * w;
  }
  if (totalWeight <= 0) return { score: 0, missing };
  // 权重和不为 100 时按比例归一到 0-100，避免配置改权重后总分漂移。
  const score = Math.round((weighted / totalWeight) * 100 * 100) / 100;
  return { score, missing };
}

// positionTiers 形如 [{ minScore: 80, pct: 2 }, { minScore: 60, pct: 1 }]（降序或任意序均可）。
// 未配置（null/空）或 veto 非空 -> 0。
export function suggestedPct({ score, veto, positionTiers }) {
  if (Array.isArray(veto) && veto.length > 0) return 0;
  if (!Array.isArray(positionTiers) || positionTiers.length === 0) return 0;
  const hit = [...positionTiers]
    .filter((t) => t && Number.isFinite(Number(t.minScore)) && Number.isFinite(Number(t.pct)))
    .sort((a, b) => Number(b.minScore) - Number(a.minScore))
    .find((t) => Number(score) >= Number(t.minScore));
  return hit ? Number(hit.pct) : 0;
}

export function assess(dimensions, veto, launchType, config) {
  const weights =
    config?.weightsByLaunchType?.[launchType] ||
    config?.weightsByLaunchType?.ido ||
    {};
  const { score, missing } = computeScore(dimensions, weights);
  const pct = suggestedPct({ score, veto, positionTiers: config?.positionTiers });
  return { score, suggested_pct: pct, missing_dimensions: missing, veto: veto || [] };
}
