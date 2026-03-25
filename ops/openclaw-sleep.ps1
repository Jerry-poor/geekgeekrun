param(
  [string]$ComposeFile = "C:\Users\greed\openclaw_isolated\compose.yml",
  [string]$NodePidFile = "F:\Git\geekgeekrun\.runtime\openclaw-node\node-host.pid",
  [switch]$Down
)

$ErrorActionPreference = "Stop"

function Write-Json($obj) {
  $obj | ConvertTo-Json -Depth 10 -Compress
}

function Stop-NodeHostByPidFile([string]$pidFile) {
  if (-not (Test-Path -LiteralPath $pidFile)) { return $false }
  $pidRaw = (Get-Content -LiteralPath $pidFile -Raw).Trim()
  if (-not $pidRaw) { return $false }
  $pid = [int]$pidRaw
  $p = Get-Process -Id $pid -ErrorAction SilentlyContinue
  if (-not $p) { return $false }
  Stop-Process -Id $pid -Force
  return $true
}

$stopped = Stop-NodeHostByPidFile -pidFile $NodePidFile

$gateway = $null
if ($Down) {
  if (Test-Path -LiteralPath $ComposeFile) {
    & cmd.exe /c ("docker compose -f `"$ComposeFile`" down >NUL 2>NUL")
    if ($LASTEXITCODE -ne 0) { throw "docker compose down failed with exit code $LASTEXITCODE" }
    $gateway = "down"
  } else {
    $gateway = "compose-missing"
  }
} else {
  $gateway = "left-running"
}

Write-Json @{
  ok = $true
  nodeHostStopped = $stopped
  gateway = $gateway
}
