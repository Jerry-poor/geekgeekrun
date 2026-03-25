param(
  [string]$ComposeFile = "C:\Users\greed\openclaw_isolated\compose.yml",
  [string]$GatewayTokenFile = "H:\openclaw_state\gateway.token",
  [string]$NodeStateDir = "H:\openclaw_node",
  [string]$DisplayName = "Kalo-Win-Node",
  [int]$GatewayTimeoutSeconds = 60,
  [int]$NodeTimeoutSeconds = 60,
  [switch]$OpenUi
)

$ErrorActionPreference = "Stop"

function Write-Json($obj) {
  $obj | ConvertTo-Json -Depth 10 -Compress
}

function Test-CommandExists([string]$name) {
  return [bool](Get-Command $name -ErrorAction SilentlyContinue)
}

function Get-RunningNodeHostProcess() {
  # Best-effort detection: look for a process whose command line contains "openclaw node run".
  Get-CimInstance Win32_Process |
    Where-Object {
      $_.CommandLine -and $_.CommandLine -like "*openclaw node run*" -and $_.CommandLine -like "*--port 18789*"
    } |
    Select-Object -First 1
}

function Start-NodeHost([string]$token, [string]$stateDir, [string]$displayName, [string]$logDir) {
  New-Item -ItemType Directory -Force -Path $logDir | Out-Null
  $stdout = Join-Path $logDir "stdout.log"
  $stderr = Join-Path $logDir "stderr.log"

  $cmd = @(
    "set OPENCLAW_STATE_DIR=$stateDir",
    "set OPENCLAW_GATEWAY_TOKEN=$token",
    "cd /d $PWD",
    "npx openclaw node run --host 127.0.0.1 --port 18789 --display-name $displayName"
  ) -join "&& "

  $p = Start-Process -FilePath "cmd.exe" -ArgumentList @("/c", $cmd) -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
  $pidFile = Join-Path $logDir "node-host.pid"
  Set-Content -Path $pidFile -Value $p.Id -Encoding ascii
  return $p.Id
}

function Wait-ForGatewayReady([int]$timeoutSeconds) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $lastErr = $null
  while ((Get-Date) -lt $deadline) {
    try {
      $out = docker exec openclaw node /app/openclaw.mjs health --json 2>$null
      if ($LASTEXITCODE -eq 0 -and $out) { return $true }
    } catch {
      $lastErr = $_.Exception.Message
    }
    Start-Sleep -Milliseconds 500
  }
  throw "OpenClaw gateway not ready within ${timeoutSeconds}s. Last error: $lastErr"
}

function Wait-ForNodeConnected([int]$timeoutSeconds) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  $last = $null
  while ((Get-Date) -lt $deadline) {
    try {
      $last = docker exec openclaw node /app/openclaw.mjs nodes status 2>$null
      $text = ($last -join "`n")
      # Remove ANSI color codes if present.
      $text = $text -replace "`e\\[[0-9;]*m", ""
      # Some shells/tooling can return a non-zero exit code even when status text is printed.
      if ($text -like "*Connected:*1*") { return $true }
    } catch {}
    Start-Sleep -Milliseconds 700
  }
  $text = ($last -join "`n") -replace "`e\\[[0-9;]*m", ""
  throw "Node host did not connect within ${timeoutSeconds}s. Last nodes status: $text"
}

if (-not (Test-CommandExists "docker")) { throw "docker not found on PATH" }
if (-not (Test-Path -LiteralPath $ComposeFile)) { throw "compose file not found: $ComposeFile" }
if (-not (Test-CommandExists "npx")) { throw "npx not found on PATH" }
if (-not (Test-Path -LiteralPath $GatewayTokenFile)) { throw "gateway token file not found: $GatewayTokenFile" }
if (-not (Test-Path -LiteralPath $NodeStateDir)) { New-Item -ItemType Directory -Force -Path $NodeStateDir | Out-Null }

$runtimeDir = Join-Path $PWD ".runtime"
$nodeLogDir = Join-Path $runtimeDir "openclaw-node"
New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null

# 1) Start/ensure the gateway stack.
# docker compose often writes progress to stderr; in PowerShell that can become error records.
# Run via cmd.exe and redirect to NUL to keep output clean and avoid false failures.
& cmd.exe /c ("docker compose -f `"$ComposeFile`" up -d >NUL 2>NUL")
if ($LASTEXITCODE -ne 0) { throw "docker compose up failed with exit code $LASTEXITCODE" }
[void](Wait-ForGatewayReady -timeoutSeconds $GatewayTimeoutSeconds)

# 2) Start/ensure node host is running.
$existing = Get-RunningNodeHostProcess
$nodePid = $null
$startedNode = $false
if ($existing) {
  $nodePid = $existing.ProcessId
} else {
  $token = (Get-Content -LiteralPath $GatewayTokenFile -Raw).Trim()
  $nodePid = Start-NodeHost -token $token -stateDir $NodeStateDir -displayName $DisplayName -logDir $nodeLogDir
  $startedNode = $true
}

# 3) Wait for the node to be connected.
[void](Wait-ForNodeConnected -timeoutSeconds $NodeTimeoutSeconds)

if ($OpenUi) { Start-Process "http://127.0.0.1:18789" | Out-Null }

Write-Json @{
  ok = $true
  gateway = @{
    composeFile = $ComposeFile
    url = "http://127.0.0.1:18789"
  }
  nodeHost = @{
    running = $true
    started = $startedNode
    pid = $nodePid
    stateDir = $NodeStateDir
    logDir = $nodeLogDir
  }
}
