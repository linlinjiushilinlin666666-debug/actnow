# T35 Alpha 情报前端看板（缺口6+10 只读 UI）

- 日期: 2026-12-27
- 状态: 代码已推，线上视觉验收见下（部署后补记）。
- Git Commit: 待验收后回填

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

## 线上视觉验收（部署后补记）

- 待补：360/393/980 截图结论、事件/健康数与 API 对照、
  控制台错误与横滚检查。
