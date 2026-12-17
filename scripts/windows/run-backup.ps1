param(
  [Parameter(Mandatory = $true)][string]$BackupDir,
  [ValidateRange(1, 10000)][int]$Keep = 14,
  [string]$LogFile = '',
  [string]$NodePath = ''
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $NodePath) {
  $NodePath = (Get-Command node -ErrorAction Stop).Source
}
if (-not (Test-Path -LiteralPath $BackupDir)) {
  New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
}
$BackupDir = (Resolve-Path -LiteralPath $BackupDir).Path
if (-not $LogFile) { $LogFile = Join-Path $BackupDir 'backup.log' }

function Write-BackupLog([string]$Message) {
  Add-Content -LiteralPath $LogFile -Value $Message -Encoding UTF8
}

if ($BackupDir -match '(?i)OneDrive') {
  Write-Warning "BackupDir is inside OneDrive: $BackupDir. Use an external/separate disk instead."
  Write-BackupLog "WARNING: BackupDir is inside OneDrive: $BackupDir"
}
if ($Root -match '(?i)OneDrive') {
  Write-Warning "Project directory is inside OneDrive: $Root"
  Write-BackupLog "WARNING: project directory is inside OneDrive: $Root"
}

$Stamp = (Get-Date).ToString('yyyy-MM-dd-HH-mm-ss')
$Dest = Join-Path $BackupDir "trener-$Stamp.sqlite"
$Script = Join-Path $Root 'scripts\backup-db.js'

# В Windows PowerShell 5.1 stderr нативного процесса при ErrorActionPreference=Stop
# превращается в исключение при 2>&1; поэтому на время вызова переключаем режим.
$PrevPreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$Output = & $NodePath $Script $Dest --keep $Keep 2>&1
$Code = $LASTEXITCODE
$ErrorActionPreference = $PrevPreference

Write-BackupLog "$(Get-Date -Format s) exit=$Code dest=$Dest"
if ($Output) {
  $Output | ForEach-Object {
    $Text = [string]$_
    Write-BackupLog $Text
    Write-Output $Text
  }
}
if ($Code -ne 0) {
  throw "Backup failed with exit code $Code (see $LogFile)"
}
