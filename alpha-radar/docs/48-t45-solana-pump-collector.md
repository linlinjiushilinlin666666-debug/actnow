# T45 Solana Pump.fun 新代币采集（缺口4）

- 日期: 2026-12-27
- 状态: PASS（代码+单测+真实 dry-run；真库采集由主管执行）。
  暂停等验收。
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
