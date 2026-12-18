param(
  [string]$TaskName = 'TrenerPublicTunnel',
  [string]$AppTaskName = 'TrenerApp',
  [int]$Port = 3000,
  [string]$Subdomain = 'trener-sereg-test',
  [string]$NodePath = ''
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $NodePath) {
  $NodePath = (Get-Command node -ErrorAction Stop).Source
}
$PowerShell = (Get-Command powershell.exe -ErrorAction Stop).Source
$AppScript = Join-Path $PSScriptRoot 'run-app-server.ps1'
$TunnelScript = Join-Path $PSScriptRoot 'run-localtunnel.ps1'

$Settings = New-ScheduledTaskSettingsSet `
  -RestartCount 5 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Days 0)
$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType S4U -RunLevel Limited
$Trigger = New-ScheduledTaskTrigger -AtStartup

$AppArgs = "-NoProfile -ExecutionPolicy Bypass -File `"$AppScript`" -NodePath `"$NodePath`""
$AppAction = New-ScheduledTaskAction -Execute $PowerShell -Argument $AppArgs -WorkingDirectory $Root
Register-ScheduledTask -TaskName $AppTaskName -Action $AppAction -Trigger $Trigger -Settings $Settings -Principal $Principal -Force | Out-Null

$TunnelArgs = "-NoProfile -ExecutionPolicy Bypass -File `"$TunnelScript`" -Port $Port -Subdomain `"$Subdomain`" -NodePath `"$NodePath`""
$TunnelAction = New-ScheduledTaskAction -Execute $PowerShell -Argument $TunnelArgs -WorkingDirectory $Root
Register-ScheduledTask -TaskName $TaskName -Action $TunnelAction -Trigger $Trigger -Settings $Settings -Principal $Principal -Force | Out-Null

Write-Output "Tasks '$AppTaskName' and '$TaskName' registered (AtStartup, S4U)."
Write-Output "Start now: Start-ScheduledTask -TaskName '$AppTaskName'; Start-ScheduledTask -TaskName '$TaskName'"
Write-Output "Public URL: https://$Subdomain.loca.lt (saved in logs\public-url.txt). Local tunnel reminder asks for the IP shown on the page once per 7 days."
