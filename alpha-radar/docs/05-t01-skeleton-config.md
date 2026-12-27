# T01 最小可运行骨架：配置加载/校验 + 健康检查（2026-12-27）

Task ID: T01
Task Name: 项目骨架与配置校验（阶段0；现有 docs 未单列 T01 定义，按 T00 后顺序落最小可运行骨架，不进数据库/数据源）
任务目标: 配置缺失/占位/格式错误如实 BLOCKED，密钥永不回显，健康检查可运行
依赖任务: T00 PASS（f0e93b2，本提交回填）
实施内容: src/config.js 纯函数（必填/可选/占位/URL 格式/脱敏）；scripts/health.mjs 本地健康检查 JSON
修改文件: alpha-radar/src/config.js、alpha-radar/scripts/health.mjs、alpha-radar/test/config.test.mjs、本报告、docs/00 回填 commit
测试用例: 全配置 ready、缺必填 BLOCKED、占位 BLOCKED、坏格式、脱敏不泄密 + 既有单测回归
实际执行命令: node --test alpha-radar/test/config.test.mjs alpha-radar/test/alpha-radar.test.mjs；node alpha-radar/scripts/health.mjs；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；无真实 env 时 health 报 BLOCKED 并列缺项
实际结果: tests 14 / pass 14 / fail 0；health status=BLOCKED（DATABASE_URL/SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY/BNB_RPC_WSS/BNB_RPC_HTTPS missing）；CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出（2026-12-27 本机实测）
Git Commit: 待推 main 后回填
状态: PASS（骨架与校验通过；真实密钥/Docker/PG/Redis 本地缺失为 BLOCKED 条件，未伪造）
