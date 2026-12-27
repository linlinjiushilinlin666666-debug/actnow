# T07 通知引擎：S/A/B/C 分级 / 双通道入队 / 去重 / 派发（2026-12-27）

Task ID: T07
Task Name: 通知引擎（阶段1 第 3 项；分级→入队→去重→派发骨架，不接真实发送通道）
任务目标: 已评估事件按确定性规则分 S/A/B/C；S/A 双通道（telegram+wxpusher）同发入队、B 站内、C 归档 suppressed；同一次触发去重不重发、重评分/风险升级/规则新版本可再告警；无 sender 时如实 BLOCKED 留队、绝不假装已发；单通道失败不拖另一通道；payload 无收益承诺、官方链接域名不符直接丢弃
依赖任务: T06 PASS（e8e02fd，本提交回填 docs/10；真库冒烟主管代跑 PASS：WATCHING/UNKNOWN、scores score_version=1）
实施内容:
- src/notify.js classifyPriority：S=ACTIONABLE+官方证据+短窗口（截止≤72h 或窗口已开）；A=ACTIONABLE 或 SUSPICIOUS/veto 风险告警或 CONFIRMED/WATCHING/SCORING 且官方/多源；B=单源 VERIFYING/WATCHING；C=DETECTED/EXPIRED/CANCELLED/REJECTED/ARCHIVED 归档。buildPayload：标题/状态/双分/veto/参与成本/奖励/截止/证据链接/免责行，官方链接须与 event.official_domain 同域或子域否则丢弃并标未核实。enqueueNotifications：按优先级选通道、dedup_key=event:template:channel:alert_reason:event_version:score_version（DDL 约定）、C 写 suppressed；dispatchNotifications：注入 senders 派发，缺 sender 留 queued 报 blocked_no_sender，抛错标 failed+截断 error，成功标 sent+sent_at，通道互不阻塞
- src/repository.js 双实现扩展 addNotification（dedup_key 部分唯一索引不可用 on_conflict，普通 POST，409/23505 按 dedup_key 回查既有行返回 inserted=false，其他错误原样抛不泄 key）/listNotifications/listQueuedNotifications/updateNotification；PostgREST key 不进 URL/body/错误
- scripts/notify-smoke.mjs 真库冒烟：默认 dry-run，--run 主管代跑（见清单），全程不真发通知
修改文件: alpha-radar/src/notify.js、src/repository.js、test/notify.test.mjs、scripts/notify-smoke.mjs、scripts/check.mjs、README.md、本报告、docs/10 回填 commit；未改站点/launchpad/DDL
测试用例: S 分级双通道入队+同键去重 no-op+rescore 再告警、派发一通道失败另一 sent、缺 sender 留队 blocked、C suppressed 不进队列、B/A 分级、veto→A risk_alert 不包装机会、官方链接域名不符丢弃/子域保留、dedup_key 格式、未知 event/坏 alert_reason 拒绝、PostgREST 形状无 on_conflict key 不外泄、409/23505 冲突回查 inserted=false、非冲突错误不泄 key + 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/notify-smoke.mjs；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；notify-smoke 无真实 env dry-run 报 BLOCKED 列缺项不触网；CHECK OK；守卫 EXIT:0
实际结果: 初版 tests 56/56，真库 notify-smoke --run 失败 42P10（notifications dedup_key 为部分唯一索引，on_conflict 无法推断）；修复后 tests 58 / pass 58 / fail 0（新增冲突/非冲突 2 项）；notify-smoke dry-run 本机无 env BLOCKED；CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出（2026-12-27 本机实测，Node v24.22.1）
Git Commit: 初版 fad4eb2；修复 80d7667（主管复验真库 notify-smoke --run PASS）
状态: PASS（引擎与单测通过；真实 Telegram/WxPusher 发送未接、真库联调按下方清单由主管代跑，未伪造）。暂停等验收，不进 T08。

## 主管真库联调清单（代跑后回结果）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY，值不回聊天。

1. `node alpha-radar/scripts/notify-smoke.mjs` → 预期 status=READY（dry-run，不写库）。
2. `node alpha-radar/scripts/notify-smoke.mjs --run` → 预期 status=PASS、exit 0：created=created，evaluated.state=WATCHING，enqueued.priority=A、telegram+wxpusher 两行 queued 且 inserted，reenqueued 两行 inserted=false（去重），dispatchedMine 两行 blocked_no_sender，rows 仍 queued（未真发）。
3. 说明：冒烟行 source_name=t07-smoke / title 前缀 [T07 SMOKE]，notifications 新增 2 行 queued 留作审计，后续真实派发接入时注意勿误发冒烟行（可先手工标 suppressed）。
4. 若 FAIL：回传完整 JSON（不含密钥）定位。
