# T54 Solana PumpPortal WS 免费平替

- 日期: 2026-12-28
- 状态: 代码+真实 dry-run PASS；workflow 待主管网页提交。
- Git Commit: 待下一任务回填

依据：docs/53 免费轮询/公共 WSS 覆盖不足。PumpPortal
wss://pumpportal.fun/api/data 免费第三方中继，
subscribeNewToken，sourceGrade=B，不宣称官方全量。

真实证据：主管 vm 2026-12-28 12 秒 5 条（含 {}，
>=3 create ROBOT/LION）。本机 dry-run --seconds=25：
received 2、kept 1、filtered 1（{}）、created 1，
mint HUe3uDiZWWspthSYmDLpMUp2LcAoW3hW7gfPCxoYW8kw
symbol Orca txType create，health ok。速率波动大。

字段映射：mint->contractAddress（base58 保大小写），
externalId tx 优先、缺则 mint（payload
external_id_basis），name/symbol/traderPublicKey/uri/
initialBuy/marketCapSol/solAmount 缺失 null，
officialUrl pump.fun/coin/<mint>。只收 txType=create，
忽略 {}/非 JSON/非 create。断开有限退避重连，
0 create degraded/down + health
collector-solana-pumpportal，>=1 ok。

限制：第三方中继、无历史回补、runner 启动间隙可能
丢窗口，覆盖率以 Actions 日志实测为准，不宣称 100%。

workflow 待主管提交 .github/workflows/alpha-solana-ws.yml：
schedule */5 * * * * + workflow_dispatch，timeout 10，
concurrency 不取消，env SUPABASE_*，run
collect-pumpportal-ws --run --seconds=280 --limit=300，
continue-on-error true（原文见回报）。
未验证：Actions 真库增量与覆盖率。
