param(
  [ValidateRange(1, 65535)][int]$Port = 3000
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$EnvFile = Join-Path $Root '.env'
if (-not (Test-Path -LiteralPath $EnvFile)) {
  throw "Missing .env in $Root (create it from .env.production.example first)"
}
$LogDir = Join-Path $Root 'logs'
if (-not (Test-Path -LiteralPath $LogDir)) {
  New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}

$Ssh = (Get-Command ssh.exe -ErrorAction SilentlyContinue).Source
if (-not $Ssh) { $Ssh = 'C:\Windows\System32\OpenSSH\ssh.exe' }
$Node = (Get-Command node -ErrorAction Stop).Source

# Stop previous Serveo SSH tunnels (other ssh sessions are untouched).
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
  '-R', "80:127.0.0.1:$Port",
  'serveo.net'
)
$Tunnel = Start-Process -FilePath $Ssh -ArgumentList $SshArgs -RedirectStandardOutput $Out -RedirectStandardError $Err -PassThru -WindowStyle Hidden

$Url = $null
$Deadline = (Get-Date).AddSeconds(25)
while ((Get-Date) -lt $Deadline) {
  Start-Sleep -Milliseconds 500
  if ($Tunnel.HasExited) { break }
  $Text = ((Get-Content $Out, $Err -Raw -ErrorAction SilentlyContinue) -join "`n")
  $M = [regex]::Match($Text, 'https://[a-zA-Z0-9.-]+\.serveousercontent\.com')
  if ($M.Success) {
    $Url = $M.Value
    break
  }
}
if (-not $Url) {
  throw "Tunnel URL not found. See $Out and $Err"
}

# Update PUBLIC_ORIGIN in .env (all other lines preserved).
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
Set-Content -Path (Join-Path $LogDir 'public-url.txt') -Value $Url -Encoding ascii

# Restart the production server so it picks up the new PUBLIC_ORIGIN.
Get-CimInstance Win32_Process | Where-Object {
  $_.Name -like 'node*' -and $_.CommandLine -like '*server/server.js*'
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 500
$SrvOut = Join-Path $LogDir 'server.log'
$SrvErr = Join-Path $LogDir 'server-err.log'
$Srv = Start-Process -FilePath $Node -ArgumentList 'server/server.js' -WorkingDirectory $Root -RedirectStandardOutput $SrvOut -RedirectStandardError $SrvErr -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 2
try {
  $Response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/v1/ready" -UseBasicParsing -TimeoutSec 10
  if ($Response.StatusCode -ne 200) { throw "HTTP $($Response.StatusCode)" }
} catch {
  throw "Server did not start after URL update: $($_.Exception.Message)"
}

Write-Output "PUBLIC_URL=$Url"
Write-Output "Saved to logs\public-url.txt and .env (PUBLIC_ORIGIN). Tunnel PID=$($Tunnel.Id), server PID=$($Srv.Id)."
Write-Output "Friends: open the URL and click 'Continue to Site' once (Serveo free warning)."
