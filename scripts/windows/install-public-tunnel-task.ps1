param(
  [string]$TaskName = 'TrenerPublicTunnel',
  [int]$Port = 3000,
  [string]$NodePath = ''
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $NodePath) {
  $NodePath = (Get-Command node -ErrorAction Stop).Source
}
$Script = Join-Path $PSScriptRoot 'run-public-tunnel.ps1'
$PowerShell = (Get-Command powershell.exe -ErrorAction Stop).Source
$Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$Script`" -Port $Port -NodePath `"$NodePath`""
$Action = New-ScheduledTaskAction -Execute $PowerShell -Argument $Arguments -WorkingDirectory $Root
$Trigger = New-ScheduledTaskTrigger -AtStartup
$Settings = New-ScheduledTaskSettingsSet `
  -RestartCount 5 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Days 0)
$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType S4U -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Principal $Principal -Force | Out-Null
Write-Output "Task '$TaskName' registered (AtStartup, S4U). Start: Start-ScheduledTask -TaskName '$TaskName'"
Write-Output "URL is saved to $Root\logs\public-url.txt and .env PUBLIC_ORIGIN."
