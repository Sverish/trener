param(
  [Parameter(Mandatory = $true)][string]$BackupDir,
  [ValidateRange(1, 10000)][int]$Keep = 14,
  [string]$TaskName = 'TrenerBackup',
  [ValidatePattern('^\d{2}:\d{2}$')][string]$At = '03:00',
  [string]$NodePath = ''
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $NodePath) {
  $NodePath = (Get-Command node -ErrorAction Stop).Source
}
$BackupScript = Join-Path $PSScriptRoot 'run-backup.ps1'
$PowerShell = (Get-Command powershell.exe -ErrorAction Stop).Source

if (-not (Test-Path -LiteralPath $BackupDir)) {
  New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
}
$BackupDir = (Resolve-Path -LiteralPath $BackupDir).Path
if ($BackupDir -match '(?i)OneDrive') {
  Write-Warning "BackupDir is inside OneDrive: $BackupDir. Prefer an external/separate disk."
}
if ($At -notmatch '^([01]\d|2[0-3]):[0-5]\d$') { throw 'At must be HH:MM (00:00..23:59)' }
$AtTime = [datetime]::ParseExact($At, 'HH:mm', [System.Globalization.CultureInfo]::InvariantCulture)

$Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$BackupScript`" -BackupDir `"$BackupDir`" -Keep $Keep -NodePath `"$NodePath`""
$Action = New-ScheduledTaskAction -Execute $PowerShell -Argument $Arguments -WorkingDirectory $Root
$Trigger = New-ScheduledTaskTrigger -Daily -At $AtTime
$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType S4U -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Principal $Principal -Force | Out-Null
Write-Output "Task '$TaskName' registered: daily at $At -> $BackupDir (keep $Keep, node: $NodePath)."
Write-Output "Run now: Start-ScheduledTask -TaskName '$TaskName' ; check: Get-Content '$BackupDir\backup.log'"
