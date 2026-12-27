# T29 受阻缺口设计与契约（只写文档，不改代码不碰生产）

- 日期: 2026-12-27
- 状态: 设计文档。所有地址/凭据/归属未核验者一律标待核验，严禁猜测。
- Git Commit: eceb0d4（主管已核对，T29 验收通过）
- 前置已完成：T21 sender 契约、T22 编排入队、T24 GitHub、T25 GoPlus
  复检、T27 操作单 CLI+审计、T28 snapshot-diff 引擎（39f0e0c）。

## A. 缺口1 token 私密送达（联动缺口7）

- 目标：凭证到位后，操作单 confirm token 安全送达 owner 一人，
  明文不入库、不进日志、不进公开渠道。
- 现状：token 维持 CLI stdout 一次明文（主管拍板）；库里只存 hash；
  通知真实发送从未发生，凭证未提供。
- 外部依赖/需谁提供：站长在部署环境 Secret 填 TELEGRAM_BOT_TOKEN、
  TELEGRAM_CHAT_ID（可选 TELEGRAM_ALERT_CHAT_ID）、WXPUSHER_SPT；
  值不进聊天/代码/提交。Telegram 目标须为 owner 私聊（非群），
  由站长确认 chat 类型。
- 设计契约：
  1. 通道优先级：CLI stdout（维持）> 认证私聊（Telegram 私聊/WxPusher
     个人推送）> 站内只读私密页（owner 鉴权后一次性展示，展示即失效
     或短 TTL）。禁止群聊、公开页、邮件转发链。
  2. 通知正文只含 execution id、事件摘要、截止时间与确认指令；
     明文 token 是否进通知正文二选一由主管拍板：方案甲带 token
     （便捷，渠道即信任边界）；方案乙不带 token，只带私密页入口，
     token 在鉴权页一次展示。默认推荐乙。
  3. 发送失败不重试明文：失败记 notifications failed，token 不补发，
     需新建单或走 CLI；发送日志/payload 禁止含 token 明文与 hash。
  4. token TTL 24h（T27 已定）、一次消费、confirm_rejected 审计
     不记 token（已实现）。
- 分步落地与验收：①凭证到位先双通道各发一条无 token 测试消息，
  核对 notifications 状态回写；②选定甲/乙后实现送达并单测
  （payload 无 token/hash 断言或甲方案的私聊限定断言）；
  ③真库建单→送达→confirm→审计全链核对，日志 grep 无 token。
- 风险边界：渠道账号被盗即 token 泄露面，靠短 TTL+一次消费+
  人工钱包执行兜底；系统永不持私钥不签名不变。

## B. 缺口6+缺口10 只读 API / 健康看板

- 目标：ActNow 站内只读展示事件/评分/源健康/游标，公开面不露私有数据。
- 现状：无 Alpha Radar 看板/API；数据在 alpha_radar schema 持续落库；
  站点为 Cloudflare Pages + Functions（现有发布流程）。
- 外部依赖/需站长提供：Pages Functions 部署权限与发布确认；
  Supabase 只读凭证注入方式（service key 只在服务端 env，
  或新建只读角色——待站长定）；自定义域名/路径归属确认。
- 设计契约：
  - 路由（只读 GET）：/api/alpha/events、/api/alpha/events/:id、
    /api/alpha/health、/api/alpha/cursors。写操作不在公开 API；
    owner 写操作走 CLI 或未来鉴权接口（docs/30 §4.2）。
  - 公开字段白名单：events 仅 id/title/event_type/state/chain/
    contract_address/official_url/deadline_at/created_at 与最新
    score 的 credibility/value/score_version；health 仅
    component/status/last_ok_at/last_error 类别；cursors 仅
    source_name/last_block/updated_at。禁止下发：confirm_token_hash、
    notifications payload、decisions note、executions 金额/结果、
    raw payload 全文、任何 env/密钥。
  - 分页：limit 默认 20 上限 100，cursor 按 id 倒序；缓存 TTL：
    events 60s、health 30s，响应带 generated_at 与 stale 标记。
  - stale/BLOCKED 口径：源 health down/degraded 原样标红展示，
    数据超过 2×采集周期未更新标 stale；API 自身查库失败返回
    503 + status=BLOCKED，绝不返回空列表假装无数据。
  - 鉴权：公开只读白名单面可匿名；owner 面（executions/decisions）
    必须鉴权且默认不做，先 CLI。
- 分步与验收：①只读 API 契约+白名单单测（字段集合断言）；
  ②部署后真机核对数值与库内实查一致、down 源标红；
  ③缓存/stale 行为与 503 口径实测。
- 风险边界：白名单外字段泄露、service key 进前端、把 stale 当实时；
  均以单测+部署核对拦截。

## C. 缺口5 WSS 常驻守护

- 目标：BNB 链上事件秒级发现，替代按需 HTTPS 采集的延迟。
- 现状：HTTPS 一次性采集（V2/V3/four.meme 创建与毕业）已通；
  公开 WSS 节点曾可连（T00），常驻监听未做；Cloudflare/Actions
  不适合常驻。
- 外部依赖/需谁提供：24h 常驻主机（站长提供或批准云主机）+
  进程守护方式；专用 WSS 端点（公开节点限流/断连风险，
  端点地址与配额待核验后注入 env，不写死猜测地址）。
- 设计契约：
  - 进程模型：单进程守护（systemd/pm2 类），订阅 logs
    （既有四类事件 topic+工厂地址过滤，复用 T14–T17 解码）与
    newHeads；事件先进内存队列再 ingest，背压时降级为游标补扫。
  - 重连退避：断连指数退避 1s→60s 封顶+抖动；重连后按游标
    （chain-* cursors）HTTPS 补扫缺口区间，externalId
    txHash:logIndex 去重保证不重复入库。
  - 确认层级与 reorg：沿用既定口径 CONFIRMED 3 块、FINALIZED
    以 finalized 头为准回退 15 块；reorg 影响区间标
    content_version 新行不改旧行（raw 不可覆盖原则）。
  - system_health 指标：component=collector-wss-bnb，
    status ok/degraded/down，detail 含 last_block/lag_sec/
    reconnects_1h/queue_depth；心跳超时判 down 不假装在线。
- 分步与验收：①守护进程+mock WSS 单测（重连/补扫/去重）；
  ②测试网或小流量真连 24h，断连演练后游标无缺口、无重复；
  ③与 HTTPS 采集同区间对账一致。
- 风险边界：公开端点限流、主机宕机静默漏采——靠 health 心跳+
  补扫兜底，漏采区间必须可查不可假装连续。

## D. 缺口8 多链扩展 ETH/Base/Solana

- 目标：逐链复制 BNB 已验证的发现→归并→评分链路，不一锅烩。
- 现状：仅 BNB Chain（chainId 56）+ 双测试网探针；其它链零接入。
- 外部依赖：各链 RPC/WSS 端点与配额（站长批准/注入 env）；
  工厂/发射台合约地址逐个核验（官方文档+链上 bytecode 双佐证，
  未核验不写死）。
- 逐链前置核验清单：chainId/确认层级/reorg 深度、目标 DEX 工厂
  与事件签名实测样本、发射台合约与毕业事件样本、GoPlus 或等价
  安全源覆盖、官方公告源、游标命名与 health 组件命名。
- Solana 适配差异：非 EVM——无 eth_getLogs/topic，改
  logsSubscribe/账户订阅与 program 日志解析；地址格式、签名
  （tx signature+slot）去重键、确认层级（processed/confirmed/
  finalized）均单独设计，不套 EVM 假设。
- 分阶段顺序建议：Base（EVM 复用度高）→ ETH（量大、端点成本）→
  Solana（独立适配）。每链：探针→单事件采集→真库幂等→评分串联。
- 验收：每链真实样本入库+复跑 duplicate、health/cursor 落库、
  与区块浏览器抽查一致；未核验合约零接入。
- 风险边界：假冒工厂/同名代币、端点限流、跨链同名项目误归并
  （强键含 chain 前缀，沿用既有规则）。

## E. 缺口11 回测校准

- 目标：用历史事件与结果标注校准双评分阈值，证据说话不拍脑袋。
- 现状：scores 多版本落库（score_version），事件样本量小
  （events 约 50 量级），结果标注未成体系。
- 外部依赖：结果标注人力（owner/主管对历史事件标
  参与结果/项目结局）；样本积累时间。
- 设计契约：
  - 样本口径：以 event 为单位，特征取评分时点快照（防未来函数），
    标签分层：官方证实/项目上线/跑路或归零/无下文，标注来源与
    日期必填，无法判定标 unknown 不硬分。
  - 回放指标：按 score_version 分组报命中率/误报率/分档
    （S/A/B/C）实际结局分布；阈值调整走新 score_version，
    旧版本结果保留可比。
  - 样本量/置信：每组报 n 与 Wilson 区间；n<30 只报观察不下
    结论、不调阈值；禁止用回测收益承诺未来。
- 分步与验收：①标注表结构与标注流程（DDL 需批准后迁移）；
  ②首批历史事件标注+回放报告；③阈值变更须附回放证据与
  新旧版本对照，主管批准后生效。
- 风险边界：幸存者偏差、标签污染、过拟合小样本；报告必须带
  样本量与置信说明。

## F. 缺口14 X 源

- 目标：X 线索源稳定化或明确降级定位，不假装全覆盖。
- 现状：xcopy.uk RSS 镜像 17 账号，间歇空/502 标 degraded；
  官方/KOL 分级与 promo 门已定（T12）。
- 外部依赖：官方 API 权限与价格（须站长账号核验当期政策，
  本文档不写猜测价格/额度）；付费决策归站长。
- 核验步骤：①站长以官方开发者门户核对当期档位/额度/价格并
  记录日期；②评估所需量（17 账号轮询频率×条数）对额度；
  ③决定付费/不付费后更新本节口径。
- 不付费替代：维持镜像 degraded 定位（C 级线索、官方账号
  仍以公告/TG/GitHub 为准）；多镜像轮换（每个镜像先实测再入列）；
  降低轮询频率保可用性；X 独家消息接受延迟并在 health 明示。
- 验收：degraded/down 口径真实、零假装无消息；付费接入则
  官方源单独 component 与配额监控。
- 风险边界：镜像 ToS/封禁、冒充账号；账号清单变更须主管核验。

## G. 缺口3 接入路径（snapshot-diff 生产化）

- 目标：核验过的官网/API 目标定时快照，变更入 raw 串联评估。
- 现状：T28 通用引擎完成（39f0e0c），无生产清单、无持久化。
- 官方目标准入与签核：按 docs/32 准入标准逐目标核验
  （归属双佐证、噪声实测两次零变化、合规、变更语义、失败口径），
  主管签核后固定清单（id/url/kind/频率/阈值），变更清单走同一流程。
- 快照持久化表候选 DDL（只提案不执行，批准后迁移）：
  snapshot_targets(id/name/url/kind/interval_sec/min_change_chars/
  max_changes/enabled)、snapshot_runs(id/target_id/status
  ok|blocked|degraded/http/hash/prev_hash/changed_counts jsonb/
  detail jsonb/created_at)；RLS 与 service_role 口径同 0002；
  正文不落库只存 hash 与变更段落摘要（版权/体积）。
- 定时抓取/变更入 raw 串联：调度器按 interval 抓取→diff→
  changed 且超阈值时 ingest 一条 raw（sourceType=official_api
  或新增枚举须批准、externalId=targetId:hash、payload 含
  added/removed/modified 摘要与目标 URL）→既有 evaluate/notify
  队列；BLOCKED 只记 run+health，不入 raw 不假装无变化；
  同 hash 重复抓取零新增（幂等）。
- 分步与验收：①清单签核首批目标；②DDL 批准迁移+调度 dry-run；
  ③真抓两轮：首轮建基线、次轮零变化或真实变更入 raw 且复跑幂等。
- 风险边界：目标改版噪声洪泛（阈值+上限+below_threshold 口径）、
  抓取合规、把未核验目标当官方——签核前零接入。

回测工具已于 T37 落地（纯函数+只读 CLI），见 docs/40-t37-backtest-tooling.md。
