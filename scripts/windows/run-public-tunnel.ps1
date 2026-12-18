param(
  [ValidateRange(1, 65535)][int]$Port = 3000,
  [string]$NodePath = ''
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $NodePath) {
  $NodePath = (Get-Command node -ErrorAction Stop).Source
}
$Ssh = (Get-Command ssh.exe -ErrorAction SilentlyContinue).Source
if (-not $Ssh) { $Ssh = 'C:\Windows\System32\OpenSSH\ssh.exe' }
$LogDir = Join-Path $Root 'logs'
if (-not (Test-Path -LiteralPath $LogDir)) {
  New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}
$EnvFile = Join-Path $Root '.env'
$TunnelLog = Join-Path $LogDir 'tunnel-daemon.log'

function Write-TunnelLog([string]$Message) {
  Add-Content -LiteralPath $TunnelLog -Value "$((Get-Date).ToString('s')) $Message" -Encoding UTF8
}

function Set-PublicOrigin([string]$Url) {
  $Lines = [System.IO.File]::ReadAllLines($EnvFile)
  $Found = $false
  for ($i = 0; $i -lt $Lines.Length; $i++) {
    if ($Lines[$i] -match '^PUBLIC_ORIGIN=') {
      $Lines[$i] = "PUBLIC_ORIGIN=$Url"
      $Found = $true
    }
  }
  if (-not $Found) { $Lines += "PUBLIC_ORIGIN=$Url" }
  [System.IO.File]::WriteAllLines($EnvFile, $Lines, (New-Object System.Text.UTF8Encoding($false)))
}

function Start-AppServer {
  Get-CimInstance Win32_Process | Where-Object {
    $_.Name -like 'node*' -and $_.CommandLine -like '*server/server.js*'
  } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Milliseconds 500
  $SrvOut = Join-Path $LogDir 'server.log'
  $SrvErr = Join-Path $LogDir 'server-err.log'
  $Srv = Start-Process -FilePath $NodePath -ArgumentList 'server/server.js' -WorkingDirectory $Root -RedirectStandardOutput $SrvOut -RedirectStandardError $SrvErr -PassThru -WindowStyle Hidden
  $Ready = $false
  for ($i = 0; $i -lt 24; $i++) {
    Start-Sleep -Milliseconds 500
    if ($Srv.HasExited) { break }
    try {
      $Response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/v1/ready" -UseBasicParsing -TimeoutSec 3
      if ($Response.StatusCode -eq 200) { $Ready = $true; break }
    } catch {
      # still starting
    }
  }
  Write-TunnelLog "server pid=$($Srv.Id) ready=$Ready"
}

Write-TunnelLog "daemon started"
while ($true) {
  try {
    if (-not (Test-Path -LiteralPath $EnvFile)) { throw "Missing .env in $Root" }
    Get-CimInstance Win32_Process | Where-Object {
      $_.Name -eq 'ssh.exe' -and $_.CommandLine -like '*serveo.net*'
    } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

    $Out = Join-Path $LogDir 'tunnel-out.log'
    $Err = Join-Path $LogDir 'tunnel-err.log'
    Remove-Item $Out, $Err -ErrorAction SilentlyContinue
    $SshArgs = @(
      '-T',
      '-o', 'StrictHostKeyChecking=no',
      '-o', 'UserKnownHostsFile=NUL',
      '-o', 'ServerAliveInterval=30',
      '-o', 'ServerAliveCountMax=3',
      '-R', "80:127.0.0.1:$Port",
      'serveo.net'
    )
    $Tunnel = Start-Process -FilePath $Ssh -ArgumentList $SshArgs -RedirectStandardOutput $Out -RedirectStandardError $Err -PassThru -WindowStyle Hidden

    $Url = $null
    $Deadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $Deadline -and -not $Tunnel.HasExited) {
      Start-Sleep -Milliseconds 500
      $Text = ((Get-Content $Out, $Err -Raw -ErrorAction SilentlyContinue) -join "`n")
      $Match = [regex]::Match($Text, 'https://[a-zA-Z0-9.-]+\.serveousercontent\.com')
      if ($Match.Success) { $Url = $Match.Value; break }
    }
    if ($Url) {
      Set-PublicOrigin $Url
      Set-Content -Path (Join-Path $LogDir 'public-url.txt') -Value $Url -Encoding ascii
      Write-TunnelLog "PUBLIC_URL=$Url tunnelPid=$($Tunnel.Id)"
      Start-AppServer
    } else {
      Write-TunnelLog 'tunnel URL not found; reconnecting'
    }
    if (-not $Tunnel.HasExited) {
      Wait-Process -Id $Tunnel.Id -ErrorAction SilentlyContinue
    }
    Write-TunnelLog 'tunnel exited; reconnecting in 3s'
  } catch {
    Write-TunnelLog "ERROR: $($_.Exception.Message)"
  }
  Start-Sleep -Seconds 3
}
