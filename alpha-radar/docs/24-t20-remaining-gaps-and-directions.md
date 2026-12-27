# T20 剩余缺口与方向（2026-12-27，只写文档，不改代码/DDL）

Task ID: T20
Task Name: 剩余未做项筛选排序与可执行方向
依赖任务: T19 PASS（c5f946a，本提交回填 docs/23 真库结果）
口径: 未核验的清单/端点/凭证一律写「待核验/待提供」，不写成已核实事实；难度为相对估计（低/中/高），不是工期承诺。

## 一、已完成清单（一行一项）

- T00 环境检查与双 Muse 分工方案（f0e93b2）
- 阶段1 T01 项目骨架与配置校验（5faece9）
- 阶段1 T02 日志与错误处理（90886ab）
- 阶段1 T03 源健康注册表（437040b）
- 阶段1 T04 阶段0自检收口（5246651）
- 阶段1 T05 数据访问与归并引擎（ed9fef9，真库冒烟 PASS）
- 阶段1 T06 生命周期状态机引擎（e8e02fd，真库冒烟 PASS）
- 阶段1 T07 通知队列引擎（80d7667；注入 sender+队列，真实发送器未接，见缺口 1）
- 阶段1 T08 人工决策/操作单引擎 decide（6100ef4）
- 阶段1 T09 健康与游标引擎（171b566）
- 阶段1 T10 端到端流水线与阶段1收口（3a88627）
- 阶段2 T11 第一批真实源：币安/OKX 公告 + TG 频道（9a2ab04，真库 PASS）
- 阶段2 T12 第二批真实源：X 平台已复用 17 账号（fabf259，真库 PASS，镜像波动如实 degraded）
- 阶段2 T13 BNB Chain RPC 只读探针 HTTPS/WSS（58ce540，真库 PASS）
- 阶段2 T14 PancakeSwap V2 PairCreated 采集（bdecda3，真库 PASS）
- 阶段2 T15 PancakeSwap V3 PoolCreated 采集（71814c7，真库 PASS）
- 阶段2 T16 four.meme TokenCreate 新代币采集（fdb8adf，真库 PASS，eventType=token_create）
- 阶段2 T17 four.meme LiquidityAdded 毕业/迁移采集（94b1002，真库 PASS，eventType=migration）
- T18 BSC Testnet + opBNB Testnet RPC 只读探针（ffd7462，真库 PASS，含 run1 opbnb 偶发超时 down 行）
- T19 GoPlus 代币安全检测→classifyRisk→risk_checks（c5f946a，真库 PASS，幂等复跑 duplicate）

当前边界：采集只入库（raw→Event→Project），不 evaluate/notify；安全检测单独跑、不改 events/projects 状态；通知只有队列与注入式 dispatch，没有真实发送器；链上是按需 HTTPS 一次性采集，没有常驻监听；公开站没有 Alpha Radar 看板。

## 二、剩余缺口表

| # | 项目 | 所属阶段 | 难度 | 当前状态 | 依赖 | 下一步方向 | 验收口径 |
|---|---|---|---|---|---|---|---|
| 1 | 通知真实发送器（Telegram + WxPusher 双通道同发） | 阶段6 通知 | 中 | 需凭证（契约部分可做） | TELEGRAM_BOT_TOKEN、TELEGRAM_CHAT_ID（及可选 TELEGRAM_ALERT_CHAT_ID）、WXPUSHER_SPT；先清理 T07 遗留 queued | 先写 env 驱动 sender + dry-run + 契约测试（mock HTTP，断言请求体/错误归类/不回显密钥）；把 T07 遗留 2 条 t07-smoke queued 标 suppressed 防误发（真库操作，主管执行或授权脚本）；凭证到位后切真实发送、双通道各发一条测试消息验证 | dry-run 不发真实请求且打印将发内容；无凭证如实 BLOCKED 列缺项；凭证到位双通道真实送达各 1 条且 notifications 行状态正确回写；t07-smoke 两条 suppressed 不再被 dispatch 捞起 |
| 2 | GitHub 官方仓库/Release 监控 | 阶段3 第二批源 | 低-中 | 需清单（解析器可做） | 先核验并固定官方仓库清单（owner/repo 逐个以官方渠道为准，不猜）；GITHUB_TOKEN 可选增强 | 优先 Atom feed：https://github.com/<owner>/<repo>/releases.atom 免 token 读取（主管 2026-12-27 实测 HTTP 200；本机共享出口 api.github.com 易 403，Atom 亦须实测复核）；ETag/Last-Modified 条件请求、entry id 去重、只记新 release/tag 入 raw→Event；API 仅在 token 到位后作增强 | 清单内每仓库 feed 可达性逐个实测记录；干跑抓到真实 release 入库、复跑 duplicate；feed 失败标 BLOCKED/degraded 不当无新版本 |
| 3 | 官网/API 快照 diff | 阶段3 第二批源 | 中 | 需清单 | 先固定官方域名/API 清单（逐个核验归属，不猜）；部分站点可能需反爬策略确认 | 抓正文/JSON→规范化→内容 hash 存快照→diff 出新增公告/文档变更段落入 raw；噪声过滤（时间戳/广告位/动态计数）与最小变更阈值；失败标 BLOCKED 不当无变更 | 清单内每目标基线快照建立；人为构造变更（本地 fixture）diff 命中；真实复抓无变更时零新增、页面改版时只报变更段 |
| 4 | 采集→evaluate→notify 自动编排 + 双评分落库 | 阶段5/6 串联 | 中 | 可做（dry-run 部分）；真实发送需凭证（缺口 1） | evaluate/双评分纯函数已有（scoring/lifecycle）；通知真实发送依赖缺口 1 | 无凭证先做 dry-run 串联：采集后对新事件跑 evaluate+双评分落 scores、通知只入队不发送，全链幂等（重跑不重复评分/入队）；凭证后再接 dispatch 真实发送；C 级只记录不推送规则保持 | dry-run 全链跑通且复跑零重复；scores 多版本不覆盖；queued 通知与优先级分流正确；无凭证时发送环节如实 BLOCKED |
| 5 | WSS 常驻实时监听守护进程 | 阶段2 深化/阶段8 | 高 | 需主机 + 后置 | 常驻主机（24h 在线）；专用 RPC/WSS 端点（BNB_RPC_WSS 指向可用服务商，公共端点限流已实证）；进程守护/日志轮转 | 源稳定后再上：订阅 PairCreated/PoolCreated/TokenCreate/LiquidityAdded，断线重连+游标补扫（复用现有 HTTPS 采集补洞）、确认层级（pending/confirmed/finalized）、reorg 回退、延迟指标入 system_health | 守护进程连续运行观察期（如 7 天）无漏块（与 HTTPS 补扫对账一致）；断网演练能重连补齐；reorg 构造测试回退正确 |
| 6 | ActNow 站 Alpha Radar 看板/只读 API | 阶段7 看板 | 中-高 | 需部署权限 + 后置 | Cloudflare Pages Functions 部署（现有 actnow 站点权限与发布流程）；只读数据源（Supabase 只读口径/缓存策略先定） | 先定只读接口契约（事件列表/详情/健康/风险，分页与缓存 TTL，公开字段白名单，私有数据不进公开页）；再做前端页面，Muse 真机视觉验收；与现有站导航/设计基线对齐 | 接口只读且字段白名单核对通过；真机走查无横滚/数据与库内一致；源失败时页面如实标 stale/BLOCKED 不编造 |
| 7 | executions 操作单 API/一次性确认/回填 + launchpad 联动 | 阶段6/执行 | 高 | 后置（设计可先行） | T08 decide 已有；涉资金操作必须人工一次性确认（红线：不自动交易/签名/支付）；launchpad 联动口径待定 | 先设计接口与审计：操作单生成→人工一次性确认（过期作废）→执行回填（tx/结果/失败原因）全程留痕；与 launchpad 的事件/决策关系先写契约再接；不碰私钥、不代签 | 设计文档评审通过；dry-run 操作单全流程（生成/确认/过期/回填）测试覆盖；无确认绝不产生执行记录 |
| 8 | 多链扩展 ETH/Base/Solana | 阶段3/8 | 高 | 后置 | 各链 RPC/WSS 端点与工厂/发射台合约逐个核验（不猜地址/ABI）；Solana 非 EVM 需单独适配 | 按 T13–T17 同模式逐链推进：探针→工厂事件→发射台事件→安全检测链参数；一次一链、验收后下一链 | 每链探针 chainId/块高实测、事件解码真实日志验证、真库幂等，与 BNB 同口径 |
| 9 | Redis | 阶段4+/8 | 中 | 后置 | 常驻主机或托管 Redis 凭证（REDIS_URL）；明确用途（队列/缓存/限流）再引入 | V1 不引入；当通知队列/采集调度量级需要时再评估，接口层预留但不预埋 | 引入前有量级证据与回退方案；引入后现有单测/真库流程不回归 |
| 10 | 健康看板（源健康/游标/延迟可视化） | 阶段7/8 | 中 | 后置（数据已有） | system_health/source_cursors 数据已持续落库；展示层依赖缺口 6 的只读 API | 先以只读 API 暴露 health/cursor 汇总，再做看板；down/degraded/stale 口径与 source-health 既有规则一致 | 看板数值与库内实查一致；源 down 时如实标红不隐藏 |
| 11 | 回测校准（评分/风险规则历史回放） | 阶段8 | 高 | 后置 | 足够历史样本（事件+结果标注）；结果标注口径先定（毕业/上线/归零等以链上事实为准） | 用已入库事件回放双评分与风险映射，统计命中/误报，阈值调整走版本化（score_version）不覆盖历史 | 回放可复现（同输入同输出）；校准结论附样本量与置信说明，不夸大 |
| 12 | GoPlus 复检版本化与集中度映射 | 阶段4 深化 | 低-中 | 可做（需先定口径） | T19 现口径同 event 只检一次；复检触发条件（时间/状态变化）待主管定 | 定复检口径后改幂等键为 (event, checker, 检测批次/日期) 或新增行保留历史；owner/holder 集中度、LP 锁定映射阈值先以真实样本核对再定，不拍脑袋 | 复检不覆盖旧行；集中度映射有真实样本证据与阈值依据记录 |
| 13 | 测试网探针偶发超时重试 | 阶段2 维护 | 低 | 可做 | T18 run1 opbnb eth_chainId 8s 超时已如实落 down；主管结论后置加重试 | probeHttps 增加有限重试（仅 timeout/429 类，退避后重试 1 次），主网探针同步受益；重试仍失败照常 down | 单测覆盖超时后重试成功/仍失败；真实干跑双网 ok |
| 14 | X 镜像源稳定性（xcopy.uk 空镜像/502） | 阶段2 维护 | 中 | 需清单/凭证待定 | 现 17 账号清单已固定；官方 X API 需凭证与费用评估，未核验 | 维持现状如实 degraded；如要根治先核验官方 API 权限/价格再决策，不擅自引入付费 key | 现状口径不变；引入新通道前有核验记录与主管批准 |

## 三、按前置条件分类

现在就能免凭证做的（只等主管排期）:
- 缺口 4 的 dry-run 串联（采集→evaluate→双评分落库→通知入队不发送）与幂等。
- 缺口 1 的 sender 契约部分：env 驱动 sender + dry-run + mock 契约测试；T07 queued 清理脚本（真库执行需主管操作或授权）。
- 缺口 2 的 Atom 解析器与去重逻辑（清单到位即可接真实仓库；解析器先用 fixture/任一公开仓库验证技术链路，但不把未核验仓库写成官方清单）。
- 缺口 12（口径先定）、缺口 13（探针重试）。

需要用户/主管提供后才能做的（逐项变量名/权限）:
- 缺口 1 真实发送：TELEGRAM_BOT_TOKEN、TELEGRAM_CHAT_ID（可选 TELEGRAM_ALERT_CHAT_ID）、WXPUSHER_SPT，填入部署环境 Secret，不进代码/聊天。
- 缺口 2/3 清单：GitHub 官方仓库清单、官网/API 清单（逐项核验归属后固定）；可选 GITHUB_TOKEN 增强。
- 缺口 6：Cloudflare Pages Functions 部署权限与发布确认（现有 ActNow 站点流程）。
- 缺口 8：各链专用 RPC/WSS 端点（ETH/BASE/SOLANA 的 HTTPS/WSS env），合约地址逐个核验。
- 缺口 9：REDIS_URL（托管实例）或常驻主机自建。

需要新增主机/部署的:
- 缺口 5 WSS 常驻守护进程：24h 常驻主机 + 进程守护 + 专用 WSS 端点，Cloudflare Pages/Actions 不适合常驻监听。
- 缺口 6 看板：Pages Functions 部署（非新主机，但需走现有站点发布流程与真机验收）。
- 缺口 9 Redis 自建时需主机；托管则只需凭证。

## 四、推荐下一步顺序

1. 先做免凭证地基：缺口 1 sender 契约 + dry-run + T07 queued 清理准备，缺口 4 dry-run 编排串联——把「发现→评分→入队」全链在无凭证下跑通并幂等，凭证一到只切发送开关。
2. 并行准备清单类：缺口 2 Atom 解析器先行，官方仓库清单请主管确认后接入；缺口 3 清单同理，清单未定不抓取。
3. 小步维护穿插：缺口 13 探针重试、缺口 12 复检口径（主管定触发条件后实施）。
4. 凭证到位后：缺口 1 双通道真实发送验证 → 缺口 4 接真实 dispatch。
5. 后置大项按依赖推进：缺口 6 看板（先只读 API 契约）、缺口 5 WSS 守护（等常驻主机与专用端点）、缺口 7 操作单（先设计审计）、缺口 8 多链逐链、缺口 9/10/11 随量级与样本积累再启动。

本轮边界重申：T18 已完成双测试网探针（偶发超时如实 down、重试后置为缺口 13）；T19 已完成 GoPlus 映射与 risk_checks 幂等写入（复检版本化为缺口 12）；两者都不改变「采集只入库、安全检测单独跑、通知未真实发送」的现状。本轮到此暂停，等主管定下一步排期。

Git Commit: 见推送记录（随下个任务回填）
状态: PASS（文档完成；未改代码/DDL）。暂停等主管定排期。

## 三、状态同步（2026-12-27，T28 时点）

- T21 缺口1 前半完成：sender 契约+dry-run+smoke 清理（4a37c74），
  真实发送仍等凭证，未发送过。
- T22 缺口4 前半完成：orchestrate 编排 dry-run/--run 入队（c83908d），
  真实 dispatch 等缺口1 凭证。
- T23 缺口13 完成：testnet probe 重试（47d0b52）。
- T24 缺口2 完成：GitHub Release Atom 三仓固定清单（965c7de），真库入库。
- T25 缺口12 前半完成：GoPlus batch 复检版本化（b2c1aee），真库 id7/id8；
  集中度阈值未定（样本已记 docs/29）。
- T26/T27 缺口7 前半完成：操作单设计（42b55c7）+ CLI/审计表 0002
  （ae69b76），真库烟测通过；launchpad 联动与看板 API 后置。
- T28 缺口3 前半：snapshot-diff 通用引擎（本轮），官方清单未核验
  前不接生产。
- 仍未完成：缺口1 真实发送（凭证）、缺口3 官方清单接入、缺口5 WSS
  常驻、缺口6 看板、缺口8 多链、缺口9 Redis、缺口10 健康看板、
  缺口11 回测、缺口12 集中度阈值、缺口14 X 镜像稳定性。
- T29 受阻缺口设计文档 docs/33（缺口1/3/5/6/8/10/11/14 契约与验收，只写文档）。
- T30 缺口3前半：首批3目标签核入固定清单+snapshot_runs 0003提案+collect CLI（本轮），等主管应用0003真库两轮。
- T31 缺口6+10 只读 API（Pages Functions 白名单路由，本轮），等主管配 CF env 线上实测。
- T32 缺口3后半：snapshot 变更入 raw→Event+health+小时 workflow（本轮），等主管配 secrets 验收真跑。
- T33 snapshot ingest 语义修正：去 projectName、每次变更新 Event 复用 Project（本轮）。
- T34 缺口4后段：snapshot 变更接 orchestratePending 自动编排，集成测试通过，workflow 步骤待主管网页添加（本轮）。
- T35 缺口6+10 前端看板：雷达页 Alpha 情报 tab 只读消费 /api/alpha/*（本轮，线上验收见 docs/38）。
- T36 缺口12后半：GoPlus 集中度阈值映射（owner/creator>10%、top10 unlocked>80% warning，零地址/烧币陷阱处理），见 docs/39（真库批次 t36conc20261227：8 written id9-16、12 failed 未写库）。
- T37 缺口11前半：回测纯回放工具+只读 CLI（Wilson/分桶/n>=30 才许结论），见 docs/40（主管真库只读复跑 PASS：events50/scores9/labels0）。
- T38 缺口14：X 镜像回退 X_RSS_BASES（默认仅 xcopy.uk，候选实测无稳定第二镜像），见 docs/41（本轮）。
- T39 GoPlus 候选污染修复：只查 token_create/migration，排除 liquidity/ido，见 docs/42（本轮）。
- T40 缺口8第一步：Base PancakeSwap V2 PairCreated 采集已做（base-pairs 独立源/游标，真实 dry-run 8 条幂等），V3/launchpad/GoPlus Base 待续，见 docs/43（真库已验收：events 59–67）。
- T41 缺口8第二步：Ethereum Uniswap V2 PairCreated 已做（eth-pairs 独立源，dry-run fetched24/kept20 截断 degraded），见 docs/44（真库已验收：events 68–105）。
- T42 缺口8：Ethereum Uniswap V3 PoolCreated 已做（eth-v3-pools，dry-run 18 条幂等），SOL 等待续，见 docs/45（真库已验收：events 106–123）。
- T43 缺口1：ntfy 免费通道已真库验收（8 条 queued 全 sent、实际收到 4 条去重、queued 清空）；Telegram/WxPusher 凭证到位后仍优先原通道，见 docs/46。
- T44 缺口7：executions HTTP API 已做（owner Bearer 鉴权、白名单、token 一次），launchpad 联动仍后置，见 docs/47（本轮）。
- T44 缺口7：executions HTTP API 线上验收通过（401/回退 token/create id4/confirm/result failed），launchpad 联动后置，见 docs/47。
- T45 缺口4：Solana Pump.fun 新代币采集已做（solana-pump，真实 CreateV2 fixture，dry-run 如实 0 create），真库待主管，见 docs/48（本轮）。
- T45-fix：真库 create 落库 400（ck_events_contract_lower 与 Solana base58 大小写冲突），迁移 0002_solana_contract_case.sql 已备待主管应用后重跑，见 docs/48。
- T45 真库验收通过（事件 id=126）；T45.1 cursor 分页回溯防窗口滑出，见 docs/48。
- T46 GoPlus 多链 bnb/base/eth + solana unsupported_chain，见 docs/49。
- T47 快照目标扩至 6（docs-base/opbnb-docs/bnbchain-docs），workflow orchestrate 六源待主管网页端，见 docs/50。
- T48 Base Uniswap V3 PoolCreated 采集 base-v3-pools，见 docs/51。
- T50 outcome_labels 表/导入/回测读取就绪，迁移待主管应用，见 docs/54。
