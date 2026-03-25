Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Write-JsonResult {
  param(
    [Parameter(Mandatory = $true)]
    [hashtable]$Payload
  )

  $Payload | ConvertTo-Json -Depth 8 -Compress
}

function Get-RepoRoot {
  return [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
}

function Ensure-Directory {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Path
  )

  if (-not (Test-Path -LiteralPath $Path)) {
    New-Item -ItemType Directory -Path $Path | Out-Null
  }
}

function Get-ManagedProcess {
  param(
    [Parameter(Mandatory = $true)]
    [string]$PidFile
  )

  if (-not (Test-Path -LiteralPath $PidFile)) {
    return $null
  }

  $rawPid = (Get-Content -LiteralPath $PidFile -Raw).Trim()
  if (-not $rawPid) {
    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
    return $null
  }

  $pidValue = 0
  if (-not [int]::TryParse($rawPid, [ref]$pidValue)) {
    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
    return $null
  }

  try {
    $process = Get-Process -Id $pidValue -ErrorAction Stop
    $procInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $pidValue" -ErrorAction SilentlyContinue
    $commandLine = if ($procInfo) { [string]$procInfo.CommandLine } else { '' }
    if (-not $commandLine -or $commandLine -notlike '*corepack pnpm@8.15.9 install*') {
      Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
      return $null
    }
    return $process
  } catch {
    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
    return $null
  }
}

try {
  $repoRoot = Get-RepoRoot
  $runtimeRoot = Join-Path $repoRoot '.runtime'
  $logRoot = Join-Path $runtimeRoot 'logs'
  $pidFile = Join-Path $runtimeRoot 'ggr-bootstrap.pid'
  $stateFile = Join-Path $runtimeRoot 'ggr-bootstrap.state.json'
  $stdoutLog = Join-Path $logRoot 'ggr-bootstrap.stdout.log'
  $stderrLog = Join-Path $logRoot 'ggr-bootstrap.stderr.log'

  Ensure-Directory -Path $runtimeRoot
  Ensure-Directory -Path $logRoot

  $nodeModules = Join-Path $repoRoot 'node_modules'
  $workspaceLinked = Test-Path -LiteralPath (Join-Path $repoRoot 'node_modules\@geekgeekrun\utils')
  if ((Test-Path -LiteralPath $nodeModules) -and $workspaceLinked) {
    Write-JsonResult @{
      ok = $true
      action = 'bootstrap'
      alreadyBootstrapped = $true
      started = $false
      runtimeRoot = $runtimeRoot
    }
    exit 0
  }

  $existing = Get-ManagedProcess -PidFile $pidFile
  if ($null -ne $existing) {
    Write-JsonResult @{
      ok = $true
      action = 'bootstrap'
      started = $false
      alreadyRunning = $true
      pid = $existing.Id
      processName = $existing.ProcessName
      runtimeRoot = $runtimeRoot
      stdoutLog = $stdoutLog
      stderrLog = $stderrLog
      stateFile = $stateFile
    }
    exit 0
  }

  $corepack = Get-Command corepack -ErrorAction SilentlyContinue
  if (-not $corepack) {
    Write-JsonResult @{
      ok = $false
      action = 'bootstrap'
      started = $false
      error = 'corepack not found. Install Node.js with Corepack or run pnpm install manually.'
      recommendedCommand = 'corepack pnpm@8.15.9 install'
    }
    exit 1
  }

  # Run pnpm install in the background to avoid OpenClaw tool timeouts.
  $cmd = @(
    "cd /d `"$repoRoot`"",
    "corepack pnpm@8.15.9 install"
  ) -join "&& "

  $process = Start-Process `
    -FilePath "cmd.exe" `
    -ArgumentList @("/c", $cmd) `
    -WorkingDirectory $repoRoot `
    -RedirectStandardOutput $stdoutLog `
    -RedirectStandardError $stderrLog `
    -PassThru

  Set-Content -LiteralPath $pidFile -Value $process.Id -NoNewline

  $state = @{
    pid = $process.Id
    startedAt = (Get-Date).ToString('o')
    command = 'cmd.exe'
    args = @('/c', $cmd)
    workdir = $repoRoot
    stdoutLog = $stdoutLog
    stderrLog = $stderrLog
  }
  Set-Content -LiteralPath $stateFile -Value ($state | ConvertTo-Json -Depth 6)

  Write-JsonResult @{
    ok = $true
    action = 'bootstrap'
    started = $true
    alreadyRunning = $false
    pid = $process.Id
    processName = $process.ProcessName
    runtimeRoot = $runtimeRoot
    stdoutLog = $stdoutLog
    stderrLog = $stderrLog
    stateFile = $stateFile
    note = 'Install runs in background. Re-run ggr-start after bootstrap completes.'
  }
} catch {
  Write-JsonResult @{
    ok = $false
    action = 'bootstrap'
    started = $false
    error = $_.Exception.Message
  }
  exit 1
}
