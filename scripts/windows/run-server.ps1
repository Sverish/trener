param(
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
$LogFile = Join-Path $LogDir 'server.log'
if (Test-Path -LiteralPath $LogFile) {
  $Size = (Get-Item -LiteralPath $LogFile).Length
  if ($Size -gt 5MB) {
    $Archived = Join-Path $LogDir 'server.log.1'
    if (Test-Path -LiteralPath $Archived) { Remove-Item -LiteralPath $Archived -Force }
    Move-Item -LiteralPath $LogFile -Destination $Archived -Force
  }
}
Set-Location -LiteralPath $Root
& $NodePath (Join-Path $Root 'server\server.js') *>> $LogFile
exit $LASTEXITCODE
