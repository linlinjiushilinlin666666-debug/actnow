// T04 stage-0 self-check entry: local only (no network/DB/secrets).
// Exit 0 = skeleton runs; verdict PASS/BLOCKED/FAIL is in the JSON.
// BLOCKED (missing env / no sources yet) is reported, never hidden.
import { runSelfCheck } from "../src/selfcheck.js";
const result = runSelfCheck({ env: process.env });
console.log(JSON.stringify({ node: process.version, ...result }, null, 2));
process.exit(result.status === "FAIL" ? 1 : 0);
