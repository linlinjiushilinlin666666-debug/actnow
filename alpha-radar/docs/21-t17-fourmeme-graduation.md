# T17 four.meme 毕业/迁移：TokenManager2 LiquidityAdded 事件采集（2026-12-27）

Task ID: T17
Task Name: 阶段2 链上日志第四项（four.meme 毕业迁移）
任务目标: 核实 four.meme 毕业/迁移事件后，复用 T14/T15/T16 eth_getLogs 分片/延迟/429 退避/head 竞态重试/幂等/游标模式只读采集入库；不 evaluate/notify
依赖任务: T16 PASS（fdb8adf，主管验收通过，token_create 偏差接受；本提交回填 docs/20 真库联调结果与提交号）

## 选型与核验据（2026-12-27 实查，核验通过才硬编码）

- 官方文档仓集成指南「Migration and External Market Routing」：迁移后 getTokenInfo.liquidityAdded=true，V2 发出 TradeStop(token) 与 LiquidityAdded(base, tokenAmountToLp, quote, funds)，第二参数是加入 LP 的代币数量（非内盘剩余 offers）。https://raw.githubusercontent.com/four-meme-community/fourmeme-docs/main/docs/integration-guide.md
- 选 LiquidityAdded 而非 TradeStop：前者携带代币地址 + 入 LP 代币量 + quote + funds（毕业规模信号），后者只有 token；两者同 tx 出现，采一个即可避免重复事件。Bitquery four.meme 监听指南亦以 LiquidityAdded 为毕业事件（同 tx 创建 PancakeSwap 池）。https://www.bitquery.io/blog/fourmeme-pancakeswap-new-token-listener
- 签名 LiquidityAdded(address,uint256,address,uint256)，topic0 = 0xc18aa71171b358b706fe3dd345299685ba21a5316c66ffa9e319268b033c44b0：本地纯 Python keccak256 计算，该实现先以已知 TokenCreate topic0 0x396d5e90…ad20 验证通过（计算值与链上一致），再算本 topic 并经真实日志命中实证。
- 真实日志实证（2026-12-27 eth_getLogs，block 141783593，tx 0xc221c0bc…）：topics 仅 topic0（无 indexed），data 4 字 base=0x793d2051dd1fa3399ae07e949e72cd0814bb4444、tokenAmountToLp=200000000000000000000000000（2 亿枚）、quote=零地址（集成指南：quote=address(0) 为原生 BNB）、funds=16695279999019999996 wei（约 16.70 BNB），与毕业加池口径自洽。毕业稀疏：5000 块仅 1 条；20000 块范围被公共端点 archive 限制拒绝（-32602，如实记录，默认回看 5000 分片 1000）。
- 合约 TokenManager2 0x5c952063c7fc8610FFDB798152D69F0B9550762b（同 T16 核验），BscScan：https://bscscan.com/address/0x5c952063c7fc8610FFDB798152D69F0B9550762b

## eventType 选型

用既有枚举 migration：该事件标记内盘完成并迁移至 PancakeSwap 开盘；liquidity 已用于 T14/T15 交易对/池子创建。未碰 DDL、未扩枚举。

实施内容:
- src/launchpad-grad.js：decodeLiquidityAddedLog 纯函数（合约+topic0 双过滤、topics 须恰 1 个、data 须恰 4 字、base/quote 地址字校验、uint256 大数转字符串）；collectLaunchpadGrad 复用分片/片间延迟/429 与 head 竞态退避/游标连续推进/limit 截断标 degraded，默认 lookback 5000、chunk 1000（毕业稀疏）
- 入库口径：sourceName=chain-launchpad-grad、sourceType=onchain、sourceGrade=A、chain=bnb、module=onchain_radar、eventType=migration、contractAddress=base、projectName=base 代币地址、标题只陈述 base/tokenAmountToLp/quote/funds、externalId=<txHash>:<logIndex>、sourceUrl=bscscan tx、payload 保留原始 topics/data 与解码字段；health collector-chain-launchpad-grad、cursor chain-launchpad-grad
- scripts/collect-launchpad-grad.mjs：默认干跑真抓取+内存入库并同范围复跑验幂等，--run 真库，--lookback/--from-block/--to-block/--chunk/--limit
修改文件: alpha-radar/src/launchpad-grad.js、test/launchpad-grad.test.mjs、scripts/collect-launchpad-grad.mjs、scripts/check.mjs、README.md、docs/20 回填、本报告；未改站点/launchpad/DDL，未碰私钥
测试用例: 解码 base/tokenAmountToLp/quote/funds、非目标过滤（错合约/错 topic/topics>1/removed/畸形）、采集字段口径与复跑 duplicate、429 退避重试成功与耗尽 blocked 游标不推进 + 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/collect-launchpad-grad.mjs；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；真实干跑 fetched=kept、created>0、复跑全 duplicate；CHECK OK；守卫 EXIT:0
实际结果: tests 102 / pass 102 / fail 0（新增 4 + 既有 98）；真实干跑默认参数 PASS/ok：区间 141779377–141784376，fetched 1 / kept 1 / filtered 0 / created 1 / failed 0，同范围复跑 duplicate_raw 1 / created 0，health collector-chain-launchpad-grad=ok、cursor chain-launchpad-grad=141784376，内存 raw/events/projects 1/1/1；样本即核验据真实毕业日志（block 141783593，base 0x793d2051…4444，funds 约 16.70 BNB）。CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出与核验据 URL（2026-12-27 本机实测，Node v24.22.1）
Git Commit: 94b1002
状态: PASS（主管真库联调 PASS、验收通过，2026-12-27）：真库 run1 默认参数 --run 区间 141780074–141785073，PASS/ok，fetched 1 / kept 1 / filtered 0 / created 1 / duplicate_raw 0 / failed 0（唯一样本 base 0x793d2051dd1fa3399ae07e949e72cd0814bb4444、tokenAmountToLp 200000000000000000000000000、quote 零地址、funds 16695279999019999996、block 141783593、tx 0xc221c0bc0c80c5e5c11444f1af2f16f2ed3f2c0c3618edcb2cd63887d8bd5830）；run2 同范围 PASS/ok fetched 1 / kept 1 / created 0 / duplicate_raw 1 / failed 0，幂等通过；Supabase 实查 raw_items 49→50、events 48→49、projects 48→49、system_health 32→34（两条 collector-chain-launchpad-grad=ok，checked_at 11:33:39Z/11:34:10Z），source_cursors 新增 chain-launchpad-grad last_block=141785073；raw_items 新行 id 96，external_id=0xc221c0bc…:37，events id 57 event_type=migration，projects id 49 name=base 地址；云主机核对远端 94b1002，单测 102/102 pass。本轮到 T17 为止，T18 等主管/用户定范围。

## 主管真库联调清单（已执行，结果见状态段）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY；BNB_RPC_HTTPS 建议 publicnode，值不回聊天。毕业稀疏，kept 可为 0 属真实无毕业。

1. `node alpha-radar/scripts/collect-launchpad-grad.mjs --run`（默认 lookback 5000/chunk 1000）→ 预期 status=PASS、exit 0：result.status ok/degraded、counts.failed=0、cursor.source_name=chain-launchpad-grad。
2. 同范围再跑（--from-block=<from> --to-block=<to> --chunk=1000 --run）→ 预期 duplicate_raw=kept、created=0。
3. Supabase 实查：raw_items 新增 source_name=chain-launchpad-grad 行，events event_type=migration，projects 同步，system_health 新增 collector-chain-launchpad-grad、source_cursors 新增/更新 chain-launchpad-grad。
4. 若 blocked（限流/archive）：回传 error 原文，间隔后重试或缩小 lookback，不当无毕业。
