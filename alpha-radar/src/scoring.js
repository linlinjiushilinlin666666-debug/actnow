// Alpha Radar 双评分（第一阶段，纯函数）
// 规则：大模型只提取证据/解释；最终分数由代码算。缺失字段=null，按 0 计入
// 并在 missing[] 明示，禁止用均值/猜测补齐。硬否决独立于分数，高热度不能抵消。

export const CREDIBILITY_WEIGHTS = {
  officialSource: 0.30, onchainEvidence: 0.25, codeEvidence: 0.20,
  multiSource: 0.15, timeliness: 0.10,
};
export const VALUE_WEIGHTS = {
  safety: 0.30, teamProject: 0.25, tokenomicsReward: 0.20,
  participationCost: 0.15, heatCompetition: 0.10,
};

// inputs: { key: 0..100 | null }。返回 { score(0..100, 1位小数), missing[], usedWeights }
export function weightedScore(inputs, weights) {
  let total = 0, weightSum = 0;
  const missing = [];
  for (const [k, w] of Object.entries(weights)) {
    const v = inputs?.[k];
    if (v == null || Number.isNaN(v)) { missing.push(k); continue; }
    const clamped = Math.max(0, Math.min(100, v));
    total += clamped * w; weightSum += w;
  }
  // 缺失按 0 计：不重归一化，避免"数据越少分越高"。
  return { score: Math.round(total * 10) / 10, missing, coveredWeight: Math.round(weightSum * 100) / 100 };
}

export function credibilityScore(inputs) { return weightedScore(inputs, CREDIBILITY_WEIGHTS); }
export function valueScore(inputs) { return weightedScore(inputs, VALUE_WEIGHTS); }

// 硬否决清单（任一命中 => veto=true，事件不得进 ACTIONABLE，仓位/操作单额度归 0）。
// flags 均为已核实事实布尔值，未核实传 null（不触发、也不当安全）。
export const VETO_RULES = [
  ["honeypotConfirmed", "honeypot_confirmed"],
  ["sellSimulationFailed", "sell_simulation_failed"],
  ["unlimitedMintNoCap", "unlimited_mint"],
  ["blacklistActive", "blacklist_active"],
  ["lpRemovableByOwner", "lp_removable_by_owner"],
  ["proxyAdminUnrenouncedUpgradeable", "proxy_upgradeable_unrenounced"],
  ["officialChannelImpersonation", "impersonation"],
  ["sourceWithdrawn", "source_withdrawn"],
];
export function hardVeto(flags = {}) {
  const hits = VETO_RULES.filter(([k]) => flags[k] === true).map(([, r]) => r);
  return { veto: hits.length > 0, reasons: hits };
}

// 安全状态归类：第三方 API 无异常 != 安全。
// 只有"多项正面指标齐备"才 SAFE_INDICATORS_FOUND；证据不足一律 UNKNOWN。
export function classifyRisk({ dangerFlags = [], warningFlags = [], positiveIndicators = [], evidenceCount = 0 } = {}) {
  if (dangerFlags.length > 0) return "DANGEROUS";
  if (warningFlags.length > 0) return "WARNING";
  if (evidenceCount >= 3 && positiveIndicators.length >= 3) return "SAFE_INDICATORS_FOUND";
  return "UNKNOWN";
}
