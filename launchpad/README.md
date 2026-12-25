# Web3 打新筛选与任务调度系统 V1 · 阶段0 可行性 + 阶段1 骨架

个人自用调度层：抓取情报 → 清洗归并(Raw Item→Event) → AI 尽调评分列风险 →
人工决策(参与/观察/放弃) → 手动执行 → 记台账 → 回填结果(含放弃与观察)校准。
不做：自动钱包连接/签名/转账/认购、多租户 SaaS/公开注册/收费/对外推荐、
接私钥/助记词/签名会话/提现权限密钥。不喊单、不给目标价、不承诺收益。

## 阶段0：现有站点核查（2026-12-26 实查）

- 仓库 actnow（main）：纯静态站 `index.html`+`styles.css`+`app.js`（无构建步骤）
  + Cloudflare Pages Functions（`functions/api/` 下 39 个 ESM 接口文件）。
- 线上 https://actnow-cwi.pages.dev/ 200；已有打新入口
  `functions/api/radar-launch.js`（币安官方公告聚合，只读、不代签）实测返回正常，
  可作本系统 exchange 线的情报入口之一；雷达/打狗/新闻/TG 源同理是入口，本系统是调度层。
- 现有持久化是外部 kvdb.io KV（agent 队列、新闻历史等共用），无事务/唯一约束/
  原子消费/乐观锁，**无法替代**本规格的 12 张关系表。
- 现有编排是 GitHub Actions cron（push-scan 每 15 分钟、qqmail-scan）+
  CF Pages Functions，无 n8n 实例。
- 框架不是 Next.js；新建 Next.js 工程等于多一套部署，与现有 Pages 站并行维护。

## 前置依赖与选型建议（需用户拍板，未定前不写可运行后端）

1. **数据库（阻塞）**：建议 Supabase 免费档 PostgreSQL（规格即按此写）。
   需用户建项目后把连接串放部署环境变量（不进代码/日志/聊天）。
   备选：Cloudflare D1（SQLite，无 `RETURNING` 原子消费的等价语义需改写、
   jsonb/触发器要降级，不推荐）；自建 Postgres（运维成本高）。
2. **编排 n8n（阻塞）**：建议先自托管单实例（用户 PC 近 24 小时在线或一台小 VPS），
   不裸露公网，回调接口加限流+签名头。备选：用现有 GitHub Actions cron +
   CF Functions 模拟 Wait/回调（resume_url 语义要自己实现，阶段5 对账更重）。
3. **框架（需拍板）**：建议**不新建 Next.js**，在 CF Pages Functions 内实现等价 API
   （确认页只读渲染 + POST /api/decisions/confirm），与现有站同仓同部署；
   骨架代码（src/）为纯 ESM，两种路线都能直接复用。若坚持 Next.js，需单独立项。
4. **通知**：Telegram Bot 决策卡与独立系统告警分离；告警通道未配置前
   `src/alerts.js` 如实返回未投递，不假装已告警。需用户建 Bot 并把 token 放环境变量。
5. **大模型**：评分节点 Prompt 已原样落位 `prompts/scoring-system-prompt.md`，
   模型只读分析不给工具权限；用哪个模型/API 需拍板（注意别占币安写文案的 Gemini 额度）。

## 阶段1 已落地（不依赖外部实例的部分）

| 文件 | 内容 |
|---|---|
| `db/migrations/0001_init.sql` | 12 表 DDL（launchpad schema）：content_hash 唯一、event_keys (key_type,key_value) 唯一、sop_templates 不可变触发器、tasks.event_id 唯一、action_tokens 原子消费函数、令牌作废函数、transition_task 乐观锁+task_logs 同事务、WAITING 对账视图 |
| `src/normalize.js` | 合约/域名/链/轮次归一化、event_keys 生成、归并优先级判定（仅同名→人工复核） |
| `src/scoring.js` + `config/scoring.config.json` | 五维权重按 launch_type 配置、缺失按 0、veto 归 0、仓位档位未配置（null）一律 0 |
| `src/state-machine.js` | 状态机合法边、Freshness Check 分流、WAITING 对账判定（纯函数） |
| `src/alerts.js` | 独立系统告警接口骨架（类型枚举/冷却去重/连续失败阈值/未配置如实未投递） |
| `prompts/scoring-system-prompt.md` | n8n 评分节点 System Prompt 原样落位 |
| `test/launchpad.test.mjs` | 单测：归一化/归并/评分仓位/状态机/Freshness/对账/告警 |

运行测试（仓库根目录）：`node --test launchpad/test/launchpad.test.mjs`（11 项）

## 5 个补漏点的落点

1. **归一化规则**：`src/normalize.js` + DDL 中 event_keys 唯一约束；单测覆盖
   大小写/空格/协议/www/路径/末尾斜杠，以及无轮次纯域名不自动并。
2. **评分仓位解耦**：LLM 只给五维分与 veto；`src/scoring.js` 代码算总分与仓位，
   权重在配置文件，仓位档位未显式设定返回 0，veto 强制 0。
3. **Freshness Check 分流**：`src/state-machine.js freshnessCheck()`——
   撤回→CANCELLED、过期→EXPIRED、版本漂移→回 SCORING 并作废令牌、
   参与→EXECUTING、观察/放弃→写 decisions 后 DONE。
4. **监控告警前置**：阶段1 即有 `src/alerts.js` 独立通路骨架（抓取失败/
   Schema 校验失败/回调异常/WAITING 对账/重试耗尽），与机会通知分离。
5. **WAITING 对账兜底**：DDL `waiting_reconcile_candidates` 视图 +
   `waitingNeedsReconcile()` 判定，巡检任务阶段5 接 cron/n8n。

## 被阻塞 / 待拍板

- DDL 未在任何 Postgres 实例执行（无实例）；唯一约束的 DB 层行为待阶段1 验收时
  在真实库验证，当前只有应用层归一化/归并单测。
- 数据库选型与实例、n8n 实例位置、框架路线（建议 CF Functions 等价 API）、
  Telegram Bot、评分模型——五项拍板后才进阶段2（情报入口+Event 归并）。
- 仓位档位（positionTiers）保持未配置=0，直到用户显式设定。
