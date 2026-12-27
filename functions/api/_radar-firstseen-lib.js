// 雷达首次捕获时间跨会话持久化（P6-1）：复用 kvdb.io 同 bucket（与
// agent-tasks/presence/新闻历史同一 bucket），新 key radar-dogs-firstseen-v1，
// 不新绑 Cloudflare KV、不新申请桶。主键 chain:address（EVM 地址小写、
// Solana base58 大小写敏感不折叠），值为首次捕获 ISO 时间字符串。
// map 只保留近 500 条（按首次时间淘汰最旧）；读/写失败不阻断调用方，
// 返回 ok:false，调用方回退会话内时间并标「首次捕获时间待接入」，不编时间戳。
// kvdb 对 Cloudflare 出口有 429 前科：单次尝试不连打重试，isolate 内缓存
// 60 秒（读命中缓存、写后更新缓存），新 key 才写库。
const KV_BASE = "https://kvdb.io/ECbA2cUeQ6NNwHRrKN7ezo";
const FIRSTSEEN_URL = KV_BASE + "/radar-dogs-firstseen-v1";
const TTL_SEC = 30 * 24 * 3600;
const MAX_ENTRIES = 500;
export const FIRSTSEEN_CHAINS = ["solana", "bsc", "base", "ethereum"];

let cacheMap = null;
let cacheAt = 0;

export function firstSeenKey(chain, address) {
  if (!FIRSTSEEN_CHAINS.includes(chain) || !address) return null;
  const addr = String(address).trim();
  if (!/^[A-Za-z0-9]{20,64}$/.test(addr)) return null;
  return chain + ":" + (chain === "solana" ? addr : addr.toLowerCase());
}

async function kvFetch(url, init) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal,
      headers: { "User-Agent": "Mozilla/5.0 ActNow", "Cache-Control": "no-cache" } });
  } finally { clearTimeout(timer); }
}

async function readMap() {
  if (cacheMap && Date.now() - cacheAt < 60000) return cacheMap;
  const r = await kvFetch(FIRSTSEEN_URL + "?t=" + Date.now());
  if (r.status === 404) { cacheMap = {}; cacheAt = Date.now(); return cacheMap; }
  if (!r.ok) throw new Error("kvdb-http-" + r.status);
  const d = JSON.parse(await r.text());
  cacheMap = (d && typeof d === "object" && !Array.isArray(d)) ? d : {};
  cacheAt = Date.now();
  return cacheMap;
}

function prune(map) {
  const entries = Object.entries(map)
    .filter(([, v]) => typeof v === "string" && isFinite(Date.parse(v)))
    .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]));
  const kept = {};
  for (const [k, v] of entries.slice(0, MAX_ENTRIES)) kept[k] = v;
  return kept;
}

/* keys: ["chain:address", ...]（已校验或待校验均可，非法键丢弃，上限 80）。
   返回 { ok, firstSeen: {key: msEpoch}, added, error }。
   已有键回填原首次时间；新键记当前时间并写回（写失败 ok:false，
   本轮新键不回填，避免把未落库的时间冒充跨会话时间）。 */
export async function resolveFirstSeen(keys) {
  const wanted = Array.from(new Set((keys || [])
    .map((k) => {
      const i = String(k || "").indexOf(":");
      return i > 0 ? firstSeenKey(String(k).slice(0, i), String(k).slice(i + 1)) : null;
    })
    .filter(Boolean))).slice(0, 80);
  if (!wanted.length) return { ok: true, firstSeen: {}, added: 0, error: null };
  try {
    const map = Object.assign({}, await readMap()); // 副本：写失败不污染 isolate 缓存
    const nowIso = new Date().toISOString();
    const fresh = wanted.filter((k) => !map[k]);
    if (fresh.length) {
      fresh.forEach((k) => { map[k] = nowIso; });
      const kept = prune(map);
      const w = await kvFetch(FIRSTSEEN_URL + "?ttl=" + TTL_SEC,
        { method: "PUT", body: JSON.stringify(kept) });
      if (!w.ok) throw new Error("kvdb-put-http-" + w.status);
      cacheMap = kept; cacheAt = Date.now();
    }
    const firstSeen = {};
    wanted.forEach((k) => {
      const ms = Date.parse((cacheMap || map)[k] || "");
      if (isFinite(ms)) firstSeen[k] = ms;
    });
    return { ok: true, firstSeen, added: fresh.length, error: null };
  } catch (e) {
    return { ok: false, firstSeen: {}, added: 0,
      error: String((e && e.message) || e) };
  }
}

/* 给信号列表回填 firstSeenAt(ms)+firstSeenSource="kv"；失败时不写假值，
   信号保持无 firstSeenAt，前端回退会话内并标待接入。 */
export async function annotateFirstSeen(signals) {
  const list = signals || [];
  const res = await resolveFirstSeen(
    list.map((s) => firstSeenKey(s.chain, s.address)).filter(Boolean));
  if (res.ok) {
    list.forEach((s) => {
      const k = firstSeenKey(s.chain, s.address);
      if (k && res.firstSeen[k]) {
        s.firstSeenAt = res.firstSeen[k];
        s.firstSeenSource = "kv";
      }
    });
  }
  return { ok: res.ok, added: res.added, error: res.error };
}

// Round4: 打狗 last-good 快照持久化(kvdb跨机房),Cache API按colo失效致429时502空返回。
const SNAP_URL = KV_BASE + "/radar-dogs-snapshot-v1";
let snapSavedAt = 0;
export async function saveDogsSnapshot(body) {
  if (Date.now() - snapSavedAt < 300000) return { ok: true, skipped: true };
  try {
    const slim = { cachedAt: Date.now(), fetchedAt: body.fetchedAt,
      sourcesStatus: body.sourcesStatus, chainStatus: body.chainStatus,
      signals: (body.signals || []).slice(0, 80) };
    const w = await kvFetch(SNAP_URL + "?ttl=" + 7 * 24 * 3600,
      { method: "PUT", body: JSON.stringify(slim) });
    if (!w.ok) throw new Error("kvdb-put-http-" + w.status);
    snapSavedAt = Date.now(); return { ok: true };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
}
export async function readDogsSnapshot(maxAgeMs) {
  try {
    const r = await kvFetch(SNAP_URL + "?t=" + Date.now());
    if (!r.ok) return null;
    const d = JSON.parse(await r.text());
    if (!d || !Array.isArray(d.signals) || !d.signals.length) return null;
    if (Date.now() - Number(d.cachedAt || 0) > (maxAgeMs || 6 * 3600000)) return null;
    return d;
  } catch { return null; }
}
