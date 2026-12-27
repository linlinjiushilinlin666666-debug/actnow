# T30 snapshot 生产化前半（缺口3，落代码+迁移提案）

- 日期: 2026-12-27
- 状态: PASS（代码+单测+真实 dry-run；不碰生产不写 raw 不通知）。
  暂停等主管应用 0003 并跑真库两轮。
- Git Commit: 3e5b5f1（主管已核对，T30 验收通过）

## 目标签核记录（主管 2026-12-27T13:20Z 云主机两次抓取 hash 一致）

| id | name | url | kind | 实测 hash | paragraphs |
|---|---|---|---|---|---|
| bnb-chain-blog | BNB Chain Blog | https://www.bnbchain.org/en/blog | html | 189b29f7…8c0b | 168 |
| venus-docs-v4 | Venus Docs V4 | https://docs-v4.venus.io/ | html | ee1859df…23b | 8 |
| fourmeme-docs | Four.meme Docs | https://four-meme.gitbook.io/four.meme/ | html | 5a0d064c…788 | 48 |

每目标 interval_sec=3600、min_change_chars=20、max_changes=50、
enabled=true。docs.pancakeswap.finance 实测 503 暂不列入，后续重测。
清单固定在 src/snapshot-targets.js，未签核 URL 禁止加入。
本机 dry-run 复测三目标 hash 与签核值逐一一致（见回报）。

## DDL 迁移提案

db/migrations/0003_snapshot_runs.sql（主管 SQL Editor 执行，
Muse 不执行 DDL）：仅建 alpha_radar.snapshot_runs
（id/target_id/url/kind/status ok|blocked|degraded/http/hash/
prev_hash/changed/baseline/changed_counts jsonb/detail jsonb/
created_at），索引 (target_id, id desc)，RLS，仅 service_role
SELECT/INSERT，append-only 触发器禁 UPDATE/DELETE。
不做 snapshot_targets 表（清单固定代码）。detail 只存段落
hash/长度/key，不存正文、不存原始 HTML。

## CLI 用法

- 干跑：node alpha-radar/scripts/snapshot-collect.mjs [--target=id]
  抓固定清单输出 status/http/hash/paragraphs，不写库；
  任一 blocked 退出码 1，未知 target 退出码 2。
- 真跑：--run 需 env SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
  （沿用 repository 命名），逐目标抓取→取上一行 ok→diff：
  无历史 ok 记 baseline=true/changed=false/counts 全 0；
  hash 相同 changed=false；hash 变化 changed=true +
  changed_counts（T28 阈值+合计封顶口径，modified→added→removed）；
  抓取失败仍写 status=blocked 行、detail 记原因、不伪装无变化；
  任一 blocked 退出码非 0。
- repository：insertSnapshotRun / getLatestOkSnapshotRun /
  listSnapshotRuns，memory 与 postgrest 两套。

## 不做什么

不写 raw_items、不发通知、不 evaluate、不定时调度（interval_sec
仅记录，调度后续）、不接未签核目标、不执行 DDL。
变更入 raw 串联等真库两轮验收后再议（docs/33 G）。

## 主管真库验收记录（2026-12-27）

- 0003 已由主管在 Supabase SQL Editor 应用；snapshot_runs 真库
  已有 4 行（rows 1-4）：bnb-chain-blog 与 venus-docs-v4
  baseline→unchanged，hash 一致、计数全 0。
- PATCH/DELETE 均 403，append-only 生效。
- fourmeme-docs 签核 hash 在云主机 dry-run 一致，但 Windows 本地
  出口到 gitbook 连接重置（ECONNRESET），未在本地落 baseline，
  后续放云端调度，不算代码问题。
- Four.meme 已由云主机补跑：baseline id5 与 unchanged id6，hash 5a0d064c 一致，三目标基线齐（2026-12-27 主管记录）。
