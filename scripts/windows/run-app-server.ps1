param(
  [string]$NodePath = ''
)

$ErrorActionPreference = 'Continue'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $NodePath) {
  $NodePath = (Get-Command node -ErrorAction Stop).Source
}
$Mutex = New-Object System.Threading.Mutex($false, 'Local\TrenerAppServer')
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
$Log = Join-Path $LogDir 'server.log'
while ($true) {
  Add-Content -LiteralPath $Log -Value "$(Get-Date -Format s) starting server" -Encoding UTF8
  & $NodePath (Join-Path $Root 'server\server.js') *>> $Log
  Add-Content -LiteralPath $Log -Value "$(Get-Date -Format s) server exited code=$LASTEXITCODE; restarting in 3s" -Encoding UTF8
  Start-Sleep -Seconds 3
}
