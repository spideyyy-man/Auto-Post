# LinkedIn agent: the single entry point for the "LinkedIn agent" scheduled task (Sundays 10:00, daily 19:00)
# and for clicks on its notifications (they call this script through the linkedin-agent: URL scheme).
#   -Action auto    decide what is needed (scheduled task default)
#   -Action review  open Claude Code already running /linkedin
#   -Action export  open LinkedIn's analytics page in the logged-in Chrome, so the user can click Export
#   -Action approve open the approval page (scripts/approve.mjs): each post as it will go out, Send / Don't send
#   -Action edit -Post <key, e.g. 1b>  started only by the approval page: interactive Claude on that one post, in the
#                   window the page opened; the page moves on to the next post when this exits
#   -Action draft -Post <projects.md row>  like edit, for a new suggestion about that project
#   -Action plan    started by "Suggest posts" on the approval page: Claude headless writes suggestions for the
#                   next free slots into brain\week.md (no Uplika, cannot publish)
#   -Action send -Post <data\outbox file>  started only by the approval page after the user confirmed Send:
#                   Claude headless with only Uplika's upload, publish and read tools schedules exactly that file
# The refresh it starts can never publish: Uplika is disallowed and dontAsk denies anything not listed.
param([string]$Action = 'auto', [string]$Post = '')

$LI = 'D:\spideyy\Marketing Content\linkedin'
$Exports = "$LI\data\exports"
$Week = "$LI\brain\week.md"
$Report = "$LI\brain\report.md"
$Done = "$Exports\last-refresh.txt"   # LastWriteTime (ticks) of the export whose refresh finished
$Downloads = Join-Path $env:USERPROFILE 'Downloads'
$Chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$ChromeProfile = 'D:\spideyy\.account\tools\agent-reach-home\.agent-reach\browser\profile'
$Analytics = 'https://www.linkedin.com/analytics/creator/content/'
$Action = $Action -replace '^linkedin-agent:/*', '' -replace '/+$', ''   # "linkedin-agent:review/" -> "review"
Set-Location $LI
New-Item -ItemType Directory -Force "$LI\logs" | Out-Null

function Show-Toast([string]$Title, [string]$Body, [string]$Button, [string]$Do) {
  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType = WindowsRuntime] | Out-Null
  $e = { param($s) [Security.SecurityElement]::Escape($s) }
  $click = if ($Do) { " activationType=`"protocol`" launch=`"linkedin-agent:$Do`"" } else { '' }
  $act = if ($Do) { "<actions><action content=`"$(& $e $Button)`" activationType=`"protocol`" arguments=`"linkedin-agent:$Do`"/></actions>" } else { '' }
  $doc = New-Object Windows.Data.Xml.Dom.XmlDocument
  $doc.LoadXml("<toast$click><visual><binding template=`"ToastGeneric`"><text>$(& $e $Title)</text><text>$(& $e $Body)</text></binding></visual>$act</toast>")
  $app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($doc))
}

function Get-NewestExport { Get-ChildItem $Downloads -Filter 'AggregateAnalytics_*.xlsx' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1 }
function Get-LastProcessed { Get-ChildItem $Exports -Filter '*.json' -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1 }

function Get-LastDone { if (Test-Path $Done) { [datetime][long](Get-Content $Done -TotalCount 1) } else { [datetime]::MinValue } }

# An export counts as done only once Claude has rewritten report.md, so a failed run is retried at the next run.
function Invoke-Refresh($xlsx) {
  $started = Get-Date
  $log = "$LI\logs\refresh-$(Get-Date -Format yyyy-MM-dd-HHmm).log"
  python scripts/read-export.py "$($xlsx.FullName)" 2>&1 | Out-File -Encoding utf8 $log
  if ($LASTEXITCODE -ne 0) { Show-Toast 'LinkedIn report failed' "Could not read the export. See $log" '' ''; exit 1 }
  node scripts/routine.mjs report 2>&1 | Out-File -Encoding utf8 -Append $log
  if ($LASTEXITCODE -ne 0) { Show-Toast 'LinkedIn report failed' "It will try again at the next run. See $log" '' ''; exit 1 }
  if (-not (Test-Path $Report) -or (Get-Item $Report).LastWriteTime -lt $started) {
    Show-Toast 'LinkedIn report failed' "Local reporting finished without writing the report. It will try again at the next run. See $log" '' ''; exit 1
  }
  node scripts/routine.mjs plan 2>&1 | Out-File -Encoding utf8 -Append $log
  if ($LASTEXITCODE -ne 0) { Show-Toast 'LinkedIn plan failed' "See $log" '' ''; exit 1 }
  Set-Content -Encoding ascii $Done $xlsx.LastWriteTime.Ticks
  $headline = (Select-String -Encoding UTF8 -Path "$LI\brain\report.md" -Pattern '^\*\*Headline:\*\*\s*(.+)$' | Select-Object -First 1).Matches.Groups[1].Value
  if (-not $headline) { $headline = 'Your weekly report is ready.' }
  Show-Toast 'Your LinkedIn week is ready' $headline 'Review now' 'review'
}

switch ($Action) {
  'review' { Start-Process 'node' -ArgumentList 'scripts/approve.mjs' -WorkingDirectory $LI -WindowStyle Hidden; exit 0 }
  'export' { Start-Process $Chrome -ArgumentList @("--user-data-dir=`"$ChromeProfile`"", '--no-first-run', $Analytics); exit 0 }
  'approve' { Start-Process 'node' -ArgumentList 'scripts/approve.mjs' -WorkingDirectory $LI -WindowStyle Hidden; exit 0 }
  'plan' {
    $log = "$LI\logs\plan-$(Get-Date -Format yyyy-MM-dd-HHmmss).log"
    node scripts/routine.mjs plan 2>&1 | Out-File -Encoding utf8 $log
    exit $LASTEXITCODE
  }
  { $_ -in 'edit', 'draft' } {
    $ok = if ($Action -eq 'edit') { $Post -match '^\d+[a-z]$' } else { $Post -match '^\d+$' }
    if (-not $ok) { Write-Error "Not a valid $Action target: '$Post'"; exit 2 }
    $Host.UI.RawUI.WindowTitle = "LinkedIn: $Action $Post"
    & 'D:\spideyy\spideyy.cmd' "/linkedin $Action $Post" --model sonnet --effort medium `
      --append-system-prompt 'Editing one LinkedIn post with the user, started from the approval page: the model is already chosen, skip claude-model-router.' `
      --allowedTools 'Read' 'Edit(./brain/week.md)'
    exit 0
  }
  'send' {
    $file = if ($Post -and (Test-Path $Post)) { Get-Item $Post } else { $null }
    if (-not $file -or $file.DirectoryName -ne "$LI\data\outbox" -or $file.Name -notmatch '^\d{4}-\d{2}-\d{2}-post\d+\.json$') { Write-Error "Not an approved post file: '$Post'"; exit 2 }
    $log = "$LI\logs\send-$(Get-Date -Format yyyy-MM-dd-HHmmss).log"
    $u = 'mcp__plugin_uplika_uplika__'
    & 'D:\spideyy\spideyy.cmd' -p "/linkedin send data/outbox/$($file.Name)" --model sonnet --effort medium --permission-mode dontAsk `
      --add-dir 'D:\spideyy' `
      --append-system-prompt 'Unattended send run started by the approval page after the user pressed Send and confirmed: the model is already chosen, skip claude-model-router. The working directory is already the LinkedIn brain folder: never use cd or chain commands with &&.' `
      --allowedTools 'Read' 'Edit(./data/outbox/**)' 'Edit(./brain/posts.md)' 'Edit(./brain/projects.md)' 'Bash(curl -sS -X PUT *)' `
        "${u}list_accounts" "${u}list_posts" "${u}media_presign" "${u}media_complete" "${u}publish" "${u}get_post" 2>&1 | Out-File -Encoding utf8 $log
    exit $LASTEXITCODE
  }
  'auto' { }
  default { Write-Error "Unknown action '$Action'"; exit 2 }
}

# 1. An export whose refresh has not finished is waiting in Downloads: build the report and next week's plan.
$xlsx = Get-NewestExport
$last = Get-LastProcessed
if ($xlsx -and $xlsx.LastWriteTime.Ticks -gt (Get-LastDone).Ticks) { Invoke-Refresh $xlsx; exit 0 }

# 2. The last export is a week old (or there is none): ask for one, then wait up to 30 min for it.
$lastEnd = if ($last) { [datetime]::ParseExact($last.BaseName.Split('_')[1], 'yyyy-MM-dd', $null) } else { [datetime]::MinValue }
if (((Get-Date).Date - $lastEnd).Days -gt 7) {
  Show-Toast 'Time for your LinkedIn report' 'On the analytics page, click Export and keep "Past 7 days". The report follows in a few minutes.' 'Open LinkedIn analytics' 'export'
  $started = Get-Date
  while ((Get-Date) -lt $started.AddMinutes(30)) {
    Start-Sleep -Seconds 20
    $x = Get-NewestExport
    if ($x -and $x.LastWriteTime -gt $started) { Start-Sleep -Seconds 3; Invoke-Refresh $x; exit 0 }
  }
  exit 0
}

# 3. Read reminders from the authoritative local SQLite database, not the Markdown export.
try {
  $rows = & node --disable-warning=ExperimentalWarning (Join-Path $LI 'scripts\storage-admin.mjs') reminders | ConvertFrom-Json
  $now = [DateTimeOffset]::UtcNow
  foreach ($p in @($rows)) {
    if (-not $p.date) { continue }
    $slot = [DateTimeOffset]::Parse(($p.date + 'T' + $p.time + ':00+05:30'))
    if ($slot -lt $now) { Show-Toast 'A LinkedIn draft missed its time' "$($p.project) is awaiting rescheduling. Open the Operations tab." 'Open approvals' 'approve'; break }
    if ($slot -lt $now.AddHours(30)) { Show-Toast 'LinkedIn draft due soon' "$($p.project) is awaiting approval." 'Open approvals' 'approve'; break }
  }
} catch { Write-Warning "Could not read scheduling reminders: $_" }
