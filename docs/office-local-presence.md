# ActNow · 办公室本地在岗心跳（各家 Agent 真上线）

> 适用版本：`office.html` 资源 `?v=20270107h`（3D 透明立绘 Sprite + 在岗面板仅统计内部 Agent）· 文档日期 2027-01-02
> 脚本：`scripts/office/local-presence.ps1`、`scripts/office/install-local-presence.ps1`、回归测试 `scripts/office/presence-local-test.mjs`

## 1. 上线架构

```
本机真实进程/窗口检测（每次单次执行，无常驻进程）
        │  Doubao 进程              → doubao 在线
        │  WorkBuddy / WorkBuddy-app → workbuddy 在线
        │  Chrome 窗口标题或标签栏含 Muse → muse-1 + muse-2 在线
        │  检测不到的 Agent          → 不发心跳（不伪造在线）
        ▼
POST <BaseUrl>/api/office/action
Authorization: Bearer <AGENT_TASK_TOKEN>
{ "action":"heartbeat", "agentId":"...", "status":"idle", "currentTask":"<角色> · 在岗待命" }
        ▼
服务端写 office_agents.last_seen_at / status / current_task（单次超时 10s）
        ▼
GET /api/office/state 投影：last_seen_at 距服务器时间 ≤ 300 秒 = 在线；超过 300 秒未再心跳 = 自然离线
```

- **计划任务每 2 分钟运行一次**（小于 300 秒离线阈值，留出重试/抖动余量）；每次只发若干次 HTTP 心跳后退出，**不是常驻守护进程，也没有循环/轮询**。
- 关闭 Doubao / WorkBuddy 或 Chrome 标题与标签栏都不再含 Muse 后，检测不到即停止发送心跳，服务端约 **300 秒**后自动判定离线；不会保留假在线。
- 办公室右侧「Agent 在岗」只展示/统计 `kind !== "owner"` 的 **4 个内部 Agent**（doubao / workbuddy / muse-1 / muse-2），标题显示 `x / 4 在线`；人工负责人「你」（`kind=owner`）不计入在岗 Agent。
- 全员心跳到位时页面显示 `4 / 4 在线`，其中 `status=working` 显示「工作中」，`status=idle` 显示「在线」。

### 覆盖的 Agent 与检测规则

| Agent | 本机检测方式（PowerShell `Get-Process`） | 心跳 body |
| --- | --- | --- |
| `doubao` | 进程名匹配 `^doubao`（Doubao） | `action=heartbeat, agentId=doubao, status=idle, currentTask="项目总控 / 任务教练 · 在岗待命"` |
| `workbuddy` | 进程名匹配 `^workbuddy(-app)?$`（WorkBuddy / WorkBuddy-app） | `agentId=workbuddy, currentTask="系统与数据 / 收益测算 · 在岗待命"` |
| `muse-1` | `chrome` 进程存在，且窗口标题或标签栏任一标签含 `Muse`（UIA 检查后台标签，不区分大小写） | `agentId=muse-1, currentTask="执行员 / 取证 · 在岗待命"` |
| `muse-2` | 同上（Chrome 中打开 Muse 标签时同时上线 Muse-1 与 Muse-2） | `agentId=muse-2, currentTask="监控 / 质检 / 播报 · 在岗待命"` |

## 2. 手动运行（单次）

准备 token 文件（放在仓库外，例如 `%USERPROFILE%\.actnow\agent-token.txt`，每行 `KEY=VALUE`，不要提交到 git）：

```
AGENT_TASK_TOKEN=请替换为与 Cloudflare Pages 环境变量一致的内部 Agent token
```

```powershell
# 单次心跳（自动检测本机进程）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\office\local-presence.ps1 `
  -TokenFile "$env:USERPROFILE\.actnow\agent-token.txt" `
  -BaseUrl "https://actnow-cwi.pages.dev"

# 只预览不发送
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\office\local-presence.ps1 `
  -TokenFile "$env:USERPROFILE\.actnow\agent-token.txt" -DryRun

# 本机无对应进程时的测试（仅供测试，不要用于生产伪造在线）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\office\local-presence.ps1 `
  -TokenFile "$env:USERPROFILE\.actnow\agent-token.txt" -Simulate "doubao,workbuddy,muse-1,muse-2"
```

参数：`-BaseUrl`（默认 `https://actnow-cwi.pages.dev`）、`-TokenFile`（必填）、`-LogFile`（默认 `%LOCALAPPDATA%\ActNow\presence.log`）、`-Simulate`（逗号分隔，仅供测试）、`-DryRun`。
退出码：`0` = 全部成功或无任何 Agent 在线（正常跳过）；`1` = token 文件缺失/无 token，或至少一个心跳失败（其余 Agent 仍会继续处理）。

## 3. 安装 / 卸载 / 检查

安装脚本把 `local-presence.ps1` 复制到 `%LOCALAPPDATA%\ActNow\agent-presence\`，并注册**当前用户登录态**计划任务（`LogonType Interactive`，无需保存密码，隐藏窗口，不弹窗；重复间隔必须为 1–4 分钟，严格小于 300s 离线阈值），注册后会立即执行一次验证。

```powershell
# 预览装配计划（不复制文件、不注册任务、不发心跳）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\office\install-local-presence.ps1 `
  -TokenFile "$env:USERPROFILE\.actnow\agent-token.txt" -IntervalMinutes 2 -WhatIf

# 正式安装（由主管本机执行）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\office\install-local-presence.ps1 `
  -TokenFile "$env:USERPROFILE\.actnow\agent-token.txt" `
  -BaseUrl "https://actnow-cwi.pages.dev" -IntervalMinutes 2

# 卸载任务与安装目录副本
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\office\install-local-presence.ps1 -Uninstall

# 查看任务 / 日志
Get-ScheduledTask -TaskName "ActNow Agent Presence" | Format-List TaskName,State,Triggers,Actions
Get-Content "$env:LOCALAPPDATA\ActNow\presence.log" -Tail 30
```

任务名默认 `ActNow Agent Presence`，可用 `-TaskName` 自定义。`install-local-presence.ps1` 不打印 token；`-WhatIf` 仅输出 `WHATIF ...` 计划并退出 0。

> 本轮未在主管机器上真实注册计划任务；脚本已通过语法解析、`-WhatIf` 装配计划、参数校验与本地 mock 心跳自动化测试，由主管本机执行安装与线上验收。

## 4. 自动化测试

```bash
node scripts/office/presence-local-test.mjs
```

测试启动本地 mock HTTP 服务并真实调用两个 PowerShell 脚本（Windows PowerShell 5.1+），覆盖：
- 两个 `.ps1` 通过 PowerShell `Parser::ParseFile` 语法解析；
- `-Simulate doubao,workbuddy,muse-1,muse-2` → 恰好 4 次 `heartbeat`，`Authorization: Bearer <token>`、`status=idle`、`currentTask="<角色> · 在岗待命"` 正确；日志 4 条成功且不含 token；
- 只模拟 `doubao,workbuddy` → 只发 2 次，缺失 Agent 不发；
- 无有效 Agent（`none`）→ 0 请求、退出码 0、日志记录跳过；
- 坏 token（401）→ 4 个 Agent 仍全部尝试、退出码 1、4 条 FAILED 日志、日志/输出无 token；
- 单个 Agent 返回 500 → 其余 3 个继续成功、退出码 1；
- `-DryRun` → 0 请求、退出码 0、日志记录 4 条 dry-run；
- TokenFile 缺少 `AGENT_TASK_TOKEN=` → 退出 1、0 请求；
- `install-local-presence.ps1 -WhatIf` 与 `-IntervalMinutes 5` 拒绝（无副作用、无请求）。

## 5. 限制与诚实边界

- **PC 关机 / 锁屏 / 未登录 / 用户会话注销**：当前用户登录态计划任务不会运行（不存密码，无法在无人登录时执行），超过 300 秒后线上诚实显示离线；不伪造在线。
- **进程检测是启发式**：只有本机真实存在对应进程或 Chrome 中确实开着 Muse 标签时才心跳；应用改名、Chrome 没有 Muse 标签、或跑在另一台机器上都不会在线。如需扩展可在 `local-presence.ps1` 的检测函数增补规则。
- **`-Simulate` 仅供测试**：生产计划任务不传该参数；测试使用 mock 服务，不向生产发送假心跳。
- **时钟与网络**：服务端以服务器时间判断 300s 阈值；本机离线/网络失败时脚本退出 1 并写日志，下一周期（2 分钟）自动重试。
- **计划任务不保存密码**：使用当前用户交互式登录态；切换用户/未登录不会运行。安装需当前用户权限，无需管理员（如需跨用户或开机运行需另行配置）。
- **脚本签名**：仓库脚本未代码签名，执行需 `-ExecutionPolicy Bypass`（或用户自行放行）；仅从本仓库获取，不要运行来源不明的改版。

## 6. 安全注意

- `AGENT_TASK_TOKEN` 只放在仓库外的 token 文件与 Cloudflare Pages 环境变量中；**绝不入库、不写死、不打印、不写日志**。脚本日志只记录 agentId/状态/错误码，不记录请求头或 token。
- token 文件建议放在用户目录并限制为本用户可读（NTFS ACL）；安装脚本只读该文件并把绝对路径传给计划任务，不复制 token、不把 token 拼进输出日志。
- 泄漏或怀疑泄漏时：立即在 Cloudflare Pages 更新 `AGENT_TASK_TOKEN` 并同步更新各 Agent 端与本机 token 文件，旧 token 立即失效。
- 心跳接口仍只接受内部 Agent token（`Authorization: Bearer <AGENT_TASK_TOKEN>`）；用户登录 token 不能代发心跳，普通接口仍按用户账号隔离。
- 若不希望本机运行，直接 `-Uninstall` 或删除计划任务即可，线上 300 秒后自然离线。
