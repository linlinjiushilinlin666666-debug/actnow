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
