// T28 snapshot-diff CLI: dry-run validation only. No production target
// list is baked in (official inventory unverified); caller passes --url
// explicitly. Never writes DB. --prev-file/--next-file diff local files;
// --url fetches once and reports snapshot hash/paragraph count.
// Exit: 0 ok/unchanged/changed, 1 BLOCKED, 2 bad args.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { makeSnapshot, diffSnapshots, fetchSnapshot, SnapshotError }
  from "../src/snapshot-diff.js";

export function parseArgs(argv) {
  const opts = {};
  for (const a of argv) {
    const m = a.match(/^--([a-z-]+)=(.*)$/);
    if (!m) return { error: `bad_arg:${a}` };
    opts[m[1]] = m[2];
  }
  if (opts.kind && !["html", "json"].includes(opts.kind))
    return { error: `bad_kind:${opts.kind}` };
  if (!opts.url && !(opts["prev-file"] && opts["next-file"]))
    return { error: "missing:--url_or_--prev-file+--next-file" };
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.error) {
    console.log(JSON.stringify({ status: "FAIL", error: opts.error,
      usage: "snapshot-diff.mjs --url=URL [--kind=html|json] | --prev-file=F --next-file=F [--kind=html|json]" }, null, 2));
    process.exit(2);
  }
  const kind = opts.kind ?? "html";
  try {
    if (opts.url) {
      const r = await fetchSnapshot(opts.url, { kind });
      if (r.status !== "ok") {
        console.log(JSON.stringify({ mode: "dry-run", ...r }, null, 2));
        process.exit(1);
      }
      console.log(JSON.stringify({ mode: "dry-run", status: "ok",
        url: r.url, http: r.http, hash: r.snapshot.hash,
        paragraphs: r.snapshot.paragraphs.length,
        note: "validation only; nothing stored, no production list" },
        null, 2));
      return;
    }
    const prev = makeSnapshot(kind, readFileSync(opts["prev-file"], "utf8"));
    const next = makeSnapshot(kind, readFileSync(opts["next-file"], "utf8"));
    console.log(JSON.stringify({ mode: "dry-run",
      ...diffSnapshots(prev, next) }, null, 2));
  } catch (e) {
    if (e instanceof SnapshotError) {
      console.log(JSON.stringify({ mode: "dry-run", status: e.status,
        error: e.reason }, null, 2));
      process.exit(1);
    }
    console.log(JSON.stringify({ status: "FAIL",
      error: String(e?.message || e).slice(0, 200) }, null, 2));
    process.exit(1);
  }
}

if (process.argv[1] &&
    import.meta.url === pathToFileURL(process.argv[1]).href) await main();
