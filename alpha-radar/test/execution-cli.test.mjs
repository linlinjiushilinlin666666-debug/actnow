import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs, pickListFields, LIST_FIELDS }
  from "../scripts/execution.mjs";

const script = fileURLToPath(new URL("../scripts/execution.mjs",
  import.meta.url));
const runCli = (args) => spawnSync(process.execPath, [script, ...args],
  { encoding: "utf8", env: { PATH: process.env.PATH } });

test("parseArgs: subcommands and bad args", () => {
  assert.equal(parseArgs(["create", "--event-id=5", "--run"])["event-id"], 5);
  assert.match(parseArgs(["nope"]).error, /unknown_subcommand/);
  assert.match(parseArgs(["create"]).error, /missing:--event-id/);
  assert.match(parseArgs(["confirm", "--execution-id=x"]).error,
    /bad_number/);
});

test("CLI missing env --run BLOCKED exit1; bad args exit2", () => {
  const blocked = runCli(["create", "--event-id=1", "--run"]);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stdout, /BLOCKED/);
  const bad = runCli(["bogus"]);
  assert.equal(bad.status, 2);
});

test("CLI dry-run create: no token, nothing written", () => {
  const r = runCli(["create", "--event-id=1"]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /dry-run/);
  assert.ok(!r.stdout.includes("confirmToken"));
});

test("list whitelist never exposes confirm_token_hash", () => {
  const picked = pickListFields({ id: 1, status: "pending_confirm",
    confirm_token_hash: "secret-hash" });
  assert.deepEqual(Object.keys(picked), LIST_FIELDS);
  assert.ok(!("confirm_token_hash" in picked));
});

test("entry guard: no-arg spawn exits 2 with usage (Windows-safe)", () => {
  const r = runCli([]);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /usage/);
});

test("list without --run still needs env: BLOCKED exit1, no fake empty", () => {
  const r = runCli(["list"]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /BLOCKED/);
  assert.ok(!r.stdout.includes('"executions": []'));
});

test("dry-run create validation rejects bad shapes", () => {
  for (const args of [
    ["create", "--event-id=1", "--action-type=yolo"],
    ["create", "--event-id=1", "--amount=-5"],
    ["create", "--event-id=1", "--amount=10", "--max-cost=5"],
    ["create", "--event-id=1", "--contract=0x123"],
    ["create", "--event-id=1", "--official-url=not-a-url"],
    ["create", "--event-id=1", "--deadline=2020-01-01T00:00:00Z"],
    ["create", "--event-id=1", "--deadline=garbage"],
  ]) {
    const r = runCli(args);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stdout, /FAIL/);
  }
  const ok = runCli(["create", "--event-id=1", "--action-type=mint",
    "--amount=1", "--max-cost=2"]);
  assert.equal(ok.status, 0);
});

test("dry-run confirm without token BLOCKED exit1", () => {
  const r = runCli(["confirm", "--execution-id=1"]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /BLOCKED/);
});
