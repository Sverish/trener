param(
  [string]$TaskName = 'TrenerServer',
  [string]$NodePath = ''
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $NodePath) {
  $NodePath = (Get-Command node -ErrorAction Stop).Source
}
$EnvFile = Join-Path $Root '.env'
if (-not (Test-Path -LiteralPath $EnvFile)) {
  throw "Create $EnvFile first (production template: docs/runbook-laptop.md)"
}

# Проверяем ключевые production-инварианты до регистрации автозапуска.
$EnvLines = @{}
Get-Content -LiteralPath $EnvFile -Encoding UTF8 | ForEach-Object {
  $Line = $_.Trim()
  if ($Line -and -not $Line.StartsWith('#') -and $Line -match '^([A-Z0-9_]+)=(.*)$') {
    $EnvLines[$Matches[1]] = $Matches[2].Trim()
  }
}
$KeyOk = $false
$Key = $EnvLines['PRIVATE_DATA_KEY']
if ($Key -and $Key -match '^[A-Za-z0-9+/]{43}=$') {
  try {
    $KeyBytes = [Convert]::FromBase64String($Key)
    if ($KeyBytes.Length -eq 32 -and [Convert]::ToBase64String($KeyBytes) -eq $Key) { $KeyOk = $true }
  } catch { $KeyOk = $false }
}
$Problems = @()
if ($EnvLines['NODE_ENV'] -ne 'production') { $Problems += 'NODE_ENV=production' }
if ($EnvLines['COOKIE_SECURE'] -ne 'true') { $Problems += 'COOKIE_SECURE=true' }
if ($EnvLines['HOST'] -ne '127.0.0.1') { $Problems += 'HOST=127.0.0.1' }
if (-not $EnvLines['PUBLIC_ORIGIN'] -or $EnvLines['PUBLIC_ORIGIN'] -notmatch '^https://') { $Problems += 'PUBLIC_ORIGIN=https://...' }
if (-not $KeyOk) { $Problems += 'PRIVATE_DATA_KEY (canonical base64 of 32 bytes)' }
if (-not $EnvLines['TRUST_PROXY'] -or $EnvLines['TRUST_PROXY'] -eq '0') { $Problems += 'TRUST_PROXY (loopback/CIDR of your proxy or tunnel)' }
if ($EnvLines['LEGACY_API'] -eq '1') { $Problems += 'LEGACY_API=0 (legacy is forbidden in production)' }
if ($Problems.Count -gt 0) {
  throw "Refusing to register autostart: fix .env before production run: $($Problems -join '; ')"
}

$RunScript = Join-Path $PSScriptRoot 'run-server.ps1'
$PowerShell = (Get-Command powershell.exe -ErrorAction Stop).Source
$Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$RunScript`" -NodePath `"$NodePath`""
$Action = New-ScheduledTaskAction -Execute $PowerShell -Argument $Arguments -WorkingDirectory $Root
$Trigger = New-ScheduledTaskTrigger -AtStartup
$Settings = New-ScheduledTaskSettingsSet `
  -RestartCount 5 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Days 0)
$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType S4U -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Principal $Principal -Force | Out-Null
Write-Output "Task '$TaskName' registered (AtStartup, S4U, logs: logs\server.log). Start now: Start-ScheduledTask -TaskName '$TaskName'"
Write-Output "Run as Administrator if task registration is denied."
