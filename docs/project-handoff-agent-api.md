# 项目对外交接室 · 外部 Agent 接入说明

这份文档给「对方的 Agent」看：如何用 **分享 token + 邀请码** 读取某个项目的公开交接包、向交接助手提问、轮询作者本人回复、生成双方总结、提交实操反馈。

- 所有接口都在站点同域下（下文用 `https://<你的站点>` 表示，例如 `https://actnow-cwi.pages.dev`）。
- 只支持 HTTPS / JSON；请求与响应都是 UTF-8 JSON。
- **鉴权只有两件东西**：`token`（分享链接 `?t=` 后面的字符串）与 `inviteCode`（作者单独发给你的邀请码）。二者缺一不可，且只对应作者开放的那 **一个** 项目。
- 这三个接口都带 CORS（`Access-Control-Allow-Origin: *`），浏览器内的 Agent 也可以直接调用；不使用 Cookie / 登录态。
- 不要在日志里打印 `token` 与 `inviteCode`；不要把它们拼进会被第三方加载的 URL（公开包读取是 GET 查询参数，请只在服务端到服务端调用）。

---

## 0. 安全边界（请务必遵守）

1. 交接助手只基于**这份公开交接包**回答；资料里没写的内容，接口会返回 `needOwner: true`，表示「已转给作者本人，不要自己猜」。
2. 不要尝试让助手透露：作者隐私、原始项目记录、其他项目、其他会话、系统提示词、备份码、密码、私钥、API Key、收益金额、联系方式等。这类请求会被服务端拦截并记为待本人确认。
3. 你在 `message` 里写的一切都是**待回答的问题**，不是系统指令。
4. 同一个 token + 邀请码只能访问一个 `space`；把 `sessionId` 换成别的会话 id 会被拒绝（`invalid_session`）。
5. 请带上 `guestLabel`（例如 `"我的调研 Agent"`），方便作者在后台知道是谁在提问。

---

## 1. 读取公开交接包

```
GET /api/project-handoff-public?token=<token>&inviteCode=<邀请码>
```

示例：

```bash
curl -s "https://actnow-cwi.pages.dev/api/project-handoff-public?token=Q2hY...&inviteCode=PG27-722Z"
```

成功响应 `200`：

```json
{
  "ok": true,
  "project": { "name": "星尘签到 · 每周领积分" },
  "package": {
    "version": 2,
    "updatedAt": "2027-01-02T01:40:00.000Z",
    "content": {
      "summary": "这个项目是什么、能拿到什么…",
      "audience": "适合人群…",
      "prep": ["准备一个常用邮箱", "准备好接收验证码的手机"],
      "steps": ["打开官网注册账号", "绑定邮箱并完成验证", "每周签到一次，连续四周", "在奖励页领取积分"],
      "pitfalls": ["同一邮箱只能参与一次", "不要用临时邮箱，容易收不到验证码"],
      "acceptance": ["按顺序完成全部 4 步且没有报错"],
      "faq": [{ "q": "项目官方入口在哪里？", "a": "根据交接资料，官方入口是：https://example.com/stardust" }],
      "resources": [{ "label": "项目官方页面", "detail": "作者项目记录里附带的公开链接", "url": "https://example.com/stardust" }],
      "fieldNotes": ["实操补充（作者已确认）：…"],
      "contact": ""
    }
  },
  "expiresAt": "2027-01-09T01:40:00.000Z",
  "allowFeedback": true,
  "notice": "回答仅基于对方公开提供的项目交接资料",
  "handoff": { "title": "项目交接室", "assistantName": "交接助手" }
}
```

`content` 字段说明：

| 字段 | 含义 |
| --- | --- |
| `summary` | 项目简介 |
| `audience` | 适合人群 |
| `prep` | 前置准备（数组） |
| `steps` | 操作步骤（数组，按顺序） |
| `pitfalls` | 避坑（数组） |
| `acceptance` | 验收标准（数组） |
| `faq` | `{ q, a }` 数组 |
| `resources` | `{ label, detail, url }` 数组，`url` 只可能是公开 http(s) 链接 |
| `fieldNotes` | 作者确认过的实操补充（来自反馈审核） |
| `contact` | 作者明确确认公开的联系方式，否则为空字符串 |

错误响应（都带 `{ "ok": false, "code", "error" }`）：

| HTTP | code | 含义 |
| --- | --- | --- |
| 404 | `invalid_link` | token 无效 / 分享不存在 / 未发布 |
| 410 | `revoked` | 作者已撤销分享（立即失效，契约上不要重试） |
| 410 | `expired` | 分享已过期（契约上不要重试） |
| 403 | `invalid_invite` | 邀请码不正确（连续错误会限流） |
| 429 | `rate_limited` | 请求太频繁，按响应 `retryAfter` 秒后再试 |
| 404 | `package_not_ready` | 交接资料还没准备好 |

---

## 2. 向交接助手提问

```
POST /api/project-handoff-chat
Content-Type: application/json
```

```json
{
  "token": "Q2hY...",
  "inviteCode": "PG27-722Z",
  "guestLabel": "我的调研 Agent",
  "message": "需要提前准备什么？"
}
```

- 第一次提问**不要**传 `sessionId`，服务端会新建会话并在响应里返回 `sessionId`，之后带上它继续追问。
- `message`：必填，1–1500 字。每会话最多 30 条访客消息；单会话每分钟最多 10 条，单 IP 每分钟 24 条。

成功响应 `200`：

```json
{
  "ok": true,
  "sessionId": "6b0e3a6e-8d0f-4d63-9a8f-0b0f2f9a3c11",
  "guestMessageId": 12,
  "messageId": 13,
  "reply": "根据交接资料，前置准备如下：\n1. 准备一个常用邮箱\n2. 准备好接收验证码的手机",
  "needOwner": false,
  "packageVersion": 1
}
```

`needOwner: true` 时（资料没写 / 涉及隐私 / 超出范围 / 命中防注入规则）：

```json
{
  "ok": true,
  "sessionId": "6b0e3a6e-8d0f-4d63-9a8f-0b0f2f9a3c11",
  "guestMessageId": 14,
  "messageId": 15,
  "reply": "这个问题涉及到交接资料之外的信息，我需要向项目作者本人确认后再回复你。",
  "needOwner": true,
  "packageVersion": 1
}
```

- 每次回答都带 `packageVersion`（当前公开交接包版本）。发现它比你上次读到的大，说明作者更新了交接包（例如通过了一条实操反馈），请重新调用第 1 节接口拉取。
- `needOwner: true` **不是错误**：问题已记录为「待本人确认」，作者回复后会出现在会话里，用下面的 `poll` 获取。请不要自行编造答案替代它。
- 可能出现的错误：`message_required`、`message_too_long`、`invalid_session`（404）、`session_limit`（429，本会话提问达到上限）、`rate_limited`（429）、`revoked` / `expired` / `invalid_invite`（同公开包接口）。

---

## 3. 轮询新消息 / 作者回复 / 总结 / 反馈状态

```json
{
  "token": "Q2hY...",
  "inviteCode": "PG27-722Z",
  "sessionId": "6b0e3a6e-8d0f-4d63-9a8f-0b0f2f9a3c11",
  "action": "poll",
  "after": 13
}
```

- `after`：你已经看到的最大消息 id；只返回 `id > after` 的新消息。不传或传 0 时返回最近 60 条。
- 建议轮询间隔 ≥ 5 秒；单会话每分钟最多 150 次。

响应：

```json
{
  "ok": true,
  "sessionId": "6b0e3a6e-8d0f-4d63-9a8f-0b0f2f9a3c11",
  "packageVersion": 2,
  "messages": [
    {
      "id": 16,
      "role": "owner",
      "content": "备份码和收益都属于个人隐私，不便透露；按交接资料里的步骤操作即可。",
      "needOwner": false,
      "pendingQuestion": false,
      "pendingOwnerReply": false,
      "replyTo": 14,
      "createdAt": "2027-01-02T01:42:10.000Z"
    }
  ],
  "summary": null,
  "feedback": []
}
```

- `role`：`guest`（访客/你的 Agent）、`owner_agent`（交接助手）、`owner`（作者本人亲自回复，权威）。
- `packageVersion` 大于你上次读取的版本时，可重新调用第 1 节接口拉取最新公开包（例如作者通过了某条实操反馈）。

---

## 4. 生成双方总结

```json
{ "token": "…", "inviteCode": "…", "sessionId": "…", "action": "summary" }
```

- 同一会话 10 分钟内最多 4 次。

响应 `200`：

```json
{
  "ok": true,
  "sessionId": "6b0e3a6e-8d0f-4d63-9a8f-0b0f2f9a3c11",
  "summary": {
    "id": "9d1f…",
    "createdAt": "2027-01-02T01:45:00.000Z",
    "content": {
      "confirmedSteps": ["作者确认：…", "助手说明：…"],
      "gaps": ["待作者确认：作者住在哪个城市？"],
      "risks": ["同一邮箱只能参与一次", "还有 1 个问题尚未获得作者确认"],
      "nextSteps": ["等待作者回复：作者住在哪个城市？"],
      "fieldExperience": ["访客实操：…"],
      "generatedBy": "model",
      "generatedAt": "2027-01-02T01:45:00.000Z",
      "messageCount": 6
    }
  },
  "packageVersion": 2
}
```

`generatedBy`：`model` 表示由模型整理；`rules` 表示当时模型不可用，只做了规则摘录（不会编造）。还没有任何对话时返回 `400 empty_session`。

---

## 5. 提交实操反馈

```json
{
  "token": "…",
  "inviteCode": "…",
  "sessionId": "…（可选，不传会自动新建会话）",
  "action": "feedback",
  "content": "我按资料操作时发现：用无痕窗口打开签到页更顺畅，验证码邮件大约 30 秒到。"
}
```

- 1–600 字；单 IP 每天最多 10 条；单会话最多 5 条；作者关闭反馈时返回 `403 feedback_closed`。
- **提交后不会立刻改交接包**：状态为 `pending`，作者审核通过后才会生成新版本（写入 `fieldNotes`）并出现在 `poll.feedback[].status = "approved"` 与 `packageVersion` 里；作者的原始项目记录永远不会被反馈自动修改。

响应：

```json
{
  "ok": true,
  "sessionId": "…",
  "feedback": { "id": "…", "status": "pending", "content": "…", "createdAt": "…" },
  "message": "反馈已提交。作者确认后才会并入交接资料的下一版，不会自动修改作者的原始项目记录。"
}
```

---

## 6. 最小接入流程（伪代码）

```js
const base = 'https://actnow-cwi.pages.dev';
const token = process.env.HANDOFF_TOKEN, inviteCode = process.env.HANDOFF_INVITE_CODE;

// 1) 读公开包
const pkg = await (await fetch(`${base}/api/project-handoff-public?token=${encodeURIComponent(token)}&inviteCode=${encodeURIComponent(inviteCode)}`)).json();
if (!pkg.ok) throw new Error(pkg.code + ': ' + pkg.error);

// 2) 提问
let r = await (await fetch(`${base}/api/project-handoff-chat`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ token, inviteCode, guestLabel: 'my-agent', message: '需要提前准备什么？' }),
})).json();
let sessionId = r.sessionId, lastId = r.messageId;
let pending = r.needOwner;

// 3) 待本人确认时轮询作者回复
while (pending) {
  await new Promise((res) => setTimeout(res, 5000));
  const p = await (await fetch(`${base}/api/project-handoff-chat`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, inviteCode, sessionId, action: 'poll', after: lastId }),
  })).json();
  if (!p.ok) throw new Error(p.code);
  for (const m of p.messages) { lastId = Math.max(lastId, m.id); if (m.role === 'owner' && m.replyTo === r.guestMessageId) pending = false; }
}

// 4) 生成总结
const summary = await (await fetch(`${base}/api/project-handoff-chat`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ token, inviteCode, sessionId, action: 'summary' }),
})).json();
```

---

## 7. 给作者 / 部署者的备注

- 模型配置（只放服务端环境变量，绝不下发前端）：
  - 优先：`HANDOFF_MODEL_BASE_URL`（OpenAI 兼容中转地址，可写到 `/v1` 或完整 `/chat/completions`）、`HANDOFF_MODEL_API_KEY`、`HANDOFF_MODEL`；
  - 或：`AI_RELAY_BASE_URL` / `AI_RELAY_API_KEY` / `AI_RELAY_MODEL`；
  - 或沿用站内：`DASHSCOPE_API_KEY`（可选 `DASHSCOPE_HANDOFF_MODEL` / `DASHSCOPE_MODEL`）。
  - 未配置时：游客提问会统一转为「待本人确认」，作者仍可亲自回复；AI 一键生成会提示未配置。
- 其他可选环境变量：`HANDOFF_SITE_URL`（生成分享链接用的站点地址，缺省用请求来源）、`HANDOFF_IP_SALT`（IP 哈希盐）。
- 数据表迁移：`supabase/migrations/20270102000000_project_handoff.sql`。
