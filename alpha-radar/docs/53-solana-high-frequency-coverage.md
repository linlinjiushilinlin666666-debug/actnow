# Solana 高频覆盖方向（T49）

- 日期: 2026-12-28
- 状态: 方向文档。当前 prototype 保留降级语义
  （window_exhausted / gap_unrescanned、degraded），
  暂不排进 alpha-collect。**不宣称全覆盖。**

## 实测依据（主管，2026-12-27/28）

- getSignaturesForAddress(pump program, limit=1000) 返回
  1000 条只跨 3 个 slot（486657116–486657119，约 1.2
  秒），其中 545 条 err。Pump program 交易密度约
  800 条/秒量级，create 只是其中极小比例。
- wss://solana-rpc.publicnode.com logsSubscribe 能返回
  订阅 id，但 15 秒内零条日志（公共 WSS 实际不可用/
  被限）。
- wss://api.mainnet-beta.solana.com 从云主机返回
  non-101 被拦（属出口问题，未在 Actions/Windows
  复测，不能断言该端点本身不可用）。

结论：免费轮询签名窗口在秒级滑出，任何分钟级调度
必然丢绝大多数 create；现有分页回溯+gap 标记是诚实
降级，不是覆盖方案。

## 四类方案对比

### 1. 免费轮询（现状 prototype）
- 做法：getSignaturesForAddress 分页 + getTransaction
  解析，cursor/gap 语义如 T45.x。
- 覆盖率风险：极高。1000 条≈1.2 秒窗口，调度间隔
  分钟级时覆盖率 <1%；提高页数只线性延长窗口且
  RPC 限流/逐笔 getTransaction 成本爆炸。
- 成本：零。定位：样本采集/链路验证，不作情报源。

### 2. 公共 WSS 订阅
- 做法：logsSubscribe mentions=[pump program] 常驻
  进程过滤 Create 日志，再 getTransaction 解析。
- 覆盖率风险：高。实测 publicnode 零日志、官方端点
  出口被拦；公共 WSS 无 SLA、断线丢消息无补发，
  需常驻主机（Actions 定时任务不适合）。
- 成本：零但需常驻运行环境。先在 Actions/Windows
  复测官方 WSS 出口再评估。

### 3. 免费额度流式 / Webhook
- 做法：Helius/QuickNode 等免费档 webhook 或
  enhanced websocket，按 program 过滤推送。
- 覆盖率风险：中。免费额度（请求数/带宽/保留期）
  可能在高峰被打满后静默丢弃；厂商过滤语义与
  重试/补发能力需逐项核验，不能假设全量。
- 成本：免费档内零，超额即降级。需注册与密钥管理
  （密钥只进 secret，不进仓库）。

### 4. 付费流式 gRPC（Yellowstone/Geyser）
- 做法：付费 gRPC 流订阅 program 交易，本地解析
  create 指令，断线用 slot 回补。
- 覆盖率风险：低（四类中唯一可接近全覆盖），但仍有
  供应商可用性、断线窗口、解析延迟风险；须做
  slot 连续性监控，缺口仍要标记不静默。
- 成本：月费 + 常驻主机。与当前零付费原则冲突，
  需主管单独批准预算。

## 推荐方向

1. 短期：保留 prototype 降级语义，不进 alpha-collect，
   不对 Solana create 覆盖率作任何承诺；看板/文档
   标注样本性质。
2. 中期：先复测官方 WSS 在 Actions/Windows 出口；
   同时评估一家免费额度 webhook 的过滤与补发语义，
   用 slot 连续性实测覆盖率再决定。
3. 长期：若 Solana 成为核心情报源且预算批准，走
   付费 gRPC + slot 缺口监控；在此之前明确不宣称
   全覆盖。
