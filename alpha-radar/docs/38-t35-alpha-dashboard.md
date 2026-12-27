# T35 Alpha 情报前端看板（缺口6+10 只读 UI）

- 日期: 2026-12-27
- 状态: PASS（桌面宽线上 + 360/393/980 设备仿真验收通过）。暂停等验收。
- Git Commit: 5490657（看板代码）+ 本文档验收补记提交

## 实现

- 机会雷达页内新增 tab「Alpha 情报（官方源 · 双评分）」，
  排序在币安打新（launch）之后；不动全局路由枚举，
  不改后端/Functions/DDL/workflow。
- app.js 独立前缀 radarAlphaDash*（与币安 radarAlpha 字段不冲突）：
  点 tab/刷新并发拉 /api/alpha/events?limit=20、health、cursors；
  失败/非 2xx/BLOCKED 进错误态显示 error 码可重试，
  不显示空列表假无数据；首屏 loading 文案。
- 事件卡：标题、event_type/state/chain 徽章、合约短显可复制、
  official_url 仅 http(s) 外链 rel=noopener noreferrer、
  created/deadline 北京时间、score 三字段（null 未评分）；
  escHtml 全动态文本；next_cursor 加载更多按 id 去重。
- 健康区：ok/degraded/down/stale 计数摘要默认可见，
  逐组件状态色点、超时徽章、last_ok_at、last_error 类别，
  down/degraded/stale 不隐藏。游标区 details 折叠表格。
- styles.css alpha-dash- 前缀响应式，360/393/980 无横滚目标。

## 自测

- node --check app.js 通过；alpha-radar 全量 174/174 pass；
  推送守卫通过。

## 线上视觉验收（2026-12-27 22:23 CST，云浏览器桌面宽）

- 部署约 1 分钟后刷新出现第 8 个 tab「Alpha 情报 官方源 ·
  双评分」，点击先 loading 文案后加载完成。
- 事件区：事件 20 条、生成时间 BJ、刷新按钮；首卡 v1.8.3
  （other/DETECTED/未评分），后续卡评分形如可信 55 · 价值 0 · v1；
  底部「加载更多」存在。
- 健康区：ok 15 · degraded 2 · down 0 · 超时 14（共 17 组件），
  与 /api/alpha/health 实查一致（17 组件、collector-x degraded
  http_5xx、t10-smoke degraded unknown、3 个 snapshot 组件 ok
  未超时）；游标折叠区 13 条。
- 桌面宽无页面横滚、卡片两列长文本自动换行不溢出；顶部 tab 条
  自身横向滚动属既有行为。浏览器工具无控制台视图，未见页面内
  报错提示。
- 360/393/980 设备仿真补验（2026-12-27 22:26 CST，Playwright-core
  驱动沙箱 Chromium 158，isMobile/hasTouch 仿真，页面文件与线上
  5490657 一致、/api 转发真实生产 API）：三宽 innerWidth=
  scrollWidth（360/393/980），无横向滚动；alpha-dash 卡片/健康区/
  游标区/tab 逐元素右边界检查 overflow=[]；事件卡 20、健康
  17 组件（ok 15/degraded 2/down 0，超时随时间变为 17）、
  游标 13 行、加载更多存在、无错误面板；无 pageerror，
  console 资源错误仅打狗页既有外部源（Hyperliquid 405 为仿真
  转发 GET 形态、GeckoTerminal 429 限流），无 /api/alpha 错误。
  截图与 audit JSON：workspace/proactivity/t35-alpha-visual/。
- 未验证：真机触摸手感、加载更多/复制点击实测。
