param(
  [string]$CookieHeader,
  [string]$CookieHeaderFile,
  [string]$Url = 'https://www.zhipin.com',
  [string]$OutPath = "$env:USERPROFILE\.geekgeekrun\storage\boss-cookies.json",
  [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Write-JsonResult {
  param([hashtable]$Payload)
  $Payload | ConvertTo-Json -Depth 10 -Compress
}

function Ensure-Dir([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) {
    New-Item -ItemType Directory -Force -Path $Path | Out-Null
  }
}

try {
  if (-not $CookieHeader -and $CookieHeaderFile) {
    if (-not (Test-Path -LiteralPath $CookieHeaderFile)) { throw "CookieHeaderFile not found: $CookieHeaderFile" }
    $CookieHeader = (Get-Content -LiteralPath $CookieHeaderFile -Raw).Trim()
  }
  if (-not $CookieHeader) { throw 'CookieHeader is empty' }

  if ((Test-Path -LiteralPath $OutPath) -and (-not $Force)) {
    # Do not overwrite silently.
    Write-JsonResult @{
      ok = $false
      action = 'cookie-import'
      error = 'OutPath already exists. Re-run with -Force to overwrite.'
      outPath = $OutPath
    }
    exit 1
  }

  $pairs = $CookieHeader -split ';' | ForEach-Object { $_.Trim() } | Where-Object { $_ }
  $cookies = @()
  foreach ($p in $pairs) {
    $kv = $p -split '=', 2
    if ($kv.Count -lt 2) { continue }
    $name = $kv[0].Trim()
    $value = $kv[1]
    if (-not $name) { continue }
    $cookies += [ordered]@{
      name = $name
      value = $value
      url = $Url
      path = '/'
    }
  }

  if ($cookies.Count -le 0) { throw 'Parsed 0 cookies from CookieHeader' }

  Ensure-Dir (Split-Path -Parent $OutPath)
  ($cookies | ConvertTo-Json -Depth 6) | Set-Content -LiteralPath $OutPath -Encoding UTF8

  Write-JsonResult @{
    ok = $true
    action = 'cookie-import'
    wrote = $cookies.Count
    outPath = $OutPath
    url = $Url
  }
} catch {
  Write-JsonResult @{
    ok = $false
    action = 'cookie-import'
    error = $_.Exception.Message
  }
  exit 1
}

