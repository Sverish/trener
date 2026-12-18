param(
  [ValidateRange(1, 65535)][int]$Port = 3000,
  [ValidatePattern('^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$')][string]$Subdomain = 'quick-hedgehog-5724',
  [string]$TunaPath = ''
)

$ErrorActionPreference = 'Continue'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $TunaPath) {
  $Candidates = @(
    (Join-Path $env:LOCALAPPDATA 'tuna\tuna.exe'),
    (Join-Path $env:USERPROFILE 'AppData\Local\Microsoft\WindowsApps\tuna.exe')
  )
  $TunaPath = $Candidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if (-not $TunaPath) {
    $Cmd = Get-Command tuna -ErrorAction SilentlyContinue
    if ($Cmd) { $TunaPath = $Cmd.Source }
  }
}
if (-not $TunaPath) { throw 'tuna.exe not found (install tuna-cli: winget install --id yuccastream.tuna)' }
$Mutex = New-Object System.Threading.Mutex($false, 'Local\TrenerPublicTunnel')
$MutexOwned = $false
try {
  $MutexOwned = $Mutex.WaitOne(0)
} catch [System.Threading.AbandonedMutexException] {
  $MutexOwned = $true
}
if (-not $MutexOwned) { exit 0 }

$LogDir = Join-Path $Root 'logs'
if (-not (Test-Path -LiteralPath $LogDir)) {
  New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}
$Log = Join-Path $LogDir 'tuna-tunnel.log'
$PublicUrl = "https://$Subdomain.a.tuna.free"
Set-Content -Path (Join-Path $LogDir 'public-url.txt') -Value $PublicUrl -Encoding ascii

while ($true) {
  Add-Content -LiteralPath $Log -Value "$(Get-Date -Format s) starting tuna tunnel $PublicUrl" -Encoding UTF8
  & cmd.exe /d /c "`"$TunaPath`" http $Port --subdomain=$Subdomain --inspect=false --no-colors >> `"$Log`" 2>&1"
  $Code = $LASTEXITCODE
  Add-Content -LiteralPath $Log -Value "$(Get-Date -Format s) tuna exited code=$Code; restarting in 3s" -Encoding UTF8
  Start-Sleep -Seconds 3
}
