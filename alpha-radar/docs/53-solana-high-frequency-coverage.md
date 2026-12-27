# Solana 高频覆盖方向（T49）

- 日期: 2026-12-28
- 状态: 方向文档（T54 已落地免费 PumpPortal WS 中继，见 docs/58）；仍不宣称全覆盖。

## 实测依据（主管，2026-12-27/28）

- getSignaturesForAddress(pump program, limit=1000) 返回 1000 条只跨 3 个 slot（486657116–486657119，约 1.2 秒），其中 545 条 err。Pump program 交易密度约 800 条/秒量级，create 只是其中极小比例。
- wss://solana-rpc.publicnode.com logsSubscribe 能返回订阅 id，但 15 秒内零条日志（公共 WSS 实际不可用/被限）。
- wss://api.mainnet-beta.solana.com 从云主机返回 non-101 被拦（属出口问题，未在 Actions/Windows 复测，不能断言该端点本身不可用）。

结论：免费轮询签名窗口在秒级滑出，任何分钟级调度必然丢绝大多数 create；现有分页回溯+gap 标记是诚实降级，不是覆盖方案。

## 四类方案对比

### 1. 免费轮询（现状 prototype）
- 做法：getSignaturesForAddress 分页 + getTransaction 解析。
- 覆盖率风险：极高。1000 条≈1.2 秒窗口，调度间隔分钟级时覆盖率 <1%；提高页数只线性延长窗口且 RPC 限流/逐笔 getTransaction 成本爆炸。
- 成本：零。定位：样本采集/链路验证，不作情报源。

### 2. 公共 WSS 订阅
- 做法：logsSubscribe mentions=[pump program] 常驻进程过滤 Create 日志，再 getTransaction 解析。
- 覆盖率风险：高。实测 publicnode 零日志、官方端点出口被拦；公共 WSS 无 SLA、断线丢消息无补发，需常驻主机（Actions 定时任务不适合）。

### 3. 免费额度流式 / Webhook
- 做法：Helius/QuickNode 等免费档 webhook 或 enhanced websocket，按 program 过滤推送。
- 覆盖率风险：中。免费额度可能在高峰被打满后静默丢弃；需逐项核验，不能假设全量。

### 4. 付费流式 gRPC（Yellowstone/Geyser）
- 做法：付费 gRPC 流订阅 program 交易，本地解析 create 指令，断线用 slot 回补。
- 覆盖率风险：低，但仍有供应商可用性、断线窗口、解析延迟风险；须做 slot 连续性监控。
- 成本：月费 + 常驻主机，与零付费原则冲突，需主管单独批准预算。

## 推荐方向

1. 短期：保留 prototype 降级语义，不对 Solana create 覆盖率作承诺；T54 已新增 PumpPortal 免费 WS 中继作为可用情报源（grade B）。
2. 中期：按每轮 Actions 窗口记录 raw/事件数与空窗，持续评估中继稳定性；如业务要求接近全覆盖再评估付费 gRPC。

## 五、T54 落地补充（2026-12-28）

- 已落地免费 PumpPortal WebSocket 中继采集：source=solana-pumpportal、grade B，见 docs/58。
- Actions 真库验收：2026-12-27 UTC 窗口 16:55:24–17:00:00 共 276 秒，raw_items 80 条、80 个不同 mint；system_health id=96 ok。
- 仍不宣称全覆盖：第三方中继、无历史回补、5 分钟任务单次监听 280 秒（标称占空比 93.3%）、调度抖动未量化，覆盖率以每轮实测为准。
- 首轮 16/80 条因同名 manual_review 未建事件，T55（f30b600）已修复为唯一 chain_contract 强键时同名不拦，待下一轮 Actions 复验。
