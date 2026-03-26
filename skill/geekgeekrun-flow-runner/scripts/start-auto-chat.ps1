param(
  [string]$ConfigPatchJson,
  [string]$ConfigPatchFile,
  [string]$UserDataDir,
  [ValidateSet('full', 'cookies-only', 'none', '')]
  [string]$SessionInjectionMode
)

$ErrorActionPreference = 'Stop'

$StartFlowScript = Join-Path $PSScriptRoot 'start-flow.ps1'
& $StartFlowScript -Flow 'auto-chat' -ConfigPatchJson $ConfigPatchJson -ConfigPatchFile $ConfigPatchFile -UserDataDir $UserDataDir -SessionInjectionMode $SessionInjectionMode
