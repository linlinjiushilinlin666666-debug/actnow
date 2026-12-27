# T48 Base Uniswap V3 PoolCreated 采集

- 日期: 2026-12-27
- 状态: PASS（代码+单测+真实 RPC dry-run；真库由主管）。
- Git Commit: 待下一任务回填

collect-v3-pools.mjs --chain=base：RPC 默认
https://base-rpc.publicnode.com（BASE_RPC_HTTPS 覆盖），
factory 0x33128a8fC17869897dcE68Ed026d694621f6FDfD，
source/cursor base-v3-pools、component
collector-base-v3-pools，与 bnb/eth 游标隔离，chainId
8453 校验、跨链日志拒绝。

真实 dry-run --lookback=20000 --chunk=2000：fetched 1
kept 1 created 1（pool
0xe1b670d91624f39f3c9f4dffa360420ab08cef0c，WETH/token
fee 3000 tickSpacing 60，block 75971985），同范围复跑
duplicate_raw 1 幂等。
