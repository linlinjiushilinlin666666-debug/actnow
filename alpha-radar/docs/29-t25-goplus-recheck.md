# T25 GoPlus 复检版本化（docs/24 缺口12 前半）+ 集中度证据采集

- 日期: 2026-12-27
- 状态: PASS（batchKey 复检+单测+真实干跑通过；真库复检待主管）。暂停等验收。
- Git Commit: b2c1aee（主管已核对，T25 验收通过）

## 主管定口径

- 显式批次复检（调用方传 batchKey，脚本 --batch=<key>），不自动定时。
- 幂等键：每 event+checker+batchKey 一次；不传 batchKey 完全保持旧行为
  （每 event+checker 只检一次，任意既有 goplus 行即 duplicate）。
- batchKey 存 flags.batchKey，不新增列、不改 DDL；合法格式
  ^[A-Za-z0-9_-]{1,40}$，非法函数抛 bad_batch_key、脚本 BLOCKED 退出。
- 不同 batch 重新 fetch 并追加新 risk_checks 行，旧行原样保留绝不覆盖。
- API 失败仍 UNKNOWN 不写；不动评分阈值。

## 实现

- src/goplus.js：runSecurityChecks 选项加 batchKey=null，返回带 batchKey，
  flags 合并 batchKey；导出 BATCH_KEY_RE。
- scripts/security-check.mjs：--batch=<key> 与 --run/--address/--event-id
  同用，dry-run 也带 batch；非法直接 BLOCKED。
- 测试新增 2 条：同 batch 二次 duplicate 仅 1 行；不同 batch 追加第 2 行
  且旧行 flags/evidence 逐字不变；无 batch 回归；非法 batchKey 拒绝；
  失败不写。初验全量 138/138 pass（Node 22/24 主管复跑一致）。
- 真实干跑：--batch=t25dry 查毕业样本 → PASS checked batchKey=t25dry
  SAFE_INDICATORS_FOUND（无异常≠安全），主管云主机复跑一致。
- 初验修复（0c90f64 后）：非法 batchKey 原输出 BLOCKED 但 exit(0) 会误导
  脚本/CI，改 exit(1)；新增 CLI 级测试 spawnSync 断言 status=1 且 stdout
  含 BLOCKED（不依赖 env）；修后全量 139/139 pass。

## 集中度证据采集（2026-12-27 云主机真实请求，只记观察值不拍阈值）

端点 GET https://api.gopluslabs.io/api/v1/token_security/56?contract_addresses=<addr>，
4 样本均 HTTP 200、code=1、message=OK。

| 字段 | USDT 0x55d398…7955 | WBNB 0xbb4CdB…095c | CAKE 0x0e09fa…ce82 | 量子猫 0x793d20…4444 |
|---|---|---|---|---|
| token_name/symbol | Tether USD/USDT | Wrapped BNB/WBNB | PancakeSwap Token/Cake | 量子猫/量子猫 |
| owner_address | 0xf68a4b64…ef62d | null（缺失） | 0x73feaa1e…e24e | 0x0000…0000（零地址） |
| owner_percent | 0.0 | 0 | 0.00117 | 0.406112 |
| creator_address | 0x970609ba…773af | 0x4e656459…645d | 0x0f9399fc…3373 | 0xb5359ceb…d6628 |
| creator_percent | 0.000001 | 0.000000 | 0.000000 | 0.032029 |
| holder_count | 0 | 9325886 | 1904454 | 0 |
| lp_holder_count | null（缺失） | null | null | null |
| lp_holders 数组 | 空 | 空 | 空 | 空 |
| LP 锁定比例 | null（无 lp_holders，不可算） | null | null | null |
| holders 数组长度 | 10 | 10 | 10 | 0 |
| dex 数组长度 | 0 | 0 | 0 | 6 |
| is_open_source | 1 | 1 | 1 | 1 |
| is_honeypot | 0 | 0 | 0 | 0 |
| trust_list | 1 | 1 | 1 | null（缺失） |
| is_in_dex | 1 | 1 | 1 | 1 |

观察（不拍阈值）：
- lp_holder_count 4 样本全缺失、lp_holders 全空，LP 锁定比例当前不可算，
  后续集中度映射不能依赖该字段，须另找来源或记 null。
- holder_count 对 USDT/量子猫返回 0（与 holders 数组 10/0 不一致），
  该字段可靠性存疑，映射前需再核语义。
- owner_percent 量子猫 0.406112 但 owner_address 为零地址；T19 当时
  owner_address 曾为 TokenManager2，字段随时间变化，复检版本化有实际意义。
- trust_list 仅主流币有值，新币缺失记 null 不当安全。

## 主管真库验证（2026-12-27，T25 验收通过）

- Windows 注入 env 跑 scripts/security-check.mjs --run，event 57
  地址 0x793d…4444：batch t25-20261227-a 首次 written id7
  （flags 31 键含 batchKey=t25-20261227-a），同批二次 duplicate id7；
  batch t25-20261227-b written id8（batchKey=t25-20261227-b）；
  无 batch 旧用法走 duplicate id2，旧行 id2 原样保留
  （30 键无 batchKey，checked_at 11:56:16 未变）。
- risk_checks 现 8 行（manual id1 + goplus id2-8）。
- 云主机 Node 22/24 均 139/139 pass；--batch='bad key' BLOCKED 且
  EXIT=1；dry-run t25dry PASS。

集中度阈值已于 T36 落地，规则与真样本预期见 docs/39-t36-goplus-concentration.md。
