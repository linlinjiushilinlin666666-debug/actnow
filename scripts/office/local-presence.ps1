[CmdletBinding()]
param(
  [string]$BaseUrl = 'https://actnow-cwi.pages.dev',
  [Parameter(Mandatory=$true)][string]$TokenFile,
  [string]$LogFile = $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'ActNow\presence.log' } else { Join-Path $PSScriptRoot 'presence.log' }),
  [string[]]$Simulate = @(),
  [switch]$DryRun
)

# ActNow 本地在岗心跳客户端（单次执行，无常驻进程 / 无循环 / 不打印 token）
# 检测本机真实进程：Doubao→doubao；WorkBuddy-app/WorkBuddy→workbuddy；chrome 窗口标题或任一标签含 Muse→muse-1+muse-2（切换激活标签也不掉线）。
# 检测不到的 Agent 不发心跳（关闭后 300 秒由服务端自然判定离线，绝不假在线）。
$ErrorActionPreference = 'Stop'

function Write-PresenceLog {
  param([string]$Message)
  try {
    $dir = Split-Path -Parent $LogFile
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $line = '[' + (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '] ' + $Message
    Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8
  } catch { }
  Write-Output $Message
}

if (-not (Test-Path -LiteralPath $TokenFile)) {
  Write-PresenceLog ('ERROR token file not found: ' + $TokenFile)
  exit 1
}
$token = $null
try {
  foreach ($line in @(Get-Content -LiteralPath $TokenFile -ErrorAction Stop)) {
    if ($line -match '^\s*AGENT_TASK_TOKEN\s*=\s*(.*)$') {
      $v = $Matches[1].Trim()
      if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
        if ($v.Length -ge 2) { $v = $v.Substring(1, $v.Length - 2) }
      }
      if ($v) { $token = $v; break }
    }
  }
} catch { }
if (-not $token) {
  Write-PresenceLog 'ERROR AGENT_TASK_TOKEN=... missing in token file'
  exit 1
}

$AgentRoles = @{
  'doubao'    = '项目总控 / 任务教练'
  'workbuddy' = '系统与数据 / 收益测算'
  'muse-1'    = '执行员 / 取证'
  'muse-2'    = '监控 / 质检 / 播报'
}
$Order = @('doubao', 'workbuddy', 'muse-1', 'muse-2')

function Test-ChromeHasMuseTab {
  param($ChromeProcs)
  foreach ($p in $ChromeProcs) {
    if ($p.MainWindowTitle -and $p.MainWindowTitle -match '(?i)muse') { return $true }
  }
  try {
    Add-Type -AssemblyName UIAutomationClient -ErrorAction Stop
    Add-Type -AssemblyName UIAutomationTypes -ErrorAction Stop
    foreach ($p in $ChromeProcs) {
      if (-not $p.MainWindowHandle -or $p.MainWindowHandle -eq 0) { continue }
      try {
        $win = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
        if (-not $win) { continue }
        $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
        $tabs = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
        for ($i = 0; $i -lt $tabs.Count; $i++) {
          $name = $tabs.Item($i).Current.Name
          if ($name -and $name -match '(?i)muse') {
            # 即使 Chrome 当前激活的是 ActNow 办公室标签，后台仍开着 Muse 标签也算真实在岗
            return $true
          }
        }
      } catch { }
    }
  } catch { }
  return $false
}

function Get-OnlineAgents {
  $found = @()
  try {
    $procs = @(Get-Process -ErrorAction SilentlyContinue)
    $doubao = @($procs | Where-Object { $_.ProcessName -match '(?i)^doubao' })
    if ($doubao.Count -gt 0) { $found += 'doubao' }
    $wb = @($procs | Where-Object { $_.ProcessName -match '(?i)^workbuddy(-app)?$' })
    if ($wb.Count -gt 0) { $found += 'workbuddy' }
    $chromeProcs = @($procs | Where-Object { $_.ProcessName -match '(?i)^chrome$' })
    if ($chromeProcs.Count -gt 0 -and (Test-ChromeHasMuseTab $chromeProcs)) { $found += 'muse-1'; $found += 'muse-2' }
  } catch { }
  $out = @()
  foreach ($id in $Order) { if ($found -contains $id) { $out += $id } }
  return $out
}

$onlineAgents = @()
if ($PSBoundParameters.ContainsKey('Simulate')) {
  $sim = @()
  foreach ($s in $Simulate) {
    foreach ($part in ([string]$s -split ',')) {
      $p = $part.Trim().ToLowerInvariant()
      if ($AgentRoles.ContainsKey($p) -and -not ($sim -contains $p)) { $sim += $p }
    }
  }
  foreach ($id in $Order) { if ($sim -contains $id) { $onlineAgents += $id } }
} else {
  $onlineAgents = @(Get-OnlineAgents)
}

if ($onlineAgents.Count -eq 0) {
  Write-PresenceLog 'no online agents detected; skip heartbeat'
  exit 0
}

if ($DryRun) {
  foreach ($id in $onlineAgents) {
    Write-PresenceLog ('DRY-RUN would heartbeat agent=' + $id + ' task=' + $AgentRoles[$id] + ' · 在岗待命')
  }
  exit 0
}

$base = $BaseUrl.Trim().TrimEnd('/')
$url = $base + '/api/office/action'
$headers = @{ Authorization = 'Bearer ' + $token; Accept = 'application/json' }
$failed = 0
foreach ($id in $onlineAgents) {
  $role = $AgentRoles[$id]
  $task = $role + ' · 在岗待命'
  $payload = @{ action = 'heartbeat'; agentId = $id; status = 'idle'; currentTask = $task } | ConvertTo-Json -Compress
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
    $res = Invoke-RestMethod -Uri $url -Method Post -Headers $headers -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 10 -UseBasicParsing
    if ($res -and $res.ok -eq $true) {
      Write-PresenceLog ('heartbeat ok agent=' + $id + ' status=idle task=' + $task)
    } else {
      $failed++
      Write-PresenceLog ('heartbeat FAILED agent=' + $id + ' response_not_ok')
    }
  } catch {
    $failed++
    $code = 'ERR'
    try {
      if ($_.Exception -and $_.Exception.Response -and $_.Exception.Response.StatusCode) { $code = [string]([int]$_.Exception.Response.StatusCode) }
    } catch { }
    $msg = ''
    try { $msg = [string]$_.Exception.Message } catch { }
    if ($msg.Length -gt 160) { $msg = $msg.Substring(0, 160) }
    Write-PresenceLog ('heartbeat FAILED agent=' + $id + ' status=' + $code + ' error=' + $msg)
  }
}
if ($failed -gt 0) { exit 1 }
exit 0
