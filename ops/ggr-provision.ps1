param(
  [switch]$WakeOpenClaw,
  [switch]$OpenUi,
  [switch]$SkipBootstrap,
  [switch]$SkipInit,
  [switch]$SkipRestart,
  [switch]$SkipStatus,
  [int]$BootstrapWaitSeconds = 600,
  [int]$BootstrapPollSeconds = 3,
  [string]$CookieHeader,
  [string]$CookieHeaderFile,
  [switch]$ForceCookie,
  [switch]$ForceInit
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Write-JsonResult {
  param(
    [Parameter(Mandatory = $true)]
    [hashtable]$Payload
  )

  $Payload | ConvertTo-Json -Depth 12 -Compress
}

function Invoke-JsonScript {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ScriptPath,
    [string[]]$Arguments = @()
  )

  $output = & powershell -NoProfile -ExecutionPolicy Bypass -File $ScriptPath @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Subcommand failed: $ScriptPath"
  }

  if (-not $output) {
    throw "Subcommand returned empty output: $ScriptPath"
  }

  try {
    return ($output | ConvertFrom-Json)
  } catch {
    throw "Subcommand returned non-JSON output: $ScriptPath"
  }
}

function Get-PropValue {
  param(
    $Object,
    [Parameter(Mandatory = $true)]
    [string]$Name,
    $Default = $null
  )

  if ($null -eq $Object) { return $Default }
  $prop = $Object.PSObject.Properties[$Name]
  if ($null -eq $prop) { return $Default }
  return $prop.Value
}

function Wait-BootstrapFinish {
  param(
    [Parameter(Mandatory = $true)]
    [string]$StatusScriptPath,
    [Parameter(Mandatory = $true)]
    [int]$TimeoutSeconds,
    [Parameter(Mandatory = $true)]
    [int]$PollSeconds
  )

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $last = $null

  while ((Get-Date) -lt $deadline) {
    $last = Invoke-JsonScript -ScriptPath $StatusScriptPath
    if (-not (Get-PropValue -Object $last -Name 'ok' -Default $false)) {
      throw "bootstrap-status returned ok=false"
    }

    $running = [bool](Get-PropValue -Object $last -Name 'running' -Default $false)
    if (-not $running) {
      return [ordered]@{
        ok = $true
        timedOut = $false
        status = $last
      }
    }

    Start-Sleep -Seconds $PollSeconds
  }

  return [ordered]@{
    ok = $false
    timedOut = $true
    error = "Bootstrap still running after ${TimeoutSeconds}s"
    status = $last
  }
}

try {
  if ($BootstrapWaitSeconds -lt 10) {
    throw 'BootstrapWaitSeconds must be >= 10'
  }
  if ($BootstrapPollSeconds -lt 1) {
    throw 'BootstrapPollSeconds must be >= 1'
  }

  $openclawWakeScript = Join-Path $PSScriptRoot 'openclaw-wake.ps1'
  $bootstrapScript = Join-Path $PSScriptRoot 'ggr-bootstrap.ps1'
  $bootstrapStatusScript = Join-Path $PSScriptRoot 'ggr-bootstrap-status.ps1'
  $initScript = Join-Path $PSScriptRoot 'ggr-init.ps1'
  $cookieImportScript = Join-Path $PSScriptRoot 'ggr-cookie-import.ps1'
  $restartScript = Join-Path $PSScriptRoot 'ggr-restart.ps1'
  $statusScript = Join-Path $PSScriptRoot 'ggr-status.ps1'

  $steps = [ordered]@{}

  if ($WakeOpenClaw) {
    $wakeArgs = @()
    if ($OpenUi) { $wakeArgs += '-OpenUi' }
    $steps.openclawWake = Invoke-JsonScript -ScriptPath $openclawWakeScript -Arguments $wakeArgs
    if (-not (Get-PropValue -Object $steps.openclawWake -Name 'ok' -Default $false)) {
      throw 'openclaw wake failed'
    }
  }

  if (-not $SkipBootstrap) {
    $bootstrap = Invoke-JsonScript -ScriptPath $bootstrapScript
    $steps.bootstrap = $bootstrap

    if (-not (Get-PropValue -Object $bootstrap -Name 'ok' -Default $false)) {
      throw 'bootstrap failed'
    }

    $needsWait = $false
    if ([bool](Get-PropValue -Object $bootstrap -Name 'started' -Default $false)) {
      $needsWait = $true
    }
    if ([bool](Get-PropValue -Object $bootstrap -Name 'alreadyRunning' -Default $false)) {
      $needsWait = $true
    }

    if ($needsWait) {
      $waitResult = Wait-BootstrapFinish -StatusScriptPath $bootstrapStatusScript -TimeoutSeconds $BootstrapWaitSeconds -PollSeconds $BootstrapPollSeconds
      $steps.bootstrapWait = $waitResult
      if (-not $waitResult.ok) {
        throw $waitResult.error
      }
    } else {
      $steps.bootstrapWait = [ordered]@{
        ok = $true
        skipped = $true
        reason = 'alreadyBootstrapped'
      }
    }
  } else {
    $steps.bootstrap = [ordered]@{
      ok = $true
      skipped = $true
      reason = 'SkipBootstrap'
    }
    $steps.bootstrapWait = [ordered]@{
      ok = $true
      skipped = $true
      reason = 'SkipBootstrap'
    }
  }

  if (-not $SkipInit) {
    $initArgs = @()
    if ($ForceInit) { $initArgs += '-Force' }
    $steps.init = Invoke-JsonScript -ScriptPath $initScript -Arguments $initArgs
    if (-not (Get-PropValue -Object $steps.init -Name 'ok' -Default $false)) {
      throw 'init failed'
    }
  } else {
    $steps.init = [ordered]@{
      ok = $true
      skipped = $true
      reason = 'SkipInit'
    }
  }

  $hasCookieInput = [bool]$CookieHeader -or [bool]$CookieHeaderFile
  if ($hasCookieInput) {
    $cookieArgs = @()
    if ($CookieHeader) {
      $cookieArgs += '-CookieHeader'
      $cookieArgs += $CookieHeader
    }
    if ($CookieHeaderFile) {
      $cookieArgs += '-CookieHeaderFile'
      $cookieArgs += $CookieHeaderFile
    }
    if ($ForceCookie) { $cookieArgs += '-Force' }

    $steps.cookieImport = Invoke-JsonScript -ScriptPath $cookieImportScript -Arguments $cookieArgs
    if (-not (Get-PropValue -Object $steps.cookieImport -Name 'ok' -Default $false)) {
      throw 'cookie import failed'
    }
  } else {
    $steps.cookieImport = [ordered]@{
      ok = $true
      skipped = $true
      reason = 'NoCookieInput'
    }
  }

  if (-not $SkipRestart) {
    $steps.restart = Invoke-JsonScript -ScriptPath $restartScript
    if (-not (Get-PropValue -Object $steps.restart -Name 'ok' -Default $false)) {
      throw 'restart failed'
    }
  } else {
    $steps.restart = [ordered]@{
      ok = $true
      skipped = $true
      reason = 'SkipRestart'
    }
  }

  if (-not $SkipStatus) {
    $steps.status = Invoke-JsonScript -ScriptPath $statusScript
    if (-not (Get-PropValue -Object $steps.status -Name 'ok' -Default $false)) {
      throw 'status failed'
    }
  } else {
    $steps.status = [ordered]@{
      ok = $true
      skipped = $true
      reason = 'SkipStatus'
    }
  }

  Write-JsonResult @{
    ok = $true
    action = 'provision'
    steps = $steps
  }
} catch {
  Write-JsonResult @{
    ok = $false
    action = 'provision'
    error = $_.Exception.Message
    steps = if ($steps) { $steps } else { [ordered]@{} }
  }
  exit 1
}
