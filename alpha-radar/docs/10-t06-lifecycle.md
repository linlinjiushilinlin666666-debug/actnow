# T06 生命周期引擎：验证 / 双评分落库 / 状态流转（2026-12-27）

Task ID: T06
Task Name: 生命周期引擎（阶段1 第 2 项；DETECTED→VERIFYING→CONFIRMED→SCORING→WATCHING/ACTIONABLE/SUSPICIOUS）
任务目标: 事件只凭已存证据 + 调用方已核实事实推进；双评分确定性代码算并落库留版本；UNKNOWN 风险无人工复核不得 ACTIONABLE；硬否决不可被高分抵消；证据不足停步并给机器可读 reasons，绝不误当安全/没消息
依赖任务: T05 PASS（ed9fef9，本提交回填 docs/09；真库冒烟主管代跑 PASS：create/duplicate/merge 同 eventId=9、transition 乐观锁、非法流转 DB 拒绝）
实施内容:
- src/lifecycle.js evaluateEvent：从 event_sources+raw_items 派生证据上下文（官方源=S/A 级或 official_api/exchange/launchpad；链上证据须 confirmation≠PENDING，Pending 不当事实；distinct source 计数；withdrawn 标记）；每步走 validateTransition 守卫 + repo.transitionEvent 乐观锁，stale 返回 stale_state_version 不硬闯
- SCORING 段：credibilityScore/valueScore（缺失按 0 并列 missing[]）、hardVeto、classifyRisk（无正面指标齐备一律 UNKNOWN）；scores 新 score_version 落库（同 event_version 历史不覆盖）、risk_checks 行（调用方给 risk 时）；veto 或 DANGEROUS→SUSPICIOUS，否则 ACTIONABLE 守卫过才进、不过落 WATCHING 并回 reasons；WATCHING/ACTIONABLE 可重评（回 SCORING 生成新版本）
- src/repository.js 扩展同一接口双实现：getEvent/listEventSources（带 raw）/addRiskCheck/listRiskChecks/addScore（唯一 event+event_version+score_version，冲突 23505）/listScores；PostgREST 实现 schema profile 头、key 不进 URL/body/错误
- scripts/lifecycle-smoke.mjs 真库冒烟：默认 dry-run，--run 主管代跑（见清单）
修改文件: alpha-radar/src/lifecycle.js、src/repository.js、test/lifecycle.test.mjs、scripts/lifecycle-smoke.mjs、scripts/check.mjs、README.md、本报告、docs/09 回填 commit；未改站点/launchpad/DDL
测试用例: 官方事件全链路到 ACTIONABLE（轨迹/分数 66.5/缺失明示/score+risk 落库/状态日志）、UNKNOWN 无人工复核停 WATCHING、硬否决强制 SUSPICIOUS、单社媒源停 VERIFYING、PENDING 链上不算证据、WATCHING 重评 score_version=2 历史保留、缺可信度输入停 CONFIRMED 无评分行、未知 event 拒绝、PostgREST 形状与 key 不外泄 + 既有 40 项回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/lifecycle-smoke.mjs；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；lifecycle-smoke 无真实 env dry-run 报 BLOCKED 列缺项不触网；CHECK OK；守卫 EXIT:0
实际结果: tests 49 / pass 49 / fail 0（T06 新增 9 + 既有 40）；lifecycle-smoke dry-run status=BLOCKED missing=[SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY]；CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出（2026-12-27 本机实测，Node v24.22.1）
Git Commit: 待推 main 后回填
状态: PASS（引擎与单测通过；真库联调按下方清单由主管代跑，未伪造）。暂停等验收，不进 T07。

## 主管真库联调清单（代跑后回结果）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY，值不回聊天。

1. `node alpha-radar/scripts/lifecycle-smoke.mjs` → 预期 status=READY（dry-run，不写库）。
2. `node alpha-radar/scripts/lifecycle-smoke.mjs --run` → 预期 status=PASS、exit 0：created=created，evaluated.state=WATCHING、riskStatus=UNKNOWN（UNKNOWN 不进 ACTIONABLE 的真库实证）、transitions 四步齐、scores 1 行 score_version=1。
3. 说明：冒烟行 source_name=t06-smoke / title 前缀 [T06 SMOKE]，raw append-only 留作审计；events/scores/event_state_logs 各新增少量行。
4. 若 FAIL：回传完整 JSON（不含密钥）定位。
