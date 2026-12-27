# T36 GoPlus 集中度阈值映射（缺口12 后半）

- 日期: 2026-12-27
- 状态: PASS（主管验收通过 b8f457f，真库批次复检已实跑）。
- Git Commit: 待下一任务回填（本轮提交号见回报）

## 真样本观察（10 个，2026-12-27）

USDT/WBNB/CAKE + 7 个 four.meme 新币（主管实测汇总，docs/29
为前 4 样本明细）：lp_holder_count 全缺失、lp_holders 全空；
holder_count 在 USDT/新币为 0 不可靠；量子猫 owner 零地址而
owner_percent 曾为 0.406112、另有新币零地址 + owner_percent=100；
CAKE 94.09% 在 is_locked=1 烧币地址；WBNB top10 约 35.6%；
USDT owner 非零但占比 0；trust_list 仅主流币有值。

## 陷阱与规则

- 零地址陷阱：owner/creator 为零地址/缺失/非法时
  applicable=false、percent=null（原始值留 rawOwnerPercent/
  rawCreatorPercent 审计），绝不据此报警。
- 烧币地址陷阱：top10 只从 holders 数组算，排除 is_locked
  条目后取前 10 percent 求和；holders 空/缺失=null，
  绝不拿 holder_count 推算。
- lpLockedPercent：有 lp_holders 时按 is_locked 汇总，
  缺失/空=null。
- 阈值严格大于、缺失不触发、只进 warningFlags：
  ownerPercent>0.10 owner_holds_gt_10pct；
  creatorPercent>0.10 creator_holds_gt_10pct；
  top10UnlockedPercent>0.80 top10_unlocked_gt_80pct。
- flags.concentration 与 entry.concentration 同步下发；
  原 22 bool + 3 tax 字段语义不变；无集中度证据时
  riskStatus 保持原结果。

## 测试与真实 dry-run（2026-12-27）

- 新增 6 条：clean 无集中度字段仍 SAFE_INDICATORS_FOUND；
  零地址+100/0.406112 不触发且 percent null；owner 0.15 /
  creator 0.11 WARNING；边界 0.10 不触发；null/缺失不触发；
  locked 烧币排除约 3.3% 不触发、未锁定 0.85 WARNING；
  holder_count=0+holders 空不触发；lp 空 null、lp 锁定汇总。
- 真实 dry-run 四地址（不写库）：USDT WARNING(is_mintable)，
  owner 非零占比 0、holders 本轮为空 top10 null；
  CAKE WARNING(is_mintable)，owner 0.117%、top10 unlocked
  3.26% 不报；量子猫 SAFE_INDICATORS_FOUND，owner 零地址
  percent null（raw 本轮已变 0）、creator 3.20% 不报、
  top10 null；WBNB UNKNOWN（核心字段缺失），owner 缺失
  percent null、top10 unlocked 34.59% 不报。
  四地址均无集中度 warning，符合预期。

## 主管真库批次复检（2026-12-27，写入审计）

batch=t36conc20261227，--run --limit=20，20 候选：8 written
（risk_checks id9-16，events 57,56,55,54,53,52,51,47），
12 failed 未写库（9 个 goplus no result：50,49,48,46,45,44,
43,42,41；3 个 rate limit 4029：40,14,13；重试一次后 47
写入、仍失败 12）。12 failed 未写入，不冒充全量。
warning 实测：event53（token_create 量印）top10=1.0 触发
top10_unlocked_gt_80pct；event47（liquidity V2 pair）
creator=1.0 触发 creator_holds_gt_10pct（候选污染，T39 已修
只查 token_create/migration）；event57 creator=0.032029
不触发，owner 零地址 percent=null。
