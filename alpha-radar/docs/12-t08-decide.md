# T08 人工决策 / 操作单引擎（2026-12-27）

Task ID: T08
Task Name: 人工决策与操作单引擎（阶段1 第 4 项；decisions→executions，不碰私钥/签名/资金）
任务目标: 人工决策落库（participate/watch/reject）；只有 ACTIONABLE 事件 + participate 决策才能生成操作单；官方入口域名不符直接拒绝（资金路径不静默保留）；计划金额不得超成本上限；一次性确认令牌只存 sha256 哈希、明文只返回一次、确认即消费；过期操作单自动作废；执行结果人工回填 tx_hash
依赖任务: T07 PASS（修复 80d7667，本提交回填 docs/11；真库 notify-smoke 主管复验 PASS）
实施内容:
- src/decide.js recordDecision（participate 须 ACTIONABLE、终态事件拒绝、坏 choice 拒绝）；createExecution（须 participate 决策、action_type 枚举、金额/上限/合约格式/官方域名/截止校验，status=pending_confirm，令牌哈希落库）；confirmExecution（timingSafeEqual 比哈希、过期先作废、确认清哈希一次性）；recordExecutionResult（仅 confirmed、tx_hash 格式校验、executed/failed）；cancelExecution；expireExecutions 扫描作废
- src/repository.js 双实现扩展 addDecision/listDecisions/addExecution/getExecution/listExecutions/updateExecution；PostgREST key 不进 URL/body/错误
- scripts/decide-smoke.mjs 真库冒烟：默认 dry-run，--run 主管代跑（见清单），全程不移动资金、tx_hash 为全零冒烟标记
修改文件: alpha-radar/src/decide.js、src/repository.js、test/decide.test.mjs、scripts/decide-smoke.mjs、scripts/check.mjs、README.md、本报告、docs/11 回填 commit；未改站点/launchpad/DDL
测试用例: 全链路 participate→操作单→错令牌拒绝→确认消费→回填 executed、非 ACTIONABLE participate 拒绝、无决策建单拒绝、域名仿冒（example.com.evil.io）拒绝、金额超上限/坏合约/过期截止/坏 action_type 拒绝、过期确认作废、取消、过期扫描、PostgREST 形状 key 不外泄 + 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/decide-smoke.mjs；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；decide-smoke 无真实 env dry-run 报 BLOCKED 列缺项不触网；CHECK OK；守卫 EXIT:0
实际结果: tests 63 / pass 63 / fail 0（新增 5 + 既有 58）；decide-smoke dry-run 本机无 env BLOCKED；CHECK OK
证据: 上述命令原始输出（2026-12-27 本机实测，Node v24.22.1）
Git Commit: 见推送记录（随下个任务回填）
状态: PASS（引擎与单测通过；真库联调按下方清单由主管代跑，未伪造）。暂停等验收，不进 T09。

## 主管真库联调清单（代跑后回结果）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY，值不回聊天。

1. `node alpha-radar/scripts/decide-smoke.mjs` → 预期 status=READY（dry-run，不写库）。
2. `node alpha-radar/scripts/decide-smoke.mjs --run` → 预期 status=PASS、exit 0：created=created，evaluated.state=ACTIONABLE，decisionId/executionId 有值，confirmed=confirmed，resulted=executed。
3. 说明：冒烟行 source_name=t08-smoke / title 前缀 [T08 SMOKE]，decisions/executions 各新增 1 行留审计；tx_hash 全零为冒烟标记，未移动任何资金。
4. 若 FAIL：回传完整 JSON（不含密钥）定位。
