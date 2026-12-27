import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { wilsonInterval, scoreBands, validateLabel, validateLabels,
  buildReplayReport } from "../src/backtest.js";

const label = (eventId, outcome = "launched") => ({ eventId, outcome,
  source: "official", labeledAt: "2026-12-27T00:00:00Z" });
const score = (id, event_id, v = 1, cred = 80, val = 65,
  at = "2026-12-27T00:00:00Z") => ({ id, event_id, score_version: v,
  credibility_score: cred, value_score: val, scored_at: at });

test("wilson: n=0 null, 0/10, 10/10, 5/10 symmetric", () => {
  assert.equal(wilsonInterval(0, 0), null);
  assert.equal(wilsonInterval(11, 10), null);
  const zero = wilsonInterval(0, 10);
  assert.equal(zero.rate, 0); assert.equal(zero.low, 0);
  assert.ok(zero.high > 0.2 && zero.high < 0.35);
  const full = wilsonInterval(10, 10);
  assert.equal(full.rate, 1); assert.equal(full.high, 1);
  assert.ok(Math.abs(full.low - (1 - zero.high)) < 1e-9);
  const half = wilsonInterval(5, 10);
  assert.equal(half.rate, 0.5);
  assert.ok(Math.abs((half.low + half.high) / 2 - 0.5) < 1e-9);
});

test("bands boundaries 70/69.9/50/49.9 and 60/40, missing", () => {
  const b = (c, v) => scoreBands({ credibility_score: c, value_score: v });
  assert.equal(b(70, 60).credibilityBand, "high");
  assert.equal(b(69.9, 59.9).credibilityBand, "mid");
  assert.equal(b(50, 40).credibilityBand, "mid");
  assert.equal(b(49.9, 39.9).credibilityBand, "low");
  assert.equal(b(70, 60).valueBand, "high");
  assert.equal(b(70, 40).valueBand, "mid");
  assert.equal(b(null, null).credibilityBand, "missing");
  assert.equal(b(null, null).valueBand, "missing");
});

test("label validation: unknown ok, missing source/date bad, duplicate", () => {
  assert.equal(validateLabel(label(1, "unknown")).valid, true);
  assert.ok(validateLabel({ ...label(1), source: "" })
    .reasons.includes("missing_source"));
  assert.ok(validateLabel({ ...label(1), labeledAt: "nope" })
    .reasons.includes("bad_labeled_at"));
  assert.ok(validateLabel(label(0)).reasons.includes("bad_event_id"));
  const { valid, invalid } = validateLabels([label(1), label(1, "rug_or_zero")]);
  assert.equal(valid.length, 1);
  assert.equal(invalid.length, 1);
  assert.deepEqual(invalid[0].reasons, ["duplicate_event_id"]);
});

test("replay: latest per version, unknown excluded, orphan, unlabeled", () => {
  const events = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const scores = [
    score(1, 1, 1, 80, 65, "2026-12-26T00:00:00Z"),
    score(2, 1, 1, 30, 0, "2026-12-27T00:00:00Z"), // newer same version wins
    score(3, 1, 2, 80, 65),
    score(4, 2, 1, 55, 0),
    score(5, 99, 1), // orphan
  ];
  const labels = [label(1, "launched"), label(2, "unknown")];
  const before = JSON.stringify({ events, scores, labels });
  const r = buildReplayReport({ events, scores, labels });
  assert.equal(JSON.stringify({ events, scores, labels }), before);
  assert.equal(r.orphanScores, 1);
  assert.equal(r.totalScores, 3);
  const v1 = r.versions.find((v) => v.scoreVersion === 1);
  assert.equal(v1.nScored, 2);
  assert.equal(v1.nLabeled, 1); // unknown excluded from denominator
  assert.equal(v1.nUnknown, 1);
  assert.equal(v1.hitRate, 1);
  assert.equal(v1.wilson95.n, 1);
  const lowGroup = r.groups.find((g) => g.scoreVersion === 1 &&
    g.credibilityBand === "low");
  assert.equal(lowGroup.nPositive, 1); // latest (30) not stale (80)
  assert.equal(r.labels.validCount, 2);
});

test("conclusion gate: exactly 30 labeled true, 29 false", () => {
  const mk = (n) => {
    const events = Array.from({ length: n }, (_, i) => ({ id: i + 1 }));
    const scores = events.map((e, i) => score(i + 1, e.id));
    const labels = events.map((e) => label(e.id));
    return buildReplayReport({ events, scores, labels }).groups[0];
  };
  assert.equal(mk(30).conclusionAllowed, true);
  assert.equal(mk(30).warning, null);
  assert.equal(mk(29).conclusionAllowed, false);
  assert.equal(mk(29).warning, "insufficient_sample_no_conclusion");
});

test("CLI: demo PASS exit0, --run no env BLOCKED exit1, bad labels FAIL", () => {
  const script = new URL("../scripts/backtest-report.mjs", import.meta.url)
    .pathname;
  const demo = spawnSync(process.execPath, [script],
    { encoding: "utf8" });
  assert.equal(demo.status, 0);
  const demoJson = JSON.parse(demo.stdout);
  assert.equal(demoJson.demo, true);
  assert.equal(demoJson.mode, "dry-run");
  const env = { ...process.env };
  delete env.SUPABASE_URL; delete env.SUPABASE_SERVICE_ROLE_KEY;
  const run = spawnSync(process.execPath, [script, "--run"],
    { encoding: "utf8", env });
  assert.equal(run.status, 1);
  assert.equal(JSON.parse(run.stdout).status, "BLOCKED");
  const bad = path.join(os.tmpdir(), `bad-labels-${Date.now()}.json`);
  fs.writeFileSync(bad, JSON.stringify([{ eventId: 1, outcome: "launched" }]));
  const badRun = spawnSync(process.execPath, [script, `--labels=${bad}`],
    { encoding: "utf8" });
  assert.equal(badRun.status, 1);
  assert.equal(JSON.parse(badRun.stdout).status, "FAIL");
  fs.unlinkSync(bad);
});
