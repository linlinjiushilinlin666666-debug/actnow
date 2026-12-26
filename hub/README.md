# 信息调度层 S1（hub）

把公开情报流的每一轮采集落库、去重、标时效与优先级，并让源失败在页面上可见。
只做 S1（落库与状态），不做 S2（分发/推送策略）。

## 落库口径（与公开流一致）

- 数据源唯一入口：`functions/api/deals.js` 的 `collectDeals(now, { skipCrypto: true })`，
  与公开流 `/api/deals` 同一调用、同一过滤：币圈打新/合约地址类、游戏限免、
  账号交易/收购类、导购科普类不进公开流，也就不进 hub。
- 纯币圈源（币安/OKX 公告、X 线索、DexScreener、GeckoTerminal、CoinGecko、PANews、
  TG、99airdrops）整源跳过抓取省子请求（PANews 等曾触发 Too many subrequests）；
  源状态仍逐源记录为 `filtered` 并注明「本轮未抓取」，不假装正常或失败。
- 国内源：慢慢买（cu https → cu http → www https → www http 备用入口，仍失败如实标失败）、
  什么值得买·原创、IT之家、少数派、V2EX 免费赠送、V2EX 优惠信息（deals 节点，S1 新增）、NodeSeek。
- 字段抽不到不编造：截止时间未知 `deadline_at = null`，页面标「时效未知」。

## 数据模型（Supabase schema `hub`，只服务端）

- `hub.items`：`id/source/source_url/title/category/audience（国内/海外）/published_at/
  first_seen_at/last_seen_at/deadline_at（可空）/status/priority/priority_reason（必填）/
  content_hash/duplicate_of/note`，外加去重辅助列 `normalized_url/domain/title_key`。
- `hub.source_runs`：每轮每源一行（`ok/empty/failed/filtered`、条数、失败原因），失败页面可见。
- 全表启用 RLS 且无 policy，`anon/authenticated` 无权限；只有 Pages Functions 用
  `service_role`（env `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`）经 PostgREST 访问
  （`Accept/Content-Profile: hub`）。公开页只经 `/api/hub-status` 读汇总，无条目明细、无私有数据。

## 时效与优先级

- `status`：截止已过 `expired`；截止在 48 小时内 `expiring`；无截止且 `first_seen_at`
  满 7 天 `needs_review`；其余 `active`。`hub.refresh_item_statuses()` 批量刷新，
  每次 ingest 的 `hub.apply_ingest()` 内自动调用；`needs_review` 不会被自动改回 `active`。
- `priority` 高/中/低 + `priority_reason` 必填（规则命中写明依据：48 小时内截止、
  免费/0 元、多源印证、立减/红包信号等），不合成总分，与价值分/可信度/风险分开。

## 去重（三级，同批重跑不新增）

1. 归一化链接相同（去跟踪参数/www/片段、参数排序）→ 只更新 `last_seen_at` 等；
2. 标题键 + 域名相同 → 同上；
3. 标题相似度（标题键二元组 Dice）≥ 0.82 → 新增但 `status=needs_review`、
   `duplicate_of` 指向疑似原条目，**不自动合并**，等人工确认。
- DB 层另有 `normalized_url`/`content_hash` 唯一约束 + `apply_ingest` 冲突 `DO NOTHING` 兜底。

## 接口与触发

- `POST /api/hub-ingest`：`Authorization: Bearer <AGENT_TASK_TOKEN>`；未配置 token 503、
  无/错 token 401、Supabase 未配置 503、建表/暴露 schema 未就绪 502 如实报错。
  采集 → 读现有条目 → `planIngest` 计划 → `hub.apply_ingest` 一次 RPC 批量落库。
- `GET /api/hub-status`：公开只读，返回最近每源状态 + 失败源清单 + 按 status 计数；
  未配置 503、未建表 502，不假成功。羊毛页数据源状态区接入展示。
- 触发：现有 CF Worker（`worker/push-cron-worker.js`）`scheduled` 每轮调用 hub-ingest
  （Bearer `env.AGENT_TASK_TOKEN`）。同文件 agent 任务领单默认关，
  `env.AGENT_TASKS_ENABLED=1` 才跑，防粘贴新版 Worker 误恢复领单。

## 站长一次性配置

1. Supabase SQL Editor 跑 `hub/db/migrations/0001_init.sql`；已跑过旧版 0001 的库
   再跑 `hub/db/migrations/0002_fix_apply_ingest.sql`（修 apply_ingest 临时表无 WHERE
   DELETE 被 pg_safeupdate 拒绝 21000 致 hub-ingest 502；幂等可重跑）。然后跑
   `hub/db/tests/0001_hub_tests.sql`（单事务 rollback，看到 5 条 PASS 即过）。
2. Supabase API 设置把 `hub` 加入 Exposed schemas（同 launchpad/agent_queue 经验）。
3. Cloudflare Pages 环境变量确认已有 `SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`、
   `AGENT_TASK_TOKEN`（Production）。
4. 把新版 `worker/push-cron-worker.js` 粘贴部署到现有 Worker，并确认其 Secret
   `AGENT_TASK_TOKEN` 与 Pages 侧同值；不需要开 `AGENT_TASKS_ENABLED`。

## 测试

```bash
node --test "hub/test/*.test.mjs"
node --check functions/api/_hub-lib.js functions/api/hub-ingest.js functions/api/hub-status.js
```

## 已知边界（如实标注）

- 慢慢买 CF 出口抓不到是线上实测问题，备用入口（http/www）已加，是否打通以
  `source_runs` 与羊毛页源状态为准，修不了就如实标失败，不编条目。
- 现有条目比对上限最近 1000 条（`last_seen_at` 倒序）；超量后老条目重现可能重复插入，
  由唯一约束兜底（链接/哈希相同不新增）。
- S1 不做：条目分发/推送、人工确认台（needs_review 处理界面）、过期条目清理归档。

## S2（分支 s2-hub-tasks，S1 验收通过前不上线）
- 站长接口（Bearer AGENT_TASK_TOKEN）：GET /api/hub-items?status=&priority= 筛选列表；
  POST /api/hub-items-review {id,action:confirm|merge|discard,mergeIntoId} 待复核处理，
  支持批量 {items:[{id,action,mergeIntoId?}]} 或 {ids:[...],action}（上限 100，逐条顺序执行、
  逐条回报 results，部分失败不回滚已成功条目，失败条留 needs_review 可重试）；
  GET/POST /api/hub-tasks 任务单（生成草稿/transition/claim）。
- 人工结果锁定：items.manual_status 非空后采集只更新 last_seen，确认/合并/丢弃不被改回。
- tasks/task_events + DB 状态机校验（非法跳转拒绝、原子领单、failed 重试≤3、支付/账号/登录/交易/发布步骤 DB 强制 C）。
- 百炼只出草稿，代码校验字段/依据同源/截止取条目，不过落 draft+review_needed；无模型走确定性模板。
- 上线顺序：S1 验收→合并分支→SQL Editor 跑 hub/db/migrations/0003_s2_tasks_review.sql→跑 hub/db/tests/0002_s2_tests.sql。
