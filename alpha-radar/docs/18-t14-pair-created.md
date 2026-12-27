# T14 链上日志第一项：PancakeSwap V2 Factory PairCreated 新交易对采集（2026-12-27）

Task ID: T14
Task Name: 阶段2 链上日志第一项（PancakeSwap V2 PairCreated）
任务目标: 核实官方工厂地址与 PairCreated ABI/topic 后，实现只读 eth_getLogs 采集（publicnode HTTPS、限速小范围、失败退避），txHash+logIndex 幂等，经 ingest 落 raw_items -> Event -> Project；只采集不 evaluate/notify
依赖任务: T13 PASS（58ce540，主管真库联调验收通过；本提交回填 docs/17 联调结果与提交号）

## 核验据（2026-12-27 实查，核验通过才硬编码）

- 工厂地址 0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73：BscScan 标注 "PancakeSwap: Factory v2"，合约名 PancakeFactory、编译器 v0.5.16、源码/ABI 已验证，ABI 含 PairCreated（indexed token0/token1、pair、uint256）。https://bscscan.com/address/0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73
- 官方文档 Factory v2：Contract name PancakeFactory，event PairCreated(address indexed token0, address indexed token1, address pair, uint)，createPair 触发，末尾 uint 为 allPairs 序号（1 起）。https://pancake-developer-git-docs-pcsx-base.pancake.run/contracts/v2/factory-v2
- topic0 = keccak256("PairCreated(address,address,address,uint256)") = 0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9（多源一致，并经下方真实日志解码实证）。https://docs.rs/gweiyser/latest/gweiyser/protocols/uniswap/v2/gen/IUniswapV2Factory/struct.PairCreated.html

实施内容:
- src/pairs.js：decodePairCreatedLog 纯函数（工厂地址+topic0 双重过滤，removed/畸形/非目标 log 返回 null；token0/token1 取 topics、pair/pairIndex 取 data）；collectPairs（chainId 校验 56、finalized 决定 confirmation、eth_getLogs 按 100 块分片顺序抓取、片间延迟 1.1s、429/-32005/超时指数退避重试 2 次、游标只推进连续成功区间、limit 截断标 degraded）
- 入库口径：sourceName=chain-pairs、sourceType=onchain、sourceGrade=A、chain=bnb、module=onchain_radar、eventType=liquidity、contractAddress=pair（强键 chain_contract）、projectName=pair 地址、标题只陈述 token0/token1/pair 地址不编造币名符号、sourceUrl=https://bscscan.com/tx/<txHash>、externalId=<txHash>:<logIndex>、payload 保留原始 topics/data 与解码字段；health component=collector-chain-pairs、cursor chain-pairs
- scripts/collect-pairs.mjs：默认干跑真抓取+内存入库并同范围复跑验幂等，--run 真库（无 env BLOCKED），--lookback/--from-block/--to-block/--limit；端点 env BNB_RPC_HTTPS 缺省 publicnode（dataseed 拒 getLogs，见 docs/17）
修改文件: alpha-radar/src/pairs.js、src/chain.js（http 错误带 rpc message）、test/pairs.test.mjs、scripts/collect-pairs.mjs、scripts/check.mjs、README.md、docs/17 回填、本报告；未改站点/launchpad/DDL，未碰私钥
测试用例: 解码 token0/token1/pair/pairIndex、非目标过滤（错工厂/错 topic/removed/畸形）、采集落 raw/Event/Project 字段口径、同范围复跑 duplicate_raw、429 退避重试成功（2s/4s）、限流耗尽 blocked 且游标不推进 + 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/collect-pairs.mjs --lookback=1000；node alpha-radar/scripts/collect-pairs.mjs --lookback=100；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；真实干跑 fetched=kept、created>0、复跑全 duplicate、health/cursor 写入；限流如实 blocked/degraded；CHECK OK；守卫 EXIT:0
实际结果: tests 90 / pass 90 / fail 0（新增 4 + 既有 86）；真实干跑 --lookback=100 PASS/ok：区间 141781394–141781493，fetched 10 / kept 10 / filtered 0 / created 10 / failed 0，同范围复跑 duplicate_raw 10 / created 0，health collector-chain-pairs=ok、cursor chain-pairs=141781493，内存 raw/events/projects 10/10/10；样本 pair 0x901c23c3…（block 141781407）、0x1f71eddc…（141781411）、0x067448c5…（141781413）。先行 --lookback=1000 首跑首片 429 限流如实 blocked（退避重试后仍限流、游标未推进），同范围第二跑 ok fetched 82 / created 82（1000 块约 82 个新对，建对频率高）；CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出与核验据 URL（2026-12-27 本机实测，Node v24.22.1）
Git Commit: bdecda3
状态: PASS（主管真库联调验收通过，2026-12-27）：Windows 本机 BNB_RPC_HTTPS=https://bsc-rpc.publicnode.com 跑 collect-pairs.mjs --lookback=100 --run 两轮——run1 区间 141781769–141781868，fetched 8 / kept 8 / created 8 / duplicate_raw 0 / failed 0，PASS/ok，样本 pair 0x7f7e182c…、0xe778c08e…、0x5c08474d…；同范围复跑 run2 fetched 8 / kept 8 / created 0 / duplicate_raw 8 / failed 0，幂等 PASS；Supabase 实查 raw_items 32→40、events 31→39、projects 31→39、system_health 26→28（两条 collector-chain-pairs=ok），source_cursors 新增 chain-pairs last_block=141781868；新行 source_type=onchain、external_id=<txHash>:<logIndex>、source_url 指向 bscscan tx、payload 含 pair/token0/token1/pairIndex 等原始字段；单测 90/90，提交 bdecda3 已核对。

## 主管真库联调清单（已执行，结果见状态段）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY；BNB_RPC_HTTPS 建议 publicnode（dataseed 拒 getLogs 会如实 blocked），值不回聊天。

1. `node alpha-radar/scripts/collect-pairs.mjs --lookback=100 --run` → 预期 status=PASS、exit 0：result.status ok/degraded、counts.failed=0、cursor.source_name=chain-pairs。
2. 同范围再跑（用上轮 fromBlock/toBlock：--from-block=<from> --to-block=<to> --run）→ 预期 duplicate_raw=kept、created=0。
3. Supabase 实查：raw_items 新增 source_name=chain-pairs 行（external_id=<tx>:<logIndex>、chain=bnb），events/projects 同步新增，system_health 新增 collector-chain-pairs、source_cursors 新增/更新 chain-pairs。
4. 若 blocked（限流）：回传 error 原文，间隔后重试，不当链上无新对。
