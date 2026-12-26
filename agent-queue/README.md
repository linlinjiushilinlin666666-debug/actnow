# Agent 任务队列（Supabase 版调用契约）

2026-12-26 整改二：存储由 kvdb 迁 Supabase 同项目 `agent_queue` schema
（`tasks` + `presence` 两表，DDL 见 `db/migrations/0001_init.sql`，主管在
Supabase 建 schema 并暴露 API 后生效）。旧 kvdb 队列已废弃，代码不再读写。

## 鉴权（全部接口，无例外）

所有方法（投递/列表/单条/claim/progress/result/presence 列表/心跳）统一校验：

```
Authorization: Bearer <AGENT_TASK_TOKEN>
```

- 无 token 或错 token → `401 {"ok":false,"error":"unauthorized"}`
- Pages env 未配 `AGENT_TASK_TOKEN` → `503 auth_not_configured`（拒绝服务，不敞开放行）
- env 未配 `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` → `503 queue_store_not_configured`
- `OPTIONS` 预检不鉴权（CORS 需要），不返回任何数据。
- token 只放各端 secret/env，不进代码、不进聊天明文、不进日志。

需要的 Pages Production env：`AGENT_TASK_TOKEN`、`SUPABASE_URL`、
`SUPABASE_SERVICE_ROLE_KEY`（与 launchpad 共用后两项）。

## 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/agent-tasks` | 投递，`idempotencyKey` 幂等（重复返回 `deduped:true` 与原任务） |
| GET | `/api/agent-tasks?status=pending` | 列表（priority 降序、createdAt 升序，上限 500） |
| GET | `/api/agent-tasks/:id` | 单条轮询 |
| POST | `/api/agent-tasks/:id/claim` | 原子领单，仅 pending 可领，并发第二领 409 |
| POST | `/api/agent-tasks/:id/progress` | 进度 `{progress, step}`，终态 409 |
| POST | `/api/agent-tasks/:id/result` | 回写 `{status, result, error, artifacts, progress, step}` |
| GET | `/api/agent-presence` | 节点列表（含 `live` 掉线判定，300 秒） |
| POST | `/api/agent-presence/heartbeat` | 心跳；`currentTaskId` 省略=保留、传 `""`=清空 |

状态机：`pending → in_progress → done / failed / pending_approval`。
响应任务形状与旧队列一致（camelCase + `durationSec`）。

## Muse 领单 worker 示例（恢复自动领单后照此带 Bearer）

```bash
BASE=https://actnow-cwi.pages.dev
AUTH="Authorization: Bearer $AGENT_TASK_TOKEN"   # token 从 worker 的 secret 注入，不写进脚本

# 心跳（空闲）
curl -s -X POST "$BASE/api/agent-presence/heartbeat" -H "$AUTH" -H 'content-type: application/json' \
  -d '{"agentId":"MS-A","name":"Muse 主号","platform":"Meta Muse","status":"online"}'

# 查待领
curl -s "$BASE/api/agent-tasks?status=pending" -H "$AUTH"

# 领单
curl -s -X POST "$BASE/api/agent-tasks/<id>/claim" -H "$AUTH" -H 'content-type: application/json' \
  -d '{"claimedBy":"MS-A"}'

# 进度
curl -s -X POST "$BASE/api/agent-tasks/<id>/progress" -H "$AUTH" -H 'content-type: application/json' \
  -d '{"progress":50,"step":"执行中"}'

# 回写
curl -s -X POST "$BASE/api/agent-tasks/<id>/result" -H "$AUTH" -H 'content-type: application/json' \
  -d '{"status":"done","result":"结论…","artifacts":[],"progress":100,"step":"完成"}'
```

注意：自动领单当前已停用，恢复等主管通知；恢复时 worker 必须能拿到
`AGENT_TASK_TOKEN`（secret 注入），拿不到就不要恢复。
