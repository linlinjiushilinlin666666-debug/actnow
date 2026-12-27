// T05: data access layer. One interface, two implementations:
//  - createMemoryRepository(): in-process, for unit tests / local dry runs.
//    Enforces the same uniqueness rules as db/migrations/0001_init.sql
//    (raw_items.content_hash unique, event_keys strong keys unique,
//     event_sources (event_id, raw_item_id) unique, raw_items append-only).
//  - createPostgrestRepository({ url, serviceRoleKey, schema, fetchImpl }):
//    Supabase Data API (PostgREST) against the alpha_radar schema.
//    Credentials are injected by the caller from process.env; this module
//    never hardcodes, logs, or returns them. raw_items is insert/select
//    only here too (no update/delete methods exist for it).
//
// Interface (all async):
//   insertRawItem(row)            -> { row, inserted }   (dup hash: inserted=false)
//   findEventIdByRawItem(rawId)   -> eventId | null
//   findEventByKey(type, value)   -> event | null
//   findEventsByNameKey(value)    -> event[]
//   findProject({nameNormalized, officialDomain}) -> project | null
//   createProject(row)            -> project
//   touchProject(id, atIso)       -> void
//   createEvent(row)              -> event
//   deleteEvent(id)               -> void   (orphan cleanup after key race only)
//   addEventKeys(eventId, keys)   -> void   (throws {code:'23505'} on strong-key clash)
//   linkEventSource(row)          -> { inserted }
//   addStateLog(row)              -> void
//   transitionEvent({eventId, from, to, stateVersion, reason, actor}) -> boolean
//   getEvent(id) -> event|null ; listEventSources(eventId) -> [{...link, raw}]
//   addRiskCheck(row) -> row ; listRiskChecks(eventId) -> row[]
//   addScore(row) -> row (unique event/version/score_version) ; listScores(eventId)
//   addNotification(row) -> {row, inserted} (dup dedup_key: inserted=false)
//   listNotifications(eventId) ; listQueuedNotifications(limit)
//   updateNotification(id, patch) -> void
//   addDecision(row) -> row ; listDecisions(eventId) -> row[]
//   addExecution(row) -> row ; getExecution(id) ; listExecutions(eventId)
//   updateExecution(id, patch) -> void
//   addHealth(row) -> row ; listHealth(component) -> row[]
//   getCursor(sourceName) -> row|null ; upsertCursor(row) -> row

export class RepositoryError extends Error {
  constructor(message, { status = null, code = null } = {}) {
    super(message);
    this.name = "RepositoryError";
    this.status = status;
    this.code = code;
  }
}

const STRONG = new Set(["chain_contract", "domain_round"]);

export function createMemoryRepository() {
  const rawByHash = new Map(), rawById = new Map();
  const projects = new Map(), events = new Map();
  const keys = [], sources = [], stateLogs = [], riskChecks = [], scores = [], notifications = [];
  const decisions = [], executions = [], executionAudits = [], snapshotRuns = [], health = [], cursors = new Map();
  let seq = 0;
  const nextId = () => ++seq;

  return {
    kind: "memory",
    _dump: () => ({ raw: [...rawById.values()], projects: [...projects.values()],
                     events: [...events.values()], keys, sources, stateLogs, riskChecks, scores, notifications, decisions, executions, executionAudits, snapshotRuns, health, cursors: [...cursors.values()] }),

    async insertRawItem(row) {
      const existing = rawByHash.get(row.content_hash);
      if (existing) return { row: existing, inserted: false };
      const stored = { id: nextId(), detected_at: new Date().toISOString(), ...row };
      rawByHash.set(row.content_hash, stored);
      rawById.set(stored.id, stored);
      return { row: stored, inserted: true };
    },
    async findEventIdByRawItem(rawId) {
      const hit = sources.find((s) => s.raw_item_id === rawId);
      return hit ? hit.event_id : null;
    },
    async findEventByKey(type, value) {
      const hit = keys.find((k) => k.key_type === type && k.key_value === value);
      return hit ? events.get(hit.event_id) ?? null : null;
    },
    async findEventsByNameKey(value) {
      return keys.filter((k) => k.key_type === "name_only" && k.key_value === value)
                 .map((k) => events.get(k.event_id)).filter(Boolean);
    },
    async findProject({ nameNormalized, officialDomain }) {
      for (const p of projects.values()) {
        if (officialDomain && p.official_domain === officialDomain) return p;
        if (!officialDomain && p.name_normalized === nameNormalized && !p.official_domain) return p;
      }
      return null;
    },
    async createProject(row) {
      const now = new Date().toISOString();
      const p = { id: nextId(), status: "active", first_seen_at: now, last_seen_at: now, ...row };
      projects.set(p.id, p);
      return p;
    },
    async touchProject(id, atIso) {
      const p = projects.get(id);
      if (p) p.last_seen_at = atIso || new Date().toISOString();
    },
    async createEvent(row) {
      const now = new Date().toISOString();
      const e = { id: nextId(), state: "DETECTED", state_version: 1, version: 1,
                  detected_at: now, ...row };
      events.set(e.id, e);
      return e;
    },
    async deleteEvent(id) {
      events.delete(id);
      for (let i = keys.length - 1; i >= 0; i--) if (keys[i].event_id === id) keys.splice(i, 1);
      for (let i = sources.length - 1; i >= 0; i--) if (sources[i].event_id === id) sources.splice(i, 1);
    },
    async addEventKeys(eventId, newKeys) {
      for (const k of newKeys) {
        if (STRONG.has(k.type) &&
            keys.some((x) => x.key_type === k.type && x.key_value === k.value && x.event_id !== eventId))
          throw new RepositoryError(`strong key clash: ${k.type}`, { code: "23505" });
      }
      for (const k of newKeys)
        if (!keys.some((x) => x.event_id === eventId && x.key_type === k.type && x.key_value === k.value))
          keys.push({ id: nextId(), event_id: eventId, key_type: k.type, key_value: k.value });
    },
    async linkEventSource(row) {
      if (sources.some((s) => s.event_id === row.event_id && s.raw_item_id === row.raw_item_id))
        return { inserted: false };
      sources.push({ id: nextId(), role: "evidence", ...row });
      return { inserted: true };
    },
    async addStateLog(row) { stateLogs.push({ id: nextId(), actor: "system", ...row }); },
    async transitionEvent({ eventId, from, to, stateVersion, reason, actor }) {
      const e = events.get(eventId);
      if (!e || e.state !== from || e.state_version !== stateVersion) return false;
      e.state = to; e.state_version += 1;
      stateLogs.push({ id: nextId(), event_id: eventId, from_state: from, to_state: to,
                       reason: reason ?? null, actor: actor ?? "system" });
      return true;
    },
    async getEvent(id) { return events.get(id) ?? null; },
    async listRecentContractEvents(limit = 5, chains = null) {
      const wanted = chains?.length ? chains : ["bnb"];
      return [...events.values()]
        .filter((e) => e.contract_address &&
          (wanted.includes(e.chain) || (!e.chain && wanted.includes("bnb"))) &&
          ["token_create", "migration", "liquidity"].includes(e.event_type))
        .sort((a, b) => (a.event_type === "token_create" ? 0 : 1) -
          (b.event_type === "token_create" ? 0 : 1) || b.id - a.id)
        .slice(0, limit);
    },
    async listPendingEvents({ limit = 20, source = null } = {}) {
      let rows = [...events.values()]
        .filter((e) => ["DETECTED", "VERIFYING", "CONFIRMED"].includes(e.state));
      if (source) {
        const ids = new Set(sources
          .filter((x) => rawById.get(x.raw_item_id)?.source_name === source)
          .map((x) => x.event_id));
        rows = rows.filter((e) => ids.has(e.id));
      }
      return rows.sort((a, b) => b.id - a.id).slice(0, limit);
    },
    async listEventSources(eventId) {
      return sources.filter((x) => x.event_id === eventId)
        .map((x) => ({ ...x, raw: rawById.get(x.raw_item_id) ?? null }));
    },
    async addRiskCheck(row) {
      const r = { id: nextId(), checked_at: new Date().toISOString(), flags: {}, ...row };
      riskChecks.push(r); return r;
    },
    async listRiskChecks(eventId) { return riskChecks.filter((x) => x.event_id === eventId); },
    async addScore(row) {
      if (scores.some((x) => x.event_id === row.event_id &&
          x.event_version === row.event_version && x.score_version === row.score_version))
        throw new RepositoryError("score version clash", { code: "23505" });
      const r = { id: nextId(), scored_at: new Date().toISOString(), ...row };
      scores.push(r); return r;
    },
    async listScores(eventId) {
      return scores.filter((x) => x.event_id === eventId)
        .sort((a, b) => a.score_version - b.score_version);
    },
    async addNotification(row) {
      if (row.dedup_key) {
        const existing = notifications.find((x) => x.dedup_key === row.dedup_key);
        if (existing) return { row: existing, inserted: false };
      }
      const r = { id: nextId(), status: "queued", alert_reason: "initial",
                  created_at: new Date().toISOString(), ...row };
      notifications.push(r); return { row: r, inserted: true };
    },
    async listNotifications(eventId) {
      return notifications.filter((x) => x.event_id === eventId);
    },
    async listQueuedNotifications(limit = 50, channels = null) {
      return notifications.filter((x) => x.status === "queued" &&
        (!channels?.length || channels.includes(x.channel)))
        .slice(0, limit);
    },
    async updateNotification(id, patch) {
      const r = notifications.find((x) => x.id === id);
      if (r) Object.assign(r, patch);
    },
    async addDecision(row) {
      const r = { id: nextId(), decided_by: "owner",
                  created_at: new Date().toISOString(), ...row };
      decisions.push(r); return r;
    },
    async listDecisions(eventId) {
      return decisions.filter((x) => x.event_id === eventId);
    },
    async addExecution(row) {
      const now = new Date().toISOString();
      const r = { id: nextId(), status: "draft", created_at: now, updated_at: now, ...row };
      executions.push(r); return r;
    },
    async getExecution(id) { return executions.find((x) => x.id === id) ?? null; },
    async listExecutions(eventId) {
      return executions.filter((x) => x.event_id === eventId);
    },
    async updateExecution(id, patch) {
      const r = executions.find((x) => x.id === id);
      if (r) Object.assign(r, patch, { updated_at: new Date().toISOString() });
    },
    async addExecutionAudit(row) {
      const r = { id: nextId(), actor: "owner", detail: {},
        created_at: new Date().toISOString(), ...row };
      executionAudits.push(r); return r;
    },
    async listExecutionAudits(executionId) {
      return executionAudits.filter((x) => x.execution_id === executionId);
    },
    async listExpiredCandidates(nowIso) {
      return executions.filter((x) =>
        ["draft", "pending_confirm"].includes(x.status) &&
        x.deadline_at && x.deadline_at <= nowIso);
    },
    async listAllExecutions({ status = null, limit = 20 } = {}) {
      return executions.filter((x) => !status || x.status === status)
        .slice(-limit);
    },
    async insertSnapshotRun(row) {
      const r = { id: nextId(), created_at: new Date().toISOString(), ...row };
      snapshotRuns.push(r); return r;
    },
    async getLatestOkSnapshotRun(targetId) {
      return [...snapshotRuns].reverse()
        .find((x) => x.target_id === targetId && x.status === "ok") ?? null;
    },
    async listSnapshotRuns({ targetId = null, limit = 20 } = {}) {
      return snapshotRuns
        .filter((x) => !targetId || x.target_id === targetId)
        .slice(-limit).reverse();
    },
    async addHealth(row) {
      const r = { id: nextId(), checked_at: new Date().toISOString(), ...row };
      health.push(r); return r;
    },
    async listHealth(component) {
      return health.filter((x) => !component || x.component === component);
    },
    async getCursor(sourceName) { return cursors.get(sourceName) ?? null; },
    async upsertCursor(row) {
      const r = { updated_at: new Date().toISOString(), ...row };
      cursors.set(row.source_name, r); return r;
    },
  };
}

export function createPostgrestRepository({ url, serviceRoleKey, schema = "alpha_radar",
                                            fetchImpl = globalThis.fetch } = {}) {
  if (!url || !serviceRoleKey)
    throw new RepositoryError("postgrest repository requires url + serviceRoleKey (from env)", { code: "BLOCKED" });
  const base = `${String(url).replace(/\/$/, "")}/rest/v1`;
  const headers = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    "Accept-Profile": schema,
    "Content-Profile": schema,
    "Content-Type": "application/json",
  };

  async function req(method, path, { body, prefer } = {}) {
    const res = await fetchImpl(`${base}/${path}`, {
      method,
      headers: prefer ? { ...headers, Prefer: prefer } : headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* keep null */ }
    if (!res.ok) {
      // PostgREST error body carries code/message only; never echo headers/key.
      const code = data && typeof data === "object" ? data.code ?? null : null;
      throw new RepositoryError(`postgrest ${method} ${path.split("?")[0]} -> ${res.status}`,
                                { status: res.status, code });
    }
    return data;
  }
  const enc = encodeURIComponent;
  const first = (rows) => (Array.isArray(rows) && rows.length ? rows[0] : null);

  return {
    kind: "postgrest",
    async insertRawItem(row) {
      const rows = await req("POST", "raw_items?on_conflict=content_hash",
        { body: row, prefer: "resolution=ignore-duplicates,return=representation" });
      const insertedRow = first(rows);
      if (insertedRow) return { row: insertedRow, inserted: true };
      const existing = first(await req("GET",
        `raw_items?content_hash=eq.${enc(row.content_hash)}&select=*&limit=1`));
      return { row: existing, inserted: false };
    },
    async findEventIdByRawItem(rawId) {
      const hit = first(await req("GET",
        `event_sources?raw_item_id=eq.${enc(rawId)}&select=event_id&limit=1`));
      return hit ? hit.event_id : null;
    },
    async findEventByKey(type, value) {
      const hit = first(await req("GET",
        `event_keys?key_type=eq.${enc(type)}&key_value=eq.${enc(value)}&select=event_id&limit=1`));
      if (!hit) return null;
      return first(await req("GET", `events?id=eq.${enc(hit.event_id)}&select=*&limit=1`));
    },
    async findEventsByNameKey(value) {
      const hits = await req("GET",
        `event_keys?key_type=eq.name_only&key_value=eq.${enc(value)}&select=event_id&limit=20`);
      if (!Array.isArray(hits) || !hits.length) return [];
      const ids = hits.map((h) => h.event_id).join(",");
      return await req("GET", `events?id=in.(${ids})&select=*`);
    },
    async findProject({ nameNormalized, officialDomain }) {
      const q = officialDomain
        ? `projects?official_domain=eq.${enc(officialDomain)}&select=*&limit=1`
        : `projects?name_normalized=eq.${enc(nameNormalized)}&official_domain=is.null&select=*&limit=1`;
      return first(await req("GET", q));
    },
    async createProject(row) {
      return first(await req("POST", "projects", { body: row, prefer: "return=representation" }));
    },
    async touchProject(id, atIso) {
      await req("PATCH", `projects?id=eq.${enc(id)}`,
        { body: { last_seen_at: atIso || new Date().toISOString() }, prefer: "return=minimal" });
    },
    async createEvent(row) {
      return first(await req("POST", "events", { body: row, prefer: "return=representation" }));
    },
    async deleteEvent(id) {
      await req("DELETE", `events?id=eq.${enc(id)}`, { prefer: "return=minimal" });
    },
    async addEventKeys(eventId, newKeys) {
      if (!newKeys.length) return;
      await req("POST", "event_keys", {
        body: newKeys.map((k) => ({ event_id: eventId, key_type: k.type, key_value: k.value })),
        prefer: "return=minimal",
      });
    },
    async linkEventSource(row) {
      const rows = await req("POST", "event_sources?on_conflict=event_id,raw_item_id",
        { body: row, prefer: "resolution=ignore-duplicates,return=representation" });
      return { inserted: Array.isArray(rows) && rows.length > 0 };
    },
    async addStateLog(row) {
      await req("POST", "event_state_logs", { body: row, prefer: "return=minimal" });
    },
    async transitionEvent({ eventId, from, to, stateVersion, reason, actor }) {
      // DB function enforces legal edge + optimistic lock + state log (0001 DDL).
      const out = await req("POST", "rpc/transition_event", {
        body: { p_event_id: eventId, p_from: from, p_to: to,
                p_state_version: stateVersion, p_reason: reason ?? null,
                p_actor: actor ?? "system" },
      });
      return out === true;
    },
    async getEvent(id) {
      return first(await req("GET", `events?id=eq.${enc(id)}&select=*&limit=1`));
    },
    async listRecentContractEvents(limit = 5, chains = null) {
      const wanted = (chains?.length ? chains : ["bnb"])
        .filter((c) => /^[a-z0-9_-]+$/.test(c));
      const chainFilter = wanted.length === 1
        ? `chain=eq.${wanted[0]}` : `chain=in.(${wanted.join(",")})`;
      const lim = Number(limit) || 5;
      const rows = await req("GET",
        `events?contract_address=not.is.null&${chainFilter}&event_type=in.(token_create,migration,liquidity)&select=id,contract_address,chain,event_type,title&order=id.desc&limit=${lim * 4}`);
      return (rows || [])
        .sort((a, b) => (a.event_type === "token_create" ? 0 : 1) -
          (b.event_type === "token_create" ? 0 : 1) || b.id - a.id)
        .slice(0, lim);
    },
    async listPendingEvents({ limit = 20, source = null } = {}) {
      const lim = Math.max(1, Math.min(200, Number(limit) || 20));
      if (!source)
        return await req("GET",
          `events?state=in.(DETECTED,VERIFYING,CONFIRMED)&select=*&order=id.desc&limit=${lim}`);
      const raws = await req("GET",
        `raw_items?source_name=eq.${enc(source)}&select=id&order=id.desc&limit=500`);
      if (!Array.isArray(raws) || !raws.length) return [];
      const links = await req("GET",
        `event_sources?raw_item_id=in.(${raws.map((r) => r.id).join(",")})&select=event_id`);
      const ids = [...new Set((links || []).map((l) => l.event_id))];
      if (!ids.length) return [];
      const rows = await req("GET",
        `events?id=in.(${ids.join(",")})&state=in.(DETECTED,VERIFYING,CONFIRMED)&select=*&order=id.desc&limit=${lim}`);
      return Array.isArray(rows) ? rows : [];
    },
    async listEventSources(eventId) {
      const links = await req("GET",
        `event_sources?event_id=eq.${enc(eventId)}&select=*&order=id.asc`);
      if (!Array.isArray(links) || !links.length) return [];
      const ids = links.map((l) => l.raw_item_id).join(",");
      const raws = await req("GET", `raw_items?id=in.(${ids})&select=*`);
      const byId = new Map((Array.isArray(raws) ? raws : []).map((r) => [r.id, r]));
      return links.map((l) => ({ ...l, raw: byId.get(l.raw_item_id) ?? null }));
    },
    async addRiskCheck(row) {
      return first(await req("POST", "risk_checks", { body: row, prefer: "return=representation" }));
    },
    async listRiskChecks(eventId) {
      return await req("GET", `risk_checks?event_id=eq.${enc(eventId)}&select=*&order=id.asc`);
    },
    async addScore(row) {
      return first(await req("POST", "scores", { body: row, prefer: "return=representation" }));
    },
    async listScores(eventId) {
      return await req("GET",
        `scores?event_id=eq.${enc(eventId)}&select=*&order=score_version.asc`);
    },
    async addNotification(row) {
      // dedup_key unique index is PARTIAL (WHERE dedup_key IS NOT NULL), so
      // PostgREST on_conflict cannot infer it (42P10). Plain POST; on a
      // 409/23505 conflict fetch the existing row by dedup_key.
      try {
        const rows = await req("POST", "notifications",
          { body: row, prefer: "return=representation" });
        return { row: first(rows), inserted: true };
      } catch (e) {
        const conflict = e instanceof RepositoryError &&
          (e.status === 409 || e.code === "23505");
        if (!conflict || !row.dedup_key) throw e;
        const existing = first(await req("GET",
          `notifications?dedup_key=eq.${enc(row.dedup_key)}&select=*&limit=1`));
        if (!existing) throw e;
        return { row: existing, inserted: false };
      }
    },
    async listNotifications(eventId) {
      return await req("GET",
        `notifications?event_id=eq.${enc(eventId)}&select=*&order=id.asc`);
    },
    async listQueuedNotifications(limit = 50, channels = null) {
      const ch = channels?.length
        ? `&channel=in.(${channels.filter((c) =>
            /^[a-z]+$/.test(c)).join(",")})` : "";
      return await req("GET",
        `notifications?status=eq.queued${ch}&select=*&order=id.asc&limit=${enc(limit)}`);
    },
    async updateNotification(id, patch) {
      await req("PATCH", `notifications?id=eq.${enc(id)}`,
        { body: patch, prefer: "return=minimal" });
    },
    async addDecision(row) {
      return first(await req("POST", "decisions", { body: row, prefer: "return=representation" }));
    },
    async listDecisions(eventId) {
      return await req("GET", `decisions?event_id=eq.${enc(eventId)}&select=*&order=id.asc`);
    },
    async addExecution(row) {
      return first(await req("POST", "executions", { body: row, prefer: "return=representation" }));
    },
    async getExecution(id) {
      return first(await req("GET", `executions?id=eq.${enc(id)}&select=*&limit=1`));
    },
    async listExecutions(eventId) {
      return await req("GET", `executions?event_id=eq.${enc(eventId)}&select=*&order=id.asc`);
    },
    async updateExecution(id, patch) {
      await req("PATCH", `executions?id=eq.${enc(id)}`,
        { body: { ...patch, updated_at: new Date().toISOString() }, prefer: "return=minimal" });
    },
    async addExecutionAudit(row) {
      return first(await req("POST", "execution_audit",
        { body: row, prefer: "return=representation" }));
    },
    async listExecutionAudits(executionId) {
      return await req("GET",
        `execution_audit?execution_id=eq.${enc(executionId)}&select=id,execution_id,event_id,action,actor,from_status,to_status,detail,created_at&order=id.asc`);
    },
    async listExpiredCandidates(nowIso) {
      return await req("GET",
        `executions?status=in.(draft,pending_confirm)&deadline_at=lte.${enc(nowIso)}&select=*&order=id.asc&limit=200`);
    },
    async listAllExecutions({ status = null, limit = 20 } = {}) {
      const q = status
        ? `executions?status=eq.${enc(status)}&select=*&order=id.desc&limit=${limit}`
        : `executions?select=*&order=id.desc&limit=${limit}`;
      return await req("GET", q);
    },
    async insertSnapshotRun(row) {
      return first(await req("POST", "snapshot_runs",
        { body: row, prefer: "return=representation" }));
    },
    async getLatestOkSnapshotRun(targetId) {
      return first(await req("GET",
        `snapshot_runs?target_id=eq.${enc(targetId)}&status=eq.ok&select=*&order=id.desc&limit=1`));
    },
    async listSnapshotRuns({ targetId = null, limit = 20 } = {}) {
      const q = targetId
        ? `snapshot_runs?target_id=eq.${enc(targetId)}&select=*&order=id.desc&limit=${limit}`
        : `snapshot_runs?select=*&order=id.desc&limit=${limit}`;
      return await req("GET", q);
    },
    async addHealth(row) {
      return first(await req("POST", "system_health", { body: row, prefer: "return=representation" }));
    },
    async listHealth(component) {
      const q = component ? `system_health?component=eq.${enc(component)}&select=*&order=id.asc`
                          : "system_health?select=*&order=id.asc";
      return await req("GET", q);
    },
    async getCursor(sourceName) {
      return first(await req("GET",
        `source_cursors?source_name=eq.${enc(sourceName)}&select=*&limit=1`));
    },
    async upsertCursor(row) {
      // source_name is the primary key, so on_conflict inference is valid here.
      return first(await req("POST", "source_cursors?on_conflict=source_name",
        { body: row, prefer: "resolution=merge-duplicates,return=representation" }));
    },
  };
}
