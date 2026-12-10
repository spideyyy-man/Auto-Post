# Run only explicitly approved queue entries; never auto-approve drafts.
$ErrorActionPreference = 'Stop'
$LI = Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $LI
New-Item -ItemType Directory -Force (Join-Path $LI 'logs') | Out-Null
$log = Join-Path $LI 'logs\maintenance.log'
function Log([string]$message) { Add-Content -LiteralPath $log -Value "$(Get-Date -Format o) $message" }
function Invoke-Node([string[]]$Arguments) {
  $old = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $lines = & node --disable-warning=ExperimentalWarning @Arguments 2>&1
    $code = $LASTEXITCODE
    if($code -ne 0){ throw ('Node exited {0}: {1}' -f $code,($lines -join ' ')) }
    return ($lines -join [Environment]::NewLine)
  } finally { $ErrorActionPreference = $old }
}
function Notify-Alerts {
  $ids = @(ConvertFrom-Json (Invoke-Node @((Join-Path $PSScriptRoot 'operations.mjs'),'alerts')))
  $ids = @($ids | Where-Object { $_ })
  $stamp = Join-Path $LI 'data\notified-alerts.json'
  $previous = @()
  if(Test-Path -LiteralPath $stamp){ try{$previous=@(Get-Content -LiteralPath $stamp -Raw | ConvertFrom-Json)}catch{} }
  $new = @($ids | Where-Object { $_ -notin $previous })
  if($new.Count -eq 0){return}
  try{
    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType = WindowsRuntime] | Out-Null
    $doc = New-Object Windows.Data.Xml.Dom.XmlDocument
    $doc.LoadXml(('<toast activationType="protocol" launch="linkedin-agent:approve"><visual><binding template="ToastGeneric"><text>LinkedIn Content OS</text><text>{0} new operational alerts. Open the Operations tab to review.</text></binding></visual></toast>' -f $new.Count))
    $app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($doc))
    ConvertTo-Json -InputObject @($ids) | Set-Content -LiteralPath $stamp -Encoding UTF8
    Log "Submitted $($new.Count) new alert notifications."
  }catch{Log ('Windows toast unavailable: '+$_.Exception.Message)}
}
try {
  $result = Invoke-Node @((Join-Path $PSScriptRoot 'schedule-worker.mjs'))
  if($result){Log $result}
  $listener = Get-NetTCPConnection -LocalPort 4517 -State Listen -ErrorAction SilentlyContinue
  $argsList=@((Join-Path $PSScriptRoot 'operations.mjs'))
  if($listener){$argsList+='--no-move'}
  $summary = (Invoke-Node $argsList) | ConvertFrom-Json
  Log "Maintenance: $($summary.moves.Count) draft moves, $($summary.alerts) unread alerts"
  Notify-Alerts
  exit 0
} catch { Log $_.Exception.Message; exit 1 }
