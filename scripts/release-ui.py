from pathlib import Path
base=Path(__file__).parent
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
s=s.replace('Press Edit in Claude to prepare it.','Attach the planned media in the dashboard.').replace('Fix the ? items (Edit in Claude can prepare media), then press Save to re-check.','Fix the flagged items, then press Save to re-check.')
s=s.replace("h('button',{disabled:busy,onclick:()=>claude(p.key,{key:p.key},err)},'Edit in Claude')","D.storageMode==='sqlite'?'':h('button',{disabled:busy,onclick:()=>claude(p.key,{key:p.key},err)},'Edit in Claude')")
s=s.replace("h('button',{disabled:busy,onclick:()=>claude(p.key,vals(),err)},'Edit in Claude')","D.storageMode==='sqlite'?'':h('button',{disabled:busy,onclick:()=>claude(p.key,vals(),err)},'Edit in Claude')")
s=s.replace("h('div',{class:'tabs',role:'tablist'},...tabs.map","h('div',{class:'tabs',role:'tablist','aria-label':'Content OS navigation'},...tabs.map")
s=s.replace("</style></head><body><main>",r"""
/* Workspace shell: desktop side navigation and compact mobile tabs. */
main{max-width:1440px}
@media(min-width:1050px){
#app{display:grid;grid-template-columns:196px minmax(0,1fr);column-gap:24px;align-items:start;grid-auto-rows:min-content}
#app>.top{grid-column:1;grid-row:1/span 99;position:sticky;top:20px;display:flex;flex-direction:column;align-items:stretch;margin:0}
#app>.top .tabs{display:flex;flex-direction:column;flex-wrap:nowrap;background:var(--surface);padding:7px;gap:4px}
#app>.top .tab{text-align:left;padding:9px 12px;width:100%}
#app>:not(.top){grid-column:2;min-width:0}
#app>.top .send{width:100%}
}
@media(max-width:1049px){.top .tabs{max-width:100%;gap:3px}.top .tab{flex:0 1 auto}}
.metric,.card{transition:border-color .2s,box-shadow .2s}.metric:hover,.card:hover{border-color:color-mix(in srgb,var(--ink) 20%,var(--line))}
@media(prefers-reduced-motion:no-preference){#app>.command-metrics{animation:appear .24s ease-out}@keyframes appear{from{opacity:.65;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}}
</style></head><body><main>""")
p.write_text(s,encoding='utf-8')
p=base/'agent.ps1';s=p.read_text(encoding='utf-8-sig')
start=s.index('# 3. Posts still waiting for Send')
s=s[:start]+r"""# 3. Read reminders from the authoritative local SQLite database, not the Markdown export.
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
"""
p.write_text(s,encoding='utf-8-sig')
print('Responsive workspace navigation and SQLite reminders installed')
