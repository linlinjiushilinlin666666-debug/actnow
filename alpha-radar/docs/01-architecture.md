# Alpha Radar 第一阶段：系统架构

定位：早期机会情报系统，两模块（A 打新情报 / B 链上异动雷达）共用底层情报引擎：
采集 → 归一化归并（Raw Item → Event → Project）→ 安全检测 → 双评分（代码算分）
→ 状态机 → 通知（Telegram/WxPusher）→ 人工决策 → 操作单（executions）→ 回填复盘。
V1 只做 BNB Chain + 核心打新场景，适配器架构预留 Ethereum/Base/Solana。

## 与 launchpad/ 的关系（复用与边界）

仓库已有 launchpad/（打新调度 V1，阶段1-2，Supabase 项目 actnow-launchpad 真实库
REST 联调通过）。Alpha Radar 是其上位情报引擎，不推倒重来：

- 复用：同一 Supabase Postgres 实例（新 schema `alpha_radar`，与 `launchpad` schema
  并存互不改表）；归并优先级口径（chain+contract > 域名+轮次 > 同名人工复核）；
  代码算分/缺失按 0/veto 归 0 口径；WxPusher 通道；百炼 DashScope 模型通道
  （不占币安写文案的 Gemini 额度）；CF Pages Functions 部署形态。
- 边界：launchpad 管「已确认打新事件的任务调度与人工确认执行」；Alpha Radar 管
  「更源头的发现、交叉验证、安全与评分」，产出 ACTIONABLE 事件后可向 launchpad
  投递（阶段5 定义接口，本阶段只留 executions 操作单设计）。两边状态机不同：
  launchpad 是任务态（PENDING/WAITING/EXECUTING…），Alpha Radar 是事件态（11 状态）。
- 本阶段只新增 alpha-radar/，不改现有站点文件与 launchpad/ 代码。

## 部署拓扑：各组件跑在哪

| 组件 | 跑在哪 | 说明 |
|---|---|---|
| 链上 WSS 监听（Node+ethers） | **常驻主机**（小 VPS 或用户 PC，主管落地） | 必须长连接；**不用 GitHub Actions 做持续 WSS**（Actions 是批处理、无常驻、会超时杀进程） |
| 采集器：GitHub/官方 API/社交轮询 | 常驻主机 cron 或 CF Pages Functions 定时触发 | 低频轮询可上 CF；Webhook 接收端上 CF Functions |
| 数据处理/分析（Python） | 常驻主机 | 批处理与回测；与 Node 服务同机不同进程 |
| n8n 编排 | 常驻主机自托管单实例，不裸露公网 | 回调走签名头+限流（复用 launchpad orchestration 契约思路） |
| PostgreSQL | Supabase（已有项目） | 连接串只进环境变量/Secret，不进代码/日志/聊天 |
| Redis 队列 | 阶段4+ 按规模启用，常驻主机 | V1 用 DB 表 + 进程内队列起步，避免过早引入 |
| 后端 API | **CF Pages Functions**（与现有站同仓同部署） | 只读看板 API + 决策确认 POST；见下方冲突建议 |
| 前端看板 | 现有 ActNow 站新增板块（静态+Functions） | 不新建独立站；见冲突建议 |
| Telegram Bot | 常驻主机长轮询或 CF Functions Webhook | 通知与系统告警分通道 |
| 大模型 | 百炼 DashScope API（已有通道） | 只提取证据/解释，不算分、不给工具权限 |

连接 Postgres：常驻主机走直连连接串（`DATABASE_URL`）；CF Functions 走 Supabase
REST（复用 launchpad supabase-rest 经验：schema 需加入 Exposed schemas +
service_role 授权）。两条路写同一库，靠唯一约束与乐观锁防并发冲突。

## 实时监听可靠性（阶段3 落地，本阶段定契约）

- 断线重连：指数退避（1s→60s 上限）+ 心跳检测；重连后先补扫再订阅。
- 区块补扫：`source_cursors.last_block` 为断点；启动/重连时从断点+1 扫到 head，
  分批（每批 ≤2000 块，批大小待核验 RPC 限额后定），扫完才切实时订阅。
- 去重：raw_items.content_hash 唯一 + (source, external_id) 唯一；重复投递冲突忽略。
- 确认等级：Pending/Confirmed/Finalized 分开存（raw_items.confirmation），
  Pending 不得触发 CONFIRMED/ACTIONABLE；重组（reorg）时未 finalized 事件回 VERIFYING。
- 失败重试：采集/检测/推送各自退避重试，超限写 system_health 并独立告警，
  不静默吞错、不假装成功。
- 日志：结构化 JSON 日志（组件/事件 id/块高/耗时/错误），落常驻主机文件+健康表摘要。

## 通知设计（第十一节）

通道（2026-12-26 用户拍板）：紧急通知双通道同发——Telegram + WxPusher 同时发，不分主备；任一通道失败独立重试并写 system_health，另一通道不等待。站内看板为第三呈现面。机会通知与
系统告警分离（不同模板、不同冷却）。触发：事件进 ACTIONABLE、截止前提醒
（T-24h/T-1h 可配）、风险升级（WARNING/DANGEROUS）、重大规则变化（新版本）。
防刷：notifications.dedup_key = event_id:template:channel:alert_reason:event_version:score_version 唯一；同一次触发同通道只推一次；重评分/风险升级/规则新版本 alert_reason 或版本不同，可再次告警，不永久沉默。双通道各一行记录、各带 channel 去重。通知字段（payload）：标题、模块/类型、可信度分、价值分、
风险状态、参与成本摘要（充值/锁仓/KYC/gas）、截止时间、官方链接（域名校验后）、
证据链接（原始来源）、状态。禁止字段：收益承诺、目标价、保底表述。

## AI 钱包联动（第十二节）

红线：系统不持私钥/助记词、不签名、不自动转账/认购。联动形态是「操作单」：
事件 ACTIONABLE 且人工决策 participate 后生成 executions 记录（动作类型/链/
合约/官方入口/计划金额/成本上限/截止），经通知发一次性确认链接，人工在
自己的钱包（或币安 Agentic Wallet 等受限额工具）内确认执行，执行后回填
tx_hash 与结果。确认令牌只存哈希、一次性消费、过期作废。额度上限由用户在
钱包侧设定，系统侧 max_cost 超限操作单自动作废。Agentic Wallet 的具体
接口与限额语义**待核验**（以币安官方文档/实测为准，本阶段不编造）。

## 【冲突与建议】

1. 需求书 Next.js + FastAPI vs 现有 CF Pages 静态站+Functions：
   建议 V1 不新建两套工程，看板与 API 落 CF Pages Functions（同仓同部署、
   复用现有雷达页与鉴权），Python 只做常驻主机上的分析批处理不对外提供 API。
   若后期看板交互复杂度超限，再单独立项 Next.js。理由：维护成本与部署面最小，
   且 launchpad 已验证此路线。
2. 需求书 Redis 队列 vs 低成本起步：V1 用 Postgres 表+进程内队列，
   阶段4 采集量上来再启用 Redis，接口先按队列语义设计不返工。
3. 需求书 Telegram 主通知 vs 现有 WxPusher：用户已拍板紧急通知双通道同发
   （Telegram + WxPusher 同时发，不分主备），模板共用 notifications 表。
4. 评分权重与 launchpad 五维权重不同：Alpha Radar 双评分（可信度/价值）
   独立实现（src/scoring.js），不改 launchpad 口径；两边分数不可直接比较，
   文档与 UI 须标注来源。

## 8 阶段路线图

| 阶段 | 交付 | 验收 | 依赖 |
|---|---|---|---|
| 1 架构（本阶段） | 架构/ER/DDL/状态机/数据源清单/纯函数+单测/.env.example/验收清单 | 单测全绿；DDL 语法自检过；文档齐 | 无外部依赖 |
| 2 数据层 | Supabase 建 alpha_radar schema 跑 DDL、REST/直连访问层、归并落库 | 真实库读写联调；唯一约束冲突实测；状态流转乐观锁实测 | 主管：Supabase 暴露 schema+授权 |
| 3 链上监听 | BNB WSS 监听（新合约/工厂事件/流动性）、补扫去重、健康上报 | 断线重连+补扫演练；Pending 不误报；延迟指标可见 | 常驻主机、BNB RPC（待核验选型） |
| 4 链下采集 | Launchpad/交易所公告/GitHub/官方 API/测试网/社交采集器 | 六类源各至少一源真实入 raw_items 且归并正确 | 各源接口核验（见数据源清单） |
| 5 安全+评分+通知 | GoPlus 等检测接入、本地静态分析、双评分落库、Telegram/WxPusher 通知 | DANGEROUS 不进 ACTIONABLE 实测；通知去重实测 | GoPlus 等 API 核验、Bot 建号 |
| 6 看板 | ActNow 新增 Alpha Radar 板块：情报流/评分/风险/成本/截止/档案+证据查看 | 手机端走查；证据链可点开原文 | 阶段2-5 数据 |
| 7 操作单联动 | executions 生成/确认/回填，与 launchpad 投递接口 | 全流程演练一单（人工执行回填） | 阶段5 通知、钱包侧限额设定 |
| 8 扩展与硬化 | ETH/Base/Solana 适配器、Redis 队列、健康看板、回测校准 | 新链适配器不改核心代码接入；漏报率统计 | 前序阶段稳定运行 |

## 资源与端口要求（主管落地参考）

常驻主机：2C4G 起步（监听+采集+n8n+Python 批处理同机），磁盘 ≥40G（日志轮转），
出站需通：各链 RPC WSS/HTTPS、Supabase、Telegram API、百炼 API、GitHub API。
入站：不裸露公网；Webhook 经 CF Functions 转发或反向隧道。端口均为内部
（n8n 5678、监听健康检查 9100 等，部署时定，不对外开放）。
