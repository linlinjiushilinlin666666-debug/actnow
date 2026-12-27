# T41 多链第二步：Ethereum Uniswap V2 PairCreated（缺口8）

- 日期: 2026-12-27
- 状态: PASS（主管验收通过，真库已验收）。
- Git Commit: b992379（主管已核对，T41 验收通过）

## 主管已核验证据（非猜地址）

eth_chainId=0x1；RPC https://ethereum-rpc.publicnode.com；
Uniswap V2 factory canonical
0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f（比较小写）
getCode 13860 bytes；getPair(WETH 0xC02aaA39…6Cc2,
USDC 0xA0b86991…eB48) 返回
0xb4e16d0168e52d35cacd2c6185b44281ec28c9dc；近期 5000 块
PairCreated 日志 38 条可抓。

## 实现

- PAIR_CHAINS 加 eth：chainId 1、sourceName eth-pairs、
  component collector-eth-pairs、cursor eth-pairs/eth、
  etherscan.io/tx、标题「Ethereum Uniswap V2 新交易对」；
  DEFAULT_ETH_PAIRS_HTTPS_URL=ethereum-rpc.publicnode.com。
- 三链 factory 日志严格隔离，默认 bnb/base 不变。
- config ETH_RPC_HTTPS 可选，BASE/ETH 非空须 https://，
  缺省 fallback 默认 RPC；脚本 --chain=eth，非法 BLOCKED exit 2。
- 只做 Uni V2，不做 ETH V3/launchpad/GoPlus。

## 测试与真实 dry-run（2026-12-27）

- 新增测试：chainId=1 校验、跨链日志拒绝（bnb/base↔eth）、
  游标/health 独立、同范围 duplicate、bnb/base 不回归。
- 真实 dry-run --chain=eth --lookback=5000 --chunk=1000
  --limit=20：PASS/degraded（limit 截断如实），区间
  26717396–26722395，fetched 24 / kept 20（limit）/
  created 20 / failed 0，样本 pair 0x4c15e9c7…、
  0xb3a4ede0…、0xcafeefd8…（均 WETH 对）；同范围复跑
  duplicate_raw 20 幂等；cursor eth-pairs=26719395
  （截断点，只推进连续完成区间）。未写真库。

## 主管真库验收（2026-12-27）

--run --chain=eth --from-block=26717396 --to-block=26722395
--chunk=1000 --limit=100 PASS/ok：head 26722406，fetched 38 /
kept 38 / created 38 / failed 0，events id 68–105 chain=eth，
source eth-pairs；source_cursors eth-pairs/eth
last_block=26722395；system_health id48/id49
collector-eth-pairs ok；同范围复跑 duplicate_raw 38 /
created 0 幂等。
