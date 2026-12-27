# T27 操作单 CLI + 审计表迁移（docs/24 缺口7 落地前半）

- 日期: 2026-12-27
- 状态: PASS（实现+单测+真实 dry-run 通过；真库烟测等主管应用 0002 后执行）。暂停等验收。
- Git Commit: ae69b76（主管已核对，T27 验收通过）
- 主管拍板（docs/30 §9）：TTL 方案 A 24h；批准 execution_audit 进
  迁移 0002；token 维持 CLI stdout 一次明文；launchpad 联动后置；
  同 event 允许多张 pending；confirm 限流暂不做记后续。

## 迁移文件

- db/migrations/0002_execution_audit.sql（不改 0001）：
  alpha_radar.execution_audit（id/execution_id/event_id/action check
  created|confirmed|result_executed|result_failed|cancelled|expired|
  confirm_rejected/actor default owner/from_status/to_status/
  detail jsonb default {}/created_at），索引 (execution_id, created_at)；
  append-only 触发器 before update/delete 抛错；RLS enable，
  service_role 仅 select/insert（revoke update/delete/truncate），
  anon/authenticated revoke all；grant usage schema + select/insert +
  sequence usage；search_path = alpha_radar, pg_catalog。
- 本机无真库 env，未执行迁移；主管在 Windows 应用 0002 后做 --run 烟测。

## 实现

- src/decide.js：DEFAULT_CONFIRM_TTL_MS=24h；deadline 优先级
  opts.deadlineAt > event.deadline_at > now+24h，最终 <=now 报
  deadline_in_past；每次状态变更写 execution_audit
  （created/confirmed/result_executed/result_failed/cancelled/expired），
  错误 token 写 confirm_rejected（detail 只记 reason，绝不记明文/hash）；
  expireExecutions(repo, null) 全局清扫。
- src/repository.js：memory/postgrest 均加 addExecutionAudit/
  listExecutionAudits/listExpiredCandidates/listAllExecutions；
  memory dump 加 executionAudits；postgrest 写 execution_audit
  （Accept-Profile schema 沿用现有 req），list select 不含 token_hash。
- scripts/execution.mjs：子命令 create/confirm/result/cancel/expire/list；
  默认 dry-run 不写库、create 不返回明文 token；--run 缺 env BLOCKED
  exit1；参数错误 exit2；DecideError exit1 带 reasons；create --run
  confirmToken 只在 stdout 一次；confirm token 优先 env
  EXECUTION_CONFIRM_TOKEN（--token= 支持但有 shell 历史风险）；
  list 白名单字段不含 confirm_token_hash。
- 不改评分/通知阈值；系统不持私钥不签名。

## 测试与真实 dry-run

- 新增 decide 测试 3 条：TTL 默认 24h/优先级/最终过期拒绝；审计行
  逐动作断言、confirm_rejected 不含 token 明文/hash、多 pending 允许、
  未 confirmed 无 executed；全局 expire + 审计。
- 新增 execution-cli 测试 4 条：parseArgs、缺 env BLOCKED exit1、
  坏参数 exit2、dry-run 无 token、list 白名单。
- 全量单测与 CHECK 结果见回报。
- 真实 dry-run（云主机）：create --event-id=58 → PASS dry-run 无 token
  EXIT:0；list → ok 空（内存）EXIT:0；create --run 无 env → BLOCKED
  缺 SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY EXIT:1，零写入如实。
- 真库烟测清单（主管应用 0002 后）：create --run 拿 token →
  confirm（env token）→ result --tx-hash → list 白名单核对 →
  execution_audit 逐行核对 created/confirmed/result_executed；
  错误 token 一次核对 confirm_rejected 且 detail 无 token。

## 初验修复（d7c0589 后）

- 入口判断改 pathToFileURL(process.argv[1]).href（Windows 路径兼容），
  无参数 spawn 测试断言 exit2+usage，抓入口失效。
- list 只读始终走 PostgREST env，缺 env BLOCKED exit1，不再返回
  内存空列表假装无数据；dry-run 只对写子命令。
- dry-run create 校验 action-type/amount/max-cost/contract/
  official-url/deadline，非法 FAIL exit1；dry-run confirm 缺 token
  BLOCKED exit1。测试数更新见回报。

## 主管真库验收摘要（2026-12-27T13:00Z 左右，T27 验收通过）

- 0002 迁移已应用真库：execution_audit 表已建，service_role 无
  update/delete 权限，PATCH/DELETE 均 403（append-only 生效）。
- Windows 真库烟测：create --run→confirm（env token）→result→list，
  execution id2 到 executed；id3 错误 token confirm 被拒
  （confirm_rejected）后 cancel。
- execution_audit 共 6 行：created/confirmed/result_executed +
  created/confirm_rejected/cancelled，detail 无 token/hash；
  list 白名单不含 confirm_token_hash。
- 云主机 Node22/24 150/150，Windows 126/126，无参数 exit2、
  非法 dry-run exit1。
