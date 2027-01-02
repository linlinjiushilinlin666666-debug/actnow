# 办公室补全第 1 块（A）报告 · 3D 真模型正式接入

基线：`actnow` main `08828ea`；推送前远端已进第 2 块 `08d6fae`（实时刷新+任务闭环+豆包对话），已合并，资源版本统一为 `20270107b`（models 脚本同版本），合并后 api-smoke 23 passed, 0 failed。本块只做 A（真模型接入），不含气泡/移动端视觉优化（B 项另行推进）。

## 接入方式

- `office.html`：在 `office3d.js` 之前以 `defer` 加载 `/office-agent-models.js?v=20270107a`；本页资源版本统一升至 `20270107a`。
- `office3d/main.js`：四个 Agent（doubao / workbuddy / muse-1 / muse-2）优先 `window.OfficeAgentModels.create(agentId, THREE)` 建真模型，缩放 1.09（包围盒高约 1.82 → 头顶约 1.97，与原 PNG 立绘视觉高度一致），站在各自工位、面朝镜头/工位前方，Muse-2 保留绿色「2」徽标；隐藏程序小人身体与脚下光环，保留名称标签与点击热区。
- 待机动效：点头（head rotation）、摆臂（armL/armR）、WorkBuddy 鲸鱼尾摆动（tail）；不做 body 上下浮动，头顶锚点静止不抖。
- 点击：模型全部网格挂 `pick={kind:'agent', id}` 并加入 pickables，另保留原透明命中柱；点击后由 `office.js` 展开对应气泡。
- 回退：模块缺失或 `create()` 抛错 → 回退 PNG Sprite；PNG 也失败 → 保留程序小人；不黑屏。`?nogl=1` 降级模式不变。
- 软件渲染降载：探测到 SwiftShader/llvmpipe 时像素比 0.6、关阴影、限帧约 10fps，避免无 GPU 环境卡死。
- `office-agent-models.js`：球体/锥体分段数下调（28×22→20×15 等），降低网格面数，造型不变。
- 已运行 `node office3d/build.mjs` 重建 `office3d.js`（733 KB），源码与构建产物一并提交。

## 锚点与状态接口

- `Office3D.getAgentAnchors()`：投影真实模型头顶中心（`userData.head` 世界坐标 + 包围盒顶部偏移），返回 `{x, y, visible, headY}`；回退 Sprite/小人时用立绘头顶高。气泡底边仍贴头顶上方 9px（office.js 未改）。
- `Office3D.getSpriteInfo()`：真模型返回 `'model'`，回退如实返回 `'sprite'` / `'fallback'` / `'loading'`；新增别名 `getModelInfo()`。

## 锚点实测（docs/office-visual-v3/measurements.json）

| 视口 | 舞台 | doubao | workbuddy | muse-1 | muse-2 | headY |
|---|---|---|---|---|---|---|
| 1440×900 | 844×781 | (290, 246) | (377, 265) | (473, 290) | (167, 289) | 1.965–2.032 |
| 393×852 | 393×375 | (137, 110) | (176, 119) | (220, 130) | (82, 130) | 1.965–2.032 |

四 Agent `getSpriteInfo()` 均为 `model`，锚点全部 visible，两视口无横向滚动，控制台 0 报错。

## 截图（docs/office-visual-v3/）

- `01-1440-models.png`：1440 初始，四真模型在工位、折叠胶囊贴头顶。
- `02-1440-doubao-open.png`：1440 豆包气泡展开，尾巴指向模型头顶。
- `03-393-models.png`：393 真模型与折叠胶囊，无横向滚动。
- `measurements.json`：锚点/状态/滚动实测原始数据。

注：截图在无 GPU 的 SwiftShader 环境拍摄，画面略糊；真机硬件渲染更清晰。PNG 为二进制，快照推送通道只支持 UTF-8 文本，截图本体保留在本地 `docs/office-visual-v3/`，入库的是本报告与 `measurements.json`；需要截图入库时由主管/WorkBuddy 本地 git 推送补上。

## 测试

- `node scripts/office/api-smoke.mjs`：13 passed, 0 failed。
- `node scripts/office/e2e.mjs`：29 passed, 1 failed。3D 形象断言已更新并通过：真模型 `model`×4 + 头顶锚点；缺图仍 `model`；缺模型模块回退 `sprite`×4；双缺回退 `fallback`×4 不黑屏；版本号断言 20270107a。唯一失败为三视口定位中 1024 初始折叠胶囊 doubao/workbuddy 重叠——属 B 项（≤1100px 短胶囊）范围，本轮按拆分未做。
- `node scripts/handoff/e2e.mjs`：23 passed, 0 failed。
- e2e 适配：Chrome 路径可移植（CHROME_PATH/Windows/系统 chromium）、等待超时放宽、goto 改 domcontentloaded、气泡段前关闭前段 context 释放渲染资源；断言未删减。

## 遗留问题

- B 项（展开卡片遮挡胶囊隐藏、≤1100px 短胶囊、393 移动端取景下移与气泡压缩）本轮未做，按拆分另行推进；1024 胶囊重叠与 393 展开引导卡片偏矮均属此项。
- e2e 在无 GPU 环境运行较慢（SwiftShader 软件渲染），主管 Windows Chrome 硬件渲染下应显著更快。

## 第 1 块 B：气泡遮挡隐藏 + ≤1100 短胶囊 + 393 手机端（2027-01-02，基线 c4181fd 含 8bb9a37）

- 遮挡隐藏：`office.js` `layoutBubbles()` 记录各气泡矩形，展开卡片与折叠胶囊重叠 >4px 时给被盖住者加 `of-bubble--covered`（CSS `opacity:0; visibility:hidden; pointer-events:none`）；每次布局先清除全部 covered，收起/切换后恢复四胶囊。e2e 切换目标被盖住时改点 3D 小人。
- ≤1100px：折叠胶囊改两字职位缩写 35px、高度 12px，修 1024/980 重叠。
- 393 手机端（仅移动端）：相机 `overviewMobile`（pos [15.5,12.8,24.5] / target [0.3,4.5,0.6]，舞台宽高比 <1.15 时启用，桌面不变），四 Agent 头顶锚点 y=181/187/196/199px，头顶上方留约 180px；≤520px 气泡压缩，引导态隐藏与步骤重复正文、主按钮提前到证据输入/对话区之前。实测：初始展开「我需要协助」完整可见（y 61–89）；引导态步骤标题/做什么/需要什么证据/「我做完了」「卡住了」（y 142–170）一屏完整可见；360×800 锚点 y=170–187、无重叠、无横向滚动。
- 截图：`01-1440-initial.png`、`02-1440-doubao-open.png`、`03-1440-workbuddy-open.png`、`04-1024-doubao-open.png`、`05-980-check.png`、`06-393-collapsed.png`、`07-393-doubao-open.png`、`08-393-doubao-guiding.png`、`09-360-check.png`（PNG 二进制保留本地，入库 measurements.json 与本报告）。
- 测试：api-smoke 28/28；office e2e 第一步 31 通过/0 真实失败（后 6 项因 25 分钟超时被杀未跑完，含自动轮询/Agent 闭环/豆包教练，属第 2/3 块范围）；五视口视觉走查 overlaps 全空、console 0 错。版本统一 20270107d。
- 遗留：可选锚点射线遮挡检测未做；e2e 后 6 项待硬件渲染环境补跑；截图 PNG 待本地 git 推送入库。
- 主管线上等价复核补充（2027-01-02，提交基线 `b9dc82e`）：发现 393×852 与 360×800 展开 WorkBuddy 时，其卡片底边 178 与 Muse-1 胶囊顶边 176 有 2px 重叠，但 `layoutBubbles()` 的覆盖阈值原为 `>4px`，未给 Muse-1 加 `of-bubble--covered`，导致「执行」胶囊顶边从卡片下透出。已将阈值收紧为 `ox > 0.5 && oy > 0.5`，并在 393px e2e 中增加「豆包/WorkBuddy 展开后可见气泡零重叠（含 covered 隐藏）」回归断言；静态资源版本统一升到 `20270107d` 以避开旧缓存。复核：api-smoke 28/28；主管独立五视口（1440/1024/980/393/360）定向实测 21/21 通过，0 console/page 错误；workbuddy 展开时 393/360 的 covered 现为 doubao+muse-1，可见气泡零重叠。
- 主管线上等价复核补充（2027-01-02，提交基线 `b9dc82e`）：发现 393×852 与 360×800 展开 WorkBuddy 时，其卡片底边 178 与 Muse-1 胶囊顶边 176 有 2px 重叠，但 `layoutBubbles()` 的覆盖阈值原为 `>4px`，未给 Muse-1 加 `of-bubble--covered`，导致「执行」胶囊顶边从卡片下透出。已将阈值收紧为 `ox > 0.5 && oy > 0.5`，并在 393px e2e 中增加「豆包/WorkBuddy 展开后可见气泡零重叠（含 covered 隐藏）」回归断言；静态资源版本统一升到 `20270107d` 以避开旧缓存。复核：api-smoke 28/28；主管独立五视口（1440/1024/980/393/360）定向实测 21/21 通过，0 console/page 错误；workbuddy 展开时 393/360 的 covered 现为 doubao+muse-1，可见气泡零重叠。

## 最后遗留：锚点射线遮挡检测（2027-01-02，基线 36a0b4b，版本 20270107e）

- `office3d/main.js` 新增节流 raycast（200ms 缓存）：相机到头顶锚点视线被不透明场景物体挡住时 `visible=false` 隐藏气泡，恢复后重新显示。排除 Agent 自身/老板/访客模型、包裹层、透明材质（玻璃/命中盒）、地面类大平面与背景平面；头顶前 0.35 内命中不算遮挡。锚点附 `occludedBy` 调试字段。未改 layoutBubbles 定位逻辑与 office.css。
- 附带修 980 窄高舞台（宽高比 0.74）Muse-2 锚点 x=-1.27 出画：宽高比 <0.85 时用 `overviewMobileTall` 拉远相机，四锚点全部入画。
- 五视口回归（1440/1024/980/393/360）：折叠/豆包展开/豆包引导/WorkBuddy 展开气泡均可见、overlaps 全空、无横滚、console 0 错；射线遮挡零误隐藏（anchorsVisible 全 1111、occludedBy 全空）；393/360 展开 WorkBuddy covered doubao+muse-1。
- api-smoke 28/28。截图 PNG 由主代理本机验收补入。

## 头像修复验收（WorkBuddy 2e02e6a，版本 20270107g，2027-01-02）

- 线上 office.html 已部署 20270107g（6 处）。
- 五视口（1440/1024/980/393/360）本地 fixture 实测：domcontentloaded+600ms 四头像 `loading` 属性为空、complete=true、naturalWidth=1024、容器 is-loaded、字母 i 不可见（1440 该时刻数据未到、头像未渲染，渲染后采样同左）；强制重渲染后连续 10 帧采样字母闪现 0 次；console 0 错。
- 裁切观感：统一 scale(2.17)/origin 48.9% 14.1% 下，右侧 34px 四角色脸部清楚可辨（豆包紫青马尾、WorkBuddy 蓝发女仆、Muse-1 奶白羊驼耳、Muse-2 同形象带绿色 2 徽标），无需按角色区分 origin，未做 CSS 修补。
- 回归：五视口气泡/胶囊 overlaps 全空、无横滚、anchorsVisible 全 1111、393/360 WorkBuddy 展开 covered doubao+muse-1；api-smoke 28/28。
- 验收截图保留本地 `~/workspace/office-diag/accept-{1440,1024,980,393,360}.png` 与 `accept-1440-right-zoom.png`。

## 透明立绘 Sprite 替换低多边形模型（2027-01-02，基线 4d1a242，版本 20270107h）

> 本节为四 Agent 3D 形象的当前实现；上面「3D 真模型接入」为历史记录（`office-agent-models.js` 已不再被 `office.html` 加载，文件保留未动）。

- **变更**：`office3d/main.js` 删除 `tryBuildAgentModel` / `OfficeAgentModels.create` / `MODEL_SCALE` / `rt.model` 分支，四个 Agent 一律 `tryLoadAgentSprite()` 使用 `/assets/office/agents/{id}.png` 透明立绘；`office.html` 移除 `office-agent-models.js` 标签。`SPRITE_SCALE=2.544 / SPRITE_BASE_Y=0.942 / AGENT_ANCHOR_Y≈1.98` 与 `layoutBubbles` 定位不变。
- **透明边缘**：`transparent:true, alphaTest:0.06`（与 Muse 清理 alpha<16 对齐）+ `depthWrite:false, toneMapped:false`；新增 `tex.premultiplyAlpha=true` 与 `SpriteMaterial.premultipliedAlpha=true` 预乘混合防白边；加载期间隐藏程序小人避免闪低多边形，加载失败才恢复程序小人（`getSpriteInfo()`=`fallback`，四人均失败也不白屏）。
- **素材**：按 Muse 最新 `docs/office-agent-visuals/agents-clean-b64/*.b64.txt`（提交 `4d1a242`，净化 v2：alpha 收缩/去孤立点/去白边边缘色）解码覆盖 `assets/office/agents/*.png` 并入库；4 张均为 1024×1024 RGBA，sha256 与 `agents-clean-v2-report.md` 一致（doubao 3bfb500b…、workbuddy 6598d661…、muse-1 c9e2da8a…、muse-2 17c1e88d…），旧 `agents-png-b64/` 保留未动。
- **构建**：已运行 `node office3d/build.mjs` 重建 `office3d.js`（570 KB）；`api-smoke`/`e2e` 资源版本断言统一为 `20270107h`（5 个资源、无 models 脚本）。
- **五视口实际截图（`docs/office-visual-v3/`，系统 Chrome headless，`scripts/office/sprite-five-viewport-check.mjs`）**：
  - `sprite-1440x900.png`、`sprite-1024x768.png`、`sprite-980x700.png`、`sprite-393x852.png`、`sprite-360x800.png`（四张 Q 版立绘在工位，折叠胶囊贴头顶）
  - `sprite-1440x900-doubao-open.png`（豆包气泡展开，尾巴对准头顶；底边 368.06 vs 锚点 376.5，tailX 279 vs anchorX 278）
  - 原始测量：`sprite-five-viewport.json`
- **五视口锚点（`getAgentAnchors`，headY 均为 1.98，全部 visible）**：

| 视口 | doubao (x,y) | workbuddy | muse-1 | muse-2 | 舞台内气泡重叠 | 横向滚动 |
| --- | --- | --- | --- | --- | --- | --- |
| 1440×900 | (278, 376.5) | (360.93, 391.88) | (452.28, 408.81) | (170.93, 414.51) | 无 | 1440/1440 |
| 1024×768 | (155.2, 288.14) | (212.88, 298.79) | (275.61, 310.37) | (84.67, 315.14) | 无 | 1024/1024 |
| 980×700 | (144.73, 255.49) | (195.88, 264.93) | (251.5, 275.2) | (82.2, 279.43) | 无 | 980/980 |
| 393×852 | (127.45, 180.55) | (167.21, 187.92) | (211.02, 196.04) | (76.1, 198.77) | 无 | 393/393 |
| 360×800 | (115.18, 169.47) | (152.51, 176.39) | (193.63, 184.02) | (66.99, 186.58) | 无 | 360/360 |

- **走查结论**：五视口 `getSpriteInfo()` 均为 `sprite`（四人均为直立的 Q 版立绘，非低多边形小人）；`OfficeAgentModels` 未加载；各视口折叠胶囊零重叠、无横向滚动、`pageerror`/console error 0；缺 PNG 时回退程序小人且 `ready=true`、气泡显示首字占位，不白屏。
