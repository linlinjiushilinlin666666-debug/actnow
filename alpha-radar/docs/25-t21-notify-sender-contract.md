# T21 通知真实发送器契约 + T07 遗留 queued 清理（2026-12-27）

Task ID: T21
Task Name: docs/24 缺口1 免凭证部分（sender 契约 + dry-run + smoke 清理脚本）
任务目标: env 驱动 sender、请求构造与执行分离、dry-run 脱敏摘要、缺凭证 BLOCKED、失败归类不假成功；T07 冒烟 queued 可安全标 suppressed。不真实发消息、不改 DDL/站点/私钥
依赖任务: T20 PASS（b3d2f4d）

## 现表约束与变量名（实读）

- notifications 表（db/migrations/0001_init.sql）：channel check ('telegram','wxpusher','site')；status check ('queued','sent','failed','suppressed')——suppressed 是合法值，无需迁移；alert_reason 枚举与 dedup_key 唯一索引见原文件。payload jsonb 含 title/priority/state 等（notify.buildPayload）。
- src/notify.js：dispatchNotifications(repo,{senders}) 注入式派发，缺 sender 行保持 queued 报 blocked_no_sender，sender 抛错行标 failed，成功标 sent+sent_at。本轮 sender 直接适配该注入形状，不改 notify.js。
- src/config.js 变量名：TELEGRAM_BOT_TOKEN（secret）、TELEGRAM_CHAT_ID、TELEGRAM_ALERT_CHAT_ID（可选，优先于 CHAT_ID）、WXPUSHER_SPT（secret）。与 .env.example 一致。
- 冒烟标记（两个已知前缀，精确匹配不泛化）：scripts/notify-smoke.mjs title 前缀 [T07 SMOKE]；scripts/pipeline-smoke.mjs title 前缀 T10 Smoke（T21 真库实查发现遗漏后补）。notifications.payload.title 携带前缀，是清理脚本匹配字段（status=queued 且 title 以任一已知前缀开头；标题仅含 Smoke 字样不匹配）。真库实况（2026-12-27 主管执行）：共 4 条 smoke——id 9/10「[T07 SMOKE] 1a2b6b5dbd7」已 suppressed（dry-run matched 2、--run updated 2、复跑 matched 0）；id 13 telegram / id 14 wxpusher「T10 Smoke 1798362351 IDO」event_id 14 已于同日主管真库执行 suppress（dry-run matched 2、--run updated=2、复跑 matched=[] updated=0，notify-dispatch dry-run queued=[]，4 条全 suppressed，id9/10 error=t07_smoke_suppressed、id13/14 error=smoke_suppressed；T21 验收通过，main head 4a37c74）。

## 通道协议核验

- Telegram（已核实，官方 Bot API）：POST https://api.telegram.org/bot<token>/sendMessage，JSON {chat_id, text} 纯文本；成功 {ok:true}，失败 http 非 2xx 或 {ok:false,error_code,description}。
- WxPusher（已核实，非猜测）：WXPUSHER_SPT 是 simple-push 的 spt 令牌，不是 Server酱 SendKey，也不是 appToken/uid 对。证据为现有 ActNow 生产代码 launchpad/src/notify.js 与 functions/api/market-scan.js：POST https://wxpusher.zjiecode.com/api/send/message/simple-push，JSON {spt, content, summary, contentType:2}，成功 code=1000。本轮沿用 contentType=2（HTML，正文转义后换行转 <br/>），summary 截 100 字。
- site 通道：站内展示，无外部发送器，dispatch 中保持 blocked_no_sender（行留 queued），属既有设计非故障。

## 实施内容

- src/senders.js：formatMessage（payload→纯文本，含免责行）、buildTelegramRequest/buildWxPusherRequest（纯构造）、summarizeRequest（脱敏摘要：telegram 路径 /bot<redacted>/sendMessage、spt 键标 redacted）、createSenders(env,{fetchImpl,timeoutMs,dryRun,onDryRun}) 返回 {senders,missing}；缺凭证 sender 抛 SenderError missing_credentials 并列变量名；执行失败归类 http/business/timeout/fetch_failed，错误信息不含 token/spt；dryRun 时只产出摘要、绝不调用 fetch。suppressSmokeNotifications(repo,{write}) 匹配 queued+[T07 SMOKE]/T10 Smoke 前缀，write 时更新 suppressed+error=smoke_suppressed，幂等。
- scripts/notify-dispatch.mjs：默认 dry-run 打印双通道脱敏请求摘要+缺失凭证清单（有 DB env 时附 queued 列表），不发网络、不改状态；--run 需 DB env（缺则 BLOCKED 不改行），只注册凭证齐全的通道，未凭证通道行保持 queued；双通道均无凭证时 status=BLOCKED、零发送零改行。
- scripts/suppress-smoke-notifications.mjs：默认 dry-run 列出匹配行；--run 标 suppressed；无 DB env BLOCKED；重复运行第二次匹配 0。
修改文件: alpha-radar/src/senders.js、test/senders.test.mjs、scripts/notify-dispatch.mjs、scripts/suppress-smoke-notifications.mjs、scripts/check.mjs、README.md、本报告；未改 notify.js/DDL/站点，未碰私钥，未真实发消息
测试用例: Telegram 构造正确且摘要不泄露 token、缺凭证 BLOCKED 列变量名、双通道成功形状、http/business/timeout 归类且错误不含密钥、dry-run 不调用 fetch、dispatch 回写 sent/failed/blocked_no_sender、suppress 只匹配 queued 冒烟行且幂等（本地 mock/内存 repo）+ 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/notify-dispatch.mjs；node alpha-radar/scripts/suppress-smoke-notifications.mjs；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；dispatch 干跑 PASS 摘要脱敏+缺凭证清单；suppress 干跑无 DB env 如实 BLOCKED；CHECK OK；守卫 EXIT:0
实际结果: tests 120 / pass 120 / fail 0（新增 7 + 既有 113）；notify-dispatch dry-run PASS：missingCredentials telegram=[TELEGRAM_BOT_TOKEN,TELEGRAM_CHAT_ID]、wxpusher=[WXPUSHER_SPT]，摘要 URL 脱敏、bodyKeys 正确；suppress dry-run BLOCKED（本机无 SUPABASE env，未伪造查询结果）。CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出（2026-12-27 本机实测，Node v24.22.1）
Git Commit: 见推送记录（随下个任务回填）
状态: PASS（契约+dry-run+清理脚本+单测通过；真库清理与真实发送按下方步骤由主管执行，未伪造）。暂停等验收，不进 T22。
修复记录（2026-12-27，主管云主机复跑 senders.test.mjs 出现 1 fail + 4 cancelledByParent 后）：根因 execute 原用 AbortSignal.timeout，其定时器 unref，mock fetch 只监听 abort 时事件循环提前退出、Promise 永不 settle。已改显式 AbortController + ref 定时器 setTimeout + finally clearTimeout（timedOut 标志归类 kind=timeout）；本机 Node v24.22.1 单文件连跑 5 次 7/7、全量 120/120 pass 0 fail 0 cancelled，成功路径长超时下进程立即退出（无定时器泄漏）。待主管云主机 Node 24 与 Windows Node 22 复跑确认。

## dry-run 与真实发送边界

- dry-run（默认）：零网络发送、零状态变更、摘要脱敏，可在无凭证环境验证契约。
- 真实发送（--run）：必须同时满足 DB env 齐全 + 该通道凭证齐全；单通道缺凭证不影响另一通道，缺凭证行保持 queued 不标 failed。
- 接真实发送前必须先完成冒烟清理（下节，含 T10 遗留），否则冒烟行会被当真实通知发出。

## 冒烟清理执行步骤（主管真库）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY，值不回聊天。

1. （已执行）T07 两条 id 9/10 已 suppressed，复跑 matched=0。
2. （已执行）id 13/14 dry-run matched 2、--run updated=2、复跑 matched=[] updated=0，queued 已清空。
5. 凭证到位后真实发送验证：填 TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID/WXPUSHER_SPT 后 `node alpha-radar/scripts/notify-dispatch.mjs --run`，双通道各收到真实消息且行状态 sent；失败行 failed+error 归类，不假成功。
