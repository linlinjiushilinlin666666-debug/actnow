# T28 官网/API 快照 diff 通用引擎（docs/24 缺口3 前半）

- 日期: 2026-12-27
- 状态: PASS（引擎+CLI dry-run+单测；官方清单未核验前不接生产）。暂停等验收。
- Git Commit: 39f0e0c（主管已核对，T28 验收通过）

## 引擎设计

- src/snapshot-diff.js：makeSnapshot(kind, content) / diffSnapshots(prev,
  next) / fetchSnapshot(url)；scripts/snapshot-diff.mjs 默认 dry-run
  只验证，不写库不碰生产；无任何未核验 URL 写死为官方清单，
  调用方显式传 --url 或 --prev-file/--next-file。
- HTML 规范化：去 script/style/nav/footer/header/noscript/svg/iframe/
  注释，块级标签切段落，实体解码，空白折叠；噪声规则可配置
  （noisePatterns），默认滤动态时间戳（ISO/epoch）、csrf/nonce/token/
  session 值、views/visitors/online/likes/followers 计数。
- JSON 规范化：键递归排序；易变字段可配置忽略（volatileKeys），默认
  timestamp/time/updated_at/created_at/server_time/nonce/request_id/
  trace_id 等；段落单位=顶层键（或数组下标）行。
- 快照：规范化段落 join 后 sha256，附每段 hash。
- diff：新增/删除段落集合；同 key 前缀（JSON "key: ..."）的删+增
  合并为 modified；minChangeChars 最小变更阈值过滤琐碎编辑（阈值过滤不算 truncated）；
  maxChanges 对 added/removed/modified 合计封顶，固定优先级
  modified→added→removed 统一截断，输出总数 ≤ maxChanges；
  truncated 仅表示因上限实际丢掉了条目；无变化零新增
  （status=unchanged）；全被阈值滤掉标 below_threshold 不冒充 unchanged。
- 失败口径：非 200/空内容/结构异常（html_bad_shape/json_bad_shape/
  empty_*）一律 BLOCKED，绝不当成无变化；fetch 异常 BLOCKED 带类别。

## 验收口径（本轮已测）

- HTML 噪声变化（脚本/导航/页脚/时间戳/计数）零变化；真实正文变更
  命中段落；JSON 键序无关、易变字段过滤、modified 合并；
  阈值/上限/truncated；坏响应 503/空 body/畸形 BLOCKED；
  CLI 无参数 exit2+usage、坏 kind exit2。

## 官方目标准入标准（候选待主管核验，不猜归属）

接入生产前每个目标须逐项核验并记录：1) 归属证据（官方域名/官方
账号/官方文档互链，至少两处独立佐证）；2) 页面/API 类型与稳定
段落结构（噪声规则实测：连续两次抓取零变化或仅噪声）；3) 抓取
频率与 robots/条款合规；4) 变更语义（哪些段落变化值得入队，
阈值与上限按目标定）；5) 失败口径（BLOCKED 告警路径）。
候选类别（仅类别，非清单）：交易所官方活动/公告页、Launchpad
官方项目页、项目官网 docs/changelog、官方 API 状态/版本端点。
具体 URL 清单待主管逐项核验后固定，本引擎不预置任何目标。

## 后续（未做）

- 快照持久化（表/DDL 需批准）、定时抓取编排、变更入队
  raw_items→evaluate 串联、官方清单核验接入。
