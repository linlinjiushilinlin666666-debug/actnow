# T53 Base Clanker v5 Launched 采集

- 日期: 2026-12-28
- 状态: PASS（主管真库验收 + Actions 增量验收通过）。
- 代码提交: 5c5569d；workflow 步骤提交: ec59379；docs 回填: 96d8176。

官方来源（主管核验 2026-12-27）：docs.clanker.world v5 core-contracts，Base 8453 Factory 0x572e88D3cD7f23E4241EB6ceDD96667271bF09A0 不可升级；Sourcify v2 ABI Launched(address indexed token, bytes32 indexed poolId, address indexed originalCreator, address quoteToken, uint256 launchSupply, int24 tickSpacing)，部署块 53331374。

真实日志证据（2026-12-28 本机 publicnode 实抓；base.drpc.org 本机 403、mainnet.base.org 429）：block 75995320，tx 0xd89d583d...，logIndex 15，topic0 0x207384e8...，token 0x6256b02cf668a77378be9d0f3f7fcb521333cccc，creator 0x3fa6db0b...，quoteToken 零地址，tickSpacing 200。

实现：src/clanker.js + scripts/collect-clanker.mjs，source base-clanker/onchain/A，event token_create（GoPlus 可查），externalId txHash:logIndex，cursor base-clanker 连续推进+回溯续扫，chunk 默认 100（drpc 免费上限），limit 默认 100，429/超时退避，失败 degraded/BLOCKED 不伪造。

## 主管真库验收（手工小样）

- event id=504，project_id=491，token 0x6256b02cf668a77378be9d0f3f7fcb521333cccc。
- source_cursors base-clanker last_block=75995359。
- system_health id=80 collector-base-clanker ok。
- 同区间复跑 created=0、duplicate_raw=1。

## Actions 定时增量验收（2026-12-27 UTC）

- workflow 步骤已由主管在 alpha-collect.yml 加入（ec59379），run 52140360328 于 16:50:00 UTC 启动并 completed successfully。
- run 内自动新增 Clanker token_create 事件 5 条：id=662/667/670/673/674（UTC 16:57:26–16:57:50）。
- raw_items source=base-clanker 共 6 条（1 条手工小样 + 5 条 Actions 增量）。
- source_cursors base-clanker last_block 前移至 76001320（UTC 16:57:19）。
- system_health id=95 collector-base-clanker ok，last_block=76001320。
