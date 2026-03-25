Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Write-JsonResult {
  param(
    [Parameter(Mandatory = $true)]
    [hashtable]$Payload
  )

  $Payload | ConvertTo-Json -Depth 6 -Compress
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
    return Get-Process -Id $pidValue -ErrorAction Stop
  } catch {
    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
    return $null
  }
}

function Get-FileTail {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Path,
    [int]$Lines = 40
  )

  if (-not (Test-Path -LiteralPath $Path)) {
    return $null
  }

  try {
    return @(Get-Content -LiteralPath $Path -Tail $Lines | ForEach-Object { [string]$_ })
  } catch {
    return $null
  }
}

function Test-BootstrapInstallRunning {
  param(
    [Parameter(Mandatory = $true)]
    [int]$PidValue,
    [Parameter(Mandatory = $true)]
    [string]$PidFile
  )

  try {
    $null = Get-Process -Id $PidValue -ErrorAction Stop
    $procInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $PidValue" -ErrorAction SilentlyContinue
    $commandLine = if ($procInfo) { [string]$procInfo.CommandLine } else { '' }
    if (-not $commandLine -or $commandLine -notlike '*corepack pnpm@8.15.9 install*') {
      Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
      return $false
    }
    return $true
  } catch {
    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
    return $false
  }
}

try {
  $repoRoot = Get-RepoRoot
  $runtimeRoot = Join-Path $repoRoot '.runtime'
  $logRoot = Join-Path $runtimeRoot 'logs'
  $pidFile = Join-Path $runtimeRoot 'ggr-core.pid'
  $stateFile = Join-Path $runtimeRoot 'ggr-core.state.json'
  $stdoutLog = Join-Path $logRoot 'ggr-core.stdout.log'
  $stderrLog = Join-Path $logRoot 'ggr-core.stderr.log'
  $stdinLog = Join-Path $runtimeRoot 'ggr-core.stdin'

  Ensure-Directory -Path $runtimeRoot
  Ensure-Directory -Path $logRoot

  $bootstrapPidFile = Join-Path $runtimeRoot 'ggr-bootstrap.pid'
  if (Test-Path -LiteralPath $bootstrapPidFile) {
    $rawBootstrapPid = (Get-Content -LiteralPath $bootstrapPidFile -Raw).Trim()
    $bootstrapPidValue = 0
    if ([int]::TryParse($rawBootstrapPid, [ref]$bootstrapPidValue)) {
      if (Test-BootstrapInstallRunning -PidValue $bootstrapPidValue -PidFile $bootstrapPidFile) {
        Write-JsonResult @{
          ok = $false
          action = 'start'
          started = $false
          error = 'Bootstrap (dependency install) is still running. Wait for it to finish, then start again.'
          bootstrapRunning = $true
          bootstrapPid = $bootstrapPidValue
          bootstrapStatusScript = (Join-Path $repoRoot 'ops\ggr-bootstrap-status.ps1')
        }
        exit 1
      }
    } else {
      Remove-Item -LiteralPath $bootstrapPidFile -Force -ErrorAction SilentlyContinue
    }
  }

  $nodeModules = Join-Path $repoRoot 'node_modules'
  if (-not (Test-Path -LiteralPath $nodeModules)) {
    Write-JsonResult @{
      ok = $false
      action = 'start'
      started = $false
      error = 'Dependencies are not installed (node_modules missing). Run bootstrap first.'
      needsBootstrap = $true
      bootstrapScript = (Join-Path $repoRoot 'ops\ggr-bootstrap.ps1')
      bootstrapCommand = 'powershell -NoProfile -ExecutionPolicy Bypass -File F:\Git\geekgeekrun\ops\ggr-bootstrap.ps1'
    }
    exit 1
  }

  $existing = Get-ManagedProcess -PidFile $pidFile
  if ($null -ne $existing) {
    Write-JsonResult @{
      ok = $true
      action = 'start'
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

  $nodeCommand = Get-Command node -ErrorAction Stop
  $argList = @(
    './packages/run-core-of-geek-auto-start-chat-with-boss/daemon-main.mjs'
  )

  # daemon-main.mjs spawns a child process with stdio: ['inherit', ...].
  # When we redirect stdout/stderr, the default stdin handle can be invalid,
  # causing the child spawn to fail immediately. Provide a valid stdin file.
  if (-not (Test-Path -LiteralPath $stdinLog)) {
    Set-Content -LiteralPath $stdinLog -Value '' -NoNewline
  }

  $process = Start-Process `
    -FilePath $nodeCommand.Source `
    -ArgumentList $argList `
    -WorkingDirectory $repoRoot `
    -RedirectStandardInput $stdinLog `
    -RedirectStandardOutput $stdoutLog `
    -RedirectStandardError $stderrLog `
    -PassThru

  Set-Content -LiteralPath $pidFile -Value $process.Id -NoNewline

  Start-Sleep -Milliseconds 1200
  $stillRunning = $false
  try {
    $null = Get-Process -Id $process.Id -ErrorAction Stop
    $stillRunning = $true
  } catch {
    $stillRunning = $false
  }

  $state = @{
    pid = $process.Id
    startedAt = (Get-Date).ToString('o')
    command = $nodeCommand.Source
    args = $argList
    workdir = $repoRoot
    stdoutLog = $stdoutLog
    stderrLog = $stderrLog
  }
  Set-Content -LiteralPath $stateFile -Value ($state | ConvertTo-Json -Depth 6)

  if (-not $stillRunning) {
    Write-JsonResult @{
      ok = $false
      action = 'start'
      started = $false
      error = 'geekgeekrun-core exited immediately after start. See stderrTail.'
      pid = $process.Id
      runtimeRoot = $runtimeRoot
      stdoutLog = $stdoutLog
      stderrLog = $stderrLog
      stateFile = $stateFile
      stderrTail = (Get-FileTail -Path $stderrLog -Lines 60)
    }
    exit 1
  }

  Write-JsonResult @{
    ok = $true
    action = 'start'
    started = $true
    alreadyRunning = $false
    pid = $process.Id
    processName = $process.ProcessName
    runtimeRoot = $runtimeRoot
    stdoutLog = $stdoutLog
    stderrLog = $stderrLog
    stateFile = $stateFile
  }
} catch {
  Write-JsonResult @{
    ok = $false
    action = 'start'
    started = $false
    error = $_.Exception.Message
  }
  exit 1
}
