# 免费平替实测与效果差距量化（付费项清单）

- 日期: 2026-12-28
- 状态: 实测汇总（仅记录真库/真网络证据；未测项不编造百分比）
- 口径: 付费项 = 我方成本项（24h 主机、托管 Redis、专用 EVM WSS/RPC、付费 Solana 流式、X 官方 API；通知用免费 ntfy 兜底）。目标：免费平替效果损失尽量 ≤15%–20%，达不到的如实列出边界与方向。

## 结论先行

- 达到或基本达到: Supabase 队列表替代 Redis（当前量级无可见损失）；ntfy 替代待凭证通知（单通道送达 100%，但双通道冗余降为 1 份）；Actions 替代 24h 主机做定时采集（5 分钟窗口标称占空比 93.3%，名义损失 6.7%，调度抖动未量化）。
- 无法宣称 ≤20%: EVM 专用 WSS 改 30 分钟公共 RPC 轮询（延迟从秒级变 0–30 分钟，且 BSC 高频源已出现 limit 100 截断 degraded）；X 官方 API 改免费 RSS 镜像（4 个候选镜像实测全 503/000，X 来源仅占 raw_items 约 1.1%）；Solana 付费 gRPC 改 PumpPortal 中继（接收已跑通，但相对全量覆盖的损失无真值，不能虚报 ≤20%，且首轮发现同名误拦损失 20%，T55 修复后待复验）。

## 分项实测

### 1) 托管 Redis → Supabase Postgres/PostgREST 队列

- 实现: notifications 表 + dispatch 拉取（默认上限 500，只取 telegram/wxpusher 外部通道，site 不占名额），不引入 Redis。
- 实测: T43 ntfy 真库 8 条 queued（4 事件 × telegram/wxpusher）全部 sent，实际收到 4 条去重消息；2026-12-27 17:00 UTC 查 notifications 共 168 行：site queued 56、telegram sent 29 + suppressed 27、wxpusher sent 29 + suppressed 27，外部通道 queued=0。
- 效果损失: 当前 V1 流量下无可见吞吐/送达损失；仅无 Redis pub/sub 即时唤醒，但现有发送链路本来就是定时轮询，非新增延迟。
- 是否 ≤20%: 是（按送达成功率与积压指标，实测 0）。

### 2) 付费/待凭证外部通知 → ntfy.sh 免费通道

- 实现: Telegram/WxPusher 凭证不全时走 ntfy-fallback，同一事件双通道同 payload 合并去重，行仍分别 sent。
- 实测: 见 docs/46：8/8 行 sent，ntfy 实际收到 4 条（去重生效）。
- 效果损失: 单通道送达 0% 损失；但两路独立通道对同一事件只剩 1 条实际推送，冗余从 2 份变 1 份，若按冗余数量损失 50%。
- 是否 ≤20%: 送达达标；冗余不达标。方向：Telegram/WxPusher 本身免费，凭证到位即可恢复双通道，不引入付费。

### 3) 24h 主机 → GitHub Actions 公共仓库免费 runner

- 实现: alpha-collect（*/30）、alpha-solana-ws（*/5，单次监听 280 秒）、alpha-snapshot 等定时 workflow，Supabase 持久化。
- 实测: run 52140360328（alpha-collect）16:50 UTC 启动并 completed successfully，自动写入 Clanker events 662/667/670/673/674、GoPlus risk_checks 33–47，Base/ETH 采集健康 ok；run 52140980102（alpha-solana-ws）16:55:03 UTC 启动并 completed successfully。
- 效果损失: 不是 24h 常驻；Solana 任务 280 秒/300 秒窗口，标称占空比 93.3%，名义空窗 6.7%。GitHub 调度延迟与排队未量化，实际空窗会更大。
- 是否 ≤20%: 名义占空比达标（6.7%）；按连续值守保证不达标（无 SLA，调度抖动未测）。

### 4) 付费 Solana 流式 gRPC/专用 WSS → PumpPortal 免费 WS 中继

- 实现: T54，sourceGrade=B，只收 txType=create，第三方中继，不宣称官方全量。
- 实测（2026-12-27 UTC）: run 52140980102 窗口 16:55:24.539–17:00:00.300（约 276 秒），raw_items 80 条、80 个不同 mint，约 17.4 条/分钟；system_health id=96 ok（17:00:01.803 UTC）。
- 首轮事件生成: events 64 条（id=633..702）；16 条 raw 因同名（CHILLFROG/X-Grok 等）被旧同名规则拦为 manual_review，自动事件转化 64/80=80%，损失 20%。T55 修复为“有唯一 chain_contract 强键时同名不拦”，本地 216/216 测试 pass，待下一轮 Actions 复验。
- 相对付费全量: 没有链上真值可比，覆盖率损失无法量化；280/300 占空比至少 6.7% 窗口空窗，中继本身也可能漏消息。
- 是否 ≤20%: 不能宣称。按功能可用性达标（可收、可入库、可建事件）；按覆盖率/全量情报不达标或未知。方向：保持 grade B 标注，持续记录每轮 raw/事件与窗口；若业务要求全覆盖再评估付费，不在本轮引入。

### 5) 专用 EVM WSS/RPC → 公共 HTTPS RPC 定时轮询

- 实现: 30 分钟定时 + 公共 RPC + lookback 2500 blocks；Base/ETH/BSC 多采集器（pairs/V3 pools/Clanker/launchpad）。
- 实测: run4 后 Base pairs id=91 ok last_block=76000620、Base V3 id=92 ok、Eth pairs id=93 ok、Eth V3 id=94 ok、Base Clanker id=95 ok last_block=76001320；但 BSC chain-pairs id=89 degraded（error: limit 100 reached, range truncated，16:51:26 UTC），chain-v3 id=90 ok。
- 效果损失: 检测延迟由近实时（秒级）变 0–30 分钟；30 分钟轮询单轮高流量链仍有截断，截断区间可能漏事件。按延迟口径远超 20%。
- 是否 ≤20%: 否（延迟口径）；覆盖率有 degraded 风险。方向：对高流量链提高轮询频率/拆小 lookback 与 chunk（如 5–10 分钟）、保留 degraded 标注；如仍截断再评估付费端点，本轮不买。

### 6) X 官方 API → 免费 RSS 镜像

- 实现: X_RSS_BASES 默认 xcopy.uk，候选镜像无稳定第二源。
- 实测: 2026-12-27 16:54 UTC xcopy.uk 503；17:00 UTC 左右 vm 测 xcancel.com、nitter.poast.me、nitter.privacydev.net、nitter.tiekoetter.com 的 /BinanceWallet/rss，结果 503/000/503/503，全不可用。真库 raw_items 710 条中 x-* 来源 8 条，占 1.1%；官方渠道 binance-announcements 15 + okx 1 + tg 1 + github 1 = 18 条，占 2.5%。
- 效果损失: X KOL 监控基本失效，覆盖率相对官方 API 接近全损，远大于 20%。
- 是否 ≤20%: 否。方向：维持 degraded 并降低对 X 的依赖，以官方公告/交易所/链上/快照源为主；若必须恢复 X，再评估官方 API 或自建 RSSHub/Nitter（需主机/账号/代理），本轮不付费。

### 7) 安全检测付费 API → GoPlus 免费公共 API

- 实测: risk_checks id33–47 覆盖 BNB/Base/ETH 共 15 条真库写入，risk_status 有 WARNING/SAFE_INDICATORS_FOUND/UNKNOWN；GoPlus 限流下退避重试已做（T51）。
- 效果损失: 免费 API 限流影响及时性，安全结论仍按证据分级（未知不标安全），无编造；相对商业 API 的覆盖率无对照，不量化。
- 是否 ≤20%: 未测。方向：继续缓存/退避与候选过滤，只在真库触发限流时如实 degraded。

## 总体判断

- 免费方案已经把主要闭环跑通：采集（Actions + 公共 RPC/中继）→入库（Supabase）→安全检测（GoPlus）→通知（ntfy）→操作单（HTTP API）。
- 能诚实承诺 ≤15%–20% 的只有：通知单通道送达、Supabase 队列、Actions 5 分钟任务名义占空比。
- 不能承诺的是：EVM 实时性、X KOL 覆盖、Solana 相对付费全量覆盖。三者保留如实标注与上述改进方向，不用“免费”包装成等同付费。
