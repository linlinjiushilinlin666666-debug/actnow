# Alpha Radar 第一阶段：事件状态机（11 状态）

实现：`src/state-machine.js`（合法边 TRANSITIONS + 进入条件 checkEnter 纯函数）；
DB 层 `transition_event()` 乐观锁流转 + 同事务写 event_state_logs。
ER 关系：projects 1—N events；events 1—N event_sources N—1 raw_items；
events 1—N risk_checks/scores/decisions/executions/notifications/event_versions；
contracts 与 events 经 contract_address+chain 关联（可空）。完整 DDL 见
db/migrations/0001_init.sql（十表 + event_keys/event_versions/event_state_logs/
notifications/source_cursors 支撑表）。

| 状态 | 进入条件 | 退出（合法边） |
|---|---|---|
| DETECTED | raw item 归并出新事件 | →VERIFYING/SUSPICIOUS/REJECTED/EXPIRED/CANCELLED |
| VERIFYING | 有原始证据待交叉验证 | →CONFIRMED/SUSPICIOUS/REJECTED/EXPIRED/CANCELLED |
| CONFIRMED | 官方来源，或链上证据+≥2 源交叉；未撤回 | →SCORING/SUSPICIOUS/EXPIRED/CANCELLED |
| SCORING | 可信度输入齐备（缺失字段以 null 明示） | →WATCHING/ACTIONABLE/SUSPICIOUS/REJECTED/EXPIRED/CANCELLED |
| WATCHING | 双评分已出且无硬否决 | →SCORING（规则变化重评）/ACTIONABLE/EXPIRED/CANCELLED/SUSPICIOUS |
| ACTIONABLE | 双评分已出、无否决、风险非 DANGEROUS（UNKNOWN 需人工复核）、未过期、参与窗口开启 | →SCORING/WATCHING/EXPIRED/CANCELLED/SUSPICIOUS |
| SUSPICIOUS | 有明确可疑理由（仿冒/证据冲突/异常资金等） | →VERIFYING（复核）/REJECTED/EXPIRED/CANCELLED；禁止直达 ACTIONABLE |
| EXPIRED | 过截止或源侧标记过期 | →ARCHIVED |
| CANCELLED | 源侧撤回/取消 | →ARCHIVED |
| REJECTED | 有明确拒绝理由（否决/人工否决） | →ARCHIVED |
| ARCHIVED | 终态归档 | 无（新事实建新事件或新版本，不复活） |

硬规则：
- 未核实不得跳级：DETECTED 不能直接 CONFIRMED/ACTIONABLE。
- Pending 链上数据不得作为 CONFIRMED 证据。
- 重大规则变化：events.version+1、旧版进 event_versions、回 SCORING 重评，
  旧通知 dedup_key 含 version 自动失效重推。
- 旧链接失效/活动撤回/过期必须及时更新状态并留版本记录。
- 同名证据不足进人工复核（merge.js decideMerge），不自动合并、不自动确认。
