# ActNow · AI 协作办公室 · Agent 任务执行闭环 API（第 2 块）

> 版本：2027-01-07 · 迁移：`supabase/migrations/20270108000000_office_agent_tasks.sql`
> 解决的问题：用户在教练面板点「卡住了 / 让 Muse 代做」后不再只是写一条日志，而是生成一条 Agent 可领取的任务；Agent 能查收件箱、接单、报进度、回传结果与证据；最终核验仍归用户本人。

## 1. 事实源与边界

- 项目主记录仍是账号 `user_metadata.actnow_projects` 里的 `stepsTrack / progressLogs`。
- `office_agent_tasks` 只是**任务队列投影**：`stuck / assign_muse` 时同步 upsert 一条 `pending` 任务；
  `agent_claim / agent_progress / agent_result` 都写回项目主记录；`verify / skip / done` 关闭任务。
- **Agent 不能把步骤标成 `done` / `verified`**：`agent_result` 只会把步骤置为 `verify_pending`（带合法证据）或 `self_reported`（无证据）；只有登录用户本人点「核验通过」才会 `done + verifiedBy=owner`。
- 默认被指派 Agent 为 `muse-1`；如果项目角色分派里的 `executor` 改成 `workbuddy / doubao / muse-2`，新任务跟随改派，并重置为 `pending`。

## 2. 状态机

```
pending ──agent_claim──▶ claimed ──agent_progress──▶ in_progress
   │                        │                            │
   │                        └─────────agent_result───────┴──▶ submitted
   │                                                           │
   │                             用户 verify（步骤 done）──▶ verified
   │                                                           │
   └──────── 用户 done / skip（取消未完成任务）──────────────────▶ cancelled
```

| 状态 | 含义 | 进入方式 |
| --- | --- | --- |
| `pending` | 待领取（已指派给某个内部 Agent） | `stuck` / `assign_muse` upsert |
| `claimed` | 已接单 | `agent_claim`（仅本人 `pending` 任务） |
| `in_progress` | 处理中（可带 `progress_text`） | `agent_progress` |
| `submitted` | 已回传结果，**等待用户核验** | `agent_result` → 步骤 `verify_pending`（有证据）或 `self_reported`（无证据） |
| `verified` | 用户核验通过（步骤 `done`） | 用户 `coach op=verify` |
| `cancelled` | 已关闭：用户改点 `done`（未回传的任务）或 `skip` | 用户 `coach op=done/skip` |

- 同一 `owner_user_id + project_id + step_id` 的未关闭任务（`pending / claimed / in_progress / submitted`）只保留一条：重复 `stuck` 走幂等 upsert，返回同一个 `taskId`（`taskCreated:false`）。
- `done` 时：`submitted` 的任务保留（仍待用户核验），`pending / claimed / in_progress` 的任务置 `cancelled`。
- `verify` 时：`submitted → verified`，其余未关闭任务 `cancelled`；对应 `agent_result` 事件自动标已读。
- `skip` 时：所有未关闭任务 `cancelled`，对应事件归档。

## 3. 环境变量与表缺失行为

| 变量 | 说明 |
| --- | --- |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | 既有服务端存储配置 |
| `AGENT_TASK_TOKEN` | 内部 Agent 共用 token（`Authorization: Bearer <token>`）；**不写进仓库/前端**，与心跳、`agent_message` 共用 |

- 未配置 `AGENT_TASK_TOKEN`：`GET /api/office/agent-inbox`、`heartbeat`、`agent_message`、`agent_claim`、`agent_progress`、`agent_result` 均返回 `403 { ok:false, code:"agent_token_not_configured" }`。
- 未执行 `20270108000000_office_agent_tasks.sql`：`stuck / assign_muse`、`inbox`、`agent_claim/agent_progress/agent_result` 均返回 `503 { ok:false, code:"store_not_configured" }`，且 `stuck` 不会先改项目记录（不假装成功）。

## 4. 接口：查看收件箱

`GET /api/office/agent-inbox?agentId=muse-1`

- 鉴权：`Authorization: Bearer <AGENT_TASK_TOKEN>`（仅内部 Agent；用户登录 token 一律 403）。
- 返回该 Agent 的 `pending / claimed / in_progress / submitted` 任务（按 `created_at desc`，最多 50 条），**不返回** owner 账号、邮箱、收益明细、成本等隐私字段。

```bash
curl -s "$ACTNOW_BASE/api/office/agent-inbox?agentId=muse-1" \
  -H "Authorization: Bearer $AGENT_TASK_TOKEN"
```

```json
{
  "ok": true,
  "agentId": "muse-1",
  "agentName": "Muse-1",
  "counts": { "pending": 1, "claimed": 0, "in_progress": 0, "submitted": 0 },
  "tasks": [
    {
      "id": "12",
      "projectId": "p-agent-loop",
      "stepId": "s1",
      "agentId": "muse-1",
      "agentName": "Muse-1",
      "projectName": "Agent 闭环测试项目",
      "stepTitle": "打开官网并连接钱包",
      "stepIndex": 1,
      "totalSteps": 3,
      "chain": "LoopChain",
      "sector": "测试",
      "instruction": "打开官网并连接钱包",
      "evidenceRequired": false,
      "note": "钱包连不上，一直转圈",
      "status": "pending",
      "claimedAt": null,
      "progressText": "",
      "evidenceUrl": "",
      "resultText": "",
      "stepStatus": "blocked",
      "stepStatusLabel": "卡住",
      "createdAt": "2027-01-07T10:00:00.000Z",
      "updatedAt": "2027-01-07T10:00:00.000Z"
    }
  ],
  "serverNow": "2027-01-07T10:00:01.000Z"
}
```

## 5. 接口：任务动作（`POST /api/office/action`，仅 Agent token）

> 用户登录 token 调用这些 action 一律 `403 agent_token_required`；Agent token 不能调用 `coach/update_roles/ack_event`（`403 owner_only`）。

### 5.1 `agent_claim` — 接单

```json
{ "action": "agent_claim", "agentId": "muse-1", "taskId": "12", "text": "可选：接单备注" }
```

- 仅能领取**分配给自己**的 `pending` 任务。
- 写回项目主记录：步骤 `status='in_progress'`、`assignee=agentId`；追加 `progressLogs`：`kind='agent_claim'`、`actor=agentId`、`actorName`、`status='open'`。
- 自动推一条 `agent_message` 气泡：`已接单：第 1/3 步「…」，正在处理，完成后回传结果与证据。`（CTA `{ label:"查看作战桌", action:"desk" }`）。
- 返回 `{ ok:true, task, project, log, agent }`。

### 5.2 `agent_progress` — 报进度

```json
{ "action": "agent_progress", "agentId": "muse-1", "taskId": "12", "text": "已定位到 RPC 超时，正在切换备用节点" }
```

- 仅 `claimed / in_progress` 的本人任务；`text` 必填且 ≤500 字。
- 写 `progressLogs`（`kind='agent_progress'`），任务 `status='in_progress'`、`progress_text=text`；推气泡 `进度更新：…`（CTA `desk`）。
- 返回 `{ ok:true, task, project, log, agent }`。

### 5.3 `agent_result` — 回传结果（+ 可选证据）

```json
{
  "action": "agent_result",
  "agentId": "muse-1",
  "taskId": "12",
  "text": "已完成：切换节点后领取成功",
  "evidenceUrl": "https://example.com/proof/loop-s1.png"
}
```

- 仅自己的未关闭任务（`pending / claimed / in_progress`）；`submitted` 及以后重复回传 → `409 task_state_conflict`；`text` 必填 ≤500 字。
- `evidenceUrl` 必须为合法 `http(s)` 链接（拒绝 `javascript:`、`data:`、`localhost`、内网地址）；省略或空字符串表示「无证据」。
- 写回项目主记录：
  - 有证据：步骤 `verify_pending` + `evidenceUrl`；日志 `kind='agent_result'`、`actor=agentId`、`evidence=evidenceUrl`。
  - 无证据：步骤 `self_reported`（自报完成 · 待补证据）；日志 `evidence=''`。
  - **绝不置 `done` / `verified`**。
- 任务置 `submitted`（`result_text`、`evidence_url`）。
- 自动推 `agent_message`：`已完成第 1/3 步「…」，已附证据，请核验：…`（CTA `{ label:"打开作战桌核验", action:"desk" }`）。
- 给 owner 生成 `office_events`：`kind='agent_result'`、`severity='urgent'`、`dedupe_key='agent_result:{taskId}'`，正文含项目/步骤/回传 Agent/结果/证据/「需要你：…点核验通过后才算完成」。
- 返回 `{ ok:true, task, project, log, event, agent }`。

## 6. 错误码

| HTTP | `code` | 场景 |
| --- | --- | --- |
| 400 | `unknown_agent` | `agentId` 缺失/不是内部 Agent（`doubao / workbuddy / muse-1 / muse-2`；`owner` 不可作为任务 Agent） |
| 400 | `bad_task_id` | `taskId` 不是数字 |
| 400 | `text_required` / `text_too_long` | `agent_progress / agent_result` 缺 `text` 或超过 500 字 |
| 400 | `bad_evidence_url` | `evidenceUrl` 不是合法 `http(s)` 公网链接 |
| 401 | `unauthorized` | 无/错误 Agent token |
| 403 | `agent_token_not_configured` | 服务端未配置 `AGENT_TASK_TOKEN` |
| 403 | `agent_token_required` | 用用户登录 token 调 Agent 动作 / inbox |
| 403 | `task_not_owned` | 任务不是分配给该 `agentId` 的 |
| 403 | `owner_only` | Agent token 调用户动作（coach / update_roles / ack_event） |
| 404 | `task_not_found` | 任务不存在 |
| 404 | `project_not_found` / `step_not_found` | 任务对应的项目/步骤已不存在 |
| 409 | `task_state_conflict` | 状态不允许（重复领取、submitted 后重复回传、已取消任务领取、步骤已完成/跳过） |
| 503 | `store_not_configured` | 未执行 `20270108000000_office_agent_tasks.sql`（表缺失） |
| 503 | `store_not_configured` | 服务端 Supabase 未配置（inbox 等） |

## 7. 接入桥：`scripts/office/agent-client.mjs`

单次命令桥（Node 18+ 内置 `fetch`，无第三方包；**不常驻、不轮询**；不写死 token）：

```bash
export ACTNOW_BASE="https://<你的 ActNow 站点>"
export AGENT_TASK_TOKEN="<与服务端 AGENT_TASK_TOKEN 一致，勿提交到仓库>"
export AGENT_ID="muse-1"   # doubao | workbuddy | muse-1 | muse-2

# 查看收件箱
node scripts/office/agent-client.mjs inbox
# 接单 / 报进度 / 回传
node scripts/office/agent-client.mjs claim --task 12
node scripts/office/agent-client.mjs progress --task 12 --text "已定位到 RPC 超时"
node scripts/office/agent-client.mjs result --task 12 --text "已完成" --evidence "https://example.com/proof.png"
node scripts/office/agent-client.mjs result --task 12 --text "已完成，证据待补"
# 心跳 / 气泡消息
node scripts/office/agent-client.mjs heartbeat --status working --task "处理任务 12"
node scripts/office/agent-client.mjs message --text "已接单：任务 12" --kind status --project p-agent-loop --cta-label "查看作战桌" --cta-action desk
node scripts/office/agent-client.mjs --help
```

- 成功退出码 0 并输出 JSON；接口/网络失败退出码 1（输出 `{ ok:false, code, error }`）；参数/环境变量缺失退出码 2。
- 每个命令只发一次 HTTP 请求；**不要**把它包成 `while(true)` 或常驻守护进程。由各 Agent 在自己的任务执行时按需调用。

## 8. 各 Agent 端接入示例（curl）

> 四个内部 Agent 共用同一套接口，只是 `agentId` 不同；示例分别用 `muse-1`（执行/取证）、`workbuddy`（系统与数据）、`doubao`（总控/教练）、`muse-2`（监控/质检/播报）。

### Muse-1（执行员 / 取证）：查收件箱 → 接单 → 报进度 → 回传证据

```bash
# 1) 看有哪些指派给我的任务
curl -s "$ACTNOW_BASE/api/office/agent-inbox?agentId=muse-1" -H "Authorization: Bearer $AGENT_TASK_TOKEN"

# 2) 接单
curl -s -X POST "$ACTNOW_BASE/api/office/action" \
  -H "Authorization: Bearer $AGENT_TASK_TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"agent_claim","agentId":"muse-1","taskId":"12"}'

# 3) 报进度
curl -s -X POST "$ACTNOW_BASE/api/office/action" \
  -H "Authorization: Bearer $AGENT_TASK_TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"agent_progress","agentId":"muse-1","taskId":"12","text":"已定位到 RPC 超时，正在切换节点"}'

# 4) 回传结果与证据（https 链接）
curl -s -X POST "$ACTNOW_BASE/api/office/action" \
  -H "Authorization: Bearer $AGENT_TASK_TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"agent_result","agentId":"muse-1","taskId":"12","text":"已完成：切换节点后领取成功","evidenceUrl":"https://example.com/proof/loop-s1.png"}'
```

### WorkBuddy（系统与数据 / 收益测算）：`executor` 改派给它时接单并回传

```bash
curl -s "$ACTNOW_BASE/api/office/agent-inbox?agentId=workbuddy" -H "Authorization: Bearer $AGENT_TASK_TOKEN"
curl -s -X POST "$ACTNOW_BASE/api/office/action" \
  -H "Authorization: Bearer $AGENT_TASK_TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"agent_claim","agentId":"workbuddy","taskId":"14"}'
curl -s -X POST "$ACTNOW_BASE/api/office/action" \
  -H "Authorization: Bearer $AGENT_TASK_TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"agent_result","agentId":"workbuddy","taskId":"14","text":"已按不可估值口径核对收益，证据见链接","evidenceUrl":"https://example.com/proof/workbuddy.png"}'
```

### 豆包（总控 / 任务教练）：可被改派为执行；平时也可广播教学进度气泡

```bash
curl -s "$ACTNOW_BASE/api/office/agent-inbox?agentId=doubao" -H "Authorization: Bearer $AGENT_TASK_TOKEN"
curl -s -X POST "$ACTNOW_BASE/api/office/action" \
  -H "Authorization: Bearer $AGENT_TASK_TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"agent_message","agentId":"doubao","kind":"guide","text":"请先完成第 1 步：打开官网并连接钱包","projectId":"p-agent-loop","cta":{"label":"我需要协助","action":"coach"}}'
```

### Muse-2（监控 / 质检 / 播报）：`executor` 改派为它时接单；平时播报质检异常

```bash
curl -s "$ACTNOW_BASE/api/office/agent-inbox?agentId=muse-2" -H "Authorization: Bearer $AGENT_TASK_TOKEN"
curl -s -X POST "$ACTNOW_BASE/api/office/action" \
  -H "Authorization: Bearer $AGENT_TASK_TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"agent_message","agentId":"muse-2","kind":"alert","text":"质检提醒：有 1 个待核验步骤"}'
```

## 9. 前端如何呈现

- 项目记录卡片 / 作战桌 / 教练面板：步骤 `in_progress` 且 `assignee` 为 Agent → 显示「Agent 处理中 · Muse-1」；最近一条该步骤日志为 `agent_result` 且 `verify_pending` → 显示「待你核验」（`self_reported` → 「Agent 已回传 · 待补证据」）。
- 进度日志显示 Agent 名称、时间、内容、证据链接（`agent_claim` / `agent_progress` / `agent_result` 三种标签）。
- 气泡消息沿用 `agent_message`（折叠胶囊只显示提示点/高亮，不自动展开、不泄露正文）。
- 用户仍可点「核验通过」完成；`agent_result` 事件会出现在顶部提醒条，核验/跳过/完成后自动归档。

## 10. 测试与验证

- `node scripts/office/api-smoke.mjs`：覆盖 inbox 鉴权、任务 upsert/幂等、claim/progress/result、坏证据、越权、状态冲突、用户核验 verified、done/skip 取消、表缺失 503。
- `node scripts/office/e2e.mjs`：覆盖页面自动同步显示「Agent 处理中 · Muse-1」「待你核验」、`agent-client.mjs` claim/progress/result、气泡提示点与 CTA、用户核验、事件提醒与归档。
- 结果与已知边界见 `docs/office-realtime-report.md`。
