# T03 数据源健康注册表骨架（2026-12-27）

Task ID: T03
Task Name: 数据源健康注册表骨架（阶段0；docs 未单列 T03 定义，按顺序落环境骨架，不做 DB 迁移/数据源采集）
任务目标: 每源登记 id/kind/新鲜阈值，成功/失败/过期/从未运行可判定；源故障或过期标 BLOCKED，绝不误当没消息
依赖任务: T02 PASS（90886ab，本提交回填 docs/06）
实施内容: src/source-health.js 纯内存注册表（register/success/failure/status/snapshot，重复与未知源拒绝）
修改文件: alpha-radar/src/source-health.js、alpha-radar/test/source-health.test.mjs、本报告、docs/06 回填 commit
测试用例: 从未运行 BLOCKED、新鲜 PASS/过期 stale、失败后 BLOCKED 与恢复、重复/未知/非法拒绝、snapshot 全量 + 既有回归
实际执行命令: node --test alpha-radar/test/source-health.test.mjs alpha-radar/test/logger.test.mjs alpha-radar/test/config.test.mjs alpha-radar/test/alpha-radar.test.mjs；node alpha-radar/scripts/health.mjs；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；health 无真实 env 仍 BLOCKED
实际结果: tests 24 / pass 24 / fail 0；health BLOCKED 5 项缺失；CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出（2026-12-27 本机实测）
Git Commit: 待推 main 后回填
状态: PASS（骨架通过；真实密钥/Docker/PG/Redis 本地缺失为 BLOCKED 条件，未伪造）。暂停等验收，不进 T04。
