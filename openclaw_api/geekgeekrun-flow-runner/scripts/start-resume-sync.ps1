param(
  [string]$ConfigPatchJson,
  [string]$ConfigPatchFile
)

$ErrorActionPreference = 'Stop'

$StartFlowScript = Join-Path $PSScriptRoot 'start-flow.ps1'
& $StartFlowScript -Flow 'resume-sync' -ConfigPatchJson $ConfigPatchJson -ConfigPatchFile $ConfigPatchFile
