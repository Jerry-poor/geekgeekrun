param(
  [int]$WindowMinutes = 5,
  [int]$Top = 30,
  [int]$Recent = 20,
  [switch]$Json
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-RepoRoot {
  return [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
}

$repoRoot = Get-RepoRoot
$node = (Get-Command node -ErrorAction Stop).Source
$script = Join-Path $repoRoot 'ops\ggr-report.mjs'

$args = @(
  $script,
  '--windowMinutes', $WindowMinutes,
  '--top', $Top,
  '--recent', $Recent
)
if ($Json) {
  $args += '--json'
}

& $node @args
exit $LASTEXITCODE
