// T37 backtest replay report CLI (read-only).
// Default: demo sample (labeled demo:true). --labels=<json> real label
// file. --run: read-only GET events+scores from Supabase; missing env
// or any failure = BLOCKED exit 1. Never writes, never prints keys.
import fs from "node:fs";
import { buildReplayReport, validateLabels } from "../src/backtest.js";
import { fetchDbLabels } from "../src/outcome-labels.js";

const arg = (name) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const run = process.argv.includes("--run");
const labelsPath = arg("labels");
const dbLabels = process.argv.includes("--db-labels");

let labels = [];
if (labelsPath) {
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(labelsPath, "utf8")); }
  catch (e) {
    console.log(JSON.stringify({ status: "FAIL",
      error: `bad_labels_file: ${String(e.message).slice(0, 120)}` }, null, 2));
    process.exit(1);
  }
  if (!Array.isArray(parsed)) {
    console.log(JSON.stringify({ status: "FAIL",
      error: "labels_not_array" }, null, 2));
    process.exit(1);
  }
  const { invalid } = validateLabels(parsed);
  if (invalid.length) {
    console.log(JSON.stringify({ status: "FAIL",
      error: "invalid_labels", invalid }, null, 2));
    process.exit(1);
  }
  labels = parsed;
}

if (!run) {
  // Demo sample only — clearly labeled, not real outcomes.
  const events = [1, 2, 3, 4].map((id) => ({ id }));
  const scores = [
    { id: 1, event_id: 1, score_version: 1, credibility_score: 80,
      value_score: 65, scored_at: "2026-12-27T00:00:00Z" },
    { id: 2, event_id: 2, score_version: 1, credibility_score: 55,
      value_score: 0, scored_at: "2026-12-27T00:00:00Z" },
    { id: 3, event_id: 3, score_version: 1, credibility_score: 30,
      value_score: 0, scored_at: "2026-12-27T00:00:00Z" },
    { id: 4, event_id: 4, score_version: 1, credibility_score: null,
      value_score: null, scored_at: "2026-12-27T00:00:00Z" },
  ];
  const demoLabels = labels.length ? labels : [
    { eventId: 1, outcome: "launched", source: "demo",
      labeledAt: "2026-12-27T00:00:00Z" },
    { eventId: 2, outcome: "no_followup", source: "demo",
      labeledAt: "2026-12-27T00:00:00Z" },
    { eventId: 3, outcome: "unknown", source: "demo",
      labeledAt: "2026-12-27T00:00:00Z" },
  ];
  console.log(JSON.stringify({ status: "PASS", mode: "dry-run",
    demo: true,
    report: buildReplayReport({ events, scores, labels: demoLabels }) },
    null, 2));
  process.exit(0);
}

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const missing = [!url && "SUPABASE_URL",
  !key && "SUPABASE_SERVICE_ROLE_KEY"].filter(Boolean);
if (missing.length) {
  console.log(JSON.stringify({ status: "BLOCKED", mode: "run", missing,
    note: "read-only report needs DB env; nothing read or written" },
    null, 2));
  process.exit(1);
}
const base = `${url.replace(/\/$/, "")}/rest/v1`;
const headers = { apikey: key, authorization: `Bearer ${key}`,
  "Accept-Profile": "alpha_radar", accept: "application/json" };
async function get(path) {
  const res = await fetch(`${base}/${path}`, { headers });
  if (!res.ok) throw new Error(`http_${res.status}`);
  return res.json();
}
try {
  let allLabels = labels;
  if (dbLabels) {
    const fromDb = await fetchDbLabels({ url, key });
    allLabels = [...labels, ...fromDb];
    const { invalid } = validateLabels(allLabels);
    if (invalid.length) {
      console.log(JSON.stringify({ status: "FAIL", mode: "run",
        error: "invalid_labels_after_merge", invalid }, null, 2));
      process.exit(1);
    }
  }
  const [events, scores] = await Promise.all([
    get("events?select=id,event_type,state,chain,title,detected_at&order=id.asc&limit=2000"),
    get("scores?select=id,event_id,event_version,credibility_score,value_score,score_version,veto,scored_at&order=id.asc&limit=5000"),
  ]);
  console.log(JSON.stringify({ status: "PASS", mode: "run",
    report: buildReplayReport({ events, scores, labels: allLabels }) }, null, 2));
} catch (e) {
  console.log(JSON.stringify({ status: "BLOCKED", mode: "run",
    error: String(e.message || e).slice(0, 160) }, null, 2));
  process.exit(1);
}
