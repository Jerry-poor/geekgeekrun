param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('auto-chat', 'rechat', 'resume-sync')]
  [string]$Flow
)

$ErrorActionPreference = 'Stop'

$ProjectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$DaemonClient = Join-Path $ProjectRoot 'skill\geekgeekrun-flow-runner\scripts\daemon-client.mjs'
$SummaryScript = Join-Path $ProjectRoot 'skill\geekgeekrun-flow-runner\scripts\get-run-stop-summary.py'

$WorkerId = switch ($Flow) {
  'auto-chat' { 'geekAutoStartWithBossMain' }
  'rechat' { 'readNoReplyAutoReminderMain' }
  'resume-sync' { 'bossResumeSyncMain' }
}

$UserMode = switch ($Flow) {
  'auto-chat' { 'geekAutoStartWithBoss' }
  'rechat' { 'readNoReplyAutoReminder' }
  'resume-sync' { 'bossResumeSync' }
}

$RunRecordId = $null
try {
  $statusJson = & node $DaemonClient get-status 2>$null
  if ($LASTEXITCODE -eq 0 -and $statusJson) {
    $status = $statusJson | ConvertFrom-Json
    $targetWorker = @($status.workers | Where-Object { $_.workerId -eq $WorkerId }) | Select-Object -First 1
    if ($targetWorker -and $targetWorker.args) {
      $runRecordArg = @($targetWorker.args | Where-Object { $_ -like '--run-record-id=*' }) | Select-Object -First 1
      if ($runRecordArg) {
        $RunRecordId = [int]($runRecordArg -replace '^--run-record-id=', '')
      }
    }
  }
} catch {
  $RunRecordId = $null
}

$StoppedViaDaemon = $false
try {
  & node $DaemonClient stop-worker $WorkerId 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "daemon stop-worker failed for $WorkerId"
  }
  $StoppedViaDaemon = $true
} catch {
  $StoppedViaDaemon = $false
}

Start-Sleep -Seconds 2

$patterns = @("--mode=$UserMode", "--mode=$WorkerId")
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

[object]$RunSummary = $null
try {
  $summaryArgs = @($SummaryScript, '--flow', $Flow)
  if ($RunRecordId) {
    $summaryArgs += @('--run-record-id', [string]$RunRecordId)
  }
  $summaryJson = & python $summaryArgs
  if ($LASTEXITCODE -eq 0 -and $summaryJson) {
    $RunSummary = $summaryJson | ConvertFrom-Json -Depth 8
  }
} catch {
  $RunSummary = $null
}

[pscustomobject]@{
  success = $true
  flow = $Flow
  projectRoot = $ProjectRoot
  workerId = $WorkerId
  runRecordId = $RunRecordId
  stoppedViaDaemon = $StoppedViaDaemon
  killedElectronPids = $killed
  runSummary = $RunSummary
} | ConvertTo-Json -Depth 8
