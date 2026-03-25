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

function Get-FileTailStrings {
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

function Get-ManagedBootstrapProcess {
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
    $p = Get-Process -Id $pidValue -ErrorAction Stop
    $procInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $pidValue" -ErrorAction SilentlyContinue
    $commandLine = if ($procInfo) { [string]$procInfo.CommandLine } else { '' }
    if (-not $commandLine -or $commandLine -notlike '*corepack pnpm@8.15.9 install*') {
      Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
      return $null
    }
    return $p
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

  $managed = Get-ManagedBootstrapProcess -PidFile $pidFile
  $running = ($null -ne $managed)
  $processName = if ($running) { $managed.ProcessName } else { $null }
  $pidValue = if ($running) { $managed.Id } else { $null }

  $workspaceLinked = Test-Path -LiteralPath (Join-Path $repoRoot 'node_modules\@geekgeekrun\utils')
  $nodeModulesExists = Test-Path -LiteralPath (Join-Path $repoRoot 'node_modules')

  Write-JsonResult @{
    ok = $true
    action = 'bootstrap-status'
    pid = $pidValue
    running = $running
    processName = $processName
    nodeModulesExists = $nodeModulesExists
    workspaceLinked = $workspaceLinked
    stdoutLog = $stdoutLog
    stderrLog = $stderrLog
    stateFile = $stateFile
    stdoutTail = (Get-FileTailStrings -Path $stdoutLog -Lines 40)
    stderrTail = (Get-FileTailStrings -Path $stderrLog -Lines 40)
  }
} catch {
  Write-JsonResult @{
    ok = $false
    action = 'bootstrap-status'
    error = $_.Exception.Message
  }
  exit 1
}
