# ActNow · AI 协作办公室 · 实施与测试报告

- 对应任务书：《ActNow-AI协作办公室-流程规划与WorkBuddy任务书》（2027-01-02）
- 日期：2027-01-03
- 结论：**办公室端到端验收 17 / 17 PASS；后端冒烟 10 / 10 PASS；既有「对外交接室」端到端回归 23 / 23 PASS**（本地运行时：真实 Pages Functions 代码 + 真实 PostgreSQL 引擎 PGlite + 无头 Chrome）。真实 Supabase / Cloudflare 仍需按第 4 节部署后复测。

---

## 1. 分阶段完成情况

| 阶段 | 状态 | 做了什么 |
| --- | --- | --- |
| P0 · 契约与改名 | 完成 | 「友商」全仓检索 0 处（此前已完成改名，无需再动）；`office_agents` 注册表 + 心跳约定；`docs/office-data-contract.md`（含黑马样例 JSON、字段语义、教练动作→数据变化、事件去重规则、接口清单） |
| P1 · 项目记录升级 | 完成 | 项目记录新增 `roles / roleMeta / stepsTrack / progressLogs / earnings / reminders / handoffPackageId`；服务端 `enrichProject` 对旧记录自动派生（7 步、权益分类、不可估值、提醒）；项目卡片显示角色分派、步骤状态、收益测算、提醒、协作进度日志；「做完了 / 卡住了 / 让 Muse 代做」等写入真实回写账号记录（带 actor/时间/证据/下一步） |
| P2 · 可视化办公室 | 完成 | 新页 `/office.html`（真实数据投影，3D + 面板）：顶部真实 KPI（进行中项目 / 待你确认 / 待审核反馈 / 阻塞项 / 即将到期）、左侧项目队列（全部/进行中/待你确认/阻塞/已完成）、右侧 Agent 在岗（真实心跳，离线标离线）、项目作战桌（角色分派可改、子权益状态、步骤进度、收益卡片、提醒、进度日志）、教练面板（一步一教 + 我做完了 / 卡住了 / 让 Muse 代做 / 先跳过 / 核对证据 / 核验通过）；3D 场景只放真实在册 Agent（豆包 / WorkBuddy / Muse-1 / Muse-2 + 你），未分派工位只显示「未分派」牌，审核台前 4 个等候位是真实的「待你确认 / 待审核反馈」包裹，有真实外部会话时休息区出现「羊毛同事 · 访客」 |
| P3 · 羊毛同事 Agent 接入与审核 | 完成 | 复用既有 `/api/project-handoff-public` / `/api/project-handoff-chat`（回答补上 `packageVersion`）；办公室「羊毛同事会客区」：待你确认的问题（直接回复，落库为作者本人回复）、待审核反馈（通过→生成新版本并写实操补充 / 驳回）、交接空间状态、来访会话列表与会话消息查看、「复制给羊毛同事 Agent 的接入说明」；发布 / 重置 / 撤销继续复用项目卡片「交给羊毛同事」面板 |
| P4 · 通知与调度闭环 | 完成（飞书/豆包外推未做） | `office_events` 站内收件箱：deadline / blocked / recurring / pending_question / pending_feedback 五类事件，`dedupe_key` 去重（2 分钟内同实体不重复，周期提醒每天一条），顶部提醒条可点开、可「全部已读」；来源处理后（回复问题 / 审核反馈 / 解除阻塞）事件自动归档；Agent 心跳超时 300 秒自动离线 |
| P5 · 自媒体模板 | **未做** | 按任务书「先跑通黑马样例再扩」；现有「项目 / 步骤 / 交付 / 审核 / 版本」模型与交接包机制可直接复用，待黑马样例你确认后再扩 |

---

## 2. 改动文件

**新增**

| 文件 | 说明 |
| --- | --- |
| `supabase/migrations/20270103000000_office.sql` | `office_agents`（注册表 + 默认 5 个 Agent）、`office_events`（事件收件箱 + 去重唯一索引）；RLS 开启且只 grant service_role；幂等 |
| `functions/api/_office-lib.js` | 共享库：角色/步骤/收益/提醒派生、`user_metadata.actnow_projects` 读改写、对外交接聚合、事件生成/去重/自动归档、鉴权（用户 token / `AGENT_TASK_TOKEN`） |
| `functions/api/office/state.js` | `GET /api/office/state`（只读全量状态：agents / projects / handoff / events / kpis / due） |
| `functions/api/office/action.js` | `POST /api/office/action`：`coach`（done/stuck/skip/evidence/verify/assign_muse）、`update_roles`、`ack_event`、`agents`；Agent token：`heartbeat` |
| `office.html` / `office.css` / `office.js` | AI 协作办公室页面（桌面三栏 + 抽屉；≤900px 纵向堆叠，393px 无横向滚动） |
| `office3d.js` | 3D 场景单文件 bundle（three.js + 真实在册 Agent 工位 + 审核台包裹 + 访客区；约 565 KB） |
| `docs/office-data-contract.md` | P0 数据契约（黑马样例 JSON、字段语义、动作→状态、事件表、接口） |
| `docs/office-test/` | 13 张验收截图 |
| `scripts/office/*` | 测试专用：`fixtures.mjs`（黑马 / 测试网样例）、`api-smoke.mjs`、`e2e.mjs`、`last-e2e-result.json` |

**修改**

| 文件 | 改动 |
| --- | --- |
| `projects.js` | 新增协作字段归一化与轻量派生；卡片渲染角色分派 / 收益测算（不可估值）/ 提醒 / 步骤状态 / 协作进度日志；按钮「对外交接」→「交给羊毛同事」，新增「作战桌」入口链接 |
| `projects.css` | 上述新模块样式（响应式到 393px）；`.pj-office-link` |
| `index.html` | 引入新版本号 `projects.css/js?v=20270103a`；项目记录头部加「AI 协作办公室 →」入口；「更多」菜单加「AI 协作办公室」 |
| `functions/api/project-handoff-chat.js` | 提问响应新增 `packageVersion`（任务书 P3「回答中必须带 packageVersion」） |
| `docs/project-handoff-agent-api.md` | 响应示例与说明补 `packageVersion` |
| `scripts/handoff/local-supabase.mjs` | 测试运行时按文件名执行 `supabase/migrations/*.sql` 全部迁移，表白名单由库结构动态生成 |
| `scripts/handoff/local-pages.mjs` / `runtime.mjs` | 新路由 `/api/office/state`、`/api/office/action`；注入 `AGENT_TASK_TOKEN` 本地测试值 |

> 3D 场景源码在仓库外的工作区 `office3d/`（`main.js` + 改造后的 `data.js` + 复用原型的 `world.js` / `avatar.js`），用 `node office3d/build.mjs` 生成 `actnow/office3d.js`。如需源码入库可再拷贝进仓库。

---

## 3. 数据库迁移

在 Supabase SQL Editor 执行 `supabase/migrations/20270103000000_office.sql`（一次即可，可重复执行；已先在 PGlite 上验证首次成功 + 重复幂等）。
**不改动** `project_handoff_*` 既有表结构，也不改动项目主记录存储位置（仍是账号 `user_metadata.actnow_projects`）。

---

## 4. 部署

1. 执行第 3 节的迁移（在原有 `20270102000000_project_handoff.sql` 之后）。
2. Cloudflare Pages 环境变量：**无需新增必填项**；已有 `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` 即可。若要让内部 Agent 上报心跳，需要配置 `AGENT_TASK_TOKEN`（未配置时所有 Agent 诚实显示「离线」，其余功能不受影响）。
3. 推送 `main` → Pages 自动构建。新增静态文件 `office.html / office.js / office.css / office3d.js` 与 `functions/api/office/*.js` 会被自动识别，无需路由配置。
4. 上线冒烟：登录 → 打开 `/office.html` → 看真实 KPI / 项目队列 / Agent 在岗 → 点黑马项目看作战桌与教练 → 在项目记录卡片点「交给羊毛同事」发布 → 羊毛同事用邀请码提问隐私问题 → 办公室会客区回复 → 提交反馈并审核通过 → 看公开包升到新版本 → 撤销。

---

## 5. 实际测试结果

### 5.1 测试环境（与交接室报告同一口径）

本机无真实 Supabase / Cloudflare / 模型密钥：测试加载仓库里的真实 Functions 原文件走真实 HTTP；数据库用 `@electric-sql/pglite`（PostgreSQL 15 WASM）执行全部迁移；浏览器用真实无头 Chrome（`--enable-unsafe-swiftshader` 让 3D 场景真实渲染，截图可见 3D 办公室）；模型桩负责交接包生成与问答。**真实云端部署、真实模型质量、真实外部 Agent 需上线后复测。**

### 5.2 办公室端到端（`scripts/office/e2e.mjs`，17 PASS / 0 FAIL）

| # | 验收点 | 结果 | 实际现象 |
| --- | --- | --- | --- |
| 1 | 办公室真实数据加载 | PASS | KPI 进行中=1 / 待你确认=0 / 待审核反馈=0 / 阻塞=0 / 即将到期=1；项目队列 2 个真实项目；页面不含「今日交付 / 通过率 / 演示模式 / 小策…」等原型假数据；`Office3D.ready` 为真 |
| 2 | Agent 在岗与心跳 | PASS | 5 个注册 Agent 无心跳全部离线（0/5 在线）；用 `AGENT_TASK_TOKEN` 给 Muse-1 发心跳后变「在线 · 工作中」，Muse-2 仍离线（1/5 在线） |
| 3 | 黑马作战桌 | PASS | 7 步全部显示；7 个角色默认值正确（记录人/总控/教练=豆包、通知/质检=Muse-2、收益测算=WorkBuddy、执行=Muse-1）；已实现现金「—」；预计现金收益「不可估值」+ 原因「未发币、无公开价格」；权益分为 已领取 / 待发放 / 周期产出；提醒 2 条（每日/周期领取 25 马蹄铁、UDA 待发放）；无虚构金额 |
| 4 | 角色分派可配置 | PASS | 总控改为 WorkBuddy → 保存成功；账号记录 `roles.director=workbuddy`、`roleMeta.director.assignedBy=owner` 且带 `assignedAt`；其它角色未变 |
| 5 | 教练「卡住了」 | PASS | 选第 7 步 → 卡住了 → 步骤状态 `blocked` + 指派 Muse-1；进度日志入库（时间/上报人=你/文字/下一步/assignee/status=open）；KPI 阻塞=1；顶部出现紧急提醒「…卡在：设置每日领取提醒…」 |
| 6 | 教练 done / 证据 / 核验 / 代做 | PASS | 无证据「我做完了」→ `self_reported`「自报完成 · 待补证据」；`javascript:` 证据链接被拒；带 https 证据 → `verify_pending` 并记录链接；「核验通过」→ `done` + `verifiedBy=owner` + 当前步骤推进到 s2；「让 Muse 代做」→ s2 `blocked` + 指派 Muse-1；共 4 条真实日志入库 |
| 7 | 发布公开交接包 | PASS | 复用既有接口发布 v1：DB 只存 64 位哈希；公开接口 200；公开包 JSON 不含 `cost/gain/rewardUsd/rewardText/accountEmail/accountWallet/note` 等私密字段与「已提现」等字样 |
| 8 | 羊毛同事 Agent 提问 | PASS | 资料内问题「操作步骤是什么？」→ 基于交接资料步骤回答，`needOwner=false`，带 `packageVersion=1`；隐私问题（收益/钱包/备份码）→ `needOwner=true` 且回复不含隐私数据，访客消息标 `need_owner=true` |
| 9 | 办公室实时反映 | PASS | 刷新后 KPI 待你确认=1；顶部提醒「羊毛同事提问待你确认」；3D 舞台提示「待你确认 1 个问题」；会客区显示问题原文、访客标签、来访会话列表 |
| 10 | 作者亲自回复 | PASS | 会客区填写回复 → 落库 `role=owner` 且 `meta.replyTo=问题 id`；游客 `poll` 立刻看到作者回复；KPI 待你确认 1→0；对应事件自动归档不再显示 |
| 11 | 反馈审核 | PASS | 游客提交新坑 → 办公室待审核反馈=1 → 会客区「通过并生成新版本」→ 公开包 v2 含「实操补充（作者已确认）：…设手机闹钟…」；反馈记录 `approved + package_version=2 + owner_note`；**原始项目记录审核前后逐字节相同**；待审核反馈回到 0 |
| 12 | 撤销立即生效 | PASS | 撤销后公开接口/聊天接口均 `410 revoked`；会客区交接空间显示「已撤销」 |
| 13 | 项目记录页升级 | PASS | 黑马卡片显示角色分派、收益测算「不可估值 / 未发币、无公开价格」、权益分类、周期领取提醒、步骤进度「6/7 已完成 · 易漏 3」、「卡住 · Muse-1」、协作进度日志（上报人/下一步）；按钮为「交给羊毛同事」且点击仍能打开原交接室面板；卡片有「作战桌」链接 |
| 14 | 原有功能回归 | PASS | 统计卡 8 项；搜索过滤正常；新增项目表单可打开；云备份状态「已开启：新增或修改项目后自动备份到云端」 |
| 15 | 393px 手机端 | PASS | 全景 / 作战桌 / 教练 / 会客区：文档 `scrollWidth=393`，抽屉内部无横向溢出 |
| 16 | 数据契约 | PASS | `docs/office-data-contract.md` 随站点可访问，含注册表、字段、事件、接口 |
| 17 | 控制台无报错 | PASS | 办公室桌面 + 手机、项目记录页：`pageerror` 与 console error = 0 |

### 5.3 后端接口冒烟（`scripts/office/api-smoke.mjs`，10 PASS / 0 FAIL）

覆盖：未登录 401 / 预检 204；state 派生（7 步、不可估值、提醒、事件）；事件 dedupe 不重复；coach 全部动作与错误码（`step_not_found` / `project_not_found` / `bad_op` / `bad_evidence_url`）；`update_roles` 记录指派时间与操作人、未注册 Agent 400；心跳（用户 token 403 / 错误 token 401 / AGENT_TASK_TOKEN 200、Muse-1 在线、Muse-2 离线 / Agent token 不能改记录 / 未知 Agent 400）；`ack_event` + 阻塞解除自动归档；跨账号隔离（只能看自己的项目与事件，不能改/不能 ack 他人项目与事件）。

### 5.4 既有功能回归

- 交接室 e2e：`node scripts/handoff/e2e.mjs` → **23 / 23 PASS**（见 `scripts/handoff/last-e2e-result.json`，因聊天响应新增 `packageVersion` 不影响原断言）。
- 项目记录页回归见上表第 14 项。

### 5.5 截图（`docs/office-test/`）

| 截图 | 内容 |
| --- | --- |
| `01-office-overview.png` | 办公室全景：真实 KPI、项目队列、Agent 在岗（全部离线）、3D 场景、事件提醒条 |
| `02-office-agent-online.png` | Muse-1 心跳后在线（工作中），其余离线 |
| `03-owner-desk.png` | 黑马作战桌：角色分派、7 步进度、子权益状态 |
| `04-coach-stuck.png` | 教练面板：当前第 7 步、「卡住了」后状态 blocked · Muse-1、证据与说明输入 |
| `05-coach-done-flow.png` | 测试网项目教练流程（自报完成 / 核验 / 指派）后的日志 |
| `06-office-visitors.png` | 羊毛同事会客区：待确认问题、回复框、交接空间、来访会话；3D 背景可见访客头像 |
| `07-office-replied.png` | 回复后待确认清零 |
| `08-office-feedback-approved.png` | 反馈通过生成 v2 后的会客区 |
| `09-projects-upgraded.png` | 项目记录卡片升级（角色、收益不可估值、步骤状态、协作进度、新按钮） |
| `10-mobile-office.png` | 393px 办公室总览（3D 场景正常渲染） |
| `11-mobile-desk.png` / `12-mobile-coach.png` / `13-mobile-visitors.png` | 393px 作战桌 / 教练 / 会客区抽屉 |

---

## 6. 需要你本人确认的边界

1. **事实源**：项目主记录仍在账号 `user_metadata.actnow_projects`；办公室只把派生字段（`roles/roleMeta/stepsTrack/progressLogs/earnings/reminders`）写回该记录，另外新建 `office_agents` / `office_events` 两张协作表，没有复制项目数据。如你更希望把进度日志单独建表，请告知。
2. **真实 Agent 心跳**：豆包 / WorkBuddy / Muse-1 / Muse-2 不会自动在线——需要各 Agent 端定时调用 `POST /api/office/action {action:"heartbeat"}`（Bearer `AGENT_TASK_TOKEN`）。没接之前办公室诚实显示「离线 · 未上报心跳」，不放假在线。同理「卡住 → 指派 Muse-1」目前只写入指派记录与阻塞事件，真正执行要 Muse-1 来消费。
3. **已完成项目的步骤**：黑马（`completed=true`）的 7 步由记录派生为全部「已完成」，教练默认聚焦第 7 步并提示「全部步骤已走完」，但仍可对任意步骤打卡 / 卡住 / 让 Muse 代做。
4. **收益不可估值规则**：以关键词（未发币 / 无公开价格 / 积分凭证…）+ 无 `rewardUsd` 判定；若旧记录里有 `rewardUsd`，会按 `estimated` 展示并强制标注「未附公开价格来源，请人工核验」。黑马样例符合「不可估值（未发币、无公开价格）」。
5. **真实项目回填**：没有直接改你的线上记录；黑马记录在打开办公室 / 项目记录页后由服务端派生自动补齐角色、步骤轨迹、收益模型、提醒。若你希望把派生结果一次性固化进记录，只要在办公室点任意一次教练动作或改角色保存即可（或我再加一个「固化」按钮）。
6. **事件语义**：`blocked / pending_question / pending_feedback` 在来源处理完后自动归档；`deadline` / `recurring` 需手动「全部已读」，周期提醒每天一条。2 分钟同项目同状态合并通过 `dedupe_key` 实现（同一实体只提醒一次）。
7. **会客区范围**：办公室只做回复 / 通过 / 驳回 / 查看会话；发布、重置链接、撤销、有效期仍在项目卡片「交给羊毛同事」面板。
8. **3D 场景**：新增 `office3d.js`（565 KB，含 three.js），源码在仓库外 `office3d/`；如希望源码入库或改为按需加载可再说。手机端 3D 占 44vh（300–420px），其余纵向堆叠。
9. **P5 自媒体模板未做**：按任务书「先别做的过度设计」，等黑马样例确认后再扩。
10. **未在真实云端验证**：真实 Supabase 迁移与 `office_agents/office_events` 权限、Cloudflare Pages 部署与域名、真实消息模型质量、真实外部 Agent 接入——需推送后按第 4 节实测。
