# Alpha Radar 第一阶段：数据源清单（六类）

口径：沙箱内无法直连外网核验的第三方接口/ABI 一律标「待核验」并给核验方法，
禁止编造接口、事件签名与限额数字。已在本站跑通的源标「已复用」。
所有源统一落 raw_items（content_hash 去重、source_time/detected_at 双时间、
confirmation 等级），归并与分级口径见 01-architecture 与 03-state-machine。

## 1. 链上（BNB Chain V1）

| 源 | 内容 | 接入方式 | 状态 |
|---|---|---|---|
| BNB Chain WSS RPC | 新区块、合约部署、工厂事件、流动性增减 | Node+ethers 长连接订阅+补扫 | 待核验：RPC 服务商选型/限额/是否支持 eth_subscribe logs 与 pending；核验：官方文档+小流量实测断线重连 |
| 发射台工厂合约事件 | 新币创建、内盘进度、毕业/DEX 迁移 | 订阅已知工厂合约日志 | 待核验：各发射台工厂地址与事件 ABI 必须以官方文档/链上已验证合约为准逐个核实，禁止凭记忆写签名 |
| DEX 工厂/路由事件 | Pair 创建、流动性添加/移除 | 订阅日志 | 待核验：同上，地址与 ABI 逐个核实 |
| 区块浏览器 API | 合约源码验证状态、持有人等补充 | HTTPS API | 待核验：接口与限额以官方文档为准 |

区分 Pending/Confirmed/Finalized；CREATE/CREATE2 部署识别需 trace 类接口，
多数公共 RPC 不提供，**待核验**（可能需付费 RPC 或用工厂事件替代）。

## 2. Launchpad / 打新

| 源 | 内容 | 状态 |
|---|---|---|
| 币安官方公告（Launchpool/上新/Alpha） | 新项目/轮次/时间/条件 | 已复用：本站 radar-launch/deals 已聚合币安公告与 TG 频道 |
| OKX 官方公告 | 同上 | 已复用：羊毛雷达已接 OKX 公告源 |
| 各 Launchpad 平台公开页/API | IDO/Fair Launch 轮次与白名单规则 | 待核验：逐平台确认有无公开 API、无则只抓公开页面且遵守 robots/条款，禁止绕过访问控制 |
| 积分/空投活动页 | 任务/积分/领取规则 | 待核验：同上；规则变化生成新版本 |

## 3. GitHub

| 源 | 内容 | 状态 |
|---|---|---|
| GitHub REST/GraphQL API | New Repo/PR/Commit/Release、依赖与配置变化 | 待核验：token 限额与搜索接口口径以官方文档为准；优先 Webhook（需公网回调，经 CF Functions 转发）+ 低频轮询兜底 |
| 目标组织/仓库清单 | SDK/Skill 新增 | 待主管/用户给名单，不自行臆测监控对象 |

## 4. 官方 API 与网站变化

公开 API 新增、响应结构变化、新活动页、文档变化、Claim/Airdrop 功能上线：
以官方文档站/公告页的公开内容为准，变更检测靠快照 diff（存 raw_items 载荷
哈希比对）。禁止绕过访问控制、身份验证或网站安全机制；需登录的内容不抓。
具体监控清单待用户给（项目官网域名列表），本阶段只定机制。

## 5. 测试网

新合约、新 RPC、Faucet、测试任务、积分机制、官方升级：以各项目官方公告与
测试网 RPC 为准，chain 字段记 `testnet:<name>` 与主网隔离，评分时参与成本
按测试币口径单独标注，不与主网机会混排。具体测试网清单待核验后逐个接入。

## 6. 社交信息

| 源 | 内容 | 状态 |
|---|---|---|
| X 官方/开发者账号 | 原创公告 | 已复用：本站已有 X 活动账号与 KOL 线索源（C 级，待核实标注）；官方账号清单待用户确认 |
| Telegram 官方频道 | 公开公告 | 已复用：币安官方 TG 双频道、Rocky 社区频道已接（t.me/s 静态抓取）；群聊需 Bot，待拍板 |
| 转发/营销垃圾识别 | 去重与降权 | 机制：content_hash 去重 + 来源分级（S/A/B/C）+ 同文多发只留原创首发 |

## 安全检测数据源（阶段5 接入，本阶段定口径）

GoPlus 等公开安全服务：**待核验**（接口、链覆盖、限额、字段语义以官方文档+
实测样本为准）。本地静态分析（字节码/已验证源码规则）与交易模拟（eth_call
模拟买卖）为自研，不依赖第三方结论。红线：第三方无异常不得标安全，
risk_status 归类见 src/scoring.js classifyRisk；每次检测存时间/来源/原始证据。

## 延迟与健康口径

每源记录 source_time/block_time/detected_at/confirmed_at/analyzed_at/pushed_at，
system_health 汇总采集/处理/推送延迟与漏报；RPC 断线、漏块、API 限流、
GitHub 采集失败、DB 连接失败、安全检测失败、Telegram 推送失败均独立告警。
