# 自媒体内容生产 · P5 流程模板（`media-v1`）

办公室「项目作战桌」可以直接把一个**可复用的流程模板**合并进项目步骤。模板定义只有一份：`functions/api/_office-templates.js`；后端 `/api/office/state` 返回模板摘要（`templates`），前端只读这份摘要与调用 `apply_template`，不在页面脚本里重复写步骤文案。

- 模板 id：`media-v1`
- 模板名：`自媒体内容生产 · P5`
- 步骤数：**8 步**（`m1..m8`，工程内唯一短 id）
- 适用：任何账号下的任何项目（不绑定黑马样例或具体账号）；也适用于一个原本没有步骤的项目。

---

## 1. 模板步骤表（做啥 / 交啥证据 / 风险）

每一步都带 `title / instruction / evidenceRequired / evidenceHint / prep / risks`，合并进 `stepsTrack` 时保持 `id / title / instruction / status:'pending' / evidenceRequired / evidenceUrl:'' / evidenceNote:'' / completedAt:null / verifiedBy:'' / assignee:'' / updatedAt:null` 兼容结构，并额外保留 `evidenceHint / prep / risks`（仅非空时）。

| # | id | 步骤 | 做啥（instruction） | 交啥证据（evidenceHint） | 需要准备（prep） | 易漏点 / 风险（risks） |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `m1` | 选题与热点核实 | 写清热点来源、发生时间、为什么现在做（受众 / 平台 / 时效窗口），定下唯一核心观点；写明目标平台与受众，并附 2 个可核查信源链接（官方公告 / 主流媒体 / 链上数据页）。 | 2 个可核查信源链接（http/https）+ 热点时间与选题理由（写在补充说明或链接文档里）。 | 2–3 条热点线索；目标平台与受众；信源收藏。 | 把旧闻当热点；信源不可核查或断章取义；忽略平台合规与素材版权。 |
| 2 | `m2` | 素材与事实核对 | 列出核心事实、数据与截图链接；每个数字必须写成「数值 + UTC 时间 + 来源」；事实与观点分开写，删掉无法核实的说法。 | 事实核对清单链接（每项含数值 + UTC 时间 + 来源）与关键截图链接。 | 官方公告、行情或链上数据页、原始截图；时间统一记为 UTC。 | 数据过期或口径不一致；把本地时间当成 UTC；把推测写成事实。 |
| 3 | `m3` | 脚本与分镜 | 写正文结构（开头 3 秒钩子 → 3–5 个信息点 → 结尾引导），列出分镜 / 画面清单（画面、字幕要点、素材来源、时长），标出预计总时长。 | 脚本与分镜文档链接（含钩子、正文结构、分镜清单与预计时长）。 | 选题结论；2–3 条同题材参考（只借鉴结构）；分镜表模板。 | 钩子与正文不符；分镜缺少素材来源；结尾没有明确引导。 |
| 4 | `m4` | 配音与字幕 | 完成配音（真人或 AI 配音注明音色与工具）与字幕稿；逐句校对数字、币种名、专有名词；记录成片时长，字幕与配音逐句对齐。 | 配音文件 / 音色说明、字幕稿链接与成片时长（秒）。 | 定稿脚本；配音工具或真人录音；字幕工具。 | 字幕错别字、数字或币种名读错；AI 配音未注明；时长超出平台限制。 |
| 5 | `m5` | 剪辑与包装 | 完成剪辑与包装并导出成片（竖屏 9:16，建议 1080×1920；或按目标平台要求），制作封面，检查字幕、音量、转场与素材版权；保存成片与工程位置。 | 成片链接 / 文件、封面截图与字幕检查结论（注明比例 9:16 或平台要求）。 | 剪辑软件；封面模板；无版权素材或授权记录；导出设置。 | 比例 / 分辨率不符；字幕遮挡关键信息；背景音乐或素材侵权。 |
| 6 | `m6` | 标题与封面定稿 | 定稿标题与封面文案（不标题党、不做收益承诺）；检查币种标签与免责声明：如发布到币安广场必须带 $BTC 币种标签（并按内容补相关币种），不臆造不存在的交易对；确认免责声明完整。 | 定稿标题 + 封面文案截图 + 标签 / 免责声明检查清单（含是否带 $BTC 币种标签）。 | 平台标题字数与标签规范；免责声明模板；封面定稿。 | 标题党或收益承诺；漏带 $BTC 币种标签或臆造交易对；漏写免责声明。 |
| 7 | `m7` | 发布与归档 | 按平台发布（或定时发布），记录发布链接、发布时间（带时区）、平台与所用账号；把成片、封面、脚本、字幕与素材归档到固定位置，确认链接可公开访问。 | 发布后的公开链接 + 发布时间（含时区）/ 平台 / 所用账号记录。 | 已登录的发布账号；发布时间表；归档目录 / 云盘。 | 发错账号或草稿外泄；发布时间未记时区；链接不可公开访问导致无法核验。 |
| 8 | `m8` | 数据复盘 | 记录发布后 24h / 72h 的播放量、互动（点赞 / 评论 / 转发 / 收藏）与涨粉数据（注明截图时间与来源后台）；写下一条内容要改的 1–3 件事。 | 24h 与 72h 创作者后台截图链接（播放 / 互动 / 涨粉）+ 下次改进清单。 | 创作者后台权限；固定复盘表（24h / 72h 两列）。 | 只看播放不看互动与涨粉；24h / 72h 口径不一致；复盘没有可执行改进。 |

> 说明：步骤里的「币安广场须带 $BTC 币种标签、不臆造交易对」是发布平台标签检查要求，不构成任何投资建议或收益承诺。

---

## 2. 接口：`POST /api/office/action` · `action:"apply_template"`

鉴权：**登录用户本人 Bearer**（Agent token 不能调用）。

请求：

```json
{
  "action": "apply_template",
  "projectId": "p-p5-media",
  "templateId": "media-v1",
  "mode": "append"
}
```

- `projectId`：必填，必须是当前登录用户自己的项目（读的是 `user_metadata.actnow_projects`，与办公室其它写入同一事实源）。
- `templateId`：目前只有 `media-v1`；未知模板 400 `unknown_template`。
- `mode`：可选，默认 `append`（只补缺失）；`replace_pending`（只刷新仍为纯待办的模板步骤文案）；其它值 400 `bad_mode`。

curl 示例：

```bash
curl -s -X POST "https://<站点>/api/office/action" \
  -H "content-type: application/json" \
  -H "authorization: Bearer <你的用户 access token>" \
  -d '{"action":"apply_template","projectId":"p-p5-media","templateId":"media-v1"}'
```

首次套用（空项目）响应示例：

```json
{
  "ok": true,
  "template": { "id": "media-v1", "name": "自媒体内容生产 · P5", "shortName": "P5 自媒体", "stepCount": 8 },
  "added": 8,
  "skipped": 0,
  "replaced": 0,
  "addedIds": ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8"],
  "skippedIds": [],
  "replacedIds": [],
  "noChange": false,
  "log": {
    "id": "pl…", "kind": "template", "actor": "owner", "actorName": "你",
    "text": "套用自媒体内容生产模板 P5，新增 8 步",
    "next": "第 1 步：选题与热点核实"
  },
  "project": { "id": "p-p5-media", "currentStepId": "m1", "stepsTrack": [ "…8 步…" ], "progressLogs": [ "…" ] },
  "actor": "owner"
}
```

重复套用（已有全部 8 步）响应要点：`noChange:true`、`added:0`、`skipped:8`、`replaced:0`、`addedIds:[]`、`skippedIds:["m1",…,"m8"]`、`log:null`；主记录逐字节不变（不写日志、不改 `updatedAt`）。

错误码：

| HTTP | code | 含义 |
| --- | --- | --- |
| 401 | `unauthorized` | 未登录或登录过期 |
| 400 | `project_required` | 缺少 `projectId` |
| 400 | `template_required` | 缺少 `templateId` |
| 400 | `unknown_template` | 未知模板（可用：`media-v1`） |
| 400 | `bad_mode` | `mode` 只支持 `append` / `replace_pending` |
| 404 | `project_not_found` | 项目不存在 / 非本人 / 尚未同步到云端 |

`GET /api/office/state` 同时返回 `templates: [{ id, name, shortName, description, stepCount }]`，供前端下拉与说明直接使用。

---

## 3. 幂等规则（只合并，不覆盖）

1. **只补缺失**：模板步骤按 `id` 与现有 `stepsTrack` 对比；已存在同 `id` 的步骤**不覆盖**——已完成的步骤、已有证据链接（`evidenceUrl` / `completedAt`）、已有进度日志全部保留。
2. **顺序追加**：缺失步骤按模板顺序 `m1..m8` 追加到 `stepsTrack` 末尾；不改变旧步骤的顺序与 id。
3. **不改已完成项目**：项目 `completed:true` 或已有完成步骤时，只补缺失；不会把 `completed` 重置为 `false`，也不会重置已完成步骤（新追加的 `m*` 会以 `pending` 出现，`currentStepId` 指向第一个未完成步骤）。
4. **`replace_pending`**：只刷新仍为「纯待办」的步骤（`status=pending` 且没有 `evidenceUrl` / `completedAt` / `assignee`）的 `title / instruction / evidenceRequired / evidenceHint / prep / risks`，不重置 `status`；已完成 / 有证据 / 有指派的步骤一律 `skippedIds`。
5. **有变更时**：`currentStepId` 指向第一个未完成步骤（追加到空项目时为 `m1`）；追加一条 `progressLogs`（`kind:"template"`，`actor:"owner"`，`text:"套用自媒体内容生产模板 P5，新增 N 步，保留 M 步…"`，`next:"第 X 步：…"`）；`updatedAt = Date.now()`。
6. **无变更时**（重复套用）：不写步骤、不写日志、不改 `updatedAt`，返回 `noChange:true` 与 `skippedIds`。
7. **不写坏主记录**：模板结构与字段先校验（`buildTemplateSteps` / `mergeTemplateSteps` 抛错时发生在任何写入之前），未知模板 / 非法 mode 在读取记录前就返回 400；只写当前用户自己的项目主记录（`user_metadata.actnow_projects`），不建第二事实源、不动其它项目。
8. 返回字段：`addedIds`（本次新增）、`skippedIds`（已存在并保留）、`replacedIds`（`replace_pending` 刷新的步骤）、`added / skipped / replaced` 数量、`currentStepId`（在 `project` 里）、`log`（无变更时为 `null`）。

---

## 4. 在办公室 / 豆包教练里怎么用

### 4.1 办公室作战桌

1. 打开办公室 → 项目队列点一个项目 → 进入「项目作战桌」；
2. 在「步骤进度」下方找到 **「套用流程模板」** 卡片：下拉选择 `自媒体内容生产 · P5（8 步）`，下方有简短说明（含 $BTC 标签与 9:16 竖屏提示）；
3. 点 **「套用 P5 自媒体模板」** → 出现内联确认框（说明已有步骤保留、缺失追加、已完成不重置）→ 点 **「确认套用」**；
4. 成功后顶部提示 **「已套用「自媒体内容生产 · P5」：新增 N 步，保留 M 步」**，步骤进度立即出现 8 步 `m1..m8`（待办），日志区出现「套用模板 · 套用自媒体内容生产模板 P5，新增 8 步」；再点一次会提示 **「没有新增步骤：…（保留 8 步，未改动已完成步骤与日志）」**；
5. 未同步到云端的本地项目不在办公室状态里：会提示「请先到项目记录页等待云同步完成或点「立即备份」，再回来套用模板」，不会假装成功；
6. 手机上（393px）下来框、按钮与确认框自动换行、不横向溢出，「确认套用」按钮位于最上层可点。

> 已存在 `stepsTrack` 的旧项目也能套用：旧步骤（如 `s1..s7`）保留，`m1..m8` 追加在后面。

### 4.2 豆包教练与步骤推进

- 套用后步骤与普通 `stepsTrack` 完全一致：教练面板的步骤条、进度、`当前第 X 步 / 共 N 步`、日志都会自动读取合并后的步骤；
- 对模板步骤，教练面板会展示该步专属的 **需要准备（prep）/ 易漏点·风险（risks）/ 需要交什么证据（evidenceHint）**；没有 `prep/risks` 的旧步骤仍沿用项目级 `missingSteps / caution`；
- 「我做完了」写回证据链接 → `verify_pending` →「核验通过」→ `done` 并把 `currentStepId` 推进到下一步（例如 `m1 → m2`）；「卡住了 / 让 Muse 代做」照常生成任务给执行 Agent；
- 豆包自由对话（气泡/教练抽屉里的对话区）会把模板步骤的 `evidenceHint / prep / risks` 作为白名单上下文的一部分交给模型，回复按固定结构引用当前第几步、证据要求与风险；不会改动 `stepsTrack` 或 `progressLogs`；
- 项目记录页（`index.html#projects`）归一化步骤时会保留 `evidenceHint / prep / risks`，整包同步不会丢字段。
