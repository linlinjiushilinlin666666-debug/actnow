# ActNow 办公室收尾独立复核（MainAgent）

- 复核时间：2027-01-02（UTC+8）
- 复核代码：`origin/main` = `7effc09`（`fix(office): e2e 分段入口+系统 Chrome 硬件渲染跑通尾段；修复画布隐藏滚动偏移，版本 20270107f`）
- 上级提交：`ea3bf24`（Muse：锚点射线遮挡 + `overviewMobileTall`）；`fcca8c2`（主管五视口截图入库）

## 1. 收尾修复

1. **画布隐藏滚动导致坐标偏移（真实缺陷，已修）**：`office3d` 初始化会把 canvas 内联像素宽高写入 DOM；顶栏换行或事件条出现使舞台变矮后，旧内联高度大于 `.of-stage`，舞台产生隐式滚动，气泡定位与 3D 点击坐标偏移。修复仅在 `office-realtime.css` 增加 `#office3d{width:100%!important;height:100%!important}`，不改 Muse 的 3D 取景、锚点计算、`office3d*`、`office.css` 与 `office.js` 的 `layoutBubbles`。
2. **Muse 射线遮挡**：`office3d/main.js` 增加 `anchorOccluded()`（Raycaster、排除自身/老板/访客/透明材质/地面/背景，200ms 缓存），并新增 980 窄高舞台取景 `overviewMobileTall`；`office3d.js` 已同步打包。
3. **版本与文档**：资源版本统一 `20270107f`，`api-smoke` / `e2e` 断言同步；`e2e.mjs` 增加 `E2E_ONLY` / `E2E_FROM` 分段入口（不删断言），默认使用系统 Chrome 硬件渲染；报告已更新实测耗时、独立分段记录与未验证边界。

## 2. MainAgent 独立复验（不采信子 Agent 结果）

| 项目 | 结果 | 说明 |
| --- | --- | --- |
| `node scripts/office/api-smoke.mjs` | **28 passed / 0 failed** | 在 `7effc09` 上独立运行 |
| `node scripts/office/e2e.mjs`（系统 Chrome 硬件渲染，全量） | **41 passed / 0 failed，82.3s** | 包含 3D 点击、三视口定位、393 手机端零重叠、自动轮询×3、Agent 任务闭环、豆包教练×2、P5 模板、接入卡、控制台 0 错 |
| 主管自建五视口 Playwright 走查 | **21 passed / 0 failed** | 1440×900 / 1024×768 / 980×700 / 393×852 / 360×800 ×（初始折叠、豆包展开、引导态、Esc/切换）均通过，console/page error=0；1440 展开 WorkBuddy 实测 `bottom=380.75`、`anchorY=390.4`（约头顶上方 9.65px），旧错位 `bottom=351.8 / anchorY=419.36` 已消失 |
| 线上生产只读核对 | **通过** | `https://actnow-cwi.pages.dev/office.html` 返回 200，六个资源版本 `20270107f`；线上 `office-realtime.css` 含 `#office3d` 约束；`office3d.js` 含 `occludedBy/Raycaster/intersectObjects/overviewMobileTall`；`office.js` 含 `ox > 0.5 && oy > 0.5` |
| 线上只读 Agent inbox | **200 ok（此前验证）** | 带本地 `AGENT_TASK_TOKEN` 只读请求返回 `ok:true`、任务计数 0；与生产环境变量一致，未打印 token |

### 2.1 Muse 遗留「遮挡隐藏正向触发」补充复核

Muse 报告遗留：射线遮挡只做过零误隐藏实测，未做「被挡住时隐藏 → 恢复后重新显示」的真实浏览器正向验证。MainAgent 已补齐：

- 方法：不修改生产 `office3d.js`；测试脚本临时用 esbuild 构建仅测试用包，在真实 `scene` 中注入一个位于相机→豆包头顶视线上的不透明测试盒，触发真实 `Raycaster` / `getAgentAnchors()` / `layoutBubbles()`，再移除测试盒验证恢复；系统 Chrome 硬件渲染真实浏览器截图。
- 结果：**5 passed / 0 failed**（`scripts/office/occlusion-positive-test.mjs`，详见 `docs/office-occlusion-positive/result.json`）。
  - 折叠态：遮挡后 `doubao.visible=false`、`occludedBy=BoxGeometry@...`，豆包胶囊隐藏；其余 3 个 Agent 锚点和气泡保持可见，无误伤。
  - 移除遮挡：豆包锚点恢复 `visible=true`、`occludedBy=null`，四个胶囊全部恢复显示。
  - 展开态：遮挡后展开卡片隐藏且 `data-open=true` 保留；移除遮挡后重新显示且保持展开。
  - 控制台 / 页面错误 0。
- 结论：遮挡隐藏的正向触发与恢复路径已在真实浏览器验证通过，Muse 该项遗留关闭。

## 3. 仍未验证 / 需要用户手动配合

- **生产站登录态已过期**：浏览器提示「登录已过期 · 自动同步已停止」，重新打开首页可见账号但办公室 token 无效；刷新/清缓存/退出均未由 MainAgent 执行。真实生产 Bearer 下的豆包真模型回复、真实 P5 模板套用、真实交接卡发布、真实 Agent 任务闭环无法手测，需要用户点击发往本人 QQ 邮箱的登录链接后恢复。
- **真实外部依赖**：本地全部通过等价运行时 + 模型桩验证；真实 Supabase/PostgREST、Cloudflare 线上函数在带登录态下的端到端、真实模型输出质量与真实延迟尚未走完。迁移与 Cloudflare 环境变量此前已确认/执行，线上只读 inbox 已证明 `AGENT_TASK_TOKEN` 与表存在。
- **真机体验**：393px 手机端由 headless 浏览器验证无重叠/无横滚，真实手机与 Safari/Firefox 手感仍待用户确认。
- **开发卫生（非产品缺陷）**：全量 `e2e.mjs` 会重写/清理 `docs/office-*-test` 下截图，跑完需还原与本次任务无关的 PNG；提交前务必只提交任务相关文件。
