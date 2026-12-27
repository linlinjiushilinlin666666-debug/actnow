# T42 多链：Ethereum Uniswap V3 PoolCreated（缺口8）

- 日期: 2026-12-27
- 状态: PASS（主管验收通过，真库已验收）。
- Git Commit: 246b3e2（主管已核对，T42 验收通过）

## 主管已核验证据（非猜地址）

eth_chainId=0x1；RPC https://ethereum-rpc.publicnode.com；
Uniswap V3 factory canonical
0x1F98431c8aD98523631AE4a59f267346ea31F984（比较小写）
getCode 24536 bytes；getPool(WETH 0xC02aaA39…6Cc2,
USDC 0xA0b86991…eB48, fee=3000) 返回
0x8ad599c3a0ff1de082011efddc58f1908eb6e6d8；近期 5000 块
PoolCreated 日志 18 条可抓。

## 实现

- v3pools.js V3_CHAINS：默认 bnb 完全不变（chain-v3-pools/
  collector-chain-v3-pools/bscscan/PancakeSwap V3 新池子）；
  eth 独立 eth-v3-pools/collector-eth-v3-pools/etherscan/
  「Ethereum Uniswap V3 新池子」，chainId 1。
- decodePoolCreatedLog(log, chainKey) 只认本链 factory，
  错链 wrong_chain blocked。
- 脚本 --chain=eth（非法 BLOCKED exit 2），ETH_RPC_HTTPS
  否则默认 ethereum-rpc.publicnode.com。
- 只做 V3 pool，不做 launchpad/GoPlus。

## 测试与真实 dry-run（2026-12-27）

- 新增测试：chainId=1、跨链工厂拒绝、游标/health 独立、
  同范围 duplicate、bnb 不回归。
- 真实 dry-run --chain=eth --lookback=5000 --chunk=1000
  --limit=50：PASS/ok，区间 26717431–26722430，
  fetched 18 / kept 18 / created 18 / failed 0，样本 pool
  0x46a74a4c… fee100、0x214e13c4… fee3000、0xf7736026…
  fee3000；同范围复跑 duplicate_raw 18 幂等；cursor
  eth-v3-pools=26722430。未写真库。

## 主管真库验收（2026-12-27）

--run --chain=eth --from-block=26717431 --to-block=26722430
--chunk=1000 --limit=100 PASS/ok：head 26722438，fetched 18 /
kept 18 / created 18 / failed 0，events id 106–123 chain=eth
标题 Ethereum Uniswap V3 新池子，source eth-v3-pools；
source_cursors eth-v3-pools/eth last_block=26722430；
system_health id50/id51 collector-eth-v3-pools ok；同范围
复跑 duplicate_raw 18 / created 0 幂等。
