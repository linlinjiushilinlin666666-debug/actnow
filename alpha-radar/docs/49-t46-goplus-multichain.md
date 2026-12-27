# T46 GoPlus 多链

- 日期: 2026-12-27
- 状态: PASS（代码+单测+真实 dry-run；真库 --run 由主管）。
- Git Commit: 待下一任务回填

security-check.mjs 支持 --chain=bnb|base|eth|all（默认
bnb，非法 BLOCKED exit 1）；runSecurityChecks 按事件 chain
映射 GoPlus chainId bnb=56/base=8453/eth=1；非 EVM
（如 solana）跳过并标 unsupported_chain，不发请求不冒充
检测。repository.listRecentContractEvents(limit, chains)
支持链过滤，默认 bnb 兼容（含 memory 缺 chain 旧行）；
postgrest chain=eq/in。risk_checks flags/evidence 带
chain+chainId，幂等键不变（event+checker[+batchKey]）。

真实 dry-run（2026-12-27）：Base USDC
0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 chainId 8453
checked WARNING；ETH USDT
0xdAC17F958D2ee523a2206206994597C13D831ec7 chainId 1
checked DANGEROUS（GoPlus 字段映射结果，非投资结论）。
