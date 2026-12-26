# Alpha Radar 第一阶段：验收清单

## 本阶段交付物

- README.md（总览、命令、预期输出、失败情况）
- docs/01-architecture.md（部署拓扑、通知、AI 钱包联动、冲突与建议、8 阶段路线图）
- docs/02-data-sources.md（六类数据源，待核验标注与核验方法）
- docs/03-state-machine.md（11 状态进入/退出条件、ER 关系）
- db/migrations/0001_init.sql（alpha_radar schema：十表+支撑表、索引、唯一约束、
  外键、transition_event 乐观锁函数）
- src/state-machine.js / src/scoring.js / src/merge.js（纯函数，无副作用）
- test/alpha-radar.test.mjs（单测）+ scripts/check.mjs（DDL/文件自检）
- .env.example（全部环境变量清单，无真实值）

## 验收标准（逐项可核）

- [ ] `node --test alpha-radar/test/alpha-radar.test.mjs` 全绿
- [ ] `node alpha-radar/scripts/check.mjs` 输出 OK（十表齐、状态枚举齐、文件齐）
- [ ] 只新增 alpha-radar/，未改现有站点文件与 launchpad/（推送文件清单可核）
- [ ] 推前守卫 check-before-push.sh 通过；远端 HEAD 比对无并行覆盖
- [ ] 文档无编造 API/ABI/事件签名/限额数字；待核验项均有核验方法
- [ ] 安全口径：第三方无异常不标安全（classifyRisk 单测覆盖）
- [ ] 硬否决独立于分数（hardVeto 单测覆盖）；缺失数据 null 按 0 且明示

## 可能失败情况

- DDL 未在真实 Postgres 执行（阶段2）：语法自检只是文本级校验，唯一约束/
  函数行为须阶段2 在 Supabase 实测；schema 未暴露时 REST 返回 PGRST106 类错误
  （launchpad 已踩过，处理方法见 01-architecture）。
- 单测环境无 Node ≥18：node --test 不可用，需升级 Node（本机实测 v24）。
- 推送撞审批卡：挂起等主管点允许，不绕过。

## 阶段二建议（待主管拍板后执行）

1. Supabase 建 alpha_radar schema：暴露 schema + service_role 授权后跑 DDL，
   做唯一约束/乐观锁/REST 读写联调（复用 launchpad 联调经验）。
2. 数据访问层（直连+REST 双路）与归并落库，先接已复用源（币安/OKX 公告、
   TG 频道）验证 Raw→Event→Project 全链路，再碰链上监听。
3. 常驻主机与 BNB RPC 选型核验（主管落地资源，MS-A 出核验清单与实测脚本）。

## DDL 数据库测试（整改三，主管在 Supabase 跑）

1. SQL Editor 跑 `db/migrations/0001_init.sql`（建 alpha_radar schema 全表/函数/RLS）。
2. API 设置把 `alpha_radar` 加入 Exposed schemas。
3. SQL Editor 整段跑 `db/tests/0001_ddl_tests.sql`：预期依次打印 PASS 1..6，
   结尾 ROLLBACK 无测试数据残留；任一 FAIL 抛错中止，先修 DDL 再重跑。
4. 覆盖：函数 search_path+合法流转、raw_items 禁改删与版本唯一、归并唯一性、
   重评分与再告警、RLS 全表、BNB 确认块数 3/15。
