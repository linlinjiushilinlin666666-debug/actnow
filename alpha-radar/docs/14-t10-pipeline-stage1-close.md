# T10 端到端管线 / 阶段1 收尾（2026-12-27）

Task ID: T10
Task Name: 端到端管线编排（阶段1 第 6 项收尾；ingest→evaluate→notify→health）
任务目标: 一条原始情报全链路可运行；重复投递不重评不重告警；同名待复核短路；ACTIONABLE 只标记需人工决策、绝不自动参与/签名/支付；组件健康随管线落库
依赖任务: T09 PASS（171b566，本提交回填 docs/13；真库 health-smoke 主管代跑 PASS）
实施内容:
- src/pipeline.js runPipeline：ingest 后 duplicate_raw/manual_review 短路返回 reasons；created/merged 走 evaluateEvent→enqueueNotifications→recordHealth（stoppedAt 记 degraded，健康写失败不掩盖管线结果）；humanDecisionRequired 仅 ACTIONABLE/manual_review 为 true；STAGE1_TASKS 清单 T05–T10
- scripts/pipeline-smoke.mjs 真库冒烟：默认 dry-run，--run 主管代跑（见清单），通知只入队不真发
- 阶段1 汇总：T05 数据访问/归并、T06 生命周期/双评分、T07 通知分级去重、T08 人工决策/操作单、T09 健康/游标、T10 端到端管线；数据源采集（阶段2 T11+）未开始
修改文件: alpha-radar/src/pipeline.js、test/pipeline.test.mjs、scripts/pipeline-smoke.mjs、scripts/check.mjs、README.md、本报告、docs/13 回填 commit；未改站点/launchpad/DDL
测试用例: 全链路 ACTIONABLE+S 双通道 queued+人工门标记且零决策行、重复 raw 短路不重告警、UNKNOWN 停 WATCHING 不进人工门、坏输入拒绝 + 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/pipeline-smoke.mjs；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；pipeline-smoke 无真实 env dry-run 报 BLOCKED 列缺项不触网；CHECK OK；守卫 EXIT:0
实际结果: tests 71 / pass 71 / fail 0（新增 4 + 既有 67）；pipeline-smoke dry-run 本机无 env BLOCKED；CHECK OK
证据: 上述命令原始输出（2026-12-27 本机实测，Node v24.22.1）
Git Commit: 见推送记录（随下个任务回填）
状态: PASS（管线与单测通过；真库联调按下方清单由主管代跑，未伪造）。暂停等验收，不进 T11。

## 主管真库联调清单（代跑后回结果）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY，值不回聊天。

1. `node alpha-radar/scripts/pipeline-smoke.mjs` → 预期 status=READY（dry-run，不写库）。
2. `node alpha-radar/scripts/pipeline-smoke.mjs --run` → 预期 status=PASS、exit 0：state=WATCHING、riskStatus=UNKNOWN（无人工复核不进 ACTIONABLE）、priority 有值、通知行 queued/suppressed 未真发、health t10-smoke 有值。
3. 说明：冒烟行 source_name/component=t10-smoke 留审计；合约地址为时间戳派生标记地址，非真实项目。
4. 若 FAIL：回传完整 JSON（不含密钥）定位。
