// Alpha Radar 归并判定（第一阶段，纯函数）
// Raw Item -> Event -> Project。归并优先级：
//   1) chain + contract（最强） 2) 官方域名 + 活动轮次 3) 仅同名 -> 人工复核，禁止自动并。
// 原始数据不可覆盖；重大规则变化生成新版本（version+1），不在本模块改写历史。

export function normalizeAddress(addr) {
  if (typeof addr !== "string") return null;
  const t = addr.trim();
  const a = t.toLowerCase();
  if (/^0x[0-9a-f]{40}$/.test(a)) return a; // EVM, lowercased
  // Solana base58 pubkey (T45): case-sensitive, never lowercased.
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t)) return t;
  return null;
}
export function normalizeDomain(input) {
  if (typeof input !== "string" || !input.trim()) return null;
  let s = input.trim().toLowerCase();
  s = s.replace(/^https?:\/\//, "").replace(/^www\./, "");
  s = s.split(/[/?#]/)[0];
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : null;
}
export function normalizeName(name) {
  if (typeof name !== "string") return null;
  const n = name.trim().toLowerCase().replace(/\s+/g, " ");
  return n || null;
}

// 生成归并键（与 DDL event_keys.key_type/key_value 对齐）。
export function mergeKeys(item = {}) {
  const keys = [];
  const addr = normalizeAddress(item.contractAddress);
  if (item.chain && addr) keys.push({ type: "chain_contract", value: `${String(item.chain).toLowerCase()}:${addr}` });
  const domain = normalizeDomain(item.officialDomain || item.officialUrl);
  if (domain && item.roundId) keys.push({ type: "domain_round", value: `${domain}:${String(item.roundId).trim().toLowerCase()}` });
  const name = normalizeName(item.projectName);
  if (name) keys.push({ type: "name_only", value: name });
  return keys;
}

// 判定新 raw item 与既有 event 的关系。
// 返回 { decision: "merge"|"manual_review"|"new_event", matchedKey, reason }
export function decideMerge(item, existingEvent) {
  if (!existingEvent) return { decision: "new_event", matchedKey: null, reason: "no_existing_event" };
  const a = mergeKeys(item), b = mergeKeys(existingEvent);
  const bSet = new Set(b.map((k) => `${k.type}=${k.value}`));
  for (const k of a) {
    if (k.type !== "name_only" && bSet.has(`${k.type}=${k.value}`))
      return { decision: "merge", matchedKey: k, reason: `matched_${k.type}` };
  }
  const nameHit = a.some((k) => k.type === "name_only" && bSet.has(`name_only=${k.value}`));
  if (nameHit) return { decision: "manual_review", matchedKey: null, reason: "same_name_insufficient_evidence" };
  return { decision: "new_event", matchedKey: null, reason: "no_key_match" };
}

// 链上数据确认等级：Pending 不得当确定事实。
export function confirmationLevel({ blockNumber, headBlock, finalizedBlock } = {}) {
  if (blockNumber == null) return "PENDING";
  if (finalizedBlock != null && blockNumber <= finalizedBlock) return "FINALIZED";
  if (headBlock != null && blockNumber <= headBlock) return "CONFIRMED";
  return "PENDING";
}
