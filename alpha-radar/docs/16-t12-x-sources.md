# T12 第二批真实数据源：X 平台已复用账号（2026-12-27）

Task ID: T12
Task Name: 阶段2 第二批真实数据源（X 官方优先 + 现有博主/KOL 账号，xcopy.uk RSS）
任务目标: 复用 deals.js 的 X_WOOL_ACCOUNTS/xcopy.uk RSS 与门控，按 alpha-radar 架构接入 raw_items -> Event -> Project；不引入新付费 key、不编造账号/接口；抓取失败如实标 BLOCKED/degraded 并说明
依赖任务: T11 PASS（9a2ab04，主管真库联调验收通过；本提交回填 docs/15 联调结果与提交号）
实施内容:
- src/sources.js 新增 X_ACCOUNTS：与 deals.js X_WOOL_ACCOUNTS 逐字一致的 17 账号（官方 6：BinanceWallet/binance/binancezh/okx/Bybit_Official/BitgetWallet；博主 6：WatcherGuru/WuBlockchain/lookonchain/whale_alert/DefiLlama/ai_9684xtpa；华语 KOL 5：鱼泡泡/丰密/链上达人/追风Lab/小C，含 mintMonitor 标记）
- parseXRss 纯函数：复用 deals.js X_WOOL_KW 关键词门、X_PROMO_KW 疑似推广标记、72 小时新鲜度、每账号最多 2 条、RT 前缀剥离（另剥实测出现的 "R to @handle:" 前缀）；status id 从 link/guid 提取，原帖链接重建为 x.com/<handle>/status/<id>
- 分级：官方账号 grade A（镜像源，非公告原文）、博主/KOL grade C（线索，不背书）；promo 标记入 payload；source_name=x-<handle 小写>，external_id=<handle>/<statusId>
- fetchSource x 分支：17 账号并行抓取，单账号失败（HTTP 错误/镜像 0 条目）记入 error 并降级 degraded，全部失败 = BLOCKED；结果官方账号优先、再按时间倒序；collect 汇总带 accountsOk/accountsTotal，游标改取最新 sourceTime（官方优先排序下也不回退）
- collect-sources.mjs 支持 --source=x；只采集不 evaluate/notify（同 T11）
修改文件: alpha-radar/src/sources.js、test/sources.test.mjs、scripts/collect-sources.mjs、README.md、docs/15 回填、本报告；未改站点/launchpad/DDL，未碰私钥，未引入新 key
测试用例: X 解析器门控（关键词/新鲜度/每账号上限/RT 剥离/grade/promo/空镜像抛错）、采集官方优先+空镜像 degraded 不致命+health/cursor+重跑 duplicate、全镜像 429 = BLOCKED + 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/collect-sources.mjs --source=x；node alpha-radar/scripts/collect-sources.mjs；node alpha-radar/scripts/collect-sources.mjs --run；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；X 真实干跑 kept>0、官方条目在前、重跑全 duplicate、空镜像账号如实列入 error；--run 无真实 env 如实 BLOCKED；CHECK OK；守卫 EXIT:0
实际结果: tests 81 / pass 81 / fail 0（新增 3 + 既有 78）；X 单源真实干跑 PASS（degraded）：accountsOk 13/17，fetched 527 / kept 10 / created 10 / failed 0，重跑 duplicate_raw 10 / created 0，官方样本 x-binance Alpha Trading Competition 两条在前（grade A）；四源全量干跑 PASS：fetched 760 / kept 25 / created 25 / failed 0，重跑 duplicate_raw 25，cursors 四源齐。镜像波动如实记录：先行逐账号实测 12/17 有条目（binancezh/Bybit_Official/BitgetWallet/DefiLlama/yupaopao0 返回 200 但 0 条目），两次干跑空镜像账号在 4–5 个间变动、kept 8–10 条，属 xcopy.uk 镜像间歇空返回，非接口编造；--run 本机无 env BLOCKED（缺 SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY，未伪造真库结果）；CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出（2026-12-27 本机实测，Node v24.22.1；17 账号逐个实测 HTTP 均 200，有条目账号 items 15–119 不等）
Git Commit: fabf259
状态: PASS（主管真库联调验收通过，2026-12-27）：真库实跑两轮均 PASS/degraded——run1 fetched 227 / kept 5 / created 5 / failed 0，run2 fetched 224 / kept 3 / created 3 / failed 0（公共只读 relay 波动，两轮成功账号不同，新增为不同帖子非重复）；共入 8 条（x-binance 2、x-okx 1、x-binancewallet 1、x-zf_lab 2、x-0xxiaoc 2），URL 8/8 唯一；Supabase 实查 raw_items 24→32、events 23→31、projects 23→31、system_health 20→22（新增两条 collector-x=degraded，error 如实列 502/空镜像账号）；另以同一响应缓存回放两次验幂等：两次均 fetched 29 / kept 1 / duplicate_raw 1 / created 0 / failed 0，PASS；单测 81/81，fabf259 已核对。

## 主管真库联调清单（已执行，结果见状态段）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY，值不回聊天。

1. `node alpha-radar/scripts/collect-sources.mjs --source=x --run` → 预期 status=PASS、exit 0：x 源 status ok/degraded（空镜像账号列在 error）、accountsOk>=1、kept>=1、counts.failed=0。
2. 再跑一次同命令 → 预期同一批条目 duplicate_raw = kept、created=0（期间新帖除外）。
3. 说明：真实 X 行 source_name=x-<handle> 留审计；health 组件 collector-x（degraded 时 error 列空镜像账号）、source_cursors 新增 x-accounts。
4. 若 x 源 BLOCKED（17 账号全失败）：回传 error 原文定位，不当没消息。
