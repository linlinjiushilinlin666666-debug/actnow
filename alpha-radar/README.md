# Alpha Radar（第一阶段：架构/ER/状态机/数据源）

Web3 早期机会情报系统：A 打新情报 + B 链上异动雷达，共用情报引擎。
V1 优先 BNB Chain。第一阶段只做设计与可校验骨架，不写监听/采集业务工程。

## 目录

```
alpha-radar/
  README.md                  本文件
  .env.example               环境变量清单（无真实值）
  docs/01-architecture.md    架构/部署拓扑/通知/AI钱包联动/冲突与建议/8阶段路线图
  docs/02-data-sources.md    六类数据源清单（待核验标注）
  docs/03-state-machine.md   11 状态进入/退出条件与 ER 关系
  docs/04-acceptance.md      验收清单/失败情况/阶段二建议
  db/migrations/0001_init.sql  PostgreSQL DDL（alpha_radar schema，十表+支撑表）
  src/state-machine.js       事件状态机纯函数
  src/scoring.js             双评分/硬否决/风险归类纯函数
  src/merge.js               归并判定/确认等级纯函数
  src/repository.js          数据访问层（内存实现 + Supabase PostgREST 实现）
  src/ingest.js              归并引擎 Raw->Event->Project（T05）
  src/lifecycle.js           生命周期引擎 验证/评分/状态流转（T06）
  src/notify.js              通知引擎 S/A/B/C 分级/双通道入队/去重/派发（T07）
  src/decide.js              人工决策/操作单引擎 一次性确认令牌/回填（T08）
  src/health.js              系统健康/采集游标引擎 过期判down/游标只进/补扫规划（T09）
  src/pipeline.js            端到端管线 ingest->evaluate->notify->health，人工决策不自动化（T10）
  src/sources.js             真实数据源适配器 币安/OKX公告+TG频道+X账号->ingest（T11/T12）
  src/chain.js               BNB Chain RPC 只读探针 chainId/head/getLogs/WSS重连->health/cursor（T13）
  src/pairs.js               PancakeSwap V2 PairCreated 新交易对采集 eth_getLogs->ingest（T14）
  src/v3pools.js             PancakeSwap V3 PoolCreated 新池子采集 eth_getLogs->ingest（T15）
  src/launchpad.js           four.meme TokenCreate 新代币采集 eth_getLogs->ingest（T16）
  src/launchpad-grad.js      four.meme LiquidityAdded 毕业迁移采集 eth_getLogs->ingest（T17）
  src/testnet.js             BSC/opBNB 测试网 RPC 只读探针（T18）
  src/goplus.js              GoPlus 代币安全检测映射->classifyRisk（T19）
  src/senders.js             Telegram/WxPusher env 发送器契约+dry-run（T21）
  scripts/db-smoke.mjs       真库联调冒烟（主管注入 env 后 --run，默认 dry-run）
  test/alpha-radar.test.mjs  单测
  scripts/check.mjs          自检（文件/表/状态齐全）
```

## 依赖与命令

无第三方依赖（纯 Node ESM，Node ≥18）。在仓库根目录执行：

```bash
node --test alpha-radar/test/*.test.mjs             # 单测
node alpha-radar/scripts/db-smoke.mjs               # 真库冒烟 dry-run（--run 需真实 env）
node alpha-radar/scripts/lifecycle-smoke.mjs        # T06 生命周期真库冒烟 dry-run
node alpha-radar/scripts/notify-smoke.mjs           # T07 通知真库冒烟 dry-run（不真发）
node alpha-radar/scripts/decide-smoke.mjs           # T08 决策/操作单真库冒烟 dry-run
node alpha-radar/scripts/health-smoke.mjs           # T09 健康/游标真库冒烟 dry-run
node alpha-radar/scripts/pipeline-smoke.mjs         # T10 端到端真库冒烟 dry-run
node alpha-radar/scripts/collect-sources.mjs        # T11/T12 真实源采集 dry-run（真抓取+内存入库；--run 真库）
node alpha-radar/scripts/chain-probe.mjs            # T13 BNB RPC 只读探针 dry-run（--run 写真库 health/cursor）
node alpha-radar/scripts/collect-pairs.mjs          # T14 PairCreated 采集 dry-run（--lookback=N；--run 真库）
node alpha-radar/scripts/collect-v3-pools.mjs       # T15 V3 PoolCreated 采集 dry-run（--lookback=N；--run 真库）
node alpha-radar/scripts/collect-launchpad.mjs      # T16 four.meme TokenCreate 采集 dry-run（--lookback=N；--run 真库）
node alpha-radar/scripts/collect-launchpad-grad.mjs # T17 four.meme 毕业迁移采集 dry-run（--lookback=N；--run 真库）
node alpha-radar/scripts/testnet-probe.mjs          # T18 测试网探针 dry-run（--run 真库）
node alpha-radar/scripts/security-check.mjs         # T19 GoPlus 安全检测 dry-run（--address=0x..；--run 真库）
node alpha-radar/scripts/notify-dispatch.mjs        # T21 通知派发 dry-run（--run 真实发送需凭证）
node alpha-radar/scripts/suppress-smoke-notifications.mjs # T21 冒烟通知清理 dry-run（--run 标suppressed）
node alpha-radar/scripts/collect-sources.mjs --source=github # T24 GitHub Release Atom 干跑
node alpha-radar/scripts/execution.mjs list # T27 操作单 CLI 干跑
node alpha-radar/scripts/orchestrate-pending.mjs  # T22 待评估事件编排 dry-run（--run 评分落库+通知入队）
node alpha-radar/scripts/check.mjs                  # 自检
```

预期输出：单测全部 pass；自检打印 `CHECK OK: files/tables/states complete`。

## 红线

不伪造 API/合约 ABI/事件签名/官方接口/运行结果；沙箱无法核验的第三方接口
标「待核验」并给核验方法。不碰私钥/助记词/签名权限；AI 钱包只生成操作单
供人工确认。安全检测不得因第三方 API 无异常就标安全。缺失数据 null，不虚构。
