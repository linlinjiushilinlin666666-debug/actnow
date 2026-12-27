# T19 GoPlus 代币安全检测接入（2026-12-27）

Task ID: T19
Task Name: 阶段4 真实性与安全第一项（GoPlus token_security）
任务目标: 真实响应核对字段语义后映射到既有 classifyRisk，写入 risk_checks；缺失/失败不冒充安全；不改 events/projects 状态，不 evaluate/notify
依赖任务: T18 PASS（ffd7462，本提交回填 docs/22 真库结果，含 run1 opbnb 偶发超时 down 行）

## 端点与真实响应证据（2026-12-27 本机实测）

GET https://api.gopluslabs.io/api/v1/token_security/56?contract_addresses=<addr>（BSC chainId 56，免密钥公共端点）。响应 {code:1, message:"OK", result:{<小写地址>:{...}}}。

- USDT 0x55d398326f99059ff775485246999027b3197955：http 200 code 1；is_honeypot "0"、buy_tax/sell_tax "0"、is_mintable "1"、is_open_source "1"、trust_list "1"、is_in_dex "1"；cannot_sell_all 字段缺失、transfer_tax ""（空串=未获取）。
- four.meme 已毕业代币 0x793d2051dd1fa3399ae07e949e72cd0814bb4444（量子猫，T17 样本）：http 200 code 1；cannot_sell_all "0"、is_mintable "0"、owner_address=TokenManager2、owner_percent "0.406112"；honeypot_with_same_creator/trust_list 缺失。
- 字段语义（真实返回 + GoPlus 文档口径 https://docs.gopluslabs.io/reference/response-details ）：布尔类为字符串 "1"=是/"0"=否，缺失或 ""=无法获取（记 null，绝不当安全）；buy_tax/sell_tax/transfer_tax 为小数比例（0.05=5%）；is_honeypot=疑似无法卖出，cannot_sell_all=不能一次卖完全部，cannot_buy=不能买入，is_mintable=可增发，owner_change_balance=owner 可改余额，selfdestruct=可自毁，transfer_pausable=可暂停转账，is_blacklisted/is_whitelisted=黑/白名单机制，is_proxy=代理合约，hidden_owner=隐藏 owner，trading_cooldown=交易冷却，personal_slippage_modifiable=可对个人改税，slippage_modifiable=可改交易税，can_take_back_ownership=可收回所有权，anti_whale_modifiable/is_anti_whale=反巨鲸限制，external_call=外部调用，honeypot_with_same_creator=同创建者有蜜罐史，is_open_source=源码开源，is_in_dex=已上 DEX，trust_list=GoPlus 信任名单。

## 映射表（复用 src/scoring.js classifyRisk，不另写口径）

- dangerFlags（任一命中→DANGEROUS）：is_honeypot、cannot_sell_all、cannot_buy、selfdestruct、owner_change_balance 为 "1"；buy_tax/sell_tax ≥0.5（50%）。
- warningFlags（→WARNING）：hidden_owner、is_mintable、transfer_pausable、is_blacklisted、is_whitelisted、is_proxy、trading_cooldown、personal_slippage_modifiable、slippage_modifiable、can_take_back_ownership、anti_whale_modifiable、is_anti_whale、external_call、honeypot_with_same_creator 为 "1"；税 >0.1 且 <0.5；is_open_source="0"。
- positiveIndicators：is_open_source="1"、is_in_dex="1"、trust_list="1"、is_honeypot="0"。
- 核心字段 is_honeypot/cannot_sell_all/is_mintable/owner_change_balance/buy_tax/sell_tax 任一缺失→evidenceCount=0，classifyRisk 只能给 DANGEROUS/WARNING/UNKNOWN，永不 SAFE_INDICATORS_FOUND。SAFE_INDICATORS_FOUND 仍须 positives≥3 且核心齐备（classifyRisk 既有规则）；该状态只表示本次检查发现正面指标且无风险指示，不等于安全。
- flags 保存全部映射布尔/null + 税率数值/null + dangerFlags/warningFlags/positiveIndicators/missingFields/coreMissing；evidence 原样保存 {code,message,result}。
- 接口失败（非 200/业务 code≠1/无 result/超时）：记 UNKNOWN 且不写 risk_checks，不写假安全。
- 幂等：同 event 已有 checker='goplus' 行则跳过（duplicate），不重复插。限制：因此同一 event 不会因重跑刷新检测结果，后续如需定期复检须另定版本口径。
- 本轮未映射：持有人/owner 集中度（owner_percent 等）、LP 锁定、dex 流动性金额，只在 evidence 原样保存，不参与判定。

实施内容:
- src/goplus.js：mapGoPlusResult 纯映射、fetchGoPlus（地址校验/http/业务 code/no-result 错误归类）、runSecurityChecks（候选逐个检查、失败 UNKNOWN 不写、写入幂等）
- src/repository.js：listRecentContractEvents（memory+PostgREST，最近有 contract_address 的 bnb 事件）
- scripts/security-check.mjs：默认干跑（--address 显式或 USDT 样本标注，不写库）；--run 从最近事件取候选（--limit 默认 5）写 risk_checks，--run --address 须配 --event-id（schema check 要求 event_id/contract_id 非空，无则如实 BLOCKED）；无 Supabase env 如实 BLOCKED
- 写入字段：checker='goplus'、event_id=候选事件、contract_id=null（contracts 表未建行，不编造）、risk_status=classifyRisk 结果、flags/evidence 如上
修改文件: alpha-radar/src/goplus.js、src/repository.js、test/goplus.test.mjs、scripts/security-check.mjs、scripts/check.mjs、README.md、docs/22 回填、本报告；未改站点/launchpad/DDL，未碰私钥
测试用例: 危险命中（蜜罐/不能全卖/税 99%）、警告（可增发/代理/税 15%/未开源）、干净+正面指标、核心缺失判 UNKNOWN 且 null 记录、非 200/业务 code/无 result 不写假安全、写入幂等去重（本地 mock）+ 既有回归
实际执行命令: node --test alpha-radar/test/*.test.mjs；node alpha-radar/scripts/security-check.mjs；node alpha-radar/scripts/security-check.mjs --address=0x793d2051dd1fa3399ae07e949e72cd0814bb4444；node alpha-radar/scripts/check.mjs；check-before-push.sh
预期结果: 单测全绿；真实干跑两代币均真实解析出 riskStatus/flags；CHECK OK；守卫 EXIT:0
实际结果: tests 113 / pass 113 / fail 0（新增 6 + 既有 107）；真实干跑 USDT PASS：WARNING（is_mintable 命中，missing cannot_sell_all/transfer_tax 如实列出）；量子猫 PASS：SAFE_INDICATORS_FOUND（无 danger/warning，missing honeypot_with_same_creator/trust_list；仅表示本次未发现风险指示，不等于安全）。CHECK OK；守卫 EXIT:0
证据: 上述命令原始输出与真实响应字段（2026-12-27 本机实测，Node v24.22.1）
Git Commit: c5f946a
状态: PASS（主管真库联调 PASS、验收通过，2026-12-27）：云主机核对远端 c5f946a、单测 113/113，Windows 解压 c5f946a 从仓库根复跑 113/113；真库 run1 security-check.mjs --run --limit=5 status PASS、candidates 5 全部 written，新增 risk_checks id 2–6：event 57（量子猫 0x793d2051…4444）SAFE_INDICATORS_FOUND、danger/warning 均空、缺失 honeypot_with_same_creator/trust_list；event 56/55（量子猫）、event 54（Matchengine Raft）、event 53（量印）均 WARNING、warningFlags=[external_call]，缺失含 cannot_sell_all/buy_tax/sell_tax 等核心字段（未当安全）；所有行 checker=goplus、flags 含全字段与 missingFields、evidence 含 code/message/result。run2 同命令 5 条全部 duplicate、riskCheckId 仍 2–6、无新增，幂等通过。Supabase risk_checks 1→6（1 条既有 manual + 5 条 goplus），raw_items 50、events 49、projects 49 不变，events/projects risk 状态未被自动修改。

## 主管真库联调清单（已执行，结果见状态段）

前提：注入 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY，值不回聊天。

1. `node alpha-radar/scripts/security-check.mjs --run --limit=5` → 预期 status=PASS：最近 5 个有合约事件逐个 checked/written 或 duplicate，failed 项 riskStatus=UNKNOWN 且不写行。
2. 同命令再跑 → 预期已写事件全部 duplicate，risk_checks 不新增。
3. Supabase 实查：risk_checks 新增 checker='goplus' 行（event_id 对应、contract_id null、flags 含 null 缺失字段、evidence 含 code/message/result），events/projects 状态不变。
4. 若 GoPlus 限流/失败：回传 error 原文，该批记 UNKNOWN 不写行，不当安全。
