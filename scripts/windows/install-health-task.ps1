param(
  [string]$TaskName = 'TrenerHealth',
  [string]$ServerTaskName = 'TrenerServer',
  [ValidateRange(1, 1440)][int]$IntervalMinutes = 5,
  [ValidateRange(1, 65535)][int]$Port = 3000
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$HealthScript = Join-Path $PSScriptRoot 'health-check.ps1'
$LogFile = Join-Path $Root 'logs\health.log'
$PowerShell = (Get-Command powershell.exe -ErrorAction Stop).Source

$Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$HealthScript`" -Port $Port -TaskName `"$ServerTaskName`" -LogFile `"$LogFile`" -RestartOnFailure"
$Action = New-ScheduledTaskAction -Execute $PowerShell -Argument $Arguments -WorkingDirectory $Root
$Trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes) -RepetitionDuration (New-TimeSpan -Days 3650)
$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType S4U -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Principal $Principal -Force | Out-Null
Write-Output "Task '$TaskName' registered: /api/v1/ready every $IntervalMinutes min (repetition 10 years), stop+start '$ServerTaskName' on failure, log: $LogFile"
