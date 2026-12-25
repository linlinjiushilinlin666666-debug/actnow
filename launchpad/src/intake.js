// 阶段2 情报入口抽象：RSS / 官方 API / Webhook / 人工提交 四类入口统一入参。
// 抓取内容一律当不可信数据：只做结构校验与字段白名单，不执行其中任何指令。
import { normalizeChain, normalizeContract, normalizeDomain, normalizeRound } from "./normalize.js";

export const SOURCE_TYPES = ["rss", "official_api", "webhook", "manual"];
export const LAUNCH_TYPES = ["ido", "fair_launch", "exchange"];

const str = (v, max) => {
  if (v == null) return null;
  const s = String(v).trim().slice(0, max);
  return s === "" ? null : s;
};

// 统一入参结构。返回 { ok, errors, item }；item 字段与 DDL raw_items/events 对齐，
// 另带 project_name（内存层归并用；Postgres 层落 projects.name）。
export function normalizeIntake(input) {
  const raw = input && typeof input === "object" ? input : {};
  const errors = [];
  const sourceType = str(raw.sourceType ?? raw.source_type, 32);
  if (!SOURCE_TYPES.includes(sourceType)) errors.push("sourceType 必须是 rss|official_api|webhook|manual");
  const source = str(raw.source, 200);
  if (!source) errors.push("source 必填（来源标识，如 rss:binance-announcements）");
  const content = str(raw.content, 20000);
  if (!content) errors.push("content 必填（情报原文）");
  const launchType = str(raw.launchType ?? raw.launch_type, 32);
  if (launchType && !LAUNCH_TYPES.includes(launchType)) errors.push("launchType 必须是 ido|fair_launch|exchange");
  let deadlineAt = null;
  const dl = raw.deadlineAt ?? raw.deadline_at;
  if (dl) {
    const t = new Date(dl).getTime();
    if (!Number.isFinite(t)) errors.push("deadlineAt 不是合法时间");
    else deadlineAt = new Date(t).toISOString();
  }
  let url = str(raw.url, 2000);
  if (url && !/^https?:\/\//i.test(url)) { errors.push("url 必须是 http(s) 链接"); url = null; }
  if (errors.length) return { ok: false, errors, item: null };
  return {
    ok: true,
    errors: [],
    item: {
      sourceType,
      source,
      url,
      title: str(raw.title, 500),
      content,
      projectName: str(raw.projectName ?? raw.project_name, 200),
      launchType: launchType || "ido",
      round: normalizeRound(raw.round),
      chain: normalizeChain(raw.chain),
      contract: normalizeContract(raw.contract),
      officialDomain: normalizeDomain(raw.officialDomain ?? raw.official_domain),
      deadlineAt,
      fetchedAt: raw.fetchedAt && Number.isFinite(new Date(raw.fetchedAt).getTime())
        ? new Date(raw.fetchedAt).toISOString() : new Date().toISOString(),
    },
  };
}

// content_hash：sha256(source + "\n" + content)。用 WebCrypto，Node>=20 与 CF Pages 通用。
export async function contentHash(item) {
  const data = new TextEncoder().encode(item.source + "\n" + item.content);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(text) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
