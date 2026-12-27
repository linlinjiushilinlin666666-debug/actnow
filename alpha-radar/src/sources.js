// T11+T12: first/second real data-source adapters (stage 2). Only sources
// already running on this site without new keys (functions/api/deals.js):
//  - Binance official announcements public CMS catalog (49/93/128)
//  - OKX official announcements public API (+ new-listings)
//  - Telegram public channels via t.me/s static HTML (no bot token):
//    binance_announcements / binance_cn (official), ROCKYSCRYPTO (kol clue)
//  - X accounts via xcopy.uk RSS mirror (T12): official accounts first,
//    then existing blogger/KOL accounts (X_WOOL_ACCOUNTS in deals.js)
// Keyword/exclude gates and host validation are reused from deals.js.
// External payloads are untrusted: titles/text are stored as data, links
// are only kept on the official host, missing fields stay null, project
// names are NOT invented from titles (title is used verbatim), and a
// source that fails / returns a bad shape is BLOCKED, never "no news".
// Collection writes raw_items -> Event -> Project via src/ingest.js only;
// evaluate/notify stay out of T11 (no alert spam from backfill).
import { ingest } from "./ingest.js";
import { recordHealth, advanceCursor } from "./health.js";

export const EXCLUDE_RE = /will remove|delist|has completed|distribution.*concluded|program has now concluded|maintenance|migration/i;
const BINANCE_KW = /launchpool|megadrop|hodler|airdrop|空投|\balpha\b|\btge\b|trading competition|tournament|奖池|prize pool|share (?:up to )?[\d$]/i;
const OKX_KW = /airdrop|空投|reward|奖励|活动|jumpstart|launchpad|earn|new listing|now available|will launch|to list|上线|上新/i;
const TG_KW = /airdrop|空投|launchpool|megadrop|\balpha\b|whitelist|白名单|\btge\b|\bmint\b|minting|free\s*mint|免费铸造|铸造|\bnft\b|\bnfd\b|铭文|打新|\bvote\b|投票|claim (?:your|the|now|airdrop|rewards?)|领取(?:空投|奖励|积分)|giveaway|奖池|抽奖|交易赛|积分活动|reward|奖励/i;
const TG_PRODUCT_RE = /年化收益率|年化收益|储蓄|定期理财|活期理财|存款利息|理财计划|理财产品|savings product|earn up to|hold .{0,20}to earn|stake to earn yield/i;

export const TG_CHANNELS = [
  { chan: "binance_announcements", name: "币安公告·英文", tier: "official" },
  { chan: "binance_cn", name: "币安公告·中文", tier: "official" },
  { chan: "ROCKYSCRYPTO", name: "Rocky社区通知", tier: "kol" },
];

// T12: verbatim account list from deals.js X_WOOL_ACCOUNTS (2026-12-24
// verified reachable then; re-verified live 2026-12-27, see docs/16).
// Official accounts are graded A (mirror, not the primary announcement),
// blogger/KOL accounts C (clues, never official confirmation).
export const X_ACCOUNTS = [
  { handle: "BinanceWallet", official: true }, { handle: "binance", official: true },
  { handle: "binancezh", official: true }, { handle: "okx", official: true },
  { handle: "Bybit_Official", official: true }, { handle: "BitgetWallet", official: true },
  { handle: "WatcherGuru" }, { handle: "WuBlockchain" }, { handle: "lookonchain" },
  { handle: "whale_alert" }, { handle: "DefiLlama" }, { handle: "ai_9684xtpa" },
  { handle: "yupaopao0", name: "鱼泡泡", kol: true, mintMonitor: true },
  { handle: "KuiGas", name: "丰密", kol: true, mintMonitor: false },
  { handle: "wenxue600", name: "链上达人", kol: true, mintMonitor: true },
  { handle: "ZF_lab", name: "追风Lab", kol: true, mintMonitor: true },
  { handle: "0xXIAOc", name: "小C", kol: true, mintMonitor: true },
];
const X_KW = /airdrop|空投|launchpool|megadrop|\balpha\b|whitelist|白名单|\btge\b|\bmint\b|minting|free\s*mint|免费铸造|铸造|\bnft\b|\bnfd\b|铭文|打新|claim (?:your|the|now|airdrop|rewards?)|领取(?:空投|奖励|积分)|giveaway|trading competition|tournament|奖池|抽奖|交易赛|积分活动/i;
const X_PROMO_KW = /#ad\b|#sponsored|推广合作|商务合作|推广链接|返佣|邀请码|注册链接/i;

// T24: supervisor-fixed official GitHub repos (measured 2026-12-27,
// releases.atom HTTP 200; pancakeswap/pancake-frontend 404 excluded).
// Do not add/remove/guess entries without supervisor verification.
export const GITHUB_REPOS = [
  { owner: "bnb-chain", repo: "bsc" },
  { owner: "bnb-chain", repo: "opbnb" },
  { owner: "VenusProtocol", repo: "venus-protocol" },
];

export const SOURCE_DEFS = [
  { id: "binance", sourceName: "binance-announcements", component: "collector-binance-ann",
    urls: ["https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=50"] },
  { id: "okx", sourceName: "okx-announcements", component: "collector-okx-ann",
    urls: ["https://www.okx.com/api/v5/support/announcements",
           "https://www.okx.com/api/v5/support/announcements?annType=announcements-new-listings"] },
  { id: "tg", sourceName: "tg-channels", component: "collector-tg",
    urls: TG_CHANNELS.map((c) => `https://t.me/s/${c.chan}`) },
  { id: "x", sourceName: "x-accounts", component: "collector-x",
    urls: X_ACCOUNTS.map((a) => `https://xcopy.uk/${a.handle}/rss`) },
  { id: "github", sourceName: "github-releases",
    component: "collector-github-releases",
    urls: GITHUB_REPOS.map((r) =>
      `https://github.com/${r.owner}/${r.repo}/releases.atom`) },
];

export function classifyEventType(title) {
  const t = String(title || "");
  if (/launchpool/i.test(t)) return "launchpool";
  if (/\bmint\b|minting|铸造|\bnft\b|\bnfd\b|铭文/i.test(t)) return "nft_mint";
  if (/testnet|测试网/i.test(t)) return "testnet";
  if (/points|积分/i.test(t) && !/trading competition|tournament|交易赛/i.test(t)) return "points";
  if (/new listing|now available|will launch|to list|上线|上新|\blisting\b/i.test(t)) return "listing";
  if (/jumpstart|launchpad|\bido\b/i.test(t)) return "ido";
  return "other"; // airdrop/megadrop/hodler/competition: no dedicated enum yet
}

const iso = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null);
function fresh(ts, now, maxAgeMs) {
  if (!ts) return false;
  return now - ts <= maxAgeMs && ts - now <= 3600000;
}
function baseInput({ sourceType, sourceName, sourceGrade, externalId, sourceUrl,
                     title, sourceTimeMs, payload }) {
  return {
    sourceType, sourceName, sourceGrade, externalId, sourceUrl,
    payload, sourceTime: iso(sourceTimeMs), confirmation: "CONFIRMED",
    module: "launch", eventType: classifyEventType(title),
    title, projectName: title, // verbatim; no invented project extraction
  };
}

export function parseBinanceAnnouncements(json, { now = Date.now(),
  maxAgeMs = 14 * 86400000, limit = 20 } = {}) {
  const catalogs = json?.data?.catalogs;
  if (!Array.isArray(catalogs)) throw new Error("binance_bad_shape");
  const seen = new Set(), items = [];
  let fetched = 0;
  for (const cat of catalogs) {
    if (![49, 93, 128].includes(cat.catalogId)) continue;
    for (const a of cat.articles || []) {
      fetched++;
      if (!a?.title || !a.code || seen.has(a.code)) continue;
      if (EXCLUDE_RE.test(a.title) || !BINANCE_KW.test(a.title)) continue;
      if (!/^[a-z0-9]+$/i.test(String(a.code))) continue;
      if (!fresh(Number(a.releaseDate), now, maxAgeMs)) continue;
      const url = `https://www.binance.com/en/support/announcement/detail/${a.code}`;
      if (new URL(url).hostname !== "www.binance.com") continue;
      seen.add(a.code);
      items.push(baseInput({
        sourceType: "exchange", sourceName: "binance-announcements", sourceGrade: "S",
        externalId: String(a.code), sourceUrl: url, title: a.title,
        sourceTimeMs: Number(a.releaseDate),
        payload: { title: a.title, code: String(a.code), catalogId: cat.catalogId,
                   catalogName: cat.catalogName ?? null, releaseDate: a.releaseDate ?? null, url },
      }));
    }
  }
  items.sort((x, y) => String(y.sourceTime).localeCompare(String(x.sourceTime)));
  return { fetched, items: items.slice(0, limit) };
}

export function parseOkxAnnouncements(jsonList, { now = Date.now(),
  maxAgeMs = 14 * 86400000, limit = 20 } = {}) {
  if (!Array.isArray(jsonList) || !jsonList.length ||
      jsonList.some((j) => !Array.isArray(j?.data?.[0]?.details)))
    throw new Error("okx_bad_shape");
  const seen = new Set(), items = [];
  let fetched = 0;
  for (const json of jsonList) {
    for (const d of json.data[0].details) {
      fetched++;
      if (!d?.title || !d.url || seen.has(d.url)) continue;
      if (d.annType === "announcements-delistings") continue;
      if (EXCLUDE_RE.test(d.title) || !OKX_KW.test(d.title)) continue;
      const ts = Number(d.pTime);
      if (!fresh(ts, now, maxAgeMs)) continue;
      let host = "";
      try { host = new URL(d.url).hostname; } catch { continue; }
      if (!/(^|\.)okx\.com$/.test(host)) continue;
      seen.add(d.url);
      items.push(baseInput({
        sourceType: "exchange", sourceName: "okx-announcements", sourceGrade: "S",
        externalId: d.url, sourceUrl: d.url, title: d.title, sourceTimeMs: ts,
        payload: { title: d.title, annType: d.annType ?? null, pTime: d.pTime ?? null, url: d.url },
      }));
    }
  }
  items.sort((x, y) => String(y.sourceTime).localeCompare(String(x.sourceTime)));
  return { fetched, items: items.slice(0, limit) };
}

export function stripTags(html) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ").trim();
}

export function parseTelegramChannel(html, channel, { now = Date.now(),
  maxAgeMs = 72 * 3600000, limit = 10 } = {}) {
  const blocks = String(html || "").match(
    /<div class="tgme_widget_message[^"]*"[^>]*data-post="[^"]+"[\s\S]*?(?=<div class="tgme_widget_message[^"]*"[^>]*data-post=|$)/g) || [];
  if (!blocks.length) throw new Error(`tg_no_message_blocks:${channel.chan}`);
  const items = [];
  for (const b of blocks) {
    const pid = (b.match(/data-post="[^"/]+\/(\d+)"/) || [])[1];
    if (!pid) continue;
    const tStart = b.indexOf("tgme_widget_message_text");
    if (tStart < 0) continue;
    let seg = b.slice(tStart);
    const tEnd = seg.search(/tgme_widget_message_(?:footer|date)/);
    if (tEnd > 0) seg = seg.slice(0, tEnd);
    const text = stripTags(seg.replace(/^[^>]*>/, ""));
    const testText = text.replace(/《[^》]*》/g, "");
    if (!text || !TG_KW.test(testText) || EXCLUDE_RE.test(text) ||
        TG_PRODUCT_RE.test(testText)) continue;
    const dt = (b.match(/tgme_widget_message_date[\s\S]*?<time[^>]*datetime="([^"]+)"/) || [])[1];
    const ts = dt ? Date.parse(dt) : NaN;
    if (!fresh(ts, now, maxAgeMs)) continue;
    const official = channel.tier === "official";
    const title = text.slice(0, 200);
    items.push(baseInput({
      sourceType: "social", sourceName: `tg-${channel.chan.toLowerCase()}`,
      sourceGrade: official ? "A" : "C",
      externalId: `${channel.chan}/${pid}`,
      sourceUrl: `https://t.me/${channel.chan}/${pid}`,
      title, sourceTimeMs: ts,
      payload: { channel: channel.chan, channelName: channel.name, tier: channel.tier,
                 postId: pid, text: text.slice(0, 2000), datetime: dt ?? null },
    }));
  }
  items.sort((x, y) => String(y.sourceTime).localeCompare(String(x.sourceTime)));
  return { fetched: blocks.length, items: items.slice(0, limit) };
}

function rssTag(block, name) {
  const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
  if (!m) return "";
  return m[1].replace(/^\\s*<!\\[CDATA\\[/, "").replace(/\\]\\]>\\s*$/, "");
}

// T38: X mirror bases from env X_RSS_BASES (comma separated), default
// only xcopy.uk — unverified mirrors never become production default.
export function xRssBases(env = process.env) {
  const raw = String(env?.X_RSS_BASES || "").split(",")
    .map((x) => x.trim().replace(/\/$/, "")).filter(Boolean)
    .filter((x) => { try { return new URL(x).protocol === "https:"; }
      catch { return false; } });
  return raw.length ? [...new Set(raw)] : ["https://xcopy.uk"];
}

export function parseXRss(xml, account, { now = Date.now(),
  maxAgeMs = 72 * 3600000, perAccountLimit = 2, mirror = null } = {}) {
  const blocks = String(xml || "").match(/<item>[\s\S]*?<\/item>/g) || [];
  if (!blocks.length) throw new Error(`x_no_items:${account.handle}`);
  const items = [];
  for (const b of blocks) {
    if (items.length >= perAccountLimit) break;
    const title = stripTags(rssTag(b, "title"))
      .replace(/^RT by @\w+:\s*/, "").replace(/^R to @\w+:\s*/, "");
    if (!title || !X_KW.test(title)) continue;
    const ts = Date.parse(rssTag(b, "pubDate") || "");
    if (!fresh(ts, now, maxAgeMs)) continue;
    const rawLink = stripTags(rssTag(b, "link")) || stripTags(rssTag(b, "guid"));
    const sid = (rawLink.match(/status\/(\d+)/) || [])[1] ||
                (/^\d+$/.test(rawLink) ? rawLink : null);
    if (!sid) continue;
    const promo = !account.official && X_PROMO_KW.test(title);
    const url = `https://x.com/${account.handle}/status/${sid}`;
    items.push(baseInput({
      sourceType: "social", sourceName: `x-${account.handle.toLowerCase()}`,
      sourceGrade: account.official ? "A" : "C",
      externalId: `${account.handle}/${sid}`, sourceUrl: url,
      title: title.slice(0, 200), sourceTimeMs: ts,
      payload: { handle: account.handle, name: account.name ?? null,
                 official: !!account.official, kol: !!account.kol,
                 mintMonitor: !!account.mintMonitor, promo,
                 title: title.slice(0, 2000), statusId: sid, url,
                 mirror },
    }));
  }
  return { fetched: blocks.length, items };
}

const xmlUnescape = (t) => String(t || "")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
function atomTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
  return m ? xmlUnescape(m[1]).trim() : null;
}

// T24: parse one repo's releases.atom. Malformed / non-feed input throws
// github_bad_shape (never ok-empty). Only fresh-window releases kept so
// history is not backfilled; entry id is the dedup externalId; links
// must be github.com under this owner/repo/releases or are dropped.
export function parseGitHubReleasesAtom(xml, repo, { now = Date.now(),
  maxAgeMs = 14 * 86400000, limit = 20 } = {}) {
  const text = String(xml || "");
  if (!/<feed[\s>]/.test(text) || !text.includes("http://www.w3.org/2005/Atom"))
    throw new Error("github_bad_shape:not_atom_feed");
  const blocks = text.match(/<entry>[\s\S]*?<\/entry>/g) || [];
  if (!blocks.length) throw new Error("github_bad_shape:no_entries");
  const items = [], seen = new Set();
  for (const b of blocks) {
    if (items.length >= limit) break;
    const entryId = atomTag(b, "id");
    const title = atomTag(b, "title");
    const updated = atomTag(b, "updated");
    if (!entryId || seen.has(entryId)) continue;
    seen.add(entryId);
    const ts = Date.parse(updated || "");
    if (!fresh(ts, now, maxAgeMs)) continue;
    const href = (b.match(/<link[^>]*href="([^"]+)"/) || [])[1] || null;
    let url = null;
    if (href) {
      try {
        const u = new URL(xmlUnescape(href));
        const prefix = `/${repo.owner}/${repo.repo}/releases`;
        if (u.hostname === "github.com" &&
            (u.pathname === prefix || u.pathname.startsWith(`${prefix}/`)))
          url = u.toString();
      } catch { url = null; }
    }
    if (!url) continue;
    const tag = decodeURIComponent(url.split("/releases/tag/")[1] || "") || null;
    items.push(baseInput({
      sourceType: "github", sourceName: "github-releases", sourceGrade: "A",
      externalId: entryId, sourceUrl: url,
      title: (title || tag || entryId).slice(0, 200), sourceTimeMs: ts,
      payload: { owner: repo.owner, repo: repo.repo, tag,
        updated: updated ?? null, url, entryId },
    }));
  }
  return { fetched: blocks.length, items };
}

async function fetchText(fetchImpl, url, timeoutMs) {
  const res = await fetchImpl(url, {
    headers: { "user-agent": "Mozilla/5.0" },
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`http_${res.status}`);
  return text;
}

// Returns {id, status:"ok"|"blocked", fetched, items, error}.
// A failed/bad-shape source is blocked with a reason, never ok-empty.
export async function fetchSource(def, { fetchImpl = globalThis.fetch,
  now = Date.now(), limit = 20, timeoutMs = 15000, cache = null } = {}) {
  try {
    if (def.id === "binance") {
      const json = JSON.parse(await fetchText(fetchImpl, def.urls[0], timeoutMs));
      const { fetched, items } = parseBinanceAnnouncements(json, { now, limit });
      return { id: def.id, status: "ok", fetched, items, error: null };
    }
    if (def.id === "okx") {
      const jsonList = [];
      for (const u of def.urls) jsonList.push(JSON.parse(await fetchText(fetchImpl, u, timeoutMs)));
      const { fetched, items } = parseOkxAnnouncements(jsonList, { now, limit });
      return { id: def.id, status: "ok", fetched, items, error: null };
    }
    if (def.id === "tg") {
      let fetched = 0; const items = [], errors = [];
      for (let i = 0; i < TG_CHANNELS.length; i++) {
        try {
          const html = await fetchText(fetchImpl, def.urls[i], timeoutMs);
          const r = parseTelegramChannel(html, TG_CHANNELS[i], { now, limit });
          fetched += r.fetched; items.push(...r.items);
        } catch (e) { errors.push(`${TG_CHANNELS[i].chan}:${e.message}`); }
      }
      if (errors.length === TG_CHANNELS.length)
        return { id: def.id, status: "blocked", fetched, items: [], error: errors.join(";") };
      items.sort((x, y) => String(y.sourceTime).localeCompare(String(x.sourceTime)));
      return { id: def.id, status: errors.length ? "degraded" : "ok",
               fetched, items: items.slice(0, limit),
               error: errors.length ? errors.join(";") : null };
    }
    if (def.id === "x") {
      const bases = xRssBases();
      const mirrorOk = Object.fromEntries(bases.map((b) =>
        [new URL(b).hostname, 0]));
      const settled = await Promise.allSettled(X_ACCOUNTS.map(async (acc) => {
        let lastError = null;
        for (const base of bases) {
          try {
            const xml = await fetchText(fetchImpl,
              `${base}/${acc.handle}/rss`, timeoutMs);
            const parsed = parseXRss(xml, acc,
              { now, mirror: new URL(base).hostname });
            mirrorOk[new URL(base).hostname]++;
            return parsed;
          } catch (e) { lastError = e; }
        }
        throw lastError || new Error("x_no_mirror");
      }));
      let fetched = 0; const items = [], errors = [];
      settled.forEach((r, i) => {
        if (r.status === "fulfilled") { fetched += r.value.fetched; items.push(...r.value.items); }
        else errors.push(`${X_ACCOUNTS[i].handle}:${r.reason?.message || r.reason}`);
      });
      if (errors.length === X_ACCOUNTS.length)
        return { id: def.id, status: "blocked", fetched, items: [], error: errors.join(";"),
                 accountsOk: 0, accountsTotal: X_ACCOUNTS.length, mirrorOk };
      // Official accounts first, then newest.
      items.sort((a, b) => (Number(b.payload.official) - Number(a.payload.official)) ||
        String(b.sourceTime).localeCompare(String(a.sourceTime)));
      return { id: def.id, status: errors.length ? "degraded" : "ok",
               fetched, items: items.slice(0, limit),
               error: errors.length ? errors.join(";") : null,
               accountsOk: X_ACCOUNTS.length - errors.length,
               accountsTotal: X_ACCOUNTS.length, mirrorOk };
    }
    if (def.id === "github") {
      const repos = [], items = [];
      let fetched = 0, failures = 0;
      for (let i = 0; i < GITHUB_REPOS.length; i++) {
        const repo = GITHUB_REPOS[i], url = def.urls[i];
        const cached = cache?.get(url);
        try {
          const headers = { "user-agent": "Mozilla/5.0" };
          if (cached?.etag) headers["if-none-match"] = cached.etag;
          if (cached?.lastModified) headers["if-modified-since"] = cached.lastModified;
          const res = await fetchImpl(url, { headers,
            ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}) });
          if (res.status === 304) {
            repos.push({ owner: repo.owner, repo: repo.repo, status: "ok",
              http: 304, etag: cached?.etag ?? null, fetched: 0, kept: 0,
              error: null, notModified: true });
            continue;
          }
          const text = await res.text();
          if (!res.ok) throw new Error(`http_${res.status}`);
          const etag = res.headers?.get?.("etag") ?? null;
          const lastModified = res.headers?.get?.("last-modified") ?? null;
          if (cache) cache.set(url, { etag, lastModified });
          const r = parseGitHubReleasesAtom(text, repo, { now, limit });
          fetched += r.fetched; items.push(...r.items);
          repos.push({ owner: repo.owner, repo: repo.repo, status: "ok",
            http: res.status, etag, fetched: r.fetched,
            kept: r.items.length, error: null });
        } catch (e) {
          failures++;
          repos.push({ owner: repo.owner, repo: repo.repo, status: "blocked",
            http: null, etag: cached?.etag ?? null, fetched: 0, kept: 0,
            error: String(e?.message || e).slice(0, 200) });
        }
      }
      items.sort((a, b) => String(b.sourceTime).localeCompare(String(a.sourceTime)));
      const errors = repos.filter((r) => r.error)
        .map((r) => `${r.owner}/${r.repo}:${r.error}`);
      return { id: def.id,
        status: failures === GITHUB_REPOS.length ? "blocked"
          : failures ? "degraded" : "ok",
        fetched, items: items.slice(0, limit),
        error: errors.length ? errors.join(";") : null, repos };
    }
    return { id: def.id, status: "blocked", fetched: 0, items: [], error: "unknown_source" };
  } catch (e) {
    return { id: def.id, status: "blocked", fetched: 0, items: [],
             error: String(e?.message || e).slice(0, 300) };
  }
}

// Collect selected sources into repo: ingest each kept item, record
// per-source health, advance cursor to the newest kept item. One blocked
// source never stops the others; ingest failures are counted, not hidden.
export async function collectSources(repo, { fetchImpl = globalThis.fetch,
  now = Date.now(), limit = 20, sourceIds = null, timeoutMs = 15000,
  cache = null } = {}) {
  const defs = SOURCE_DEFS.filter((d) => !sourceIds || sourceIds.includes(d.id));
  const results = [];
  for (const def of defs) {
    const t0 = Date.now();
    const got = await fetchSource(def, { fetchImpl, now, limit, timeoutMs, cache });
    const counts = { created: 0, merged: 0, duplicate_raw: 0, manual_review: 0, failed: 0 };
    const failures = [];
    for (const item of got.items) {
      try {
        const r = await ingest(repo, item);
        counts[r.status] = (counts[r.status] || 0) + 1;
      } catch (e) {
        counts.failed++;
        failures.push({ externalId: item.externalId, error: String(e?.message || e).slice(0, 200) });
      }
    }
    const healthStatus = got.status === "blocked" ? "down"
      : (got.status === "degraded" || counts.failed) ? "degraded" : "ok";
    await recordHealth(repo, {
      component: def.component, status: healthStatus,
      collectLatencyMs: Date.now() - t0,
      ...(healthStatus === "ok" ? {} : { error: got.error || `ingest_failed_${counts.failed}` }),
      // No detail column in system_health: mirror summary rides the
      // error text when degraded/blocked; ok rows keep error null and
      // mirrorOk is in the collect result.
      ...(got.mirrorOk && healthStatus !== "ok" ? { error:
        `${got.error || `ingest_failed_${counts.failed}`} mirrorOk=${JSON.stringify(got.mirrorOk)}` } : {}),
      now,
    }).catch(() => null);
    if (got.items.length) {
      const newest = [...got.items].sort((a, b) =>
        String(b.sourceTime).localeCompare(String(a.sourceTime)))[0];
      await advanceCursor(repo, { sourceName: def.sourceName,
        lastCursor: `${newest.sourceTime}|${newest.externalId}`, now }).catch(() => null);
    }
    results.push({ id: def.id, status: got.status, fetched: got.fetched,
      kept: got.items.length, counts, failures, error: got.error,
      ...(got.accountsTotal ? { accountsOk: got.accountsOk, accountsTotal: got.accountsTotal } : {}),
      ...(got.mirrorOk ? { mirrorOk: got.mirrorOk } : {}),
      ...(got.repos ? { repos: got.repos } : {}),
      sample: got.items.slice(0, 3).map((i) => ({ title: i.title.slice(0, 120),
        sourceName: i.sourceName, sourceGrade: i.sourceGrade,
        sourceTime: i.sourceTime, url: i.sourceUrl, eventType: i.eventType })) });
  }
  return {
    status: results.every((r) => r.status === "blocked") ? "blocked"
      : results.some((r) => r.status !== "ok" || r.counts.failed) ? "degraded" : "ok",
    sources: results,
    totals: results.reduce((acc, r) => {
      acc.fetched += r.fetched; acc.kept += r.kept;
      for (const k of Object.keys(acc.counts)) acc.counts[k] += r.counts[k] || 0;
      return acc;
    }, { fetched: 0, kept: 0, counts: { created: 0, merged: 0, duplicate_raw: 0, manual_review: 0, failed: 0 } }),
  };
}
