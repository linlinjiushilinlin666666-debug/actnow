# T24 GitHub 官方仓库 Release Atom 监控（docs/24 缺口2）

- 日期: 2026-12-27
- 状态: PASS（解析+缓存/304+降级单测+真实干跑通过；真库 --run 待主管）。暂停等验收。
- Git Commit: 965c7de（主管已核对，T24 验收通过）

## 固定清单（主管实测，禁止自行增删/猜测）

- bnb-chain/bsc：2026-12-27 实测 200，最新 v1.8.3，updated 2026-12-17T12:29:58Z
- bnb-chain/opbnb：200，最新 v0.5.6，updated 2026-10-08T02:39:59Z
- VenusProtocol/venus-protocol：200，最新 v10.4.2，updated 2026-11-12T06:26:23Z
- pancakeswap/pancake-frontend 实测 404，不纳入。
- feed: https://github.com/<owner>/<repo>/releases.atom；不接 GITHUB_TOKEN、不加依赖。

## 实现（src/sources.js）

- GITHUB_REPOS 固定清单；SOURCE_DEFS 新增
  {id:"github", sourceName:"github-releases", component:"collector-github-releases"}。
- parseGitHubReleasesAtom(xml, repo, {now,maxAgeMs=14d,limit})：
  校验 Atom feed 根与 entry 结构，畸形/非 feed/无 entry 抛 github_bad_shape
  （不能 ok-empty）；只保留新鲜窗口内 release 防历史回灌；entry id 作
  externalId 去重；link 仅保留 github.com 且 path 属该 owner/repo/releases，
  否则丢弃；缺失留 null。产出 sourceType=github、sourceGrade=A、
  sourceName=github-releases、title 原样（如 v1.8.3）、eventType 经
  classifyEventType 为 other、payload 记 owner/repo/tag/updated/url/entryId。
- fetchSource github 分支逐仓拉 feed：可选 cache Map 按 URL 存
  etag/lastModified，带 If-None-Match/If-Modified-Since；304 视为 ok 未变更；
  全仓失败 blocked、部分失败 degraded 带每仓 error、窗口无新版本 ok kept=0；
  返回 repos 明细（每仓 status/http/etag/fetched/kept/error）。
- collectSources 透传 cache 并在结果带 repos 明细；只采集入库，
  不 evaluate/notify（与既有源一致）。

## 测试

- 新增 test/github-releases.test.mjs 6 条：固定清单与 source def；
  真实形状 fixture 字段映射；entry id 去重+过期过滤+非 github/非本仓链接丢弃；
  畸形/空 feed 抛 github_bad_shape；304 不 blocked 且缓存头发出；
  单仓 500 degraded、全仓失败 blocked、窗口空 kept=0 非失败。
- 全量单测与 CHECK 结果见回报。

## 真实干跑（2026-12-27 云主机 collect-sources --source=github，内存库）

- 三仓均 HTTP 200 可达，各 fetched 10（共 30）。
- bsc kept 1：v1.8.3（2026-12-17T12:29:58Z，窗口内）；opbnb kept 0、
  venus-protocol kept 0（feed 可达但窗口内无新版本，如实 ok 非失败）。
- 首跑 created 1；脚本第二轮 duplicate_raw 1、created 0。
- health 2 行、cursor github-releases 已写（内存）；真库 --run 待主管。

## 真库实测（2026-12-27 主管执行，T24 验收通过）

- 云主机 Node 22/24 均 136/136 pass；dry-run 三仓 HTTP 200、fetched 30、
  kept 1（bsc v1.8.3），二次全 duplicate_raw。
- Windows 本机到 GitHub 超时，真库写入用云主机真实解析出的 v1.8.3 item
  在 Windows 走真 PostgREST：raw_items 50→51、events 49→50、
  projects 49→50（event id 58 created），二次 duplicate_raw；
  health id39 collector-github-releases ok；cursor github-releases 已写。
