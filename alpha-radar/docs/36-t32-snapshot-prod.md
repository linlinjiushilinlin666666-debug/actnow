# T32 snapshot 生产化后半（缺口3：变更入 raw + health + 定时）

- 日期: 2026-12-27
- 状态: PASS（主管验收：secrets 已配、workflow e7ead6b 手动 dispatch 成功、真库 id7/8/9 unchanged、3 组件 ok；T33 修 ingest 语义）。
- Git Commit: 4df3d3d（代码）+ e7ead6b（主管网页建 workflow）

## 流程

每小时（workflow cron 17 分）或手动 dispatch 跑
scripts/snapshot-collect.mjs --run，逐个签核目标：
抓取 → 写 snapshot_runs → 记 system_health → 变更超阈值时
ingest 一条 raw→Event。单目标失败不中断其余；任一 blocked 或
ingest_error 时 CLI exit 1（workflow 红灯可见，不静默）。

## health 口径

- component = collector-snapshot-<target.id>
  （如 collector-snapshot-bnb-chain-blog）。
- 成功 ok；blocked 时 down，error 只放类别/简短码不塞正文；
  ingest 抛错 degraded（error=ingest_error:<类别>）。
- 记录 collectLatencyMs。只读 API /api/alpha/health 自动可见
  新组件，stale 口径不变（默认 600 秒，小时级采集常态 stale
  属口径真实，如需放宽调 ALPHA_HEALTH_STALE_SEC）。

## 变更入 raw 串联

仅 status ok 且 changed 且 changed_counts.total>0 时 ingest：
sourceType=official_api、sourceName=snapshot:<target.id>、
externalId=<target.id>:<hash>、sourceUrl/officialUrl=target.url、
module=launch、eventType=other（不传 projectName：name_only 归并会让第二次变更落 manual_review；ingest 以 officialDomain 复用同一 Project、title 生成事件标题，每次真实变更新建 Event，按 domain_round 幂等）、
roundId=snapshot-<hash前16位>（每次真实变更新事件、同 hash 幂等）、
title=<target.name> 官方页面变更 (+added/~modified/-removed)、
confirmation=PENDING。
payload 只放摘要：target_id/target_name/url/prev_hash/hash/
changed_counts/truncated/paragraphs，绝不放正文/HTML/段落原文。
hash 变化但 total=0（低于阈值）不入 raw，返回 below_threshold=true，
health 仍 ok。返回 ingest:{status,rawItemId,eventId} 或 null；
ingest 异常返回 ingest_error 并记 degraded。

## 幂等

- 同 hash 复跑 changed=false，零 ingest。
- 同变更重跑 externalId/content_hash 相同，ingest 返回
  duplicate_raw，不重复建事件。
- snapshot_runs append-only，每轮一行留痕（含 blocked）。

## workflow 与 secrets

.github/workflows/alpha-snapshot.yml：cron "17 * * * *" +
workflow_dispatch、concurrency 防重叠、checkout、setup-node 22、
timeout 10 分钟。env 仅从 secrets.SUPABASE_URL 与
secrets.SUPABASE_SERVICE_ROLE_KEY 注入，禁止硬编码/打印；
主管需在仓库 Secrets 配置同名两项（值不进聊天/代码）。
不修改既有 workflows。

## 验收步骤（主管）

1. 仓库 Secrets 配 SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY。
2. workflow_dispatch 手动跑一轮：三目标 ok/unchanged，
   snapshot_runs 新增 3 行，health 新增 3 组件 ok。
3. 等一轮 cron 或再 dispatch：hash 不变零 ingest、raw/events 不增。
4. 页面真实变更后一轮：changed=true、raw+1、event+1，
   payload 仅摘要；below_threshold 变更不入 raw。
5. 任一目标 blocked 时 workflow 红灯且 health down 可见。

## 采集后自动编排（T34）

workflow 采集后对三个 target 分别跑 orchestrate-pending.mjs
--run --source=snapshot:<id> --limit=20（由主管网页改 workflow，
Muse 不改该文件）：变更事件自动 evaluate/双评分/通知入队，
只入队不发送，幂等复跑零新增。详见 docs/37。
