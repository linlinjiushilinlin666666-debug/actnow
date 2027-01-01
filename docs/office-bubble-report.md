# ActNow · AI 协作办公室 · 折叠气泡 + 单气泡展开 + 头顶锚点 + 磨砂玻璃 · 实施与验收报告

> 验收时间：2027-01-02（本地等价运行时：真实 Pages Functions + 真实 Postgres 引擎 PGlite + 无头 Chrome）
> 基线：`origin/main` **`63c72ea`**（已包含 Muse 的 `4f1504e` 建模/配色、`ed8e241` 与 `63c72ea` 两次重新抠图）；本提交在其之上只改气泡相关文件。
> 本次**没有新增数据库迁移、没有改任何 `/api/*` 契约、没有改项目数据结构**；线上无需执行 SQL。
> 截图目录：`docs/office-bubble-test/`（23 张，本轮全部重新生成）
> 原始结果：`scripts/office/last-e2e-result.json`

---

## 一、本次目标与结果概览

用户实测反馈「四个大气泡默认全部展开、互相乱挤，WorkBuddy / 豆包飘在半空，Muse-1 / Muse-2 被挤到底部裁切」。本轮按提示词完成：

1. **先同步 Muse 最终抠图**：拉取 `origin/main` 到 `63c72ea`，把最新 4 份 base64 解码覆盖 `assets/office/agents/*.png`，校验 1024×1024 RGBA、与 base64 解码字节逐字节一致，PNG 本体随本次提交入库。
2. **一个 Agent 只有一个对话框，默认折叠**：`#ofBubbles` 仍只渲染 4 个气泡；初始 4 个全部折叠为小胶囊，胶囊内只显示职位/功能文本；不渲染欢迎语、状态文字、姓名、按钮、输入框、头像。
3. **同一时间只展开一个**：点胶囊或点 3D 小人只展开该 Agent 的气泡；再点同一 Agent / 点气泡头部 / 点「收起」/ 点舞台空白 / 按 `Esc` 收起；点气泡内正文、按钮、输入框不会误收起；`agent_message` 到达时折叠胶囊只做提示点/高亮，不自动展开、不把正文写入 DOM。
4. **只贴在各自 Agent 头顶**：删除旧的 `bestBubbleSlot` 全局避让、`layoutBubblesColumns` 两列堆叠、`of-bubble--folded` 收窄卡片逻辑；`getAgentAnchors()` 修正为立绘**头顶中心**（不是脚底/桌位/舞台中心）；折叠胶囊底边中心 = 头顶锚点，展开气泡底边 = 头顶锚点上方 9px，尾巴用 `--tail-x` 指向头部；只做最小水平夹取；锚点不可见/出舞台则隐藏气泡；限制 `max-height` 由气泡内部滚动。
5. **半透明磨砂玻璃**：折叠胶囊与展开卡片均为半透明（alpha 0.50 / 0.56，渐变 0.48–0.62）+ `backdrop-filter: blur(...) saturate(1.3)`（含 `-webkit-`），保留四家强调色变量与全部既有 class 契约；入场/展开只用 `opacity` + 独立 `translate`，不覆盖 JS 的 inline `transform: translate3d()`；`prefers-reduced-motion` 关闭全部动效。
6. **测试与截图**：`api-smoke` 12→**13**、`office e2e` 30 项全部重写后 **30 passed / 0 failed**、交接室回归 **23 passed / 0 failed**；浏览器 `pageerror` + 同源 console error = 0。

---

## 二、实现清单（逐条对应提示词）

### 0. 素材同步与基线（不覆盖 Muse）

| 项 | 结果 |
| --- | --- |
| 基线 | `git fetch` + `merge --ff-only origin/main` → `63c72ea`（含 `4f1504e` / `ed8e241` / `63c72ea`） |
| base64 来源 | `docs/office-agent-visuals/agents-png-b64/{doubao,workbuddy,muse-1,muse-2}.png.b64.txt`（Muse 最终版） |
| 解码落位 | `assets/office/agents/{doubao,workbuddy,muse-1,muse-2}.png`，脚本校验解码后字节与 base64 解码结果**完全一致**（`Buffer.equals` → true，e2e/api-smoke 均断言） |
| 规格 | 4 张全部 **1024×1024、8bit、colortype 6（RGBA）**；透明通道包围盒：顶部留白 9.2%、脚底留白 13.0%、人物占高 77.8%，水平中心 49.9%–51.2% |
| SHA-256 | doubao `77e359099984e8b8ae45b5231a84ee71a306676948e6225a51becd0c2ce0e042`（678,049 B）<br>workbuddy `6156c62e3341efaa1ddc1ecaceb73cf3ce113720dcf5c4a160aba2d31a378ab2`（660,872 B）<br>muse-1 `85afc5c9794edea2fd42de4f2e0bfbbe13e79c0aec423a0cc03e18dd34b235a6`（554,302 B）<br>muse-2 `87d1ad91b8286ee38edb6bd5e7dc1152ff69c896f6d26c7698594b46b2f9e2bb`（555,872 B） |
| 未覆盖 Muse | `office-agent-theme.css` 保留远端强调色变量与 class 契约（`--of-agent`：豆包 `#9a7bff` / WorkBuddy `#5aa7ff` / Muse-1 `#e3cfa5` / Muse-2 `#3ee08f`）；`docs/office-agent-visual-spec.md`、`models-preview.html`、`preview.html` 未改；`office-agent-models.js` 未接入（原因见第七节） |

### 1. 一个 Agent 只有一个对话框，默认折叠

| 需求 | 实现位置 | 说明 |
| --- | --- | --- |
| 只渲染 4 个气泡 | `office.js`（`renderBubbles` / `BUBBLE_ORDER`） | `#ofBubbles` 内恒为 4 个 `<section class="of-bubble of-bubble--{id}">`；删除旧的「聚焦一个、其余折成头部 + 按钮」逻辑 |
| 首次加载全部折叠 | `office.js`（`S.bubbleOpen = ""` 默认值 + `bubbleCollapsedHTML`） | 折叠态只渲染 `<button class="of-bubble-cap" data-of="bubble-toggle" data-agent aria-expanded="false" aria-label="<名字> · <职位>，点击展开对话">` + 强调色圆点 + `.of-bubble-cap-role` 文本 |
| 胶囊只显示职位/功能 | `BUBBLE_META[id].role` | 豆包 `总控 / 任务教练`；WorkBuddy `系统与数据 / 收益测算`；Muse-1 `执行员 / 取证`；Muse-2 `监控 / 质检 / 播报`。折叠态 DOM 不含头像、欢迎语、状态文字、按钮组、输入框、尾巴（e2e 逐项断言） |
| 折叠态 `data-state` | `bubbleCollapsedHTML` | 折叠根节点 `data-open="false" data-state="collapsed" data-ping="false"`；展开后才写真实 `welcome / message / guiding / success / blocked / offline` 并套用对应状态样式 |
| 折叠胶囊 `aria` | 同上 | `button` + `aria-expanded="false"` + `aria-label="豆包 · 总控 / 任务教练，点击展开对话"`；有新消息时追加「（有新消息）」 |

### 2. 点击展开 / 收起，同一时间只展开一个

| 需求 | 实现位置 | 说明 |
| --- | --- | --- |
| 点胶囊展开自己 | `bubbleToggle` / `bubbleOpenAgent` | 设置 `S.bubbleOpen = id`、清除该 Agent 提示点，重渲染；其余 3 个仍为折叠胶囊（`data-open="false"`，不渲染正文） |
| 点 3D 小人展开气泡，不弹抽屉 | `office3d/main.js`（`api.onSelect(pk || null)`）+ `office.js` `on3dSelect` | `pick.kind === "agent"` 只调用 `bubbleToggle(pick.id)`，不再 `openProject`；e2e 断言点 3D 豆包 / WorkBuddy 后 `#ofDrawer.hidden === true`。完整面板入口保留在气泡按钮「打开完整面板 / 打开收益与提醒 / 打开步骤与证据」与左侧项目队列 |
| 再次点同一 Agent 收起 | `bubbleToggle` | 展开状态再点同一 3D 小人 → 收起为胶囊（e2e 覆盖） |
| 点头部 / 「收起」按钮 | `bubbleExpandedHTML` | `.of-bubble-head` 带 `data-of="bubble-collapse"`；头部内另有 `button.of-bubble-fold` 文案「收起」；点击后 `bubbleClose()` |
| 点舞台空白 | `office3d/main.js` + `on3dSelect(null)`；降级模式由 `.of-stage` 点击兜底 | 3D 画布空点击（未拖动）→ `onSelect(null)` → 若 `S.bubbleOpen` 则收起；降级模式（无画布）点非气泡区域同样收起 |
| 按 `Esc` | `bind()` keydown | 有展开气泡时先收起气泡（不再顺带关抽屉）；无气泡时维持原有关闭抽屉逻辑 |
| 点正文 / 按钮 / 输入框不误收起 | 事件委托按 `data-of` 判定 | 只有 `bubble-toggle` / `bubble-collapse` 触发收起；`.of-bubble-text`、`.of-bubble-evidence`、`.of-bubble-btn` 等不会命中收起分支；e2e 验证点正文、点「我需要协助」后仍展开 |
| 展开后功能全部保留 | `bubbleExpandedHTML` + 原 `bubbleView` / `buildLocalView` / `bubbleAct` | 欢迎语（豆包「我是豆包教练，我可以协助你完成任务。」）、「我需要协助」、豆包逐步引导、步骤进度、证据输入、我做完了 / 卡住了 / 核验通过、收益与提醒、会客区、`agent_message` 实时消息全部保留，全部仍走真实记录与既有接口 |
| 实时消息到达时折叠胶囊提示 | `syncServerBubbles` + `bubbleCollapsedHTML` | 仅在签名变化且该 Agent 当前不是展开态时写入 `S.bubblePing[id]`；折叠胶囊加 `.of-bubble--ping` + `data-ping="true"`（圆点脉冲 + 边框高亮 + aria-label 追加「有新消息」）；**不自动展开、DOM 中不存在消息正文**（e2e 断言 `#ofBubbles.innerHTML` 不含推送文本、不含「实时消息 / 离线 · 上次消息」）；展开时清除提示并标记已读（`S.bubbleSeen`） |
| 展开后服务端消息覆盖 | `bubbleView` + `syncServerBubbles`（逻辑保留） | 服务端 `bubble.text` 非空 → 覆盖默认欢迎语；在线标「实时消息」，离线标「离线 · 上次消息」且 `data-state="offline"`；服务端签名变化清掉对应 `bubbleLocal` |

### 3. 位置：只贴在各自 Agent 头上

| 需求 | 实现位置 | 说明 |
| --- | --- | --- |
| 彻底移除全局避让 | `office.js` | 删除 `bubblesOverlap` / `bubbleOverlapArea` / `bestBubbleSlot` / `layoutBubblesColumns` / `S.bubbleFocus` / `.of-bubble--folded` 全部相关代码与样式 |
| 锚点 = 头顶中心 | `office3d/main.js` `getAgentAnchors` | 世界坐标取 `(avatar.position.x, AGENT_ANCHOR_Y, avatar.position.z)`，`AGENT_ANCHOR_Y = SPRITE_BASE_Y + SPRITE_SCALE * (0.5 - 0.092) ≈ 1.979952`（新图头顶高度，非脚底 / 桌位 / 舞台中心）；返回 `{ x, y, visible, headY }`（相对画布 CSS px）；`visible` 同时要求 NDC 在视锥内且投影点位于舞台内 |
| 新图精灵尺度 | `office3d/main.js` | `SPRITE_SCALE = 2.544`、`SPRITE_BASE_Y = 0.942`（按新图 77.8% 人物、上留白 9.2%、脚底留白 13.0% 重算：人物高≈1.98，脚底 y≈0）；`office3d.js` 已重新构建（568 KB） |
| 折叠胶囊定位 | `layoutBubbles` | `x = clamp(a.x - w/2, padX, W - w - padX)`（padX：宽舞台 6px / 窄舞台 8px）；`y = a.y - h` → **底边中心对准头顶锚点**；不参与任何其他气泡避让 |
| 展开气泡定位 | `layoutBubbles` | `bottom = a.y - 9`（8–10px 间距）；`avail = floor(bottom - padTop - 2)`；在 `.of-bubble-scroll` 上设 `max-height = avail`（内容多时**气泡内部滚动**，外框 `overflow: visible` 保留尾巴）；`x` 最小水平夹取；`--tail-x = clamp(a.x - x, 14, w - 14)` 让尾巴始终对准头部中心 |
| 尾巴单独在外层 | `bubbleExpandedHTML` + CSS | 新增内部滚动容器 `.of-bubble-scroll`；尾巴 `.of-bubble-tail` 为气泡直接子元素（不在滚动容器内，避免被 `overflow:auto` 裁剪）；`left: var(--tail-x, 50%)` |
| 锚点不可见 / 被遮挡 | `layoutBubbles` | 锚点不存在、`visible === false`、非有限值或超出舞台（`x<0/x>W/y<0/y>H`）→ 加 `.of-bubble-hidden`（`opacity:0; visibility:hidden`），**不挪到屏幕底部**；恢复可见后回到原位 |
| 任何视口不重叠 | 见第五节测试 | 初始 4 个折叠胶囊在 1440×900 / 1024×768 / 393×852 均两两零重叠；同一时间最多 1 个展开气泡（因此不存在两个展开气泡重叠）；展开气泡与舞台边界无裁切；无横向滚动 |
| 窄屏同一模型 | `office.css` / `office-agent-theme.css` | 删除两列堆叠逻辑；≤760px 展开卡片宽 `min(280px, 100vw - 24px)`（393px 下实测 280px）；≤520px 折叠胶囊 38.5px 窄标签（见第七节边界）；展开气泡高度仍按锚点上方空间限制 |
| 平台边界 | `office.html` | 提示文案改为「点击工位上的 Agent 展开对话；点击审核台包裹或访客打开会客区」 |

### 4. 视觉：半透明磨砂玻璃

| 项 | 折叠胶囊 `.of-bubble--collapsed` | 展开气泡 `.of-bubble--open` |
| --- | --- | --- |
| 背景 | `background-color: rgba(12,18,36,.50)` + 渐变 `rgba(20,28,52,.58) → rgba(9,15,32,.46/.52)` | `background-color: rgba(12,18,36,.56)` + 渐变 `rgba(20,28,52,.62) → rgba(9,15,32,.48) → rgba(9,15,32,.58)` |
| 模糊 | `-webkit-backdrop-filter` / `backdrop-filter: blur(14px) saturate(1.3)` | `-webkit-backdrop-filter` / `backdrop-filter: blur(16px) saturate(1.3)` |
| 边框 / 阴影 | 1px `rgba(var(--of-agent-rgb), .48)` + 淡光晕 + 内高光 | 1px `rgba(var(--of-agent-rgb), .50)` + 外阴影 + 内高光；`border-radius:16px` |
| 强调色 | 保留 `--of-agent` / `--of-agent-rgb`：`#9a7bff` / `#5aa7ff` / `#e3cfa5` / `#3ee08f` | 同左；尾巴边框与背景使用同色系半透明 |
| 正文 / 按钮对比度 | 胶囊文字 `rgba(233,238,251,.96)`、10px 700、`height:15px` 小胶囊 | 保留皮肤既有正文 / 按钮 / 徽标 / 状态样式；展开卡片背景变半透明后文字仍为亮色 |
| 入场 / 展开动效 | `of-cap-in 150ms ease-out both`（`opacity` + `translate: 0 4px→0`） | `of-bubble-in 170ms ease-out both`（`opacity` + `translate: 0 6px→0`）；未使用 `transform`，不覆盖 JS inline `transform: translate3d()` |
| reduced-motion | 关闭 | 关闭（含脉冲提示点与 blocked 脉冲） |
| 兼容 | 皮肤既有 `.of-bubble` 基础规则改为玻璃底色 + 16px 模糊；追加新段「折叠胶囊 + 单气泡展开」；`docs/office-agent-visuals/preview.html` 4 个静态展开卡片仍正常显示玻璃效果，e2e 验证 4 张卡片渲染与 `backdrop-filter` |
| 溢出 | — | `.of-bubble-scroll` `overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin`；内容多时内部滚动，不撑破舞台 |
| 收起交互 | 整颗胶囊是 `<button>` | 头部可点（`cursor:pointer`）+「收起」小按钮（`button.of-bubble-fold`，`aria-label="收起豆包对话"`）；头部 / 按钮均有 `data-of="bubble-collapse"` |

---

## 三、改动文件清单

**修改**
- `office.html`：`office.css` / `office-agent-theme.css` / `office3d.js` / `office.js` 版本号统一更新为 `?v=20270106b`；舞台提示文案更新（无结构变化）。
- `office.js`：气泡状态机重写（`S.bubbleOpen / bubblePing / bubbleSeen / bubbleOpenedAt / bubbleScroll`）；折叠胶囊与展开卡片渲染；单展开与所有收起入口；`layoutBubbles` 重写为纯锚点定位 + `--tail-x`；`syncServerBubbles` 增加折叠提示逻辑；`on3dSelect` 点 Agent 改展开气泡、空点击收起气泡；`Esc` 先收气泡；`renderBubbles` 保留 `.of-bubble-scroll` 滚动位置；`bubbleAssist` 兼容直接调用；测试钩子新增 `bubbleToggle / bubbleOpenAgent / bubbleClose`。
- `office.css`：气泡基础段按新 DOM 重写（`.of-bubble--collapsed` 胶囊、`.of-bubble--open` 外框、`.of-bubble-scroll` 内部滚动、`.of-bubble-fold`、尾巴 `left: var(--tail-x)`、降级模式卡片流式排布、手机紧凑排版与 38.5px 窄标签）；删除旧的 `of-bubble--folded` / 两列宽度类样式。
- `office-agent-theme.css`：主 `.of-bubble` 底色改为半透明玻璃 + `blur(16px) saturate(1.3)`；尾巴 `left` 改 `var(--tail-x,50%)` 且底色半透明；追加「折叠胶囊 + 单气泡展开（WorkBuddy 追加段）」：胶囊玻璃、`.of-bubble-cap`、提示点脉冲、展开玻璃、`.of-bubble-scroll`、`of-bubble-fold`、窄屏 280px 宽度、reduced-motion。强调色变量和既有 class 契约未改。
- `office3d/main.js`：`SPRITE_SCALE=2.544`、`SPRITE_BASE_Y=0.942`、`AGENT_ANCHOR_Y≈1.979952`；`getAgentAnchors()` 返回 `visible` 加入 NDC 范围判定与 `headY`；3D 画布空点击也回调 `api.onSelect(pk || null)`（用于点空白收起气泡）。
- `office3d.js`：`node office3d/build.mjs` 重新构建产物（568 KB）。
- `scripts/office/e2e.mjs`：气泡段（原 15 项）全部替换为新的 15 项（初始折叠 / 单展开切换 / 3D 点击 / 引导全流程 / 卡住 / 真实数据应答 / 实时消息 / 三视口定位 / 磨砂玻璃 / 降级 / 手机 / 形象替换 / 文档与静态资源等），总项数保持 30。
- `scripts/office/api-smoke.mjs`：新增 1 项静态资源校验（资源版本 `20270106b`、主题含折叠胶囊/玻璃/`--tail-x`、4 张 PNG 与最新 base64 字节一致且 1024×1024 RGBA），总项数 13。
- `scripts/office/last-e2e-result.json`：最终 30/30 结果。
- `docs/office-bubble-report.md`：本文件（按本轮重写）。
- `docs/office-test/*.png`：e2e 重跑时自动更新的既有办公室截图（现为折叠胶囊/单展开新界面）。

**素材更新**
- `assets/office/agents/doubao.png`（678,049 B）
- `assets/office/agents/workbuddy.png`（660,872 B）
- `assets/office/agents/muse-1.png`（554,302 B）
- `assets/office/agents/muse-2.png`（555,872 B）
  （均来自 `docs/office-agent-visuals/agents-png-b64/*.png.b64.txt` 最新版解码，SHA-256 见第二节）

**新增截图**
- `docs/office-bubble-test/` 23 张（清单见第六节；每轮 e2e 先清空该目录再生成）

**未改动（按要求）**
- Supabase 迁移文件、`functions/api/*` 所有接口与 `agent_message` 契约、`project-handoff-*`、`app.js / projects.js / auth-gate.js / sw.js`、`office3d/avatar.js / world.js / data.js`、`office-agent-models.js`、`docs/office-agent-visual-spec.md`、`docs/office-agent-visuals/preview.html` 与 `models-preview.html`、`docs/office-agent-bubble-api.md`、`docs/office-data-contract.md`、`docs/project-handoff-*`、`docs/office-test-report.md`（均未改）。

---

## 四、构建与部署

1. **无需数据库迁移、无需新增环境变量**：本轮只改前端静态文件、4 张 PNG 与 3D 锚点/精灵尺度；`/api/*` 无变更。
2. **已有 3D 源码变更已构建**：`office3d.js` 已随本次提交更新；如后续修改 `office3d/` 源码，在仓库根执行：
   ```bash
   cd actnow
   node office3d/build.mjs     # 需要本地可解析 three / esbuild（仅构建用，不影响 Pages）
   ```
3. **静态资源版本**：`office.html` 已把 `office.css` / `office-agent-theme.css` / `office3d.js` / `office.js` 统一为 `?v=20270106b`；`sw.js` 未改（上游 v11 为网络优先）。
4. **部署方式**：推送 `main` → Cloudflare Pages 自动构建即可；4 张 PNG 随提交入库到 `assets/office/agents/`，`_headers`/缓存无需变更。
5. **上线冒烟**：打开 `/office.html`（强刷一次确保拿到 `?v=20270106b`）→ 应看到 4 个职位胶囊贴在各自 Agent 头顶（初始全折叠、无欢迎语）→ 点豆包胶囊或 3D 豆包小人展开 → 点「我需要协助」走一步（看气泡内部滚动/按钮真实写回）→ 点头部/收起/Esc/舞台空白收起 → 点 WorkBuddy 胶囊切换 → `curl` 推一条 `agent_message` 后刷新看折叠胶囊提示点，展开看「实时消息」→ 手机 393px 看 4 个窄胶囊与展开卡片。

---

## 五、实际测试结果（全部实际运行）

环境说明同上一轮：本机没有真实 Supabase / Cloudflare 凭据，采用**真实 Pages Functions 代码 + 真实 Postgres 引擎 PGlite + 协议兼容 Supabase 模拟器 + 无头 Chrome（SwiftShader WebGL）**；本页功能不涉及模型调用，无需模型桩。

| 命令 | 结果 |
| --- | --- |
| `node scripts/office/api-smoke.mjs` | **13 passed, 0 failed**（原 12 + 新增静态资源/PNG 校验 1） |
| `node scripts/office/e2e.mjs` | **30 passed, 0 failed**（原非气泡 15 项 + 气泡段重写 15 项） |
| `node scripts/handoff/e2e.mjs`（交接室回归） | **23 passed, 0 failed** |
| 浏览器控制台 | 所有办公室页面（桌面 + 手机 + 降级 + 缺图 + 预览页）`pageerror` / 同源 `console.error` = **0** |

### 气泡段 15 项逐条（PASS + 实际现象）

1. **初始 4 个全部折叠**：4 个 `.of-bubble--collapsed[data-open="false"][data-state="collapsed"]`，每个只有 1 个 `button.of-bubble-cap[aria-expanded="false"]` 与职位文本（`总控 / 任务教练`、`系统与数据 / 收益测算`、`执行员 / 取证`、`监控 / 质检 / 播报`）；DOM 内无 `.of-bubble-text / .of-bubble-actions / .of-bubble-avatar / .of-bubble-evidence / .of-bubble-tail`，无任何欢迎语；`getAgentAnchors()` 返回 4 个可见锚点（`headY≈1.98`）；胶囊底边=各自锚点、水平居中、pairwise 无重叠；有/无横向滚动检查通过。
2. **单展开切换与所有收起入口**：点豆包胶囊 → 只豆包展开（`width=264`，底边 = 头顶上方 9px，尾巴中心 x=290.6 → 与锚点 289.73 对齐；其余 3 个折叠胶囊仅职位文本、无正文）→ 点正文不变 → 点 WorkBuddy 胶囊 → 豆包自动收起、只 WorkBuddy 展开（欢迎语 + 我需要协助）→ 点「我需要协助」显示真实收益（`已投入：$0 / 已实现现金：— / 预计现金收益：不可估值（未发币、无公开价格）/ 提醒 N 条`，按钮「打开收益与提醒 / 我需要协助」）且不收起 → 点头部名称收起 → 「收起」按钮收起 → `Esc` 收起 → 点舞台空白收起，每次均为 4 个折叠胶囊。
3. **点 3D 小人**：按锚点下方 28px 点击 3D 豆包 → 只展开豆包、`#ofDrawer.hidden=true`；再点同一小人 → 收起；点 3D WorkBuddy → 只展开 WorkBuddy、抽屉仍 hidden；再点 → 收起。
4. **豆包逐步引导全流程**：点「我需要协助」→ `data-state="guiding"`，`气泡引导测试项目 · 第 1/3 步`、徽标 `第 1/3 步`、进度 33%、`做什么：打开官网并连接钱包`、`需要交什么证据：…`、证据输入框、按钮「我做完了 / 卡住了 / 打开完整面板」（初始无「核验通过」）；`overflowY=auto` 且 `scrollHeight(342) > clientHeight(229)`（内部滚动）。无证据点「我做完了」→ `s1=self_reported`、`progressLogs+1（待补证据）`、提示「已记为自报完成待补证据」并出现「核验通过」；`javascript:alert(1)` 被拒且记录不变；填 `https://example.com/proof/bubble-s1.png` → `s1=verify_pending`、记录 `evidenceUrl`、日志 2 条；点「核验通过」→ `s1=done / verifiedBy=owner / currentStepId=s2 / 日志 3 条`，气泡自动变 `第 2/3 步 · 完成一次签到并截图`（证据要求变为「需要（填 http/https 链接…）」）；**刷新后默认全部折叠**，重新展开并协助仍为第 2/3 步（服务端状态保持）。
5. **卡住了**：点「卡住了」→ `s2=blocked + assignee=muse-1`、`stuck` 日志、KPI 阻塞=1、顶部阻塞事件；豆包气泡 `data-state="blocked"`、提示「已记录卡点，已指派 Muse-1 接手排查」、详情含 `卡住 · 已指派 Muse-1`；点 Muse-1 胶囊 → 豆包自动收起、Muse-1 展开且 `收到指派 / 第 2 步「完成一次签到并截图」/ 已指派给 Muse-1 / 在气泡里点了卡住了 / 尚未完成排查`；不含「已完成排查/已修复/已解决」；状态标与真实心跳一致（本次为「在线 · 工作中」，因前置用例已心跳过 Muse-1）。
6. **真实数据应答**：WorkBuddy（见第 2 条）无非零金额、不可估值原因明确、按钮齐全；Muse-2 五项统计与页面 KPI 逐项一致（待你确认 0 / 待审核反馈 0 / 阻塞项 1 / 即将到期 1 / 未读提醒 N），按钮为查看待办提醒或打开会客区；点按钮均保持展开。
7. **`agent_message` 实时接入与折叠提示**：心跳 workbuddy（working）+ 推送 `WorkBuddy 实时播报：真实数据已核对，预计现金收益按「不可估值」口径展示。`（带 CTA `打开收益与提醒 / desk`）；推送 muse-2 离线历史消息（不心跳）。点刷新后：4 个气泡仍全部折叠（`bubbleOpen === ""`）；`#ofBubbles.innerHTML` **不含两条消息正文**、不含「实时消息 / 离线 · 上次消息」；workbuddy 与 muse-2 胶囊带 `.of-bubble--ping` + `data-ping="true"`，`aria-label` 变为 `…，点击展开对话（有新消息）`，可见文本仍只有职位；另两个无提示点。展开 workbuddy（有提示点）→ 正文变为推送内容、`data-state="message"`、状态标「实时消息」、按钮「打开收益与提醒（data-cta=desk）/ 我需要协助」、提示点清除；点 CTA 打开真实项目作战桌抽屉，关闭抽屉正常。展开 muse-2 → 正文为离线历史消息、`data-state="offline"`、状态标「离线 · 上次消息」、提示点清除、未伪装在线。
8. **三视口定位（1440×900 / 1024×768 / 393×852）**：每个视口独立新开页面：
   - 初始：4 个折叠胶囊全部 `data-open=false`、`pairOverlaps=[]`、`collapsedOverlaps=[]`、`outOfStage=[]`、`scrollW<=innerW`；
   - 展开豆包：只有豆包展开，宽度 1440/1024 = **264px**、393 = **280px**；底边均在头顶锚点上方（`anchorY-9`，误差 ≤1.5px）；尾巴中心与锚点 x 误差 ≤1.5px（实测 291/290、147/146、138/137）；`outOfStage=[]`；`overflowY=auto` 且 `scrollH>=clientH`；1440 与 1024 下豆包展开与其它气泡零重叠；三个视口均无横向滚动；
   - 关闭后展开 WorkBuddy：同样只展开 WorkBuddy、底边在头顶上方 9px、尾巴对准头部、不出舞台；1440/1024/393 截图见第六节。
9. **磨砂玻璃视觉**：折叠胶囊计算样式 `backgroundColor = rgba(12,18,36,0.5)`、`backdropFilter` 含 `blur(14px)` + `saturate(`、`borderTopWidth=1px`、`borderRadius=999px`（桌面）；展开豆包 `backgroundColor = rgba(12,18,36,0.56)`、`backgroundImage` 为低 alpha 渐变、`blur(16px)`、`borderRadius=16px`、`borderTopWidth=1px`、`boxShadow≠none`；四家 `--of-agent` = `#9a7bff / #5aa7ff / #e3cfa5 / #3ee08f`；解析 `office-agent-theme.css` 的 `@keyframes of-bubble-in`：只含 `translate:` 与 `opacity`，不含 `transform:`；`emulateMedia({ reducedMotion:'reduce' })` 后展开气泡 `animationName === 'none'`；恢复后 `transform` 仍为 JS inline `translate3d(...)`；`docs/office-agent-visuals/preview.html` 静态预览 4 个卡片宽 >200px、`backdropFilter` 含 `blur(16px)`。
10. **WebGL 降级（`?nogl=1`）**：`of-bubbles--fallback` 生效；初始 4 个职位胶囊流式横排、互不重叠；点豆包胶囊 → 展开完整卡片（显示第 2/3 步、已有阻塞的 Muse-1 指派状态），「我做完了 / 卡住了 / 打开完整面板」按钮均可见，`scrollH(<=clientH+1)`（完整展开、无需内部滚动），无横向滚动；点降级提示区空白 → 收起为 4 个胶囊。
11. **393px 手机端**：初始 4 个 `38.5px` 窄标签胶囊，pairwise 无重叠、底边贴各自锚点、页面 `scrollWidth=393`；点豆包展开 → 宽 **280px**、位于舞台内（top 4 / bottom 101 ≤ 375）、页面无横向滚动；点「我需要协助」→ guiding 第 2/3 步（紧凑排版，按钮齐全且可点 → 点「我做完了」真实写回 `s2=self_reported` 且 `assignee=''`，操作后 `scrollWidth=393`）；点「收起」回到折叠。
12. **Agent 形象替换**：真实最终 PNG 环境：`getSpriteInfo()` 4 个全 `sprite`、4 个锚点可见、`img.of-bubble-avatar` 与在岗列表头像 `naturalWidth=1024`、`of-bubble--doubao` 不带 `of-bubble-noimg`；缺图环境（路由拦截 `/assets/office/agents/*.png` → 404）：4 个 `fallback`（程序 3D 小人）、打开豆包后 `of-bubble--doubao` 带 `of-bubble-noimg` 且 `.of-bubble-fallback` 显示「豆」字（`display:flex`）、在岗列表破图 `display:none`、4 个气泡仍存在。
13. **气泡文档与静态资源**：`docs/office-agent-bubble-api.md` 含 `agent_message / AGENT_TASK_TOKEN / heartbeat / curl / bubble_text / bubble_cta` 与四个 Agent 示例；`docs/office-data-contract.md` 含 `bubble / agent_message / office_bubble`；`office.html` 四个资源版本号均为 `20270106b`；4 张 PNG 与最新 base64 解码字节一致且 1024×1024 8bit RGBA。
14. **数据契约与文档可访问**（既有回归项）：`docs/office-data-contract.md` 可经站点访问，含 `office_agents / office_events / stepsTrack / progressLogs / earnings / unvaluable / dedupe_key / heartbeat / /api/office/state`。
15. **浏览器控制台**：`pageerror` 与同源 console error = 0。

### api-smoke 13 项

原有 12 项全部保持 PASS（state 真实派生 / 事件去重 / 教练卡住与做完了 / 让 Muse 代做 / 角色分派 / 心跳鉴权 / 事件已读 / 越权隔离 / agent_message 校验与落库 / 未配置 `AGENT_TASK_TOKEN` 403 等）；新增第 13 项：`office.html` 4 个资源版本 `20270106b`；主题含 `.of-bubble--collapsed`、`backdrop-filter:blur(16px) saturate(1.3)`、`backdrop-filter:blur(14px) saturate(1.3)`、`left:var(--tail-x,50%)`；4 张 PNG 与最新 base64 解码一致且 1024×1024 RGBA；本地站点 `/office.html` 返回 200 且带新版本号。

### 交接室回归 23 项

全部保持 PASS（注册登录/邮箱验证、项目记录与云备份、发布交接包、游客/Agent 提问、待确认回复、总结、反馈审核、撤销过期、限流、393px、控制台 0 报错）；本轮未改动交接室源码与数据。

---

## 六、截图清单（`docs/office-bubble-test/`，23 张）

| 文件 | 内容 |
| --- | --- |
| `01-desktop-collapsed.png` | 1440×900 初始：4 个职位胶囊贴在各自头顶，无欢迎语/按钮 |
| `02-desktop-doubao-open.png` | 点豆包胶囊展开：磨砂玻璃卡片、尾巴指向豆包头顶、其余 3 个折叠 |
| `03-desktop-workbuddy-open.png` | 切换到 WorkBuddy 展开（豆包自动收起） |
| `04-desktop-guiding-step1.png` | 豆包引导第 1/3 步（做什么 / 证据要求 / 输入框 / 按钮，内部滚动） |
| `05-desktop-guiding-step2.png` | 核验通过后自动推进第 2/3 步 |
| `06-desktop-muse1-assigned.png` | 点「卡住了」后展开 Muse-1：收到指派、尚未完成排查 |
| `07-desktop-workbuddy-reply.png` | WorkBuddy 收益与提醒（不可估值、不编数字） |
| `08-desktop-muse2-reply.png` | Muse-2 五项统计与 KPI 一致 |
| `09-desktop-realtime-ping.png` | `agent_message` 到达后：折叠胶囊提示点/高亮（不展开、不泄露正文） |
| `10-desktop-realtime-message.png` | 展开 WorkBuddy：实时消息 + 白名单 CTA |
| `11-mobile-collapsed.png` | 393×852 初始：4 个 38.5px 窄标签胶囊互不重叠 |
| `12-mobile-doubao-open.png` | 393px 点豆包：280px 玻璃卡片贴头顶，内部滚动 |
| `13-mobile-guiding.png` | 393px 豆包引导（紧凑排版，第 2/3 步） |
| `14-mobile-workbuddy-open.png` | 393px WorkBuddy 展开（尾巴指向头部） |
| `15-desktop-1024-collapsed.png` | 1024×768 初始折叠胶囊 |
| `16-desktop-1024-open.png` | 1024×768 豆包展开（尾巴对准锚点） |
| `17-desktop-1024-workbuddy-open.png` | 1024×768 WorkBuddy 展开（实时消息状态） |
| `18-fallback-cards.png` | `?nogl=1` 降级：流式卡片 + 完整引导内容 |
| `19-agent-sprites.png` | 最新 4 张 PNG 解码后：3D 站立 Sprite + 气泡头像 1024px |
| `20-missing-assets-fallback.png` | 缺图（404）回退：程序 3D 小人 + 首字圆形占位 |
| `21-preview-glass.png` | `docs/office-agent-visuals/preview.html` 静态预览仍为磨砂玻璃卡片 |
| `22-3d-click-doubao.png` | 点 3D 豆包小人：只展开豆包气泡、右侧抽屉保持关闭 |
| `23-mobile-after-done.png` | 393px 点「我做完了」真实写回后（仍无横向滚动） |

---

## 七、遗留问题与需要你本人确认的边界

1. **手机 393px 的折叠胶囊（已由主管优化为单行两字职位缩写）**：四个 Agent 的头部锚点在 393px 下横坐标只有 `81.9 / 137.5 / 176.4 / 219.6`（相邻差 39–44px），完整职位文本单行宽 70–100px 会重叠。现手机端固定 38.5px 宽，视觉显示单行两字缩写：豆包「总控」、WorkBuddy「数据」、Muse-1「执行」、Muse-2「监控」；完整职位仍保留在 `aria-label`、按钮 `innerText` 与桌面端胶囊中。桌面端仍为完整单行职位小胶囊。
2. **展开气泡可能盖住相邻折叠胶囊（不是两个展开气泡重叠）**：同一时间只有一个展开气泡；但因为每个气泡都必须留在自己头顶、不能避让，1440 下 WorkBuddy 展开会盖住豆包胶囊，1024 下同理，393 下展开卡片（280px 宽）会盖住其余 3 个胶囊（其下方仍露出部分）。这是「只贴各自头顶 + 展开向上生长」的必然几何结果；被盖住的胶囊在气泡半透明玻璃后面。如果你希望「展开时把会被盖住的胶囊隐藏（不可见也不可点）」或「点胶囊时改为从下方弹出」，请确认。
3. **展开气泡内部滚动**：1440 下豆包头顶距舞台上沿约 247px，展开卡片可用高度约 229px；引导态完整内容约 342px，所以步骤详情/按钮在 `.of-bubble-scroll` 内滚动（初始能看到标题、步骤块、做什么/证据要求的前几行，按钮需在气泡内下滚，或直接滚动到「打开完整面板」）。手机端更紧：锚点距舞台顶约 110px，展开卡片约 91–97px 高（欢迎态刚好完整，引导态需内部滚动）。没有做「按钮吸附底部」，因为吸附会盖住「做什么 / 需要什么证据」的正文；如果你更希望按钮常驻底部，可以改。
4. **锚点取「立绘头顶中心」后，3D 名字标签被胶囊/尾巴部分遮挡**：`getAgentAnchors()` 现在返回 `headY≈1.98`（不是之前的 2.52 标签上方）；3D 名字标签（`豆包 · 离线`）在名字/状态里已有对应信息，胶囊直接压在头顶，透过滤镜可隐约看到。若希望保留名字标签完整可见，可以把锚点抬到标签上方（改 `AGENT_ANCHOR_Y` 一个常量），但那样气泡就不再严格贴头顶。
5. **贴舞台左右边的胶囊/卡片做了最小水平夹取**：1024 下 Muse-2 锚点在舞台 x≈40.7，单行胶囊宽约 108px，居中会伸出舞台左边界，因此左对齐到 8px、中心比头部偏右约 21px（尾巴/底部仍覆盖其头顶）；393 下豆包展开卡片宽 280px 居中会超出左边，同样夹取到 x=8（尾巴用 `--tail-x` 精确指向锚点 x=137.45）。e2e 对这种贴边情况按「最小水平夹取」判定。
6. **Muse 的 `office-agent-models.js`（提交 `4f1504e`）本次未接入**：提示词要求「只改气泡相关文件…不要重构 3D 场景」，所以 3D 仍使用 4 张新 PNG 的透明 Sprite（已按新图 77.8% 占比重算 `SPRITE_SCALE=2.544 / SPRITE_BASE_Y=0.942`），程序化 3D 模型文件留在仓库中但未被 `office.html` 加载。若要把 3D 小人替换成 `office-agent-models.js` 的模型，属于另一项 3D 场景改造，请确认后单独做（需同步调整锚点高度与点击热区）。
7. **DOM/契约变更（供 Muse 与后续维护知悉）**：展开态现在多了内部滚动容器 `.of-bubble-scroll`（原头像/头部/正文/步骤/输入框/按钮仍是它的直接子元素，既有主题选择器全部兼容）；折叠态是 `.of-bubble--collapsed > button.of-bubble-cap`；`data-state="collapsed"` 仅用于折叠态；旧的 `.of-bubble--folded`、`.of-bubble--compact`（皮肤里仍保留但未使用）、`bestBubbleSlot` 等已不再使用；`bubbleView()` 仍返回 `welcome/message/guiding/success/blocked/offline`。
8. **`getAgentAnchors()` 的 `visible` 不含遮挡射线检测**：目前只判断「在相机视锥内 + 投影点在舞台内」，不做「被桌子/其他人挡住」的屏幕遮挡测试；当镜头转到角色被场景物件遮住时，气泡可能仍显示在对应位置。提示词说「被遮挡则隐藏」，若需要严格遮挡判定，需要加射线检测（会有性能成本），请确认是否要做。
9. **仅手动刷新**：实时消息仍需点右上「刷新」或操作后自动刷新一次后才会体现在胶囊提示点上，没有开 30 秒轮询（沿用上一轮选择）。
10. **测试环境**：本机无真实 Supabase / Cloudflare 凭据，验证用的是本地等价运行时（真实 Functions 代码 + PGlite + 无头 Chrome）；真实 Cloudflare 构建、真实手机浏览器（Safari `backdrop-filter` 前缀 / 字体宽度差异）、真实 CDN 缓存需要上线后按第四节冒烟确认。特别是移动端窄标签在真实手机（不同字体渲染）可能换行行数略有差异，但宽度固定 38.5px、水平不重叠的性质不变。
11. **横向对比度**：展开卡片为半透明玻璃，在极亮的舞台背景（例如窗外亮色天空）上对比度会略低于纯深色卡片；当前截图与计算样式在 3 种视口均可读。如后续觉得对比不足，可把背景 alpha 提到 0.62 上限或加深文字阴影。
12. **旧截图**：`docs/office-test/` 下既有办公室截图会随 e2e 重跑自动替换为新的折叠胶囊界面；`docs/project-handoff-test/` 未纳入本次提交（已还原）。

---

## 八、主管验收与补充优化（2027-01-02）

- **Muse 抠图终检**：`63c72ea`，四张 1024×1024 RGBA、四角 alpha=0，main 的 `agents-png-b64/*.b64.txt` 解码与 `assets/office/agents/*.png` SHA-256 一致；主管在深色底合成核对，无白雾边/灰边。
- **WorkBuddy 气泡改造**：`5a576d4`，主管独立复跑 API 13/13、办公室 E2E 30/30、交接室 23/23；线上 `https://actnow-cwi.pages.dev/office` 已构建到新版本，静态资源与仓库提交逐字节一致，并实测点击胶囊单开、切换、收起正常。
- **主管补充优化（本次提交 `?v=20270106b`）**：把手机端折叠胶囊从竖排多行改为单行两字职位缩写（`短标签由 BUBBLE_META.short 提供，经 data-short-role + CSS ::after 显示`，不改变 `aria-label`/innerText 的完整职位与 E2E 契约），更新 `office.css`、`office-agent-theme.css`、`office.js`、`office.html`、E2E/API 版本断言与 5 张手机端截图；重新复跑 API 13/13、办公室 E2E 30/30 全绿。

