# T02 结构化日志与错误分类骨架（2026-12-27）

Task ID: T02
Task Name: 结构化日志/脱敏/错误分类/退避骨架（阶段0；docs 未单列 T02 定义，按顺序落环境骨架，不做 DB 迁移/数据源采集）
任务目标: 日志可机读且永不泄密；缺依赖/网络/限流标 BLOCKED 与 FAIL 区分，源故障不误当没消息；重试退避确定性可测
依赖任务: T01 PASS（5faece9，本提交回填 docs/05）
实施内容: src/logger.js（logLine JSON、redactValue 按键名脱敏、BlockedError、classifyError、backoffMs 指数封顶）
修改文件: alpha-radar/src/logger.js、alpha-radar/test/logger.test.mjs、本报告、docs/05 回填 commit
测试用例: 结构化+脱敏、坏 level/event 拒绝、BLOCKED/网络/429 分类、退避封顶、数组对象脱敏 + 既有回归
实际执行命令: node --test alpha-radar/test/logger.test.mjs alpha-radar/test/config.test.mjs alpha-radar/test/alpha-radar.test.mjs；node alpha-radar/scripts/health.mjs；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；health 无真实 env 仍 BLOCKED
实际结果: tests 19 / pass 19 / fail 0；health BLOCKED 5 项缺失；CHECK OK
证据: 上述命令原始输出（2026-12-27 本机实测）
Git Commit: 待推 main 后回填
状态: PASS（骨架通过；真实密钥/Docker/PG/Redis 本地缺失为 BLOCKED 条件，未伪造）。暂停等验收，不进 T03。
