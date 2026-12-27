import { test } from "node:test";
import assert from "node:assert/strict";
import { GITHUB_REPOS, SOURCE_DEFS, parseGitHubReleasesAtom, fetchSource }
  from "../src/sources.js";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const feed = (entries) => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>Release notes</title>
${entries.join("\n")}</feed>`;
const entry = ({ id, title, updated, href }) => `<entry>
<id>${id}</id><updated>${updated}</updated>
<link rel="alternate" type="text/html" href="${href}"/>
<title>${title}</title></entry>`;
const bscEntry = entry({
  id: "tag:github.com,2008:Repository/265775217/v1.8.3",
  title: "v1.8.3", updated: "2026-12-17T12:29:58Z",
  href: "https://github.com/bnb-chain/bsc/releases/tag/v1.8.3" });

test("fixed repo list and source def", () => {
  assert.deepEqual(GITHUB_REPOS, [
    { owner: "bnb-chain", repo: "bsc" },
    { owner: "bnb-chain", repo: "opbnb" },
    { owner: "VenusProtocol", repo: "venus-protocol" }]);
  const def = SOURCE_DEFS.find((d) => d.id === "github");
  assert.equal(def.sourceName, "github-releases");
  assert.equal(def.component, "collector-github-releases");
  assert.equal(def.urls[0], "https://github.com/bnb-chain/bsc/releases.atom");
});

test("parse real-shaped fixture: fields mapped, title verbatim", () => {
  const { fetched, items } = parseGitHubReleasesAtom(feed([bscEntry]),
    GITHUB_REPOS[0], { now: NOW });
  assert.equal(fetched, 1);
  assert.equal(items.length, 1);
  const it = items[0];
  assert.equal(it.sourceType, "github");
  assert.equal(it.sourceGrade, "A");
  assert.equal(it.sourceName, "github-releases");
  assert.equal(it.title, "v1.8.3");
  assert.equal(it.eventType, "other");
  assert.equal(it.externalId, "tag:github.com,2008:Repository/265775217/v1.8.3");
  assert.equal(it.payload.tag, "v1.8.3");
  assert.equal(it.payload.updated, "2026-12-17T12:29:58Z");
});

test("entry id dedup, expired filtered, foreign links dropped", () => {
  const old = entry({ id: "tag:old", title: "v0.5.6",
    updated: "2026-10-08T02:39:59Z",
    href: "https://github.com/bnb-chain/bsc/releases/tag/v0.5.6" });
  const foreign = entry({ id: "tag:foreign", title: "v9",
    updated: "2026-12-20T00:00:00Z", href: "https://evil.example.com/x" });
  const otherRepo = entry({ id: "tag:other", title: "v9",
    updated: "2026-12-20T00:00:00Z",
    href: "https://github.com/other/repo/releases/tag/v9" });
  const { items } = parseGitHubReleasesAtom(
    feed([bscEntry, bscEntry, old, foreign, otherRepo]),
    GITHUB_REPOS[0], { now: NOW });
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "v1.8.3");
});

test("malformed or empty feed throws github_bad_shape", () => {
  for (const bad of ["", "<html>nope</html>",
    feed([]), "<feed>no atom ns</feed>"])
    assert.throws(() => parseGitHubReleasesAtom(bad, GITHUB_REPOS[0],
      { now: NOW }), /github_bad_shape/);
});

const def = SOURCE_DEFS.find((d) => d.id === "github");
const okRes = (xml, etag = 'W/"abc"') => ({ ok: true, status: 200,
  headers: { get: (h) => h === "etag" ? etag : null },
  text: async () => xml });

test("304 not modified is ok, cache headers sent", async () => {
  const cache = new Map(def.urls.map((u) => [u, { etag: 'W/"abc"' }]));
  let sawHeader = false;
  const fetchImpl = async (url, opts) => {
    if (opts.headers["if-none-match"] === 'W/"abc"') sawHeader = true;
    return { ok: false, status: 304, headers: { get: () => null },
      text: async () => "" };
  };
  const r = await fetchSource(def, { fetchImpl, now: NOW, cache });
  assert.equal(r.status, "ok");
  assert.equal(r.items.length, 0);
  assert.ok(sawHeader);
  assert.ok(r.repos.every((x) => x.http === 304 && x.notModified));
});

test("one repo 500 degraded, all fail blocked, ok-empty kept=0", async () => {
  const oldOnly = feed([entry({ id: "tag:old2", title: "v0.5.6",
    updated: "2026-10-08T02:39:59Z",
    href: "https://github.com/bnb-chain/opbnb/releases/tag/v0.5.6" })]);
  let call = 0;
  const partial = await fetchSource(def, { now: NOW, fetchImpl: async () => {
    call++;
    if (call === 1) return { ok: false, status: 500,
      headers: { get: () => null }, text: async () => "err" };
    return okRes(oldOnly);
  } });
  assert.equal(partial.status, "degraded");
  assert.equal(partial.repos[0].error, "http_500");
  assert.equal(partial.items.length, 0); // window empty is not failure
  const allFail = await fetchSource(def, { now: NOW, fetchImpl: async () =>
    ({ ok: false, status: 500, headers: { get: () => null },
       text: async () => "err" }) });
  assert.equal(allFail.status, "blocked");
  assert.equal(allFail.repos.length, 3);
});
