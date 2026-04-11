param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('auto-chat', 'rechat', 'resume-sync')]
  [string]$Flow,
  [Nullable[int]]$RunRecordIdOverride = $null
)

$ErrorActionPreference = 'Stop'

$ProjectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$DaemonClient = Join-Path $PSScriptRoot 'daemon-client.mjs'
$SummaryScript = Join-Path $PSScriptRoot 'get-run-stop-summary.py'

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

function New-EmptyRunSummary {
  param(
    [string]$SummaryFlow,
    [Nullable[int]]$SummaryRunRecordId
  )

  return [pscustomobject]@{
    success = $true
    flow = $SummaryFlow
    runRecordId = $SummaryRunRecordId
    summaryStats = [pscustomobject]@{
      viewedTotal = 0
      greetedTotal = 0
      skippedOnlyTotal = 0
      greetedAndSkippedTotal = 0
      greetRate = 0
      uniqueViewedCompanies = 0
      uniqueGreetedCompanies = 0
      uniqueGreetedBosses = 0
      latestViewedAt = $null
      latestGreetedAt = $null
    }
    summaryPreview = [pscustomobject]@{
      greetedJobsTop = @()
      skippedJobsTop = @()
    }
    viewedJobs = [pscustomobject]@{
      total = 0
      items = @()
    }
    greetedJobs = [pscustomobject]@{
      total = 0
      items = @()
    }
  }
}

function New-UnavailableRunSummary {
  param(
    [string]$SummaryFlow,
    [Nullable[int]]$SummaryRunRecordId,
    [string]$SummaryError,
    [object[]]$SummaryDiagnostics = @()
  )

  return [pscustomobject]@{
    success = $false
    flow = $SummaryFlow
    runRecordId = $SummaryRunRecordId
    summaryAvailable = $false
    summaryError = $SummaryError
    summaryDiagnostics = $SummaryDiagnostics
    summaryStats = [pscustomobject]@{
      viewedTotal = $null
      greetedTotal = $null
      skippedOnlyTotal = $null
      greetedAndSkippedTotal = $null
      greetRate = $null
      uniqueViewedCompanies = $null
      uniqueGreetedCompanies = $null
      uniqueGreetedBosses = $null
      latestViewedAt = $null
      latestGreetedAt = $null
    }
    summaryPreview = [pscustomobject]@{
      greetedJobsTop = @()
      skippedJobsTop = @()
    }
    viewedJobs = [pscustomobject]@{
      total = $null
      items = @()
    }
    greetedJobs = [pscustomobject]@{
      total = $null
      items = @()
    }
  }
}

function Get-RunSummary {
  param(
    [string]$SummaryFlow,
    [Nullable[int]]$SummaryRunRecordId,
    [string]$SummaryScriptPath
  )

  if (-not $SummaryRunRecordId) {
    return New-EmptyRunSummary -SummaryFlow $SummaryFlow -SummaryRunRecordId $SummaryRunRecordId
  }

  $launchers = @(
    @('python'),
    @('py', '-3')
  )
  $attempts = 0
  $maxAttempts = 3
  $lastError = $null
  $diagnostics = @()
  $summaryCommandTimeoutMs = 15000

  while ($attempts -lt $maxAttempts) {
    $attempts += 1
    foreach ($launcher in $launchers) {
      try {
        $summaryArgs = @($SummaryScriptPath, '--flow', $SummaryFlow, '--run-record-id', [string]$SummaryRunRecordId)
        $launcherArgs = @()
        if ($launcher.Length -gt 1) {
          $launcherArgs = @($launcher[1..($launcher.Length - 1)])
        }
        $allArgs = @($summaryArgs)
        if ($launcherArgs.Count -gt 0) {
          $allArgs = @($launcherArgs + $allArgs)
        }
        $escapedArgs = foreach ($arg in $allArgs) {
          if ($arg -match '[\s"]') {
            '"' + ($arg -replace '"', '\"') + '"'
          } else {
            $arg
          }
        }
        $launcherCommand = Get-Command $launcher[0] -ErrorAction Stop
        $launcherPath = $launcherCommand.Source
        if ($launcher[0] -eq 'python') {
          $raw = (& $launcherPath @allArgs 2>&1) | ForEach-Object {
            if ($_ -is [System.Management.Automation.ErrorRecord]) {
              $_.ToString()
            } else {
              [string]$_
            }
          }
          $stdout = ($raw -join [System.Environment]::NewLine)
          $stderr = ''
          $exitCode = $LASTEXITCODE
        } else {
          $stdoutPath = [System.IO.Path]::GetTempFileName()
          $stderrPath = [System.IO.Path]::GetTempFileName()
          $process = Start-Process `
            -FilePath $launcherPath `
            -ArgumentList $allArgs `
            -NoNewWindow `
            -PassThru `
            -RedirectStandardOutput $stdoutPath `
            -RedirectStandardError $stderrPath

          try {
            Wait-Process -Id $process.Id -Timeout ([math]::Ceiling($summaryCommandTimeoutMs / 1000)) -ErrorAction Stop
          } catch {
            try {
              Stop-Process -Id $process.Id -Force -ErrorAction Stop
            } catch {
            }
            throw "summary command timed out via '$($launcher -join ' ')': timeoutMs=$summaryCommandTimeoutMs"
          }

          $stdout = [System.IO.File]::ReadAllText($stdoutPath)
          $stderr = [System.IO.File]::ReadAllText($stderrPath)
          $exitCode = $process.ExitCode
        }
        $summaryJson = @($stdout.Trim(), $stderr.Trim()) | Where-Object { $_ } | Select-Object -First 1
        $combinedOutput = (@($stdout.Trim(), $stderr.Trim()) | Where-Object { $_ }) -join [System.Environment]::NewLine
        $diagnostics += [pscustomobject]@{
          attempt = $attempts
          launcher = ($launcher -join ' ')
          exitCode = $exitCode
          output = $combinedOutput
        }
        if ($exitCode -ne 0) {
          throw "summary command failed via '$($launcher -join ' ')': exit=$exitCode output=$combinedOutput"
        }
        if (-not $summaryJson) {
          throw "summary command returned empty output via '$($launcher -join ' ')'"
        }

        $parsed = $summaryJson | ConvertFrom-Json
        if ($null -eq $parsed.summaryAvailable) {
          $parsed | Add-Member -NotePropertyName summaryAvailable -NotePropertyValue $true
        }
        return $parsed
      } catch {
        $lastError = $_.Exception.Message
      } finally {
        foreach ($tempPath in @($stdoutPath, $stderrPath)) {
          if ($tempPath -and (Test-Path -LiteralPath $tempPath)) {
            Remove-Item -LiteralPath $tempPath -Force -ErrorAction SilentlyContinue
          }
        }
      }
    }

    if ($attempts -lt $maxAttempts) {
      Start-Sleep -Milliseconds 500
    }
  }

  return New-UnavailableRunSummary `
    -SummaryFlow $SummaryFlow `
    -SummaryRunRecordId $SummaryRunRecordId `
    -SummaryError $lastError `
    -SummaryDiagnostics $diagnostics
}

$RunRecordId = $null
if ($RunRecordIdOverride) {
  $RunRecordId = $RunRecordIdOverride
} else {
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
}

$StoppedViaDaemon = $false
try {
  & node $DaemonClient stop-worker $WorkerId 2>$null | Out-Null
} catch {
}

try {
  $postStopStatusJson = & node $DaemonClient get-status 2>$null
  if ($LASTEXITCODE -eq 0 -and $postStopStatusJson) {
    $postStopStatus = $postStopStatusJson | ConvertFrom-Json
    $remainingWorker = @($postStopStatus.workers | Where-Object { $_.workerId -eq $WorkerId }) | Select-Object -First 1
    $StoppedViaDaemon = ($null -eq $remainingWorker)
  }
} catch {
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

[object]$RunSummary = Get-RunSummary `
  -SummaryFlow $Flow `
  -SummaryRunRecordId $RunRecordId `
  -SummaryScriptPath $SummaryScript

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
