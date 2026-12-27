# T50 outcome_labels 落库闭环（缺口11）

- 日期: 2026-12-28
- 状态: PASS（主管已应用 0004 并真库验收：REST
  outcome_labels 200 []；backtest --run --db-labels
  PASS totalEvents 294/totalScores 16/nLabeled 0/
  conclusionAllowed false）。真实结果标注仍需真实
  链上结果，n>=30 才出结论，不编造任何标注。
- Git Commit: 待下一任务回填

- db/migrations/0004_outcome_labels.sql：outcome_labels
  表（event_id FK restrict、五枚举、unique(event_id)、
  RLS 仅 service_role），不种子任何标注。
- scripts/import-outcome-labels.mjs --file=<json>：
  复用 backtest 校验，dry-run 打印 valid/invalid；
  --run REST POST ignore-duplicates 不覆盖旧标注；
  缺 env BLOCKED exit 1，不打印 key。
- backtest-report.mjs --run --db-labels：只读 GET
  outcome_labels 与 --labels JSON 合并，重复 eventId
  按原规则 invalid；表不存在/404 明确 BLOCKED
  （table_not_found_apply_0004），不静默当空。
