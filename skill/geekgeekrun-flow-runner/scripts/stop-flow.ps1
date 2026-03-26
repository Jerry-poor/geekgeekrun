param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('auto-chat', 'rechat', 'resume-sync')]
  [string]$Flow
)

$ErrorActionPreference = 'Stop'

$ProjectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$DaemonClient = Join-Path $ProjectRoot 'skill\geekgeekrun-flow-runner\scripts\daemon-client.mjs'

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

[pscustomobject]@{
  success = $true
  flow = $Flow
  projectRoot = $ProjectRoot
  workerId = $WorkerId
  stoppedViaDaemon = $StoppedViaDaemon
  killedElectronPids = $killed
} | ConvertTo-Json -Compress
