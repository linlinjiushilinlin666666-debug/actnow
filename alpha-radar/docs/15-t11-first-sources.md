# T11 第一批真实数据源采集（2026-12-27）

Task ID: T11
Task Name: 阶段2 第一批真实数据源（币安/OKX公告 + 已接入TG频道，无需新密钥）
任务目标: 外部源 -> raw_items -> Event -> Project 真实打通；源失败标 BLOCKED 不当没消息；不编造接口/ABI；不改现有站点与 launchpad；不碰私钥
依赖任务: T10 PASS（3a88627，阶段1 T05–T10 全部 PASS；本提交回填 docs/14）
实施内容:
- src/sources.js 适配器：币安官方公告公开 CMS 目录（catalog 49/93/128，复用 functions/api/deals.js 的关键词/排除门与 binance.com 主机校验，grade S）；OKX 官方公告公开 API（通用+new-listings，delistings 类型与非 okx.com 链接丢弃，grade S）；TG 公开频道 t.me/s 静态抓取免 Bot Token（binance_announcements/binance_cn 官方 grade A、ROCKYSCRYPTO 社区线索 grade C，复用 deals.js 关键词/理财排除门）
- 解析器纯函数（parseBinanceAnnouncements/parseOkxAnnouncements/parseTelegramChannel）+ classifyEventType 只映射既有枚举；项目名不从标题臆造（标题原文），缺失字段 null；公告 14 天、TG 72 小时新鲜度门
- fetchSource：HTTP 非 200/响应形状不符/TG 无消息块 = BLOCKED 带原因，绝不报 ok 空；TG 单频道失败 = degraded，其余频道继续
- collectSources：逐条 ingest 入库（只采集，不 evaluate/notify，避免回填刷告警）、逐源 recordHealth（collector-binance-ann/okx-ann/tg）+ advanceCursor 到最新一条；单源 BLOCKED 不停其它源，ingest 失败计数不隐藏
- scripts/collect-sources.mjs：默认 dry-run 真抓取+内存入库并自动重跑验幂等；--run 真库（主管注入 env）；--source/--limit 可选
修改文件: alpha-radar/src/sources.js、test/sources.test.mjs、scripts/collect-sources.mjs、scripts/check.mjs、README.md、本报告、docs/14 回填 commit；未改站点/launchpad/DDL
测试用例: 三解析器门控（目录/关键词/排除/新鲜度/code 与主机校验/理财排除/实体解码）、坏形状抛错、HTTP 403 = BLOCKED、采集全链路 raw/Event/Project+重跑 duplicate+health/cursor、单源 429 不停其它源 + 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/collect-sources.mjs；node alpha-radar/scripts/collect-sources.mjs --run；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；dry-run 真实三源 ok、kept>0、重跑全 duplicate；--run 无真实 env 如实 BLOCKED 列缺项；CHECK OK；守卫 EXIT:0
实际结果: tests 78 / pass 78 / fail 0（新增 7 + 既有 71）；dry-run 真实抓取 PASS：binance fetched 150 kept 15、okx fetched 40 kept 1、tg fetched 60 kept 1，合计 fetched 250 / kept 17 / created 17 / failed 0，重跑 duplicate_raw 17 / created 0，内存 raw/events/projects 各 17、health 6 行（两轮）、cursors 3 源齐；样本含币安 Alpha Trading Competition Capricorn（2026-12-24）与 TG binance_cn/6815 同题中文帖（跨源同事件暂未自动归并，标题不同、无强键，属后续归并阶段）；--run 本机无 env BLOCKED（缺 SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY，未伪造真库结果）；CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出（2026-12-27 本机实测，Node v24.22.1；三源接口先行实测均 HTTP 200：币安 67,854B、OKX 5,066B、TG 三频道各 20 消息块）
Git Commit: 9a2ab04
状态: PASS（主管真库联调验收通过，2026-12-27）：首次真库入库币安 15 条（fetched 150）、OKX 1 条（fetched 40）、TG 1 条（fetched 60）；复跑 fetched 250 / kept 17 / created 0 / duplicate_raw 17 / failed 0，幂等通过；Supabase 实查 raw_items 7→24、events 6→23、projects 6→23，三源游标 binance-announcements/okx-announcements/tg-channels 均已写入，最新 health 三组件均 ok；单测 78/78，远端提交 9a2ab04 已核对。

## 主管真库联调清单（已执行，结果见状态段）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY，值不回聊天。

1. `node alpha-radar/scripts/collect-sources.mjs --run` → 预期 status=PASS、exit 0：三源 status ok/degraded、totals.kept>=1、counts.failed=0、created+duplicate_raw+merged+manual_review = kept。
2. 再跑一次同命令 → 预期同一批条目 counts.duplicate_raw = kept、created=0（幂等；期间有新公告则 created 为新增数）。
3. 说明：真实公告行 source_name=binance-announcements/okx-announcements/tg-* 留审计，非冒烟数据；health 组件 collector-binance-ann/collector-okx-ann/collector-tg 与 source_cursors 三源应有新行。
4. 若某源 BLOCKED：回传该源 error 原文（不含密钥）定位，不当没消息。
