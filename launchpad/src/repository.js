// 阶段2 数据操作层：内存仓库（单测/骨架用）+ 与 Postgres 实现共用的接口签名。
// 真实 SQL 待 Supabase 连接串就位后在 db.js 的 Postgres 仓库实现，方法名保持一致：
//   rawItems.insert / findByHash, events.create / get / list, eventKeys.add / lookup,
//   assessments.insert / latestForEvent, decisions.insert, outcomes.insert,
//   taskLogs.append, tasks.get / listWaiting, ingest(item)（归并入口）
// 归并规则复用 normalize.js mergeDecision：
//   强键（链+合约 / 域名+轮次）命中自动并；后补合约可归并并补键；
//   仅同名不自动合并，进人工复核队列；content_hash 相同原样重发直接去重。
import { eventKeysFor, mergeDecision } from "./normalize.js";
import { contentHash } from "./intake.js";

const normName = (s) => (s ? String(s).trim().toLowerCase().replace(/\s+/g, " ") : null);

export function createMemoryRepository() {
  let seq = 0;
  const nextId = () => ++seq;
  const rawItems = new Map();      // id -> row
  const rawByHash = new Map();     // content_hash -> id
  const events = new Map();        // id -> row
  const eventKeys = new Map();     // `${key_type}:${key_value}` -> event_id
  const assessments = [];
  const decisions = [];
  const outcomes = [];
  const taskLogs = [];
  const tasks = new Map();
  const reviewQueue = [];          // 仅同名人工复核

  const keysOf = (eventId) =>
    [...eventKeys.entries()].filter(([, eid]) => eid === eventId)
      .map(([k]) => { const i = k.indexOf(":"); return { key_type: k.slice(0, i), key_value: k.slice(i + 1) }; });

  function addKeys(eventId, item) {
    const added = [];
    for (const k of eventKeysFor(item)) {
      const mapKey = k.key_type + ":" + k.key_value;
      if (!eventKeys.has(mapKey)) { eventKeys.set(mapKey, eventId); added.push(k); }
    }
    return added;
  }

  const repo = {
    kind: "memory",
    rawItems: {
      async insert(row) {
        if (rawByHash.has(row.content_hash)) return { inserted: false, duplicateOf: rawByHash.get(row.content_hash) };
        const id = nextId();
        rawItems.set(id, { id, event_id: null, ...row });
        rawByHash.set(row.content_hash, id);
        return { inserted: true, id };
      },
      async findByHash(hash) { const id = rawByHash.get(hash); return id ? rawItems.get(id) : null; },
      async attachToEvent(rawId, eventId) { const r = rawItems.get(rawId); if (r) r.event_id = eventId; return r || null; },
      async list() { return [...rawItems.values()]; },
    },
    events: {
      async create(item) {
        const id = nextId();
        const now = new Date().toISOString();
        const ev = {
          id, project_name: item.projectName || null, launch_type: item.launchType,
          round: item.round, chain: item.chain, contract: item.contract,
          official_domain: item.officialDomain, deadline_at: item.deadlineAt,
          version: 1, status: "Discovered", created_at: now, updated_at: now,
        };
        events.set(id, ev);
        addKeys(id, item);
        return ev;
      },
      async get(id) { return events.get(id) || null; },
      async list() { return [...events.values()]; },
    },
    eventKeys: {
      async add(eventId, item) { return addKeys(eventId, item); },
      async lookup(keyType, keyValue) { return eventKeys.get(keyType + ":" + keyValue) ?? null; },
      async forEvent(eventId) { return keysOf(eventId); },
      async sets() {
        const contractKeys = new Set(), domainRoundKeys = new Set();
        for (const k of eventKeys.keys()) {
          if (k.startsWith("contract:")) contractKeys.add(k.slice(9));
          else if (k.startsWith("domain_round:")) domainRoundKeys.add(k.slice(13));
        }
        return { contractKeys, domainRoundKeys };
      },
    },
    assessments: {
      async insert(row) { const r = { id: nextId(), created_at: new Date().toISOString(), ...row }; assessments.push(r); return r; },
      async latestForEvent(eventId) {
        const list = assessments.filter((a) => a.event_id === eventId);
        return list.length ? list[list.length - 1] : null;
      },
    },
    decisions: {
      async insert(row) { const r = { id: nextId(), decided_at: new Date().toISOString(), ...row }; decisions.push(r); return r; },
      async list() { return [...decisions]; },
    },
    outcomes: {
      async insert(row) { const r = { checked_at: new Date().toISOString(), ...row }; outcomes.push(r); return r; },
      async list() { return [...outcomes]; },
    },
    taskLogs: {
      async append(row) { const r = { id: nextId(), at: new Date().toISOString(), ...row }; taskLogs.push(r); return r; },
      async list() { return [...taskLogs]; },
    },
    tasks: {
      async upsert(row) { tasks.set(row.id, { ...tasks.get(row.id), ...row }); return tasks.get(row.id); },
      async get(id) { return tasks.get(id) || null; },
      async listWaiting() { return [...tasks.values()].filter((t) => t.state === "WAITING"); },
    },
    reviewQueue: { async list() { return [...reviewQueue]; } },

    // 情报归并入口：item 为 normalizeIntake 产出的统一结构。
    // 返回 { action: duplicate|merge|manual_review|create, eventId, rawId, via, versionBumped }
    async ingest(item) {
      const hash = await contentHash(item);
      const dup = await repo.rawItems.findByHash(hash);
      if (dup) return { action: "duplicate", eventId: dup.event_id, rawId: dup.id, via: "content_hash", versionBumped: false };

      const existing = await repo.eventKeys.sets();
      const name = normName(item.projectName);
      const nameMatch = !!name && [...events.values()].some((e) => normName(e.project_name) === name);
      const decision = mergeDecision({ ...item, nameMatch }, existing);

      const ins = await repo.rawItems.insert({
        source: item.source, url: item.url, content: item.content,
        content_hash: hash, fetched_at: item.fetchedAt,
      });

      if (decision.action === "merge") {
        const keys = eventKeysFor(item);
        const hit = decision.via === "chain_contract"
          ? keys.find((k) => k.key_type === "contract")
          : keys.find((k) => k.key_type === "domain_round");
        const eventId = await repo.eventKeys.lookup(hit.key_type, hit.key_value);
        const ev = events.get(eventId);
        // 后补合约/域名/截止：补键并升版本；仅换文案不升版本（DDL 约定）。
        let versionBumped = false;
        if (item.contract && !ev.contract) { ev.contract = item.contract; ev.chain = ev.chain || item.chain; versionBumped = true; }
        if (item.officialDomain && !ev.official_domain) { ev.official_domain = item.officialDomain; versionBumped = true; }
        if (item.deadlineAt && item.deadlineAt !== ev.deadline_at) { ev.deadline_at = item.deadlineAt; versionBumped = true; }
        addKeys(eventId, item);
        if (versionBumped) ev.version += 1;
        ev.updated_at = new Date().toISOString();
        await repo.rawItems.attachToEvent(ins.id, eventId);
        return { action: "merge", eventId, rawId: ins.id, via: decision.via, versionBumped };
      }

      if (decision.action === "manual_review") {
        reviewQueue.push({ rawId: ins.id, projectName: item.projectName, reason: "name_only", at: new Date().toISOString() });
        return { action: "manual_review", eventId: null, rawId: ins.id, via: "name_only", versionBumped: false };
      }

      const ev = await repo.events.create(item);
      await repo.rawItems.attachToEvent(ins.id, ev.id);
      return { action: "create", eventId: ev.id, rawId: ins.id, via: null, versionBumped: false };
    },
  };
  return repo;
}
