param(
  [string[]]$TaskNames = @('TrenerServer', 'TrenerBackup', 'TrenerHealth')
)

$ErrorActionPreference = 'Stop'
foreach ($Name in $TaskNames) {
  $Task = Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue
  if ($Task) {
    if ($Task.State -eq 'Running') {
      Stop-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue
      $Deadline = (Get-Date).AddSeconds(5)
      do {
        Start-Sleep -Milliseconds 200
        $Task = Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue
      } while ($Task -and $Task.State -eq 'Running' -and (Get-Date) -lt $Deadline)
    }
    Unregister-ScheduledTask -TaskName $Name -Confirm:$false -ErrorAction SilentlyContinue
    Write-Output "Removed task '$Name'"
  } else {
    Write-Output "Task '$Name' not found"
  }
}
Write-Output 'Tasks removed. Database, backups, .env and logs were NOT deleted.'
