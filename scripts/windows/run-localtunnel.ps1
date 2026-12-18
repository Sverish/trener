param(
  [ValidateRange(1, 65535)][int]$Port = 3000,
  [string]$Subdomain = 'trener-sereg-test',
  [string]$NodePath = ''
)

$ErrorActionPreference = 'Continue'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $NodePath) {
  $NodePath = (Get-Command node -ErrorAction Stop).Source
}
$LogDir = Join-Path $Root 'logs'
if (-not (Test-Path -LiteralPath $LogDir)) {
  New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}
$Log = Join-Path $LogDir 'localtunnel.log'
$PublicUrl = "https://$Subdomain.loca.lt"
Set-Content -Path (Join-Path $LogDir 'public-url.txt') -Value $PublicUrl -Encoding ascii

$Candidates = @(
  (Join-Path (Split-Path -Parent $NodePath) 'node_modules\localtunnel\bin\lt.js'),
  'C:\Users\sereg\.local\nodejs\node_modules\localtunnel\bin\lt.js'
)
$LtScript = $Candidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $LtScript) { throw 'localtunnel package not found (npm install -g localtunnel)' }

while ($true) {
  Add-Content -LiteralPath $Log -Value "$(Get-Date -Format s) starting localtunnel $PublicUrl" -Encoding UTF8
  & $NodePath $LtScript --port $Port --subdomain $Subdomain *>> $Log
  Add-Content -LiteralPath $Log -Value "$(Get-Date -Format s) localtunnel exited code=$LASTEXITCODE; restarting in 2s" -Encoding UTF8
  Start-Sleep -Seconds 2
}
