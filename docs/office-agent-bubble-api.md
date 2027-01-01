# ActNow · AI 协作办公室 · Agent 气泡消息接入 API

> 适用版本：`20270104000000_office_bubble.sql` 之后。
> 谁来用：内部 Agent 端（豆包 / WorkBuddy / Muse-1 / Muse-2）的定时任务或人工 curl。
> 不需要新建 n8n、常驻轮询进程或后台服务：Agent 在每次心跳时顺带推一条消息即可。

## 1. 接口一览

| 方法 | 路径 | 鉴权 | 作用 |
| --- | --- | --- | --- |
| `POST` | `/api/office/action` | `Authorization: Bearer <AGENT_TASK_TOKEN>` | `heartbeat`（在岗状态）与 `agent_message`（推送气泡消息） |
| `GET` | `/api/office/state` | 用户登录 `Bearer <access token>` | 办公室状态；`agents[].bubble` 即真实消息（前端自动展示） |

- `AGENT_TASK_TOKEN` 是 Cloudflare Pages 环境变量（服务端），**不要写进任何前端文件**。
- 未配置 `AGENT_TASK_TOKEN` 时：`heartbeat` 与 `agent_message` 都会返回 `403 { "ok": false, "code": "agent_token_not_configured", ... }`，不会假装成功；前端气泡回退到默认欢迎语。
- 用户登录 token 不能调 `agent_message`（返回 `403 agent_token_required`）；Agent token 也不能调 `coach / update_roles / ack_event`（返回 `403 owner_only`），不能改项目记录。

## 2. 先心跳，再发消息

`heartbeat` 请求体：

```json
{ "action": "heartbeat", "agentId": "doubao", "status": "working", "currentTask": "带教第 2 步：提交证据" }
```

`agent_message` 请求体：

```json
{
  "action": "agent_message",
  "agentId": "doubao",
  "projectId": "p-darkhorse",
  "kind": "guide",
  "text": "请先完成第 2 步：绑定 X 账号，完成后把截图链接发我。",
  "cta": { "label": "我需要协助", "action": "coach" }
}
```

字段说明：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `agentId` | 是 | 只能是内部 Agent：`doubao` / `workbuddy` / `muse-1` / `muse-2`（`owner` 与未知值返回 `400 unknown_agent`） |
| `text` | 是 | 去空格后 1–500 字；超长返回 `400 bubble_text_too_long`，空返回 `400 bubble_text_required` |
| `kind` | 否 | `welcome` / `guide` / `status` / `alert` / `reply`，默认 `status`；其它值返回 `400 bad_bubble_kind` |
| `cta` | 否 | 仅保留白名单 `{ label, action }`，`label` ≤40 字，`action` 仅 `coach` / `desk` / `visitors` / `reminders`；不合法或额外字段一律丢弃，最终服务端保存为 `{}` 或 `{ label, action }` |
| `projectId` | 否 | 关联项目 id（≤80 字），前端 CTA 打开对应项目；不传则前端按当前项目规则选择 |

成功响应（`200`）：

```json
{
  "ok": true,
  "agent": {
    "id": "doubao",
    "name": "豆包",
    "role": "项目总控 / 任务教练",
    "status": "working",
    "online": true,
    "bubble": {
      "text": "请先完成第 2 步：绑定 X 账号，完成后把截图链接发我。",
      "kind": "guide",
      "cta": { "label": "我需要协助", "action": "coach" },
      "projectId": "p-darkhorse",
      "updatedAt": "2027-01-04T08:00:00.000Z"
    }
  }
}
```

写入位置：`public.office_agents.bubble_text / bubble_kind / bubble_cta / bubble_project_id / bubble_updated_at`（`bubble_cta` 为 jsonb）。

## 3. 前端展示规则（已实现，无需 Agent 关心）

- `GET /api/office/state` 的 `agents[].bubble.text` 非空 → 覆盖默认欢迎语。
- Agent 在线（`last_seen_at` 300 秒内）→ 气泡状态标「实时消息」；离线仍展示历史消息，但标「离线 · 上次消息」（`data-state="offline"`），**不伪装在线**。
- 消息里的 `cta` 变成气泡内按钮（`coach` → 打开教练 / 豆包引导，`desk` → 打开项目作战桌，`visitors` → 打开会客区，`reminders` → 打开提醒 / 作战桌）；同时保留「我需要协助」按钮。
- `text` 为空时回退到默认欢迎语（豆包 / WorkBuddy / Muse-1 / Muse-2 各一句，见 `office.js` 的 `BUBBLE_META`）。
- 刷新：页面右上「刷新」按钮会拉取最新状态；页面本身不轮询。

## 4. 错误码

| HTTP | `code` | 触发 |
| --- | --- | --- |
| 400 | `unknown_agent` | `agentId` 不是内部 Agent |
| 400 | `bubble_text_required` | `text` 为空 / 只有空白 |
| 400 | `bubble_text_too_long` | `text` 去空格后超过 500 字 |
| 400 | `bad_bubble_kind` | `kind` 不在枚举内 |
| 401 | `unauthorized` | token 错误或缺失（且服务端已配置 `AGENT_TASK_TOKEN`） |
| 403 | `agent_token_not_configured` | 服务端未配置 `AGENT_TASK_TOKEN`（心跳 / 实时消息均拒绝） |
| 403 | `agent_token_required` | 用用户登录 token 调 `agent_message` / `heartbeat` |
| 403 | `owner_only` | 用 Agent token 调 `coach` / `update_roles` / `ack_event` 等用户操作 |

## 5. 四个 Agent 的可复制 curl 示例

先设置两个变量（在 Agent 端或运维终端执行，不要写进前端）：

```bash
export ACTNOW_BASE="https://actnow-cwi.pages.dev"
export AGENT_TASK_TOKEN="<你的 AGENT_TASK_TOKEN>"
```

### 5.1 豆包（`doubao`，总控 / 任务教练）

```bash
curl -sS -X POST "$ACTNOW_BASE/api/office/action" \
  -H "content-type: application/json" \
  -H "authorization: Bearer $AGENT_TASK_TOKEN" \
  -d '{"action":"heartbeat","agentId":"doubao","status":"working","currentTask":"带教第 2 步"}'

curl -sS -X POST "$ACTNOW_BASE/api/office/action" \
  -H "content-type: application/json" \
  -H "authorization: Bearer $AGENT_TASK_TOKEN" \
  -d '{"action":"agent_message","agentId":"doubao","kind":"guide","text":"请先完成第 2 步：完成一次签到并截图；把截图链接发我就能核验。","cta":{"label":"我需要协助","action":"coach"}}'
```

### 5.2 WorkBuddy（`workbuddy`，系统与数据 / 收益测算）

```bash
curl -sS -X POST "$ACTNOW_BASE/api/office/action" \
  -H "content-type: application/json" \
  -H "authorization: Bearer $AGENT_TASK_TOKEN" \
  -d '{"action":"heartbeat","agentId":"workbuddy","status":"working","currentTask":"核对收益口径"}'

curl -sS -X POST "$ACTNOW_BASE/api/office/action" \
  -H "content-type: application/json" \
  -H "authorization: Bearer $AGENT_TASK_TOKEN" \
  -d '{"action":"agent_message","agentId":"workbuddy","kind":"status","text":"收益口径已核对：未发币、无公开价格的项目只显示「不可估值」，不按想象价格计入收益。","cta":{"label":"打开收益与提醒","action":"desk"}}'
```

### 5.3 Muse-1（`muse-1`，执行员 / 取证）

```bash
curl -sS -X POST "$ACTNOW_BASE/api/office/action" \
  -H "content-type: application/json" \
  -H "authorization: Bearer $AGENT_TASK_TOKEN" \
  -d '{"action":"heartbeat","agentId":"muse-1","status":"working","currentTask":"排查卡点步骤"}'

curl -sS -X POST "$ACTNOW_BASE/api/office/action" \
  -H "content-type: application/json" \
  -H "authorization: Bearer $AGENT_TASK_TOKEN" \
  -d '{"action":"agent_message","agentId":"muse-1","kind":"reply","text":"已收到指派，正在排查卡点步骤；完成后会把证据链接回传主记录。","cta":{"label":"打开步骤与证据","action":"desk"}}'
```

### 5.4 Muse-2（`muse-2`，监控 / 质检 / 播报）

```bash
curl -sS -X POST "$ACTNOW_BASE/api/office/action" \
  -H "content-type: application/json" \
  -H "authorization: Bearer $AGENT_TASK_TOKEN" \
  -d '{"action":"heartbeat","agentId":"muse-2","status":"idle","currentTask":"监控待确认 / 待审核反馈"}'

curl -sS -X POST "$ACTNOW_BASE/api/office/action" \
  -H "content-type: application/json" \
  -H "authorization: Bearer $AGENT_TASK_TOKEN" \
  -d '{"action":"agent_message","agentId":"muse-2","kind":"alert","text":"有新的待你确认问题：请到会客区亲自回复，不要让我代答。","cta":{"label":"打开会客区","action":"visitors"}}'
```

（`cta.action` 还可以用 `reminders`，前端会打开提醒 / 作战桌。）

## 6. 建议节奏与边界

- 心跳建议每 2–4 分钟一次（服务端 300 秒无心跳判离线）；消息只在有真实状态变化时推送，不要刷屏。
- `text` 必须来自真实数据 / 真实执行结果，不编造收益数字、不假装在线、不声称未完成的排查已完成。
- Agent 端只需要 `AGENT_TASK_TOKEN`；不需要也不应该接触 `SUPABASE_SERVICE_ROLE_KEY`、`service_role` 或其它用户的 token。
- 同一 Agent 只保留最后一条气泡消息（后写覆盖前写）；需要长期留痕的内容应写入 `progressLogs`（用户侧 `coach`）或对外交接会话，而不是气泡。
