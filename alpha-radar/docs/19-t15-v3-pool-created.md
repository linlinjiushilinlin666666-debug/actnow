# T15 链上日志第二项：PancakeSwap V3 Factory PoolCreated 新池子采集（2026-12-27）

Task ID: T15
Task Name: 阶段2 链上日志第二项（PancakeSwap V3 PoolCreated）
任务目标: 核实 V3 工厂地址与 PoolCreated ABI/topic 后，复用 T14 限速/退避/幂等/游标模式 eth_getLogs 解码入库；只采集不 evaluate/notify
依赖任务: T14 PASS（bdecda3，主管真库联调验收通过；本提交回填 docs/18 联调结果与提交号）

## 核验据（2026-12-27 实查，核验通过才硬编码）

- 工厂地址 0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865：PancakeSwap 官方文档地址页所列 V3 Factory（各链同址），BscScan 合约页 https://bscscan.com/address/0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865 ；多源一致（Bitquery V3 数据集只保留该工厂 PoolCreated、Eco Docs BNB Chain factory 同址）。
- 官方文档 PancakeV3Factory：createPool(tokenA, tokenB, fee)、getPool、feeAmountTickSpacing。https://pancake-developer-git-docs-pcsx-base.pancake.run/contracts/v3/pancakev3factory
- ABI（IPancakeV3Factory 接口）：event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)。https://vscode.blockscan.com/bsc/0x0bfbcf9fa4f9c56b0f40a671ad40e0805a091865
- topic0 = keccak256("PoolCreated(address,address,uint24,int24,address)") = 0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118（多源一致，并经下方真实日志解码实证）。

实施内容:
- src/v3pools.js：decodePoolCreatedLog 纯函数（工厂+topic0 双过滤、topics 须 4 个、fee uint24 上限校验、tickSpacing int24 符号扩展解码、pool 取 data 第二字）；collectV3Pools 复用 T14 分片/片间延迟/429 指数退避/游标连续推进/limit 截断标 degraded（rpcWithRetry 自 pairs.js 导出复用）
- 入库口径：sourceName=chain-v3-pools、sourceType=onchain、sourceGrade=A、chain=bnb、module=onchain_radar、eventType=liquidity、contractAddress=pool、projectName=pool 地址、标题只陈述 token0/token1/fee/tickSpacing/pool 不编币名、externalId=<txHash>:<logIndex>、sourceUrl=bscscan tx、payload 保留原始 topics/data 与解码字段；health collector-chain-v3-pools、cursor chain-v3-pools
- scripts/collect-v3-pools.mjs：默认干跑真抓取+内存入库并同范围复跑验幂等，--run 真库，--lookback（默认 100）/--from-block/--to-block/--limit/--chunk；collect-pairs.mjs 同步加 --chunk
修改文件: alpha-radar/src/v3pools.js、src/pairs.js（导出重试助手）、test/v3pools.test.mjs、scripts/collect-v3-pools.mjs、scripts/collect-pairs.mjs、scripts/check.mjs、README.md、docs/18 回填、本报告；未改站点/launchpad/DDL，未碰私钥
测试用例: 解码 token0/token1/fee/tickSpacing（含负值符号扩展）/pool、非目标过滤（V2 工厂地址/topics 不足/fee 溢出/removed/畸形）、采集字段口径与复跑 duplicate、429 退避重试成功与耗尽 blocked 游标不推进 + 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/collect-v3-pools.mjs --lookback=1000；node alpha-radar/scripts/collect-v3-pools.mjs --lookback=5000 --chunk=1000；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；真实干跑 fetched=kept、created>0、复跑全 duplicate；无池区间如实 0 条不编造；CHECK OK；守卫 EXIT:0
实际结果: tests 94 / pass 94 / fail 0（新增 4 + 既有 90）；真实干跑 --lookback=5000 --chunk=1000 PASS/ok：区间 141777729–141782728，fetched 2 / kept 2 / filtered 0 / created 2 / failed 0，同范围复跑 duplicate_raw 2 / created 0，health collector-chain-v3-pools=ok、cursor chain-v3-pools=141782728，内存 raw/events/projects 2/2/2；样本同 tx 两池 fee=100 tickSpacing=1（pool 0x1b0b49e3…、0xb262634a…，block 141780678）。V3 建池远稀于 V2：先行 --lookback=1000 真实 0 池（fetched 0，如实记录），复跑末片 429 标 degraded；单次 5000 块范围 eth_getLogs 实测可通。CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出与核验据 URL（2026-12-27 本机实测，Node v24.22.1）
Git Commit: 71814c7
状态: PASS（主管验收通过，2026-12-27）：真库 run1 --lookback=5000 --chunk=1000 --run 区间 141778102–141783101，PASS/ok，fetched 3 / kept 3 / filtered 0 / created 3 / duplicate_raw 0 / failed 0（样本 pool 0x1b0b49e3… fee 100、0xb262634a… fee 100 同 block/tx 141780678，0x45ed38e3… fee 2500 tickSpacing 50 block 141782960）；run2 同范围 PASS/ok fetched 3 / kept 3 / created 0 / duplicate_raw 3 / failed 0，幂等通过；Supabase 实查 raw_items 40→43、events 39→42、projects 39→42、system_health 28→30（两条 collector-chain-v3-pools=ok，checked_at 11:18:54Z/11:19:24Z），source_cursors 新增 chain-v3-pools last_block=141783101；raw_items 新行 id 78/79/80，source_name=chain-v3-pools、external_id=<txHash>:<logIndex>（303/305/415）、payload 含原始与解码字段；云主机核对远端 71814c7，单测 94/94 pass。

## 主管真库联调清单（已执行，结果见状态段）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY；BNB_RPC_HTTPS 建议 publicnode，值不回聊天。V3 建池稀疏，建议回看 5000 块：

1. `node alpha-radar/scripts/collect-v3-pools.mjs --lookback=5000 --chunk=1000 --run` → 预期 status=PASS、exit 0：result.status ok/degraded、counts.failed=0、cursor.source_name=chain-v3-pools（kept 可为 0，属真实无新池）。
2. 同范围再跑（--from-block=<from> --to-block=<to> --chunk=1000 --run）→ 预期 duplicate_raw=kept、created=0。
3. Supabase 实查：raw_items 新增 source_name=chain-v3-pools 行，events/projects 同步，system_health 新增 collector-chain-v3-pools、source_cursors 新增/更新 chain-v3-pools。
4. 若 blocked（限流）：回传 error 原文，间隔后重试，不当链上无新池。
