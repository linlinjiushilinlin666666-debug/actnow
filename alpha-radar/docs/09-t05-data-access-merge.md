# T05 数据访问层 + 情报归并引擎（2026-12-27）

Task ID: T05
Task Name: 数据访问层/情报归并引擎最小可运行（阶段1 第 1 项；Raw→Event→Project 全链路骨架）
任务目标: 原始情报落库不可覆盖、重复投递去重、强键自动归并、同名只进人工复核、新事件 DETECTED 起步并留状态日志；真实密钥只走 env 不入代码
依赖任务: T04 PASS（5246651，本提交回填 docs/08）；alpha_radar schema DDL 已由主管在真实库执行（0001_init.sql，含 event_keys 强键唯一、transition_event、raw_items 禁改删）
实施内容:
- src/repository.js 数据访问层双实现同一接口：createMemoryRepository（单测/本地，强制与 DDL 相同的唯一性：content_hash、强键、event_sources 唯一；raw 无改删方法）与 createPostgrestRepository（Supabase Data API，Accept-Profile/Content-Profile=alpha_radar，service key 由调用方从 env 注入、永不进 URL/body/日志/错误信息；insertRawItem 用 on_conflict=content_hash ignore-duplicates，transitionEvent 走 DB rpc/transition_event 乐观锁）
- src/ingest.js 归并引擎：输入按 DDL 枚举校验（source_type/module/event_type/confirmation/合约地址），content_hash=sha256(规范化 JSON，键序无关、content_version 敏感)；重复投递返回 duplicate_raw 不建新事件；chain_contract/domain_round 强键命中合并进既有事件并挂证据；name_only 命中返回 manual_review（raw 已落库未挂接、附候选 event ids，永不自动并）；无命中则解析/新建 project（官方域名优先，其次归一化名+无域名）、建 DETECTED event、登记全部归并键、挂 primary 来源、写初始状态日志；强键并发竞态输家删孤儿 event 后合并进赢家
- scripts/db-smoke.mjs 真库联调冒烟：默认 dry-run 只打印计划与配置脱敏状态；--run 需主管注入 SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY 后执行（见下方清单）
修改文件: alpha-radar/src/repository.js、alpha-radar/src/ingest.js、alpha-radar/test/ingest.test.mjs、alpha-radar/scripts/db-smoke.mjs、alpha-radar/scripts/check.mjs（自检清单加新文件）、alpha-radar/README.md（目录/命令）、本报告、docs/08 回填 commit；未改站点与 launchpad，未改 DDL
测试用例: 新建全链路（project/event/keys/primary/state log）、重复投递去重、chain_contract 强键合并、domain_round 强键合并、同名 manual_review 不合并、非法输入机器可读拒绝、hash 规范化、强键竞态孤儿清理、transition 乐观锁、PostgREST 请求形状（schema profile 头、key 不进 URL/body）、无凭证 BLOCKED 与错误只带 status/code + 既有 29 项回归
实际执行命令: node --test alpha-radar/test/ingest.test.mjs alpha-radar/test/selfcheck.test.mjs alpha-radar/test/source-health.test.mjs alpha-radar/test/logger.test.mjs alpha-radar/test/config.test.mjs alpha-radar/test/alpha-radar.test.mjs；node alpha-radar/scripts/db-smoke.mjs；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；db-smoke 无真实 env 时 dry-run 报 BLOCKED 列缺项且不触网；check 输出 CHECK OK
实际结果: tests 40 / pass 40 / fail 0（T05 新增 11 + 既有 29）；db-smoke dry-run status=BLOCKED missing=[SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY]（本地沙箱无真实密钥属正常）；CHECK OK
证据: 上述命令原始输出（2026-12-27 本机实测，Node v24.22.1）
Git Commit: ed9fef9（main；真库冒烟主管代跑 PASS，2026-12-27）
状态: PASS（骨架与单测通过；真库联调未在本机执行，按下方清单由主管代跑，未伪造）。暂停等验收，不进 T06。

## 主管真库联调清单（代跑后回结果）

前提：环境注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY（可选 ALPHA_RADAR_SCHEMA=alpha_radar），值不回聊天。

1. `node alpha-radar/scripts/db-smoke.mjs` → 预期 status=READY（dry-run，不写库）。
2. `node alpha-radar/scripts/db-smoke.mjs --run` → 预期 status=PASS，results 含 create=created、duplicate=duplicate_raw 且 eventId 相同、merge=merged 且 eventId 相同、transition=true、staleTransition=false、illegalTransition=rejected。退出码 0。
3. 说明：冒烟行 source_name=t05-smoke / title 前缀 [T05 SMOKE]，raw_items 按设计 append-only 不可删，冒烟行留作审计证据；projects/events/event_keys/event_sources/event_state_logs 各新增少量行，可按 title 前缀识别。
4. 若 FAIL：回传完整 JSON 输出（不含密钥）即可定位是 Data API schema 暴露、RLS/授权还是字段口径问题。
