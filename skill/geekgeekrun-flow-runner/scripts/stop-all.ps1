param()

$ErrorActionPreference = 'Stop'

$ProjectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$DaemonClient = Join-Path $ProjectRoot 'skill\geekgeekrun-flow-runner\scripts\daemon-client.mjs'
$SummaryScript = Join-Path $ProjectRoot 'skill\geekgeekrun-flow-runner\scripts\get-run-stop-summary.py'

$workerIds = @()
$workerRunInfoList = @()
try {
  $statusJson = & node $DaemonClient get-status 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $statusJson) {
    throw 'daemon get-status failed'
  }
  $status = $statusJson | ConvertFrom-Json
  if ($status.workers) {
    $workerRunInfoList = @(
      $status.workers | ForEach-Object {
        $flow = switch ($_.workerId) {
          'geekAutoStartWithBossMain' { 'auto-chat' }
          'readNoReplyAutoReminderMain' { 'rechat' }
          'bossResumeSyncMain' { 'resume-sync' }
          default { '' }
        }
        $runRecordArg = @($_.args | Where-Object { $_ -like '--run-record-id=*' }) | Select-Object -First 1
        $runRecordId = $null
        if ($runRecordArg) {
          $runRecordId = [int]($runRecordArg -replace '^--run-record-id=', '')
        }
        [pscustomobject]@{
          workerId = $_.workerId
          flow = $flow
          runRecordId = $runRecordId
        }
      }
    )
    $workerIds = @($workerRunInfoList | ForEach-Object { $_.workerId })
  }
} catch {
  $workerIds = @()
  $workerRunInfoList = @()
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

[object[]]$RunSummaries = @()
foreach ($workerRunInfo in $workerRunInfoList) {
  if (-not $workerRunInfo.flow) {
    continue
  }
  try {
    $summaryArgs = @($SummaryScript, '--flow', $workerRunInfo.flow)
    if ($workerRunInfo.runRecordId) {
      $summaryArgs += @('--run-record-id', [string]$workerRunInfo.runRecordId)
    }
    $summaryJson = & python $summaryArgs
    if ($LASTEXITCODE -eq 0 -and $summaryJson) {
      $RunSummaries += ($summaryJson | ConvertFrom-Json -Depth 8)
    }
  } catch {
  }
}

[pscustomobject]@{
  success = $true
  projectRoot = $ProjectRoot
  stoppedWorkers = $workerIds
  killedElectronPids = $killed
  runSummaries = $RunSummaries
} | ConvertTo-Json -Depth 8
