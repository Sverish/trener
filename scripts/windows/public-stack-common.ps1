# Общие функции управления публичным стеком «Тренажёра».
# Подключается через dot-source из start/restart/stop-public-stack.ps1.
# Не запускать напрямую.

function ConvertTo-NormalizedPath {
  param([string]$Value)
  if (-not $Value) { return '' }
  return (($Value -replace '/', '\').TrimEnd('\')).ToLowerInvariant()
}

function Test-CommandContainsPath {
  param(
    [string]$CommandLine,
    [string]$NormalizedPath
  )
  if (-not $CommandLine -or -not $NormalizedPath) { return $false }
  $NormCmd = ($CommandLine -replace '/', '\').ToLowerInvariant()
  $Pattern = [regex]::Escape($NormalizedPath) + '(?=$|["\s''])'
  return [regex]::IsMatch($NormCmd, $Pattern)
}

function Test-CommandHasArgument {
  param(
    [string]$CommandLine,
    [string]$Argument
  )
  if (-not $CommandLine -or -not $Argument) { return $false }
  $Pattern = '(?i)(^|\s|")' + [regex]::Escape($Argument) + '(?=$|\s|")'
  return [regex]::IsMatch($CommandLine, $Pattern)
}

# Определяет, ссылается ли командная строка powershell/pwsh на наши скрипты обёрток.
# Возвращает @{ Kind = 'app'|'tunnel'|''; HasFile = $true/$false }.
function Get-WrapperScriptMatch {
  param(
    [string]$CommandLine,
    [string]$Root
  )
  $Result = @{ Kind = ''; HasFile = $false; ExactRoot = $false }
  if (-not $CommandLine) { return $Result }
  $NormRoot = ConvertTo-NormalizedPath $Root
  $AppFull = "$NormRoot\scripts\windows\run-app-server.ps1"
  $TunnelFull = "$NormRoot\scripts\windows\run-tuna-tunnel.ps1"

  # 1) Аргумент -File: абсолютный путь к нашему скрипту или относительный путь с именем скрипта.
  $FileMatch = [regex]::Match($CommandLine, '(?i)(?:^|\s)-file\s+(?:"([^"]+)"|''([^'']+)''|(\S+))')
  if ($FileMatch.Success) {
    $Result.HasFile = $true
    $FileArg = ''
    if ($FileMatch.Groups[1].Success) { $FileArg = $FileMatch.Groups[1].Value }
    elseif ($FileMatch.Groups[2].Success) { $FileArg = $FileMatch.Groups[2].Value }
    else { $FileArg = $FileMatch.Groups[3].Value }
    $NormFile = ($FileArg -replace '/', '\').Trim().Trim('"').Trim("'")
    $Base = ''
    try { $Base = [System.IO.Path]::GetFileName($NormFile).ToLowerInvariant() } catch {}
    if ($Base -eq 'run-app-server.ps1' -or $Base -eq 'run-tuna-tunnel.ps1') {
      $IsRooted = $false
      try { $IsRooted = [System.IO.Path]::IsPathRooted($NormFile) } catch {}
      $Allowed = $true
      if ($IsRooted) {
        $Full = $NormFile
        try { $Full = ConvertTo-NormalizedPath ([System.IO.Path]::GetFullPath($NormFile)) } catch {}
        if ($Base -eq 'run-app-server.ps1' -and $Full -ne $AppFull) { $Allowed = $false }
        if ($Base -eq 'run-tuna-tunnel.ps1' -and $Full -ne $TunnelFull) { $Allowed = $false }
      }
      if ($Allowed) {
        if ($Base -eq 'run-app-server.ps1') { $Result.Kind = 'app' } else { $Result.Kind = 'tunnel' }
        if ($IsRooted) { $Result.ExactRoot = $true }
      }
    }
    # Если -File указывает на другой скрипт/чужую копию, дальше не ищем совпадения по имени.
    return $Result
  }

  # 2) Без -File (например, запуск через -Command / & .\run-app-server.ps1):
  # полный путь нашего скрипта или относительное имя файла с границами.
  if (Test-CommandContainsPath -CommandLine $CommandLine -NormalizedPath $AppFull) {
    $Result.Kind = 'app'
    return $Result
  }
  if (Test-CommandContainsPath -CommandLine $CommandLine -NormalizedPath $TunnelFull) {
    $Result.Kind = 'tunnel'
    return $Result
  }
  $NormCmd = ($CommandLine -replace '/', '\').ToLowerInvariant()
  if ([regex]::IsMatch($NormCmd, '(^|[\\/''"\s])run-app-server\.ps1(?=$|["''\s])')) {
    $Result.Kind = 'app'
    return $Result
  }
  if ([regex]::IsMatch($NormCmd, '(^|[\\/''"\s])run-tuna-tunnel\.ps1(?=$|["''\s])')) {
    $Result.Kind = 'tunnel'
    return $Result
  }
  return $Result
}

function Get-PublicStackProcesses {
  param(
    [Parameter(Mandatory = $true)][string]$Root,
    [Parameter(Mandatory = $true)][string]$Subdomain
  )
  $NormRoot = ConvertTo-NormalizedPath $Root
  $ServerScript = "$NormRoot\server\server.js"
  $SubArg = "--subdomain=$Subdomain"

  $All = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
  $ById = @{}
  foreach ($P in $All) { $ById[[int]$P.ProcessId] = $P }

  # 1. Прямые worker-процессы проекта: node с точным путём к нашему server.js
  # (кроме node->node QA/e2e) и tuna с точным аргументом --subdomain=<Subdomain>.
  $DirectWorkers = @()
  foreach ($P in $All) {
    $Name = [string]$P.Name
    $Cmd = [string]$P.CommandLine
    if ($Name -match '^node(\.exe)?$' -and (Test-CommandContainsPath -CommandLine $Cmd -NormalizedPath $ServerScript)) {
      $ParentId = [int]$P.ParentProcessId
      $Parent = $null
      if ($ById.ContainsKey($ParentId)) { $Parent = $ById[$ParentId] }
      if ($Parent -and ([string]$Parent.Name -match '^node(\.exe)?$')) { continue }
      $DirectWorkers += $P
      continue
    }
    if ($Name -match '^tuna(\.exe)?$' -and (Test-CommandHasArgument -CommandLine $Cmd -Argument $SubArg)) {
      $DirectWorkers += $P
    }
  }

  # 2. Предки прямых worker-процессов (чтобы распознать обёртки, в т.ч. запущенные
  # с относительным путём -File scripts\windows\run-*.ps1 или через .\run-*.ps1).
  $AncestorIds = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($W in $DirectWorkers) {
    $Cur = $W
    $Depth = 0
    while ($Cur -and $Depth -lt 12) {
      $ParentId = [int]$Cur.ParentProcessId
      if ($ParentId -le 0 -or $ParentId -eq [int]$Cur.ProcessId) { break }
      if (-not $ById.ContainsKey($ParentId)) { break }
      [void]$AncestorIds.Add($ParentId)
      $Cur = $ById[$ParentId]
      $Depth++
    }
  }

  # 3. Обёртки: powershell/pwsh с нашим скриптом. Либо явный -File с нашим скриптом
  # (в т.ч. относительным путём), либо предок найденного worker-процесса.
  $Wrappers = @()
  $AppWrappers = @()
  $TunnelWrappers = @()
  $WrapperIds = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($P in $All) {
    $Name = [string]$P.Name
    if ($Name -notmatch '^(powershell|pwsh)(\.exe)?$') { continue }
    $ProcId = [int]$P.ProcessId
    $Match = Get-WrapperScriptMatch -CommandLine ([string]$P.CommandLine) -Root $Root
    if (-not $Match.Kind) { continue }
    $IsAncestor = $AncestorIds.Contains($ProcId)
    # Точный абсолютный путь к нашему скрипту можно считать обёрткой и без worker'а (например, пауза 3 с).
    # Относительный путь/имя скрипта — только если это предок найденного worker-процесса нашего $Root.
    if (-not ($Match.ExactRoot -or $IsAncestor)) { continue }
    if ($WrapperIds.Contains($ProcId)) { continue }
    [void]$WrapperIds.Add($ProcId)
    $Wrappers += $P
    if ($Match.Kind -eq 'app') { $AppWrappers += $P } else { $TunnelWrappers += $P }
  }

  # 4. Дерево потомков обёрток (wrapper -> node server; wrapper -> cmd -> tuna).
  $DescendantIds = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($Id in $WrapperIds) { [void]$DescendantIds.Add($Id) }
  $Changed = $true
  while ($Changed) {
    $Changed = $false
    foreach ($P in $All) {
      $ProcId = [int]$P.ProcessId
      if ($DescendantIds.Contains($ProcId)) { continue }
      if ($DescendantIds.Contains([int]$P.ParentProcessId)) {
        [void]$DescendantIds.Add($ProcId)
        $Changed = $true
      }
    }
  }

  $Workers = @()
  $ServerNodes = @()
  $TunaProcs = @()
  $WorkerIds = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($P in $All) {
    $ProcId = [int]$P.ProcessId
    if ($WrapperIds.Contains($ProcId)) { continue }
    if (-not $DescendantIds.Contains($ProcId)) { continue }
    $Name = [string]$P.Name
    if ($Name -notmatch '^(node|cmd|tuna)(\.exe)?$') { continue }
    if (-not $WorkerIds.Add($ProcId)) { continue }
    $Workers += $P
    $Cmd = [string]$P.CommandLine
    if ($Name -match '^node(\.exe)?$' -and (Test-CommandContainsPath -CommandLine $Cmd -NormalizedPath $ServerScript)) {
      $ServerNodes += $P
    } elseif ($Name -match '^tuna(\.exe)?$' -and (Test-CommandHasArgument -CommandLine $Cmd -Argument $SubArg)) {
      $TunaProcs += $P
    }
  }

  # Прямые worker-процессы (в т.ч. осиротевшие или под нераспознанной консолью).
  foreach ($P in $DirectWorkers) {
    $ProcId = [int]$P.ProcessId
    if ($WrapperIds.Contains($ProcId)) { continue }
    if (-not $WorkerIds.Add($ProcId)) { continue }
    $Workers += $P
    $Name = [string]$P.Name
    if ($Name -match '^node(\.exe)?$') { $ServerNodes += $P }
    elseif ($Name -match '^tuna(\.exe)?$') { $TunaProcs += $P }
  }

  return @{
    Wrappers = @($Wrappers)
    AppWrappers = @($AppWrappers)
    TunnelWrappers = @($TunnelWrappers)
    Workers = @($Workers)
    ServerNodes = @($ServerNodes)
    TunaProcesses = @($TunaProcs)
    All = @($Wrappers + $Workers)
  }
}

function Get-ProjectScheduledTaskMap {
  $Result = @{ Tasks = @{}; Errors = @() }
  if (-not (Get-Command Get-ScheduledTask -ErrorAction SilentlyContinue)) { return $Result }
  $Known = @('TrenerHealth', 'TrenerApp', 'TrenerPublicTunnel', 'TrenerServer')
  try {
    # Один вызов вместо четырёх: Get-ScheduledTask -TaskName для отсутствующей задачи
    # на Windows PowerShell 5.1 занимает ~2 с.
    $AllTasks = @(Get-ScheduledTask -ErrorAction Stop)
  } catch {
    $Result.Errors += "Не удалось получить список задач планировщика: $($_.Exception.Message)"
    return $Result
  }
  foreach ($T in $AllTasks) {
    if (-not $T) { continue }
    $Name = ''
    try { $Name = [string]$T.TaskName } catch {}
    if ($Name -and ($Known -contains $Name)) { $Result.Tasks[$Name] = $T }
  }
  return $Result
}

function Get-PublicStackScheduledTasks {
  $Result = @{ Enabled = @(); Disabled = @(); Errors = @() }
  $Map = Get-ProjectScheduledTaskMap
  foreach ($E in @($Map.Errors)) { if ($E) { $Result.Errors += $E } }
  foreach ($TaskName in @('TrenerHealth', 'TrenerApp', 'TrenerPublicTunnel', 'TrenerServer')) {
    if (-not $Map.Tasks.ContainsKey($TaskName)) { continue }
    $Task = $Map.Tasks[$TaskName]
    if ([string]$Task.State -eq 'Disabled') {
      $Result.Disabled += $TaskName
    } else {
      $Result.Enabled += [pscustomobject]@{ Name = $TaskName; State = [string]$Task.State }
    }
  }
  return $Result
}

function Get-PublicStackTaskPlan {
  param(
    [object[]]$EnabledTasks = @(),
    [string]$StartupDir = ''
  )
  $Tasks = @($EnabledTasks | Where-Object { $_ -and $_.Name })
  $Names = @($Tasks | ForEach-Object { [string]$_.Name })
  $HasApp = $Names -contains 'TrenerApp'
  $HasServer = $Names -contains 'TrenerServer'
  $HasTunnel = $Names -contains 'TrenerPublicTunnel'

  $ServerTask = $null
  if ($HasApp) {
    $ServerTask = @($Tasks | Where-Object { [string]$_.Name -eq 'TrenerApp' })[0]
  } elseif ($HasServer) {
    $ServerTask = @($Tasks | Where-Object { [string]$_.Name -eq 'TrenerServer' })[0]
  }
  $TunnelTask = $null
  if ($HasTunnel) {
    $TunnelTask = @($Tasks | Where-Object { [string]$_.Name -eq 'TrenerPublicTunnel' })[0]
  }

  $Warnings = @()
  if ($HasApp -and $HasServer) {
    $Warnings += 'Одновременно включены задачи TrenerApp и TrenerServer — для сервера использую только TrenerApp (обёртка с mutex/автоперезапуском). Рекомендуется отключить или удалить лишнюю задачу.'
  }
  $AnyTaskMode = [bool]($ServerTask -or $TunnelTask)
  if ($AnyTaskMode -and $StartupDir) {
    $ExistingLinks = @()
    if (Test-Path -LiteralPath (Join-Path $StartupDir 'Trener App.lnk')) { $ExistingLinks += 'Trener App.lnk' }
    if (Test-Path -LiteralPath (Join-Path $StartupDir 'Trener Tunnel.lnk')) { $ExistingLinks += 'Trener Tunnel.lnk' }
    if ($ExistingLinks.Count -gt 0) {
      $Warnings += "Обнаружены ярлыки автозагрузки ($($ExistingLinks -join ', ')) при включённых задачах планировщика — после перезагрузки возможен конфликт/дубли. Удалите или переименуйте лишние ярлыки в папке автозагрузки."
    }
  }

  return @{
    ServerMode = $(if ($ServerTask) { 'task' } else { 'shortcut' })
    ServerTask = $ServerTask
    TunnelMode = $(if ($TunnelTask) { 'task' } else { 'shortcut' })
    TunnelTask = $TunnelTask
    AnyTaskMode = $AnyTaskMode
    Warnings = @($Warnings)
  }
}

function Test-LocalReadyAvailable {
  param([int]$Port = 3000)
  try {
    $Response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/api/v1/ready" -TimeoutSec 3 -ErrorAction Stop
    return @{ Available = $true; Status = [int]$Response.StatusCode }
  } catch {
    $Code = 0
    try {
      if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
        $Code = [int]$_.Exception.Response.StatusCode
      }
    } catch {}
    if ($Code -gt 0) { return @{ Available = $true; Status = $Code } }
    return @{ Available = $false; Status = 0 }
  }
}

function Stop-ProjectScheduledTasks {
  $Result = @{ Stopped = @(); Disabled = @(); Warnings = @(); Errors = @() }
  $Map = Get-ProjectScheduledTaskMap
  foreach ($E in @($Map.Errors)) { if ($E) { $Result.Errors += $E } }
  # TrenerHealth останавливаем и отключаем первым, чтобы он не успел перезапустить TrenerServer.
  foreach ($TaskName in @('TrenerHealth', 'TrenerApp', 'TrenerPublicTunnel', 'TrenerServer')) {
    if (-not $Map.Tasks.ContainsKey($TaskName)) { continue }
    $Task = $Map.Tasks[$TaskName]
    $State = [string]$Task.State
    if ($State -eq 'Running') {
      try {
        Stop-ScheduledTask -TaskName $TaskName -ErrorAction Stop
        $Result.Stopped += $TaskName
      } catch {
        $Result.Errors += "Не удалось остановить задачу планировщика '$TaskName': $($_.Exception.Message)"
      }
    }
    if ($State -ne 'Disabled') {
      try {
        Disable-ScheduledTask -TaskName $TaskName -ErrorAction Stop | Out-Null
        $Result.Disabled += $TaskName
      } catch {
        $Result.Errors += "Не удалось отключить задачу планировщика '$TaskName' (нужны права администратора?): $($_.Exception.Message)"
      }
    }
  }
  return $Result
}

function Stop-PublicStackProcesses {
  param(
    [Parameter(Mandatory = $true)][string]$Root,
    [Parameter(Mandatory = $true)][string]$Subdomain
  )
  $Result = @{
    StoppedTasks = @()
    DisabledTasks = @()
    StoppedProcesses = @()
    Warnings = @()
    Errors = @()
  }
  $ErrPids = New-Object 'System.Collections.Generic.HashSet[int]'

  $Tasks = Stop-ProjectScheduledTasks
  foreach ($T in @($Tasks.Stopped)) { if ($T) { $Result.StoppedTasks += $T } }
  foreach ($T in @($Tasks.Disabled)) { if ($T) { $Result.DisabledTasks += $T } }
  foreach ($W in @($Tasks.Warnings)) { if ($W) { $Result.Warnings += $W } }
  foreach ($E in @($Tasks.Errors)) { if ($E) { $Result.Errors += $E } }

  # Сначала задачи планировщика: если включённые задачи не удалось остановить/отключить
  # (например, нет прав администратора), не убиваем рабочий стек — иначе сайт останется лежать.
  if (@($Result.Errors).Count -gt 0) {
    return $Result
  }

  $Found = Get-PublicStackProcesses -Root $Root -Subdomain $Subdomain
  $Wrappers = @($Found.Wrappers)
  $Workers = @($Found.Workers)
  $Targets = @($Wrappers + $Workers)

  # Сначала обёртки, чтобы они не перезапустили дочерние процессы.
  foreach ($P in $Wrappers) {
    try {
      Stop-Process -Id $P.ProcessId -Force -ErrorAction Stop
      $Result.StoppedProcesses += [pscustomobject]@{ Id = [int]$P.ProcessId; Name = [string]$P.Name; Kind = 'wrapper' }
    } catch {
      if (Get-Process -Id $P.ProcessId -ErrorAction SilentlyContinue) {
        if ($ErrPids.Add([int]$P.ProcessId)) {
          $Result.Errors += "Не удалось остановить обёртку PID $($P.ProcessId) ($($P.Name)): $($_.Exception.Message)"
        }
      }
    }
  }
  if ($Wrappers.Count -gt 0) { Start-Sleep -Milliseconds 400 }

  foreach ($P in $Workers) {
    try {
      Stop-Process -Id $P.ProcessId -Force -ErrorAction Stop
      $Result.StoppedProcesses += [pscustomobject]@{ Id = [int]$P.ProcessId; Name = [string]$P.Name; Kind = 'worker' }
    } catch {
      if (Get-Process -Id $P.ProcessId -ErrorAction SilentlyContinue) {
        if ($ErrPids.Add([int]$P.ProcessId)) {
          $Result.Errors += "Не удалось остановить процесс PID $($P.ProcessId) ($($P.Name)): $($_.Exception.Message)"
        }
      }
    }
  }

  $Deadline = (Get-Date).AddSeconds(3)
  while ((Get-Date) -lt $Deadline) {
    $Alive = $false
    foreach ($P in $Targets) {
      if (Get-Process -Id $P.ProcessId -ErrorAction SilentlyContinue) { $Alive = $true; break }
    }
    if (-not $Alive) { break }
    Start-Sleep -Milliseconds 200
  }
  foreach ($P in $Targets) {
    if (Get-Process -Id $P.ProcessId -ErrorAction SilentlyContinue) {
      if ($ErrPids.Add([int]$P.ProcessId)) {
        $Result.Errors += "Процесс PID $($P.ProcessId) ($($P.Name)) всё ещё запущен после попытки остановки."
      }
    }
  }

  # Контрольное окно > 3 с (цикл автоперезапуска обёрток — 3 с): ловим возрождение стека.
  if ($Targets.Count -gt 0 -or @($Result.StoppedTasks).Count -gt 0 -or @($Result.DisabledTasks).Count -gt 0) {
    $ObserveUntil = (Get-Date).AddSeconds(4.2)
    while ((Get-Date) -lt $ObserveUntil) {
      Start-Sleep -Milliseconds 300
      $Remaining = Get-PublicStackProcesses -Root $Root -Subdomain $Subdomain
      foreach ($P in @($Remaining.All)) {
        if ($ErrPids.Add([int]$P.ProcessId)) {
          $Result.Errors += "После остановки обнаружен процесс проекта PID $($P.ProcessId) ($($P.Name)) — возможно, обёртка перезапустила стек (запуск в открытой консоли?). Остановите вручную или используйте ярлык/start-public-stack.ps1."
        }
      }
    }
  }
  return $Result
}
