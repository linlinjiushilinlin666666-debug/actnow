# T18 测试网 RPC 只读探针：BSC Testnet + opBNB Testnet（2026-12-27）

Task ID: T18
Task Name: 阶段2 测试网源补齐（公开 RPC 免密钥）
任务目标: 双测试网只读探针，chainId 严格校验，health/cursor 落库，不产生 raw/Event/Project，不 evaluate/notify
依赖任务: T17 PASS（94b1002，docs/21 回填提交 6a4af6a）

## 核验据（2026-12-27 本机实测）

- BSC Testnet：https://bsc-testnet-rpc.publicnode.com ，eth_chainId=0x61（97，与预期一致），真实干跑 head 150912612、块龄 0s、finalized lag 0、单块零地址 eth_getLogs ok。
- opBNB Testnet：https://opbnb-testnet-rpc.publicnode.com ，eth_chainId=0x15eb（5611，与预期一致），真实干跑 head 238250177、块龄 0s、finalized lag 138、单块零地址 eth_getLogs ok。
- 限制：公共端点免密钥但有限流/archive 限制（主网 T13–T17 已实证）；探针只做单块 getLogs 能力检查，不代表大范围日志可用；端点 URL 可经 env 覆盖，报告只露 host。

实施内容:
- src/chain.js：probeHttps 抽取 expectedChainId 参数（默认 56，主网行为不变），不符抛 wrong_chain 并写明 chainId_mismatch: got X expected Y
- src/testnet.js：TESTNETS 双网络配置（97/5611、默认 publicnode 端点、env 键、component/cursor/chain 口径）；runTestnetProbe 并发独立探测，单网 down 不影响另一网；health status 映射 ok/degraded/down（blocked→down，与 T13 一致，DB 枚举本就含 degraded），error 摘要如实写入；cursor 仅在 chainId 相符且有 head 时推进
- scripts/testnet-probe.mjs：默认干跑真实探测+内存 health/cursor，--run 写库（无 SUPABASE env 如实 BLOCKED 并列缺项，探针仍只读运行）；BSC_TESTNET_RPC_HTTPS / OPBNB_TESTNET_RPC_HTTPS 覆盖端点
- 落库口径：system_health component=chain-probe-testnet-bsc / chain-probe-testnet-opbnb；source_cursors testnet-bsc（chain=testnet:bsc）/ testnet-opbnb（chain=testnet:opbnb），last_block=head；不产生 raw_items/Event/Project
修改文件: alpha-radar/src/testnet.js、src/chain.js、test/testnet.test.mjs、scripts/testnet-probe.mjs、scripts/check.mjs、README.md、.env.example、本报告；未改站点/launchpad/DDL，未碰私钥，既有 chain-probe.mjs 未动
测试用例: 双网成功 health/cursor/零 raw、chainId 不符单网 down 另一网 ok、RPC 报错与超时 down 且并发互不影响、--run 无 env BLOCKED、默认 env 键/chainId 钉住 + 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/testnet-probe.mjs；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；真实干跑双网均有真实块高且 status ok；CHECK OK；守卫 EXIT:0
实际结果: tests 107 / pass 107 / fail 0（新增 5 + 既有 102）；真实干跑 PASS：bsc ok chainId 97 head 150912612 块龄 0s finalizedLag 0 延迟 chainId283/blockNumber412/latestBlock52/getLogs52ms getLogs ok；opbnb ok chainId 5611 head 238250177 块龄 0s finalizedLag 138 延迟 608/193/135/130ms getLogs ok；内存 health 两条 ok、cursor testnet-bsc/testnet-opbnb 已推进、raw/events/projects 0/0/0。CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出（2026-12-27 本机实测，Node v24.22.1）
Git Commit: ffd7462
状态: PASS（主管真库联调 PASS、验收通过，2026-12-27）：云主机核对远端 ffd7462、单测 107/107，Windows 解压 ffd7462 从仓库根复跑 107/107；真库 run1 默认 publicnode 端点：bsc chainId=97 head=150913230 块龄 0s health ok，opbnb 首次 eth_chainId 8s 超时 status=blocked、health down 如实落行不冒充成功（health id 35 bsc ok、id 36 opbnb down）；run2：bsc head=150913270 ok，opbnb chainId=5611 head=238251365 ok，finalized 延迟与 getLogs 单块均通过，status PASS/ok；Supabase system_health 34→38（id 35–38，最终两条 ok checked_at 11:49:24Z），source_cursors 新增 testnet-bsc last_block=150913270、testnet-opbnb last_block=238251365；raw_items 50、events 49、projects 49 完全不变。偶发超时后置加重试，不作为本关失败。

## 主管真库联调清单（已执行，结果见状态段）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY；测试网端点 env 可空走默认 publicnode，值不回聊天。

1. `node alpha-radar/scripts/testnet-probe.mjs --run` → 预期 status=PASS、exit 0，双网 probe.chainId 分别 97/5611 且有真实 head。
2. Supabase 实查：system_health 新增 chain-probe-testnet-bsc / chain-probe-testnet-opbnb 两行，source_cursors 新增 testnet-bsc / testnet-opbnb，raw_items/events/projects 不变。
3. 若单网 down：回传该网 error 原文（chainId_mismatch/限流/超时），另一网结果独立有效，不当双网失败。
