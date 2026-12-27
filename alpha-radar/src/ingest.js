// T05: merge engine, Raw Item -> Event -> Project (minimum runnable chain).
// Reuses src/merge.js pure functions (keys/decideMerge) and the 0001 DDL
// uniqueness rules via src/repository.js. Rules enforced here:
//  - raw_items append-only; identical content_hash = duplicate delivery,
//    no second event, no overwrite.
//  - strong keys (chain_contract / domain_round) auto-merge into the
//    existing event; the new raw item is linked as extra evidence.
//  - name_only match NEVER auto-merges: raw item is stored unlinked and
//    returned as manual_review with candidate event ids.
//  - no match: resolve/create project, create event in DETECTED, register
//    keys, link raw as primary source, write initial state log.
//  - strong-key race (two writers create simultaneously): the loser
//    deletes its orphan event and merges into the winner.
// External payloads are untrusted data: fields are validated against the
// DDL enums, missing data stays null, nothing is invented.
import { createHash } from "node:crypto";
import { mergeKeys, normalizeAddress, normalizeDomain, normalizeName } from "./merge.js";

export const SOURCE_TYPES = ["onchain", "launchpad", "github", "official_api",
                             "testnet", "social", "exchange"];
export const MODULES = ["launch", "onchain_radar"];
export const EVENT_TYPES = ["ido", "fair_launch", "listing", "launchpool", "points",
  "contract_deploy", "token_create", "nft_mint", "liquidity", "migration",
  "testnet", "ai_agent", "other"];
export const CONFIRMATIONS = ["PENDING", "CONFIRMED", "FINALIZED"];

export class IngestValidationError extends Error {
  constructor(reasons) {
    super(`invalid ingest input: ${reasons.join(", ")}`);
    this.name = "IngestValidationError";
    this.reasons = reasons;
  }
}

// Canonical JSON (sorted keys) so hash is stable across key orderings.
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

export function contentHash(input) {
  // T38: mirror is delivery metadata, not content — same status via
  // another X mirror must hash identically and dedup.
  const { mirror: _mirror, ...payload } = input.payload || {};
  const material = {
    source_type: input.sourceType, source_name: input.sourceName,
    external_id: input.externalId ?? null,
    content_version: input.contentVersion ?? 1,
    payload,
  };
  return createHash("sha256").update(canonicalJson(material)).digest("hex");
}

function validateRaw(input) {
  const reasons = [];
  if (!SOURCE_TYPES.includes(input.sourceType)) reasons.push("bad_source_type");
  if (!input.sourceName || typeof input.sourceName !== "string") reasons.push("missing_source_name");
  if (!input.payload || typeof input.payload !== "object" || Array.isArray(input.payload))
    reasons.push("payload_must_be_object");
  if (input.confirmation && !CONFIRMATIONS.includes(input.confirmation))
    reasons.push("bad_confirmation");
  if (input.contentVersion != null &&
      (!Number.isInteger(input.contentVersion) || input.contentVersion < 1))
    reasons.push("bad_content_version");
  if (input.contractAddress && !normalizeAddress(input.contractAddress))
    reasons.push("bad_contract_address");
  return reasons;
}

function validateEventFields(input) {
  const reasons = [];
  if (!MODULES.includes(input.module)) reasons.push("bad_module");
  if (!EVENT_TYPES.includes(input.eventType)) reasons.push("bad_event_type");
  if (!input.title && !input.projectName) reasons.push("missing_title_or_project_name");
  return reasons;
}

const orNull = (v) => (v === undefined ? null : v);

export async function ingest(repo, input = {}) {
  const rawReasons = validateRaw(input);
  if (rawReasons.length) throw new IngestValidationError(rawReasons);

  const hash = contentHash(input);
  const { row: raw, inserted } = await repo.insertRawItem({
    source_type: input.sourceType,
    source_name: input.sourceName,
    source_url: orNull(input.sourceUrl),
    external_id: orNull(input.externalId),
    content_hash: hash,
    payload: input.payload,
    chain: input.chain ? String(input.chain).toLowerCase() : null,
    block_number: orNull(input.blockNumber),
    block_hash: orNull(input.blockHash),
    log_index: orNull(input.logIndex),
    content_version: input.contentVersion ?? 1,
    block_time: orNull(input.blockTime),
    source_time: orNull(input.sourceTime),
    confirmation: input.confirmation ?? "PENDING",
  });
  if (!inserted) {
    return { status: "duplicate_raw", rawItemId: raw?.id ?? null,
             eventId: raw ? await repo.findEventIdByRawItem(raw.id) : null,
             projectId: null, matchedKey: null, candidateEventIds: [] };
  }

  const keys = mergeKeys(input);
  const strongKeys = keys.filter((k) => k.type !== "name_only");

  // Strong-key merge into existing event.
  for (const k of strongKeys) {
    const existing = await repo.findEventByKey(k.type, k.value);
    if (existing) {
      await repo.linkEventSource({ event_id: existing.id, raw_item_id: raw.id,
        role: input.role ?? "evidence", source_grade: orNull(input.sourceGrade) });
      if (existing.project_id) await repo.touchProject(existing.project_id);
      return { status: "merged", rawItemId: raw.id, eventId: existing.id,
               projectId: existing.project_id ?? null, matchedKey: k, candidateEventIds: [] };
    }
  }

  // Name-only: never auto-merge. T55: only when there is no
  // chain_contract strong key; with one, strong-key miss above
  // proves a new contract, so same-name tokens create a new event.
  const nameKey = keys.find((k) => k.type === "name_only");
  const hasChainContract = keys.some((k) => k.type === "chain_contract");
  if (nameKey && !hasChainContract) {
    const candidates = await repo.findEventsByNameKey(nameKey.value);
    if (candidates.length)
      return { status: "manual_review", rawItemId: raw.id, eventId: null, projectId: null,
               matchedKey: null, candidateEventIds: candidates.map((e) => e.id) };
  }

  // New event path: event fields are required only here.
  const eventReasons = validateEventFields(input);
  if (eventReasons.length) throw new IngestValidationError(eventReasons);

  const officialDomain = normalizeDomain(input.officialDomain || input.officialUrl);
  const nameNormalized = normalizeName(input.projectName) || normalizeName(input.title);
  let project = await repo.findProject({ nameNormalized, officialDomain });
  if (!project) {
    project = await repo.createProject({
      name: input.projectName || input.title,
      name_normalized: nameNormalized,
      official_domain: officialDomain,
      category: orNull(input.category),
    });
  }

  const event = await repo.createEvent({
    project_id: project.id,
    module: input.module,
    event_type: input.eventType,
    title: input.title || input.projectName,
    chain: input.chain ? String(input.chain).toLowerCase() : null,
    contract_address: normalizeAddress(input.contractAddress),
    official_domain: officialDomain,
    round_id: input.roundId ? String(input.roundId).trim().toLowerCase() : null,
    starts_at: orNull(input.startsAt),
    deadline_at: orNull(input.deadlineAt),
    claim_at: orNull(input.claimAt),
    unlock_at: orNull(input.unlockAt),
    participation: orNull(input.participation),
    reward: orNull(input.reward),
  });

  try {
    await repo.addEventKeys(event.id, keys);
  } catch (err) {
    if (err && err.code === "23505") {
      // Lost a strong-key race: drop orphan, merge into the winner.
      await repo.deleteEvent(event.id);
      for (const k of strongKeys) {
        const winner = await repo.findEventByKey(k.type, k.value);
        if (winner) {
          await repo.linkEventSource({ event_id: winner.id, raw_item_id: raw.id,
            role: input.role ?? "evidence", source_grade: orNull(input.sourceGrade) });
          return { status: "merged", rawItemId: raw.id, eventId: winner.id,
                   projectId: winner.project_id ?? null, matchedKey: k, candidateEventIds: [] };
        }
      }
    }
    throw err;
  }

  await repo.linkEventSource({ event_id: event.id, raw_item_id: raw.id,
    role: "primary", source_grade: orNull(input.sourceGrade) });
  await repo.addStateLog({ event_id: event.id, from_state: null, to_state: "DETECTED",
                           reason: "ingest_new_event", actor: "system" });
  await repo.touchProject(project.id);

  return { status: "created", rawItemId: raw.id, eventId: event.id,
           projectId: project.id, matchedKey: null, candidateEventIds: [] };
}
