# ActNow · AI 协作办公室 · 第 2 块验收报告（实时协作闭环 + 豆包 AI 对话教练）

> 日期：2027-01-07（仓库时间；实测 2027-01-02）· 累计基线：`4d1a242`（Muse「Agent 立绘抠图净化 v2 base64+报告」，含 `a313810` 云端同步防丢修复；本轮 3D 透明立绘 Sprite 替换低多边形模型 + 本地在岗心跳上线）；办公室 `office.html` 资源版本为 `?v=20270107h`（**5 个资源，不再加载 `office-agent-models.js`**），`auth-gate.js` 版本为 `?v=20270103b`
> 本轮改动范围：`office3d/main.js` + 重建 `office3d.js`、`office.html`、`office.js`（仅在岗面板过滤 owner）、`scripts/office/{local-presence.ps1,install-local-presence.ps1,presence-local-test.mjs,sprite-five-viewport-check.mjs}`、`scripts/office/{api-smoke,e2e}.mjs`、文档与 `docs/office-visual-v3/sprite-*` 截图/`sprite-five-viewport.json`；`office.css` / `office-agent-theme.css` / `office-realtime.css` / `office3d/avatar.js` / `office3d/world.js` / `office3d/data.js` 未改，`layoutBubbles` 与 `ox>0.5&&oy>0.5` 遮挡阈值未改。

## 1. 交付内容

### 1.1 实时自动刷新（`office.js` + `office.html` + `office-realtime.css`）
- 登录后开启智能轮询 `GET /api/office/state`：默认 **15 秒**；`document.hidden` 时暂停，`visibilitychange` 切回可见立即补一次；连续失败退避 `15s → 30s → 60s`（实现为 `base × 2^failures` 上限 4x）；成功后恢复 15s。
- 401（token 失效）→ 停止轮询、Toast + 指示器显示「登录已过期 · 自动同步已停止」，不向控制台输出错误日志。
- 测试注入：`?poll=<ms>` 或 `window.__actnowOfficePollMs`；最小钳制 **1000ms**（禁止高频轮询）。
- 顶栏保留「刷新」按钮，旁边新增 `#ofSync`：`自动同步 · 上次更新 HH:MM:SS`（`data-state=idle|ok|deferred|error|unauthorized|paused`；手机端 ≤520px 隐藏「上次更新」前缀并缩小字号）。
- 不打断用户：`activeElement` 为 `input/textarea/select/contenteditable`，或 `S.busy / S.bubbleBusy / chat.busy` 时，本轮**跳过请求或延后 apply**（`deferred`，指示器提示「正在输入，稍后应用」）；`focusout` 220ms 后若无输入则补应用或立即补拉一次。
- 未变化不重绘：对 `agents / projects / handoff / events / kpis / due / today` 做签名；签名相同只更新「上次更新」时间，不重绘 DOM。
- 应用更新时保留：`S.bubbleOpen`、抽屉打开状态与 `scrollTop`（`#ofDrawerBody` / `.of-bubble-scroll` / 队列 / 在岗列表 / 舞台）、输入草稿（证据 / 补充说明 / 回复草稿 / 角色草稿 / 对话草稿）。

### 1.2 Agent 执行闭环（`office_agent_tasks` + 接口 + `agent-client.mjs`）
- 新迁移 `supabase/migrations/20270108000000_office_agent_tasks.sql`（幂等、service_role only RLS、`(owner_user_id, project_id, step_id)` 未关闭任务部分唯一索引）。
- `coach` 的 `stuck / assign_muse`：同步 upsert `pending` 任务给 `executor`（默认 `muse-1`，改派后跟随）；重复卡住幂等（同一 `taskId`）；响应带 `agentTask` / `taskCreated`。
- `verify / skip / done`：关闭任务（`verify` 时 `submitted → verified`，其余 `cancelled`；`done` 保留 `submitted`、取消其余；`skip` 全部 `cancelled`），并归档对应 `agent_result` 事件。
- 新增 `GET /api/office/agent-inbox?agentId=`（仅 `AGENT_TASK_TOKEN`；普通用户 token 403；不返回 owner 账号/收益等隐私字段）。
- `POST /api/office/action` 新增 Agent-only 动作：`agent_claim`、`agent_progress`、`agent_result`；错误码 `unknown_agent / bad_task_id / text_required / text_too_long / bad_evidence_url / unauthorized / agent_token_required / agent_token_not_configured / task_not_owned / owner_only / task_not_found / project_not_found / step_not_found / task_state_conflict / store_not_configured`。
- 表缺失（未执行迁移）：`stuck/assign_muse` 先 `assertTaskTable` 再写项目记录，返回 `503 store_not_configured` 且项目记录零改动；inbox / Agent 动作同样 503。
- 新增 `scripts/office/agent-client.mjs`：`heartbeat / message / inbox / claim / progress / result` 六个子命令；只读 `ACTNOW_BASE / AGENT_TASK_TOKEN / AGENT_ID`；Node 内置 fetch；不写死 token；无常驻进程/轮询循环；`--help` 输出说明。
- 新文档：`docs/office-agent-execution-api.md`（状态机、错误码、四个 Agent 的 curl 示例、接入说明）。

### 1.3 豆包 AI 对话教练（`/api/office/coach-chat` + 前端对话区）
- 新增 `functions/api/office/coach-chat.js` + `functions/api/_office-coach-lib.js`（上下文白名单、System/User Prompt、history 清洗、回复 400 字截断）。
- 白名单上下文：项目名/链/生态/平台/状态、当前步骤（index/total/title/instruction/证据要求/状态）、全部步骤摘要、提醒、最近 3 条进度（清洗）、收益口径（不可估值明确写 reason；有估算也不传金额）；自由文本先过 `scrubText` 并丢掉含 `[已移除…]` 的句子；不发送账号/邮箱/钱包/备份码/密码/成本/收益金额字段。
- 校验与限制：`message` 去空格 1–500 字；`history` 只保留合法角色且 ≤500 字的最近 6 条；越权/不存在项目 404；`no_steps` 400；单用户 20 次/60s（429 + `retryAfter` / `retry-after`）；模型未配置 503 `model_not_configured`；模型失败 502 `model_failed`；服务端强制回复 ≤400 字。
- 持久化：`mutateProjects` 只写项目记录 `coachChat`（最近 20 条，`{id, role, text, at, stepId}`），不触碰 `stepsTrack / progressLogs`；响应返回 `{ ok, reply, stepId, remainingStep, saved, chat }`。
- 前端：豆包展开气泡（`data-chat-scope="bubble"`）与教练抽屉（`data-chat-scope="coach"`）加入对话区：placeholder「告诉豆包：我做到哪了 / 卡在哪…」、发送按钮、loading（「豆包正在想…」/「发送中…」）、错误提示、最近对话气泡；发送中不收起气泡、不改步骤、不冲掉证据输入/补充说明；模型未配置显示清晰中文降级并保留草稿；手机 393px 与 `?nogl=1` 可用。
- 新文档：`docs/office-coach-chat-api.md`（接口、prompt 约束、降级、持久化取舍、测试方法）。

### 1.4 状态呈现与文档
- `office.js` / `projects.js`：`LOG_LABELS / LOG_KIND_LABELS` 增加 `agent_claim / agent_progress / agent_result`；步骤状态显示：`in_progress + assignee` → 「Agent 处理中 · Muse-1」；最近 `agent_result` 且 `verify_pending` → 「待你核验」；`self_reported` → 「Agent 已回传 · 待补证据」；用户自己 `done` 的 `verify_pending` 仍为「待核验」（不破坏旧断言）。
- `docs/office-data-contract.md` 增补 `office_agent_tasks`、`coachChat`、新日志 kind、新事件 kind、新接口。
- 资源版本：第 2 块初版 `?v=20270107b`；合并 Muse 3D/气泡改动后为 `20270107d`；锚点射线/980 取景为 `20270107e`；收尾画布尺寸修复为 `20270107f`；本轮头像加载与裁切修复统一升级为 `?v=20270107g`（`office.css / office-agent-theme.css / office-realtime.css / office-agent-models.js / office3d.js / office.js`），`office.html` 与 `api-smoke`/`e2e` 断言同步。

### 1.5 收尾（基线 `ea3bf24`，真实尾段跑通与修复）
- **分段入口**：`scripts/office/e2e.mjs` 新增 `E2E_ONLY`（序号/名称子串/逗号分隔列表，如 `29,30,31` 或 `自动轮询`）与 `E2E_FROM`（从首个匹配步骤跑到结尾）；不删减任何断言，按步骤记录 PASS/FAIL 与耗时（ms）写入控制台和 `scripts/office/last-e2e-result.json`（含 `skipped`/`totalMs`/`filter`）。独立只跑 393px 气泡步时通过公开 `coach` 接口补齐与全流程一致的 `s1 done / s2 blocked+Muse-1` 前置（走真实接口落库，不写死内部数据）；分段运行不清理既有截图目录。
- **渲染方式**：默认使用系统 Chrome 硬件渲染（不再强制 `--disable-gpu` / `--use-angle=swiftshader`）；仅在 `E2E_SOFTWARE_GL=1` 时显式回退软件渲染。
- **真实失败修复**：系统 Chrome 硬件渲染下全量 e2e 暴露 2 处真实失败（[18] 点 3D 小人超时、[23] 1440×900 WorkBuddy 展开底边偏离头顶 58px）。根因：`office3d` 初始化 `renderer.setSize(...)` 把画布内联高度固化为初始 840px，顶栏换行/事件条后舞台实际高 782px，`.of-stage{overflow:hidden}` 仍可被程序滚动 58px，绝对定位气泡与 3D 点击坐标因此整体上移 58px。修复：仅在 `office-realtime.css` 增加 `#office3d{width:100%!important;height:100%!important}` 让画布 CSS 盒跟随舞台（绘制缓冲仍由 office3d 自身 resize 更新），不改 `office3d*`、`office.css`、`office.js` 的 `layoutBubbles`/气泡样式与遮挡阈值；资源版本统一升 `20270107f` 并同步 `api-smoke`/`e2e` 断言（后续头像修复再升 `20270107g`）。

### 1.6 头像加载与裁切修复（基线 `7effc09`，线上真登录态 1440 根因）
- **线上问题**：真登录态 1440 下右侧「Agent 在岗」列表 4 个头像显示成字母 D/W/M，虚拟形象看起来没渲染；实测 DOM 中 `img` 带 `loading="lazy"`，`Muse-1/Muse-2` 的头像 `img` 长时间 `complete=false`、`naturalWidth=0`，底部回退 `<i>M</i>` 露出来。3D 舞台模型正常（`getSpriteInfo()` 4 个均为 `model`，本轮未改 `office3d*`）。
- **根因**：`office.js` 的 `agentAvatarHTML` 给头像 `img` 加了原生懒加载 `loading="lazy"`；在岗列表/气泡/教练面板可能位于首屏外、折叠容器或隐藏抽屉内，且初始化未预加载，浏览器会长期不发起请求；未加载/失败时回退首字 `<i>` 默认可见，于是露出 D/W/M。另：4 张 PNG 是 1024×1024 全身立绘（人物主体仅位于 x≈243..781 / y≈93..891，头部约在 y≈94..400），48px/34px 容器用 `object-fit:contain` 整张缩放后脸部只有十几像素、透明留白占满画面，难以辨认。
- **修复（`office.js` + `office.css` + `office-agent-theme.css`）**：
  - `office.js`：移除 `loading="lazy"`；新增 `preloadAgentAvatars()` 在 `init()` 预加载 4 张 `/assets/office/agents/{doubao,workbuddy,muse-1,muse-2}.png`；`hydrateAvatars(root)` 在 `renderTeam` / `renderDrawer` / `renderBubbles` 后统一绑定 `load/error` 并按 `img.complete && naturalWidth>0` 同步加 `is-loaded`（缓存命中即刻生效，失败才 `is-failed` 并隐藏 `img`），避免重复刷新闪烁；无对应 PNG 的注册 Agent（「你」）直接带 `is-failed` 显示首字。
  - 首字 `<i>` 默认隐藏，仅 `.is-failed` 显示；`.is-loaded` 时 `display:none!important; visibility:hidden; opacity:0` 彻底不可见；气泡缺图仍沿用 `.of-bubble-noimg` + `.of-bubble-fallback`。
  - 不新增二进制资源：用现有 1024 PNG 做 CSS 裁切放大。`office.css` / `office-agent-theme.css` 统一 `transform:scale(2.17); transform-origin:48.9% 14.1%`（对应原图 x≈270..742 / y≈78..550 的头部与上半身窗口，四角色脸部都在窗口居中）；气泡头像外层新增 `.of-bubble-ava` 圆角容器（`overflow:hidden`）承接原边框/底色/圆角，`img` 100% 填充后放大由容器裁剪；在岗/教练头像沿用原 `.of-agent-ava` / `.of-coach-ava`（`overflow:hidden`）。响应式尺寸只改容器（≤760px 42px、≤520px 24px、紧凑 38px、在岗 34px），不撑破布局。
  - 约束遵守：未改 `office3d/`、`office3d.js`、`office-agent-models.js`、`layoutBubbles` 定位与 `ox>0.5&&oy>0.5`；版本统一升 `20270107g`（`office.html` 6 个静态资源 + `api-smoke`/`e2e` 断言）。
- **新增 e2e 断言（[41]）**：在岗 4 头像与 4 个 Agent 展开气泡头像加载后 `complete=true` / `naturalWidth=1024` / 可见、无 `loading=lazy`、容器 `is-loaded`、fallback 字母 `display:none/visibility:hidden/opacity:0`、容器 `overflow:hidden` 且图片实际放大 ≥1.8 倍；场景覆盖（A）1440 直载 + `refresh()` 强制重绘的缓存命中、（B）路由挂起全部 PNG 的延迟响应（加载中不露首字/不提前 is-loaded/初始化已预加载 4 张，放行后全部成功）、（C）1440×900 / 1024×768 / 980×700 / 393×852 / 360×800 五视口逐 Agent 展开可见气泡零重叠且无横向滚动。

### 1.7 云端项目同步防丢（基线 `46f23cf`，生产数据丢失漏洞修复）
- **生产问题（主管真登录态复现）**：新设备或刚清缓存但已登录的浏览器 `localStorage.actnow-projects-v1` 为空；打开 `/index.html#projects` 时 `init()` 的 `syncProjects()` 尚未返回，用户点「交给羊毛同事」→ `handoff-owner.js` 的 `open()` 调 `ActNowAuth.syncNow()` → 旧实现对 `localProjects()` 直接 `uploadProjects([])`，把云端 3~4 个项目瞬间覆盖为空，随后 `create_draft` 返回 `project_not_found`。
- **根因**：`auth-gate.js` 的 `syncNow()` 没有先 GET 云端并按既有 `mergeProjects` 合并，也不与 `syncProjects()` 共享 in-flight；空/旧本地列表被当成最新完整列表整包覆盖云端。
- **修复（仅 `auth-gate.js` + 两个引用 HTML 的版本号）**：
  - 新增统一核心 `syncCore()`：先 `projects-get`（401 时 `refreshIfNeeded` 后最多重试 1 次；refresh 失败立即 `logout(true)` 并返回 `false`，绝不上传）→ 用既有 `mergeProjects(local, cloud)` 按同 id/`updatedAt` 较新者合并（同 `updatedAt` 保持原规则）→ 写回本地并广播 `actnow-projects-synced` → **仅当合并结果的 id 集合或 JSON 内容与云端不同**才 `uploadProjects(merged)`；GET 失败/刷新失败/上传失败一律返回 `false`，不拿旧或空列表覆盖云端。
  - `syncProjects()` 与 `syncNow()` 共用模块级 `syncInFlight` Promise：`init` 同步与点击交接并发时只发 1 次 GET、至多 1 次合并上传；`syncNow()` 返回 `Promise<boolean>`（本地空+云端非空时保留云端并返回 `true`；未登录/GET 失败/上传失败返回 `false`），`syncProjects()` 保持无返回值语义且失败不抛错。
  - `index.html` 与 `office.html` 的 `auth-gate.js` 统一升 `?v=20270103b`（grep 确认仅这两处 HTML 引用均更新）；`sw.js` 的 SHELL 缓存项无版本查询参数，未改动。
  - 未改 `office.css` / `office.js` / `office3d*` / `office-agent-models.js` / `handoff-owner.js`。
- **自动化测试**：
  - 新增 `scripts/handoff/auth-gate-sync-test.mjs`（Node `vm` 执行真实 `auth-gate.js` 源码 + 受控 fetch，精确断言 GET/SAVE 次数、上传内容与本地/云端状态）：**14 passed, 0 failed**。覆盖：云端 3+本地空/`[]` → GET=1、SAVE=0、云端仍 3 且本地回填；云端 3+本地 1 条新增 → 合并 4 条上传 1 次；同 id 本地较新 → 本地胜出且其余保留；同 id 本地较旧 → 云端胜出且 SAVE=0；并发 `syncNow+syncProjects+syncNow` 与先 `syncProjects` 后 `syncNow` 均 GET=1/SAVE=1 且合并 4 条；GET 网络/500/`ok:false` → `syncNow=false`、SAVE=0；GET 401 refresh 成功重试/失败登出且 SAVE=0；上传 502/网络/401 失败 → `syncNow=false` 且云端仍 3 条；未登录无请求。
  - `scripts/handoff/e2e.mjs` 新增真实浏览器步骤「新设备空本地数据保护」：真实云端 3 条 + 全新 context 仅注入登录态、清空 `actnow-projects-v1` → 打开 `#projects` 后清空本地 → 调 `ActNowHandoff.open()` 走真实 `syncNow` → 云端仍 3 条且内容完整、无空数组 `projects-save`、`create_draft` 成功 `phase=ready`（不报 `project_not_found`）、本地回填 3 条。handoff e2e 现为 **24 passed, 0 failed**（16.0s）。

### 1.8 3D 舞台换透明立绘 Sprite（基线 `4d1a242`，不再用低多边形模型）
- **实现（`office3d/main.js`）**：四个内部 Agent 一律直接 `tryLoadAgentSprite()` 加载 `/assets/office/agents/{id}.png`，完全移除 `tryBuildAgentModel` / `OfficeAgentModels.create` / `MODEL_SCALE` / `rt.model` 分支；`office.html` 删除 `office-agent-models.js` 脚本标签（文件保留未动）。`SPRITE_SCALE=2.544 / SPRITE_BASE_Y=0.942 / AGENT_ANCHOR_Y≈1.98` 与气泡锚点公式不变。
- **透明边缘防白边**：Sprite 仍 `transparent:true, alphaTest:0.06`（0.06×255≈15，与 Muse 清理 alpha<16 雾边一致）、`depthWrite:false, toneMapped:false`，新增 `tex.premultiplyAlpha=true` + `SpriteMaterial.premultipliedAlpha=true`（预乘 alpha 上传/混合，透明像素 RGB 不参与边缘采样）；加载期间先隐藏程序小人避免闪低多边形，加载失败才恢复程序小人（`fallback`）。
- **名称标签/点击热区/待机/锚点**：`avatar.userData.label`、`addHitMesh` 透明命中柱、`tick` 的 Sprite 轻浮动/轻摆（±0.035、±0.018rad）保持；`getAgentAnchors()` 用立绘头顶 `AGENT_ANCHOR_Y=1.98` 投影并保留射线遮挡检测；`getSpriteInfo()` 返回 `sprite`（加载中 `loading`，失败 `fallback`），`getModelInfo` 仍为别名。
- **PNG 素材核对（`assets/office/agents/*.png`，Muse 净化 v2）**：已按最新 `docs/office-agent-visuals/agents-clean-b64/*.png.b64.txt`（Muse 提交 `4d1a242`，旧 `agents-png-b64` 保留未覆盖）解码覆盖并提交入库；4 张均为 1024×1024 8bit RGBA，字节/sha256 与 v2 base64 及 `agents-clean-v2-report.md` 完全一致：`doubao 3bfb500b3be55fafa8cd3175bc1708ead4f3722467b7d594167d97edf8fe39e6`（668166 B）、`workbuddy 6598d661e25876114ee45e94ef4a76ebcedfdd4e35b81cfcc0a6fc25c63abe5d`（657212 B）、`muse-1 c9e2da8a1761a933d8c863bedf682fbbf051e016375f5e19b7b18e5ff6791aa7`（561182 B）、`muse-2 17c1e88d7e813cdafa80fb78458f16ccc1df4e6f79f9a1e0748deb13acb570bb`（567561 B）。v2 做 alpha 收缩净化/去除孤立点/边缘白边去污染，人物占位与锚点参数不变；`api-smoke`/`e2e` 的 PNG 校验改为优先读取 `agents-clean-b64`。
- **构建与版本**：运行 `node office3d/build.mjs` 重建 `office3d.js`（570 KB）；`office.html` 5 个资源（`office.css / office-agent-theme.css / office-realtime.css / office3d.js / office.js`）统一 `?v=20270107h`，同步 `api-smoke`/`e2e` 断言。
- **五视口实测（`scripts/office/sprite-five-viewport-check.mjs`，系统 Chrome headless）**：1440×900 / 1024×768 / 980×700 / 393×852 / 360×800 全部 `getSpriteInfo()` 四人 `sprite`、锚点 `visible=true` 且 `headY=1.98`、折叠气泡零重叠、无横向滚动、`OfficeAgentModels` 未加载、console/pageerror 0；1440 豆包展开底边 368.06 vs 锚点 376.5（上方 8.44px，误差≤2.5）尾巴对准头部（279 vs 278）。截图存 `docs/office-visual-v3/sprite-{1440x900,1024x768,980x700,393x852,360x800}.png` 与 `sprite-1440x900-doubao-open.png`，原始测量 `docs/office-visual-v3/sprite-five-viewport.json`。
- **测试更新**：e2e [27] 改为断言四 Agent `sprite×4`、无 `office-agent-models.js`/`OfficeAgentModels` 请求、4 张 PNG 各 1 次请求、锚点≈1.98、气泡/在岗头像 1024；保留缺图 404 回退测试（`fallback×4`、`ready=true`、画布可见不白屏、气泡 `noimg` 首字占位、在岗头像隐藏破图）。

### 1.9 各家 Agent 真上线（本地在岗心跳客户端 + 在岗面板计数）
- **新增 `scripts/office/local-presence.ps1`**（Windows PowerShell 5.1+ 兼容，单次执行、无常驻进程/无循环）：参数 `-BaseUrl`（默认 `https://actnow-cwi.pages.dev`）、`-TokenFile`（必填，读取其中 `AGENT_TASK_TOKEN=...` 行，不打印 token）、`-LogFile`（默认 `%LOCALAPPDATA%\ActNow\presence.log`）、`-Simulate`（逗号分隔，仅供测试）、`-DryRun`。按真实进程检测：Doubao 进程→`doubao`；`WorkBuddy(-app)?` 进程→`workbuddy`；`chrome` 主窗口标题含 `Muse`→`muse-1` 与 `muse-2`；检测不到不发心跳（关闭后 300s 自然离线，不伪造在线）。在线 Agent POST `/api/office/action` `{action:"heartbeat",agentId,status:"idle",currentTask:"<角色> · 在岗待命"}`，`Authorization: Bearer <token>`，超时 10s；成功写日志，失败退出码 1 但继续处理其余 Agent；无 Agent 在线正常退出 0 并记日志。
- **新增 `scripts/office/install-local-presence.ps1`**：把 `local-presence.ps1` 复制到 `%LOCALAPPDATA%\ActNow\agent-presence\`，注册当前用户登录态计划任务（`LogonType Interactive`，无需密码、隐藏窗口、`-WindowStyle Hidden`、不弹窗；默认 `-IntervalMinutes 2`，仅允许 1–4 分钟保证 <300s 离线阈值；`-TaskName` 默认 `ActNow Agent Presence`），注册后立即执行一次验证；`-Uninstall` 删除任务与安装目录；`-WhatIf` 仅输出 `WHATIF ...` 装配计划、不复制/不注册/不运行（本轮按约束未在主管机真实注册）。
- **新增 `scripts/office/presence-local-test.mjs`**：真实 PowerShell 调用 + 本地 mock HTTP 服务，**10 passed, 0 failed**：两 ps1 `Parser::ParseFile` 语法解析；`-Simulate` 四 Agent→4 次 heartbeat 且 body/Authorization/currentTask 正确、日志 4 成功无 token；部分 Agent→只发对应 2 次；无有效 Agent→0 请求退出 0；坏 token 401→4 次全尝试/退出 1/4 FAILED 且无 token；单 Agent 500→其余 3 个继续成功/退出 1；`-DryRun`→0 请求；TokenFile 缺 token→退出 1；`-WhatIf` 无副作用；`-IntervalMinutes 5` 被拒绝。
- **前端在岗面板（`office.js` `renderTeam`）**：只统计/展示 `kind !== "owner"` 的内部 Agent，过滤掉「你」（owner 不显示、不计入在线数）；标题显示 `x / 4 在线`（离线 `0 / 4`，四 Agent 心跳到位 `4 / 4`），`idle` 显示「在线」、`working` 显示「工作中」。api-smoke 初始断言更新为 1 owner + 4 internal，并新增「在岗全员 4/4 在线且 owner 保持离线」步骤（29/29）；e2e 第 2 步更新为 4 行 / `0 / 4`→`1 / 4`，新增 [42]「在岗面板全员上线」重置离线→四 Agent 真实心跳→`4 / 4 在线`（在线/工作中）且 owner「你」不出现（e2e 共 43 步）。
- **文档**：新增 `docs/office-local-presence.md`（架构图、覆盖 Agent/检测规则、安装/卸载/日志/测试命令、限制：关机/锁屏/未登录诚实离线、进程检测启发式、`-Simulate` 仅测试；安全：token 不入库/不打印/不写日志、轮换建议）；`docs/office-data-contract.md` §2 增补 `kind=owner/internal` 与在岗面板只统计 4 内部 Agent 口径。
- **截图/报告**：`docs/office-visual-v3-report.md` 追加透明立绘 Sprite 替换小节与五视口截图说明。

## 2. 迁移与上线执行顺序

1. 如尚未执行：`20270102000000_project_handoff.sql` → `20270103000000_office.sql` → `20270104000000_office_bubble.sql`。
2. **本轮新增**：`supabase/migrations/20270108000000_office_agent_tasks.sql`（在 Supabase SQL Editor 或 `supabase db push` 执行；幂等可重复执行；执行后触发 `notify pgrst, 'reload schema'`）。
3. Cloudflare Pages 环境变量确认：
   - 已有：`SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`、`HANDOFF_MODEL_BASE_URL / HANDOFF_MODEL_API_KEY / HANDOFF_MODEL`（或 `AI_RELAY_*` / `DASHSCOPE_API_KEY`）。
   - 已有/确认：`AGENT_TASK_TOKEN`（心跳、`agent_message`、`agent-inbox`、Agent 任务动作共用；未配置时这些接口返回 403 `agent_token_not_configured`，用户侧不受影响）。
4. 部署最新 `main`（含 `office-realtime.css`、`functions/api/office/agent-inbox.js`、`functions/api/office/coach-chat.js`、`functions/api/_office-task-lib.js`、`functions/api/_office-coach-lib.js`；Pages Functions 会自动把 `functions/api/office/*.js` 映射为 `/api/office/*`）。
5. 线上冒烟：打开 `/office.html` 看 `#ofSync` 是否在 15s 内显示「自动同步 · 上次更新 HH:MM:SS」；对某项目点「卡住了」后调 `GET /api/office/agent-inbox?agentId=muse-1` 应出现 pending 任务；豆包气泡/教练抽屉输入一句话应得到回复（或清晰提示模型未配置）。

## 3. 测试结果

> 全部在本地等价运行时执行：真实 Pages Functions（`scripts/handoff/local-pages.mjs` HTTP 路由）+ 真 Postgres 引擎 PGlite 执行全部迁移 + 协议兼容 Supabase Auth/PostgREST（`local-supabase.mjs`）+ OpenAI 兼容模型桩（`local-model-stub.mjs`，新增 coach 任务分支）+ 系统 Chrome headless（Playwright-core）。**未在真实 Supabase / Cloudflare / 真实模型上验证**。

| 套件 | 命令 | 结果 | 耗时 |
| --- | --- | --- | --- |
| 办公室 API 冒烟 | `node scripts/office/api-smoke.mjs` | **29 passed, 0 failed** | 22.2s（clean v2 PNG 最终复跑 exit 0） |
| 办公室 E2E（全量，系统 Chrome 硬件渲染，43 步） | `node scripts/office/e2e.mjs` | **43 passed, 0 failed** | 89.8s（clean v2 PNG 最终复跑） |
| 交接室 E2E（回归，24 步） | `node scripts/handoff/e2e.mjs` | **24 passed, 0 failed** | 19.1s |
| auth-gate 同步单测 | `node scripts/handoff/auth-gate-sync-test.mjs` | **14 passed, 0 failed** | 0.3s |
| 本地在岗脚本测试（新增） | `node scripts/office/presence-local-test.mjs` | **10 passed, 0 failed** | 3.7s |
| 五视口透明立绘走查（新增，截图+测量） | `node scripts/office/sprite-five-viewport-check.mjs` | **5/5 视口 ALL PASS** | 9.3s（v2 PNG 复跑） |
| 五视口头像/气泡回归 | 已内置在 e2e [41]（1440/1024/980/393/360 × 4 在岗头像 + 4 气泡展开） | **5/5 视口 PASS** | 13.96s（含在 e2e 总耗时内） |

> 以上均为本地等价运行时（系统 Chrome 硬件渲染）；e2e [41] 在 1440/1024/980/393/360 五视口逐 Agent 展开均确认可见气泡零重叠、无横向滚动、4 个在岗头像与气泡头像均 1024 加载成功且 fallback 字母不可见；`ox>0.5&&oy>0.5` 遮挡逻辑未受影响。

### 3.1 覆盖点

**自动轮询（e2e 新增 3 项；办公室 E2E 总计 37 项 = 原有 30 项 + 新增 7 项）**
- 默认 15s；`?poll=50` 被夹到 1000ms；`?poll=1000` 时状态签名不变连续两轮不重绘 DOM（节点标记保留）。
- 不点刷新：心跳 → 在岗列表「在线（4 内部 Agent 口径）」+ Muse-2 在线/工作中；`agent_message` → workbuddy 折叠胶囊提示点/aria「有新消息」（其余胶囊无误标、DOM 无正文、不自动展开）；`coach stuck` → KPI 阻塞 0→1 + 事件条。
- 输入聚焦（`#ofCoachText` / 气泡证据输入框）：`deferred` 状态、输入内容/焦点/滚动位置不变、新消息不立即生效；失焦后补应用且保留内容/滚动/展开态/引导态。
- `document.hidden` 暂停（1900ms 0 请求）→ 切回可见立即补 1 次；失败退避 1000→2000→4000（校验 4s 期间不提前重试）→ 成功恢复 1000；401 → 停止轮询、指示器「登录已过期」、后续 2.3s 0 请求；全程控制台/pageerror 0。

**Agent 任务闭环**
- api-smoke：inbox 鉴权（未配置 403 / 无/错 token 401 / 用户 token 403 / 缺参・owner・ghost 400）；`stuck`（executor 改 workbuddy 跟随 / 默认 muse-1）与 `assign_muse` 生成 pending、重复卡住幂等同 id、inbox 只返回本 Agent 且不含隐私字段；claim（越权/错 Agent/坏 id/不存在/重复 409；成功：步骤 in_progress + assignee + agent_claim 日志 + 气泡已接单 + CTA）；progress（空/超长 400、非本人 403、未知 404；任务 in_progress/progress_text + 日志 + 气泡 + state）；result（坏证据/环回地址 400、非本人 403、未知 404；无证据 self_reported / 有证据 verify_pending、均非 done；submitted + 事件 `agent_result` + 气泡 CTA；重复回传/submitted 后 progress 409；用户 verify → 步骤 done + 任务 verified + 事件归档；done/skip 取消任务）；表缺失 503 且项目零改动、重跑迁移恢复。
- e2e：教练面板卡住 → 脚本 `agent-client.mjs inbox / claim / progress / result` → 页面自动（poll=1000 不点刷新）显示「Agent 处理中 · Muse-1」「Agent 接单/进度/回传」日志（含名称/时间/内容/证据链接）、Muse-1 折叠胶囊提示点（不泄露正文）、展开气泡真实消息 + CTA `desk`、顶部事件条「已回传/待你核验」；用户点「核验通过」→ 步骤 done、DB 任务 verified、事件归档、当前步骤推进第 2 步；另一路径 API stuck→done / assign_muse→skip 取消任务。

**豆包对话教练**
- api-smoke：401 / 空消息 / 501 字 400 / 缺 projectId 400 / 越权项目 404 / 坏 stepId 404；history 非法角色与超长条目丢弃且只取最近 6 条；白名单上下文含项目名/链/步骤/证据/不可估值/提醒/清洗后的注意事项，不含账号/邮箱/钱包/备份码/密码/成本/收益字段/金额；回复引用第 1/3 步 + 标题 + 证据；`remainingStep`；`saved` 与 `chat`；「做完了/卡住了」引导按钮；注入被拒并拉回；`[LONG]` 截断 400 字；`coachChat` 追加至 20 条上限且 `stepsTrack/progressLogs` 零改动；模型未配置 503 `model_not_configured` 不写 `coachChat` 不调模型，恢复后正常；20 次/分钟 → 第 21 次 429 + `retryAfter`。
- e2e：桌面气泡对话（欢迎态即显示对话区；loading「豆包正在想…」/发送中禁用；回复引用第 1/3 步/证据；不收起气泡；保留证据输入；不改步骤；`coachChat` 保存 2 条）；刷新后历史仍在；教练抽屉对话 + `.of-chat-err` 模型未配置降级（不伪造回复、草稿恢复、`coachChat` 不增长）→ 恢复后重试成功；主按钮「我做完了」真实写回 `verify_pending` + 证据 + 日志且不覆盖 `coachChat`；手机 393px（对话区在 280px 气泡内、输入高≥30/按钮宽≥44、无横向溢出、主按钮滚动后 elementFromPoint 命中可点并写回 `self_reported`）；`?nogl=1` 降级卡片内对话可用且无横向溢出。

**回归**
- 办公室 E2E 共 43 项通过（在原有 42 项基础上更新 [2]/[27] 并新增 [42] 在岗面板全员上线；版本断言统一为 `20270107h`，覆盖 5 个资源 `office.css / office-agent-theme.css / office-realtime.css / office3d.js / office.js`，并断言 `office.html` 不含 `office-agent-models.js`）。
- 交接室 E2E 24 项回归通过（含新设备空本地数据保护）；auth-gate sync 14/14、presence 10/10、五视口立绘走查 5/5 全通过。

### 3.2 截图（`docs/office-realtime-test/`）

由 `scripts/office/e2e.mjs` 每次运行生成：`01-auto-poll-ping.png`、`02-poll-deferred-typing.png`、`03-agent-claimed.png`、`04-agent-submitted.png`、`05-bubble-chat.png`、`06-chat-after-reload.png`、`07-drawer-chat.png`、`08-mobile-chat.png`、`09-fallback-chat.png`。

### 3.3 收尾逐项实测（最终代码 `20270107g`，系统 Chrome 硬件渲染）

整包 `node scripts/office/e2e.mjs`：**42 passed, 0 failed**，总耗时 **131.2s**（结果明细含每项 `index/ms` 见 `scripts/office/last-e2e-result.json`）。目标尾段与 393px 回归均用 `E2E_ONLY` 独立分段重跑过（无跳过、均 PASS）；另用 `E2E_FROM="第 2 块文档与接入桥"` 验证从第 35 步跑到结尾；本轮新增 [41] 亦单独 `E2E_ONLY="头像加载与裁切"` 跑过 1/1 PASS（14101ms）。

| 步骤 | 覆盖要点 | 结果 | 整包耗时（最终代码 g） | 独立分段实测 |
| --- | --- | --- | --- | --- |
| [26] 393px 手机端气泡 | 默认 4 胶囊不重叠 → 豆包展开 280 紧凑 → 引导写回 `self_reported` → 切 WorkBuddy 展开可见气泡零重叠（`covered` 隐藏 Muse-1） | PASS | 3450ms | PASS（1/1，3658ms，总 11.8s；接口补齐 s1 done/s2 blocked 前置） |
| [29] 自动轮询① | 默认 15s / `?poll=50` 夹到 1000ms / 状态不变两轮不重绘 / 心跳+agent_message+卡住自动更新（提示点/不泄露正文/不自动展开/KPI 0→1） | PASS | 7731ms | PASS（3 项小段 7747ms，小段总 39.1s） |
| [30] 自动轮询② | 抽屉输入与气泡证据输入聚焦时 `deferred` 不打断、不冲掉内容/焦点/滚动/展开态；失焦补应用并保留引导 | PASS | 8215ms | PASS（小段 8312ms） |
| [31] 自动轮询③ | `document.hidden` 暂停 1900ms 0 请求→可见立即补 1 次；连续失败退避 1000→2000→4000→成功恢复 1000；401 停止轮询并提示登录过期，控制台 0 错 | PASS | 14889ms | PASS（小段 15030ms） |
| [32] Agent 任务闭环 | 页面卡住生成 pending → `agent-client.mjs` inbox/claim → 「Agent 处理中 · Muse-1」+日志+气泡提示点 → progress → result 带证据待核验 → 用户核验 verified/事件归档；done/skip 取消任务 | PASS | 7052ms | PASS（1/1，7360ms，总 15.4s） |
| [33] 豆包对话教练（桌面端） | 气泡对话 loading/引用第 1/3 步/不收起/保留证据/不改步骤；刷新历史仍在；教练抽屉对话+主按钮写回；模型未配置 503 清晰降级 | PASS | 7973ms | PASS（2 项小段 8125ms，小段总 20.6s） |
| [34] 豆包对话教练（393px + `?nogl=1`） | 气泡内对话区可点、输入高≥30/按钮宽≥44、无横向溢出；发送后仍展开且证据保留；滚动后主按钮命中写回 `self_reported`；降级卡片对话可用 | PASS | 4221ms | PASS（小段 4436ms） |
| [18]/[23] 硬件渲染真实失败回归 | 点 3D 小人展开/收起（不再受舞台隐式滚动偏移）；三视口（1440/1024/393）头顶锚点/底边上方 9px/尾巴对准/不超舞台/无横滚 | PASS | 651ms / 8532ms | PASS（全量内通过；g 轮全量 [18]651ms/[23]8532ms） |
| [27] Agent 形象接入 | 真 3D 模型 model×4 + 气泡/在岗头像 1024px；缺图仍 model + noimg 首字占位；缺模型模块回退 Sprite；双缺回退程序小人 | PASS | 6499ms | 全量内通过（本轮头像改动后复跑通过） |
| [41] 头像加载与裁切（本轮新增） | 在岗 4 头像 + 4 气泡头像 complete/naturalWidth=1024/可见；无 lazy；is-loaded；fallback 字母不可见；overflow hidden 且放大；直载 + cache 重绘 + 慢网挂起；五视口逐 Agent 展开无重叠无横滚 | PASS | 13957ms | PASS（1/1，14101ms，总 22.6s） |

- g 轮独立分段（`E2E_ONLY`，均为最终代码）：393px 气泡 1/1 PASS（3658ms）；自动轮询 3/3 PASS（7747/8312/15030ms）；Agent 任务闭环 1/1 PASS（7360ms）；豆包对话教练 2/2 PASS（8125/4436ms）；头像加载与裁切 1/1 PASS（14101ms）。

- 画布修复轮（f）：修复前全量实跑为 39 passed, 2 failed（[18] 超时 60s、[23] 1440 WorkBuddy 展开底边 351.8 vs 期望 410.4）；修复画布 CSS 盒后重跑全量 41/41（119.8s），且补充五视口 21/21、0 console/page 错误。
- 头像修复轮（g，本轮）：全量 **42 passed, 0 failed**（131.2s，新增 [41] 13957ms）；api-smoke 28/28（24.0s）；handoff e2e 23/23（25.9s）；[41] 独立分段 1/1 PASS（14101ms）；0 console/page 错误。
- 另修正一处测试内的无效等待：第 5 步等待 `#ofEvents` 含 `Muse-1` 永远不成立（事件标题只有项目/卡在，正文才含指派），此前每次整包白等 60s；改为等待与后续断言一致的「卡在 + 项目/设置每日领取提醒」，未删减任何断言。
- 仍未验证：真实 Supabase / Cloudflare Pages / 真实模型；真实手机设备与 Safari/Firefox；线上部署后的真实网络延迟与缓存刷新；`?nogl=1` 之外的设备 WebGL 兼容矩阵。所有结果来自本地等价运行时 + 系统 Chrome（Windows headless）硬件渲染。

## 4. 已知边界与取舍

1. **未在真实云环境复测**：真实 Supabase/PostgREST 的缺失表错误码（`PGRST205`）与本地兼容层已对齐处理；但仍需上线后按 §2 第 5 步冒烟。
2. **轮询为整页状态拉取**：每次拉取完整 `state`（项目派生 + 交接聚合 + 事件同步）；单用户项目/会话量大时建议后续加增量/ETag。当前 15s 周期与签名比对已避免无变化重绘。
3. **输入期间完全跳过 apply**：用户长时间聚焦输入时页面不会刷新（指示器提示「正在输入，稍后应用」）；失焦后补应用。这是为了不冲掉输入/焦点/滚动位置的刻意取舍。
4. **401 只停轮询，不自动跳转登录**：提示「登录已过期」并使用 Toast；刷新按钮仍可手动重试（token 仍失效时会再次提示）。
5. **Agent 任务队列是投影**：`office_agent_tasks` 与项目主记录之间没有数据库事务（跨 Supabase Auth admin 与 PostgREST 两次写）；若极端并发（同一任务在毫秒级被同时 verify/claim），可能返回 409 或由后写者覆盖单条日志状态；`claim` 已用“条件更新 + 失败回滚”缩小窗口，任务动作失败时不会伪造成成功。
6. **`agent_result` 无证据 = 自报完成**：步骤 `self_reported`、日志带「待补证据」、事件正文注明未附证据；用户可先补齐证据链接或直接核验（核验通过后才是 `done`）。
7. **`done` 时保留 `submitted` 任务**：若 Agent 已回传（`submitted`）而用户又点「我做完了」，任务保持 `submitted` 等待用户核验，不取消，避免丢失待核验事项；`verify` 才 `verified`。
8. **`stuck` 点名 `assign_muse` 动作但派给 `executor`**：保留旧 action 名兼容既有前端/测试；执行角色改了（如 WorkBuddy）后 toast/日志/气泡都跟随显示对应 Agent 名。
9. **教练对话回复截断**：服务端直接 `slice(0,400)`，不保证截断处语句完整；真实模型按 prompt 约束一般不会超。
10. **`coachChat` 并发**：`mutateProjects` 读-改-写，仅写 `coachChat`；同用户并发对话时可能丢失较早一轮对话记录（不影响步骤/日志/证据）。如需严格不丢可用数据库行 + 乐观锁，后续再评估。
11. **自由文本隐私清洗是确定性规则**：依赖 `_handoff-lib.js` 的 `scrubText`（邮箱/手机/钱包/私钥/备份码/收益金额等）；新的敏感格式（如图片链接中含 token）需在 `SCRUB_RULES` 中补充。
12. **模型桩不是真实模型**：本地测试只验证调用链、上下文白名单、截断与降级；回复质量与 400 字结构遵循度依赖线上模型（可换 `HANDOFF_MODEL` 调整）。
13. **`agent-client.mjs` 是单次命令桥**：不常驻、不轮询；Agent 端的定时查收件箱/心跳需由各 Agent 运行时自行调用（文档已给出 curl 与脚本示例）。
14. **本地副本与云端合并（排查中修复的真实竞态）**：`auth-gate.js` 的 `mergeProjects` 按 `updatedAt` 取新，`syncProjects` 在两边不一致时会上传本地列表。本轮因此做了两处修改：① `office.js` 的 `syncLocalProject` 不再调用 `queueSave`（1.5s 防抖的整包上传会用旧快照覆盖期间 Agent 写回的 claim/progress 日志；服务端动作本身已落库）；② `coach-chat` 保存 `coachChat` 时同时刷新 `record.updatedAt`，前端用 `syncChatLocal` 只把 `coachChat/updatedAt` 合并进本地副本（不上传整包），保证刷新后历史仍在且不覆盖并发的步骤更新。
15. **Muse 视觉/定位未改动（收尾+头像轮）**：未触碰 Muse 的 `office3d/`、`office3d.js`、`office-agent-models.js`、`office.js` 的 `layoutBubbles` 与 `ox>0.5&&oy>0.5` 遮挡阈值；画布修复仅在 `office-realtime.css` 追加 `#office3d{width:100%!important;height:100%!important}`；头像轮仅在 `office.css` / `office-agent-theme.css` 追加头像圆角容器、`overflow:hidden`、`transform` 裁切放大与 fallback 可见性规则（不改气泡卡片定位/尺寸/玻璃视觉）。资源版本统一 `20270107g`，`api-smoke`/`e2e` 版本断言同步；五视口与全量 42/42 复跑通过。
17. **测试环境边界**：本轮实测全部在本地等价运行时 + Windows 系统 Chrome headless 硬件渲染完成；真实 Supabase/PostgREST、Cloudflare Pages、真实模型、真实移动端浏览器/设备未验证。`E2E_ONLY`/`E2E_FROM` 分段入口不改变任何断言，但独立分段运行时如只跑依赖前置状态的步骤，会通过公开接口补齐前置（[26] s1 done/s2 blocked；[34] 自动带 [33]；[37] 自动带 [36]）。
18. **云端同步防丢（auth-gate 轮）**：`syncNow()`/`syncProjects()` 统一先 GET 再合并、仅差异上传并共用 `syncInFlight`；若同一页面后续有本地修改发生在已有 in-flight 同步的 GET 返回之后，本次调用可能沿用该次同步结果（下一次 syncNow 会重新 GET 合并）；`handoff-owner.js` 目前仍按 resolve 继续 `create_draft`，`syncNow=false` 时不会假装上传成功，但如需在交接面板显式提示"同步失败请重试"需另行改 `handoff-owner.js`（本轮按范围约束未改）。
16. **头像裁切是固定 CSS 窗口**：`scale(2.17)` + `transform-origin:48.9% 14.1%` 对应现有 4 张 1024 立绘的头部/上半身窗口（原图 x≈270..742 / y≈78..550）；若后续更换立绘构图/尺寸，需要同步调整该窗口参数与新 e2e [41] 的放大阈值。悬停/点击不改变裁切窗口；`prefers-reduced-motion` 下无额外动画。

## 5. 待线上手动执行 / 配置

- [ ] 在 Supabase 执行 `supabase/migrations/20270108000000_office_agent_tasks.sql`（若 `20270103/20270104` 尚未执行也需一并执行）。
- [ ] 确认 Cloudflare Pages 环境变量 `AGENT_TASK_TOKEN` 已配置且与各 Agent 端一致（新增 `agent-inbox` / Agent 任务动作也依赖它）。
- [ ] 确认模型环境变量（`HANDOFF_MODEL_BASE_URL / HANDOFF_MODEL_API_KEY / HANDOFF_MODEL` 或 `AI_RELAY_*` / `DASHSCOPE_API_KEY`）已配置；未配置时教练对话会显示 503 降级，不影响按钮写回。
- [ ] 部署后线上冒烟 `/office.html`（自动同步指示、气泡对话、卡住生成任务、inbox）。
- [ ] 部署后重点看真登录态 1440 右侧「Agent 在岗」4 个头像：`img.complete=true`、`naturalWidth=1024`、容器 `is-loaded`、首字 D/W/M 不再出现；展开 4 个气泡头像脸部清晰可辨认（资源版本应为 `20270107g`）。
- [ ] 部署后确认 `index.html` / `office.html` 的 `auth-gate.js` 均为 `?v=20270103b`；新设备/清缓存验证不丢数据：登录后清空 `localStorage['actnow-projects-v1']`，打开 `/index.html#projects` 立即点某项目「对外交接」，云端项目数不减、不报 `project_not_found`，本地随后回填云端项目；`node scripts/handoff/auth-gate-sync-test.mjs` 与 `node scripts/handoff/e2e.mjs` 应全 PASS。
