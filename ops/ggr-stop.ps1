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

try {
  $repoRoot = Get-RepoRoot
  $runtimeRoot = Join-Path $repoRoot '.runtime'
  $pidFile = Join-Path $runtimeRoot 'ggr-core.pid'
  $stateFile = Join-Path $runtimeRoot 'ggr-core.state.json'

  $existing = Get-ManagedProcess -PidFile $pidFile
  if ($null -eq $existing) {
    Write-JsonResult @{
      ok = $true
      action = 'stop'
      stopped = $false
      notRunning = $true
      runtimeRoot = $runtimeRoot
      stateFile = $stateFile
    }
    exit 0
  }

  $oldPid = $existing.Id
  Stop-Process -Id $oldPid -Force -ErrorAction Stop

  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue

  $state = @{
    pid = $oldPid
    stoppedAt = (Get-Date).ToString('o')
    action = 'stop'
  }
  Set-Content -LiteralPath $stateFile -Value ($state | ConvertTo-Json -Depth 6)

  Write-JsonResult @{
    ok = $true
    action = 'stop'
    stopped = $true
    notRunning = $false
    pid = $oldPid
    stateFile = $stateFile
  }
} catch {
  Write-JsonResult @{
    ok = $false
    action = 'stop'
    stopped = $false
    error = $_.Exception.Message
  }
  exit 1
}
