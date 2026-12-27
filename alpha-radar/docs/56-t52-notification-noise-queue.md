# T52 通知降噪与队列排空

- 日期: 2026-12-28
- 状态: 代码 PASS；真库清理主管已做（id73-122
  suppressed），下轮 run 验证。
- Git Commit: 待下一任务回填

根因：run #1 后 notifications 112 行，50 个新事件
（WATCHING，单源 onchain，source_grade='A'）因
hasOfficialSource 把 grade A 算官方，全部判 A 双入队
100 行；dispatch limit=50 每轮只处理 25 事件，队列
每轮净增 50 且补推旧事件。

规则：evidenceContext 新增 hasOfficialChannel（仅
official_api/exchange/launchpad 原始源类型），
生命周期 CONFIRMED 判定与 source_grade 不动。
onchain-only 的 WATCHING/CONFIRMED/SCORING 默认 B
只进 site，不双推不触发 ntfy；真正官方渠道或
>=2 独立来源仍 A；SUSPICIOUS/veto 仍 A risk_alert；
ACTIONABLE 仍原 S/A（S 需真官方渠道）。

队列：dispatchNotifications 默认上限 500，只取外部
通道（telegram/wxpusher），site 不占名额不标 sent；
输出 total/processed/remaining；缺 sender 外部行留
queued/blocked 不伪造 sent。notify-dispatch limit 500。

未验证：下轮 Actions 真实队列行为由主管触发验收。
