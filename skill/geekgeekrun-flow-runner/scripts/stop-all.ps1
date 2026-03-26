param()

$ErrorActionPreference = 'Stop'

$ProjectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$DaemonClient = Join-Path $ProjectRoot 'skill\geekgeekrun-flow-runner\scripts\daemon-client.mjs'

$workerIds = @()
try {
  $statusJson = & node $DaemonClient get-status 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $statusJson) {
    throw 'daemon get-status failed'
  }
  $status = $statusJson | ConvertFrom-Json
  if ($status.workers) {
    $workerIds = @($status.workers | ForEach-Object { $_.workerId })
  }
} catch {
  $workerIds = @()
}

foreach ($workerId in $workerIds) {
  try {
    & node $DaemonClient stop-worker $workerId 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
      throw "daemon stop-worker failed for $workerId"
    }
  } catch {
  }
}

Start-Sleep -Seconds 2

$patterns = @(
  '--mode=launchDaemon',
  '--mode=geekAutoStartWithBoss',
  '--mode=geekAutoStartWithBossMain',
  '--mode=readNoReplyAutoReminder',
  '--mode=readNoReplyAutoReminderMain',
  '--mode=bossResumeSync',
  '--mode=bossResumeSyncMain'
)

$killed = @()
Get-CimInstance Win32_Process |
  Where-Object {
    $commandLine = $_.CommandLine
    $_.Name -eq 'electron.exe' -and
    $commandLine -and
    $commandLine -like "*$ProjectRoot*" -and
    @($patterns | Where-Object { $commandLine -like "*$_*" }).Count -gt 0
  } |
  ForEach-Object {
    try {
      Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop
      $killed += $_.ProcessId
    } catch {
    }
  }

[pscustomobject]@{
  success = $true
  projectRoot = $ProjectRoot
  stoppedWorkers = $workerIds
  killedElectronPids = $killed
} | ConvertTo-Json -Compress
