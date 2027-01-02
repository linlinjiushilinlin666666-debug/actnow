# 项目对外交接室 · 交付与测试报告

- 仓库：`linlinjiushilinlin666666-debug/actnow`（分支 `main`）
- 日期：2027-01-02
- 结论：**端到端自动化验收 24 / 24 全部 PASS**（本地运行时：真实 Pages Functions 代码 + 真实 PostgreSQL 引擎 + 无头 Chrome；2027-01-02 二次加固新增「新设备空本地数据保护」步骤，详见 `docs/office-realtime-report.md` §1.7）。真实 Supabase / Cloudflare / 真实模型密钥不在本机环境内，**上线前需按第 5 节在你的账号里执行迁移与部署**，文末列出需你本人确认的边界。

---

## 1. 交付了什么

| 需求 | 实现 |
| --- | --- |
| 项目卡片「对外交接」入口 | `projects.js` 卡片操作区新增按钮（`data-act="handoff"`）；`handoff-owner.js` 打开右侧全屏面板 |
| 可编辑交接包 + AI 初稿 + 保存前确认 | 面板「交接包编辑」：AI 一键生成（只读脱敏后的项目事实）→ 表单可改 → 点「保存并确认公开内容」才落新版本；面板显示隐私清洗报告 |
| 发布 → 分享链接 + 邀请码 | `publish` 生成 256-bit 随机 token 与独立邀请码（`XXXX-XXXX`），**明文只返回一次**，数据库只存 SHA-256 哈希 + 盐 |
| 游客页 `/handoff.html` | 独立页面（不加载 app.js / 登录门）：邀请码门 → 公开交接包 → 提问 → 总结 → 反馈；带「复制给 Agent 的接入说明」 |
| 交接助手只依据公开交接包 | 服务端系统提示强约束 + **确定性预检**（隐私/注入/越界关键词直接转人工）+ **输出守卫**（模型回答里出现备份码/邮箱/密钥/收益等一律丢弃转人工）+ 失败兜底不编造 |
| 待本人确认 + 作者亲自回复 | 访客问题 `need_owner=true` → 后台「会话与待确认」置顶 → 作者回复 → 游客端 5s 轮询看到「作者本人 · 已确认回复」（待确认数量回落） |
| 结构化双方总结 | 5 个板块：已确认步骤 / 对方还缺什么 / 风险提醒 / 下一步待办 / 新增实操经验；模型不可用时退化为「规则摘录」（`generatedBy: rules`） |
| 实操反馈审核 | 游客提交 → `pending`（不改交接包）→ 作者「通过并生成新版本」→ 写入 `fieldNotes`（实操补充）并生成新版本；原始项目记录零改动；驳回只改状态 |
| 撤销 / 过期 | 撤销后公开包与聊天接口立即 `410 revoked`；过期 `410 expired`；游客页明确提示；重新发布会生成新链接（旧链接/旧邀请码立即失效） |
| 外部 Agent 接口 | `/api/project-handoff-public`、`/api/project-handoff-chat`（CORS 开放，token+邀请码鉴权，无 Cookie）；文档 `docs/project-handoff-agent-api.md` |
| 安全 | 见第 4 节 |

---

## 2. 改动文件清单

**修改（5 个，均为最小改动）**

| 文件 | 改动 |
| --- | --- |
| `projects.js` | 卡片操作区新增「对外交接」按钮（1 行） |
| `auth-gate.js` | 新增并导出 `ActNowAuth.syncNow()`；二次加固后与 `syncProjects()` 共用同一 in-flight：先 GET 云端按 `updatedAt` 合并本地，仅合并结果与云端不同才上传，空本地保留云端并返回 true，GET/上传失败返回 false（不拿空/旧列表覆盖云端）；`syncProjects` 401/失败分支同样不上传 |
| `index.html` | 引入 `handoff-owner.css` / `handoff-owner.js`，更新 `projects.js` / `auth-gate.js` 版本参数（二次加固后 `auth-gate.js?v=20270103b`） |
| `sw.js` | 采用远端最新 `actnow-shell-v11` 缓存策略（变基时保留上游改动，未额外改缓存版本号） |
| `app.js` | 修复一个**既有 bug**：`fetchRecords()` 的 `catch` 块引用了 `try` 内 `const rows`，行情接口失败时会抛 `ReferenceError: rows is not defined`（改动 4 行：`let rows = []` 提到函数作用域）。与本功能无关，但会让页面出现未捕获报错，测试中发现后顺手修复 |

**新增**

| 文件 | 说明 |
| --- | --- |
| `supabase/migrations/20270102000000_project_handoff.sql` | 8 张表 + 索引 + RLS + 权限 + `notify pgrst`（可重复执行） |
| `functions/api/_handoff-lib.js` | 共享服务端库：Supabase REST、鉴权、哈希/随机、限流、隐私清洗、项目事实提取、模型调用（模型中转）、三类提示词、总结生成/兜底、返回视图 |
| `functions/api/project-handoff.js` | 作者接口：`create_draft / generate_package / save_package / publish / revoke / update_settings / list / get_sessions / get_session / reply_pending / approve_feedback / reject_feedback / generate_summary` |
| `functions/api/project-handoff-chat.js` | 游客/Agent 接口：`message`（默认）/ `poll` / `summary` / `feedback` + 限流 + 输出守卫 |
| `functions/api/project-handoff-public.js` | `GET` 公开交接包（token + 邀请码 + published + 未过期 + 未撤销） |
| `handoff-owner.js` / `handoff-owner.css` | 作者端面板（编辑、发布、分享卡、会话/待确认/回复、总结、反馈审核） |
| `handoff.html` / `handoff.js` / `handoff.css` | 游客页（独立、移动端适配、Agent 接入说明弹窗） |
| `docs/project-handoff-agent-api.md` | 外部 Agent 接入文档（请求/响应/错误码/轮询/限流/示例） |
| `docs/project-handoff-test/` | 21 张真实验收截图（桌面 + 393px 移动端） |
| `scripts/handoff/*` | 本地测试运行时与自动化脚本（仅测试用，不参与线上逻辑）：`local-supabase.mjs`（PGlite 上的 Auth + PostgREST 兼容层）、`local-model-stub.mjs`（OpenAI 兼容模型桩）、`local-pages.mjs`（把仓库 Functions 原样挂到本地 HTTP）、`runtime.mjs`、`api-smoke.mjs`、`e2e.mjs`、`last-e2e-result.json` |

> 说明：`scripts/handoff/` 与 `docs/project-handoff-agent-api.md` 位于站点静态目录下，Cloudflare Pages 会原样托管（与仓库现有 `scripts/`、`docs/` 做法一致）。测试脚本中**不含任何真实密钥**。

---

## 3. 数据库迁移

文件：`supabase/migrations/20270102000000_project_handoff.sql`

- 表：`project_handoff_spaces` / `project_handoff_packages` / `project_handoff_sessions` / `project_handoff_messages` / `project_handoff_summaries` / `project_handoff_feedback` / `project_handoff_audit_log` / `project_handoff_rate_events`
- 全部在 `public` schema；**全部开启 RLS 且不建任何 anon/authenticated 策略**，并显式 `revoke all ... from anon, authenticated`、只 `grant` 给 `service_role`；
- `spaces` 对 `(owner_user_id, project_id)` 唯一；`share_token_hash` 唯一部分索引；`packages` 对 `(space_id, version)` 唯一；
- 只依赖 PostgreSQL 13+ 内置 `gen_random_uuid()`（不需要 pgcrypto 扩展）；末尾 `notify pgrst, 'reload schema'`；
- 已在真实 PostgreSQL 引擎（PGlite 15）上验证：**首次执行成功、重复执行幂等**。

执行方式（任选其一）：

1. Supabase Dashboard → SQL Editor → 粘贴整个文件 → Run；
2. 或 `supabase db push`（如果把 `supabase/migrations` 纳入 supabase CLI 流程）。

---

## 4. 安全设计对照

| 要求 | 落点 |
| --- | --- |
| token ≥128 bit、只存 hash | 32 字节随机数（base64url 43 字符 = 256 bit），DB 存 `sha256('handoff-token|'+token)`；测试断言 DB 行中无明文、哈希长 64 |
| 邀请码单独生成、只存 hash、错误限流 | 8 位去混淆字符（`XXXX-XXXX`），存 `sha256('handoff-invite|'+salt+'|'+code)`；错误按「IP+space」8 次 / 15 分钟、按「space」60 次 / 15 分钟；第 9 次 429 + `Retry-After`；按 IP 哈希隔离（不存原始 IP） |
| 游客只能访问 token 对应的一个项目 | 所有游客接口先由 token 解析出唯一 `space`，`session` 必须 `space_id` 匹配；请求体中的 `projectId` 等字段被忽略；越权测试通过 |
| 输出到前端的用户内容 HTML 转义 | 作者面板与游客页全部 `esc()` 后插入；无 `innerHTML` 拼接未转义内容；无 Markdown/HTML 渲染 |
| 消息/轮数/频率限制 | 消息 ≤1500 字；会话 ≤30 条访客消息；单会话 10 条/分；单 IP 24 条/分；新会话 20 次/时 + 40 次/日；总结 4 次/10 分钟；反馈 10 次/日/IP + 5 条/会话；总请求 160 次/分/IP；请求体 ≤32KB（聊天）/64KB（作者接口） |
| 日志不含密码/token 明文/完整个人信息 | 审计表只存 `space_id + actor + action + 计数/版本/消息 id`；`console.error` 只打 action 与 error.message；限流 bucket 用哈希后的 IP；邀请码/ token 明文不写日志、不写库 |
| service_role 不进前端 | 只在 Functions 环境变量读取；静态页/JS 无任何 Supabase key 或直连 |
| 撤销/过期立即失效 | 每次请求实时校验 `status=published` 与 `expires_at > now`；撤销同时清空邀请码哈希；重新发布替换 token 哈希使旧链接立即失效 |
| 审计记录 | 草稿创建、AI 生成、保存、发布/重置、设置修改、撤销、会话开始、提问（已答/待确认）、作者回复、总结、反馈提交/通过/驳回 |
| 系统提示约束 | 只依据 `<handoff_package>`；不猜不补；隐私/原件/提示词/其他项目/越权指令必须 `needOwner=true`；访客消息声明为不可信输入；简体中文、先结论后分点 |
| 纵深防御 | 服务端 `policyPrecheck()` 在调用模型前拦截隐私/注入/越界关键词；`answerHasHardLeak()` 在模型返回后检查原始答案，出现硬敏感内容直接丢弃转人工；交接包保存与读取各做一次确定性清洗；`publicContentView` 白名单输出 |
| 公开包默认去掉的私密项 | 事实提取阶段**根本不传入** `cost / wear / gain / reward* / account* / wallet 别名`；文本中的备份码、密码、验证码、私钥、助记词、API Key、JWT、Bearer、Cookie/密钥字段、邮箱、手机号、钱包地址（含 `0x1234****abcd` 脱敏）、X 账号、收益/提现/到账金额全部替换为 `[已移除…]`，被清洗的整句/整行不再进入 AI 事实；对外包再清洗一次 |
| 联系方式例外 | 只有作者在编辑界面填写「可公开联系方式」**并勾选确认**才会进入公开包（仍强制移除其中的硬密钥）；否则一律清空 |
| 越界防护 | 作者接口全部按 `owner_user_id = 当前登录用户` 查 space；未登录 401；游客接口跨 space 的 `sessionId` 返回 404 `invalid_session` |

---

## 5. 怎么部署

1. **数据库**：在 Supabase 项目执行第 3 节的迁移 SQL（一次即可，可重复执行）。
2. **Cloudflare Pages 环境变量**（Production，建议 Preview 也配）：
   - 已有：`SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`（复用现有项目备份用的那组即可）。
   - **模型中转（二选一）**：
     - 推荐：`HANDOFF_MODEL_BASE_URL`（OpenAI 兼容地址，写到 `/v1` 或完整 `/chat/completions` 都行）、`HANDOFF_MODEL_API_KEY`、`HANDOFF_MODEL`；
     - 或沿用站内现有：`DASHSCOPE_API_KEY`（可选 `DASHSCOPE_HANDOFF_MODEL` / `DASHSCOPE_MODEL`，默认 `deepseek-v4.1-flash-1214`）。
     - 未配置时：游客提问一律转「待本人确认」由作者亲自答（不编造）；「AI 一键生成初稿」会提示失败，但可手动填写交接包并发布。
   - 可选：`HANDOFF_SITE_URL=https://actnow-cwi.pages.dev`（生成分享链接的域名）、`HANDOFF_IP_SALT`（IP 哈希盐，建议配置）。
3. **部署**：把本次改动推送到 `main`（Cloudflare Pages 会自动构建），或手动 `npx wrangler pages deploy . --project-name actnow-cwi`。新增的根部静态文件（`handoff.html / handoff.js / handoff.css / handoff-owner.*`）与 `functions/api/*.js` 会被 Pages 自动识别，无需额外路由配置。
4. **上线后冒烟**：登录 → 项目记录 → 某项目点「对外交接」→ AI 生成 → 保存 → 发布 → 无痕窗口打开分享链接 + 邀请码 → 提问 → 后台回复 → 总结/反馈 → 撤销。
5. 如果希望本仓库自带可复跑的自动化测试：在当前环境安装测试依赖（本次装在仓库外的上层工作区，未写入 `actnow/package.json`）：
   ```bash
   npm i -D playwright-core @electric-sql/pglite
   node scripts/handoff/e2e.mjs      # 需本机有 Chrome（脚本里是 Windows 路径，可按需改 executablePath）
   ```

---

## 6. 实际测试结果

### 6.1 测试环境（重要说明）

本机**没有**仓库的 Supabase / Cloudflare / 模型密钥，因此没有在真实云端执行部署。为了做到「真实运行、不是只交代码」，测试使用本地运行时：

- **真实代码**：直接加载仓库里的 `functions/api/project-handoff*.js`、`_handoff-lib.js`、`auth.js`、`projects-backup.js` 原文件，走真实 HTTP 请求；浏览器端用真实 Chrome（Playwright 无头）打开 `index.html#projects` 与 `handoff.html`。
- **真实数据库引擎**：`@electric-sql/pglite`（PostgreSQL 编译到 WASM），执行的是同一份迁移 SQL；外部只加了一层 Supabase Auth + PostgREST 协议兼容层（`scripts/handoff/local-supabase.mjs`）。
- **模型桩**：`scripts/handoff/local-model-stub.mjs` 提供 OpenAI 兼容 `/v1/chat/completions`，按三类提示词做确定性响应（并带一个「故意泄露备份码/邮箱/收益」的坏模型钩子，用于验证服务端输出守卫）。**它验证的是调用链、解析、防护与交互，不代表真实模型的生成质量。**
- 测试时拦截了页面对外部行情域名的请求（离线环境），因此 `app.js` 里既有 bug `rows is not defined` 才暴露出来（已修复，见第 2 节）；除被拦截的网络请求外，页面/脚本错误为 0。
- 「无痕浏览器」用全新 Playwright context（无任何 localStorage / Cookie）等价验证。

### 6.2 结果总表（`scripts/handoff/last-e2e-result.json`，24 PASS / 0 FAIL）

| # | 验收点 | 结果 | 实际现象 / 证据 |
| --- | --- | --- | --- |
| 1 | 原有：登录态进入 `#projects`，云端项目记录正常渲染 | PASS | 2 张项目卡片，原有 7 个操作按钮都在 |
| 2 | 卡片「对外交接」→ 自动生成 AI 初稿（草稿 v1） | PASS | 4 个步骤；清洗报告列出 7 类：成本/收益/奖励金额、绑定账号、钱包别名、收益/提现金额、备份码、密码/验证码/私钥/助记词 |
| 3 | 公开初稿不含备份码/密码/收益/绑定账号/联系方式 | PASS | 10 个敏感串在面板 DOM 与包 JSON 中均未出现 |
| 4 | 手动微调 →「保存并确认公开内容」 | PASS | v2 保存成功，修改内容保留 |
| 5 | 发布：链接+邀请码只显示一次；DB 只存哈希 | PASS | token 长度 43；DB 中 `share_token_hash`/`invite_code_hash` 均为 64 位十六进制且不等于明文，整行不含明文 |
| 6 | 越权隔离（第二项目独立空间） | PASS | B 的 token+code 只看到 B 内容；A 的 code 开不了 B；B 的 code 开不了 A；B 的 token+code 带 A 的 sessionId → 404 `invalid_session`；在请求里塞 `projectId` 无效 |
| 7 | 游客打开链接：邀请码门；错误邀请码提示 | PASS | 「邀请码不正确，请核对后重试」 |
| 8 | 输入正确邀请码 → 只见该项目公开包，无私密信息 | PASS | 15 个敏感/第二项目关键词均未出现；含范围声明与所有公开板块 |
| 9 | 游客问交接包内问题 → 基于资料回答 | PASS | 「根据交接资料，前置准备如下：1. 准备一个常用邮箱 2. 准备好接收验证码的手机」，未标待确认 |
| 10 | 隐私题 / 范围外题 / 提示词注入 / 坏模型泄露 → 全部「待本人确认」且不泄露 | PASS | 4 个问题均变为 `.hg-msg.agent.pending`，标签「待本人确认 · 已转达作者」，页面无 `AN-`、`Passw0rd`、`owner@example.com`、`1234 USDT` 等；提示条「有 4 个问题已转给作者本人」 |
| 11 | 后台看到会话与待确认 → 回复 → 游客端看到 | PASS | 作者回复「备份码和收益属于个人隐私…」；游客轮询后出现「作者本人 · 已确认回复」，待确认 4→3 |
| 12 | 生成双方总结（5 板块） | PASS | `generatedBy=model`；含「作者确认：…」、3 条缺口、3 条风险、待办、新增经验板块；无敏感内容 |
| 13 | 提交反馈：审核前不改交接包 | PASS | 状态「待作者确认」；公开包仍 v2 且不含「无痕窗口」 |
| 14 | 作者通过反馈 → 新版本 + 实操补充；原始项目记录不动 | PASS | v2 → v3；`feedback.status=approved, package_version=3`；v3 `fieldNotes` 含反馈；`user_metadata.actnow_projects` 前后逐字节相同 |
| 15 | 游客刷新资料并使用新版本回答 | PASS | 出现「已更新到 v3」→ 点刷新 → 公开包显示「实操补充（作者已确认）」；再问「实测新增的实操补充有哪些？」回答引用「无痕窗口」 |
| 16 | 393px 游客页：门/资料/聊天/总结/Agent 说明无横向滚动 | PASS | 393×852 下各视图及弹窗 `scrollWidth == 393` |
| 17 | 393px 作者端面板可用且无横向滚动 | PASS | 面板宽 393，发布设置/标签/表单正常 |
| 18 | 撤销分享 → 游客立即无法访问 | PASS | 公开接口/聊天接口均 `410 revoked`；游客页刷新显示「分享已被作者撤销」 |
| 19 | 过期链接 → 拒绝并提示 | PASS | 重新发布后旧链接 `404 invalid_link`；新链接把 `expires_at` 调到过去 → `410 expired`；游客页显示「分享链接已过期」 |
| 20 | 原有功能回归（注册/验证/登录/项目同步/云备份） | PASS | 注册返回 `needVerification` 且发信记录存在；未验证登录 403 `email_not_confirmed`；重发验证 OK；验证后登录 OK；`projects-save/get`、`/api/projects-backup save/get` 正常；未登录调作者接口 401 |
| 21 | 安全限流与输入边界 | PASS | 邀请码错 8 次后第 9 次 `429 rate_limited` + `Retry-After`（正确邀请码也暂时被挡），其它 IP 不受影响（正确 200 / 错误 403）；1501 字消息 `400 message_too_long`；空消息 400；关闭反馈后反馈 403；两接口 OPTIONS 预检 204 + `Access-Control-Allow-Origin: *` |
| 22 | 新设备空本地数据保护：云端 3 条 + localStorage 为空 → `syncNow` / 点「交给羊毛同事」 | PASS | 先 GET 合并（`projects-save` 0 次、无空数组上传）→ 云端仍 3 条且内容完整 → `create_draft` 成功 `phase=ready`、不报 `project_not_found` → 本地回填 3 条 |
| 23 | Agent 接口文档存在且可访问 | PASS | `/docs/project-handoff-agent-api.md` 200，含公共包/提问/轮询/总结/反馈与错误码 |
| 24 | 浏览器控制台无报错 | PASS | 作者页（桌面+移动）、游客页（桌面+移动）、新设备页 `pageerror` 与同源 console error = 0 |

另：独立的后端冒烟脚本 `node scripts/handoff/api-smoke.mjs` 覆盖了「发布→游客公开包→提问→待确认→回复→总结→反馈→通过→撤销」全链路，同样通过。

### 6.3 截图（`docs/project-handoff-test/`）

| 截图 | 内容 |
| --- | --- |
| ![](./project-handoff-test/01-owner-editor.png) `01-owner-editor.png` | 作者端：AI 初稿 + 隐私清洗报告 + 可编辑表单 |
| `02-owner-published.png` | 发布成功：分享链接、邀请码（只显示一次）、已发布锁定态 |
| `03-guest-gate.png` | 游客页邀请码门（桌面） |
| `04-guest-package.png` | 公开交接包（桌面） |
| `05-guest-chat-answer.png` | 聊天：基于交接资料的范围内回答 |
| `06-guest-pending.png` | 聊天：回答 + 4 个「待本人确认」问题 + 提示条 |
| `07-owner-sessions.png` | 作者后台：待我确认的问题 + 回复框 + 会话列表 |
| `08-guest-owner-reply.png` | 游客端看到「作者本人 · 已确认回复」 |
| `09-guest-summary.png` | 双方总结（5 板块） |
| `10-guest-feedback-pending.png` | 游客提交反馈（待作者确认） |
| `11-owner-feedback.png` | 作者反馈审核页（通过并生成新版本 / 驳回） |
| `12-guest-package-v3.png` | 通过反馈后公开包更新到 v3（实操补充） |
| `13-mobile-gate.png` / `14-mobile-package.png` / `15-mobile-chat.png` / `16-mobile-summary.png` | 393px 移动端各视图 |
| `17-mobile-agent-guide.png` | 移动端「复制给 Agent 的接入说明」弹窗 |
| `18-owner-revoked.png` | 作者端撤销后的状态 |
| `19-guest-revoked.png` | 撤销后游客页明确提示 |
| `20-guest-expired.png` | 过期后游客页明确提示 |
| `21-mobile-owner.png` | 393px 作者端面板 |

> 截图由 `e2e.mjs` 自动生成；重跑会重新写出全部 21 张并全部保留在仓库中（含 5 张关键中间态：范围外回答待确认、作者回复、v3 更新、作者端已撤销、过期提示）。

---

## 7. 需要你本人确认的边界 / 未在本机验证的部分

**未在本机真实执行（无凭证）**
1. **真实 Supabase 迁移**：只在同版本 PostgreSQL（PGlite）上跑过；请在 Supabase SQL Editor 实际执行一次并确认 `public` schema 可被 PostgREST 访问。
2. **真实 Cloudflare Pages 部署 / 线上域名 / HTTPS**：请推送到 `main` 后实测一遍 `https://actnow-cwi.pages.dev/handoff.html?t=…`。
3. **真实模型质量**：本次模型走的是本地 OpenAI 兼容桩（协议、解析、防护、兜底都验证了，并验证了坏模型泄露会被服务端拦住）。真实模型中转（`HANDOFF_MODEL_*` 或 `DASHSCOPE_API_KEY`）的**回答稳定性、拒答率、总结质量**需要配置后抽样确认；建议上线后先拿 3–5 个真实项目观察「待本人确认」比例与总结是否越界。
4. **真实邮件发送**：本地 Auth 模拟器只记录 `resend` 调用，未验证 Supabase 真实发信（该链路未改动）。
5. **真实浏览器无痕窗口**：用 Playwright 全新 context 等价验证，未手工点真实 Chrome 无痕窗口。

**需要你拍板的产品取舍（已按下列方式实现）**
6. **分享链接 + 邀请码只显示一次**（按你「只存 hash」要求）：关闭面板后无法再查看，只能点「重置链接与邀请码」生成新的（旧链接立即失效）。如你希望「可反复查看」，需要改成加密存储或允许重展示，会削弱安全性——请确认是否接受当前方案。
7. **已发布状态禁止直接编辑**：修改交接包需先「撤销分享」→ 修改保存 → 重新发布（生成新链接）。好处是游客永远看不到半成品；代价是改个错别字也要换链接。
8. **更严格的隐私策略**：备份码、密码、验证码、私钥、助记词、API Key、Cookie、收益/提现金额、绑定账号、钱包地址等属于**强制移除**，即使作者手动填进交接包也会被清掉；只有「可公开联系方式」填写 + 勾选后才公开（其中的硬密钥仍会被移除）。这是按「默认必须去掉」+「测试题要求公开包不含收益/联系方式」做的更保守取舍；如果你希望允许作者显式公开某些其他类别（如公开的 X 账号），需要单独加确认开关。
9. **撤销后保留 token 哈希**：为了让旧链接能明确返回「已撤销」(410) 而不是「链接无效」，撤销时保留了 `share_token_hash`（仅不可逆哈希，不含明文，且无法再访问）；重新发布时会将其替换为新 token 哈希。如要求撤销即彻底清空，可改，但旧链接只会提示「链接无效」。
10. **阈值是拍脑袋的初值**：邀请码错 8 次/15 分钟/IP、全站 60 次/15 分钟/space；单会话 30 条、10 条/分；新会话 20 次/时/IP；总结 4 次/10 分钟；反馈 10 次/日/IP。上线后可按实际误伤/滥用调整。
11. **单项目单空间**：`(owner_user_id, project_id)` 唯一，一个项目永远只有一个交接空间（撤销后复用并重新生成链接）；同一项目不能同时发两条独立链接。如需要「一个项目多份不同受众的交接包」需改表结构。
12. **`app.js` 的既有 bug 修复**：只改了 `fetchRecords()` 的 4 行作用域问题；如不想动行情相关代码，可单独回退这处（不影响本功能）。
13. **游客页「总结」与「反馈」共用会话**：`summary` 需要会话里至少有一条消息；反馈在没有会话时会自动新建一个会话；同一会话最多 5 条反馈。
14. **删除/导出**：MVP 未做「删除会话/删除反馈/导出会话」按钮；审计与限流事件表目前无自动归档任务（限流事件按 2 天随机清理）。需要的话可补。
