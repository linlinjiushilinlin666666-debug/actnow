# T40 多链第一步：Base PancakeSwap V2 新交易对（缺口8）

- 日期: 2026-12-27
- 状态: PASS（主管验收通过，真库已验收）。
- Git Commit: 1d02f49（主管已核对，T40 验收通过）

## 主管已核验证据（非猜地址）

Base chainId 8453（0x2105），RPC https://base-rpc.publicnode.com；
PancakeSwap V2 factory Base
0x02a84c1b3bbd7401a5f7fa98a384ebc70bb5749e（getCode 14075
bytes；getPair(WETH 0x4200…0006, USDC 0x8335…2913) 返回
0x79474223aedd0339780bacce75abda0be84dcbf9；近期 5000 块
PairCreated 日志 6 条；与 Base 上 PancakeSwap V2 第三方/
浏览器标注一致）。

## 实现

- src/pairs.js PAIR_CHAINS 配置：默认 bnb 行为完全不变
  （chain-pairs/collector-chain-pairs/bscscan）；base 独立
  sourceName=base-pairs、component=collector-base-pairs、
  cursor base-pairs/chain=base、basescan.org/tx、标题前缀
  「Base PancakeSwap V2 新交易对」。
- decodePairCreatedLog(log, chainKey) 只接受对应链 factory，
  两链日志绝不串；collectPairs chain 参数校验 chainId
  （base 0x2105，错链 wrong_chain blocked）。
- scripts/collect-pairs.mjs --chain=base（默认 bnb，非法
  BLOCKED exit 2）；RPC BASE_RPC_HTTPS（config 可选变量）
  否则默认 base-rpc.publicnode.com；--run 写 base 同现有逻辑。
- 本轮不做 V3/launchpad/GoPlus Base；GoPlus 候选仍只 bnb
  token 事件（T39），Base liquidity 不入安全检查。

## 测试与真实 dry-run（2026-12-27）

- 新增测试：Base chainId/工厂隔离双向拒绝、wrong chainId
  0x38 vs 0x2105、sourceName/component/cursor 独立、
  Base 同范围 duplicate、默认 bnb 不变。
- 真实 dry-run --chain=base --lookback=5000 --chunk=1000
  --limit=20：PASS/ok，区间 75958137–75963136，fetched 8 /
  kept 8 / created 8 / failed 0，样本 pair
  0xae39e853…（WETH 对）、0x2802e05e…、0x35f44050…；
  同范围复跑 duplicate_raw 8 幂等；memory raw/events/
  projects 各 8，health collector-base-pairs ok，cursor
  base-pairs last_block=75963136。未写真库。

## 主管真库验收（2026-12-27）

--run --chain=base --lookback=5000 --chunk=1000 --limit=20
PASS/ok：区间 75958662–75963661，head 75963661，fetched 9 /
kept 9 / created 9 / failed 0，新事件 id 59–67 chain=base，
source base-pairs；source_cursors base-pairs/base
last_block=75963661；system_health id46 collector-base-pairs
ok；同范围复跑 duplicate_raw 9 / created 0 幂等。
