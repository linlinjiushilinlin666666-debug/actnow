# ActNow · AI 协作办公室 · Agent 气泡消息 + 游戏式逐步引导 + 真实 Agent 接入 · 实施与验收报告

> 验收时间：2027-01-02（本地等价运行时，真实代码 + 真实 Postgres 引擎 PGlite + 无头 Chrome）
> 线上需执行的迁移：**`supabase/migrations/20270104000000_office_bubble.sql`**
> 基线：已合并远端 `26a0c7a`（Muse 交付的 `office-agent-theme.css`、4 张 Agent 形象 base64 文本与视觉规范），本提交把 4 张 PNG 解码落位到 `assets/office/agents/` 并完成皮肤适配。
> 截图目录：`docs/office-bubble-test/`（15 张）
> 原始结果：`scripts/office/last-e2e-result.json`

---

## 一、实现清单

### 第一阶段：气泡 + 豆包逐步引导 + 其他 Agent 响应 + 兜底

| 需求 | 实现位置 | 说明 |
| --- | --- | --- |
| 4 个真实 Agent 头顶气泡（doubao / workbuddy / muse-1 / muse-2） | `office.js`（`BUBBLE_META` / `bubbleView` / `bubbleHTML` / `renderBubbles`） | 固定 DOM 结构与 class / data 属性（`#ofBubbles.of-bubbles > section.of-bubble.of-bubble--{id}[data-agent][data-state]`）；默认欢迎语与提示词表格逐字一致 |
| 默认欢迎语各不相同、统一按钮「我需要协助」 | 同上 | 豆包：`我是豆包教练，我可以协助你完成任务。`；WorkBuddy / Muse-1 / Muse-2 各一句；按钮恒为 `data-of="bubble-assist" data-agent="…"`、`of-bubble-btn of-bubble-btn--primary` |
| 气泡真实锚定 3D 小人 | `office3d/main.js`（`getAgentAnchors` / `notifyViewIfChanged`）+ `office.js`（`layoutBubbles` / `scheduleBubbleLayout`） | 头顶锚点世界坐标 y=2.52 投影到 `#office3d` 画布 CSS 像素；相机移动 / 缩放 / 窗口 resize 由 `Office3D.onViewChange` 通知，rAF 节流只改已有 DOM 的 `transform: translate3d()`，**不重建 DOM** |
| 气泡不出舞台、相互避让 / 收窄 | `office.js`（`bestBubbleSlot` / `layoutBubblesColumns`）+ `office.css` | 桌面：候选点（含相邻气泡贴边位）求不重叠位置，实在放不下取重叠面积最小并抬高聚焦气泡 `z-index`；窄屏 ≤520px：按锚点 x 对半分两列，聚焦气泡展开，其余折叠为「头部 + 按钮」收窄卡，列内独立滚动、**零重叠** |
| 豆包「我需要协助」逐步引导 | `office.js`（`buildLocalView` 的 `doubao` 分支 + `bubbleAct`） | 目标项目：抽屉中的项目 → 有阻塞/待确认 → 进行中 → 最近更新；一次只教当前步：`项目名 · 第 x/y 步`、证据/进度条、`做什么`（`instruction \|\| title`）、`需要交什么证据`（`evidenceRequired` 提示 http/https）、证据输入框 `input.of-bubble-evidence`；按钮 我做完了 / 卡住了 / 打开完整面板，`self_reported` / `verify_pending` 时出现 核验通过 |
| 「我做完了」有证据 / 无证据 | `office.js` → `POST /api/office/action`（`coach` + `op:"done"` [+ `evidenceUrl`]） | 复用既有接口与核验语义：无证据 → `self_reported`；有证据 → `verify_pending`（记录 `evidenceUrl`）；非法链接（非 http/https）在气泡内直接拒绝，不发请求 |
| 「核验通过」自动推进 | 同上（`op:"verify"`） | 步骤 `done`、`verifiedBy=owner`、写 `progressLogs`（kind=`verify`）；气泡自动展示下一步标题 / 操作说明 / 证据要求；全部步骤走完 → `data-state="success"`，文案「全部步骤已完成；如有周期领取，按提醒继续打卡」+「查看提醒」按钮 |
| 「卡住了」 | 同上（`op:"stuck"`） | `blocked` + `assignee=muse-1` + 阻塞事件 + `progressLogs`；豆包气泡 `data-state="blocked"` 回复「已记录卡点，已指派 Muse-1 接手排查」；Muse-1 气泡同步显示「收到指派：第 x 步…（上报：…）」并明确「尚未完成排查」，不假称完成 |
| 打开完整面板 | `bubbleOpenCoach` | 打开右侧抽屉教练页签并定位当前步骤；与气泡共用同一份真实记录 |
| WorkBuddy / Muse-1 / Muse-2 响应 | `office.js` `buildLocalView` 对应分支 | WorkBuddy：已投入 / 已实现现金 / 预计现金收益（`unvaluable` 明确写「不可估值（未发币、无公开价格）」或估算值+人工核验提示）/ 权益摘要 / 提醒条数与摘要 +「打开收益与提醒」；Muse-1：卡住步骤与真实指派、无卡住则当前待办 +「打开步骤与证据」；Muse-2：待你确认问题 / 待审核反馈 / 阻塞项 / 即将到期 / 未读提醒 5 项真实统计，有待确认/待审给「打开会客区」否则「查看待办提醒」 |
| 无项目数据时 | 各 Agent 分支 | 统一空状态「还没有项目记录，先去项目记录新增一条」+ `/index.html#projects` 链接，不猜数据 |
| WebGL 不可用降级 | `office3d/main.js` + `office.js`（`is3dBubbleFallback`）+ `office.css` | 3D 失败（原生不支持或 `?nogl=1` 降级测试开关）时同一批气泡切为舞台内流式横向卡片（`.of-stage--fallback` / `.of-bubbles--fallback`），`豆包引导 / 我做完了 / 打开面板` 等功能不丢 |
| 基础兜底样式 | `office.css`（追加段落） | 深色半透明卡片、可读、可点击、`translate3d` 定位、393px 无横向滚动；**不覆盖** `office-agent-theme.css` |
| 正式皮肤接入与兼容 | `office.html`（`/office.css` 之后引用 `/office-agent-theme.css?v=20270105a`）+ `office.css` 气泡基础段重写 | 采用 Muse 正式 `office-agent-theme.css`（未改其内容）；按皮肤的 grid 布局（48px 头像列 + 1fr）重写基础兜底段，去掉会冲突的 `position:absolute` 头像 / 状态胶囊边框 / 小尾巴双重旋转；补充 `.of-bubble-detail` / `.of-bubble-feedback` 跨列布局；对真实数据长回复（message/offline/blocked/success）放开皮肤 4 行截断，避免 5 项统计 / 提醒被截掉；窄屏两列宽度由 `office.js` 按列宽 inline 控制（皮肤 760px 下 220px 放不下两列） |
| Agent 形象替换（3D） | `office3d/main.js`（`tryLoadAgentSprite`）+ `office3d.js`（已重新构建） | 优先加载 `/assets/office/agents/{id}.png`（Muse 交付，已解码落位）作为透明 `THREE.Sprite`（`transparent:true`、`alphaTest:0.06`、`depthWrite:false`、`SRGBColorSpace`、`toneMapped:false`）贴在小人位置：按人物占画面 76%、底部留白 14% 换算 `SPRITE_SCALE=2.6`、`SPRITE_BASE_Y=0.94` 使脚底落地、身高约 1.98；隐藏程序小人身体与光环，保留名字标签 / 点击热区 / 在岗状态 / 精灵轻微浮动微动效；加载失败自动回退程序小人（e2e 用 404 拦截验证过回退路径） |
| Agent 形象替换（2D） | `office.js`（`agentAvatarHTML`）+ `office.css` | 气泡头像、右侧 Agent 在岗头像、教练面板头像均用 `/assets/office/agents/{id}.png`（真实 1024×1024 RGBA，`naturalWidth=1024` 已验），`object-fit: contain` 不拉伸；`onerror` 隐藏破图，气泡加 `of-bubble-noimg` 显示首字圆形占位 |
| 3D 源码入库 | `office3d/`（`main.js` / `avatar.js` / `world.js` / `data.js` / `build.mjs`） | 后续改 3D 请改 `office3d/` 源码后执行构建命令，不要直接手改 565KB 产物 |

### 第二阶段：真实 Agent 消息接入

| 需求 | 实现位置 | 说明 |
| --- | --- | --- |
| 幂等迁移 | `supabase/migrations/20270104000000_office_bubble.sql` | `office_agents` 增加 `bubble_text`（默认 `''`）、`bubble_kind`（默认 `'welcome'`）、`bubble_cta`（jsonb 默认 `{}`）、`bubble_project_id`、`bubble_updated_at`；RLS 与 `service_role` 授权沿用原表；`notify pgrst, 'reload schema'` |
| `agentView()` 带 `bubble` | `functions/api/_office-lib.js` | `{ text, kind, cta, projectId, updatedAt }`；`kind` 非法回退 `welcome`；CTA 用白名单清洗 |
| `setAgentBubble()` | 同上 | 仅内部 Agent（`doubao/workbuddy/muse-1/muse-2`，拒绝 `owner` 与未知值）；`text` 去空格 1–500 字；`kind ∈ welcome/guide/status/alert/reply`；`cta` 只保留 `{ label, action }`，`action ∈ coach/desk/visitors/reminders`，其余字段丢弃；写 `bubble_updated_at = now()` |
| `POST /api/office/action` `agent_message` | `functions/api/office/action.js` | `Authorization: Bearer <AGENT_TASK_TOKEN>` 允许 `heartbeat` 与 `agent_message`，返回 `{ ok: true, agent: agentView }`；用户 token 调 `agent_message` → `403 agent_token_required`；Agent token 仍不能调 `coach / update_roles / ack_event`（`403 owner_only`） |
| 未配置 `AGENT_TASK_TOKEN` | 同上 | `heartbeat` / `agent_message` 返回 `403 agent_token_not_configured`，不写入、不假装成功；气泡回退默认欢迎语；用户侧接口不受影响 |
| 前端覆盖规则 | `office.js`（`bubbleView` / `syncServerBubbles`） | 服务端 `bubble.text` 非空 → 覆盖默认欢迎语；在线状态标「实时消息」，离线仍展示历史消息但 `data-state="offline"` 且状态标「离线 · 上次消息」；服务端消息变化会清掉对应 Agent 的本地交互态，保证真实消息覆盖 |
| 刷新策略 | `office.js` | **仅手动刷新**（右上「刷新」按钮；操作后自动刷新一次），不轮询；页面不常驻后台任务 |
| 接入文档 | `docs/office-agent-bubble-api.md`、`docs/office-data-contract.md` | 新增接口文档（字段、kind/CTA 白名单、错误码、四个 Agent 的「先 heartbeat 再 agent_message」curl 示例）；数据契约补 `bubble_*` 字段与 `agent_message` |

---

## 二、接口示例

```bash
# 先心跳
curl -sS -X POST "https://actnow-cwi.pages.dev/api/office/action" \
  -H "content-type: application/json" \
  -H "authorization: Bearer $AGENT_TASK_TOKEN" \
  -d '{"action":"heartbeat","agentId":"doubao","status":"working","currentTask":"带教第 2 步"}'

# 再推送真实气泡消息
curl -sS -X POST "https://actnow-cwi.pages.dev/api/office/action" \
  -H "content-type: application/json" \
  -H "authorization: Bearer $AGENT_TASK_TOKEN" \
  -d '{"action":"agent_message","agentId":"doubao","projectId":"p-darkhorse","kind":"guide","text":"请先完成第 2 步：绑定 X 账号并提交截图链接。","cta":{"label":"我需要协助","action":"coach"}}'
```

成功响应 `{ "ok": true, "agent": { ..., "bubble": { "text": "...", "kind": "guide", "cta": { "label": "我需要协助", "action": "coach" }, "projectId": "p-darkhorse", "updatedAt": "..." } } }`。`GET /api/office/state` 的 `agents[]` 同样带 `bubble`。四个 Agent 的完整示例见 `docs/office-agent-bubble-api.md` 第 5 节。

---

## 三、改动文件清单

**修改**
- `office.html`：引入 `/office-agent-theme.css?v=20270105a`（在 `/office.css` 之后）；舞台内新增 `<div id="ofBubbles" class="of-bubbles" aria-live="polite">`；更新 `office.css` / `office3d.js` / `office.js` 版本参数
- `office.css`：追加气泡基础样式、聚焦/状态样式、降级卡片样式、窄屏两列/折叠收窄、2D 头像回退样式
- `office.js`：气泡状态机、4 Agent 视图与引导动作、定位/避让/窄屏排布、服务端消息覆盖、2D 头像回退、30 秒自动刷新未启用（仅手动）
- `office3d.js`：由 `node office3d/build.mjs` 重新生成（565KB → 568KB）
- `functions/api/_office-lib.js`：`OFFICE.BUBBLE_TEXT_MAX`、`BUBBLE_KINDS`、`BUBBLE_CTA_ACTIONS`、`normalizeBubbleCta`、`agentView().bubble`、`setAgentBubble`
- `functions/api/office/action.js`：`agent_message`、未配置 token 的清晰 403
- `docs/office-data-contract.md`：新增 2.1 节 bubble 字段与接口说明
- `scripts/office/fixtures.mjs`：新增 `BUBBLE_PROJECT`
- `scripts/office/api-smoke.mjs`：新增 2 项（共 12 项）
- `scripts/office/e2e.mjs`：新增 13 项气泡相关验收（共 30 项）
- `scripts/office/last-e2e-result.json`：最终 30/30 结果
- `docs/office-test/*.png`：重跑时自动更新的既有办公室截图（现含气泡）

**新增**
- `supabase/migrations/20270104000000_office_bubble.sql`
- `office3d/`（`main.js`、`avatar.js`、`world.js`、`data.js`、`build.mjs`）
- `assets/office/agents/doubao.png`、`workbuddy.png`、`muse-1.png`、`muse-2.png`（由 Muse 提交的 `docs/office-agent-visuals/agents-png-b64/*.b64.txt` 解码落位，1024×1024 RGBA，约 470–522KB）
- `docs/office-agent-bubble-api.md`
- `docs/office-bubble-test/`（15 张截图）
- `docs/office-bubble-report.md`（本文件）
- `office3d/` 构建产物 `office3d.js`（修改）

**沿用远端 Muse 提交（未改动）**
- `office-agent-theme.css`（正式 NPC 气泡皮肤，240 行，直接使用）
- `docs/office-agent-visual-spec.md`、`docs/office-agent-visuals/preview.html`、`docs/office-agent-visuals/agents-png-b64/*`

---

## 四、构建与部署

1. **3D 源码构建**（只在改了 `office3d/` 源码时需要；产物 `office3d.js` 已入库）：
   ```bash
   cd actnow
   npm i -D esbuild three   # 仓库当前无 node_modules 时；仅构建用，不影响 Pages 部署
   node office3d/build.mjs  # 输出 ../office3d.js（即 actnow/office3d.js）
   ```
2. **Supabase 迁移**：SQL Editor 执行 `supabase/migrations/20270104000000_office_bubble.sql`（幂等，可重复执行）。
3. **Cloudflare Pages 环境变量**：无需新增；沿用 `AGENT_TASK_TOKEN`（内部 Agent 心跳 / 实时消息）；未配置时 `heartbeat` / `agent_message` 会明确返回 403 `agent_token_not_configured`。
4. **前端资源**：`office.html` 已带版本参数；`sw.js` 为网络优先策略，无需改 SW 缓存版本。
5. **Muse 素材已到位**：`office-agent-theme.css` 采用远端 `26a0c7a` 版本；4 张 PNG 已从 base64 文本解码落位到 `assets/office/agents/`，随本次提交把 PNG 本体入库（原 `.b64.txt` 保留在 `docs/office-agent-visuals/agents-png-b64/` 作为来源备份）。部署无需额外步骤。

---

## 五、实际测试结果（全部实际运行）

环境说明同上次：本机没有真实 Supabase / Cloudflare / 模型密钥，使用**真实 Pages Functions 代码 + 真实 Postgres 引擎 PGlite + 协议兼容 Supabase 模拟器 + 无头 Chrome**；本轮功能不涉及模型调用。

| 命令 | 结果 |
| --- | --- |
| `node scripts/office/api-smoke.mjs` | **12 passed, 0 failed**（原 10 项 + 新增 2 项） |
| `node scripts/office/e2e.mjs` | **30 passed, 0 failed**（原 17 项 + 新增 13 项） |
| `node scripts/handoff/e2e.mjs`（交接室回归） | **23 passed, 0 failed** |

### e2e 新增 13 项逐条（PASS + 实际现象）

1. **4 个气泡欢迎语**：`doubao/workbuddy/muse-1/muse-2` 四个 `.of-bubble` 全部 `data-state="welcome"`、欢迎语各不相同、豆包精确包含「我是豆包教练，我可以协助你完成任务。」；DOM 固定 class/按钮 `data-of="bubble-assist"`；`getAgentAnchors()` 返回 4 个可见坐标，气泡全部 `translate3d` 定位且在舞台内。
2. **豆包引导**：点「我需要协助」→ `data-state="guiding"`，显示 `气泡引导测试项目 · 第 1/3 步`、进度 33%、`做什么：打开官网并连接钱包`、`需要交什么证据：…`、按钮 我做完了 / 卡住了 / 打开完整面板（初始无「核验通过」）、证据输入框占位「证据链接 https://…（可选）」。
3. **无证据「我做完了」**：真实记录 s1 → `self_reported`，`progressLogs` +1（含「待补证据」），气泡提示「已记为自报完成待补证据；补上证据链接后再核验」，出现「核验通过」。
4. **证据校验**：`javascript:alert(1)` 被拒且不改记录；填 `https://example.com/proof/bubble-s1.png` 点「我做完了」→ `verify_pending`、`evidenceUrl` 写回、日志 2 条。
5. **核验通过推进**：s1 → `done` + `verifiedBy=owner`，`currentStepId=s2`，写 `verify` 日志（3 条）；气泡自动进入 `第 2/3 步 · 完成一次签到并截图`（progress 67%，证据要求变为「需要」）；**刷新后重进仍需从第 2 步开始（服务端状态保持）**。
6. **卡住了**：s2 → `blocked` + `assignee=muse-1`，`stuck` 日志（文字「在气泡里点了卡住了」），阻塞事件 + KPI 阻塞=1；豆包 `data-state="blocked"` 回复「已记录卡点，已指派 Muse-1 接手排查」；Muse-1 气泡显示「收到指派：第 2 步「完成一次签到并截图」…尚未完成排查」，状态标与真实心跳一致（当时因前面用例心跳过，显示「在线 · 工作中」）。
7. **WorkBuddy / Muse-1 / Muse-2**：WorkBuddy 输出「已投入：$0 / 已实现现金：— / 预计现金收益：不可估值（未发币、无公开价格）/ 权益 / 提醒 N 条」且无非零金额；Muse-1 如实说明第 2 步卡住并指派 Muse-1；Muse-2 五项统计与页面 KPI 完全一致（待你确认 0 / 待审核反馈 0 / 阻塞项 1 / 即将到期 1 / 未读提醒 N）。
8. **agent_message 真实接入**：用户 token 调 `agent_message` 403；心跳后推送 workbuddy 消息 → 刷新后气泡 `data-state="message"`、状态标「实时消息」、正文为真实推送内容、展示白名单 CTA「打开收益与提醒」+「我需要协助」，点 CTA 打开对应项目作战桌；muse-2 未心跳但有历史消息 → `data-state="offline"`、状态标「离线 · 上次消息」、正文仍是历史消息。
9. **锚点 / resize**：切「工位区」镜头后 4/4 气泡 `transform` 随锚点变化、DOM 引用完全不变（未重建）；气泡全部在舞台内；窗口缩到 1100×760 后气泡仍全部在舞台内、无横向滚动。
10. **WebGL 降级**：`/office.html?nogl=1` → `Office3D.failed=true`、`.of-stage--fallback` + `.of-bubbles--fallback`，4 张流式卡片 `position:relative`，无横向滚动；点豆包「我需要协助」仍可进入引导并显示第 2/3 步内容与按钮。
11. **393px 手机端**：4 个气泡全部在舞台与屏幕内、页面 `scrollWidth=393`；点豆包「我需要协助」→ guiding，气泡不超舞台、按钮与输入框不溢出；点「我做完了」真实写回 s2=`self_reported` 并清空 assignee，操作后仍无横向滚动。
12. **形象替换**：真实素材环境 → `getSpriteInfo()` 4 个全 `sprite`（3D 站立 Sprite），气泡头像 `<img>` `complete && naturalWidth === 1024`、在岗列表头像正常、`.of-bubble--doubao` 不带 `of-bubble-noimg`；缺图环境（路由拦截 `/assets/office/agents/*.png` → 404）→ 4 个全 `fallback`（程序 3D 小人），气泡进入 `of-bubble-noimg` 且 `.of-bubble-fallback` 显示「豆」首字圆形，在岗列表破图被 `onerror` 隐藏，4 个气泡仍可用。
13. **文档**：`docs/office-agent-bubble-api.md` 含 `agent_message / AGENT_TASK_TOKEN / heartbeat / curl / bubble_text / bubble_cta` 与四个 Agent 示例，可经站点访问；`docs/office-data-contract.md` 含 `bubble / agent_message / office_bubble`。

### api-smoke 新增 2 项（PASS + 现象）

- **agent_message**：用户 token → 403 `agent_token_required`；`ghost` / `owner` → 400 `unknown_agent`；501 字 → 400 `bubble_text_too_long`；空白 → 400 `bubble_text_required`；非法 kind → 400 `bad_bubble_kind`；合法推送（带多余字段 `evil`）→ 200，`bubble.cta` 仅 `{label,action}`；workbuddy 非法 CTA action → 保存为 `{}`；DB `office_agents.bubble_*` 逐列核对；`state.agents[]` 均带 `bubble`，未推送的 muse-1 仍为 `text='' / kind='welcome' / cta={}`；Agent token 仍不能改项目记录（既有用例通过）。
- **未配置 AGENT_TASK_TOKEN**：临时置空后心跳与 `agent_message` 均 403 `agent_token_not_configured`，不写入消息/在线状态；恢复后立即推送成功。

### 原有 17 项办公室 e2e + 交接室 23 项

全部保持 PASS（KPI / 项目队列 / 作战桌 / 角色分派 / 教练 / 交接发布提问回复反馈撤销 / 项目记录页 / 393px / 控制台 0 报错）。浏览器 `pageerror` 与同源 console error = 0。

---

## 六、Muse 皮肤 / 图片到位情况

**已全部到位并已接入**：

- **`office-agent-theme.css`**：Muse 随远端提交 `26a0c7a` 交付（240 行正式 NPC 气泡皮肤），本提交直接采用、未改其内容；`office.html` 引用 `/office-agent-theme.css?v=20270105a`（在 `/office.css` 之后）。
- **4 张 Agent 形象 PNG**：Muse 以 base64 文本形式交付；本提交按规范解码落位到：
  - `assets/office/agents/doubao.png`（485,640 B）
  - `assets/office/agents/workbuddy.png`（534,119 B）
  - `assets/office/agents/muse-1.png`（480,886 B）
  - `assets/office/agents/muse-2.png`（498,034 B）
  - 均校验为 PNG 签名 + **1024×1024、8bit、colortype 6（RGBA）**，视觉为原创拟人手办形象（豆包橙耳机教鞭 / WorkBuddy 蓝数据眼镜 / Muse-1 紫贝雷帽相机 / Muse-2 绿棒球帽喇叭），已用于 3D Sprite、气泡头像、在岗列表与教练面板。
- **兜底表现**（缺图时，e2e 通过 404 拦截验证）：3D 自动回退程序生成的 3D 小人；气泡头像进入 `of-bubble-noimg` 显示首字圆形占位；在岗列表 / 教练面板 `onerror` 隐藏破图显示首字；功能与布局不受影响。
- **与皮肤的必要适配**（写在 `office.css` 基础段，不修改 Muse 文件）：
  1. 头像/状态/小尾巴/徽标去掉与皮肤重复或冲突的属性（`position:absolute`、胶囊边框、双重 rotate 等），基础段与皮肤同为 `grid: 48px + 1fr`；
  2. 额外节点 `.of-bubble-detail`（做什么/证据要求）与 `.of-bubble-feedback`（操作反馈）跨满两列；
  3. 皮肤默认对正文做 4 行截断（guiding 6 行），会把 Muse-2 的 5 项统计、WorkBuddy 的权益/提醒截掉；故对 `message / offline / blocked / success` 四种状态放开行数限制，`welcome / guiding` 维持皮肤设定；
  4. ≤520px 两列布局时按列宽 inline 设置气泡宽度（约 188px@393），并缩小头像/字号（皮肤 760px 档为 220px 宽，两列放不下 393px）；聚焦气泡之外的其余气泡折叠为「头部 + 按钮」小卡（`of-bubble--folded`），隐藏正文/步骤/输入以保证不重叠且按钮可点。

---

## 七、未完成项与需要你确认的边界

1. **未启用自动轮询**：按提示词「可在页面可见时 30 秒静默刷新一次**或仅手动刷新**」，选择了手动刷新（更省流量、避免打字/填证据时被重绘打断）。如需 30 秒自动刷新可再加（逻辑一行开关）。
2. **气泡只保留最后一条**：`office_agents` 每 Agent 一行 `bubble_*`，后推覆盖前推，不存历史消息表；`agent_message` 无独立审计表（沿用 office 日志策略）。
3. **离线 Agent 也允许点「我需要协助」**：气泡是本地基于真实记录生成的引导/统计（不是 Agent 在跑），所以即使心跳离线也可用；状态标仍如实显示「离线」。若你希望离线时禁用按钮，需要改。
4. **窄屏（≤520px）排布为折中**：为了 393px 下不重叠、按钮可点，气泡按锚点 x 对半分两列，聚焦气泡展开、其余收成「头部 + 按钮」小卡；聚焦气泡内容超出时在气泡内部滚动（不是整页滚动）。大屏仍严格按各自身后锚点投影定位。
5. **`?nogl=1` 是降级测试开关**：访问 `/office.html?nogl=1` 会强制走 WebGL 降级卡片模式（便于回归测试与低端设备排查），不影响正常用户。
6. **3D 形象为「Sprite 替换」而非换骨骼模型**：按要求用透明 PNG 站立 Sprite 贴在小人位置，保留名称标签/热区/状态/微动效；已按图片 76% 人物占比换算 `SPRITE_SCALE=2.6 / SPRITE_BASE_Y=0.94`，如 Muse 后续换图改变了留白比例，需要同步调这两个常量。
7. **`agent_message` 后写覆盖**：同一 Agent 并发调用以最后写入为准；没有做「消息过期自动清空」，历史消息会一直保留直到下一次推送。
8. **测试仍是本地等价环境**：真实 Supabase 迁移执行、Cloudflare Pages 部署与真实浏览器/CDN 缓存未在本机验证；上线后请按第 4 节清单做一次线上冒烟（`/office.html` 看 4 气泡 → 点豆包走一步 → 配 `AGENT_TASK_TOKEN` 后按文档 curl 推一条 → 刷新看「实时消息」/ 不心跳看「离线 · 上次消息」）。
9. **与皮肤的两处偏离**：① 对真实数据长回复放开了 4 行截断（原因见第六节）；② 393px 下气泡宽度按列宽收窄到约 188px 并折叠非聚焦气泡。如果设计上更希望保留 4 行截断（改为点击「打开收益与提醒」看完整统计），或希望手机端改用 Muse 的 `.of-bubble--compact`（只露头部、隐藏按钮），告诉我即可调整。
10. **旧截图更新**：为了反映当前界面，`docs/office-test/` 下 12 张既有截图被 e2e 重写为含气泡的版本；`docs/project-handoff-test/` 未纳入本次提交（已还原）。
