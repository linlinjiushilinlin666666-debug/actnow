# T45 Solana Pump.fun 新代币采集（缺口4）

- 日期: 2026-12-27
- 状态: PASS（主管真库验收通过，事件 id=126）。
- Git Commit: 待下一任务回填（本轮提交号见回报）

## 探测依据（真实，非猜测）

主管验证：https://solana-rpc.publicnode.com getHealth ok、
getSignaturesForAddress(program
6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P) 可取签名、
getTransaction 需 maxSupportedTransactionVersion:1。
本轮实测一笔 CreateV2 交易
58MrKCD6rwpeAKnRv8pjfTgcrGPjW5QVoSvNsso4SJdaQUkXa28sBquigBkzY3SgJ2TsYfvkHb9ybW5J6hZZzKvU
（slot 486647157，log "Instruction: CreateV2"）：
discriminator d6904cec5f8b31b4，Borsh 字符串
name=Twitter / symbol=TWTR / uri=ipfs…，其后 creator
pubkey 6CiQERE8…mqQ（亦 accounts[5]），mint=accounts[0]
46pDBas4nVRbdNB5NXEoXQLdggCUPDLZwhhQmywXpump。经典 create
discriminator b53113931fcab6b2 同参数布局一并支持。

## 实现

- src/solana-pump.js：base58 编解码、parsePumpCreateIx/Tx
  （只认 Pump program + create/create_v2 discriminator，
  缺字段 null 不编造）、collectSolanaPump。
- 拉最新签名（SOLANA_SIGNATURE_LIMIT 默认 25 上限 100，
  SOLANA_RPC_URL 可选默认 publicnode），cursor
  solana-pump 保存最近已处理签名增量停止，跳过 err!=null，
  逐笔 getTransaction(maxSupportedTransactionVersion:1)。
  RPC 429/5xx/超时重试退避；整批失败 blocked + health
  collector-solana-pump down，绝不空数据假 PASS；单笔
  解析失败跳过计数不阻塞；tx 拉取失败 degraded 且
  cursor 不推进；无新签名 PASS 0 条。
- 落库 chain=solana、event_type=token_create、title
  「Pump.fun 新代币创建 name=… symbol=…」、contract_address
  =mint base58、official_url=https://pump.fun/coin/<mint>
  （payload + official domain）、raw 保存
  signature/slot/program/creator/name/symbol/uri；
  content_hash 含 program+signature+mint，复跑
  duplicate_raw；同 mint 新签名强键 merged。merge.js
  normalizeAddress 新增 Solana base58（保大小写）。
  state 默认 DETECTED，不伪造 risk。不改 DDL。
- scripts/collect-solana-pump.mjs dry-run/--run 同既有模式。
- workflow 定时接入待主管在网页端加（GitHub App 无
  workflows 权限，推送 403 已确认）。

## 测试与真实 dry-run

新增 solana-pump.test.mjs：真实 fixture 解析、非 create
忽略、err 跳过、cursor 增量 0 条、duplicate_raw、merged、
RPC 失败 blocked 不推进 cursor。真实 dry-run --limit=50：
PASS/ok fetched 50 / skippedErr 25 / nonCreate 25 / kept 0
（最新签名多为交易类，create 稀疏，如实 0 条不造数）；
--limit=100 曾因 RPC 限流 degraded、cursor 未推进，
加重试后 50 条 ok。未验证：真库 --run 由主管执行；
create 命中率随窗口变化。

## 主管真库验收进展与 T45-fix（2026-12-27）

提交 a501106 代码 199/199；主库 --run 连续 4 批 100 条，
前 3 批 0 create（正常），第 4 批首次命中 1 个 create 后
落库失败 postgrest POST events 400：events 约束
ck_events_contract_lower 要求 contract_address=
lower(contract_address)，Solana mint 大小写敏感 base58
原样写入违反约束，整笔 failed、cursor 未推进（行为正确，
不丢数据）。修复：新增迁移
db/migrations/0002_solana_contract_case.sql（幂等，DO block
按定义查名 drop 旧约束，新约束允许 chain=solana base58、其余保持 lowercase），
主管在 Supabase SQL Editor 执行，Muse 不执行 DDL/真库。
collector 保持
mint 原大小写（不 lower 丢真地址），event_keys
solana:<mint> 一致，测试已断言。应用迁移后重跑 --run
验收。

### 第二约束 event_keys 23514（2026-12-27）

首版修复 5fd5423 后主管用真实 CreateV2 交易 58MrKCD6…
真库验证：events 已能写入（id=125），紧接着 postgrest
POST event_keys 400 code 23514——event_keys 约束
ck_event_keys_strong_normalized 也要求
key_value=lower(key_value)，chain_contract 强键
solana:<base58大小写> 被拒；旧失败留半成品 event id125
（无 event_keys/raw），主管清理后用同一真实交易重做
完整 ingest。主管已在真库把两约束都改成：events =
null or lower or (chain='solana' and base58 regex)；
event_keys = key_type='name_only' or lower or
(key_type='chain_contract' and key_value ~
'^solana:[1-9A-HJ-NP-Za-km-z]{32,44}$')。
0002_solana_contract_case.sql 已更新为同时覆盖两约束、
drop 后用原约束名 ck_events_contract_lower /
ck_event_keys_strong_normalized 重建、幂等可重复执行，
与真库状态对齐；check.mjs 无约束文本校验、无需同步。

## T45.1 cursor 分页回溯（2026-12-27）

主管验收第二版 8577b3e：真实 raw 231 补完事件 id=126
（mint 原大小写、strong key solana:46pD…xPump、
event_sources raw231 primary、state_logs DETECTED），
vm 199/199。修复窗口滑出丢数据：getSignaturesForAddress
带 before 分页回溯最多 maxPages（SOLANA_MAX_PAGES 可配，
默认 10 页），直到命中 cursorSig 或无更多；触顶仍未
触达旧 cursor 时 status degraded、error
window_exhausted cursor_not_reached、不推进 cursor，
保留窗口待下次/人工 backfill；cursor 为空只扫首屏。
单测覆盖多页回溯与触顶不推进。

## T45.2 窗口枯竭推进 cursor（2026-12-27）

主管真库实跑 pages=10 fetched=1000 kept=1 created=1：
真实新代币 Dog/DOG mint
DnTfvmnFNKYrB9AA8uwbUT3G8xiYNkTmDbWJ18pZHt1Q 已入库
（大小写修复端到端通过）。但窗口枯竭时 cursor 固定
不推进会一直卡旧 cursor 且脚本仍 PASS。修复：
windowExhausted 时仍推进 cursor 到本次 newest，
error 明确 gap_unrescanned 与页数（承认缺口不静默），
status=degraded；collect-solana-pump.mjs 仅 status=ok
才 exit 0，degraded/failed 非零。单测已改断言。
