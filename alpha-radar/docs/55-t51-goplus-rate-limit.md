# T51 GoPlus 批量限流健壮性（缺口1）

- 日期: 2026-12-28
- 状态: 代码 PASS；workflow 步骤改动待主管网页端
  （GitHub App 无 workflows 权限）；下轮 Actions 验证。
- Git Commit: 待下一任务回填

Root cause：首次 alpha-collect 手动 run #1
（2026-12-27 16:12–16:26 UTC，13m25s，Success）中
GoPlus 步骤日志出现 code 4029 too many requests，
多数候选 failed、无新 risk_checks 写入，step 因
continue-on-error 仍绿。批量无间隔请求打满 GoPlus
免费限流且无重试。

改动：fetchGoPlus/runSecurityChecks 对 business 4029 /
HTTP 429 有限退避重试（默认 retries=2，延迟
1500/3000ms，sleepImpl 可注入）；候选间 paceMs 最小
间隔（默认 0）；失败仍不写 UNKNOWN 行、只返回
failed，不伪造安全。security-check.mjs 新增
--pace-ms（0..60000）/--retries（0..5），非法
BLOCKED exit 1，--run 传参、dry-run 不受影响。

workflow 待主管改：alpha-collect.yml GoPlus 步骤改为
`node alpha-radar/scripts/security-check.mjs --run
--chain=all --limit=10 --pace-ms=1500 --retries=3`，
保留 continue-on-error。
