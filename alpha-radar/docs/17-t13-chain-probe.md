# T13 BNB Chain 链上 RPC 只读核验与最小探针（2026-12-27）

Task ID: T13
Task Name: 阶段2 链上前置：BNB Chain RPC 只读核验与最小探针
任务目标: 实测 eth_chainId/eth_blockNumber/最新块时间与延迟/eth_getLogs 小范围能力/WSS 连接与断开重连；探针结果写 system_health（component=chain-probe）与 source_cursors（chain-bnb）；不产生 raw_items/Event/Project、不 evaluate/notify；失败如实标 blocked/degraded；不写死任何工厂地址/ABI
依赖任务: T12 PASS（fabf259，主管真库联调验收通过；本提交回填 docs/16 联调结果与提交号）
实施内容:
- src/chain.js：rpcCall（超时分类 timeout/http/rpc_error/bad_shape/wrong_chain，端点只报 host 不回显带 key 的 URL）；probeHttps（chainId 必须 0x38=56、head、最新块时间/块龄、finalized 块与 lag、延迟、单块 eth_getLogs 能力检查——零地址过滤仅验接口能力、非项目合约）；probeWss（连接→eth_chainId→断开→重连→再请求，单次限流不判死、两次全败才 blocked）；runChainProbe（汇总 ok/degraded/blocked，写 health chain-probe + cursor chain-bnb，游标回退如实报 cursor_regression 不覆盖）
- scripts/chain-probe.mjs：默认 dry-run 真探针+内存 health/cursor；--run 真库（无 env 时探针照跑只读、DB 写入 BLOCKED 明示）；端点取 BNB_RPC_HTTPS/BNB_RPC_WSS env，缺省备选 bsc-dataseed.binance.org / wss://bsc-rpc.publicnode.com
修改文件: alpha-radar/src/chain.js、test/chain.test.mjs、scripts/chain-probe.mjs、scripts/check.mjs、README.md、docs/16 回填、本报告；未改站点/launchpad/DDL，未碰私钥，无工厂地址/ABI
测试用例: HTTPS 正常链路（chainId/head/块龄/finalized lag/getLogs）、getLogs 限流降级不判死、错链 blocked、超时分类、WSS 限流后重连 degraded/双 ok/双败 blocked、runChainProbe 只写 health+cursor 零 raw/Event/Project、游标回退保护 + 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/chain-probe.mjs；BNB_RPC_HTTPS=https://bsc-rpc.publicnode.com node alpha-radar/scripts/chain-probe.mjs；node alpha-radar/scripts/chain-probe.mjs --run；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；真实探针 chainId=56、head 与块龄有值、health/cursor 写入内存、raw/Event/Project 恒 0；getLogs/WSS 失败如实 degraded/blocked 带错误；--run 无 env BLOCKED；CHECK OK；守卫 EXIT:0
实际结果: tests 86 / pass 86 / fail 0（新增 5 + 既有 81）；默认备选端点真实探针 PASS/degraded：bsc-dataseed chainId 56、head 141780358、块龄 0 秒、finalized lag 1 块、延迟 chainId 593ms/blockNumber 89ms/latestBlock 90ms，eth_getLogs 单块零地址过滤被拒（-32005 limit exceeded，该端点 getLogs 不可用）；WSS publicnode 两次连接+请求均 ok（open 331/479ms）；health chain-probe=degraded、cursor chain-bnb=141780358，raw/events/projects 0/0/0。publicnode HTTPS 对照：间隔调用时 getLogs 能力实测通（地址数组过滤单块返回 0 条、topics 过滤单块返回 877 条），但连续调用触发限流（http_429、WSS 单次 error、再跑整源 blocked），公共端点限流是真实约束，探针均如实标 degraded/blocked 未掩盖；--run 本机无 env BLOCKED；CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出（2026-12-27 本机实测，Node v24.22.1；两 HTTPS 端点先行实测 chainId 均为 0x38、head 约 141,780,217–141,780,374、块龄约 0–1 秒）
Git Commit: 58ce540
状态: PASS（主管真库联调验收通过，2026-12-27）：Windows 本机 chain-probe.mjs --run 两次——第 1 次 env BNB_RPC_HTTPS=bsc-dataseed 本机直连超时，如实写入 chain-probe=down 留审计，WSS publicnode 两次 ok；第 2 次覆盖 BNB_RPC_HTTPS=https://bsc-rpc.publicnode.com，探针 status=ok：chainId=56、head=141780920、blockTime=2026-12-27T11:02:35Z、块龄 0s、finalized lag 0、eth_getLogs 单块零地址过滤 ok（count=0）、延迟 chainId 2236/blockNumber 2056/latestBlock 363/getLogs 369ms，WSS 两次 ok（open 473/493ms、latency 794/834ms）；health chain-probe=ok、cursor chain-bnb last_block=141780920；Supabase 实查 raw_items 32、events 31、projects 31 均不变，system_health 26（含探针 2 行与此前 X 源健康行）；单测 86/86，提交 58ce540 已核对。

## 对 T14 的输入（不预设结论）

- bsc-dataseed：核心只读（chainId/head/块/finalized）稳定，但 eth_getLogs 被拒，不能作日志源。
- publicnode：getLogs 能力存在（地址过滤可用），但公共限流明显，日志订阅须退避/限速，长期可能需专用 RPC（主管侧 env 端点为准）。
- WSS publicnode：连接与重连可用，偶发限流错误，订阅实现须带重连与补扫（游标 chain-bnb 已就位）。
- 工厂地址/ABI 仍待 T14 按已核验合约逐个接入，本轮未写死任何地址。

## 主管真库联调清单（已执行，结果见状态段）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY（及 BNB_RPC_HTTPS/BNB_RPC_WSS，如用备选端点可不注入），值不回聊天。

1. `node alpha-radar/scripts/chain-probe.mjs --run` → 预期 status=PASS、exit 0：result.status ok/degraded、health.component=chain-probe、cursor.source_name=chain-bnb 且 last_block 为当前 head 附近。
2. Supabase 实查：system_health 新增 chain-probe 行（status 与 error 与探针一致）、source_cursors 新增/更新 chain-bnb；raw_items/events/projects 行数不变。
3. 若 result.status=blocked：回传 https/wss error 原文（不含带 key 的 URL）定位，不当链上无活动。
