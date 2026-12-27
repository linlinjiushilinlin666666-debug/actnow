// T01 health check: local only (no network). Exit 0 = skeleton runs;
// config gaps are reported as BLOCKED in JSON, not hidden.
import { loadConfig, redactConfig } from "../src/config.js";
const cfg = loadConfig(process.env);
console.log(JSON.stringify({
  service: "alpha-radar", task: "T01",
  node: process.version,
  status: cfg.ready ? "PASS" : "BLOCKED",
  blocked: cfg.blocked, missingOptional: cfg.missingOptional,
  config: redactConfig(cfg),
}, null, 2));
