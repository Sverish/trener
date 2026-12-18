param(
  [ValidatePattern('^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$')][string]$Subdomain = 'quick-hedgehog-5724',
  [ValidateRange(1, 65535)][int]$Port = 3000
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
. (Join-Path $PSScriptRoot 'public-stack-common.ps1')

$ExitCode = 1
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
    Write-Host 'Другой экземпляр start-public-stack.ps1 / stop-public-stack.ps1 / restart-public-stack.ps1 уже выполняется более 10 с — повторите позже.'
    $ExitCode = 1
  } else {
    $OwnMutex = $true

    Write-Host 'Останавливаю процессы проекта «Тренажёр»...'
    $Stop = Stop-PublicStackProcesses -Root $Root -Subdomain $Subdomain

    foreach ($T in @($Stop.StoppedTasks)) {
      Write-Host "  остановлена задача планировщика: $T"
    }
    foreach ($T in @($Stop.DisabledTasks)) {
      Write-Host "  задача планировщика отключена: $T (включить обратно: Enable-ScheduledTask -TaskName '$T' или install-скрипт)"
    }
    foreach ($P in @($Stop.StoppedProcesses)) {
      if ($P.Kind -eq 'wrapper') {
        Write-Host "  остановка обёртки PID $($P.Id): $($P.Name)"
      } else {
        Write-Host "  остановка процесса PID $($P.Id): $($P.Name)"
      }
    }
    foreach ($W in @($Stop.Warnings)) {
      Write-Host "ПРЕДУПРЕЖДЕНИЕ: $W"
    }
    if (@($Stop.Errors).Count -gt 0) {
      foreach ($E in @($Stop.Errors)) {
        Write-Host "ОШИБКА: $E"
      }
      Write-Host 'Не удалось остановить процессы/отключить задачи. Если есть задачи планировщика — запустите от имени администратора или отключите задачи вручную. Процессы сайта не останавливались, если задачи не были отключены.'
      $ExitCode = 1
    } else {
      $StoppedCount = @($Stop.StoppedProcesses).Count
      if ($StoppedCount -eq 0 -and @($Stop.StoppedTasks).Count -eq 0 -and @($Stop.DisabledTasks).Count -eq 0) {
        Write-Host 'Процессы проекта не найдены (возможно, уже остановлены).'
      } else {
        Write-Host "Остановлено процессов: $StoppedCount. Локальный сервер и туннель остановлены."
        Write-Host 'Запустить снова: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\start-public-stack.ps1'
      }
      $ReadyCheck = Test-LocalReadyAvailable -Port $Port
      if ($ReadyCheck.Available) {
        Write-Host "ОШИБКА: после остановки локальный сервер всё ещё отвечает на http://127.0.0.1:$Port/api/v1/ready (HTTP $($ReadyCheck.Status)). Возможно, сервер запущен вручную (например, node server/server.js) вне обёртки/ярлыка. Найдите и остановите этот процесс вручную и повторите stop."
        $ExitCode = 1
      } else {
        $ExitCode = 0
      }
    }
  }
} catch {
  Write-Host "Ошибка остановки публичного стека: $($_.Exception.Message)"
  $ExitCode = 1
} finally {
  if ($OwnMutex) {
    try { $StackMutex.ReleaseMutex() } catch {}
  }
  try { $StackMutex.Dispose() } catch {}
}
exit $ExitCode
