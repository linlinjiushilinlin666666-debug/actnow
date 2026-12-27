# T26 executions 操作单设计方案（docs/24 缺口7，设计先行）

- 日期: 2026-12-27
- 状态: 设计文档（本轮不改代码/DDL/thresholds/评分）。暂停等主管批准后 T27 落地。
- Git Commit: 42b55c7（主管已核对，T26 验收通过；§9 拍板见 docs/31）
- 依据现状: src/decide.js（T08）、db/migrations/0001_init.sql decisions/executions

## 1. 红线（不可谈判）

- 系统不持私钥/助记词、不签名、不自动交易/转账/授权/Mint。
- 只生成操作单 → 人工在自己钱包执行 → 人工回填 tx_hash/结果。
- Confirm token 明文只返回一次（createExecution 返回值），库里只存
  sha256 hash（confirm_token_hash），一次消费：confirm/expire/cancel
  均把 hash 置 null，旧 token 永久作废。
- 过期/取消即作废；失败后只能新建单，不可复活旧单。
- 决策（participate/watch/reject）绝不自动变成已确认/已执行；
  ACTIONABLE + participate 决策只是建单前置条件，确认必须人工持 token。

## 2. 现状盘点（T08 已有）

- recordDecision：CHOICES=participate/watch/reject；终态事件拒绝；
  participate 要求事件 ACTIONABLE。
- createExecution：要求 ACTIONABLE + participate 决策；校验 action_type
  （subscribe/mint/claim/swap/stake/bridge/other）、金额非负且
  amount_planned ≤ max_cost、合约地址格式、official_url 域名须与
  event.official_domain 匹配（非官方入口拒绝不静默保留）、
  deadline 不在过去；生成 24 字节 base64url token，状态直接
  pending_confirm（draft 仅为 DDL 默认值，当前代码不产生 draft）。
- confirmExecution：仅 pending_confirm；过期先置 expired 并清 hash 后抛错；
  timingSafeEqual 比对 hash；成功置 confirmed+confirmed_at 并清 hash。
- recordExecutionResult：仅 confirmed 可记结果（未 confirmed 绝无
  executed 记录，代码层已保证）；tx_hash 格式校验；failed/executed 终态。
- cancelExecution：仅 draft/pending_confirm 可取消，清 hash。
- expireExecutions：按 event 扫 draft/pending_confirm 过 deadline 置 expired。
- DDL：decisions(id/event_id/choice/note/decided_by/created_at)；
  executions(id/event_id/decision_id/action_type/chain/contract_address/
  official_url/amount_planned/amount_unit/max_cost/deadline_at/status
  check 7 态/confirm_token_hash/confirmed_at/executed_at/tx_hash/
  result_note/created_at/updated_at)，索引 (status,deadline_at)。
- 缺口：无 CLI/HTTP 入口、无审计历史、无 token 送达通道、
  deadline 可为空（见 §3 风险）、expire 仅按单 event 扫无全局清扫入口。

## 3. 状态机与转换矩阵（设计口径）

状态：draft → pending_confirm → confirmed → executed/failed；
pending_confirm → expired/cancelled；draft → cancelled/expired。

| from | to | 触发 | 说明 |
|---|---|---|---|
| draft | pending_confirm | 发布确认（未来） | 当前 create 直达 pending_confirm |
| draft | cancelled/expired | cancel/expire | 清 hash |
| pending_confirm | confirmed | confirm(token) | 一次消费，清 hash |
| pending_confirm | expired | deadline 到达（confirm 时或清扫） | 清 hash |
| pending_confirm | cancelled | cancel | 清 hash |
| confirmed | executed | result(tx_hash) | 人工回填 |
| confirmed | failed | result(failed) | 人工回填；重试须新建单 |
| executed/failed/expired/cancelled | — | 终态 | 不可再转、不可复活 |

硬规则：未 confirmed 绝不能出现 executed/failed 记录（现有代码已保证，
T27 测试须回归）；confirm token 错误不改变状态（可重试至过期）；
同一 event 可有多张单（不同决策/批次），互不自动作废对方——是否加
「同 event 同时仅一张 pending」约束列入未决问题。

deadline 风险（现状）：createExecution 的 deadline_at =
opts.deadlineAt ?? event.deadline_at ?? null，两者都空时永不过期，
token 长期有效是安全风险。建议（二选一，主管拍板，本轮只写方案）：
A) 默认确认有效期 24h：deadline 为空时自动填 now+24h（可配置上限）；
B) 强制 deadline：为空直接拒绝建单。倾向 A（不阻断流程且有界）。

## 4. 命令/接口契约（先 CLI，后看板 API）

### 4.1 CLI：scripts/execution.mjs（T27 建议实现）

通用：默认 dry-run 仅校验不写库；--run 才写库；service key 只从 env
读（SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY），缺 env 输出 BLOCKED 且
exit 1；输出单行/格式化 JSON；成功 exit 0，业务拒绝（DecideError）
exit 1 并带 reasons 数组，参数错误 exit 2。token 不进日志/URL/shell
历史建议：confirm 子命令优先从 stdin 或 env EXECUTION_CONFIRM_TOKEN
读 token，--token 参数仅作备选并在文档警告历史泄露风险；
create 的明文 token 只出现在本次 stdout 的 confirmToken 字段一次，
脚本不落盘、不回显到 stderr。

- create --event-id=N [--decision-id=N] [--action-type=mint]
  [--amount=] [--unit=] [--max-cost=] [--contract=0x..]
  [--official-url=] [--deadline=ISO] --run
  → {status:"created", execution:{id,status,deadline_at,...}, confirmToken}
- confirm --execution-id=N（token 经 stdin/env）--run
  → {status:"confirmed", execution:{id,confirmed_at}}（不回显 token）
- result --execution-id=N [--tx-hash=0x..] [--failed] [--note=] --run
  → {status:"executed"|"failed", execution:{...}}
- cancel --execution-id=N --run → {status:"cancelled"}
- expire [--event-id=N] --run → {status:"ok", expired:<count>}
  （无 event-id 时全局清扫 pending_confirm 过期单，T27 需补 repo 查询）
- list [--event-id=N] [--status=pending_confirm] [--limit=20]
  → 只读，字段白名单（见 4.2），永不含 confirm_token_hash。

dry-run 语义：create/confirm/result/cancel 只做参数与状态前置校验
（读库或内存），不写行、不生成可消费 token（create dry-run 不返回
明文 token，避免误用）。

### 4.2 未来 HTTP API（依赖缺口6 看板部署权限，后置）

- 路由建议：GET /api/alpha/executions（只读列表）、
  GET /api/alpha/executions/:id、POST .../:id/confirm、
  POST .../:id/result、POST .../:id/cancel、POST /api/alpha/executions。
- 鉴权：owner 专属（会话/签名 cookie 或 bearer，方案待定）；
  未鉴权一律 401；confirm token 禁止出现在 URL/query/日志，
  只走 POST body；禁止公开 confirm token（列表/详情永不返回 hash/明文）。
- 只读列表字段白名单：id/event_id/decision_id/action_type/chain/
  contract_address/official_url/amount_planned/amount_unit/max_cost/
  deadline_at/status/confirmed_at/executed_at/tx_hash/result_note/
  created_at/updated_at。白名单外字段（含 confirm_token_hash）不下发。
- 写操作幂等：confirm/result 重复调用返回当前终态或 409，
  不重复消费、不改写已记录结果。

## 5. 审计留痕

现状 executions 行只有 updated_at，看不清谁在何时做了什么转换。
设计 append-only execution_audit 表（T27 经主管批准再迁移）：

```sql
create table if not exists execution_audit (
  id           bigint generated always as identity primary key,
  execution_id bigint not null references executions(id),
  event_id     bigint not null references events(id),
  action       text not null check (action in
               ('created','confirmed','result_executed','result_failed',
                'cancelled','expired','confirm_rejected')),
  actor        text not null default 'owner',
  from_status  text,
  to_status    text,
  detail       jsonb not null default '{}'::jsonb, -- 不含 token 明文/hash
  created_at   timestamptz not null default now()
);
create index if not exists idx_execution_audit_exec
  on execution_audit (execution_id, created_at);
-- append-only 口径：RLS 只给 service_role insert/select，
-- 不授 update/delete；触发器拒绝 update/delete 作为第二道闸（T27 定）。
```

当前无 DDL 时的替代（T27 批准前）：先写字段与文档口径，CLI 输出与
回报留痕；不往 executions 行塞历史 JSON 冒充审计（会污染状态行）。
detail 禁止记录 token 明文、hash、service key；confirm_rejected 只记
原因类别（如 bad_confirm_token/expired），不记尝试的 token 值。

## 6. token 送达

- 当前：明文只返回给调用方（CLI stdout 一次）。
- 未来：经通知（Telegram/WxPusher）或站内私密页发给 owner；
  通知发送依赖缺口1凭证（TELEGRAM_BOT_TOKEN/CHAT_ID/WXPUSHER_SPT
  未就绪），未就绪前不假装送达。
- token 不得进公开日志、公开站页面、通知 payload 的公开字段；
  通知模板只带 execution id + 私密确认链接/指令，不带明文 token
  进可转发渠道的取舍列入未决问题。

## 7. launchpad 联动契约

- 字段对齐：alpha_radar executions.event_id 关联 events；
  跨系统关联靠 contract_address/项目标识对齐，four.meme 来源在
  raw payload.launchpad 标记（T16/T17 已落）。
- alpha_radar decisions/executions 独立表，只读引用 launchpad 信息，
  不写 launchpad 库；launchpad 的 participate/watch/reject 与现有
  CHOICES 语义一致，不另造枚举。
- 禁止自动把决策变成已确认/已执行；联动只提供候选与上下文，
  confirm/result 永远人工。
- launchpad 数据库/API 访问方式本轮未核验，写待核验，不编造接口；
  T27 前由主管确认访问方式与只读范围。

## 8. 分阶段落地计划

- T27（建议）：scripts/execution.mjs CLI（§4.1）+ execution_audit
  迁移（主管批准 DDL 后）+ decide/CLI 测试（状态机矩阵、token 一次
  消费、过期/取消作废、未 confirmed 无 executed、list 白名单、
  BLOCKED exit 码）+ 真库冒烟（建单→确认→回填→审计行核对）。
- 后续：只读看板 API（依赖缺口6 部署权限）→ token 私密送达
  （依赖缺口1 凭证）→ launchpad 只读联动（待核验访问方式）。
- 本轮不改 thresholds/评分，不动既有 decide 行为。

## 9. 未决问题清单（待主管拍板）

1. 默认确认 TTL：24h 自动填（方案 A）还是强制 deadline（方案 B）？
2. execution_audit DDL 是否批准进 T27 迁移；append-only 用 RLS
   权限还是加触发器双闸？
3. token 送达通道：CLI 一次返回维持多久；通知带明文 token 还是
   只带私密确认入口？
4. launchpad 访问方式与只读范围（待核验，不编造）。
5. 同 event 是否限制同时仅一张 pending_confirm 单？
6. confirm 失败次数是否限流/锁定（防爆破 token）？
