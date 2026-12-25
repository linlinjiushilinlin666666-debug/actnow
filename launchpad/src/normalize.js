// event_keys 归一化与事件归并优先级（阶段1骨架，纯函数，无外部依赖）
// 规则（规格定版）：
// - EVM 合约：统一小写、去首尾空格。
// - 域名：去掉 http(s)://、www.、路径、末尾 /，统一小写。
// - 归并优先级：1) 链+归一化合约；2) 归一化官方域名+轮次；
//   3) 仅项目名相同不得自动并入，进人工复核队列（防钓鱼冒名）。

export function normalizeContract(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  return s === "" ? null : s;
}

export function normalizeDomain(raw) {
  if (raw == null) return null;
  let s = String(raw).trim().toLowerCase();
  if (s === "") return null;
  s = s.replace(/^https?:\/\//, "");
  s = s.replace(/^www\./, "");
  // 去路径/查询/锚点（含末尾 /）
  s = s.split(/[/?#]/)[0];
  s = s.replace(/\/+$/, "");
  return s === "" ? null : s;
}

export function normalizeChain(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  return s === "" ? null : s;
}

export function normalizeRound(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  return s === "" ? null : s;
}

// 由一条情报生成可入库的 event_keys 行（key_type/key_value 与 DDL 唯一约束对应）。
// 合约键带链前缀，避免不同链同地址误并；域名键带轮次（无轮次时只用域名，
// 但归并判定里域名无轮次只算弱键，见 mergeDecision）。
export function eventKeysFor({ chain, contract, officialDomain, round } = {}) {
  const keys = [];
  const c = normalizeContract(contract);
  const ch = normalizeChain(chain);
  if (c) keys.push({ key_type: "contract", key_value: (ch ? ch + ":" : "") + c });
  const d = normalizeDomain(officialDomain);
  const r = normalizeRound(round);
  if (d) keys.push({ key_type: "domain_round", key_value: r ? d + "|" + r : d });
  return keys;
}

// 归并判定：existingKeys 是已入库 event_keys 的 key_value 集合（按 type 分开传）。
// 返回 { action: "merge"|"manual_review"|"create", via }。
// 仅项目名相同（nameMatch=true 且无强键命中）一律 manual_review，绝不自动合并。
export function mergeDecision(incoming, existing) {
  const keys = eventKeysFor(incoming);
  const contractKey = keys.find((k) => k.key_type === "contract");
  if (contractKey && existing.contractKeys?.has(contractKey.key_value)) {
    return { action: "merge", via: "chain_contract" };
  }
  const domainKey = keys.find((k) => k.key_type === "domain_round");
  // 域名键必须带轮次才算强键；无轮次的纯域名不自动并（同域名多轮次会串）。
  if (
    domainKey &&
    domainKey.key_value.includes("|") &&
    existing.domainRoundKeys?.has(domainKey.key_value)
  ) {
    return { action: "merge", via: "domain_round" };
  }
  if (incoming?.nameMatch) return { action: "manual_review", via: "name_only" };
  return { action: "create", via: null };
}
