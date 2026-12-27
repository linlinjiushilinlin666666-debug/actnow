# T54 Solana PumpPortal WS 免费平替

- 日期: 2026-12-28
- 状态: PASS（代码/本地测试 + Actions 真库验收通过）；同名误拦修复见 T55。
- Git Commit: 5e0a6e7（T54）；f017707（workflow）；后续 docs 回填另提交。

依据：docs/53 免费轮询/公共 WSS 覆盖不足。PumpPortal wss://pumpportal.fun/api/data 免费第三方中继，subscribeNewToken，sourceGrade=B，不宣称官方全量。

真实证据：主管 vm 2026-12-28 12 秒 5 条（含 {}，>=3 create ROBOT/LION）。本机 dry-run --seconds=25：received 2、kept 1、filtered 1（{}）、created 1，mint HUe3uDiZWWspthSYmDLpMUp2LcAoW3hW7gfPCxoYW8kw symbol Orca txType create，health ok。速率波动大。

字段映射：mint->contractAddress（base58 保大小写），externalId tx 优先、缺则 mint（payload external_id_basis），name/symbol/traderPublicKey/uri/initialBuy/marketCapSol/solAmount 缺失 null，officialUrl pump.fun/coin/<mint>。只收 txType=create，忽略 {}/非 JSON/非 create。断开有限退避重连，0 create degraded/down + health collector-solana-pumpportal，>=1 ok。

## Actions 真库验收（2026-12-27 UTC）

- workflow .github/workflows/alpha-solana-ws.yml（f017707）：schedule */5 * * * * + workflow_dispatch，timeout 10，concurrency 不取消，env SUPABASE_*，run collect-pumpportal-ws --run --seconds=280 --limit=300，continue-on-error true。
- 主管网页触发 run 52140980102，于 16:55:03 UTC 启动并 completed successfully。
- 实际窗口：最早 raw_items id=831 created_at 16:55:24.539 UTC，最晚 id=935 created_at 17:00:00.300 UTC，约 276 秒。
- raw_items source=solana-pumpportal 共 80 条，全部 txType=create、80 个不同 mint；平均 0.29 条/秒（约 17.4 条/分钟）。
- 首条样例 mint 4zJaBFbVhhv3U62XW9kZYCG9Ecxn9RFzvQt7CyXu2xX9A4wzRGzpsibH9cWS1xVxbQL2LdZYu5Tmy3MznMDYJ26m symbol WirеLab；末条 D52KBhcv... symbol GBNG name Banana Heist。
- 首次入库生成 events 64 条（id=633..702，UTC 16:55:27–17:00:01），另有 16 条 raw 因同名（CHILLFROG、X-Grok 等）走 manual_review 未自动建事件；T55 已修复该规则，待下一轮 Actions 复验 raw→event 覆盖。
- system_health id=96 collector-solana-pumpportal status=ok，checked_at 17:00:01.803 UTC，error=null。
- 全量单元测试 215/215 pass（Muse 回报；主管 vm 复跑确认）。

限制：第三方中继、无历史回补、runner 启动间隙可能丢窗口；5 分钟调度下单次监听 280 秒，标称占空比 93.3%，调度延迟未量化；覆盖率以 Actions 日志实测为准，不宣称 100%，也不宣称相对付费 gRPC 的覆盖率误差 ≤20%。
