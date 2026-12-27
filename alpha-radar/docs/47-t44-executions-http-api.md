# T44 executions 操作单 HTTP API（缺口7后半）

- 日期: 2026-12-27
- 状态: PASS（主管线上验收通过）。
- Git Commit: 80b7fb8（主管已核对，T44 验收通过）

## 路由

- GET /api/alpha/executions?event_id=&status=&limit=
  （白名单字段，id desc，limit 默认 20 上限 100）
- GET /api/alpha/executions/:id
- POST /api/alpha/executions（eventId/decisionId?/actionType/
  amountPlanned/amountUnit/maxCost/contractAddress/officialUrl/
  deadlineAt/chain，调 decide.createExecution；201，
  confirmToken 明文只在本次响应返回一次）
- POST /api/alpha/executions/:id/confirm（body {token}，
  只从 body 读，query token 不认）
- POST /api/alpha/executions/:id/result（{txHash?,failed?,note?}）
- POST /api/alpha/executions/:id/cancel
- POST /api/alpha/executions/expire（可选 eventId）

## 鉴权与错误

全部路由 Authorization: Bearer <owner token>；owner token =
env.ALPHA_OWNER_TOKEN，未配置回退 env.AGENT_TASK_TOKEN；
都缺 503 BLOCKED owner_token_not_configured；缺失/错误 401
不泄露期望值；常量时间比较。OPTIONS 204（CORS 仅
GET/POST/OPTIONS + content-type/authorization），其他方法
405。DB env 缺失 503 db_not_configured，DB 失败 503
db_unreachable，错误 no-store。DecideError 映射：not_found
404、状态冲突（重复 confirm/未 confirmed result/终态
cancel/过期）409、bad_confirm_token 403、其余校验 400。

## 字段白名单与状态

响应永不含 confirm_token_hash；字段 id/event_id/decision_id/
action_type/chain/contract_address/official_url/amount_planned/
amount_unit/max_cost/deadline_at/status/confirmed_at/
executed_at/tx_hash/result_note/created_at/updated_at。
confirm 响应不回显 token/hash，日志不打印 token。状态机
沿 decide.js：confirm 一次消费、重复 409 不改行；result
只允许 confirmed；终态不可复活；未 confirm 绝不 executed。
不改 DDL、不碰私钥、不自动签名/交易。

## CF 适配

decide.js 已改 WebCrypto（crypto.subtle SHA-256、
getRandomValues token、手动常量时间比较），去掉
node:crypto，Node 与 CF Pages Functions 均可跑，无需
nodejs_compat；hashToken 变 async，测试同步 await。
repository.js 无 Node 专有 import。

## 测试与未验证项

新增 alpha-executions-api.test.mjs（memory repo 注入）：
401/503/405/CORS、回退 token、list/detail 白名单无 hash、
create token 一次、confirm body 成功/错误/query 不认/重复
409、result 前置 409、cancel/expire、终态 409、DB 失败
503 no-store。未验证：线上部署后主管实测（鉴权 secret
实际值、真库写路径）；launchpad 联动仍后置。

## 主管线上验收（2026-12-27）

actnow-cwi.pages.dev 实测：无 token/错 token=401；
AGENT_TASK_TOKEN 回退可读 list/detail 且无
confirm_token_hash；POST 创建 id=4（201，confirmToken
明文仅 create 一次）；query token 不认=400 token_required；
错 token=403；正确 confirm=200；重复 confirm=409；result
failed=200；终态数据仅审计不删。
