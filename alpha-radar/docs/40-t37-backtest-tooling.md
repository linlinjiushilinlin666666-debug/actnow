# T37 回测校准前半（缺口11：纯回放工具 + 只读 CLI）

- 日期: 2026-12-27
- 状态: PASS（主管真库只读复跑通过，commit 1422ddc）。
- Git Commit: 待下一任务回填（本轮提交号见回报）

## Label schema

JSON 数组，每条 {eventId 正整数, outcome, source 非空字符串,
labeledAt 可解析 ISO 日期}。outcome ∈ official_confirmed /
launched / rug_or_zero / no_followup / unknown；正例 =
official_confirmed|launched；unknown 同样要来源与日期，
且不进 hitRate 分母。重复 eventId 后出现者记 invalid
(duplicate_event_id)，不静默覆盖。

## 回放口径

- 按 (eventId, scoreVersion) 取最新 scores 行
  （scored_at 最大、其次 id 最大）；孤儿分数计数 orphanScores。
- 按 scoreVersion × credibilityBand × valueBand 分组：
  credibility >=70 high / >=50 mid / <50 low / 缺 missing；
  value >=60 high / >=40 mid / <40 low / 缺 missing。
  分桶仅报告，不调评分阈值。
- 每组 nScored/nLabeled/nPositive/nNegative/nUnknown/
  nUnlabeled、hitRate、wilson95、outcomes 计数；
  conclusionAllowed = nLabeled>=30，否则 warning=
  insufficient_sample_no_conclusion。
- Wilson 95%（z=1.96）：p=k/n，分母 1+z²/n，中心
  (p+z²/2n)/分母，边距 z·sqrt((p(1-p)+z²/4n)/n)/分母，
  clamp 0..1；n<=0 或参数非法返回 null。
- 红线：n<30 只报观察、不下结论、不构成收益承诺；
  样本不足绝不据此调评分阈值或生产行为。

## CLI

- 默认 dry-run 内置 demo 小样本（demo:true 明确标注）。
- --labels=<json> 真实 label 文件，格式坏/无效条目 FAIL exit 1。
- --run 只读真库：GET events（limit 2000）+ scores
  （limit 5000），Accept-Profile alpha_radar；缺 env /
  非 2xx / 网络失败 BLOCKED exit 1；绝不打印 key、绝无写请求。

## 真库只读运行记录

- 本机 2026-12-27 实测 --run：BLOCKED exit 1，缺
  SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY（本机无真库 env，
  与既往任务一致），未读未写、未编造条数。
- 主管复跑（2026-12-27）：--run rc=0 PASS，totalEvents=50、
  totalScores=9、labels validCount=0 invalid=[]，versions v1
  nScored=9 nLabeled=0 nUnlabeled=9，groups v1 low/low
  nScored=5、v1 mid/low nScored=4，dataWarnings=
  [no_valid_labels]，conclusionAllowed=false。仅只读、
  无 labels、DDL 未建。

## 待批准 DDL 方向（仅提案，不建迁移不执行）

outcome_labels 表候选：id、event_id FK、outcome 枚举、
source、evidence_url、labeled_by、labeled_at、created_at；
(event_id) 唯一或多标注版本化二选一待主管定；RLS 仅
service_role；append-only 审计。批准前 labels 只走 JSON 文件。
