# T04 阶段0收尾自检（2026-12-27）

Task ID: T04
Task Name: 阶段0收尾自检（环境/骨架/自检；不做 DB 迁移/数据源采集，不碰真实密钥）
任务目标: 把 T01 配置、T02 日志脱敏/错误分类/退避、T03 数据源健康汇总成一个可运行自检入口；缺配置或源未注册/过期标 BLOCKED，内部探针失败标 FAIL，绝不误当没消息或成功
依赖任务: T03 PASS（437040b，本提交回填 docs/07）；T00–T03 均已验收
实施内容: src/selfcheck.js 纯函数 runSelfCheck（config/logger_redaction/error_taxonomy/backoff/source_health 五项检查 + 阶段0清单 T00–T04，配置脱敏输出）；scripts/selfcheck.mjs 本地入口（无网络/DB，FAIL 退出码 1，BLOCKED 退出码 0 并在 JSON 明示）
修改文件: alpha-radar/src/selfcheck.js、alpha-radar/scripts/selfcheck.mjs、alpha-radar/test/selfcheck.test.mjs、本报告、docs/07 回填 commit
测试用例: 全配置+新鲜源 PASS 且密钥不回显、缺 env BLOCKED 列键且内部探针 PASS、无注册表/过期源 BLOCKED、阶段0清单与五项检查齐全、占位配置 BLOCKED + 既有回归
实际执行命令: node --test alpha-radar/test/selfcheck.test.mjs alpha-radar/test/source-health.test.mjs alpha-radar/test/logger.test.mjs alpha-radar/test/config.test.mjs alpha-radar/test/alpha-radar.test.mjs；node alpha-radar/scripts/selfcheck.mjs；node alpha-radar/scripts/health.mjs；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；selfcheck/health 无真实 env 仍 BLOCKED 并列缺项；check 输出 CHECK OK
实际结果: tests 29 / pass 29 / fail 0；selfcheck status=BLOCKED（config 缺 DATABASE_URL/SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY/BNB_RPC_WSS/BNB_RPC_HTTPS，source_health 无注册表，logger_redaction/error_taxonomy/backoff 三项 PASS），exit 0；health BLOCKED 5 项缺失；CHECK OK；守卫见推送记录
证据: 上述命令原始输出（2026-12-27 本机实测，Node v24.22.1）
Git Commit: 待推 main 后回填
状态: PASS（阶段0骨架与自检通过；真实密钥/Docker/PG/Redis 本地缺失、数据源未注册为 BLOCKED 条件，未伪造）。暂停等验收，不进 T05。
