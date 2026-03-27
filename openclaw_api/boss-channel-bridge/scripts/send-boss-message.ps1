param(
  [Parameter(Mandatory = $true)]
  [string]$Text,
  [string]$EncryptJobId = "",
  [string]$EncryptBossId = "",
  [string]$BossName = "",
  [string]$BrandName = "",
  [string]$PositionName = ""
)

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$client = Join-Path $scriptDir "boss-channel-client.mjs"
$payload = @{
  text = $Text
  encryptJobId = $EncryptJobId
  encryptBossId = $EncryptBossId
  bossName = $BossName
  brandName = $BrandName
  positionName = $PositionName
} | ConvertTo-Json -Compress

node $client "boss.channel.sendMessage" $payload
