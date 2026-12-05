# Registers Lilin's nightly janitor (tools/janitor.mjs) with Task Scheduler.
# Run from an elevated PowerShell:
#   powershell -ExecutionPolicy Bypass -File scripts\windows\install-janitor-task.ps1              # daily at 05:00
#   powershell -ExecutionPolicy Bypass -File scripts\windows\install-janitor-task.ps1 -At 04:00
#   powershell -ExecutionPolicy Bypass -File scripts\windows\install-janitor-task.ps1 -Status
#   powershell -ExecutionPolicy Bypass -File scripts\windows\install-janitor-task.ps1 -Uninstall
#
# The task "Lilin janitor" runs as your account with normal rights, whether or not you're signed in, without
# storing your password (S4U). That means no access to network shares: keep MEDIA_DIR and
# JANITOR_QUARANTINE_DIR on local drives, or register the task by hand with your password.
# It runs at Task Scheduler's low priority (low I/O priority too), so streams and downloads come first.
# Output goes to logs\janitor.log; each night's report also to <CACHE_DIR>\janitor\reports.
param(
  [string]$At = '05:00',
  [switch]$Status,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$dir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$name = 'Lilin janitor'

if ($Status) {
  $t = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  if (-not $t) { Write-Host "$name is not registered."; exit 0 }
  $info = Get-ScheduledTaskInfo -TaskName $name
  Write-Host ("{0}: {1}, last run {2} (result {3}), next {4}" -f $name, $t.State, $info.LastRunTime, $info.LastTaskResult, $info.NextRunTime)
  exit 0
}
if ($Uninstall) {
  if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $name -Confirm:$false; Write-Host "Removed $name." }
  exit 0
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node -and (Test-Path "$env:ProgramFiles\nodejs\node.exe")) { $node = "$env:ProgramFiles\nodejs\node.exe" }
if (-not $node) { throw 'node.exe not found. Install Node.js 22.16 or newer.' }
New-Item -ItemType Directory -Force -Path (Join-Path $dir 'logs') | Out-Null

$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -WorkingDirectory $dir `
  -Argument ('/c ""' + $node + '" tools\janitor.mjs >> logs\janitor.log 2>&1"')
$trigger = New-ScheduledTaskTrigger -Daily -At $At
# StartWhenAvailable: a night the PC was off runs when it's back. Two hours is plenty (the sweep stops itself after
# JANITOR_SWEEP_MINUTES); a run still going then is ended.
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 2) -StartWhenAvailable `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType S4U -RunLevel Limited
Register-ScheduledTask -TaskName $name -Description 'Lilin nightly janitor: Cloudflare seats, quarantine folder, broken videos, subtitle doctor (tools/janitor.mjs)' `
  -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Write-Host "Registered $name (daily at $At). Try it first: node tools\janitor.mjs --dry-run" -ForegroundColor Green
