"""Typography and UX copy only. No server, browser, provider or data mutations."""
from pathlib import Path
import datetime, json, shutil, re, subprocess
p=Path(__file__).resolve().parent
files=["content-os-experience-v2.html","studio-workspace-server.mjs","studio-workspace-client.js","studio-workspace-core.mjs","test-experience-v2.mjs"]
original={name:(p/name).read_text(encoding="utf8") for name in files}
s=original[files[0]]
assert "/* Studio typography v3 */" not in s
assert "const names=" in s
# Text styling only; no grid, spacing layout, motion or interaction properties.
typography="""
/* Studio typography v3: system-native type, relative sizing, clear reading hierarchy. */
:root{
  --font-text:"Segoe UI Variable Text","Segoe UI",-apple-system,BlinkMacSystemFont,system-ui,sans-serif;
  --font-display:"Segoe UI Variable Display","Segoe UI",-apple-system,BlinkMacSystemFont,system-ui,sans-serif;
  --muted:#58645e;
  font-family:var(--font-text);
  font-size:100%;
  font-optical-sizing:auto;
}
body{font-size:1rem;line-height:1.6;font-weight:400;letter-spacing:normal}
button,input,select,textarea{font-family:inherit;font-size:1rem;line-height:1.45;font-weight:500;letter-spacing:normal}
button.primary,.nav.active,.choice strong{font-weight:600}
h1,h2,h3,.hero h2,.stage h2,.kpi,.summary-strip strong{font-family:var(--font-display);font-optical-sizing:auto}
h1{font-size:clamp(2rem,4.3vw,3.125rem);line-height:1.14;font-weight:600;letter-spacing:-.025em;text-wrap:balance}
h2{font-size:1.375rem;line-height:1.3;font-weight:600;letter-spacing:-.012em}
h3{font-size:1.0625rem;line-height:1.4;font-weight:600;letter-spacing:normal}
.hero h2{font-size:clamp(1.875rem,3.7vw,2.625rem);line-height:1.18;font-weight:600;letter-spacing:-.022em;text-wrap:balance}
.stage h2{font-size:1.625rem;line-height:1.26;font-weight:600;letter-spacing:-.015em;text-wrap:balance}
.top p,.hero p,.stage p.muted{font-size:1rem;line-height:1.65}
.brand{font-size:1.25rem;font-weight:650;letter-spacing:-.018em}
.nav{font-size:.9375rem;font-weight:500;line-height:1.45}
.nav-group,.top .eyebrow,.hero .eyebrow{font-size:.75rem;font-weight:600;letter-spacing:.075em;line-height:1.45;text-transform:none}
small,.notice,label,.journey p,.summary-item{font-size:.875rem;line-height:1.55}
small{font-weight:400}
label{font-weight:500}
.choice{font-size:.9375rem;line-height:1.5;font-weight:500}
.tag{font-size:.8125rem;font-weight:500;line-height:1.4}
.kpi{font-size:2rem;font-weight:600;line-height:1.2;letter-spacing:-.015em;font-variant-numeric:tabular-nums}
.summary-strip strong{font-size:1.75rem;font-weight:600;letter-spacing:-.012em;font-variant-numeric:tabular-nums}
.summary h2,.journey h3{font-size:1.125rem;line-height:1.35;font-weight:600}
.stepper button,.seg button{font-size:.875rem;line-height:1.4;font-weight:500}
.stepper button span,.weekday{font-size:.75rem;font-weight:600}
.catalog-grid button,.hero-art .chip,.day button,kbd{font-size:.8125rem;line-height:1.4}
th{font-size:.875rem;font-weight:600;line-height:1.45}
td{font-size:.9375rem;line-height:1.5}
td,.day,.kpi{font-variant-numeric:tabular-nums}
.empty,.chart,#toast{font-size:.9375rem;line-height:1.6}
@media(max-width:680px){
  .top h1{font-size:2rem;line-height:1.15}
  .stage h2{font-size:1.5rem}
  .stepper button{font-size:.75rem;line-height:1.4}
  .day button{font-size:.75rem}
}
"""
assert s.count("</style>")==1
s=s.replace("</style>",typography+"</style>")
# Keep internal route keys, operation names, statuses, IDs, events and data contracts unchanged.
copy=[
("const names={'Overview':'Home','Library':'Library','Create Post':'Create','Calendar':'Planner','Analytics':'Insights','Approvals':'Review','Settings':'Connections'};","const names={'Overview':'Home','Library':'Library','Create Post':'Create post','Calendar':'Calendar','Analytics':'Analytics','Approvals':'Approvals','Settings':'Settings'};"),
("A single view of your content operations.","Create, schedule and review posts in one place."),
("Reusable content references, not your actual posts.","Choose and reuse content references."),
("Choose destinations, content and publishing time.","Choose accounts, content and a time."),
("Review planned delivery by platform and account.","See planned posts by account and date."),
("Explore metrics for enabled platforms and accounts.","Explore performance by platform and account."),
("Review scheduled items before delivery.","Review posts before they are scheduled for publishing."),
("Manage services, accounts and preferences.","Manage accounts and publishing preferences."),
("CONTENT OPERATIONS","Content OS Studio"),
("YOUR CREATIVE WORKSPACE","Your workspace"),
("Design review · no live services","Local planning only"),
("Preview workspace · No real content, account connections or publishing.","Design preview · No live accounts or publishing."),
("Bring your ideas to every channel.","Create once. Plan for every account."),
("Make space for your next idea.","Set up your workspace."),
("Create once, adapt where needed, and keep every destination in view.","Use one post or adapt it for each account. Plan everything together."),
("Start by choosing the channels you want to manage. Your creative workspace will grow with you.","Add the accounts you want to plan for. Connect them when publishing is available."),
("Set up channels","Add accounts"),
("View planner","Open calendar"),
("Explore library","Open library"),
("Where would you like to go?","What would you like to do?"),
("'Create Post','Create','One idea, many destinations.'","'Create Post','Create a post','Choose content and accounts.'"),
("'Calendar','Plan','Find the right time to share.'","'Calendar','Schedule posts','Choose when each post should go out.'"),
("'Analytics','Understand','See what works on each channel.'","'Analytics','View analytics','Compare performance by account.'"),
("Explore →","Open →"),
("Enabled services","Platforms"),
("Account slots","Planning accounts"),
("In review","Awaiting approval"),
("Planned deliveries","Planned posts"),
("Next in your workspace","Up next"),
("Review requests","Review posts"),
("Open planner","Open calendar"),
(" plan(s) waiting for your review."," awaiting your review."),
("Decide which destinations are ready before any future delivery.","Review the selected accounts, content and time before approving."),
("Content references","Content library"),
("Content placeholder","Content reference"),
("Use anonymous labels to test the selection workflow. No original content is displayed.","Use anonymous references to plan posts without showing their content."),
("No content references. Add a placeholder to test the composer.","No references yet. Add one to start planning."),
("Add placeholder reference","Add reference"),
("Use in composer","Use for a post"),
("Where should this post go?","Choose accounts"),
("Choose one account or several. Each destination will be tracked separately.","Select one or more accounts. Each account has its own post status."),
("No enabled account slots yet. Add a channel in Connections.","No accounts available for planning. Add or enable an account in Settings."),
("Manage channels","Manage accounts"),
("What would you like to share?","Choose content"),
("Reuse a single content reference, or give every destination a different version.","Use one reference for all selected accounts, or choose a different one for each."),
("Same content","Same for all"),
("Customize each","Choose per account"),
("Shared content reference","Content reference for all accounts"),
("Only anonymous references are loaded in this preview.","Content is hidden. Only anonymous references are shown."),
("When should it be ready?","Set a time and approval"),
("Choose a delivery time, or save a draft to finish later.","Choose a planned publishing time, or save a draft."),
("Delivery option","Scheduling"),
("Review now","Plan for now"),
("Local date and time · IST","Date and time (IST)"),
("Ask for approval before delivery","Require approval"),
("Review requests appear in your local inbox. Nothing is sent to a platform.","Approval requests appear in your inbox. Publishing is disabled."),
("Your delivery","Post summary"),
("Selected destinations","Selected accounts"),
("Choose your first destination.","Select an account to begin."),
("Local planning only. No live delivery.","Planning only. Publishing is disabled."),
("Save local schedule","Save plan"),
("Delivery summary","Post summary"),
("Not scheduled","No time set"),
("Nothing planned yet.","No posts planned yet."),
("All enabled platforms","All platforms"),
("Scheduled delivery details","Planned posts"),
("Performance explorer","Account analytics"),
("Explore each channel and account independently. Unavailable metrics remain blank, never zero.","Choose a platform or account. A dash means data is unavailable, not zero."),
("No connected data","No data yet"),
("No verified analytics data","No analytics data yet"),
("Account breakdown","By account"),
("Enable accounts to explore reports.","Add an account to see available reports."),
("Post-level performance","Post performance"),
("No live post metrics. The table will populate only after authorized analytics retrieval.","Post metrics will appear when an account is connected and data is available."),
("Review queue","Posts to review"),
("Approve local plan","Approve plan"),
("No plans awaiting review.","No posts to review."),
("Mark read","Mark all as read"),
("Connected workspace","Planning accounts"),
("Account slots keep reporting and delivery separate.","Plan separately for each account. Adding an account here does not connect it."),
("＋ Add channel","＋ Add account"),
("Add your first channel to start planning. Real connection requires a verified backend.","Add an account to start planning. Live account connections are not available yet."),
("Browse all supported platform slots","Browse platforms"),
("Connect account · backend required. These are local slots, not connected accounts.","Account setup is for planning only. Live connections are not available yet."),
("Delivery preferences","Publishing preferences"),
("Ask for approval by default","Require approval by default"),
("In-app review notifications","Approval notifications"),
("Timezone","Time zone"),
("These preferences apply to new plans.","Applies to new plans."),
("Use a short anonymous label. No original content is loaded.","Enter a short label. Your post content stays hidden."),
("This is a local preview slot, not account authorization.","Enter a name for planning. This does not connect your account."),
(" account slot"," account for planning"),
("Go to a workspace","Find a page"),
("Find the next step without searching through menus.","Search or choose a page."),
("Select at least one enabled destination.","Select at least one enabled account."),
("A destination is disabled.","An account is disabled. Choose another account."),
("Choose a reference for every destination.","Choose a content reference for each account."),
("Choose at least one destination.","Choose at least one account."),
("Choose content for every destination.","Choose content for each account."),
("A destination is disabled; review the plan.","An account is disabled. Review your plan."),
("Scheduled time passed. Create a new schedule.","The planned time has passed. Create a new plan."),
("Saved local plan. Nothing published.","Plan saved. Nothing has been published."),
("Added to your local workspace.","Added to your workspace."),
("Browser storage unavailable. Changes are session-only.","Storage is unavailable. Changes last only until you close this page."),
("Local plan approved. Delivery remains disabled.","Plan approved. Publishing is disabled."),
("Changes requested for a local plan.","Changes requested."),
("Review requested for ","Approval requested for "),
(" destination(s)."," selected account(s)."),
(" destination(s)"," account(s)"),
("Planned (local)","Planned"),
("Approved (local)","Approved"),
("'Destinations','Content','Timing'","'Accounts','Content','Schedule'"),
("font-size:11px;letter-spacing:.13em;font-weight:650;color:#506459","font-size:.75rem;letter-spacing:.075em;font-weight:600;color:#506459"),
("font-size:12px;margin-top:15px","font-size:.875rem;margin-top:15px"),
]
# Longer strings first prevents partial replacements from changing their anchors.
counts={}
for a,b in sorted(copy,key=lambda pair:-len(pair[0])):
    n=s.count(a)
    if n:
        s=s.replace(a,b);counts[a]=n
# Ensure essential text anchors (including server-injected copy) were updated.
for required in ["const names=", "Set up channels","Preview workspace · No real content, account connections or publishing.","Only anonymous references are loaded in this preview.","Browse all supported platform slots","No connected data","Scheduled delivery details"]:
    if required=="const names=":assert "const names=" in s
    else:assert required in counts,required
# Use proper singular/plural in dynamically generated notifications and counts.
s=s.replace("waiting+' awaiting your review.'","waiting+(waiting===1?' post':' posts')+' awaiting your review.'")
s=s.replace("targets.length+' selected account(s).'","targets.length+(targets.length===1?' account.':' accounts.')")
s=s.replace("p.targets.length+' account(s)","p.targets.length+(p.targets.length===1?' account':' accounts')+'")
# Above final replacement only changes visible interpolation. Validate syntax in temp.
# Calendar icon buttons retain layout and get clear accessibility names.
s=s.replace('data-act="prev-month">‹','data-act="prev-month" aria-label="Previous month" title="Previous month">‹')
s=s.replace('data-act="next-month">›','data-act="next-month" aria-label="Next month" title="Next month">›')
s=s.replace('>＋ Create</button>','>＋ Create post</button>')
s=s.replace('>Ctrl K</kbd>','>Ctrl K</kbd>')
# Server template substitutions must be synchronized with the new wording.
server=original[files[1]]
for a,b in [
 ("Preview workspace · No real content, account connections or publishing.","Design preview · No live accounts or publishing."),
 ("Local Studio · Connecting to workspace… · Publishing disabled.","Connecting to Studio… Publishing is disabled."),
 ("Only anonymous references are loaded in this preview.","Content is hidden. Only anonymous references are shown."),
 ("Gallery references are anonymous. Cross-platform media and format compatibility require validation before publishing.","Post content stays hidden. Format and media compatibility must be checked before publishing."),
 ("Needs review · changed","Needs review"),
 ("Loopback host required.","Open Studio from its local address."),
 ("Invalid session.","Session expired. Reload Studio."),
 ("Invalid request origin or type.","Request blocked. Reload Studio and try again."),
 ("Request too large.","The request is too large."),
 ("Request could not be completed.","Could not complete the request. Try again."),
]:
    assert a in server,a
    server=server.replace(a,b)
client=original[files[2]]
for a,b in [
 ("Workspace is not connected. Reload before saving.","Studio is not connected. Reload the page before saving."),
 ("Workspace request failed.","Could not save or load the workspace. Try again."),
 ("Local Studio · ","Studio · "),
 ("Gallery metadata connected","Content library available"),
 ("Gallery metadata unavailable","Content library unavailable"),
 (" · Publishing disabled."," · Publishing is disabled."),
 ("Choose at least one destination.","Choose at least one account."),
 ("Choose a current content reference for every destination.","Choose a current content reference for each account."),
 ("Choose a time at least 15 minutes ahead (IST).","Choose a time at least 15 minutes from now (IST)."),
 ("Saved server-side local plan. Publishing is disabled.","Plan saved. Publishing is disabled."),
 ("Saved to Studio workspace.","Saved to your workspace."),
 ("Review state updated locally.","Review updated. Nothing has been published."),
]:
    assert a in client,a
    client=client.replace(a,b)
core=original[files[3]]
for a,b in [
 ("Workspace changed. Reload and review.","The workspace changed in another window. Review the latest version and try again."),
 ("Use a short label.","Enter a short name without line breaks."),
 ("Unsupported platform or account limit.","Choose a platform from the list, or remove an unused account."),
 ("Account slot already exists.","An account with this name already exists for this platform."),
 ("Invalid account setting.","Account setting could not be saved."),
 ("Invalid preference.","Preference could not be saved."),
 ("Invalid plan.","Check the selected accounts and scheduling options."),
 ("Duplicate destination.","Select each account only once."),
 ("Select current ready references and enabled accounts.","Choose enabled accounts and current references marked ready."),
 ("Shared mode requires one reference.","Choose one content reference for all accounts."),
 ("Choose a time at least 15 minutes ahead and within one year.","Choose a time between 15 minutes from now and one year from now."),
 ("Destination already has a local plan at this time.","An account already has a plan at this time. Choose a different time."),
 ("Plan is not awaiting review.","This plan is no longer awaiting approval."),
 ("Scheduled time has passed.","The planned time has passed. Create a new plan."),
 ("Reference or destination changed. Create a new plan.","The content or an account changed. Create a new plan before approving."),
 ("Local plan approved. Delivery remains disabled.","Plan approved. Publishing is disabled."),
 ("Review requested for ","Approval requested for "),
 ("Plan unavailable.","This plan is no longer available."),
]:
    assert a in core,a
    core=core.replace(a,b)
core=core.replace("targets.length+' destination(s).'","targets.length+(targets.length===1?' account.':' accounts.')")
tests=original[files[4]]
for a,b in [
 ("Set up channels","Add accounts"),
 ("No connected data","No data yet"),
 ("Browse all supported platform slots","Browse platforms"),
 ("Connect account · backend required","Live connections are not available yet"),
 ("includes('Insights')","includes('Analytics')"),
 ("Scheduled delivery details","Planned posts"),
]:
    assert a in tests,a
    tests=tests.replace(a,b)
# No app server start: check syntax only in isolated temporary files.
import tempfile
with tempfile.TemporaryDirectory(prefix="studio-type-") as td:
    temp=Path(td)
    for name,content in zip(files,[s,server,client,core,tests]):
        code=content.split("<script>")[1].split("</script>")[0] if name.endswith(".html") else content
        f=temp/(name+".mjs")
        f.write_text(code,encoding="utf8")
        subprocess.run(["node","--check",str(f)],check=True)
# Guard original CSS, layout, motion, route keys and external-request surface.
before_style=original[files[0]].split("<style>")[1].split("</style>")[0]
after_style=s.split("<style>")[1].split("</style>")[0]
assert after_style==before_style+typography
assert "prefers-reduced-motion:reduce" in s and "@keyframes appear" in s
assert not re.search(r"\bfetch\(",s)
assert re.search(r"const platforms=\[([^\n]*)\];",s).group(1)==re.search(r"const platforms=\[([^\n]*)\];",original[files[0]]).group(1)
# Contrast checks for core text on existing surfaces (WCAG relative luminance).
def luminance(h):
    rgb=[int(h[i:i+2],16)/255 for i in (1,3,5)]
    return sum(k*(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4) for k,v in zip((.2126,.7152,.0722),rgb))
def contrast(a,b):
    x,y=sorted((luminance(a),luminance(b)))
    return (y+.05)/(x+.05)
pairs=[("#202823","#ffffff"),("#202823","#f7f7f3"),("#58645e","#ffffff"),("#58645e","#f7f7f3"),("#58645e","#f0f1ec"),("#58645e","#e7eee4"),("#ffffff","#245f53"),("#506459","#e7eee4"),("#245f53","#dfe9df"),("#955521","#f8ebde")]
ratios=[{"foreground":a,"background":b,"contrast":round(contrast(a,b),2)} for a,b in pairs]
assert all(r["contrast"]>=4.5 for r in ratios),ratios
backup=p.parent/"backups"/("studio-typography-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
backup.mkdir(parents=True,exist_ok=False)
for name in files:shutil.copy2(p/name,backup/name)
for name,content in zip(files,[s,server,client,core,tests]):(p/name).write_text(content,encoding="utf8")
report={"copy_rules_applied":len(counts),"copy_occurrences":sum(counts.values()),"contrast_checks":ratios,"font":"System-native Segoe UI Variable with cross-platform fallbacks","base":"16px at default browser setting; relative rem sizing","secondary":"14px; compact metadata 12-13px","layout_motion":"Original CSS preserved; only typography rules appended","server_launch":False,"browser_launch":False,"provider_calls":False,"backup":str(backup)}
(p/"studio-typography-review.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf8")
print(json.dumps(report,ensure_ascii=False,indent=2))
