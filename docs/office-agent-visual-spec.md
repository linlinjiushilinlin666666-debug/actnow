# AI 协作办公室 · Agent 气泡与形象设计规范

> 交付范围：NPC 气泡皮肤 `office-agent-theme.css`、4 张 Agent 形象 PNG、本规范与独立预览。
> 气泡 DOM 结构与交互/接口由 WorkBuddy 负责；本文只约定视觉与文件映射。
> 访客统一称「羊毛同事」。

## 1. 文件清单与映射

| 文件 | 说明 |
|---|---|
| `office-agent-theme.css`（仓库根目录） | 气泡皮肤，在 `office.css` 之后引入：`<link rel="stylesheet" href="/office-agent-theme.css?v=20270105a">` |
| `assets/office/agents/doubao.png` | 豆包 · 总控 / 任务教练 |
| `assets/office/agents/workbuddy.png` | WorkBuddy · 系统 / 数据 |
| `assets/office/agents/muse-1.png` | Muse-1 · 执行 / 取证 |
| `assets/office/agents/muse-2.png` | Muse-2 · 监控 / 质检播报 |
| `docs/office-agent-visuals/preview.html` | 独立静态预览（不依赖接口），引用同一套 DOM class + 主题 CSS + 4 张形象图 |
| `docs/office-agent-visuals/preview-desktop.png` | 桌面预览截图 1440×900 |
| `docs/office-agent-visuals/preview-mobile.png` | 手机预览截图 393×852 |

替换形象时同名覆盖 PNG 即可，无需改 CSS/DOM；换图后把引入处的 `?v=` 版本号加一位防缓存混版。

> 入库说明：Muse 侧 GitHub 快照推送只支持 UTF-8 文本、二进制 PNG 推不上去，因此 4 张 PNG 的 base64 文本版放在 `docs/office-agent-visuals/agents-png-b64/<name>.png.b64.txt` 随文本文件一并入库。WorkBuddy/主管本地解码落位：
> `base64 -d docs/office-agent-visuals/agents-png-b64/doubao.png.b64.txt > assets/office/agents/doubao.png`（其余三张同理），解码后核对 1024×1024、RGBA，再随下一次提交把 PNG 本体入库；预览截图 PNG 同理在 Muse 本地交付。

## 2. 形象图规格

- 4 张均为 **1024×1024、RGBA 透明背景 PNG**，单张 ≤ 800KB（实测约 438–577KB）。
- 单个角色全身居中，人物高约占画面 **78%**，顶部留白约 9%、脚底约 13%（已统一缩放对齐，保证 4 张同高同基线）。
- 无文字、无水印、无边框、无场景背景、无额外角色、无地面大投影。
- 同一系列：Q 版 3 头身、3/4 正面全身、同一棚拍光、哑光软胶手办材质；缩到 48px 头像仍可按颜色与造型区分。形象按主管提供的参考图二创，目的仅为在办公室里区分 Agent，非商业宣传：
  - 豆包：紫青渐变侧马尾 + 白蓝紫科技装 + 怀抱圆脸小玩偶；
  - WorkBuddy（DeepSeek 模型）：深蓝长卷发 + 女仆头饰围裙 + 鲸鱼鳍耳饰与鲸鱼尾；
  - Muse-1（Meta）：奶白长卷发 + 羊驼耳朵 + 奶油卫衣长裙 + 蓝色无穷符号发夹 + 羊驼拖鞋；
  - Muse-2：与 Muse-1 同一 Meta 形象，右上加薄荷绿「2」号徽标标注二号。
- 视觉取舍：三张参考图本身为 AI 生成形象，本次按其造型二创成统一 Q 版手办风；豆包工牌上的小字为参考图原有元素保留。

## 3. 色板

| 用途 | 值 |
|---|---|
| 气泡底 | `linear-gradient(165deg, rgba(20,28,52,.94), rgba(9,15,32,.90) 55%, rgba(9,15,32,.93))` + `blur(14px) saturate(1.15)` |
| 主文字 | `#e9eefb`；正文 `rgba(233,238,251,.94)`；次级 `rgba(233,238,251,.62)` |
| 豆包强调色 `--of-agent` | `#9a7bff`（rgb 154,123,255） |
| WorkBuddy 强调色 | `#5aa7ff`（rgb 90,167,255） |
| Muse-1 强调色 | `#e3cfa5`（rgb 227,207,165） |
| Muse-2 强调色 | `#3ee08f`（rgb 62,224,143） |
| 成功 / 在线 | `#3ee08f`；危险 / 卡住 `#fb7185`；离线 `#8fa3c8` |
| 主按钮文字 | `#10131c`（压在四种强调色上对比度均 ≥ 4.5:1） |

每家 Agent 用 `.of-bubble--<agent>` 设置 `--of-agent` 与 `--of-agent-rgb`，边框、头像底托、步骤区、进度条、主按钮、小尾巴全部由这两个变量派生；新增 Agent 只需加一行变量定义。

## 4. 气泡结构与尺寸

DOM 骨架按约定 class（`#ofBubbles > .of-bubble > avatar/head/text/step/evidence/actions/tail`），CSS 不要求改结构。

- 容器 `#ofBubbles`：绝对定位铺满 3D 舞台，`pointer-events:none`；气泡自身 `pointer-events:auto`。
- 气泡：宽 264px，`max-width:min(280px, calc(100vw - 24px))`；内边距 12px；圆角 16px；1px 强调色 42% 边框；深色玻璃 + 柔和阴影 + 内高光。
- 内部网格：`48px 头像列 + 1fr 内容列`，列距 10px、行距 8px；正文/步骤/输入/按钮跨满两列。
- 头像：48×48px，圆角 14px，`object-fit:contain` 底部对齐，深色渐变底托 + 强调色描边。
- 头部：名称 13px 粗体；角色 11px 降透明；状态 11px 粗体带状态点（不只靠颜色，状态文字本身可读）。
- 正文：13px / 1.55 行高，最多 4 行截断；`guiding` 时放宽到 6 行。
- 小尾巴 `.of-bubble-tail`：13px 旋转方块，朝下指向小人，强调色描边，`pointer-events:none`。

## 5. 状态样式

| `data-state` | 视觉 |
|---|---|
| `welcome` | 默认欢迎态，强调色边框，主按钮「我需要协助」 |
| `guiding` | 边框升到 72% 不透明 + 强调色外发光；步骤区显示 `第 x/y 步` 徽标（强调色实心 + 深色字）、步骤标题、6px 进度条；证据输入框高 34px 深色内嵌 |
| `success` | 绿色边框与光晕，名称后加绿色 ✓，操作按钮降到 55% 透明弱化 |
| `blocked` | 玫红边框 + 1.8s 轻量阴影脉冲，状态点与文字转玫红；`prefers-reduced-motion` 时关脉冲 |
| `message` | 右上角「实时消息」小标（强调色实心胶囊，伪元素实现，不依赖额外文案） |
| `offline` | 整体降饱和（`saturate(.35)`）+ 虚线边框 + 灰色状态点，必须配「离线」文字，不伪装在线 |

辅助类 `.of-bubble--compact`：宽 196px、头像 38px，只露头部（正文/步骤/输入/按钮隐藏），供手机多气泡时折叠使用。

## 6. 按钮与输入

- 按钮最小高 32px（手机 ≥ 40px），圆角 10px，12.5px 粗体，两行内弹性排布（每钮 `flex:1 1 42%`）。
- `--primary`：强调色渐变实心 + 深色文字；`--danger`：暖红描边淡红底；`--ghost`：透明底细边框。
- hover 提亮，`:focus-visible` 显示 2px 强调色焦点圈，disabled 降到 45% 透明且不可点。
- 证据输入框聚焦时强调色边框 + 3px 光晕，占位符 42% 透明。

## 7. 动效

- 入场：`opacity 0→1` + `translate 0 6px→0 0`，190ms ease-out。**只用独立 `translate` 属性，不占用 `transform`**，避免覆盖 WorkBuddy 的 inline `translate3d` 定位。
- 进度条宽度过渡 320ms；按钮/输入框状态过渡 140ms。
- `blocked` 脉冲只动阴影，不动位置；无大幅弹跳与连续闪烁。
- `@media (prefers-reduced-motion: reduce)`：关闭入场、脉冲与全部过渡。

## 8. 响应式

- `≤760px`：气泡宽 `min(220px, calc(100vw - 20px))`，头像 42px，内边距 10px，圆角 14px；正文 12.5px（不小于 12px），按钮触控高 ≥ 40px，证据输入高 38px；保证不横向溢出。
- 桌面气泡宽 240–280px 区间内取 264px，避免遮住左侧队列/右侧抽屉主要按钮；具体坐标仍由 WorkBuddy 定位逻辑决定。

## 9. 约束与边界

- 纯 CSS，系统字体栈 `"Microsoft YaHei","PingFang SC",system-ui,sans-serif`；无外链字体/CDN/远程图片。
- 所有选择器限定在 `#ofBubbles` / `.of-bubbles` 作用域内，不覆盖 `.of-drawer`、`.of-kpis`、`.of-queue` 等既有组件。
- 不修改项目业务数据、不碰 Supabase、不改 `office.js` 接口逻辑；只交付样式、图片与预览。
- 预览页顶栏状态切换仅用于自查 `success/offline/message/welcome` 四态，正式页面不需要这段脚本。

## 10. 3D 建模（office-agent-models.js）

按上述形象做的程序化低多边形模型，Three.js 零件拼装、无外部贴图（Muse-2 的「2」徽标用 Canvas 生成）：

- 豆包：紫青渐变侧马尾（渐变发球链）+ 青色发圈 + 白蓝紫科技装 + 不对称裙摆飘带 + 怀抱圆脸小玩偶；
- WorkBuddy（DeepSeek）：深蓝长卷发 + 女仆头饰 + 白围裙（小鲸鱼）+ 鲸鱼鳍耳饰 + 身后鲸鱼尾（`userData.tail` 可摆动）；
- Muse-1（Meta）：奶白长卷发 + 羊驼耳朵 + 奶油卫衣长裙 + 绒球抽绳 + 无穷符号发夹/挂饰 + 羊驼拖鞋；
- Muse-2：同 Muse-1 + 薄荷绿「2」号徽标。

接入：`window.OfficeAgentModels.create(agentId, THREE)` 返回 Group，总高约 1.62 单位、脚底 y=0、面朝 +z，与现有办公室小人同尺度，可直接替换按 color/accessory 生成的通用小人；`userData.head/armL/armR/body/tail` 供待机动画驱动。独立预览 `docs/office-agent-visuals/models-preview.html`（拖动旋转、四模型同台），截图 `models-preview-desktop.png` / `models-preview-mobile.png`。
