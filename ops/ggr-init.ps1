param(
  [string[]]$City = @(),
  [ValidateSet('soft','strict')]
  [string]$CityMode = 'strict',
  [int]$SalaryLow = 10,
  [int]$SalaryHigh = 100,
  [ValidateSet(1,2)]
  [int]$SalaryCalculateWay = 1,
  [string[]]$WorkExp = @(),
  [string]$BlockCompanyNameRegExpStr = '',
  [switch]$EnableReliabilityProtection,
  [switch]$EnableKeywordDegradation,
  [switch]$DisableReliabilityProtection,
  [switch]$DisableKeywordDegradation,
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

function Read-JsonFileOrNull([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  try {
    $raw = Get-Content -LiteralPath $Path -Raw
    try {
      # pwsh supports -AsHashtable and returns mutable objects.
      return ($raw | ConvertFrom-Json -AsHashtable)
    } catch {
      $obj = $raw | ConvertFrom-Json
      return (ConvertTo-MutableObject $obj)
    }
  } catch {
    return $null
  }
}

function ConvertTo-MutableObject($Value) {
  if ($null -eq $Value) { return $null }
  if ($Value -is [System.Collections.IDictionary]) {
    $h = @{}
    foreach ($k in $Value.Keys) {
      $h[$k] = ConvertTo-MutableObject $Value[$k]
    }
    return $h
  }
  if ($Value -is [System.Collections.IEnumerable] -and -not ($Value -is [string])) {
    $arr = @()
    foreach ($item in $Value) {
      $arr += ,(ConvertTo-MutableObject $item)
    }
    return $arr
  }
  if ($Value -is [pscustomobject]) {
    $h = @{}
    foreach ($p in $Value.PSObject.Properties) {
      $h[$p.Name] = ConvertTo-MutableObject $p.Value
    }
    return $h
  }
  return $Value
}

function Write-JsonFile([string]$Path, $Obj) {
  $json = ''
  if ($null -eq $Obj) {
    $json = 'null'
  } elseif ($Obj -is [System.Array] -and $Obj.Count -eq 0) {
    $json = '[]'
  } else {
    $json = $Obj | ConvertTo-Json -Depth 20
    if ([string]::IsNullOrWhiteSpace($json)) {
      $json = '{}'
    }
  }
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $json, $utf8NoBom)
}

try {
  $userHome = $env:USERPROFILE
  if (-not $userHome) { throw 'USERPROFILE is not set' }

  $root = Join-Path $userHome '.geekgeekrun'
  $configDir = Join-Path $root 'config'
  $storageDir = Join-Path $root 'storage'
  Ensure-Dir $configDir
  Ensure-Dir $storageDir

  $bossPath = Join-Path $configDir 'boss.json'
  $commonPath = Join-Path $configDir 'common-job-condition-config.json'
  $targetCompaniesPath = Join-Path $configDir 'target-company-list.json'

  $boss = Read-JsonFileOrNull $bossPath
  if (-not $boss) { $boss = @{} }

  $defaultCityList = ConvertFrom-Json '["\u6df1\u5733","\u5e7f\u5dde","\u9999\u6e2f"]'
  $defaultWorkExp = ConvertFrom-Json '["1\u5e74\u4ee5\u4e0b","1-3\u5e74"]'
  $defaultBlockCompanyPattern = ConvertFrom-Json '"\u5916\u5305|\u6d3e\u9063|\u4eba\u529b\u8d44\u6e90|\u52b3\u52a1|\u730e\u5934|\u4f01\u4e1a\u670d\u52a1\u5916\u5305|\u4fe1\u606f\u6280\u672f\u5916\u5305"'
  $includeKeywords = ConvertFrom-Json '["LLM","\u5927\u6a21\u578b","Agent","AI Agent","RAG","NLP","\u667a\u80fd\u4f53","AIGC","\u751f\u6210\u5f0fAI","\u6a21\u578b\u5e94\u7528","\u63a8\u7406\u4f18\u5316","\u6a21\u578b\u90e8\u7f72","\u5fae\u8c03","LoRA","QLoRA","\u5411\u91cf\u6570\u636e\u5e93","\u77e5\u8bc6\u5e93"]'
  $excludeKeywords = ConvertFrom-Json '["\u9500\u552e","\u552e\u524d","\u89e3\u51b3\u65b9\u6848","\u4ea7\u54c1\u7ecf\u7406","\u8fd0\u8425","\u6570\u636e\u6807\u6ce8","\u5b9e\u65bd\u987e\u95ee","\u7eafCV","\u63a8\u8350\u7cfb\u7edf","\u5e7f\u544a\u7b97\u6cd5","\u5b66\u672f\u7814\u7a76\u4e3a\u4e3b"]'

  $reliabilityEnabled = $true
  if ($DisableReliabilityProtection) {
    $reliabilityEnabled = $false
  } elseif ($EnableReliabilityProtection) {
    $reliabilityEnabled = $true
  }

  $keywordDegradationEnabled = $true
  if ($DisableKeywordDegradation) {
    $keywordDegradationEnabled = $false
  } elseif ($EnableKeywordDegradation) {
    $keywordDegradationEnabled = $true
  }

  # Opinionated defaults for OpenClaw "out of box" usage.
  $boss.cityMode = $CityMode
  if ($City.Count -le 0) {
    $City = @($defaultCityList)
  }
  if ($City.Count -gt 0) {
    $boss.expectCityList = @($City | Where-Object { $_ -and $_.Trim() } | ForEach-Object { $_.Trim() } | Select-Object -Unique)
  } elseif (-not $boss.expectCityList) {
    $boss.expectCityList = @()
  }
  $boss.expectCityNotMatchStrategy = 3
  $boss.strategyScopeOptionWhenMarkJobCityNotMatch = 2

  $boss.expectSalaryLow = $SalaryLow
  $boss.expectSalaryHigh = $SalaryHigh
  $boss.expectSalaryCalculateWay = $SalaryCalculateWay
  $boss.expectSalaryNotMatchStrategy = 3
  $boss.strategyScopeOptionWhenMarkSalaryNotMatch = 2

  if ($WorkExp.Count -le 0) {
    $WorkExp = @($defaultWorkExp)
  }
  $boss.expectWorkExpList = @($WorkExp | Where-Object { $_ -and $_.Trim() } | ForEach-Object { $_.Trim() } | Select-Object -Unique)
  $boss.expectWorkExpNotMatchStrategy = 3
  $boss.strategyScopeOptionWhenMarkJobWorkExpNotMatch = 2

  if (-not $BlockCompanyNameRegExpStr) {
    $BlockCompanyNameRegExpStr = $defaultBlockCompanyPattern
  }
  $boss.blockCompanyNameRegExpStr = $BlockCompanyNameRegExpStr
  $boss.blockCompanyNameRegMatchStrategy = 3

  # Normalize combine-filter config structure (must be arrays, not objects).
  $boss.combineRecommendJobFilterType = 1
  $boss.anyCombineRecommendJobFilter = @{
    cityList = @()
    salaryList = @()
    experienceList = @()
    degreeList = @()
    scaleList = @()
    industryList = @()
  }
  $boss.staticCombineRecommendJobFilterConditions = @()
  $boss.isSkipEmptyConditionForCombineRecommendJobFilter = $false

  # Combined matching as the default keyword mode.
  $boss.combinedMatching = @{
    enabled = $true
    includeKeywords = @{
      title = @($includeKeywords)
      positionType = @($includeKeywords)
      description = @($includeKeywords)
    }
    excludeKeywords = @{
      title = @($excludeKeywords)
      positionType = @($excludeKeywords)
      description = @($excludeKeywords)
    }
    synonymGroups = @()
    scoreThreshold = 1
    fieldWeights = @{
      title = 1
      positionType = 1
      description = 1
      regex = 0.5
    }
  }

  if (-not $boss.reliabilityProtection) { $boss.reliabilityProtection = @{} }
  $boss.reliabilityProtection.enabled = $reliabilityEnabled
  $boss.reliabilityProtection.unreliableThreshold = 10
  $boss.reliabilityProtection.actionOnThreshold = 'skipSource'

  if (-not $boss.searchKeywordDegradation) { $boss.searchKeywordDegradation = @{} }
  $boss.searchKeywordDegradation.enabled = $keywordDegradationEnabled
  $boss.searchKeywordDegradation.degradationThreshold = 10
  $boss.searchKeywordDegradation.actionOnDegradation = 'skipKeyword'

  # Ensure minimal required keys exist (keep existing values if present).
  $boss.jobSourceList = @(@{ type = 'expect'; enabled = $true })
  if (-not $boss.fieldsForUseCommonConfig) { $boss.fieldsForUseCommonConfig = @{} }

  if ((-not (Test-Path -LiteralPath $bossPath)) -or $Force) {
    Write-JsonFile $bossPath $boss
  } else {
    # Merge-write: only overwrite the file with updated boss object.
    Write-JsonFile $bossPath $boss
  }

  # Make sure the other config files exist. Their defaults are created lazily by runtime,
  # but pre-creating them improves "out of box" behavior for OpenClaw.
  if ((-not (Test-Path -LiteralPath $commonPath)) -or $Force) {
    Write-JsonFile $commonPath (@{})
  }
  if ((-not (Test-Path -LiteralPath $targetCompaniesPath)) -or $Force) {
    Write-JsonFile $targetCompaniesPath (@())
  }

  Write-JsonResult @{
    ok = $true
    action = 'init'
    runtimeRoot = $root
    configDir = $configDir
    storageDir = $storageDir
    bossConfig = @{
      cityMode = $boss.cityMode
      expectCityList = $boss.expectCityList
      expectSalaryLow = $boss.expectSalaryLow
      expectSalaryHigh = $boss.expectSalaryHigh
      expectSalaryCalculateWay = $boss.expectSalaryCalculateWay
      expectWorkExpList = $boss.expectWorkExpList
      blockCompanyNameRegExpStr = $boss.blockCompanyNameRegExpStr
      combinedMatching = $boss.combinedMatching
      reliabilityProtection = $boss.reliabilityProtection
      searchKeywordDegradation = $boss.searchKeywordDegradation
    }
  }
} catch {
  Write-JsonResult @{
    ok = $false
    action = 'init'
    error = $_.Exception.Message
  }
  exit 1
}
