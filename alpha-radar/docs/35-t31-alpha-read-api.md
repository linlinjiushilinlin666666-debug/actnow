# T31 Alpha Radar 只读 API（缺口6+10，Pages Functions）

- 日期: 2026-12-27
- 状态: PASS（主管验收通过 796d87a，线上实测完成）。
- Git Commit: 796d87a（主管已核对，T31 验收通过）

## 路由（仅 GET/HEAD/OPTIONS，其他 405）

- GET /api/alpha/events?limit=20&cursor=<id>
  limit 默认 20 上限 100，非法 400；cursor 按 id 倒序取 id<cursor，
  非法 400。返回 {generated_at, stale:false, items, next_cursor}。
- GET /api/alpha/events/:id — id 非正整数 400；未找到 404
  {status:"NOT_FOUND"}；返回 {generated_at, stale:false, item}。
- GET /api/alpha/health — system_health 最近 200 行按 component
  取最新，返回 {generated_at, items:[{component,status,last_ok_at,
  last_error,stale}]}；无数据 items=[] 不算失败。
- GET /api/alpha/cursors — {generated_at, items:[{source_name,
  last_block, updated_at}]}，按 source_name 排序。

## 白名单（严格，源行多余字段不透出）

- events item 仅 id/title/event_type/state/chain/contract_address/
  official_url/deadline_at/created_at/score。official_url 由
  official_domain 安全拼 https://（仅合法主机名，否则 null），
  不返回 official_domain。score 为最新 scores 的
  {credibility, value, score_version} 或 null，不返回
  inputs/explanation/veto。
- 禁止下发：confirm_token_hash、notifications payload、
  decisions.note、executions 金额/结果、raw_items payload、
  任何 env/密钥。health last_error 仅类别
  timeout/network/auth/rate_limit/http_5xx/parse/db/unknown 或 null，
  绝不回原始 error 文本。

## 错误 / stale / 缓存口径

- 缺 env：503 {status:"BLOCKED", error:"db_not_configured"}；
  查库失败：503 {status:"BLOCKED", error:"db_unreachable"}；
  绝不返回空列表假装无数据。错误响应 cache-control: no-store。
- health stale：最新 checked_at 超 ALPHA_HEALTH_STALE_SEC
  （默认 600 秒）为 true；last_ok_at 为该组件最近 status=ok 的
  checked_at，无则 null。down/degraded 原样展示不隐藏。
- 缓存：events 成功 public,max-age=60；health/cursors 30。
  CORS 仅 GET/HEAD/OPTIONS。

## env 要求（主管在 CF Pages 配置）

- SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY（服务端 env，
  绝不进响应/日志）；可选 ALPHA_HEALTH_STALE_SEC。
- PostgREST 请求带 Accept-Profile: alpha_radar。
- 不新增 DDL，不改既有 functions 路由，不碰生产数据。

## 部署后验收步骤（主管）

1. CF Pages 配上述 env 后重新部署（或等 main 自动部署生效）。
2. curl 四路由：events 列表/详情/health/cursors，核对字段白名单
   与库内实查一致、down 组件标红、stale 口径。
3. 负例：limit=abc 400、events/999999 404、POST 405；
   响应全文 grep 无 service key / confirm_token_hash / payload。
4. 临时移除 env 验证 503 BLOCKED（可选，验后恢复）。

## 主管线上实测记录（2026-12-27）

- CF Pages Production 已配 SUPABASE_URL 与 SUPABASE_SERVICE_ROLE_KEY。
- events 200 返回 50 条、字段严格白名单无泄露、limit/cursor 分页
  正确（cursor=57→56,55,54）；events/58 与列表一致。
- limit 非法 400、id 非法 400、不存在 404、POST/DELETE 405、
  OPTIONS 204、HEAD 200；缓存 events 60、health/cursors 30、
  错误 no-store。
- health 14 组件、last_error 仅类别、全部 stale=true
  （最近采集约 1 小时前，口径真实）；cursors 13 条仅三字段。
- 全量 167/167 pass。Four.meme Docs 云主机补跑 --run：
  snapshot_runs id5 baseline、id6 unchanged，hash 5a0d064c 一致，
  三目标基线齐。
- workflow alpha-snapshot.yml 已由主管网页新建上线（e7ead6b），手动 dispatch 跑通：snapshot_runs id7/8/9 三目标 ok unchanged、3 个 collector-snapshot-* 组件 ok、raw/events 未增。
- UI 消费者：机会雷达「Alpha 情报」tab（T35，docs/38）只读消费四路由白名单字段。
