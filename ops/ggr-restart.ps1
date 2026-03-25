Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Write-JsonResult {
  param(
    [Parameter(Mandatory = $true)]
    [hashtable]$Payload
  )

  $Payload | ConvertTo-Json -Depth 8 -Compress
}

function Invoke-JsonScript {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ScriptPath
  )

  $raw = & powershell -NoProfile -ExecutionPolicy Bypass -File $ScriptPath
  if ($LASTEXITCODE -ne 0) {
    throw "Subcommand failed: $ScriptPath"
  }

  return $raw | ConvertFrom-Json
}

try {
  $stopScript = Join-Path $PSScriptRoot 'ggr-stop.ps1'
  $startScript = Join-Path $PSScriptRoot 'ggr-start.ps1'

  $stopResult = Invoke-JsonScript -ScriptPath $stopScript
  $startResult = Invoke-JsonScript -ScriptPath $startScript

  Write-JsonResult @{
    ok = ($stopResult.ok -and $startResult.ok)
    action = 'restart'
    restarted = [bool]$startResult.ok
    stop = $stopResult
    start = $startResult
    pid = $startResult.pid
  }
} catch {
  Write-JsonResult @{
    ok = $false
    action = 'restart'
    restarted = $false
    error = $_.Exception.Message
  }
  exit 1
}
