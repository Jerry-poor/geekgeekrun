param(
  [string]$SkillName = 'geekgeekrun-flow-runner',
  [ValidateSet('push', 'pull')]
  [string]$Direction = 'push',
  [switch]$Watch,
  [switch]$DeleteExtra = $true,
  [int]$WatchDebounceMs = 400
)

$ErrorActionPreference = 'Stop'

$RepoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$MainSkillRoot = Join-Path $RepoRoot "skill\$SkillName"
$OpenClawSkillRoot = Join-Path $RepoRoot "openclaw_api\$SkillName"
$SourceRoot = if ($Direction -eq 'pull') { $OpenClawSkillRoot } else { $MainSkillRoot }
$TargetRoot = if ($Direction -eq 'pull') { $MainSkillRoot } else { $OpenClawSkillRoot }
$ExcludedDirNames = @('__pycache__')
$ExcludedFileExtensions = @('.pyc')

function Get-NormalizedRelativePath {
  param(
    [Parameter(Mandatory = $true)]
    [string]$BasePath,
    [Parameter(Mandatory = $true)]
    [string]$FullPath
  )

  $normalizedBasePath = [System.IO.Path]::GetFullPath($BasePath)
  if (-not $normalizedBasePath.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
    $normalizedBasePath += [System.IO.Path]::DirectorySeparatorChar
  }
  $baseUri = [System.Uri]$normalizedBasePath
  $fullUri = [System.Uri]([System.IO.Path]::GetFullPath($FullPath))
  $relative = $baseUri.MakeRelativeUri($fullUri).ToString()
  return [System.Uri]::UnescapeDataString($relative) -replace '\\', '/'
}

function Test-RelativePathExcluded {
  param(
    [string]$RelativePath,
    [bool]$IsDirectory
  )

  if ([string]::IsNullOrWhiteSpace($RelativePath) -or $RelativePath -eq '.') {
    return $false
  }

  $segments = $RelativePath -split '[\\/]'
  foreach ($segment in $segments) {
    if ($ExcludedDirNames -contains $segment) {
      return $true
    }
  }

  if (-not $IsDirectory) {
    $extension = [System.IO.Path]::GetExtension($RelativePath)
    if ($ExcludedFileExtensions -contains $extension) {
      return $true
    }
  }

  return $false
}

function Get-IncludedDirectories {
  param(
    [string]$RootPath
  )

  $result = @()
  if (-not (Test-Path -LiteralPath $RootPath)) {
    return $result
  }

  $result += [pscustomobject]@{
    FullName = $RootPath
    RelativePath = '.'
  }

  Get-ChildItem -LiteralPath $RootPath -Directory -Recurse | ForEach-Object {
    $relative = Get-NormalizedRelativePath -BasePath $RootPath -FullPath $_.FullName
    if (-not (Test-RelativePathExcluded -RelativePath $relative -IsDirectory $true)) {
      $result += [pscustomobject]@{
        FullName = $_.FullName
        RelativePath = $relative
      }
    }
  }

  return $result
}

function Get-IncludedFiles {
  param(
    [string]$RootPath
  )

  if (-not (Test-Path -LiteralPath $RootPath)) {
    return @()
  }

  return @(
    Get-ChildItem -LiteralPath $RootPath -File -Recurse | Where-Object {
      $relative = Get-NormalizedRelativePath -BasePath $RootPath -FullPath $_.FullName
      -not (Test-RelativePathExcluded -RelativePath $relative -IsDirectory $false)
    } | ForEach-Object {
      $relative = Get-NormalizedRelativePath -BasePath $RootPath -FullPath $_.FullName
      [pscustomobject]@{
        FullName = $_.FullName
        RelativePath = $relative
      }
    }
  )
}

function Sync-SkillMirror {
  if (-not (Test-Path -LiteralPath $SourceRoot)) {
    throw "source skill path not found: $SourceRoot"
  }

  if (-not (Test-Path -LiteralPath $TargetRoot)) {
    New-Item -ItemType Directory -Path $TargetRoot -Force | Out-Null
  }

  $sourceDirectories = @(Get-IncludedDirectories -RootPath $SourceRoot | Sort-Object RelativePath)
  $sourceFiles = @(Get-IncludedFiles -RootPath $SourceRoot | Sort-Object RelativePath)
  $sourceFileMap = @{}
  foreach ($file in $sourceFiles) {
    $sourceFileMap[$file.RelativePath] = $file
  }

  $createdDirs = New-Object System.Collections.Generic.List[string]
  $copiedFiles = New-Object System.Collections.Generic.List[string]
  $deletedEntries = New-Object System.Collections.Generic.List[string]

  foreach ($dir in $sourceDirectories) {
    if ($dir.RelativePath -eq '.') {
      continue
    }
    $targetDir = Join-Path $TargetRoot ($dir.RelativePath -replace '/', '\')
    if (-not (Test-Path -LiteralPath $targetDir)) {
      New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
      $createdDirs.Add($dir.RelativePath)
    }
  }

  foreach ($file in $sourceFiles) {
    $targetFile = Join-Path $TargetRoot ($file.RelativePath -replace '/', '\')
    $targetParent = Split-Path -Parent $targetFile
    if (-not (Test-Path -LiteralPath $targetParent)) {
      New-Item -ItemType Directory -Path $targetParent -Force | Out-Null
    }
    Copy-Item -LiteralPath $file.FullName -Destination $targetFile -Force
    $copiedFiles.Add($file.RelativePath)
  }

  if ($DeleteExtra) {
    $targetFiles = @(Get-IncludedFiles -RootPath $TargetRoot)
    foreach ($targetFile in $targetFiles) {
      if (-not $sourceFileMap.ContainsKey($targetFile.RelativePath)) {
        Remove-Item -LiteralPath $targetFile.FullName -Force -ErrorAction Stop
        $deletedEntries.Add($targetFile.RelativePath)
      }
    }

    $targetDirectories = @(Get-IncludedDirectories -RootPath $TargetRoot | Sort-Object RelativePath -Descending)
    $sourceDirSet = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($dir in $sourceDirectories) {
      [void]$sourceDirSet.Add($dir.RelativePath)
    }

    foreach ($targetDir in $targetDirectories) {
      if ($targetDir.RelativePath -eq '.') {
        continue
      }
      if (-not $sourceDirSet.Contains($targetDir.RelativePath) -and (Test-Path -LiteralPath $targetDir.FullName)) {
        $children = Get-ChildItem -LiteralPath $targetDir.FullName -Force
        if (@($children).Count -eq 0) {
          Remove-Item -LiteralPath $targetDir.FullName -Force -ErrorAction Stop
          $deletedEntries.Add("$($targetDir.RelativePath)/")
        }
      }
    }
  }

  [pscustomobject]@{
    success = $true
    skill = $SkillName
    direction = $Direction
    sourceRoot = $SourceRoot
    targetRoot = $TargetRoot
    createdDirectories = @($createdDirs)
    copiedFiles = @($copiedFiles)
    deletedEntries = @($deletedEntries)
    copiedFileCount = $copiedFiles.Count
    deletedEntryCount = $deletedEntries.Count
    syncedAt = (Get-Date).ToUniversalTime().ToString('o')
  }
}

$initialResult = Sync-SkillMirror
$initialResult | ConvertTo-Json -Depth 6

if (-not $Watch) {
  return
}

$watcher = New-Object System.IO.FileSystemWatcher
$watcher.Path = $SourceRoot
$watcher.IncludeSubdirectories = $true
$watcher.EnableRaisingEvents = $true
$watcher.NotifyFilter = [System.IO.NotifyFilters]'FileName, DirectoryName, LastWrite, CreationTime'

$script:SyncPending = $false
$script:LastEventAt = $null

$markPending = {
  $script:SyncPending = $true
  $script:LastEventAt = Get-Date
}

$subscriptions = @(
  Register-ObjectEvent -InputObject $watcher -EventName Changed -Action $markPending,
  Register-ObjectEvent -InputObject $watcher -EventName Created -Action $markPending,
  Register-ObjectEvent -InputObject $watcher -EventName Deleted -Action $markPending,
  Register-ObjectEvent -InputObject $watcher -EventName Renamed -Action $markPending
)

try {
  while ($true) {
    Start-Sleep -Milliseconds 200
    if (-not $script:SyncPending -or -not $script:LastEventAt) {
      continue
    }
    $elapsedMs = ((Get-Date) - $script:LastEventAt).TotalMilliseconds
    if ($elapsedMs -lt $WatchDebounceMs) {
      continue
    }
    $script:SyncPending = $false
    $result = Sync-SkillMirror
    $result | ConvertTo-Json -Depth 6
  }
} finally {
  foreach ($subscription in $subscriptions) {
    try {
      Unregister-Event -SubscriptionId $subscription.Id -ErrorAction SilentlyContinue
    } catch {
    }
  }
  $watcher.Dispose()
}
