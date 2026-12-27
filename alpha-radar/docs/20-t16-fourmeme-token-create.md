# T16 BSC 发射台：four.meme TokenManager2 TokenCreate 新代币创建采集（2026-12-27）

Task ID: T16
Task Name: 阶段2 链上日志第三项（four.meme TokenCreate）
任务目标: 核实 four.meme 代币创建合约与事件后，复用 T14/T15 eth_getLogs 分片/延迟/429 退避/幂等/游标模式只读采集入库；不 evaluate/notify，不编造信息
依赖任务: T15 PASS（71814c7，主管验收通过；本提交回填 docs/19 真库联调结果与提交号）

## 核验据（2026-12-27 实查，核验通过才硬编码）

- 合约 TokenManager2 (BSC) 0x5c952063c7fc8610FFDB798152D69F0B9550762b：four-meme-community/fourmeme-docs 集成指南地址表（V2 创建并交易 2024-09-05 后代币，V1 不再用于新发射）与创建指南（createToken -> TokenCreate event，新代币只在 V2 创建）。https://raw.githubusercontent.com/four-meme-community/fourmeme-docs/main/docs/integration-guide.md ；https://github.com/four-meme-community/fourmeme-docs/blob/HEAD/docs/create-guide.md
- 事件 TokenCreate，requestId 来自该事件（集成指南原文）；topic0 = 0x396d5e902b675b032348d3d2e9517ee8f0c4a926603fbc075d3d282ff00cad20，creator=data word0、token=data word1（多条 Dune 解码一致）。https://dune.com/queries/8624733
- 真实日志布局实证（2026-12-27 本机 eth_getLogs，block 141783313）：topics 仅 topic0（无 indexed 参数），data 8 个头字 + 2 个 ABI string：TokenCreate(address creator, address token, uint256 requestId, string name, string symbol, uint256 totalSupply, uint256 launchTime, uint256 launchFee)；样本 creator 0x17bb3f84…、token 0x0ab31102…4444、requestId 103497646、totalSupply 1e27、name 3 个汉字、symbol "4Cat"，解码自洽。
- BscScan 合约页：https://bscscan.com/address/0x5c952063c7fc8610FFDB798152D69F0B9550762b

## 口径偏差说明（eventType）

主管口径 eventType=token_launch 不在现有枚举内：DDL 注释与 ingest EVENT_TYPES 均为 token_create（ido|fair_launch|listing|launchpool|points|contract_deploy|token_create|nft_mint|liquidity|migration|testnet|ai_agent|other），且本轮不碰 DDL。故入库用既有语义值 token_create，未擅自扩枚举；如需 token_launch 请主管批 DDL/枚举变更后另行迁移。

实施内容:
- src/launchpad.js：decodeTokenCreateLog 纯函数（合约+topic0 双过滤、topics 须恰 1 个、ABI string 偏移/长度/UTF-8 严格校验、creator/token 地址字校验、uint256 大数转字符串防精度丢失）；collectLaunchpad 复用 T14/T15 分片/片间延迟/429 指数退避/游标连续推进/limit 截断标 degraded
- src/pairs.js：rpcWithRetry 可重试条件新增 "beyond current head"（真实干跑首跑撞节点 head 落后 blockNumber 1 块的竞态 -32602，退避重试即可恢复，三采集器共用）
- 入库口径：sourceName=chain-launchpad、sourceType=onchain、sourceGrade=A、chain=bnb、module=onchain_radar、eventType=token_create（见偏差说明）、contractAddress=token、projectName=token 地址、标题只陈述链上 name/symbol/token/creator、externalId=<txHash>:<logIndex>、sourceUrl=bscscan tx、payload 保留原始 topics/data 与解码字段（requestId/totalSupply/launchTime/launchFee 等）；health collector-chain-launchpad、cursor chain-launchpad
- scripts/collect-launchpad.mjs：默认干跑真抓取+内存入库并同范围复跑验幂等，--run 真库，--lookback（默认 100）/--from-block/--to-block/--chunk/--limit
修改文件: alpha-radar/src/launchpad.js、src/pairs.js、test/launchpad.test.mjs、scripts/collect-launchpad.mjs、scripts/check.mjs、README.md、docs/19 回填、本报告；未改站点/launchpad/DDL，未碰私钥
测试用例: 解码 creator/token/requestId/name（中文 UTF-8）/symbol/totalSupply、非目标过滤（错合约/错 topic/topics>1/removed/畸形）、采集字段口径与复跑 duplicate、429 退避重试成功与耗尽 blocked 游标不推进 + 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/collect-launchpad.mjs --lookback=1000 --chunk=1000；node alpha-radar/scripts/collect-launchpad.mjs --lookback=200 --chunk=200；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；真实干跑 fetched=kept、created>0、复跑全 duplicate；CHECK OK；守卫 EXIT:0
实际结果: tests 98 / pass 98 / fail 0（新增 4 + 既有 94）；真实干跑 --lookback=200 --chunk=200 PASS/ok：区间 141783327–141783526，fetched 3 / kept 3 / filtered 0 / created 3 / failed 0，同范围复跑 duplicate_raw 3 / created 0，health collector-chain-launchpad=ok、cursor chain-launchpad=141783526，内存 raw/events/projects 3/3/3；样本 token 0xeef3a8eb…ffff name/symbol=量印 requestId 103497648、0xa3d36bf2…ffff 五爪金龙 requestId 103497650。先行 --lookback=1000 首跑撞 head 竞态 -32602 如实 blocked（已修可重试条件），同范围第二跑 fetched/created 16（four.meme 建币约 16/1000 块）。CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出与核验据 URL（2026-12-27 本机实测，Node v24.22.1）
Git Commit: fdb8adf
状态: PASS（主管验收通过，eventType 用既有 token_create 偏差接受、不扩枚举，2026-12-27）：真库 run1 --lookback=200 --chunk=200 --run 区间 141783530–141783729，PASS/ok，fetched 6 / kept 6 / filtered 0 / created 6 / duplicate_raw 0 / failed 0（样本 0xd6aed41f…ffff「量子猫」requestId 103497652、0x58fb9b4f…ffff「量印」103497654、0x55478b1e…ffff「量印」103497653、0x95227ed2…ffff「Matchengine Raft」103497655、0xed69fd96…ffff「量子猫」103497657、0x97ebad21…ffff「量子猫」103497658；totalSupply 均 1e27、launchTime 0、launchFee 0）；run2 同范围 PASS/ok fetched 6 / kept 6 / created 0 / duplicate_raw 6 / failed 0，幂等通过；Supabase 实查 raw_items 43→49、events 42→48、projects 42→48、system_health 30→32（两条 collector-chain-launchpad=ok，checked_at 11:23:37Z/11:24:15Z），source_cursors 新增 chain-launchpad last_block=141783729；raw_items 新行 id 84–89，external_id=<txHash>:<logIndex>（77/552/340/385/468/811），events event_type=token_create，projects name=token 地址；云主机核对远端 fdb8adf，单测 98/98 pass。

## 主管真库联调清单（已执行，结果见状态段）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY；BNB_RPC_HTTPS 建议 publicnode，值不回聊天。

1. `node alpha-radar/scripts/collect-launchpad.mjs --lookback=200 --chunk=200 --run` → 预期 status=PASS、exit 0：result.status ok/degraded、counts.failed=0、cursor.source_name=chain-launchpad。
2. 同范围再跑（--from-block=<from> --to-block=<to> --chunk=200 --run）→ 预期 duplicate_raw=kept、created=0。
3. Supabase 实查：raw_items 新增 source_name=chain-launchpad 行，events event_type=token_create，projects 同步，system_health 新增 collector-chain-launchpad、source_cursors 新增/更新 chain-launchpad。
4. 若 blocked（限流）：回传 error 原文，间隔后重试，不当无新代币。
