param(
  [ValidateRange(1, 65535)][int]$Port = 3000,
  [string]$TaskName = 'TrenerServer',
  [string]$LogFile = '',
  [switch]$RestartOnFailure
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $LogFile) {
  $LogFile = Join-Path $Root 'logs\health.log'
} elseif (-not [System.IO.Path]::IsPathRooted($LogFile)) {
  $LogFile = Join-Path $Root $LogFile
}
$LogDir = Split-Path -Parent $LogFile
if ($LogDir -and -not (Test-Path -LiteralPath $LogDir)) {
  New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}
if (Test-Path -LiteralPath $LogFile) {
  $Size = (Get-Item -LiteralPath $LogFile).Length
  if ($Size -gt 1MB) {
    $Archived = "$LogFile.1"
    if (Test-Path -LiteralPath $Archived) { Remove-Item -LiteralPath $Archived -Force }
    Move-Item -LiteralPath $LogFile -Destination $Archived -Force
  }
}
function Write-HealthLog([string]$Message) {
  Add-Content -LiteralPath $LogFile -Value "$((Get-Date).ToString('s')) $Message" -Encoding UTF8
}

$Stamp = (Get-Date).ToString('s')
try {
  $Response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/v1/ready" -UseBasicParsing -TimeoutSec 5
  if ($Response.StatusCode -ne 200) { throw "HTTP $($Response.StatusCode)" }
  Write-HealthLog 'OK'
  exit 0
} catch {
  $Message = $_.Exception.Message
  Write-HealthLog "FAIL: $Message"
  if ($RestartOnFailure) {
    try {
      $Task = Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
      if ($Task.State -eq 'Running') {
        Stop-ScheduledTask -TaskName $TaskName -ErrorAction Stop
        $Deadline = (Get-Date).AddSeconds(10)
        do {
          Start-Sleep -Milliseconds 300
          $Task = Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
        } while ($Task.State -eq 'Running' -and (Get-Date) -lt $Deadline)
        if ($Task.State -eq 'Running') {
          Write-HealthLog "restart failed: task '$TaskName' is still Running after stop"
        } else {
          Start-ScheduledTask -TaskName $TaskName -ErrorAction Stop
          Write-HealthLog "restarted: $TaskName"
        }
      } else {
        Start-ScheduledTask -TaskName $TaskName -ErrorAction Stop
        Write-HealthLog "started: $TaskName"
      }
    } catch {
      Write-HealthLog "restart failed: $($_.Exception.Message)"
    }
  }
  exit 1
}
