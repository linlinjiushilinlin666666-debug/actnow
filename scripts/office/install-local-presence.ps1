[CmdletBinding(SupportsShouldProcess=$true)]
param(
  [string]$TokenFile = '',
  [string]$BaseUrl = 'https://actnow-cwi.pages.dev',
  [int]$IntervalMinutes = 2,
  [string]$TaskName = 'ActNow Agent Presence',
  [switch]$Uninstall
)

# 安装 / 卸载当前用户登录态计划任务（无需密码、隐藏窗口、不弹窗；重复周期必须 < 300s 离线阈值）
# 支持 -WhatIf 预览装配计划（不会复制文件 / 注册任务 / 运行）。不要在本机以外直接注册。
$ErrorActionPreference = 'Stop'
$ScriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$InstallDir = Join-Path $env:LOCALAPPDATA 'ActNow\agent-presence'
$TargetScript = Join-Path $InstallDir 'local-presence.ps1'
$LogFile = Join-Path $env:LOCALAPPDATA 'ActNow\presence.log'
$PsExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if (-not (Test-Path -LiteralPath $PsExe)) { $PsExe = 'powershell.exe' }

if ($Uninstall) {
  $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($existing) {
    if ($PSCmdlet.ShouldProcess($TaskName, 'Unregister scheduled task')) {
      Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    }
  } else {
    Write-Output ('Scheduled task not found: ' + $TaskName)
  }
  if (Test-Path -LiteralPath $InstallDir) {
    if ($PSCmdlet.ShouldProcess($InstallDir, 'Remove install directory')) {
      Remove-Item -LiteralPath $InstallDir -Recurse -Force
    }
  }
  Write-Output 'Uninstall complete'
  exit 0
}

if (-not $TokenFile) { throw '-TokenFile is required (path to file containing AGENT_TASK_TOKEN=...)' }
if (-not (Test-Path -LiteralPath $TokenFile)) { throw ('Token file not found: ' + $TokenFile) }
$TokenAbs = (Resolve-Path -LiteralPath $TokenFile).Path
$hasToken = $false
try {
  foreach ($line in @(Get-Content -LiteralPath $TokenAbs -ErrorAction Stop)) {
    if ($line -match '^\s*AGENT_TASK_TOKEN\s*=\s*\S+') { $hasToken = $true; break }
  }
} catch { }
if (-not $hasToken) { throw 'Token file does not contain AGENT_TASK_TOKEN=...' }
if ($IntervalMinutes -lt 1 -or $IntervalMinutes -ge 5) {
  throw ('IntervalMinutes must be 1..4 (must stay below 300s offline threshold), got ' + $IntervalMinutes)
}
$BaseUrl = $BaseUrl.Trim().TrimEnd('/')
$SourceScript = Join-Path $ScriptRoot 'local-presence.ps1'
if (-not (Test-Path -LiteralPath $SourceScript)) { throw ('local-presence.ps1 not found next to installer: ' + $SourceScript) }

Write-Output ('Plan: TaskName=' + $TaskName + ' IntervalMinutes=' + $IntervalMinutes + ' BaseUrl=' + $BaseUrl + ' TokenFile=' + $TokenAbs)
Write-Output ('InstallDir=' + $InstallDir + ' LogFile=' + $LogFile)

if ($WhatIfPreference) {
  Write-Output ('WHATIF copy ' + $SourceScript + ' -> ' + $TargetScript)
  Write-Output ('WHATIF register task ' + $TaskName + ' every ' + $IntervalMinutes + ' min (interactive logon, hidden window, no password)')
  Write-Output ('WHATIF initial run ' + $TargetScript + ' -BaseUrl ' + $BaseUrl)
  Write-Output 'WHATIF no changes made (no files copied, no task registered, no heartbeat sent)'
  exit 0
}

if ($PSCmdlet.ShouldProcess($TargetScript, 'Copy local-presence.ps1 into install directory')) {
  if (-not (Test-Path -LiteralPath $InstallDir)) { New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null }
  Copy-Item -LiteralPath $SourceScript -Destination $TargetScript -Force
}

$argLine = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $TargetScript + '" -BaseUrl "' + $BaseUrl + '" -TokenFile "' + $TokenAbs + '" -LogFile "' + $LogFile + '"'

if ($PSCmdlet.ShouldProcess($TaskName, 'Register current-user logon scheduled task every ' + $IntervalMinutes + ' minutes')) {
  $action = New-ScheduledTaskAction -Execute $PsExe -Argument $argLine -WorkingDirectory $InstallDir
  $trigger = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(1)) -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes) -RepetitionDuration (New-TimeSpan -Days 3650)
  $userName = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
  $principal = New-ScheduledTaskPrincipal -UserId $userName -LogonType Interactive -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet -Hidden -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
  Write-Output ('Registered scheduled task: ' + $TaskName + ' (current user, interactive logon, every ' + $IntervalMinutes + ' min)')
}

if ($PSCmdlet.ShouldProcess($TaskName, 'Run presence heartbeat once for verification')) {
  & $PsExe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $TargetScript -BaseUrl $BaseUrl -TokenFile $TokenAbs -LogFile $LogFile
  if ($LASTEXITCODE -ne 0) {
    Write-Warning ('Initial presence run exited ' + $LASTEXITCODE + '; see log: ' + $LogFile)
  } else {
    Write-Output ('Initial presence run finished; log: ' + $LogFile)
  }
}
exit 0
