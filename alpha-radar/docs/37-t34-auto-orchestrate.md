# T34 快照变更接自动编排（缺口4后段）

- 日期: 2026-12-27
- 状态: PASS（集成测试+文档；workflow 步骤由主管网页添加）。
  暂停等验收。
- Git Commit: 待下一任务回填（本轮提交号见回报）

## 改动

- 无生产代码改动：真实链路实测 orchestratePending 既有语义
  直接可用（source 过滤、已评分跳过、通知 dedup、只入队不发送）。
- 新增集成测试 2 条（snapshot-collect.test.mjs）+ docs 同步。
- workflow 文件不碰（403 权限，主管网页改）。

## 链路与实测结论

collectTarget 真 ingest 两次变更 → orchestratePending(
{source:"snapshot:<target.id>", write:true, senderMissing})：
- scanned=2、evaluated=2，两事件 DETECTED→WATCHING
  （risk UNKNOWN + action window 未开，如实停在 WATCHING）。
- 每事件 1 条 score（score_version=1，credibility 30 =
  officialSource 满分权重、value 0 缺输入如实记 missing）。
- 通知按既有优先级 A 双通道 queued（telegram+wxpusher），
  绝不 sent；senderMissing 时 send=BLOCKED 列缺失变量名。
- source 过滤只命中该 snapshot 源：无关 github pending 事件
  未评分、状态仍 DETECTED。
- 复跑 orchestratePending：scanned=0（已离开 pending 状态）、
  notificationsInserted=0，score/notification 零新增。
- 无 pending 快照事件 dry-run：scanned=0、零写入、不报错；
  CLI 本机无 DB env 时如实 BLOCKED 列缺项、exit 0、零写入
  （scanned:0 的真库形态等主管带 env 复验）。

## workflow 追加步骤（主管网页改）

采集步骤后对三个 target 分别跑：
node alpha-radar/scripts/orchestrate-pending.mjs --run \
  --source=snapshot:bnb-chain-blog --limit=20
（venus-docs-v4 / fourmeme-docs 同理换 id；env 同 secrets。）

## 未验证项

- 真实页面变更触发尚未发生：真库 snapshot 事件→评分→入队
  全链路等页面真变更或主管构造后观察。
- 通知真实发送仍缺凭证（缺口1），入队不等于送达。
