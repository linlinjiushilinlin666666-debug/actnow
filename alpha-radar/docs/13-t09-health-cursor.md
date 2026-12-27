# T09 系统健康 / 采集游标引擎（2026-12-27）

Task ID: T09
Task Name: 系统健康与采集游标引擎（阶段1 第 5 项；system_health + source_cursors）
任务目标: 组件健康落库可判定；从未上报/过期上报一律 down+BLOCKED，绝不误当没消息；采集游标只进不退（防重扫漏扫口径漂移）；补扫范围确定性分批规划，无游标不编造起点
依赖任务: T08 PASS（6100ef4，本提交回填 docs/12；真库 decide-smoke 主管代跑 PASS）
实施内容:
- src/health.js recordHealth（组件名/状态枚举/数值校验、ok 不带 error、error 截断）；evaluateComponents（期望清单逐组件判定 ok/degraded/down，never_reported/stale_report 判 down 并 blocked）；advanceCursor（游标单调、回退拒绝 cursor_regression、等值幂等、保留 chain）；planBackfill（(cursor,head] 分批区间、已追平空计划、缺边界拒绝）
- src/repository.js 双实现扩展 addHealth/listHealth/getCursor/upsertCursor；PostgREST upsert 用 source_name 主键 on_conflict（与 notifications 部分索引不同，此处推断有效）；key 不进 URL/body/错误
- scripts/health-smoke.mjs 真库冒烟：默认 dry-run，--run 主管代跑（见清单）
修改文件: alpha-radar/src/health.js、src/repository.js、test/health.test.mjs、scripts/health-smoke.mjs、scripts/check.mjs、README.md、本报告、docs/12 回填 commit；未改站点/launchpad/DDL
测试用例: 健康记录与 ok/degraded/never/stale 判定、坏组件名/状态/数值/ok带error 拒绝、游标单调与回退拒绝、补扫分批与追平、PostgREST 形状 key 不外泄 + 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/health-smoke.mjs；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；health-smoke 无真实 env dry-run 报 BLOCKED 列缺项不触网；CHECK OK；守卫 EXIT:0
实际结果: tests 67 / pass 67 / fail 0（新增 4 + 既有 63）；health-smoke dry-run 本机无 env BLOCKED；CHECK OK
证据: 上述命令原始输出（2026-12-27 本机实测，Node v24.22.1）
Git Commit: 见推送记录（随下个任务回填）
状态: PASS（引擎与单测通过；真库联调按下方清单由主管代跑，未伪造）。暂停等验收，不进 T10。

## 主管真库联调清单（代跑后回结果）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY，值不回聊天。

1. `node alpha-radar/scripts/health-smoke.mjs` → 预期 status=READY（dry-run，不写库）。
2. `node alpha-radar/scripts/health-smoke.mjs --run` → 预期 status=PASS、exit 0：healthId 有值，cursorBlock 为本次块号，verdict t09-smoke=ok、t09-never-reported=down，backfillRanges=2。
3. 说明：冒烟行 component/source_name=t09-smoke 留审计；游标用当前时间戳作块号保证单调递增，不影响真实采集源游标。
4. 若 FAIL：回传完整 JSON（不含密钥）定位。
