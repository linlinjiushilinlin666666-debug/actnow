# 状态同步：T51–T55 与仍未完成项

- 日期: 2026-12-28
- 说明: 本文件补 docs/24 的 T51–T55 状态；docs/24 正文保留历史记录不重写。

## 已完成（T51–T55）

- T51 GoPlus 限流与退避：多链真库 risk_checks id33–47（bnb/base/eth）写入成功，risk_status 含 WARNING/SAFE_INDICATORS_FOUND/UNKNOWN；限流重试/候选过滤生效。
- T52 通知降噪与队列排空：onchain-only 新事件只进 site，不双推、不触发 ntfy；2026-12-27 17:00 UTC 真库 notifications 共 168 行，site queued 56（按设计不发送）、telegram sent 29 + suppressed 27、wxpusher sent 29 + suppressed 27，外部通道 queued=0。
- T53 Base Clanker v5：workflow 步骤提交 ec59379；run 52140360328 completed successfully，自动新增 events 662/667/670/673/674，cursor base-clanker 75995359→76001320，system_health id=95 ok（16:57:19 UTC）。详见 docs/57。
- T54 Solana PumpPortal WS：提交 5e0a6e7，workflow f017707；run 52140980102 completed successfully，窗口 16:55:24–17:00:00 UTC 共 276 秒，raw_items 80（80 个不同 mint），system_health id=96 ok（17:00:01.803 UTC）；全量单测 215/215 pass。详见 docs/58。
- T55 同名误拦修复：提交 f30b600；唯一 chain_contract 强键且前面强键查重未命中时，同名不再 manual_review，直接新建 event；纯社交同名仍 manual_review。新增测试后 216/216 pass，CHECK OK。
- T55 真库复验（2026-12-27 UTC）：手动触发 run 52142978496 completed successfully；窗口 17:11:18.472–17:15:54.663，新 raw_items 109 条（id 936–1044），event_sources 关联 109 条，unlinked=0，raw→event 自动转化 109/109=100%；system_health id=97 ok，checked_at 17:15:55.565 UTC。
- 免费平替量化：docs/59 记录 Redis→Supabase、通知→ntfy、主机→Actions、Solana→PumpPortal、EVM WSS→公共 RPC 轮询、X API→免费镜像、GoPlus 商业→免费 API 的实测与诚实边界。

## 仍未完成 / 只能等待真实数据的项

- outcome_labels 真实标注 n=0：表和导入/回测读取已就绪（T50），不能编造；需等真实链上结果积累到 n>=30 才出回测结论。
- launchpad 与 executions 的跨模块联动：executions HTTP API 已线上验收（T44），跨模块自动消费仍后置，属方向项，不阻塞当前闭环。
- X KOL 免费镜像不稳定：xcopy.uk 与 4 个候选镜像 2026-12-27 实测 503/000；维持 degraded，以官方渠道/链上/快照源为主。
- EVM 实时性：30 分钟公共 RPC 轮询延迟 0–30 分钟，BSC 高频源出现 limit 100 截断 degraded；方向是提高轮询频率/拆小窗口，先不买专用端点。
- Telegram/WxPusher 真实凭证：非付费项，凭证到位前用 ntfy 免费兜底；已有真实送达验收。
- Solana 相对付费全量的覆盖率：PumpPortal 第三方中继无真值可对照，持续用每轮 raw/事件/空窗记录评估，不宣称 100%。
