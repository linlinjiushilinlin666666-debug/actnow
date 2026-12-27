# T22 采集→evaluate→双评分落库→通知入队统一编排

- 日期: 2026-12-27
- 状态: PASS（编排+dry-run+幂等+单测通过；真库 --run 按下方步骤由主管执行，未伪造）。暂停等验收。
- 修复记录（2026-12-27 主管读码发现）：enqueueNotifications 未同步传 actionWindowOpen，官方源 ACTIONABLE+短窗开启会被分到 A 而非 S；已改为与 evaluateEvent 同值传入，单测断言开启=ACTIONABLE+S 双通道 queued、关闭=状态机落 WATCHING+官方源 A（ACTIONABLE 本身需短窗开启）。
- Git Commit: c83908d（主管已核对，T22 验收通过）

## 背景

docs/24 缺口4：采集只入库、安全检测单独跑、通知未真实发送。本轮把已采集事件的
评估与入队串成统一入口，免凭证可验证；真实发送仍走 T21 notify-dispatch + 凭证。

## 实现

- `src/orchestrate.js`：`orchestratePending(repo,{limit,source,write,inputsFor,senderMissing})`
  - 扫描待评估事件：state ∈ DETECTED/VERIFYING/CONFIRMED（repo.listPendingEvents，
    内存与 PostgREST 双实现；--source 按 raw_items.source_name 过滤）。
  - 已有任意 score 的事件跳过（skipped_already_scored，列出既有 score_version），
    旧版本永不覆盖；重复 --run 零新增 score/通知，通知 dedup_key 保持。
  - 复用 evaluateEvent（状态机+双评分落库）与 enqueueNotifications（S/A 双通道
    queued、B site queued、C site suppressed 只记录不推送），不重造逻辑。
  - 输入只从已存证据派生：officialSource/onchainEvidence/multiSource 有证据记 100，
    其余（codeEvidence/timeliness 与全部 value 输入）为 null，missing[] 明示，
    不编造 credibility/value。测试/调用方可经 inputsFor 注入已核实输入。
  - 未能进 SCORING（如无任何 credibility 输入）记 stopped+reasons，不入队不假成功。
  - ACTIONABLE 只标 humanDecisionRequired，不自动执行任何操作单。
  - 发送环节不在本编排内：senderMissing 非空时 send=BLOCKED 并列缺失变量名；
    通知只入队 queued，绝不假发送。
- `scripts/orchestrate-pending.mjs`：默认 dry-run 只读扫描、零写入、不发网络通知；
  `--run` 落 scores+notifications；`--limit=N`（1–200，默认 20）、`--source=<source_name>`；
  无 SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY 如实 BLOCKED。

## 测试

- 新增 test/orchestrate.test.mjs 5 条：dry-run 零写入（dump 前后一致）+missing 明示；
  --run 全链落 scores+notifications 且二次运行零新增；skip 已评估且旧 score_version=3
  不覆盖；limit/source 过滤；注入输入达 ACTIONABLE+人工门+无凭证 send BLOCKED、
  通知全 queued、executions 0。
- 全量单测与 CHECK 结果见回报（既有 120 条保持全绿）。

## 真库执行步骤（主管）

1. `node alpha-radar/scripts/orchestrate-pending.mjs --limit=5` → dry-run 列待评估
   事件与 missing，零写入。
2. `node alpha-radar/scripts/orchestrate-pending.mjs --limit=5 --run` → evaluated
   事件落 scores、通知入队 queued（C 级 suppressed）；无凭证 send=BLOCKED 属预期。
3. 已处理事件不重复：每事件仅 1 条 score、dedup_key 唯一；幂等由单测 skip 断言
   覆盖。注意库里仍有大量 DETECTED 时同命令复跑会评估下一批，evaluated 不必为 0。
4. Supabase 实查：scores 新增行 score_version=1、notifications 新增 queued/suppressed
   行与回报一致；无 sent 行（未真实发送）。

## 真库实测（2026-12-27 主管执行，T22 验收通过）

- Windows Node 22.23.2 复跑 126/126 pass；dry-run --limit=5 零写入。
- --run 两批落地：scores 5→9（event 57/56/55/54 各 score_version=1，
  credibility 55 / value 0，value 输入缺失如实为 0 不编造）；
  notifications 4→12（新增 8 条全 queued，每事件 telegram+wxpusher 各 1，
  dedup_key 唯一）；状态 WATCHING 4→8、DETECTED 39、VERIFYING 1、ACTIONABLE 1。
- 无 sent 行，send=BLOCKED 缺 3 个凭证（TELEGRAM_BOT_TOKEN/CHAT_ID/WXPUSHER_SPT）。
