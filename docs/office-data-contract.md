# ActNow · AI 协作办公室 · 数据契约（P0）

> 版本：2027-01-07（第 3 块补全：P5 自媒体流程模板 + 羊毛同事 Agent 接入）· 对应迁移 `20270103000000_office.sql`、`20270104000000_office_bubble.sql`、`20270108000000_office_agent_tasks.sql`
> 单一事实源：项目主记录仍在账号 `user_metadata.actnow_projects`（客户端 `localStorage` 键 `actnow-projects-v1` 自动同步）。
> 本契约新增的都是**派生视图**或**协作表**：`office_agents`（注册表/心跳/气泡）、`office_events`（事件收件箱）、`office_agent_tasks`（Agent 任务队列投影，见 §5.2）。

## 1. 名字统一

全站代码、文档、页面统一用「**羊毛同事**」指外部协作者 / 外部 Agent（仓库检索「友商」= 0 处，P0 改名无需再改）。

## 2. Agent 注册表（`office_agents`）

| agent_id | 名称 | 角色 | kind | 默认工位 desk_index |
| --- | --- | --- | --- | --- |
| `owner` | 你 | 人工负责人 / 最终审核官 | `owner` | 6（审核台） |
| `doubao` | 豆包 | 项目总控 / 任务教练 | `internal` | 0 |
| `workbuddy` | WorkBuddy | 系统与数据 / 收益测算 | `internal` | 1 |
| `muse-1` | Muse-1 | 执行员 / 取证 | `internal` | 2 |
| `muse-2` | Muse-2 | 监控 / 质检 / 播报 | `internal` | 3 |
| （访客） | 羊毛同事 Agent | 仅公开交接包 + 自己的会话 | — | 访客区（休息区旁，不占工位） |

- 默认值写在迁移里；办公室状态接口会在缺行时补种（`ensureAgents`）。角色分派不写死在代码里：每个项目在 `roles` 字段里指定具体 Agent。
- **心跳约定**：内部 Agent 每 ≤ 4 分钟调用一次
  `POST /api/office/action`，`Authorization: Bearer <AGENT_TASK_TOKEN>`，
  Body：`{ "action": "heartbeat", "agentId": "muse-1", "status": "working" | "idle", "currentTask": "≤160 字" }`
  服务端写 `office_agents.last_seen_at`；`last_seen_at` 超过 300 秒即判定为**离线**（`online=false, status="offline"`）。没有心跳的 Agent 一律显示离线，不放假在线。
- **真实本机在岗客户端**：`scripts/office/local-presence.ps1`（单次执行，无常驻进程/循环）按真实进程检测 `doubao` / `workbuddy` / Chrome 主窗口标题含 Muse（同时 `muse-1` + `muse-2`），对在线 Agent 发送 `{action:"heartbeat", agentId, status:"idle", currentTask:"<角色> · 在岗待命"}`；`install-local-presence.ps1` 注册当前用户登录态计划任务（默认每 2 分钟，<300s 离线阈值，隐藏窗口、无需密码），详见 `docs/office-local-presence.md`。检测不到或应用关闭即停止心跳，300s 后自然离线。
- **在岗面板口径**：`GET /api/office/state` 的 `agents[]` 共 5 条（1 条 `kind=owner` + 4 条 `kind=internal`）；办公室右侧「Agent 在岗」只统计/展示 `kind !== "owner"` 的 4 个内部 Agent（标题 `x / 4 在线`，全部离线 `0 / 4`，全部心跳到位 `4 / 4`），owner「你」不出现在在岗面板也不计入在线数。
- 心跳只能由 Agent token 发起；`AGENT_TASK_TOKEN` 由环境变量配置（复用仓库存量变量）。用户 token 不能代发心跳；Agent token 不能改项目记录。

### 2.1 Agent 气泡消息（`office_agents.bubble_*`，迁移 `supabase/migrations/20270104000000_office_bubble.sql`）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `bubble_text` | text not null default `''` | 真实 Agent 推送的气泡正文（去空格后 ≤500 字）；为空时前端回退到默认欢迎语 |
| `bubble_kind` | text not null default `'welcome'` | 枚举：`welcome / guide / status / alert / reply` |
| `bubble_cta` | jsonb not null default `{}` | 白名单 `{ label, action }`，`action` 仅 `coach / desk / visitors / reminders`；其余字段与非法 action 一律丢弃 |
| `bubble_project_id` | text | 可选：消息关联的项目 id（前端 CTA 据此打开对应作战桌） |
| `bubble_updated_at` | timestamptz | 最近一次真实消息时间 |

- `GET /api/office/state` 返回的每个 `agents[]` 都带 `bubble: { text, kind, cta, projectId, updatedAt }`（未推送时 `text=''`、`kind='welcome'`、`cta={}`）。
- 前端规则：`bubble.text` 非空 → 覆盖默认欢迎语；在线显示状态标「实时消息」，离线（心跳超时）仍展示历史消息但标「离线 · 上次消息」，不伪装在线。
- 写入接口：`POST /api/office/action`，`Authorization: Bearer <AGENT_TASK_TOKEN>`，`{ "action": "agent_message", "agentId": "doubao", "projectId": "…可选", "kind": "guide", "text": "…", "cta": { "label": "我需要协助", "action": "coach" } }`；返回 `{ ok: true, agent: agentView }`。用户登录 token 调用一律 403；未配置 `AGENT_TASK_TOKEN` 时心跳与 `agent_message` 均返回 403 `agent_token_not_configured`。
- 完整示例、错误码与四个 Agent 的 curl 见 `docs/office-agent-bubble-api.md`。

## 3. 项目记录扩展字段（`user_metadata.actnow_projects[]`，服务端 `enrichProject` 自动派生）

```json
{
  "id": "p-darkhorse",
  "name": "DarkHorse Genesis（黑马骑士）",
  "platform": "DarkHorse",
  "status": "claimed",
  "completed": true,
  "cost": 0,
  "gain": null,
  "rewardText": "黑马骑士身份（UDA 待平台发放）；1,000 马蹄铁（已领取）；算力 110（身份保底 100）；挖矿每日约 25 马蹄铁（需定期领取，未领取部分每轮销毁）；邀请奖励直推 +200、二级 +50",
  "note": "马蹄铁仅为未来代币积分凭证，未发币无价格；每日产出记得领取。",
  "steps": "1. 打开官网，连接钱包并签名登录\n2. 绑定 X 账号并完成关注验证\n...（共 7 条）",
  "missingSteps": "准备一个常用邮箱\n准备好接收验证码的手机\n钱包留少量 Gas",
  "caution": "同一邮箱/钱包只能参与一次\n不要用临时邮箱，容易收不到验证码\n马蹄铁未发币、无公开价格，不要按想象价格算收益\n每日产出必须当天领取，未领取部分每轮销毁",
  "nextDate": "",
  "tags": ["羊毛", "空投"],

  "roles": { "recorder": "doubao", "director": "doubao", "notifier": "muse-2", "estimator": "workbuddy", "executor": "muse-1", "coach": "doubao", "reviewer": "muse-2" },
  "roleMeta": { "director": { "assignedAt": "2027-01-03T02:00:00.000Z", "assignedBy": "owner" } },

  "stepsTrack": [
    {
      "id": "s1", "title": "打开官网，连接钱包并签名登录", "instruction": "打开官网，连接钱包并签名登录",
      "status": "done", "evidenceRequired": true, "evidenceUrl": "", "evidenceNote": "",
      "completedAt": "2027-01-01T08:00:00.000Z", "verifiedBy": "doubao", "assignee": "", "updatedAt": null
    }
  ],

  "progressLogs": [
    {
      "id": "plmydc6evubilb", "at": "2027-01-03T02:10:00.000Z", "stepId": "s7", "stepTitle": "设置每日领取提醒，避免未领取部分被销毁",
      "actor": "owner", "actorName": "你", "kind": "stuck", "text": "每日领取总是忘记，想要自动提醒",
      "evidence": "", "next": "已生成阻塞任务并指派 Muse-1 排查：每日领取总是忘记，想要自动提醒",
      "assignee": "muse-1", "status": "open"
    }
  ],

  "earnings": {
    "invested": 0,
    "realized": null,
    "items": [
      { "text": "黑马骑士身份（UDA 待平台发放）", "kind": "pending" },
      { "text": "1,000 马蹄铁（已领取）", "kind": "claimed" },
      { "text": "算力 110（身份保底 100）", "kind": "info" },
      { "text": "挖矿每日约 25 马蹄铁（需定期领取，未领取部分每轮销毁）", "kind": "recurring" },
      { "text": "邀请奖励直推 +200、二级 +50", "kind": "info" }
    ],
    "expected": {
      "kind": "unvaluable",
      "amount": null,
      "reason": "未发币、无公开价格",
      "confidence": "low",
      "formula": "",
      "sources": []
    },
    "invalidConditions": [
      "未发币/无公开价格，不计入现金收益；发币或公布兑换规则后需重新测算",
      "周期产出需按时领取：挖矿每日约 25 马蹄铁（需定期领取，未领取部分每轮销毁）"
    ],
    "updatedAt": "2027-01-03T02:00:00.000Z"
  },

  "reminders": [
    { "key": "pending:黑马骑士身份（UDA 待平台发放）", "kind": "pending_grant", "title": "黑马骑士身份（UDA 待平台发放）", "cadence": "once", "note": "等待平台发放 / 到账，到账后更新状态", "due": "" },
    { "key": "recurring:挖矿每日约 25 马蹄铁（需定期领取，未领取部分每轮销毁）", "kind": "recurring_claim", "title": "挖矿每日约 25 马蹄铁（需定期领取，未领取部分每轮销毁）", "cadence": "daily", "note": "需定期领取，未领取部分会失效 / 销毁", "due": "" }
  ],

  "currentStepId": "",
  "stepsProgress": { "total": 7, "done": 7, "skipped": 0, "pending": 0, "inProgress": 0, "selfReported": 0, "verifyPending": 0, "blocked": 0, "percent": 100 },
  "handoffPackageId": ""
}
```

### 3.1 字段语义

| 字段 | 说明 |
| --- | --- |
| `roles` | 7 个角色 → `agent_id`。缺省按默认值班表；只能指派 `office_agents` 里已注册的 Agent。`update_roles` 会写 `roleMeta[k] = { assignedAt, assignedBy }`。 |
| `stepsTrack[]` | 步骤执行轨迹。旧记录没有该字段时由 `steps` 文本（`1. 2. 3.`）派生；项目 `completed=true` 时派生为全部 `done`。`instruction` 供教练面板「为什么做 / 点哪里 / 需要准备什么」。流程模板步骤（`id` 如 `m1..m8`）另带可选附加字段 `evidenceHint`（交什么证据）/ `prep`（需要准备）/ `risks`（易漏点），仅非空时保留，旧步骤不受影响。 |
| `stepsTrack[].status` | `pending` 待办 · `in_progress` 进行中 · `self_reported` 自报完成·待补证据 · `verify_pending` 待核验 · `done` 已完成 · `blocked` 卡住 · `skipped` 已跳过 |
| `evidenceRequired / evidenceUrl` | 需要交什么证据 / 已提交的证据链接（只接受 http/https） |
| `verifiedBy` | 核验人 `agent_id`（如 `doubao`、`owner`）；未核验为空 |
| `progressLogs[]` | 进度日志（时间、步骤、上报人 actor/actorName、类型 kind、文字、证据、下一步 next、指派 assignee、状态 open/done）。`kind`: `done / stuck / skip / evidence / verify / assign / note / agent_claim / agent_progress / agent_result / template`（`agent_*` 由 Agent 任务动作写入，actor=agent_id；`template` 由 `apply_template` 写入） |
| `earnings.invested / realized` | 已投入 / 已实现现金（`null` 显示「—」，不编造） |
| `earnings.items[].kind` | `claimed` 已领取未变现 · `pending` 待发放 · `recurring` 周期产出 · `info` 其他 |
| `earnings.expected.kind` | `estimated`（有公开价格/来源才允许，带 amount/confidence/formula/sources）或 `unvaluable`（**不可估值**，amount 恒为 `null`，必须写 reason） |
| `reminders[]` | `pending_grant` 待发放 · `recurring_claim` 周期领取（防漏领销毁） · `deadline` 关键日期 |
| `handoffPackageId` | 关联的对外交接空间 / 版本（由交接室写入，办公室只读展示） |
| `handoff`（仅接口返回） | `{ spaceId, status, currentVersion, pendingQuestionCount, pendingFeedbackCount, ... }` |
| `coachChat[]` | 豆包自由对话最近 20 条：`{ id, role: user|assistant, text, at, stepId }`；随项目主记录保存（`POST /api/office/coach-chat` 写入），不新建第二事实源；自由对话不改 `stepsTrack` |

### 3.2 收益测算硬规则（服务端 `normalizeEarnings`）

1. 只有「已核实」的数值才进 `invested / realized`；缺失给 `null`，页面显示「—」。
2. 没有公开价格 / 官方兑换规则时一律 `unvaluable`，`amount=null`，`reason` 只能写原因（如「未发币、无公开价格」），**禁止用 AI 想象的价格**。
3. 旧记录若带 `rewardUsd`（AI 估算）会作为 `estimated` 展示但强制标注「未附公开价格来源，请人工核验」，`confidence=medium`。
4. `invalidConditions` 必列：不可估值原因 + 每个周期/待发放权益的失效条件。

## 4. 教练动作 → 数据变化（`POST /api/office/action`）

| 动作 `op` | 步骤状态变化 | 进度日志 | 事件（下一次 state 派生） |
| --- | --- | --- | --- |
| `done`（无证据） | → `self_reported` | kind=`done`，text 含「待补证据」，next=下一步 | — |
| `done` + `evidenceUrl` | → `verify_pending`，记录证据 | kind=`done`，evidence=链接 | — |
| `stuck` | → `blocked`，`assignee=executor`（默认 `muse-1`，角色改派后跟随）；同步 upsert 一条 `pending` 任务 | kind=`stuck`，status=`open`，assignee=executor，next=已指派 …；响应带 `agentTask` | `blocked`（紧急，含项目/步骤/上报人/负责人/下一步） |
| `assign_muse` | → `blocked`，`assignee=executor`；同步 upsert 一条 `pending` 任务 | kind=`assign`，status=`open`；响应带 `agentTask` | `blocked` |
| `evidence` | `evidenceUrl` 写入；非 done 一律 → `verify_pending` | kind=`evidence` | — |
| `verify` | → `done`，`verifiedBy=owner`，`completedAt=now`；任务 `submitted→verified`（其余未关闭任务 `cancelled`） | kind=`verify` | 若原为 blocked 则自动归档事件；`agent_result` 事件同步归档 |
| `skip` | → `skipped`；未关闭任务 `cancelled` | kind=`skip` | 若原为 blocked 则自动归档事件；`agent_result` 事件同步归档 |

所有写入：`actor`（agent_id）= 操作者，`updatedAt=Date.now()`，写回账号 `user_metadata.actnow_projects`（同时更新 `actnow_projects_updated_at`）。旧步骤/角色/收益/日志字段在写入前先派生补齐，不会丢失原有记录字段。

### 4.1 套用流程模板（`apply_template`，模板定义在 `functions/api/_office-templates.js`）

- 同一份模板定义由前后端共用：`GET /api/office/state` 返回 `templates` 摘要（`id / name / shortName / description / stepCount`）；`POST /api/office/action { action:'apply_template', projectId, templateId:'media-v1', mode? }` 执行合并。
- 已上线模板：`media-v1`「自媒体内容生产 · P5」8 步（`m1..m8`：选题与热点核实 → 素材与事实核对 → 脚本与分镜 → 配音与字幕 → 剪辑与包装 → 标题与封面定稿 → 发布与归档 → 数据复盘），每步含 `title / instruction / evidenceRequired / evidenceHint / prep / risks`。
- 幂等规则：默认 `mode=append` 只补缺失（已存在同 `id` 的步骤不覆盖，保护已完成 / 已有证据 / 进度日志）；`mode=replace_pending` 只刷新仍为纯待办（`status=pending` 且无证据/无完成时间/无指派）的步骤文案，不重置状态；已存在且已完成/有证据的步骤始终跳过。
- 有新增或刷新时：`currentStepId = 当前未完成步骤`（追加到空项目时为 `m1`），追加一条 `progressLogs`：`{ kind:'template', actor:'owner', text:'套用自媒体内容生产模板 P5，新增 N 步，保留 M 步…', next:'第 X 步：…' }`，`updatedAt=Date.now()`；不修改 `completed` 与其它项目。
- 无新增且无刷新（重复套用）：不改步骤 / 日志 / `updatedAt`，返回 `noChange:true`、`addedIds:[]`、`skippedIds:[...]`、`log:null`。
- 返回：`{ ok:true, project, template, addedIds, skippedIds, replacedIds, added, skipped, replaced, noChange, log }`。错误：401 `unauthorized`、400 `project_required / template_required / unknown_template / bad_mode`、404 `project_not_found`（他人或不存在项目）。
- 前端入口：办公室作战桌「套用流程模板」下拉 + 内联确认；本地未同步到云端的项目会提示先同步云端再套用（`project_not_found` 同样映射为同步提示）。详见 `docs/office-selfmedia-template.md`。

## 5. 事件收件箱（`office_events`）

| kind | 触发 | 级别 | dedupe_key | 自动归档 |
| --- | --- | --- | --- | --- |
| `deadline` | 项目 `nextDate` ≤ 3 天内或已逾期（未完成） | ≤1 天 urgent | `deadline:{projectId}:{nextDate}` | 需手动 ack |
| `blocked` | 任一步骤 `status=blocked` | urgent | `blocked:{projectId}:{stepId}:{最近一条 stuck 日志 id}` | 步骤不再是 blocked → 自动标已读 |
| `recurring` | 项目有 `recurring_claim` 提醒 | normal | `recurring:{projectId}:{北京时间 YYYY-MM-DD}`（每天一条） | 需手动 ack |
| `pending_question` | 对外交接有未回复的 `need_owner` 访客消息 | urgent | `question:{messageId}` | 作者回复后自动标已读 |
| `pending_feedback` | 对外交接有待审核反馈 | normal | `feedback:{feedbackId}` | 审核后自动标已读 |
| `agent_result` | Agent 通过 `agent_result` 回传结果（任务 `submitted`） | urgent | `agent_result:{taskId}` | 用户 `verify` 或 `skip`/`done` 关闭任务后自动标已读 |

通知正文固定包含：项目名、发生了什么、谁上报、下一步、需要你做什么。同 owner 下 `dedupe_key` 唯一，重复读 state 不会新增；`ack_event` 标记已读（可单条或 `{all:true}`）。

### 5.2 Agent 任务队列（`office_agent_tasks`，迁移 `20270108000000_office_agent_tasks.sql`）

`stuck / assign_muse` 生成的可领取任务投影（不是第二事实源；步骤与日志仍写回 `stepsTrack / progressLogs`，最终核验仍归用户）。

| 列 | 说明 |
| --- | --- |
| `id` | bigserial 主键（API 里以字符串传递 `taskId`） |
| `owner_user_id` | 任务所属项目的用户（仅服务端内部使用，inbox 不返回） |
| `project_id / step_id / agent_id` | 项目、步骤、被指派的内部 Agent（默认 `muse-1`，`executor` 改派后跟随） |
| `title / instruction / evidence_required` | 步骤标题、说明、证据要求快照 |
| `context` | jsonb：`{ projectName, stepTitle, stepIndex, totalSteps, chain, sector, note, instruction }`（`note` 为用户卡点文本） |
| `status` | `pending / claimed / in_progress / submitted / verified / cancelled` |
| `claimed_at / progress_text / evidence_url / result_text` | 领取时间、最近进度、合法 http(s) 证据链接、回传结果 |
| `created_at / updated_at` | 时间戳 |

- 唯一约束：`(owner_user_id, project_id, step_id)` 上只对未关闭状态（`pending/claimed/in_progress/submitted`）建部分唯一索引；重复 `stuck` 走幂等 upsert（同一任务 id，不重复建）。
- 表缺失时（未执行迁移）：`stuck/assign_muse`、`GET /api/office/agent-inbox`、`agent_claim/agent_progress/agent_result` 均返回 503 `store_not_configured`，且 `stuck` 不会改动项目记录。
- `agent_claim` → 步骤 `in_progress` + `assignee=agent_id` + 日志 `agent_claim` + 气泡「已接单」；`agent_progress` → 日志 `agent_progress` + 任务 `in_progress/progress_text` + 气泡进度；`agent_result` → 有证据 `verify_pending` / 无证据 `self_reported`（**不得 done/verified**）+ 日志 `agent_result` + 事件 `agent_result` + 气泡「请核验」CTA `desk`；任务置 `submitted`。
- 接口与 curl 示例见 `docs/office-agent-execution-api.md`；教练对话见 `docs/office-coach-chat-api.md`。

## 6. 接口清单

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/office/state` | 用户 Bearer | 办公室全量状态：`agents / projects / community（跨用户脱敏共享池）/ handoff / events / kpis / due / today / serverNow` |
| POST | `/api/office/action` | 用户 Bearer | `coach` / `apply_template`（套用流程模板 `media-v1`，幂等合并进 `stepsTrack`） / `adopt_shared`（领取未做任务并指派所选 Agent） / `update_roles` / `ack_event` / `agents` |
| POST | `/api/office/action` | `AGENT_TASK_TOKEN` | `heartbeat` / `agent_message`（真实 Agent 气泡消息，写入 `bubble_*`） / `agent_claim` / `agent_progress` / `agent_result` |
| GET | `/api/office/agent-inbox?agentId=muse-1` | `AGENT_TASK_TOKEN` | 该 Agent 的 `pending/claimed/in_progress/submitted` 任务（不含 owner 账号/收益明细等隐私字段）；未配置 token 403 `agent_token_not_configured`；用户登录 token 403 `agent_token_required` |
| POST | `/api/office/coach-chat` | 用户 Bearer | 豆包 AI 对话教练（只基于当前用户自己的项目 + 当前步骤；模型未配置 503 `model_not_configured`；最近 20 条保存到项目记录 `coachChat`） |
| POST | `/api/project-handoff` 等 | 用户 / 访客 | 交接包发布、会客区回复、反馈审核（沿用既有接口，见 `docs/project-handoff-agent-api.md`）；发布成功后作者浏览器 `localStorage["actnow-handoff-share-v1"]`（键为 `spaceId`）临时保存 `{ spaceId, projectId, projectName, shareUrl, token, inviteCode, version, expiresAt, allowFeedback, savedAt }`，仅用于在「交接发布成功 / 办公室会客区」生成「交给羊毛同事 Agent」接入卡（含接入提示词与参考客户端命令）；撤销时立即删除；办公室只为当前登录用户自己且状态为 `published` 的 `spaceId` 渲染，不写入静态资源或日志 |
| — | `scripts/handoff/wool-colleague-agent.mjs` | 环境变量 `ACTNOW_BASE / HANDOFF_TOKEN / HANDOFF_INVITE_CODE` | 外部「羊毛同事 Agent」参考客户端（不读登录态 / Supabase key）：读公开包 → 资料内提问 → 资料外/隐私问题（`needOwner`）→ 轮询作者回复 → 提交实操反馈；`--dry-package` 只读公开包；见 `docs/wool-colleague-agent-guide.md` |

## 7. 跨用户项目互通（2027-01-08）

- **事实源不变**：各账号的 `user_metadata.actnow_projects` 仍是唯一项目主记录；`GET /api/office/state` 只读聚合全站账号，返回脱敏的 `community.projects[]`，不建第二份项目主表、不改个人记录。
- **匹配键**：`key = normalizeProjectKey(project.name)`（NFKC、小写、去空白与常见标点）；同名任务跨账号归为同一条共享任务。领取副本保留同名，后续自动匹配。
- **状态口径**（当前登录用户视角）：
  - `todo`：其他成员记录过、当前账号没有同名项目 → 前端「未做任务」卡片；`mine=false`。
  - `shared`：当前账号有，且其他成员也记录过 → 自己的项目卡片标「已互通 · N 人记录」。
  - `mine_only`：只有当前账号有，其他成员没有记录 → 自己的项目卡片标「对方未做」；在对方账号视角里该任务就是 `todo`。
- **共享字段（严格白名单）**：`name / platform / chain / sector / tags / status / isCompleted / steps[{title,instruction,evidenceRequired,evidenceHint,prep,risks}] / missingSteps / caution`，全部经 `scrubText` 脱敏并清理邀请码与长令牌；**不共享项目 URL**（部分 URL 可能是带个人 token 的订阅/邀请链接）。**绝不下发**：`ownerId`、邮箱、手机、社交账号、钱包地址、备用码、密码、成本/收益/奖励、私密 `note`、进度日志、证据链接。
- **领取并选择 Agent**：`POST /api/office/action`（用户 Bearer）`{ action:"adopt_shared", key, agentId }`；`agentId` 仅允许 `doubao / workbuddy / muse-1 / muse-2`。成功后：
  1. 在当前用户 `actnow_projects` 创建本地项目副本（`sharedFrom.key` 标记来源，仅公开步骤/注意事项，个人敏感字段为空）；
  2. 第 1 步 `pending`、`assignee=agentId`，写一条 `assign` 进度日志，`roles.executor=agentId`；
  3. 通过 `upsertTaskForStep` 生成 `office_agent_tasks` 的 `pending` 任务并进入所选 Agent 收件箱（`GET /api/office/agent-inbox?agentId=...` 可读、可 `agent_claim`）；
  4. 若任务入队失败则回滚刚创建的项目副本，不伪装成功。重复领取返回 409 `already_recorded`；找不到来源 404 `shared_task_not_found`；若对方只记了项目名没写步骤，则自动补 1 步「查清任务规则并给出可执行步骤」再入队，不因 0 步卡住。
- **前端**：`office.html` 新增「未做任务」筛选标签 + KPI；共享卡片 `data-of="open-shared"` 打开共享抽屉（公开步骤 + 4 个 Agent 按钮），点击 `data-of="adopt-shared"` 领取后自动刷新并打开新项目的教练面板。`office.js` / `office.css` 资源版本 `20270108b`。
- **测试**：`scripts/office/api-smoke.mjs`（31 项，含跨用户脱敏、领取、入队、claim、重复 409）；`scripts/office/e2e.mjs` 第 43 步「跨用户项目互通（桌面 + 393px 手机端）」；截图存 `docs/office-test/shared-*.png`。
