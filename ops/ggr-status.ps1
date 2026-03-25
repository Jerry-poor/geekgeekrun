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

function Get-LogTail {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Path,
    [int]$Tail = 20
  )

  if (-not (Test-Path -LiteralPath $Path)) {
    return [string[]]@()
  }

  return [string[]](Get-Content -LiteralPath $Path -Tail $Tail)
}

try {
  $repoRoot = Get-RepoRoot
  $runtimeRoot = Join-Path $repoRoot '.runtime'
  $logRoot = Join-Path $runtimeRoot 'logs'
  $pidFile = Join-Path $runtimeRoot 'ggr-core.pid'
  $stateFile = Join-Path $runtimeRoot 'ggr-core.state.json'
  $stdoutLog = Join-Path $logRoot 'ggr-core.stdout.log'
  $stderrLog = Join-Path $logRoot 'ggr-core.stderr.log'

  $existing = Get-ManagedProcess -PidFile $pidFile
  $state = $null
  if (Test-Path -LiteralPath $stateFile) {
    try {
      $state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
    } catch {
      $state = $null
    }
  }

  $payload = @{
    ok = $true
    action = 'status'
    running = ($null -ne $existing)
    pid = if ($null -ne $existing) { $existing.Id } else { $null }
    processName = if ($null -ne $existing) { $existing.ProcessName } else { $null }
    runtimeRoot = $runtimeRoot
    pidFile = $pidFile
    stateFile = $stateFile
    stdoutLog = $stdoutLog
    stderrLog = $stderrLog
    state = $state
    stdoutTail = Get-LogTail -Path $stdoutLog
    stderrTail = Get-LogTail -Path $stderrLog
  }

  Write-JsonResult $payload
} catch {
  Write-JsonResult @{
    ok = $false
    action = 'status'
    running = $false
    error = $_.Exception.Message
  }
  exit 1
}
