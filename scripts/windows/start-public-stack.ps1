param(
  [ValidateRange(1, 65535)][int]$Port = 3000,
  [ValidatePattern('^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$')][string]$Subdomain = 'quick-hedgehog-5724',
  [ValidateRange(5, 120)][int]$TimeoutSec = 30,
  [switch]$LockHeld
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
try { [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12 } catch {}

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
. (Join-Path $PSScriptRoot 'public-stack-common.ps1')

$LocalUrl = "http://127.0.0.1:$Port/api/v1/ready"
$PublicUrl = "https://$Subdomain.a.tuna.free"
$PublicReadyUrl = "$PublicUrl/api/v1/ready"
$PublicHealthUrl = "$PublicUrl/api/v1/health"
$LogDir = Join-Path $Root 'logs'
$ServerLog = Join-Path $LogDir 'server.log'
$TunnelLog = Join-Path $LogDir 'tuna-tunnel.log'
$StartupDir = [Environment]::GetFolderPath('Startup')
$AppLnk = Join-Path $StartupDir 'Trener App.lnk'
$TunnelLnk = Join-Path $StartupDir 'Trener Tunnel.lnk'
$PublicHeaders = @{ 'tuna-skip-browser-warning' = '1' }
$PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if (-not (Test-Path -LiteralPath $PowerShellExe)) {
  $PowerShellExe = (Get-Command powershell.exe -ErrorAction Stop).Source
}

function Test-Health {
  param(
    [string]$Url,
    [hashtable]$Headers = $null,
    [double]$PreferredTimeout = 5,
    [datetime]$Deadline = (Get-Date).AddSeconds(5)
  )
  $Remaining = ($Deadline - (Get-Date)).TotalSeconds
  if ($Remaining -le 0) {
    return @{ Ok = $false; Status = 0; Error = 'истекло время ожидания' }
  }
  $ReqTimeout = [int][Math]::Max(1, [Math]::Floor([Math]::Min($PreferredTimeout, $Remaining)))
  try {
    if ($Headers) {
      $Response = Invoke-WebRequest -UseBasicParsing -Uri $Url -Headers $Headers -TimeoutSec $ReqTimeout -ErrorAction Stop
    } else {
      $Response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec $ReqTimeout -ErrorAction Stop
    }
    $Code = [int]$Response.StatusCode
    if ($Code -ne 200) { return @{ Ok = $false; Status = $Code; Error = "HTTP $Code" } }
    $Body = $null
    try {
      $Body = $Response.Content | ConvertFrom-Json
    } catch {
      return @{ Ok = $false; Status = $Code; Error = 'ответ не является JSON' }
    }
    if (-not $Body -or $Body.ok -ne $true) {
      return @{ Ok = $false; Status = $Code; Error = 'в JSON нет ok: true' }
    }
    return @{ Ok = $true; Status = $Code; Error = '' }
  } catch {
    $Code = 0
    try {
      if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
        $Code = [int]$_.Exception.Response.StatusCode
      }
    } catch {}
    $Msg = $_.Exception.Message
    if ($Code -gt 0) { $Msg = "HTTP $Code" }
    return @{ Ok = $false; Status = $Code; Error = $Msg }
  }
}

function Ensure-Shortcut {
  param(
    [string]$LnkPath,
    [string]$Arguments
  )
  $Shell = New-Object -ComObject WScript.Shell
  if (Test-Path -LiteralPath $LnkPath) {
    try {
      $Existing = $Shell.CreateShortcut($LnkPath)
      if ($Existing.TargetPath -ieq $PowerShellExe -and
          $Existing.Arguments -eq $Arguments -and
          $Existing.WorkingDirectory -ieq $Root -and
          [int]$Existing.WindowStyle -eq 7) {
        return $LnkPath
      }
    } catch {}
  }
  if (-not (Test-Path -LiteralPath $StartupDir)) {
    New-Item -ItemType Directory -Path $StartupDir -Force | Out-Null
  }
  $Shortcut = $Shell.CreateShortcut($LnkPath)
  $Shortcut.TargetPath = $PowerShellExe
  $Shortcut.Arguments = $Arguments
  $Shortcut.WorkingDirectory = $Root
  $Shortcut.WindowStyle = 7
  $Shortcut.Description = 'Тренажёр: публичный запуск'
  $Shortcut.Save()
  return $LnkPath
}

function Start-ShortcutViaExplorer {
  param([string]$LnkPath)
  $Explorer = Join-Path $env:WINDIR 'explorer.exe'
  Start-Process -FilePath $Explorer -ArgumentList "`"$LnkPath`"" | Out-Null
}

function Resolve-NodePath {
  $Found = ''
  $NodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if ($NodeCmd) { $Found = $NodeCmd.Source }
  if (-not $Found -and (Test-Path -LiteralPath $AppLnk)) {
    try {
      $Existing = (New-Object -ComObject WScript.Shell).CreateShortcut($AppLnk)
      if ($Existing.Arguments -match '-NodePath\s+"([^"]+)"') {
        if (Test-Path -LiteralPath $Matches[1]) { $Found = $Matches[1] }
      }
    } catch {}
  }
  return $Found
}

function Resolve-TunaPath {
  $Found = ''
  $Candidates = @(
    (Join-Path $env:LOCALAPPDATA 'tuna\tuna.exe'),
    (Join-Path $env:USERPROFILE 'AppData\Local\Microsoft\WindowsApps\tuna.exe')
  )
  foreach ($Candidate in $Candidates) {
    if (Test-Path -LiteralPath $Candidate) { $Found = $Candidate; break }
  }
  if (-not $Found) {
    $TunaCmd = Get-Command tuna -ErrorAction SilentlyContinue
    if ($TunaCmd) { $Found = $TunaCmd.Source }
  }
  if (-not $Found -and (Test-Path -LiteralPath $TunnelLnk)) {
    try {
      $Existing = (New-Object -ComObject WScript.Shell).CreateShortcut($TunnelLnk)
      if ($Existing.Arguments -match '-TunaPath\s+"([^"]+)"') {
        if (Test-Path -LiteralPath $Matches[1]) { $Found = $Matches[1] }
      }
    } catch {}
  }
  return $Found
}

function Test-EnvPreflight {
  $EnvPath = Join-Path $Root '.env'
  if (-not (Test-Path -LiteralPath $EnvPath)) {
    Write-Host "ОШИБКА: не найден файл .env в корне проекта ($EnvPath). Создайте его по .env.production.example."
    return $false
  }
  $PublicOrigin = $null
  foreach ($Line in [System.IO.File]::ReadAllLines($EnvPath)) {
    $Clean = $Line.TrimStart([char]0xFEFF)
    if ($Clean -match '^\s*PUBLIC_ORIGIN\s*=\s*(.*?)\s*$') {
      $PublicOrigin = $Matches[1].Trim().Trim('"').Trim("'")
      break
    }
  }
  if (-not $PublicOrigin) {
    Write-Host 'ОШИБКА: в .env не задан PUBLIC_ORIGIN.'
    return $false
  }
  if ($PublicOrigin.TrimEnd('/') -ine $PublicUrl) {
    Write-Host "ОШИБКА: PUBLIC_ORIGIN в .env не совпадает с ожидаемым $PublicUrl. Исправьте .env перед запуском."
    return $false
  }
  return $true
}

function Invoke-StartPublicStack {
  if (-not (Test-EnvPreflight)) { return 1 }

  $NodePath = Resolve-NodePath
  $TunaPath = Resolve-TunaPath
  $RunServer = Join-Path $PSScriptRoot 'run-app-server.ps1'
  $RunTunnel = Join-Path $PSScriptRoot 'run-tuna-tunnel.ps1'

  # Режим управления выбираем ПО КОМПОНЕНТАМ: задачи планировщика или ярлык автозагрузки.
  # Если включены и TrenerApp, и TrenerServer — для сервера используем только TrenerApp.
  $Tasks = Get-PublicStackScheduledTasks
  foreach ($E in @($Tasks.Errors)) { Write-Host "ПРЕДУПРЕЖДЕНИЕ: $E" }
  $EnabledTasks = @($Tasks.Enabled)
  $Plan = Get-PublicStackTaskPlan -EnabledTasks $EnabledTasks -StartupDir $StartupDir
  foreach ($W in @($Plan.Warnings)) { Write-Host "ПРЕДУПРЕЖДЕНИЕ: $W" }
  if (@($Tasks.Disabled).Count -gt 0) {
    Write-Host "Примечание: задачи планировщика отключены ($(@($Tasks.Disabled) -join ', ')) — для них используется ярлык/ручной режим. Включить обратно: Enable-ScheduledTask -TaskName '<имя>'."
  }
  if ($Plan.AnyTaskMode) {
    $Parts = @()
    if ($Plan.ServerTask) {
      $Parts += "сервер: задача $($Plan.ServerTask.Name) ($($Plan.ServerTask.State))"
    } else {
      $Parts += 'сервер: ярлык Trener App.lnk'
    }
    if ($Plan.TunnelTask) {
      $Parts += "туннель: задача $($Plan.TunnelTask.Name) ($($Plan.TunnelTask.State))"
    } else {
      $Parts += 'туннель: ярлык Trener Tunnel.lnk'
    }
    Write-Host ("Режим управления: " + ($Parts -join '; ') + '.')
  }

  # Ярлыки создаём/обновляем только для компонентов, которые не управляются задачей.
  if ($Plan.ServerMode -eq 'shortcut' -and $NodePath) {
    $AppArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$RunServer`" -NodePath `"$NodePath`""
    try { [void](Ensure-Shortcut -LnkPath $AppLnk -Arguments $AppArgs) } catch {
      Write-Host "ПРЕДУПРЕЖДЕНИЕ: не удалось создать/обновить ярлык 'Trener App.lnk': $($_.Exception.Message)"
    }
  }
  if ($Plan.TunnelMode -eq 'shortcut' -and $TunaPath) {
    $TunnelArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$RunTunnel`" -Port $Port -Subdomain $Subdomain -TunaPath `"$TunaPath`""
    try { [void](Ensure-Shortcut -LnkPath $TunnelLnk -Arguments $TunnelArgs) } catch {
      Write-Host "ПРЕДУПРЕЖДЕНИЕ: не удалось создать/обновить ярлык 'Trener Tunnel.lnk': $($_.Exception.Message)"
    }
  }

  # Первичные проверки — отдельный бюджет 5 с, не отнимает TimeoutSec у ожидания запуска.
  $ProbeDeadline = (Get-Date).AddSeconds(5)
  $Local = Test-Health -Url $LocalUrl -PreferredTimeout 3 -Deadline $ProbeDeadline
  $PublicReady = Test-Health -Url $PublicReadyUrl -Headers $PublicHeaders -PreferredTimeout 4 -Deadline $ProbeDeadline
  $PublicHealth = Test-Health -Url $PublicHealthUrl -Headers $PublicHeaders -PreferredTimeout 4 -Deadline $ProbeDeadline

  $Procs = Get-PublicStackProcesses -Root $Root -Subdomain $Subdomain
  $ServerAlive = (@($Procs.AppWrappers).Count -gt 0) -or (@($Procs.ServerNodes).Count -gt 0)
  $TunnelAlive = (@($Procs.TunnelWrappers).Count -gt 0) -or (@($Procs.TunaProcesses).Count -gt 0)
  $StartedSomething = $false

  if (-not $Local.Ok) {
    if ($ServerAlive) {
      Write-Host 'Локальный сервер пока не отвечает, но процесс проекта уже запущен — жду восстановления...'
    } elseif ($Plan.ServerMode -eq 'task') {
      $ServerTask = $Plan.ServerTask
      if ([string]$ServerTask.State -eq 'Running') {
        Write-Host "Локальный сервер не отвечает, но задача планировщика '$($ServerTask.Name)' уже выполняется — жду восстановления..."
      } else {
        try {
          Start-ScheduledTask -TaskName $ServerTask.Name -ErrorAction Stop
          Write-Host "Локальный сервер не запущен — запускаю задачу планировщика '$($ServerTask.Name)'..."
          $StartedSomething = $true
        } catch {
          Write-Host "ПРЕДУПРЕЖДЕНИЕ: не удалось запустить задачу планировщика '$($ServerTask.Name)': $($_.Exception.Message)"
        }
      }
    } elseif (-not $NodePath) {
      Write-Host 'node.exe не найден — не могу запустить локальный сервер. Установите Node.js или проверьте PATH.'
    } elseif (-not (Test-Path -LiteralPath $AppLnk)) {
      Write-Host "Ярлык 'Trener App.lnk' не найден и не был создан — не могу запустить сервер."
    } else {
      Write-Host "Локальный сервер не запущен — запускаю ярлык автозагрузки 'Trener App.lnk'..."
      Start-ShortcutViaExplorer -LnkPath $AppLnk
      $StartedSomething = $true
    }
  }

  if (-not ($PublicReady.Ok -and $PublicHealth.Ok)) {
    if ($TunnelAlive) {
      Write-Host 'Публичный туннель пока не отвечает, но процесс проекта уже запущен — жду восстановления...'
    } elseif ($Plan.TunnelMode -eq 'task') {
      $TunnelTask = $Plan.TunnelTask
      if ([string]$TunnelTask.State -eq 'Running') {
        Write-Host "Публичный туннель не отвечает, но задача планировщика '$($TunnelTask.Name)' уже выполняется — жду восстановления..."
      } else {
        try {
          Start-ScheduledTask -TaskName $TunnelTask.Name -ErrorAction Stop
          Write-Host "Публичный туннель не запущен — запускаю задачу планировщика '$($TunnelTask.Name)'..."
          $StartedSomething = $true
        } catch {
          Write-Host "ПРЕДУПРЕЖДЕНИЕ: не удалось запустить задачу планировщика '$($TunnelTask.Name)': $($_.Exception.Message)"
        }
      }
    } elseif (-not $TunaPath) {
      Write-Host 'tuna.exe не найден — установите tuna-cli (winget install --id yuccastream.tuna).'
    } elseif (-not (Test-Path -LiteralPath $TunnelLnk)) {
      Write-Host "Ярлык 'Trener Tunnel.lnk' не найден и не был создан — не могу запустить туннель."
    } else {
      Write-Host "Публичный туннель не запущен — запускаю ярлык автозагрузки 'Trener Tunnel.lnk'..."
      Start-ShortcutViaExplorer -LnkPath $TunnelLnk
      $StartedSomething = $true
    }
  }

  if (-not ($Local.Ok -and $PublicReady.Ok -and $PublicHealth.Ok)) {
    $ProcsAfter = Get-PublicStackProcesses -Root $Root -Subdomain $Subdomain
    $HasProcesses = @($ProcsAfter.All).Count -gt 0
    if (-not $StartedSomething -and -not $HasProcesses) {
      Write-Host 'Процессы проекта не запущены и не были запущены (проверьте node.exe, tuna.exe, ярлыки или задачи планировщика) — ожидание не требуется.'
    } else {
      if ($StartedSomething) { Write-Host "Жду восстановления (до $TimeoutSec с)..." }
      $WaitDeadline = (Get-Date).AddSeconds($TimeoutSec)
      while ($true) {
        $Remaining = ($WaitDeadline - (Get-Date)).TotalSeconds
        if ($Remaining -le 0) { break }
        $SleepMs = [int][Math]::Min(2000, [Math]::Max(100, $Remaining * 1000))
        Start-Sleep -Milliseconds $SleepMs
        $Local = Test-Health -Url $LocalUrl -PreferredTimeout 3 -Deadline $WaitDeadline
        $PublicReady = Test-Health -Url $PublicReadyUrl -Headers $PublicHeaders -PreferredTimeout 4 -Deadline $WaitDeadline
        $PublicHealth = Test-Health -Url $PublicHealthUrl -Headers $PublicHeaders -PreferredTimeout 4 -Deadline $WaitDeadline
        if ($Local.Ok -and $PublicReady.Ok -and $PublicHealth.Ok) { break }
        if ((Get-Date) -ge $WaitDeadline) { break }
      }
    }
  }

  if ($Local.Ok) {
    $LocalText = "работает (HTTP 200, ok:true, $LocalUrl)"
  } else {
    $LocalText = "НЕ отвечает ($LocalUrl; $($Local.Error))"
  }
  if ($PublicReady.Ok) {
    $PublicReadyText = "работает (HTTP 200, ok:true, $PublicReadyUrl)"
  } else {
    $PublicReadyText = "НЕ отвечает ($PublicReadyUrl; $($PublicReady.Error))"
  }
  if ($PublicHealth.Ok) {
    $PublicHealthText = "работает (HTTP 200, ok:true, $PublicHealthUrl)"
  } else {
    $PublicHealthText = "НЕ отвечает ($PublicHealthUrl; $($PublicHealth.Error))"
  }

  Write-Host ''
  Write-Host '=== Тренажёр: публичный стек ==='
  Write-Host "Локальный сервер: $LocalText"
  Write-Host "Публичный ready:  $PublicReadyText"
  Write-Host "Публичный health: $PublicHealthText"
  Write-Host "Публичный URL:    $PublicUrl"
  Write-Host "Лог сервера:      $ServerLog"
  Write-Host "Лог туннеля:      $TunnelLog"
  if ($Local.Ok -and $PublicReady.Ok -and $PublicHealth.Ok) {
    Write-Host 'Готово: локальный сервер и публичный сайт доступны.'
    return 0
  }
  Write-Host 'ОШИБКА: публичный стек не готов (нужны одновременно локальный ready и публичные ready/health с ok:true).'
  Write-Host "Посмотрите логи: $ServerLog и $TunnelLog."
  Write-Host 'Если туннель не поднялся, проверьте интернет и повторите запуск ещё раз.'
  return 1
}

$ExitCode = 1
if ($LockHeld) {
  try {
    $ExitCode = Invoke-StartPublicStack
  } catch {
    Write-Host "Ошибка запуска публичного стека: $($_.Exception.Message)"
    $ExitCode = 1
  }
} else {
  $StackMutex = New-Object System.Threading.Mutex($false, 'Local\TrenerStartPublicStack')
  $OwnMutex = $false
  try {
    $Acquired = $false
    try {
      $Acquired = $StackMutex.WaitOne(10000)
    } catch [System.Threading.AbandonedMutexException] {
      $Acquired = $true
    }
    if (-not $Acquired) {
      Write-Host 'Другой экземпляр start-public-stack.ps1 или restart-public-stack.ps1 уже выполняется более 10 с — повторите позже.'
      $ExitCode = 1
    } else {
      $OwnMutex = $true
      try {
        $ExitCode = Invoke-StartPublicStack
      } catch {
        Write-Host "Ошибка запуска публичного стека: $($_.Exception.Message)"
        $ExitCode = 1
      }
    }
  } finally {
    if ($OwnMutex) {
      try { $StackMutex.ReleaseMutex() } catch {}
    }
    try { $StackMutex.Dispose() } catch {}
  }
}
exit $ExitCode
