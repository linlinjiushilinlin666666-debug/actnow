# T53 Base Clanker v5 Launched 采集

- 日期: 2026-12-28
- 状态: PASS（主管真库验收 event id=504、cursor
  base-clanker=75995359、health id=80 ok、复跑
  duplicate=1；workflow 步骤已接入 alpha-collect）。
- Git Commit: 待下一任务回填

官方来源（主管核验 2026-12-27）：docs.clanker.world
v5 core-contracts，Base 8453 Factory
0x572e88D3cD7f23E4241EB6ceDD96667271bF09A0 不可升级；
Sourcify v2 ABI Launched(address indexed token,
bytes32 indexed poolId, address indexed
originalCreator, address quoteToken, uint256
launchSupply, int24 tickSpacing)，部署块 53331374。

真实日志证据（2026-12-28 本机 publicnode 实抓；
base.drpc.org 本机 403、mainnet.base.org 429）：
block 75995320，tx
0xd89d583d190a4270ba3a0fca2eb6e20d8b8fb7c804d1ead9d5241fcb403b87be，
logIndex 15，topic0
0x207384e895174175cc774fe7f7457b37c382f27ebf53d37d5257b862f80eaf9c
与主管计算一致；token
0x6256b02cf668a77378be9d0f3f7fcb521333cccc，creator
0x3fa6db0bd9df07e5c21a1fe7ded2b8fefafa549f，
quoteToken 零地址，tickSpacing 200。
dry-run --from-block=75995260 --to-block=75995359：
fetched/kept/created 1，复跑 duplicate_raw 1。

实现：src/clanker.js + scripts/collect-clanker.mjs，
source base-clanker/onchain/A，event token_create
（GoPlus 可查），externalId txHash:logIndex，
cursor base-clanker 连续推进+回溯续扫，chunk 默认
100（drpc 免费上限），limit 默认 100，429/超时
退避，失败 degraded/BLOCKED 不伪造。

workflow 待主管网页新增步骤：
```yaml
      - name: Collect Clanker v5 (Base)
        continue-on-error: true
        run: node alpha-radar/scripts/collect-clanker.mjs --run --lookback=2000 --chunk=100 --limit=100
```
（env 沿用该 job 现有 SUPABASE_*；可选
BASE_RPC_HTTPS=https://base.drpc.org）

未验证：Actions 定时触发后增量（主管触发验收）。
