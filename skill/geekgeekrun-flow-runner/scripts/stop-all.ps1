param()

$ErrorActionPreference = 'Stop'

$ProjectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$DaemonClient = Join-Path $ProjectRoot 'skill\geekgeekrun-flow-runner\scripts\daemon-client.mjs'
$SummaryScript = Join-Path $ProjectRoot 'skill\geekgeekrun-flow-runner\scripts\get-run-stop-summary.py'
$StopRequestedAt = (Get-Date).ToUniversalTime().ToString('o')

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
          userMode = switch ($_.workerId) {
            'geekAutoStartWithBossMain' { 'geekAutoStartWithBoss' }
            'readNoReplyAutoReminderMain' { 'readNoReplyAutoReminder' }
            'bossResumeSyncMain' { 'bossResumeSync' }
            default { '' }
          }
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

$patterns = @(
  '--mode=launchDaemon',
  '--mode=geekAutoStartWithBoss',
  '--mode=geekAutoStartWithBossMain',
  '--mode=readNoReplyAutoReminder',
  '--mode=readNoReplyAutoReminderMain',
  '--mode=bossResumeSync',
  '--mode=bossResumeSyncMain'
)

$matchedProcesses = @(
  Get-CimInstance Win32_Process |
    Where-Object {
      $commandLine = $_.CommandLine
      $_.Name -eq 'electron.exe' -and
      $commandLine -and
      $commandLine -like "*$ProjectRoot*" -and
      @($patterns | Where-Object { $commandLine -like "*$_*" }).Count -gt 0
    }
)

foreach ($workerRunInfo in $workerRunInfoList) {
  if ($workerRunInfo.runRecordId -or -not $workerRunInfo.userMode) {
    continue
  }
  $creationTimes = @(
    $matchedProcesses |
      Where-Object {
        $_.CommandLine -and (
          $_.CommandLine -like "*--mode=$($workerRunInfo.userMode)*" -or
          $_.CommandLine -like "*--mode=$($workerRunInfo.workerId)*"
        )
      } |
      ForEach-Object {
        try {
          if ($_.CreationDate) {
            [System.Management.ManagementDateTimeConverter]::ToDateTime($_.CreationDate)
          }
        } catch {
        }
      } |
      Where-Object { $_ -is [datetime] }
  )
  if (@($creationTimes).Count -gt 0) {
    $workerRunInfo | Add-Member -NotePropertyName fallbackStartedAt -NotePropertyValue (
      ($creationTimes | Sort-Object | Select-Object -First 1).ToUniversalTime().ToString('o')
    ) -Force
  }
}

Start-Sleep -Seconds 2

$killed = @()
$matchedProcesses |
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
    } elseif ($workerRunInfo.fallbackStartedAt) {
      $summaryArgs += @('--started-at', [string]$workerRunInfo.fallbackStartedAt, '--stopped-at', $StopRequestedAt)
    }
    $summaryOutput = (& python $summaryArgs 2>&1) | ForEach-Object {
      if ($_ -is [System.Management.Automation.ErrorRecord]) {
        $_.ToString()
      } else {
        [string]$_
      }
    }
    $summaryJson = ($summaryOutput -join [System.Environment]::NewLine).Trim()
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
