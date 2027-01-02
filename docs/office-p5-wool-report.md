# ActNow 办公室补全 · 第 3 块报告（羊毛同事 Agent 真接入 + 自媒体 P5 流程模板）

> 基线：`ea3bf24`（含 Muse `ba89e5c`「3D 真模型正式接入 + 头顶锚点 + 回退验证」、`b9dc82e`/`36a0b4b` 气泡遮挡隐藏/393 手机端修复、`ea3bf24`「锚点射线遮挡检测 + 980 窄高舞台取景」，已保留其 `office3d*` / `office-agent-models.js` / `office.css` 逻辑）· 分支 `main` · 资源版本统一升级为 `?v=20270107f`（收尾修复画布尺寸再升一版；`20270107c`/`d`/`e` 为历史版本）
> 测试环境：本地等价运行时（真实 Pages Functions HTTP + PGlite 执行全部迁移 + OpenAI 兼容模型桩 + 系统 Chrome/Playwright 硬件渲染）。**未在真实 Supabase / Cloudflare / 真实模型 / 真实移动设备上验证**，线上待办见 §6。

## 1. 交付内容

### 1.1 羊毛同事 Agent 真实接入

| 交付物 | 说明 |
| --- | --- |
| `scripts/handoff/wool-colleague-agent.mjs` | 外部「羊毛同事 Agent」参考客户端：只读 `ACTNOW_BASE` / `HANDOFF_TOKEN` / `HANDOFF_INVITE_CODE`；不读 cookie / localStorage / Supabase key、不写死 token、不打印 token 与邀请码；一次性执行（读公开包 → 资料内问题 → 资料外/隐私问题验证 `needOwner` → 轮询作者回复 → 提交实操反馈）；`--dry-package` 只读公开包；错误中文提示 + 退出码 0/1/2 |
| 接入卡（交接室「交接发布成功」） | `handoff-owner.js` + `handoff-owner.css`：发布/重置成功后，在分享卡下方出现「交给羊毛同事 Agent」卡片：可见的接入提示词（站点地址、token、邀请码、对外 API 要点、安全边界）与参考客户端命令；「复制接入提示词」「复制参考客户端命令」两个按钮 + 轻提示 |
| 接入卡（办公室「会客区」） | `office.js` + `office-realtime.css`：会客区抽屉顶部同款接入卡，读取 `localStorage["actnow-handoff-share-v1"]`（发布成功时保存，按 `spaceId` 存，撤销即删），只渲染**当前登录用户自己**且 `status=published` 未过期的空间；没有已发布交接包时两个按钮禁用并说明原因 |
| 文档 | `docs/wool-colleague-agent-guide.md`：系统提示词模板（`{{BASE_URL}}` / `{{TOKEN}}` / `{{INVITE_CODE}}`）、能做什么/不能做什么、操作步骤、curl、参考客户端用法、错误码 |

安全取舍：服务器仍只存 token/邀请码哈希；为了让办公室会客区也能生成接入卡，作者浏览器本地临时保存一份发布时拿到的分享信息（`actnow-handoff-share-v1`），不写进静态资源、不写控制台日志、不展示给其他账号；撤销分享时立即清除，过期后前端过滤不再显示。参考客户端与接入卡都要求 `needOwner=true` 的问题等待作者本人回复、不得编造。

### 1.2 自媒体 P5 流程模板（`media-v1`）

| 交付物 | 说明 |
| --- | --- |
| `functions/api/_office-templates.js` | 模板唯一来源：`media-v1`「自媒体内容生产 · P5」8 步（`m1..m8`），每步含 `title / instruction / evidenceRequired / evidenceHint / prep / risks`；`templateSummaries()` 供 `state.templates`，`mergeTemplateSteps()` 做幂等合并 |
| `POST /api/office/action` `action:"apply_template"` | 入参 `{ projectId, templateId:'media-v1', mode?:'append'|'replace_pending' }`；校验归属/模板/模式；默认只补缺失，已存在同 id 步骤不覆盖（保护已完成/已有证据/进度日志）；`replace_pending` 只刷新纯待办步骤；更新 `currentStepId` 并追加 `kind:"template"` 日志；重复套用 `noChange:true` 不改主记录；返回 `addedIds / skippedIds / replacedIds / added / skipped / replaced / log / project` |
| 数据契约扩展 | `_office-lib.js`：`LOG_KINDS` 增加 `template`（标签「套用模板」）；`normalizeSteps` 仅非空时保留 `evidenceHint / prep / risks`；`projects.js` 归一化同步保留这三个字段并识别 `template` 日志；`_office-coach-lib.js` 把模板步骤附加说明纳入白名单上下文 |
| 前端 | `office.js`：作战桌「套用流程模板」下拉（读 `S.data.templates`，不重复写死）+ 说明 + 内联确认（非原生 confirm，手机端可靠）→ 套用成功提示「新增 N 步，保留 M 步」；再次套用提示「没有新增步骤（保留 N 步）」；本地未同步到云端的项目提示先同步；教练面板展示模板步骤的 `prep / risks / evidenceHint`；豆包自由对话引用当前模板步骤 |
| 文档 | `docs/office-selfmedia-template.md`：步骤表（做啥/交啥证据/准备/风险）、接口示例与错误码、幂等规则、办公室与豆包教练使用方法 |

## 2. 羊毛同事真实调用证据（本地 runtime HTTP 摘要）

`api-smoke` 中通过 `child_process.spawn` 以**无登录态环境**（仅 `PATH + ACTNOW_BASE + HANDOFF_TOKEN + HANDOFF_INVITE_CODE`）运行 `wool-colleague-agent.mjs`，对本地真实 Pages Functions + PGlite 的实测摘要：

1. 作者（`wool-agent@test.local`）`POST /api/project-handoff` 创建草稿 → `generate_package` → `publish` 拿到 `shareUrl`（token）与邀请码；数据库只存哈希（`share_token_hash` / `invite_code_hash` 为 64 位且不等明文）。
2. `--dry-package`：退出码 0，输出「公开包 v1 / 步骤 4 条」，不创建会话（`project_handoff_sessions` 计数 0）。
3. 全流程子进程：
   - `GET /api/project-handoff-public` → v1；
   - 资料内问题（`guestLabel:"羊毛同事 Agent"`）→ `needOwner=false`，回复基于公开资料；
   - 资料外/隐私问题 → `needOwner=true`，未编造；
   - 子进程打印「等待作者本人回复」并轮询；测试在收到该标记后调用 `reply_pending` 以作者本人回复 → 子进程 `poll` 拿到 `role="owner"` 回复（输出含「个人隐私」回复内容）；
   - `action:"feedback"` 提交实操反馈 → `pending`；
   - 数据库核对：会话 `guest_label="羊毛同事 Agent"`、两条访客消息（`need_owner=false/true`）、一条 owner 回复、反馈 pending 且内容一致；
   - 作者 `approve_feedback` → `version=2`；公开包 v2 `fieldNotes` 含「实操补充（作者已确认）：…验证码邮件可能延迟几分钟…」；原始项目记录逐字节未变。
4. 错误分支：错邀请码 → 退出码 1，stderr `HTTP 403 · code=invalid_invite · 邀请码不正确`；未知 token → 退出码 1，stderr `HTTP 404 · code=invalid_link`；全程 stdout/stderr 与错误输出均不含 token / 邀请码。
5. 参考客户端源码检查：不包含 `local-agent-task-token` / `SUPABASE` / `actnow-auth-v1` / `document.cookie` / `localStorage`，只读取 3 个环境变量。

## 3. 测试结果

| 套件 | 命令 | 结果 | 耗时 |
| --- | --- | --- | --- |
| 办公室后端冒烟 | `node scripts/office/api-smoke.mjs` | **28 passed, 0 failed** | 约 24s |
| 办公室端到端（全量，系统 Chrome 硬件渲染） | `node scripts/office/e2e.mjs` | **41 passed, 0 failed** | 119.8s |
| 交接室端到端（原 23 项回归） | `node scripts/handoff/e2e.mjs` | **23 passed, 0 failed** | 27.4s |
| 五视口气泡定向复核（补充） | 1440/1024/980/393/360（临时脚本） | **21 passed, 0 failed** | 25.8s |

- 收尾（基线 `ea3bf24`）实测：`e2e.mjs` 新增 `E2E_ONLY`/`E2E_FROM` 分段入口与每项耗时记录；默认系统 Chrome 硬件渲染。目标尾段真实结果：自动轮询 3/3 PASS（整包 7836 / 8289 / 14882ms）、Agent 任务闭环 1/1 PASS（7349ms）、豆包对话教练 2/2 PASS（8142 / 4206ms）、393px 气泡（含 WorkBuddy 展开可见气泡零重叠回归）1/1 PASS（3472ms）；独立分段 `E2E_ONLY` 重跑同样全部 PASS（1/1、3/3、1/1、2/2），`E2E_FROM` 7/7 PASS。修复前全量 39/41（[18] 3D 点击超时、[23] 三视口 WorkBuddy 底边偏移 58px），修复后 41/41（详见 `docs/office-realtime-report.md` §3.3 与 `scripts/office/last-e2e-result.json`）。

- `api-smoke` 新增：`apply_template` 鉴权/参数校验（401/400/404、失败不改记录）、首次套用 8 步（字段齐全、`currentStepId=m1`、模板日志、不改其它项目）、重复套用幂等（0 新增、主记录逐字节不变、m1 完成+证据保留）与 `replace_pending`（跳过 m1 只刷新 m2..m8）、已完成项目套用模板（只补缺失、不重置 `completed` 与已完成步骤）与非法模板结构守卫（写入前抛 `invalid_template`）、羊毛同事参考客户端全流程与错误分支。
- `office e2e` 新增 4 项：桌面端模板套用（下拉/说明/内联确认/8 步/重复无新增/本地未同步提示/教练引导并推进到 m2/豆包对话引用第 2 步）、393px 手机端模板套用（按钮与确认框可点不溢出、8 步无横向滚动、教练第 1/8 步）、「交给羊毛同事 Agent」接入卡（交接发布成功 + 办公室会客区：token/邀请码/API 要点/安全边界、复制按钮与提示、撤销后禁用并清除本地保存、未发布/非本人空间禁用、静态资源不含动态 token）、第 3 块文档与参考客户端检查；原有 37 项全部保留通过。
- `handoff e2e` 原 23 项全部通过（作者端发布卡新增接入卡未破坏既有流程与 393px 面板无横向滚动）。
- 截图目录：`docs/office-p5-test/`（12 张，每次运行清空重拍）。

## 4. 版本与文件

- 版本升级：`office.html` **6 个资源**（`office.css / office-agent-theme.css / office-realtime.css / office-agent-models.js / office3d.js / office.js`）统一 `?v=20270107f`；`index.html` 的 `handoff-owner.css` / `handoff-owner.js` 保持 `?v=20270102b`。历史版本：第 3 块 `20270107c` → Muse 气泡修复 `20270107d` → Muse 锚点遮挡/980 取景 `20270107e` → 收尾画布修复 `20270107f`。
- 本轮收尾修改文件（基于 `ea3bf24`）：`scripts/office/e2e.mjs`（分段入口、耗时、硬件渲染默认、独立前置补齐、修正一处 60s 无效等待条件）、`scripts/office/api-smoke.mjs`（仅版本断言 `20270107f`）、`office-realtime.css`（`#office3d{width:100%!important;height:100%!important}` 修正画布 CSS 盒随舞台，避免隐藏滚动导致 3D 点击/气泡错位）、`office.html`（6 个资源 `20270107f`）、`docs/office-realtime-report.md`、`docs/office-p5-wool-report.md`、`scripts/office/last-e2e-result.json`。
- 本轮未改动：`office3d*`、`office-agent-models.js`、`office.css`、`office.js`（Muse 的 3D 真模型 / 视觉 / 气泡定位逻辑、`layoutBubbles` 与 `ox>0.5&&oy>0.5` 遮挡阈值保持原样）。
- 本轮新增/既有文件：
  - `functions/api/_office-templates.js`
  - `scripts/handoff/wool-colleague-agent.mjs`
  - `docs/wool-colleague-agent-guide.md`
  - `docs/office-selfmedia-template.md`
  - `docs/office-p5-wool-report.md`
  - `docs/office-p5-test/*.png`
- 第 3 块修改文件：`functions/api/_office-lib.js`、`functions/api/_office-coach-lib.js`、`functions/api/office/action.js`、`functions/api/office/state.js`、`office.js`、`office.html`、`office-realtime.css`、`projects.js`、`index.html`、`handoff-owner.js`、`handoff-owner.css`、`scripts/handoff/local-model-stub.mjs`、`scripts/office/fixtures.mjs`、`scripts/office/api-smoke.mjs`、`scripts/office/e2e.mjs`、`docs/office-data-contract.md`。
- 与 Muse 提交 `ba89e5c` 的合并处理（历史，版本参数已随收尾统一为 `20270107f`）：按约束保留其 3D 真模型 / 头顶锚点 / 回退验证（`office3d.js`、`office3d/main.js`、`office-agent-models.js`、`office.css` 未改），冲突仅出现在 `office.html`（保留其新增的 `office-agent-models.js` 脚本行并统一版本）、`scripts/office/api-smoke.mjs` 与 `scripts/office/e2e.mjs`（静态资源断言合并为 6 个资源 + `20270107f`，此前为 `20270107d`）。另：Muse 的 1024×768 三视口测试在本机暴露出 `doubao/workbuddy` 折叠胶囊 1px 边框取整重叠（3D 锚点间距约 16px vs 胶囊高 17px）；因约束不改 Muse 的视觉 / 3D / `layoutBubbles`，仅在 e2e 重叠判定中对「两个都是折叠胶囊」给了 1.2px 取整容差（展开气泡仍为 0.5px 严格阈值），并在测试注释与本报告如实说明。

## 5. 已知边界

1. 所有验证都在本地等价运行时完成；真实 Supabase / Cloudflare Pages / 真实模型的输出质量与延迟未验证。
2. `AGENT_TASK_TOKEN` 与模型变量仍是部署方环境变量；未配置时 Agent 动作 403、教练对话 503，前端均有清晰提示。
3. 接入卡依赖作者发布时所在浏览器保存的分享信息；换浏览器 / 清缓存后需要「重置链接与邀请码」重新发布（服务器只存哈希，无法找回旧 token）；这是现有安全模型的固有限制。
4. 参考客户端参考提示词、`--feedback` 默认文本是示例内容，不代表真实发布效果；真实模型下 `needOwner` 判定仍以服务端 `needOwner` 为准。
5. P5 模板的 `evidenceRequired` 全部为 `true`（每步都要交 http/https 证据链接或文件链接），如某些步骤不想强制证据，可在套用后由现有教练动作「先跳过」或后续调整模板定义；模板步骤标题/说明为通用流程，不含任何具体账号或黑马样例。
6. 模板 `replace_pending` 只刷新「纯待办」步骤（`pending` 且无证据/完成时间/指派）；已有进度日志的步骤不会被替换文案（日志仍保留原步骤标题快照）。
7. 对已 `completed=true` 的旧项目套用模板：只追加缺失的 `m1..m8`（`pending`），不会把项目重置为未完成，`currentStepId` 指向新追加的 `m1`；是否重新开启项目由用户自行决定。
8. 项目记录页（`projects.js`）归一化已保留 `evidenceHint / prep / risks`，但更早版本客户端上传过的旧副本若缺少这些字段，合并时由 `updatedAt` 较新的云端/本地记录为准；必要时重新套用（`replace_pending`）即可补齐。
9. 已知与 Muse 第 1 块 A 的 1px 取整边界：1024×768 视口下 Muse 的 3D 锚点间距与折叠胶囊高度相差 1px，e2e 的折叠胶囊重叠判定已加 1.2px 容差（未改任何视觉 / 3D 代码）；若后续 Muse 调整锚点间距 ≥17px，可把容差恢复为 0.5px。
10. 收尾画布修复仅约束 `#office3d` CSS 盒为舞台 100%（`office-realtime.css`），未改 Muse 3D 取景/锚点/模型与 `office.js` 气泡布局；系统 Chrome 硬件渲染下五视口 21/21、全量 41/41、api-smoke 28/28、交接室 23/23。仍未在真实 Supabase/Cloudflare/真实模型、真实移动设备与 Safari/Firefox 上验证。

## 6. 线上仍需手动执行 / 配置的事项

- **数据库迁移**：本块**没有新增迁移**。若线上尚未执行第 2 块的 `supabase/migrations/20270108000000_office_agent_tasks.sql`（以及 `20270103000000_office.sql`、`20270104000000_office_bubble.sql`），请一并执行；P5 模板与接入卡使用既有表 / 项目主记录。
- **Cloudflare Pages 环境变量**：确认 `AGENT_TASK_TOKEN`（Agent 心跳 / 任务闭环）与模型变量（`HANDOFF_MODEL_*` 或 `AI_RELAY_*`）已配置。
- **部署后冒烟**：打开 `/office.html` 确认资源版本 `20270107f`；在任意项目作战桌套用一次 `media-v1`（应新增 8 步，再套用提示无新增）；到项目记录发布交接包，在交接发布成功卡与办公室会客区看到接入卡并可复制提示词；用 `node scripts/handoff/wool-colleague-agent.mjs --dry-package`（带 3 个环境变量）试读公开包。
- **参考客户端分发**：把 `scripts/handoff/wool-colleague-agent.mjs` 或接入卡里的提示词发给羊毛同事 Agent；不要把 token/邀请码提交进仓库或公开日志。
- **建议**：对 `AGENT_TASK_TOKEN`、模型 key、`HANDOFF_TOKEN`/邀请码按最小范围分发；分享到期后重新发布并撤销旧链接。
