# T47 快照扩面

- 日期: 2026-12-27
- 状态: PASS（代码+测试+真实 dry-run 六目标 hash 全对）。
- Git Commit: 待下一任务回填

新增主管签核目标（enabled，signed_at 2026-12-27）：
docs-base https://docs.base.org/ hash 2dd4474d… 段落 9；
opbnb-docs https://opbnb.bnbchain.org/en hash 089a55b1…
段落 67；bnbchain-docs https://docs.bnbchain.org/ hash
9d26810b… 段落 66。docs.venus.io 与 venus-docs-v4 同
hash 跳过。真实 dry-run 六目标 HTTP 200 且 hash 与签核
一致。

workflow：alpha-snapshot.yml 现只有 collect 步；
orchestrate-pending 六源（snapshot:bnb-chain-blog /
venus-docs-v4 / fourmeme-docs / docs-base / opbnb-docs /
bnbchain-docs）待主管网页端加步（GitHub App 无
workflows 权限，推送 403 已确认），每源
`node alpha-radar/scripts/orchestrate-pending.mjs --run
--source=snapshot:<id> --limit=20`。
