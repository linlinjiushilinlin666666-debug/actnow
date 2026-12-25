# ActNow 前端设计底稿（可直接贴给 Gemini）

> 用途：给 Gemini 做 ActNow 前端改版/新设计时的现状基线。只写 2026-12-26 在本地仓库核实到的可核验现状，不含推测。
> 原文文件（不在本底稿整段贴出，太大）：`~/workspace/actnow-site/index.html`（757 行）、`~/workspace/actnow-site/styles.css`（782 行）、`~/workspace/actnow-site/app.js`（6021 行）。该目录不是 git 目录。
> 技术形态：单页静态站，hash 路由，无框架；`index.html` 静态骨架 + `app.js` 渲染动态区 + `styles.css` 全局样式。PWA（manifest.json、sw.js、apple-touch-icon）。深色主题，`theme-color #0e1113`。
> 红线（改版时必须保留）：不编数据，源不可达/无数据标「待接入/待核实/暂无」并写原因；机会等级、风险、可信度、价值分是分开的轴，永不合成总分；C 级只记录不推送；不喊单、不给目标价；公开页不露余额/持仓/UID，个人数据只存各自浏览器 localStorage；不存密码/验证码/助记词/私钥；外链校验官方域名。页面中存在的口令/Key 输入框只描述字段（见 §9），本底稿不含任何 token/密钥/env 值。

---

## 1. 板块结构总览

### 1.1 顶部导航与告警条（全站常驻）

- 顶栏 `.topbar`：sticky 吸顶，`rgba(14,17,19,.9)` + `backdrop-filter: blur(14px)`，底边 `1px solid rgba(46,189,133,.25)`，内边距 `12px clamp(14px,4vw,36px)`。
- 左：品牌 `.brand` 内联 SVG Logo（`.brand-logo` 高 36px，≤560px 时 30px），点击回 `#home`。Logo 图形为几何山峰 A + 绿色上箭头 + 文字 Act（米白 `#eceff1`）Now（信号绿 `#2ebd85`），viewBox `0 0 360 120`。
- 右：导航 `.nav`（横向可滚动、隐藏滚动条、溢出时右缘渐隐 `.has-more` 遮罩），7 项，顺序固定：
  1. 总览 `#home`（data-route=home）
  2. 机会雷达 `#radar`
  3. 平台预测 `#predict`
  4. 羊毛 `#deals`
  5. 内容工厂 `#automation`
  6. 搞懂再押 `#tutorials`
  7. 模型资源 `#models`
- 导航项 `.nav a`：15px（≤560px 13–14px）、muted 色、圆角胶囊；选中态 `.nav a.active`（后段覆盖层）：透明底、白字加粗、底部 2px 信号绿下划线（`box-shadow: inset 0 -2px 0 var(--accent)`）、去圆角。
- 告警条 `#alertBar.alert-bar`：位于顶栏与 main 之间，默认 `hidden`，有触发才显示；最大宽 980px 居中，信号绿边框 + `rgba(46,189,133,.1)` 底，15px；每条前置 `.a-tag`「播报」（accent2 加粗）。触发条件（`renderAlerts`，每 15 秒检查）：BTC 5 分钟涨跌 ≥0.5%（优先）或 15 分钟 ≥0.8%；资金费率年化绝对值 ≥50%；72 小时内宏观事件倒计时（`MACRO_EVENTS` 硬编码表）。无触发整条隐藏。
- 页脚 `.footer`：`ActNow · 信息与模拟工具，非投资建议`，13px 灰字。
- 回到顶部按钮 `#backToTop.back-to-top`：fixed 右下圆钮 52px（移动 54px），绿渐变，箭头 + 「回顶」10px，滚动后 `.show` 浮现，尊重 `prefers-reduced-motion` 与 safe-area。

### 1.2 路由与页面清单

路由表（app.js `routes` + `applyRoute`）：`home / radar / predict / longshort / deals / automation / tutorials / models`，共 8 个 `section.page#page-*`，hash 切换、非当前页 `hidden`、切页滚回顶部、未知 hash 回 home。

| 路由 | 页面标题（section-head h1） | 导航可见 | 说明 |
|---|---|---|---|
| #home | （落地页，无 section-head） | 总览 | hero + 板块卡 + 今日必薅 + 机制/规则/FAQ |
| #radar | AI 机会雷达 | 机会雷达 | 6 子集 tab，见 §3 |
| #predict | 平台预测 | 平台预测 | TopNod BTC 5 分钟局，见 §2 |
| #deals | 今日羊毛 | 羊毛 | 情报流 + 账本 + 账号档案，见 §4 |
| #automation | 内容激励 UGC | 内容工厂 | 币安广场手动发布 / AI 手发帖，见 §6 |
| #tutorials | 教程 | 搞懂再押 | 12 条折叠问答，见 §5 |
| #models | 模型资源 | 模型资源 | 静态卡片目录，见 §7 |
| #longshort | 多空指标 | **不在导航**（隐藏路由） | 仅雷达页底部链接「打开多空拥挤度 →」可达，见 §8 |

### 1.3 主管台看板是否在前端可见（核实结论）

**不在前端可见。** 在 `index.html`、`app.js`、`styles.css` 三文件中检索 `agent-presence`、`agent-tasks`、「主管」均为 0 命中：前端没有主管台/在线心跳/任务进度任何 DOM、路由或请求。agent 队列与 presence 只有后端接口（`functions/api/agent-tasks*`、`functions/api/agent-presence*`），主管台若存在应在站外/他处，本底稿不描述其界面。

### 1.4 总览页（#home）字段顺序

1. Hero `.hero`：kicker「先看清，再行动」（`.hero-kicker` 13px 字距 .35em accent2）→ H1 `ActNow`（Now 为 accent 色，`clamp(52px,13vw,104px)` 900）→ `.hero-sub` 副文案 → CTA 双按钮（`.btn-primary` 看本局预测 / `.btn-ghost` 先学规则）。
2. 事实条 `.fact-grid` 3 列：`2分半 / ≥0.08% / 全记录`（`.fact strong` accent 大数字 + 说明）。
3. 信号流程 `.land-sec` + `.flow` 4 列步骤卡（编号圆 + 标题）：开盘价定格→偏离测算→2分半决策→结算复盘；下挂折叠「流程解释」。
4. 主要板块 `.cards` 4 张入口卡（`.card[data-sec]`：图标 `.card-icon` + h2 + p + `.card-go` 进入 →）：平台预测 ◎ / 机会雷达 ◎ / 今日羊毛 ✦（橙色识别）/ 搞懂再押 ▤（紫色识别）。
5. 今日必薅 `#homeDeals`（默认 hidden，有数据才显示）：标题行 + 全部情报链接 + `.home-deals-list` 卡片网格（与羊毛页 top-deal 同卡面，取 3 条）。
6. 机制要点 `.mech-grid` 2 列 4 卡：彩池制赔付 / 分档押分 / 停押线 / 自建跟注。
7. 规则口径：4 个折叠面板（结算口径 / 决策与分档 / 赔付估算 / 周期与免费分）。
8. 常见问题 `.faq`：4 个 details 折叠。
9. 结尾 CTA `.cta-end` + 风险披露 `.fineprint`。

---

## 2. 平台预测（#predict）

渲染：`renderPredict`（决策区+统计+仪表）、`renderPlan`（我的押分/跟注）、`renderRecords`（记录）。平台切换条 `.pf-tabs` 在标题上方：`TopNod · BTC 5-MIN · LIVE`（`.pf-tab.on` 信号绿底）+ 两个禁用占位 `新平台 COMING SOON`、`算分工具 COMING SOON`（`.pf-tab.soon` 半透明）。

### 2.1 决策区字段顺序（`.panel.predict-panel` 内自上而下）

1. 本局行 `.round-row`：左「本局」label + `#roundRange` 时间区间（22px）；中语音开关按钮 `#barkToggle.bark-toggle`（决策语音播报开关，`.off` 半透明）；右倒计时 `.countdown-box`：`#countdownLabel`（距决策（2分半）/距下注截止/距下一局）+ `#countdown`（34px 等宽数字 accent2；决策后至截止前 `.urgent` 变 warn 黄）。
2. 决策框 `#decisionBox.decision`（居中大卡，状态色见 §10）：`#decisionTag.decision-tag` 胶囊标签 → `#decisionMain.decision-main` 主结论（`clamp(30px,8vw,46px)` 900，如「押涨 ↑ · 模拟押 X 分」「不押」）→ `#decisionSub.decision-sub` 说明 → `#decisionRefresh.decision-refresh`（12px 半透明「自动刷新中（只刷新本版块）· 价格更新 HH:MM:SS」）。
   - 状态文案：行情不可用「暂时拿不到价格」/ 等待开盘价定格 / 等待决策时点（带当前偏离预览）/ 本局建议·截止前下注 / 本局已截止。
3. 统计网格 `.stat-grid` 5 格 `.stat`（label 13px muted + strong 19–24px 等宽）：实时价 (USD) `#livePrice` / 本局开盘价（起始K线收盘）`#openPrice` / 偏离 `#deviation`（正绿 `.pos` 负红 `.neg`）/ 模拟押分 `#stake` / 本局 EV（估算）`#evValue` + `.stat-note#evNote` 小字口径。
4. 我的押分 `.plan-box`（紫边框 `rgba(167,139,250,.4)` + 淡底）：`.plan-head` 标题+说明 → `.plan-inputs` 输入网格（我的当前分数 `#planBalance` 数字框 / 本周第几天 `#planDay` 下拉 1–7 / 第7天打法 `#planMode` 下拉，仅第 7 天显示 / 今日开始分数 `#planDayStart` 可选）→ `#planOut.plan-out` 结论行（18px 800，停押时 `.warn` 黄字）→ `.plan-session` 跟注按钮行（开始跟注/结束跟注/本局没押 `.plan-btn`，ghost 次按钮）+ `#planSessionInfo` 状态小字 → `#planHistory.plan-history` 最近 5 条记录一行小字 → 折叠「跟注方案参数」。
5. 偏离仪表 `.meter`：`.meter-track` 红→灰→绿渐变轨 + 中间 `.meter-zone` 黄色不押区（±0.05%）+ 白色针 `.meter-needle`（±0.30% 映射）+ `.meter-scale` 刻度 -0.30%/-0.05%/0/+0.05%/+0.30%。
6. 数据源行 `#priceSource.source-line`：数据源名 + 更新于北京时间日期时间；不可用时「行情不可用，自动重试中。」

### 2.2 记录与规则（决策区下方）

- 记录折叠 `#recordsFold`（默认折叠）：summary `#recordsSummary` 动态标题「记录（近 N 局 · 押 M 局 · 胜率 X% · 模拟盈亏 ±Y 分）」→ `.records-stats` 5 格统计（押分局数/胜率/总模拟押分/模拟总盈亏（估算）/EV 合计（估算））→ `#recordsList` 逐局行 `.record-row`（左：时间区间 + `.record-dir.up/down/skip` 方向与模拟押分；次行 `.record-sub` 开盘价·决策偏离·EV估算；右跨两行 `.record-result` 胜/负 ±分）→ `#recordsNote` 口径长注。
- 「怎么押」折叠：时机/结算口径/方向/门槛/押分/赔付/EV 估算/记录口径/声明，静态文案。

---

## 3. 机会雷达（#radar）

骨架（index.html 静态）：标题 + 副文案（雷达扫描→分级 S/A/B/C→执行→复盘账本）→ 行情条开关 `.radar-ticker-bar`（默认折叠，点开才请求）+ `#radarTicker.radar-ticker` 横滑行情条（`.rt-item` 名称+价+涨跌）→ 子集 tab `.radar-tabs`（横滑，按钮含小字副标）→ 风险披露 `.radar-risk`（黄边框淡黄底 13px，常驻）→ `#radarBody` 动态区 → 底部多空拥挤度链接。
子集 tab 静态顺序为打狗/股票套利/主流股抄底/币安打新/活动策略/复盘账本，`radarRender` 首次渲染时按决策优先级重排为：**打狗 → 币安打新 → 股票套利 → 主流股抄底 → 活动策略 → 复盘账本**。tab 副标：打狗「分钟级 · 高危」、套利「事件级」、抄底「天—周级」、打新「上新窗口」、策略「策略笔记」、账本「壁垒层」。
通用卡面 `.sig-card`（panel 渐变、14px 圆角、内边距 12–16px）；卡头 `.sig-head`、名称 `.sig-name`（16px 800，溢出省略）、副标 `.sig-sub`（12px muted）、右上窗口 `.sig-window`、价格行 `.sig-price-row`（`.sig-price` 22px 800 + `.sig-chg` 右对齐涨跌）、三行简报 `.sig-brief`（看点/风险/下一步，标签 `.brief-see/.brief-risk/.brief-next`）、次级折叠 `.radar-subfold`、详情两列 `.sig-detail`（76px 标签列 + 值）、操作行 `.sig-actions`、空态 `.radar-empty`（虚线边框居中）、小节标题 `.radar-sec-title`（16px 800 + small 说明）、筛选行 `.radar-filter`（胶囊按钮，`.on` 信号绿底）、搜索行 `.radar-search`。

### 3.1 打狗（dogs，`radarRenderDogs` / `radarDogCard` / `radarDogDetail`）

自上而下：实战账号入口（`radarAccountEntryHtml`，见 §3.7）→ 搜索框（币种/名称/合约，已加载内过滤）→ 链筛选（全部/Solana/BSC/Base/ETH，带条数）→ 状态筛选（全部状态/新池/临近上线/已上线 DEX，带条数）→ 等级筛选（信号队列/A级/B级观察/C级记录）+ 排序（按等级/成交额/涨跌1h/池龄新/市值）→ 「信号队列」标题 + `.dog-live` 更新时间行 → 源状态/链状态/独立机会数说明行（`.source-line`，含 stale/缓存标注）→ 信号卡列表 → 我的持仓（`radarHoldingsHtml`）→ 动态流·博主信号 C 级线索（`radarBloggersHtml`）→ 聪明钱钱包跟踪（`radarWalletsHtml`，自填地址）→ 人工录入表单 → 账户折叠 → 规则与复盘折叠。

打狗卡字段顺序（Gate 行布局）：
1. `.dog-gate-row`：等级徽章 `.grade.grade-S/A/B/C`（30px 方块）+ 代币头像 `.dog-avatar-wrap`（26px 圆，图片盖首字母色块兜底）+ 左列 `.dog-gate-left`（名称+ ticker 小字+热度火标 `.dog-fire`；副行链标签 `.sig-chain` + 池龄 + 雷达首次捕获 + 抓取时间）+ 右列 `.dog-gate-right`（市值 `.dog-gate-mcap` 16px 800；1h 涨跌）。
2. `.dog-subrow` 副行：1h量·流动性 / 持有人文本 / 最新价·5m·24h·价源。
3. `.dog-pills` 徽章行：付费推广（若有）/ 风险 chip / 状态阶段 chip（新池/临近/已上线+毕业%）/ 追高风险 / 同名 N 个地址 / stale 缓存 / 持续关注中。
4. 迷你分时 `.dog-mini`：15m 近 30 根 sparkline + 量能柱 + 右上标签 `.dog-mini-tag`；无图时空态文案（展开卡看 K 线 / K线待接入·退避重试+区间涨跌）。
5. `.sig-brief` 两行：风险 / 下一步（+ AI 策略行，`radarAiStrategyHtml`）。
6. 展开区（`radarDogDetail`，同时只展开一张，首次自动展开第一张 A/B）：周期条 `.kline-tfbar`（1m/5m/15m/1h/4h + 缩放按钮）→ 参数条 `.kline-statbar.kline-statbar-slim` 3 格（最新价 / 5m·1h涨跌 / 1h成交额）→ 价源偏差警告（>5% 时）→ 价格口径注 `.kline-note` → K线图 `.kline-box`（canvas `.kline-chart` 264px/移动 232px，OHLC 行 `.kline-ohlc`，大户/开发者/监控成交标记）或待接入空态+区间涨跌条 `.interval-bars`（明确标「区间涨跌·非K线」）→ AI 速读框 `.dog-ai-box`（折叠）→ 安全检查 `.sig-detail`（`radarSecHtml` + `.sec-grid` 安全明细小卡）→ 风险结构折叠（持有人/Top10/开发者/内部人/LP/开源/税/黑名单）→ 同名假币提醒行 → 「参数与依据」折叠（区间高低/流动性市值/买卖盘比/24h量笔数/平台社交/实例/背书/分级依据/扫链来源/聪明钱/毕业进度/触发依据/信号时间戳/持有人/模型结论/失效条件/合约来源）→ 大额成交（`radarTradesHtml`）。
7. 操作行：展开/收起 K线、记入复盘账本（模拟）（已记则禁用）+ 交易跳转链接 `.radar-trade-link`（白名单域名）。

### 3.2 股票套利（arbitrage，`radarRenderArbitrage`）与主流股抄底（dip，`radarRenderDip`）

两子集共用股票域组件（`radarStockCommon` / `radarStockKlineHtml` / `radarGammaHtml` / `radarEdgarHtml` / `radarWatchlistHtml` / `radarSpreadHtml` / `radarFundFlowHtml` / `radarBubbleHtml`），市场切换美股/A股/港股（`.radar-filter`，A股红涨绿跌、其余绿涨红跌，行尾标注）。权威档位 chip `.tier-chip`：档位1 SEC EDGAR 官方 > 档位2 CBOE 期权链 > 档位3 Yahoo 延迟行情，每块标注。
- 套利顺序：事件队列·SEC EDGAR（申报卡：表单 chip+公司名+标题+档位/来源行）→ 指数调整说明行 → 共用区（市场筛选、股票 K线卡、美股伽马 GEX 或 A/港资金流、EDGAR 权威数据、风险×回撤泡泡图折叠）→ 价差队列折叠（双重上市/ETF 指示性价差，`.spread-bar` 发散色条）→ 持仓/账户/规则折叠。
- 抄底顺序：共用区（同上）→ 抄底观察名单（卡：名称+示例名单档位 chip+距60日高点 / 价格+日涨跌 / 60日走势 sparkline `.dog-mini` / 波动动量折叠：20日波动率、5日动量；按回撤排序）→ 持仓/账户/规则折叠。
- 伽马卡字段：标的切换（SPY/QQQ/NVDA/TSLA/AAPL）→ 现价 + 净伽马 GEX/1% + 零伽马 → Greeks 三格（OI加权 Delta/Theta/Vega）+ ATM 行 → 墙位与 IV 折叠（Call Wall/Put Wall/IV30）→ 伽马柱图 `.gamma-bars`（行：行权价 `.k` + 轨道 `.gamma-track/.gamma-fill.pos/neg` + 值 `.v`，零伽马/Call/Put 虚线标记 `.gamma-marker.gm-zero/gm-call/gm-put`）→ 来源注。
- 股票 K线卡 `.chart-card`：标题+档位 chip+口径 small → 标的切换 → 周期条（1m/5m/15m/1h/日线）→ 参数条（最新价/涨跌对前收/区间成交量）→ canvas → 区间高低与口径折叠。

### 3.3 币安打新（launch，`radarRenderLaunch`）含铸造/NFT/NFD

顺序：扫描条 `.radar-scanbar`（上次扫描时间+结果+扫描按钮）→ 官方渠道指引块 `.official-channels`（白名单外链 chip `.official-link` + 说明）→ 打新窗口·Alpha 空投/钱包 TGE（`radarAlphaCardsHtml`）→ **铸造 / NFT / NFD 独立组**（`radarMintHtml`，X KOL 线索）→ 项目库（`radarLaunchLibHtml`，本地留痕：搜索+状态/类型筛选+卡+手动添加表单）→ 打新账号（本地昵称）→ Alpha 代币雷达（`radarBinanceAlphaHtml`：积分倍数币 + 最新上线前 20）→ 交易大赛/活动（近 30 天公告）→ 项目卡队列（Launchpool/Megadrop/HODLer 公告）→ 持仓 → 五条打新线入口折叠（Alpha 空投/钱包 TGE/Launchpool/Megadrop/HODLer 卡）→ 账户/规则折叠。
- Alpha/TGE 卡：类型 chip（Alpha 空投/钱包 TGE）+ 发布时间 → 标题 `.sig-title-line` → 积分门槛·截止/窗口行 → 扣分/数量/来源折叠（提取不到标「待核实」）→ 新闻原文链接 + 存入项目库按钮。
- 铸造卡：类型 chip（铸造/Mint、NFT、NFD 等，`radarMintType`）+ 标题链接 + 「博主线索·以官方为准，不背书」注。
- Alpha 代币卡（`radarAlphaTokenCard`）：标签 chip+symbol+链标签+TGE/空投标记 chip+上线时间 → 价格+24h 涨跌 → 量/流动性/市值/积分倍数折叠+合约 → 存项目库+交易跳转。
- 项目库卡：类型 chip+名称+状态（右）→ 记录时间/账号/备注 → 状态下拉+删除等操作。

### 3.4 活动策略（strategy，`radarRenderStrategy`）

纯笔记页：标题+边界说明（不接交易接口、不自动挂单、不承诺收益）→ 策略卡 4 张（同价贴口单/限价挂单/最优价跟随/maker 挂单领返佣·积分；字段：名称+记录日期 / 下单方式 / 适用活动类型 / 要点 / 风险点）→ 待补录条目位空卡。

### 3.5 复盘账本（ledger，`radarRenderLedger`）

顺序：实战账号入口 → 信号源/模型命中率（`radarLedgerStatsHtml`，现价回填）→ 落账记录卡列表 → 账户/账本规则折叠。
落账卡：等级徽章+symbol+风险 chip+类型（模拟/真实）·北京时间+落账价（右）→「快照与来源」折叠（备注/价格·流动性·市值快照/合约链/安全检查快照/来源/现价与较落账涨跌）。

### 3.6 雷达共用件

- 实战账号入口 `.radar-account-entry`（打狗/账本顶部，打新另有打新账号区）：当前账号 chip、账号 chip 列表（设为当前/删）、昵称+备注输入、添加按钮、本地存储红线注。只记昵称/备注。
- 我的持仓（`radarHoldingsHtml`）：本地录入卡（名称/数量/成本等）+ 现价汇总，空态文案；公开页不露。
- 账户折叠 `radarAccountFold`、规则折叠 `radarRulesFold`（各子集尾部，默认折叠）。
- 博主动态卡（`radarBloggerCard`）：C 级徽章+账号名+正文+原文链接。
- 钱包跟踪卡：标签+地址+最近交易行（时间/方向/金额）。

---

## 4. 今日羊毛（#deals）

渲染：`renderDeals`（状态行/今日必薅/即将截止/分类 chips/数据源状态/首页必薅）、`renderDealList`（全部情报列表）、`dealBadges/dealFold/dealCountdown/dealAuthor/dealJoinWayLine`（卡面件）、账本 `woolRenderStats/woolRenderLedger/woolRecordCard`、账号 `woolRenderAccounts`。

### 4.1 顶部与视图切换

标题「今日羊毛」+ 副文案 → 视图 tab `.wool-tabs` 5 个 `.wool-tab`（橙色识别色，选中 `.active` 橙边橙字）：全部情报（带条数）/ 国内羊毛·生活好价（条数）/ 海外羊毛·币圈活动·新项目（条数）/ 我的羊毛账本 / 账号档案 → 说明 `.wool-note` → 邮箱线索折叠组、TG 群聊线索折叠组（口令解锁后才展示，见 §9）→ 情报流 `#dealsFeed` / 账本 `#woolLedger` / 账号 `#woolAccounts` 三视图互斥。

### 4.2 情报流字段顺序

1. 状态行 `#dealsStatus.deals-status`：共 N 条·地区条数·数据源 X 正常/Y 零命中/Z 失败（源名）/游戏源已过滤·更新于北京时间 HH:MM；失败时 `.err` 黄字+重新加载按钮。
2. 今日必薅 `.top-deals` 网格（官方渠道块占整行 + 6 张 `.top-deal` 卡，官方提权排序、同分类最多 2 条）。
3. 即将截止 `#expiringWrap`（有才显示）：`.expiring-item` 行卡（标题 + 我做了按钮 + 倒计时条整行）。
4. 全部情报：筛选区 `.deal-filters`（搜索框 `#dealSearch` / 分类 chips `#dealCats` / 只看免费·今日截止开关 `.toggle` + 排序下拉 `#dealSort` 按价值·最新·热度）→ 条数 `#dealsCount` → `.deal-list` 纵向卡列表（每页 30，加载更多按钮）→ 数据源状态折叠（图例+逐源行+重试按钮）→ 风险 fineprint。
- 分类 chips 固定 10 类 + 全部：电商好价/银行支付/证券开户/到店任务/话费会员/实物兑换/空投任务/交易所活动/新项目扫描/其他，带条数，0 条 `.chip-dim` 置灰不隐藏。
- 情报卡（`.deal` 横排：缩略图 `.deal-thumb` 76px/移动 60px + `.deal-body` + 「我做了」按钮 `.wool-did-btn` + `.deal-go` 去看看 →，移动端隐藏 go）字段顺序：作者行 `.deal-author`（X/KOL 卡：名字加粗 + 灰 @handle + ·相对时间）→ 标题 `.deal-title` 链接 → 徽章行 `.deal-meta`（见 §10）→ 如何做行 `.deal-joinway`（kol/official）→ 倒计时 `.deal-cd`（⏳ 剩余文案 + 进度条，四档色）→ 明细折叠 `.deal-fold`「明细 · 背书/实例/风险」→ 来源行 `.deal-sub`（来源·N 个来源 · 相对时间）。
- 国内聚合卡精简版：卡面只留标题+实付价/免费徽章+优惠徽章（+疑似推广），类型/地区/门槛/可信度等全收折叠。
- 卡左边框 4px 按来源层级着色（官方绿/KOL 黄/聚合蓝，高风险红），疑似推广整卡 `.is-promo` 降透明度。

### 4.3 我的羊毛账本与账号档案

- 账本：标题行+操作（手动新增/导出 JSON/导出 CSV/导入备份）→ 本地存储说明 → 统计格 `.wool-stats` 5 格（本月已到账国内/海外、待到账国内/海外预计、逾期未到账笔数红字）→ 视图 chips（今日待办/待到账/已到账统计/全部痕迹）→ 筛选下拉组（地区/平台/账号/状态，全部痕迹时显示）→ 记录卡 `.wool-card`（标题/徽章行：地区·分类·平台·状态·新用户资格已用 / `.wool-card-lines` 明细行 / 规则快照折叠 / 到账了·编辑·删除按钮；逾期 `.wool-card-overdue` 红边+逾期徽章）→ 新增/编辑弹窗 `.wool-modal` 表单（项目名/平台/地区/分类/状态/链接/时间/账号/预计奖励金额单位/发放规则日期/实际到账/提现/步骤成本折叠/规则快照折叠）。
- 账号档案：说明（脱敏规则+红线）→ 表单（别名/平台/标识类型/账号标识自动脱敏/备注）→ 账号卡（别名·平台·脱敏标识 / 做过 N 笔 / 明细折叠 / 编辑·删除）。

---

## 5. 搞懂再押（#tutorials）

`renderTutorials`：静态数据 12 条问答，每条一个 `.panel.fold` 折叠（summary 问题 + `.fold-body` 答案）。主题：合约基差/展期成本/逐仓全仓/保证金/资金费率/标记价格/IOC·FOK·GTC/市价限价/持仓量/U本位币本位/交割永续/双向持仓。无筛选、无搜索。

## 6. 内容工厂（#automation，标题「内容激励 UGC」）

一级 tab `.auto-tabs` 2 个：币安广场·手动发布（主流程）/ AI 手发帖·B站/X/后续 IP。
- 币安子集顺序：待发布队列头面板（标题+队列徽章 `.sq-badge` 计数 + 状态行 + 警示 `.sq-alert` + 佣金口径/推送说明）→ 推送通知面板（WxPusher 开通步骤、PWA 安装按钮、QQ 通道折叠配置）→ API 通道折叠（Key 输入框，见 §9）→ 保底与触发规则面板（今日已发/保底状态、关注币种、每日目标、风格、异动/费率阈值、扫描间隔、立即扫描/生成保底帖按钮、扫描源状态）→ 待发布队列草稿区 `#sqDrafts`（`sqRenderDrafts`：草稿卡 `.panel.sq-draft` = 类型标签 P1–P3 触发帖·强度·标题 / 为什么影响行情 / 观点卡配图预览 / 正文 textarea 可编辑 / 复制帖子·标记已手动发布·下载配图按钮 / API 发布折叠 / 状态行）→ 发布记录面板（`sqRenderRecords`：`.record-row` 时间+方式·类型 / 预览 / 看帖子链接或手动发无链接）→ 发文规则折叠（默认展开，长文规则 v2026-12-20）。
- AI 手发帖子集：结构说明面板 + 二级 tab（后续 IP 待定 / B站子集（默认）/ X 子集（规划中）），各平台面板为静态定位/规则文案，无自动发布。

## 7. 模型资源（#models）

纯静态页：红线与规则面板（`.mr-rules`）→ A 组「托管 API·官方免费层」卡片网格 `.mr-grid`（7 卡：Gemini/SiliconFlow/智谱/百炼/火山方舟/Groq/OpenRouter）→ B 组「开源可自托管」网格（11 卡）→ fineprint。卡 `.mr-card` 字段：h3 名称 / `.mr-tags` 能力标签（accent2）/ 免费层·门槛·风险·可达性段落（strong 标签）/ `.mr-links` 官方链接。只展示入口与规则，不放任何 key。

## 8. 多空指标（#longshort，隐藏路由）

`fetchLongShort` 填充：标题「多空指标」→ 统计网格 8 格（标记价/现货指数价/资金费率每小时/8小时折算/未平仓量 BTC/USD/合约溢价/24h 成交额）+ 数据源行 + 多空账户比行 → 趋势面板 4 组迷你图（资金费率/OI/成交额/多空比，`.kline-note` 标注口径，sparkline）→ 怎么读折叠 → fineprint。导航无入口，仅雷达页底部链接可达。

## 9. 口令/Key 输入字段（只描述字段，无值）

| 字段 | 所在板块 | 形态 | 用途说明（页面文案） |
|---|---|---|---|
| `#qqmailPass` | 羊毛·邮箱线索折叠 | password 输入 + 解锁按钮 | 输入口令后才展示邮箱订阅摘要，未解锁不返回线索 |
| `#tgmonPass` | 羊毛·TG 群聊线索折叠 | password 输入 + 解锁按钮 | 同上，TG 群聊摘要 |
| `#pushQq` / `#pushQmsgKey` | 内容工厂·QQ 通道折叠 | 文本 + password 输入 | QQ 号与 Qmsg Key，只存本机，通道已暂停 |
| `#sqKey` | 内容工厂·API 通道折叠 | password 输入 + 保存/清除 | Square OpenAPI Key，只存本机 localStorage，API 发帖不计佣金 |

其余输入均为业务参数（分数、阈值、昵称、搜索词等），无密钥字段。模型资源页明确不放 key。

---

## 10. 徽章体系（class 名与颜色）

### 10.1 通用徽章 `.badge`（羊毛为主，雷达复用部分）

基础：12px、胶囊圆角、信号绿淡底 `rgba(46,189,133,.18)` + accent2 字。变体：

| class | 含义 | 颜色 |
|---|---|---|
| `.badge.price` | 实付价/价格 | up 绿淡底 + up 字，13px 800 |
| `.badge.free-badge` | 免费/0元 | 实底 `#0ecb81` + 深字 `#04150d`，13px 900 |
| `.badge.warn` | 优惠/门槛/已截止 | warn 黄淡底 + warn 字 |
| `.badge.grey` | 标签/地区/状态 | 白 7% 底 + muted 字 |
| `.badge.tier-badge.tier-official` | 官方 | `rgba(14,203,129,.22)` 底 + `#2ee6a8` 字，800 |
| `.badge.tier-badge.tier-kol` | KOL线索/博主线索 | `rgba(240,185,11,.2)` 底 + `#f0b90b` 字 |
| `.badge.tier-badge.tier-aggregator` | 资讯聚合 | `rgba(91,141,239,.2)` 底 + `#8fb3ff` 字 |
| `.badge.verify-ok` | 官方可核 | 同官方绿，800 |
| `.badge.verify-pending` | 待核实 | warn 黄淡底 + warn 字 |
| `.badge.trust-badge` | 可信度一级/二级/三级 | 白 7% 底 + muted 字 |
| `.badge.risk-badge` | 高风险·新池未审计 | 红淡底 + `#ff7a90` 字，800 |
| `.badge.promo-badge` | 疑似推广/付费推广 | 红淡底 + `#ff7a90` 字 |
| `.wool-badge-overdue` | 逾期未到账 | 红淡底 + down 字，800 |

羊毛卡徽章顺序（通用卡）：来源层级 → 核实状态 → 可信度 → 类型分组 → tags（grey）→ 地区（grey）→ 免费/价格 → 门槛（warn）→ 高风险 → 疑似推广 → 状态 → 已截止。国内聚合卡只留免费/价格 + 优惠 + 疑似推广。

### 10.2 雷达等级/风险/状态 chip

| class | 含义 | 颜色 |
|---|---|---|
| `.grade.grade-S` | S 级 | 实底 accent + 深字 |
| `.grade.grade-A` | A 级 | accent 28% 底 + accent2 字 |
| `.grade.grade-B` | B 级 | warn 22% 底 + warn 字 |
| `.grade.grade-C` | C 级（只记录） | 白 10% 底 + muted 字 |
| `.risk-chip` | 高危风险 | down 红边红字胶囊 |
| `.risk-chip.mid` | 中风险/类型标签 | warn 黄边黄字 |
| `.risk-chip.low` | 低风险 | line 灰边 muted 字 |
| `.sig-chip` | 通用小 chip（同名/持续关注等） | line 边 muted 字，8px 圆角 |
| `.sig-chip.ok` | 正向标记（TGE/空投/持续关注/当前账号） | accent 边 accent2 字 |
| `.sig-chip.bad` | 负向标记（追高/stale） | 红边 down 字 |
| `.sig-chip.stage-new` | 新池 | `#f0b90b` 黄边黄字 |
| `.sig-chip.stage-near` | 临近上线 | `#b388ff` 紫边紫字 |
| `.sig-chip.stage-dex` | 已上线 DEX | accent 边 accent2 字 |
| `.sig-chain` | 链标签（Solana/BSC/Base/ETH） | line 边 muted 11px |
| `.tier-chip` | 股票权威档位1/2/3 | 同 sig-chip，10.5px |
| `.dog-fire` | 热度火标 | 橙淡底 `#f08c3c` 字 17px 圆 |
| `.sec-item.sec-hard/.sec-watch` | 安全明细硬伤/观察 | 红边/黄边小卡 |

等级与风险永远分开呈现：等级方块在卡头左，风险 chip 在徽章行，不合并。分级依据在折叠里写数值对照（实值 vs 阈值）。

### 10.3 决策/方向状态色（预测）

`.decision` 默认绿淡底绿边；`.decision.up` up 绿、`.decision.down` down 红、`.decision.skip` warn 黄（底 10–12% 透明 + 50–55% 边框）；`.decision-tag` 字色随状态。`.record-dir.up/down/skip` 同色系。涨跌文字 `.pos` = `--up #34d399`、`.neg` = `--down #fb7185`（A股语境反转红涨绿跌，代码以 class 交换实现）。

### 10.4 板块识别色（小面积）

信号绿 accent 为全站主色；羊毛橙 `#f08c3c`（tab/按钮/今日羊毛卡图标）、教程紫 `#a78bfa`（搞懂再押卡图标、我的押分边框）、多空青 `#4cc3d9`（长空卡图标，当前首页无此卡但 CSS 保留）。金色仅残留于个别旧渐变（如回顶按钮、auto-tab 选中淡底 `rgba(160,120,60,*)`），非主色。

---

## 11. 配色与字号（styles.css）

### 11.1 CSS 变量（:root，全部）

| 变量 | 值 | 用途 |
|---|---|---|
| --bg | #0e1113 | 页底/输入底 |
| --bg2 | #11161a | 顶部渐变起色 |
| --panel | #171c1f | 面板底 |
| --panel2 | #1c2226 | 面板渐变亮端 |
| --line | #262d31 | 边框/分隔 |
| --text | #eceff1 | 主文字 |
| --muted | #8b979e | 次级文字 |
| --accent | #2ebd85 | 信号绿主色 |
| --accent2 | #3dd598 | 亮绿强调/链接 |
| --up | #34d399 | 涨/正 |
| --down | #fb7185 | 跌/负/危险 |
| --warn | #fbbf24 | 警告/中风险 |
| --radius | 18px | 大卡圆角 |

注：CSS 中另有未定义的 `--border`、`--surface` 以 fallback 形式使用（如 `var(--border,#333)`，出现在 bark-toggle、qqmail、auto-tab），实际渲染为 fallback 值；改版时建议统一到 --line/--panel。硬编码补充色：官方绿 #0ecb81、KOL 黄 #f0b90b、聚合蓝 #5b8def、羊毛橙 #f08c3c、红 #f6465d、灰字 #5f6b72/#8a94a0。

### 11.2 字体与字号阶梯

字体栈：`"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,-apple-system,sans-serif`（后段覆盖层），字距 -0.01em，标题 -0.02em。数字普遍 `font-variant-numeric: tabular-nums`。
字号：Hero H1 clamp(52,13vw,104) / 页面 H1 clamp(28,6vw,40) / 决策主结论 clamp(30,8vw,46) / 板块 H2 clamp(22,4vw,30) / deals-h2 21 / panel-title 19 / 卡名 sig-name·deal-title 16 / 正文 15–16 / 次级 13–14 / 注脚 source-line·fineprint 13 / 徽章 12 / 小标签 10.5–11.5。字重：标题 900、强调 800/700、正文 400。行高：正文 1.7–1.85，卡面简报 1.55。

### 11.3 关键类速查

布局：`main` 最大宽 980px 居中，内边距 clamp；`.panel` 渐变面板 18px 圆角；`.card` 入口卡；`.stat` 统计格（白 3.5% 底+绿边 14px 圆角）；`.btn/.btn-primary`（accent 实底深字胶囊）/`.btn-ghost`（描边）；`.chip` 筛选胶囊（选中 accent 实底白字）；`.fold` 折叠（summary 700 + ▸/▾ accent 箭头）；输入框统一 `--bg` 底 + line 边 + 10px 圆角，focus 2px accent 描边。背景：深色底 + 两团信号绿径向光晕。

---

## 12. 状态呈现（空态/失败限流/加载/时间戳/倒计时）

统一原则：加载中明说正在拉取；失败明说源不可达+原因+待接入，不编数据；空态说明是零命中还是未接入；保留上一版数据时标 stale/缓存时间；时间一律北京时间标注。

| 场景 | 呈现 |
|---|---|
| 加载 | `.radar-empty`「正在拉取 X…」/ `#dealsStatus`「情报加载中…正在扫描公开数据源」/ 决策区等待文案；无 spinner 组件，靠文案+超时降级（fetchTimeout 默认 12s） |
| 空态 | `.radar-empty` 虚线框居中说明（如账本为空、项目库为空、近 N 天无条目「不等于没有」）；羊毛 `.deals-empty` + 清除筛选按钮；分类 0 条 chip 置灰+专属空态文案（证券开户/到店/银行/实物兑换标待接入） |
| 失败/限流 | 源状态行逐源标正常/零命中/已过滤/失败（限流·被拦·超时）+ 失败源重试按钮 `.source-retry`；K线双源失败标「K线待接入·退避重试」+立即重试+区间涨跌条兜底（标非K线）；行情失败决策区「暂时拿不到价格…不编造数据」自动重试 |
| 缓存/stale | 打狗 stale 卡 chip+沉底不混排、队列头 stale 说明行、站内缓存 90 秒标注；K线刷新失败保留上一版图并注原因；已展开信号消失保留快照置顶 |
| 时间戳 | 抓取/拉取/更新于北京时间 HH:MM(:SS)；卡面相对时间（刚刚/N 分钟前/小时前/天前，`timeAgo`）；池龄/首次捕获/信号时间戳在卡面或折叠；数据源状态行带更新时间 |
| 倒计时 | 预测：距决策→距下注截止（urgent 黄）→距下一局，每秒刷新，只刷决策版块；羊毛：`.deal-cd` 剩余文案（剩 N 分钟/小时截止·M月D日 HH:MM）+ 7 天尺度进度条，四档色 cd-hot 红（<6h）/cd-warm 橙（<24h）/cd-mid 黄（<3d）/cd-ok 绿；告警条宏观事件倒计时（天/小时分） |
| 待接入 | 文案级标记遍布：多空比、趋势、聪明钱持仓、回购、K线、Greeks、持有人等，缺源写「待接入（原因）」，不占假数 |
| 刷新节奏 | 预测决策区自动刷新（价格更新时间明示）；打狗信号每 60 秒局部刷新（筛选/搜索/展开状态保留）；告警条 15 秒；羊毛手动/重试刷新 |

---

## 13. 响应式

断点只有两个：**760px** 与 **560px**（另有 `prefers-reduced-motion`）。无桌面大屏专属布局，main 上限 980px。
- 网格列数：`.cards` auto-fit minmax(210px,1fr)（≤760 单列）；`.fact-grid` 3 列、`.flow` 4 列、`.mech-grid` 2 列（≤760 全单列）；`.stat-grid` auto-fit minmax(150px,1fr)；`.records-stats` minmax(130px,1fr)；`.top-deals/.home-deals-list` minmax(min(240px,100%),1fr)；`.sig-nums` minmax(105px,1fr)；`.kline-statbar` minmax(104px,1fr)、slim 版固定 3 列；`.dog-grid` 3 列；`.plan-inputs` minmax(140px,1fr)；`.wool-stats` minmax(150px,1fr)；`.wool-form/.auto-config-row/.radar-lib-filters/.radar-account-form` 2 列（≤560 单列）；`.mr-grid` minmax(260px,1fr)；`.news-compare` 2 列（≤560 单列）。
- ≤560 移动端：导航字号 13–14px 横滑、Logo 30px、倒计时 28px、deal 缩略图 60px 且隐藏「去看看」、K线高 190–232px、伽马行列宽收窄（48px/1fr/72px）、sig-name 14.5px、chip 10.5px、羊毛 tab 缩小、表单单列。390px 宽为重点适配目标：横滑行右缘渐隐提示（`.has-more`）、长词 `overflow-wrap:anywhere`、徽章可换行、卡 `min-width:0` 防溢出。
- 触控：K线 canvas `touch-action:none` 单指拖拽回看/双指缩放/点按十字光标；按钮最小高约 34px（周期条）；回顶钮 safe-area 适配。

---

## 14. 字段—所在板块—呈现位置—CSS 类名对照表

| # | 字段 | 所在板块 | 呈现位置 | CSS 类名 |
|---|---|---|---|---|
| 1 | 品牌 Logo | 全站 | 顶栏左 | .brand .brand-logo |
| 2 | 主导航 7 项 | 全站 | 顶栏右横滑 | .nav a / .nav a.active |
| 3 | 异动/宏观播报 | 全站 | 顶栏下告警条（有触发才显） | .alert-bar .a-tag |
| 4 | 回到顶部 | 全站 | 右下 fixed 圆钮 | .back-to-top .show |
| 5 | Hero 标题/副文案/CTA | 总览 | 页首 | .hero .hero-kicker .hero-sub .btn-primary/.btn-ghost |
| 6 | 事实条 3 项 | 总览 | Hero 下 | .fact-grid .fact |
| 7 | 信号流程 4 步 | 总览 | 流程区 | .flow .flow-step |
| 8 | 板块入口卡 | 总览 | 主要板块 | .cards .card[data-sec] .card-icon .card-go |
| 9 | 今日必薅 3 卡 | 总览 | 板块卡下（有数据才显） | .home-deals .home-deals-list .top-deal |
| 10 | 机制要点 4 卡 | 总览 | 机制区 | .mech-grid .mech |
| 11 | 规则/FAQ 折叠 | 总览 | 页下 | .panel.fold .faq details |
| 12 | 平台切换条 | 平台预测 | 标题上方 | .pf-tabs .pf-tab.on/.soon |
| 13 | 本局时间区间 | 平台预测 | 决策面板首行左 | .round-row #roundRange |
| 14 | 语音播报开关 | 平台预测 | 首行中 | .bark-toggle (.off) |
| 15 | 倒计时+阶段标签 | 平台预测 | 首行右 | .countdown-box (.urgent) #countdown |
| 16 | 决策标签/主结论/说明 | 平台预测 | 决策大卡居中 | .decision(.up/.down/.skip) .decision-tag .decision-main .decision-sub |
| 17 | 自动刷新/价格更新时间 | 平台预测 | 决策卡底小字 | .decision-refresh |
| 18 | 实时价/开盘价/偏离/模拟押分/EV | 平台预测 | 5 格统计网格 | .stat-grid .stat .pos/.neg .stat-note |
| 19 | 我的分数/第几天/第7天打法/今日开始分数 | 平台预测·我的押分 | 输入网格 | .plan-box .plan-inputs |
| 20 | 本局手动押分结论/停押提示 | 平台预测·我的押分 | 输入下结论行 | .plan-out (.warn) |
| 21 | 开始/结束跟注·本局没押+状态 | 平台预测·我的押分 | 按钮行 | .plan-session .plan-btn(.ghost) .plan-session-info |
| 22 | 跟注最近记录 | 平台预测·我的押分 | 按钮下小字 | .plan-history |
| 23 | 偏离仪表针/不押区/刻度 | 平台预测 | 面板下部 | .meter .meter-track .meter-zone .meter-needle .meter-scale |
| 24 | 行情数据源+更新时间 | 平台预测 | 面板底注脚 | .source-line #priceSource |
| 25 | 记录汇总标题（局数/胜率/盈亏） | 平台预测·记录 | 折叠 summary | #recordsSummary .panel.fold |
| 26 | 记录 5 格统计 | 平台预测·记录 | 折叠内顶 | .records-stats .stat |
| 27 | 逐局行（时间/方向/开盘/偏离/EV/胜负） | 平台预测·记录 | 折叠内列表 | .record-row .record-main .record-dir.up/down/skip .record-sub .record-result |
| 28 | 记录口径注 | 平台预测·记录 | 列表下 | .records-note |
| 29 | 行情条（股指/大盘） | 机会雷达 | tab 上方折叠横滑 | .radar-ticker .rt-item .pos/.neg |
| 30 | 子集 tab 6 项 | 机会雷达 | 标题下横滑 | .radar-tabs button(.on) small |
| 31 | 风险披露常驻条 | 机会雷达 | tab 下 | .radar-risk |
| 32 | 实战账号（当前/列表/添加） | 雷达·打狗/账本 | 子集顶部面板 | .radar-account-entry .radar-account-head .sig-chip.ok |
| 33 | 信号搜索框 | 雷达·打狗 | 账号下 | .radar-search .radar-input |
| 34 | 链/状态/等级筛选+排序 | 雷达·打狗 | 搜索下三行 | .radar-filter button(.on) |
| 35 | 源状态/链状态/独立机会数 | 雷达·打狗 | 队列头说明行 | .source-line |
| 36 | 等级徽章 S/A/B/C | 雷达·打狗/账本 | 卡头左方块 | .grade .grade-S/A/B/C |
| 37 | 代币头像+名称+ticker+火标 | 雷达·打狗 | 卡头左列 | .dog-avatar-wrap .dog-avatar .sig-name .sig-ticker .dog-fire |
| 38 | 链标签/池龄/首次捕获/抓取时间 | 雷达·打狗 | 名称副行 | .dog-gate-sub .sig-chain |
| 39 | 市值/1h涨跌 | 雷达·打狗 | 卡头右列 | .dog-gate-right .dog-gate-mcap .dog-gate-chg |
| 40 | 1h量/流动性/持有人/最新价/5m/24h/价源 | 雷达·打狗 | 卡副行 | .dog-subrow .pos/.neg |
| 41 | 推广/风险/阶段/追高/同名/stale/关注徽章 | 雷达·打狗 | 卡徽章行 | .dog-pills .badge.promo-badge .risk-chip(.mid/.low) .sig-chip.stage-* /.bad/.ok |
| 42 | 迷你分时+量能柱 | 雷达·打狗 | 徽章下 | .dog-mini .spark .dog-mini-vol .dog-mini-tag .dog-mini-empty |
| 43 | 风险/下一步/AI策略三行 | 雷达·打狗 | 迷你图下 | .sig-brief .brief-risk .brief-next .brief-ai |
| 44 | K线周期条+缩放 | 雷达·打狗展开/股票 | 展开区顶 | .kline-tfbar button(.on) .kline-zoom |
| 45 | 最新价/涨跌/成交额参数条 | 雷达·展开 | 周期条下 3 格 | .kline-statbar.kline-statbar-slim |
| 46 | K线图+OHLC+标记说明 | 雷达·展开 | 参数条下 | .kline-box .kline-chart .kline-ohlc .kline-note |
| 47 | 区间涨跌条（非K线兜底） | 雷达·打狗展开 | K线不可达时 | .interval-bars .interval-row .interval-fill.up/down .interval-buy/.interval-sell |
| 48 | AI 速读 | 雷达·打狗展开 | K线下折叠框 | .dog-ai-box .dog-ai |
| 49 | 安全检查明细 | 雷达·打狗展开 | AI 速读下 | .sig-detail .sec-grid .sec-item.sec-hard/.sec-watch .sec-src |
| 50 | 风险结构 8 项 | 雷达·打狗展开 | 折叠 | .radar-subfold .sig-detail |
| 51 | 同名假币提醒 | 雷达·打狗展开 | 风险结构下注脚行 | .kline-note |
| 52 | 参数与依据（实例/背书/分级依据/扫链/时间戳/失效等） | 雷达·打狗展开 | 折叠两列详情 | .radar-subfold .sig-detail |
| 53 | 大额成交 | 雷达·打狗展开 | 展开区底 | .sig-detail（radarTradesHtml） |
| 54 | 展开K线/记入账本/交易跳转 | 雷达·打狗 | 卡底操作行 | .sig-actions .radar-trade-link |
| 55 | 博主动态 C 级卡 | 雷达·打狗动态流 | 持仓下 | .sig-card .grade-C .sig-title-line |
| 56 | 聪明钱钱包跟踪 | 雷达·打狗 | 动态流下 | .sig-card .sig-meta |
| 57 | 人工录入表单 | 雷达·打狗 | 子集尾 | .panel .radar-form .radar-input |
| 58 | 市场切换（美/A/港）+涨跌色注 | 雷达·套利/抄底 | 共用区顶 | .radar-filter .sig-sub |
| 59 | 权威档位 chip | 雷达·股票域 | 各小节标题内 | .sig-chip.tier-chip |
| 60 | EDGAR 申报卡 | 雷达·套利 | 事件队列 | .sig-card .risk-chip.mid .sig-name .sig-title-line .sig-meta |
| 61 | 价差队列+发散色条 | 雷达·套利 | 折叠内 | .spread-bar .spread-fill.pos/neg .spread-val |
| 62 | 股票K线卡（标的/周期/参数/canvas） | 雷达·套利/抄底 | 共用区 | .chart-card .kline-statbar-slim .kline-chart |
| 63 | 伽马现价/净GEX/零伽马 | 雷达·套利/抄底（美股） | 伽马卡头 | .sig-price-row .sig-price .sig-chg |
| 64 | Greeks Delta/Theta/Vega+ATM | 雷达·伽马 | 卡内三格+注脚 | .sig-nums.sig-nums-sub .sig-meta |
| 65 | Call/Put Wall·IV30 | 雷达·伽马 | 折叠三格 | .radar-subfold .sig-nums-sub |
| 66 | 伽马柱图+墙位标记 | 雷达·伽马 | 卡下部 | .gamma-wrap .gamma-bars .gamma-row .gamma-track .gamma-fill.pos/neg .gamma-marker.gm-* |
| 67 | A/港资金流柱 | 雷达·套利/抄底 | 替代伽马区 | .chart-card（radarFundFlowHtml） |
| 68 | 风险×回撤泡泡图 | 雷达·套利/抄底 | 折叠 | .bubble-axis .chart-legend |
| 69 | 抄底观察卡（回撤/价/日涨跌/60日走势/波动动量） | 雷达·抄底 | 观察名单 | .sig-card .sig-window .sig-price-row .dog-mini .radar-subfold |
| 70 | 扫描条（上次扫描/结果/按钮） | 雷达·打新 | 子集顶 | .radar-scanbar .sig-sub |
| 71 | 官方渠道外链块 | 雷达·打新/羊毛 | 扫描条下/必薅首行 | .official-channels .official-head .official-links .official-link .official-note |
| 72 | Alpha/TGE 卡（门槛/窗口/扣分/数量） | 雷达·打新 | 打新窗口区 | .sig-card .risk-chip.mid .sig-window .sig-title-line .sig-chg .radar-subfold |
| 73 | 铸造/NFT/NFD 卡 | 雷达·打新 | Alpha 区下独立组 | .sig-card .risk-chip.mid .sig-title-line .sig-meta |
| 74 | 项目库搜索/筛选/卡/手动添加 | 雷达·打新 | 铸造组下 | .radar-search .radar-lib-filters .sig-card .radar-form |
| 75 | 打新账号昵称 | 雷达·打新 | 项目库下 | .radar-form .radar-input |
| 76 | Alpha 代币卡（价/24h/量/流动性/市值/倍数/合约） | 雷达·打新 | Alpha 代币雷达区 | .sig-card .sig-chain .sig-chip.ok .sig-price-row .radar-subfold |
| 77 | 交易大赛/活动卡 | 雷达·打新 | Alpha 区下 | .sig-card .risk-chip.mid .sig-title-line |
| 78 | 公告项目卡队列 | 雷达·打新 | 活动区下 | .sig-card .sig-sub .sig-actions .radar-trade-link |
| 79 | 五条打新线入口卡 | 雷达·打新 | 折叠内网格 | .cards .card .card-go |
| 80 | 策略卡（方式/适用/要点/风险/日期） | 雷达·活动策略 | 笔记列表 | .sig-card .sig-name .sig-sub .sig-meta |
| 81 | 命中率统计 | 雷达·复盘账本 | 子集顶 | .sig-card（radarLedgerStatsHtml） |
| 82 | 落账卡（等级/风险/类型/时间/落账价/快照折叠） | 雷达·复盘账本 | 记录列表 | .sig-card .grade .risk-chip .sig-window .radar-subfold |
| 83 | 我的持仓（本地录入/汇总） | 雷达·多子集 | 各子集下部 | .radar-sec-title .sig-card .radar-empty |
| 84 | 视图 tab（全部/国内/海外/账本/账号） | 羊毛 | 标题下 | .wool-tabs .wool-tab(.active) |
| 85 | 情报状态行（条数/源状态/更新时间） | 羊毛·情报流 | 流顶部 | .deals-status(.err) |
| 86 | 今日必薅卡 | 羊毛·情报流 | 状态行下网格 | .top-deals .top-deal.tier-* |
| 87 | 即将截止行 | 羊毛·情报流 | 必薅下 | .expiring-list .expiring-item |
| 88 | 搜索/分类 chips/免费·今日开关/排序 | 羊毛·情报流 | 全部情报筛选区 | .deal-filters #dealSearch .chip-row .chip(.active/.chip-dim) .toggle #dealSort |
| 89 | 作者行（名/@handle/相对时间） | 羊毛·情报卡 | 卡顶 | .deal-author .deal-author-name/-handle/-time |
| 90 | 情报标题链接 | 羊毛·情报卡 | 作者行下 | .deal-title a |
| 91 | 情报徽章行（层级/核实/可信度/分组/地区/价/门槛/风险/推广） | 羊毛·情报卡 | 标题下 | .deal-meta .badge.*（见 §10.1） |
| 92 | 如何做行 | 羊毛·情报卡 | 徽章下 | .deal-joinway |
| 93 | 截止倒计时+进度条 | 羊毛·情报卡 | 如何做下 | .deal-cd.cd-hot/warm/mid/ok .deal-cd-label .deal-cd-bar |
| 94 | 明细·背书/实例/风险折叠 | 羊毛·情报卡 | 倒计时下 | .deal-fold .deal-fold-body |
| 95 | 来源行（来源/N源/相对时间） | 羊毛·情报卡 | 卡底 | .deal-sub |
| 96 | 缩略图/我做了/去看看 | 羊毛·情报卡 | 卡左/右 | .deal-thumb .wool-did-btn .deal-go |
| 97 | 数据源状态（图例/逐源/重试） | 羊毛·情报流 | 列表下折叠 | .deals-sources .source-legend .source-row.src-* .source-ok/-empty/-filtered/-bad .source-retry |
| 98 | 邮箱/TG 线索解锁组 | 羊毛 | 情报流上折叠 | .qqmail-group .qqmail-unlock .qqmail-status(.is-error) .qqmail-list .qqmail-card |
| 99 | 账本统计 5 格 | 羊毛·账本 | 账本顶部 | .wool-stats .stat .wool-overdue-text |
| 100 | 账本视图 chips+筛选下拉 | 羊毛·账本 | 统计下 | .chip-row.wool-view-tabs .wool-filters select |
| 101 | 羊毛记录卡（徽章/明细/快照/按钮） | 羊毛·账本 | 记录列表 | .wool-card(.wool-card-overdue) .deal-meta .wool-card-lines .wool-card-fold .wool-card-btns .wool-mini-btn(.wool-mini-main) |
| 102 | 记一笔弹窗表单 | 羊毛·账本 | 全屏弹窗 | .wool-modal .wool-modal-card .wool-form .wool-wide .wool-check |
| 103 | 账号档案表单+卡 | 羊毛·账号 | 账号视图 | .wool-account-form .wool-card .wool-card-lines |
| 104 | 教程问答折叠 | 搞懂再押 | 纵向列表 | .panel.fold summary .fold-body |
| 105 | 一级/二级 tab | 内容工厂 | 标题下 | .auto-tabs .auto-tab(.active) .sub-tabs |
| 106 | 待发布队列徽章/警示 | 内容工厂·币安 | 队列头面板 | .sq-badge .sq-alert .panel-title |
| 107 | 推送开通步骤/PWA 安装 | 内容工厂·币安 | 推送面板 | .source-line .auto-btn |
| 108 | 保底配置（币种/目标/风格/阈值/间隔） | 内容工厂·币安 | 规则面板 | .auto-input .auto-config-row .label |
| 109 | 草稿卡（类型/强度/配图/正文/按钮） | 内容工厂·币安 | 待发布队列 | .panel.sq-draft .auto-textarea .auto-draft-btns .sq-api-fold |
| 110 | 发布记录行 | 内容工厂·币安 | 记录面板 | .record-row .record-dir .record-sub .record-result |
| 111 | 发文规则长文 | 内容工厂·币安 | 底部折叠（默认展开） | .panel.fold .plain-list |
| 112 | 模型卡（名/标签/段落/链接） | 模型资源 | A/B 两组网格 | .mr-group .mr-grid .mr-card .mr-tags .mr-links |
| 113 | 多空 8 格指标+账户比 | 多空（隐藏） | 指标面板 | .stat-grid .stat .source-line |
| 114 | 多空趋势迷你图 4 组 | 多空（隐藏） | 趋势面板 | .kline-note + sparkline svg .spark |
| 115 | 空态/加载/失败占位 | 全站动态区 | 各列表区 | .radar-empty .deals-empty .deals-status.err |

（共 115 行。）

---

## 15. app.js 渲染函数清单（grep 核实，行号为当前文件）

核心指定函数：`renderPredict` L265、`renderRecords` L504、`renderPlan` L618、`renderTutorials` L869、`renderDeals` L1128、`renderDealList` L1243、`renderAlerts` L1983。路由 `applyRoute` L5。
雷达：`radarRender` L4954（分发+tab 重排）、`radarRenderDogs` L3930、`radarDogCard` L3795、`radarDogDetail` L3595、`radarDogBrief` L3405、`radarDogMiniHtml` L3769、`radarRenderArbitrage` L4163、`radarRenderDip` L4174、`radarRenderLaunch` L4335、`radarRenderStrategy` L4386、`radarRenderLedger` L4401、`radarGammaHtml` L4039、`radarStockKlineHtml` L4108、`radarStockCommon` L4149、`radarAlphaCardsHtml` L4502、`radarAlphaTokenCard` L4529、`radarBinanceAlphaHtml` L4553、`radarBinanceActivitiesHtml` L4572、`radarMintHtml` L4473、`radarLaunchLibHtml` L4285、`radarBloggersHtml` L4606、`radarWalletsHtml` L4632、`radarEdgarHtml` L4655、`radarBubbleHtml` L4681、`radarFundFlowHtml` L4720、`radarSpreadHtml` L4741、`radarHoldingsHtml` L4775、`radarLedgerStatsHtml` L4838、`radarWatchlistHtml` L4934、`radarRenderTicker` L2129、`radarAccountEntryHtml` L4269、`radarSourcesStatusHtml` L3898、`radarSecHtml` L2826、`radarRiskStructHtml` L3680、`radarSameNameHtml` L3731、`radarTradesHtml` L4904。
羊毛：`dealBadges` L995、`dealFold` L1031、`dealCountdown` L930、`dealAuthor` L982、`dealJoinWayLine` L989、`filteredDeals` L1225、`fetchDeals` L1270、`woolRenderStats` L5561、`woolRecordCard` L5577、`woolRenderLedger` L5619、`woolRenderAccounts` L5684、`woolShowView` L5395。
内容工厂：`sqRenderDrafts` L1572、`sqRenderRecords` L1461、`sqScan` L1603、`sqQueueBadge` L1541。
多空：`fetchLongShort` L774（直接填充 DOM，无独立 render 函数）。
邮箱/TG 线索：`initQqmail` L5822、`initTgmon` L5925（内部 render/load）。
模型资源/总览静态区：无渲染函数，index.html 写死（首页今日必薅由 `renderDeals` 顺带填充）。

## 16. assets/logo 清单

目录 `~/workspace/actnow-site/assets/logo/`，共 8 个 SVG（2026-12-21 落地）：
- `actnow-logo-dark.svg`（515 B，深底用横版：米白山峰+绿箭头+Act 米白 Now 绿，viewBox 360×120）
- `actnow-logo-light.svg`（515 B，浅底用横版）
- `actnow-logo-mono-black.svg`（515 B，单色黑横版）
- `actnow-logo-mono-white.svg`（515 B，单色白横版）
- `actnow-avatar-dark.svg`（429 B，深底头像版）
- `actnow-avatar-light.svg`（429 B，浅底头像版）
- `actnow-avatar-mono-black.svg`（429 B，单色黑头像版）
- `actnow-avatar-mono-white.svg`（429 B，单色白头像版）
另：站根 `favicon.svg`（429 B，与 avatar 同源图形）；顶栏实际使用的是 index.html 内联 SVG（与 logo-dark 同图形），未引用 assets/logo 文件。assets 下另有 `cat-ip/` 6 张猫 IP 表情图（alert/angry/excited/nervous/proud/sad.jpg，推送配图用）与 `sfx/dog-bark.mp3`（旧狗叫音效，预测页现为语音播报）。

## 17. 核实不到 / 需 Gemini 注意的项

- 主管台看板界面：前端不存在（§1.3），无法描述；如需设计主管台须另行提供其现状。
- 线上实际渲染效果（真机 390px 手感、接口实时数据长相）未做浏览器走查，本底稿为代码级现状；动态字段的实际取值以接口返回为准。
- `--border/--surface` 未定义变量靠 fallback（§11.1），属现状瑕疵，改版可顺手统一。
- 部分旧金色残留（回顶渐变、auto-tab 淡底、plan-box 淡底）与现行石墨+信号绿并存，是否清理由设计决定。
- 发文规则折叠内为长文静态内容，本底稿只记其位置与形态，未逐条转录规则全文（原文见 index.html 内容工厂段）。
