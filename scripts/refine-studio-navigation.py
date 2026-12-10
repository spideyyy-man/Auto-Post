"""Phase 4: navigation and interaction flow. Preserve existing CSS and live-publishing safeguards."""
from pathlib import Path
import datetime, hashlib, json, shutil, subprocess
p=Path(__file__).resolve().parent
f=p/"content-os-experience-v2.html"
t=p/"test-experience-v2.mjs"
before=f.read_text(encoding="utf8")
test_before=t.read_text(encoding="utf8")
assert "/* Studio components v3 */" in before and "Studio navigation v3" not in before
s=before
def replace(a,b,n=1):
    global s
    assert s.count(a)==n, "Unexpected anchor: "+a[:150]
    s=s.replace(a,b,n)
replace("let step=0, lastPage='', lastStage=-1, dialogContext=null;", """// Studio navigation v3
let step=0, lastPage='', lastStage=-1, dialogContext=null;
let focusedPlanId=null;
const routeNames={'Overview':'home','Library':'library','Create Post':'create','Calendar':'calendar','Analytics':'analytics','Approvals':'approvals','Settings':'settings'};
function routeFromHash(hash){const slug=String(hash||'').replace(/^#/,'');return Object.keys(routeNames).find(p=>routeNames[p]===slug)||'Overview'}
function updateRoute(p){if(typeof window==='undefined'||!window.history||!window.location)return;const hash='#'+routeNames[p];if(window.location.hash!==hash)window.history.pushState(null,'',hash)}
function focusHeading(){const h=$('heading');if(h&&typeof h.focus==='function')h.focus({preventScroll:true});if(typeof window!=='undefined'&&typeof window.scrollTo==='function')window.scrollTo(0,0)}
function captureFocus(){if(typeof document==='undefined'||!document.activeElement)return null;const el=document.activeElement;if(el.id)return {id:el.id};const keys=['target','reference','enable','step','mode','act','page','commandPage'];for(const k of keys){if(el.dataset&&el.dataset[k]!==undefined)return {key:k,value:el.dataset[k],plan:el.dataset.id||''}}return null}
function restoreFocus(f){if(!f)return;let el=f.id?$(f.id):Array.from(document.querySelectorAll('button,input,select,textarea')).find(x=>x.dataset&&x.dataset[f.key]===f.value&&(x.dataset.id||'')===f.plan);if(el&&!el.disabled&&typeof el.focus==='function')el.focus({preventScroll:true})}
function showPlan(id){if(!state.plans.some(p=>p.id===id&&p.status!=='cancelled'))return notify('This plan is no longer available.');focusedPlanId=id;goto('Approvals',{keepPlan:true});const el=$('focused-plan');if(el&&typeof el.focus==='function')el.focus({preventScroll:true});if(el&&typeof el.scrollIntoView==='function')el.scrollIntoView({block:'nearest'})}
function startFresh(reference=''){draft=null;goto('Create Post');if(reference){draft.shared=reference;render()}}
function requestFresh(reference=''){if(!draft||(!draft.targets.length&&!draft.shared&&!Object.keys(draft.individual).length&&!draft.time)){startFresh(reference);return}dialogContext={kind:'replace-draft',reference};$('dialog-content').innerHTML='<h2 id="dialog-title">Start a new post?</h2><p class="muted">Your current unsaved composition will be discarded. Saved plans are not affected.</p><div class="row between"><button type="button" data-dialog-close>Keep working</button><button type="button" class="primary" data-act="confirm-fresh">Start new post</button></div>';$('workspace-dialog').showModal()}
function useReference(id){const r=state.library.find(x=>x.id===id);if(!r||r.eligible===false)return notify('Choose a current reference marked ready.');if(!draft){startFresh(id);return}if(draft.mode==='shared'&&(!draft.shared||draft.shared===id)){draft.shared=id;goto('Create Post');render();return}requestFresh(id)}""")
replace("function goto(p){page=p;if(p==='Create Post'&&!draft){step=0;draft={mode:'shared',targets:[],shared:'',individual:{},when:'later',time:'',approval:state.prefs.approval}}render()}","""function goto(p,{history=true,keepPlan=false}={}){if(!Object.hasOwn(routeNames,p))return;const changed=page!==p;page=p;if(p==='Approvals'&&!keepPlan)focusedPlanId=null;if(p==='Create Post'&&!draft){step=0;draft={mode:'shared',targets:[],shared:'',individual:{},when:'later',time:'',approval:state.prefs.approval}}if(history)updateRoute(p);render();if(changed)focusHeading()}""")
replace("function render(){const changed=page!==lastPage;","function render(){const changed=page!==lastPage,focus=changed?null:captureFocus();")
replace("lastPage=page}}\n","lastPage=page}else{restoreFocus(focus)}}\n")
replace('<h1 id="heading">','<h1 id="heading" tabindex="-1">')
replace("if(b.id==='create'){draft=null;goto('Create Post');return}","if(b.id==='create'){goto('Create Post');return}")
replace("if(a==='use-reference'){draft=null;goto('Create Post');draft.shared=id;render();return}","if(a==='use-reference'){useReference(id);return}")
# Make account setup and library detours explicitly return to the unfinished composition.
replace("function render(){const changed=page!==lastPage,focus=changed?null:captureFocus();","function render(){const changed=page!==lastPage,focus=changed?null:captureFocus();$('create').textContent=draft?'Resume post':'＋ Create post';")
replace("$('view').innerHTML=views[page]();","$('view').innerHTML=(draft&&page!=='Create Post'?'<div class=\"row between\" style=\"margin-bottom:var(--space-4)\"><span class=\"muted\">You have an unfinished post.</span><button class=\"flat\" data-page=\"Create Post\">Resume post →</button></div>':'')+views[page]();")
replace('<div class="stage-actions"><button data-step="','<div class="stage-actions"><button data-act="new-composition" class="flat">Start over</button><button data-step="')
# Keep summary current without replacing form fields on every keystroke.
replace("<strong>'+ (d.approval?'Required':'Optional')+'</strong>","<strong id=\"approval-summary\">'+ (d.approval?'Required':'Optional')+'</strong>")
replace("else if(t.id==='approval')draft.approval=t.checked;","else if(t.id==='approval'){draft.approval=t.checked;render()}")
# If enabled accounts changed during a detour, resume at a valid stage.
replace("function composer(){const d=draft;d.targets=d.targets.filter(id=>acct(id)?.enabled);","function composer(){const d=draft;d.targets=d.targets.filter(id=>acct(id)?.enabled);if(step>0&&!d.targets.length)step=0;else if(step>1&&d.targets.some(id=>!state.library.some(r=>r.id===(d.mode==='shared'?d.shared:d.individual[id])&&r.eligible!==false)))step=1;")
replace("!state.library.some(r=>r.id===id)","!state.library.some(r=>r.id===id&&r.eligible!==false)")
# Calendar dates use formatToParts rather than relying on locale output order.
replace("const dateKey=d=>new Intl.DateTimeFormat('en-CA',{timeZone:state.prefs.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(d);","const dateKey=d=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:state.prefs.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d).map(x=>[x.type,x.value]));return parts.year+'-'+parts.month+'-'+parts.day};")
replace("p=filteredPlans(),today=new Date()","p=filteredPlans().filter(p=>p.at&&p.status!=='cancelled'&&p.status!=='draft'),today=new Date()")
replace("y===today.getFullYear()&&m===today.getMonth()&&d===today.getDate()","k===dateKey(today)")
replace("<button data-page=\"Approvals\" title=\"'+esc(statusLabel(p.status))+'\">'+esc(p.targets.length+' destination'+(p.targets.length>1?'s':''))","<button data-act=\"open-plan\" data-id=\"'+esc(p.id)+'\" title=\"'+esc(statusLabel(p.status))+'\">'+esc(p.targets.length+' account'+(p.targets.length>1?'s':''))")
replace("+planTable(p)+'</div>'}","+planTable(p.filter(x=>dateKey(new Date(x.at)).startsWith(y+'-'+String(m+1).padStart(2,'0')+'-')))+'</div>'}")
replace("function approvals(){const items=state.plans.filter(p=>p.status!=='cancelled');","function approvals(){const all=state.plans.filter(p=>p.status!=='cancelled'),items=(focusedPlanId?all.filter(p=>p.id===focusedPlanId):all).sort((a,b)=>Number(b.status==='review')-Number(a.status==='review')||b.created-a.created);")
replace('<h2>Posts to review</h2>\'+(items.length?', '<div class="row between"><h2>\'+(focusedPlanId?\'Selected plan\':\'Posts to review\')+\'</h2>\'+(focusedPlanId?\'<button class="flat" data-act="all-plans">All plans</button>\':\'\')+\'</div>\'+(items.length?')
replace("items.map(p=>'<div class=\"card stack\">","items.map(p=>'<div class=\"card stack\" '+(focusedPlanId===p.id?'id=\"focused-plan\" tabindex=\"-1\"':'')+'>")
replace("p.status==='review'?'<button class=\"primary\" data-act=\"approve\"","p.status==='review'?'<button '+(p.stale?'disabled title=\"Content or account changed. Create a new plan.\" ':'')+'class=\"primary\" data-act=\"approve\"")
replace("if(b.dataset.step!==undefined){advanceStep(b.dataset.step);return}","if(b.dataset.act==='new-composition'){requestFresh();return}if(b.dataset.act==='confirm-fresh'){const ref=dialogContext?.reference||'';$('workspace-dialog').close();dialogContext=null;startFresh(ref);return}if(b.dataset.act==='open-plan'){showPlan(b.dataset.id);return}if(b.dataset.act==='all-plans'){focusedPlanId=null;render();return}if(b.dataset.step!==undefined){advanceStep(b.dataset.step);return}")
replace("if(!draft)return false;if(value==='next')","if(!draft)return false;if(value==='next')")
replace("step=n}render();return true}","step=n}render();const h=document.querySelector?.('.stage h2');if(h&&typeof h.focus==='function'){h.setAttribute('tabindex','-1');h.focus({preventScroll:true})}return true}")
# Search can be submitted by keyboard, without opening unrelated pages.
replace("if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k')","if(e.key==='Enter'&&e.target?.id==='command-search'){const first=Array.from(document.querySelectorAll('[data-command-page]')).find(b=>!b.classList.contains('hidden'));if(first){e.preventDefault();first.click()}return}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k')")
replace("\nrender();\n", "\nif(typeof window!=='undefined'&&window.location){window.addEventListener('popstate',()=>goto(routeFromHash(window.location.hash),{history:false}));window.addEventListener('hashchange',()=>{const next=routeFromHash(window.location.hash);if(next!==page)goto(next,{history:false})});goto(routeFromHash(window.location.hash),{history:false})}else render();\n")
# Existing test asserted old calendar heading and route logic only; no mutation of CSS.
assert s.split("</style>",1)[0]==before.split("</style>",1)[0]
assert s.count("fetch(")==0
# Test mocks used a nonexistent document.querySelector; optional chaining above keeps it compatible.
backup=p.parent/"backups"/("studio-navigation-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
backup.mkdir(parents=True,exist_ok=False)
shutil.copy2(f,backup/f.name)
f.write_text(s,encoding="utf8")
try:
    subprocess.run(["node",str(t)],cwd=p,check=True)
    subprocess.run(["node",str(p/"test-studio-navigation.mjs")],cwd=p,check=True)
    assert f.read_text(encoding="utf8")==s
except Exception:
    shutil.copy2(backup/f.name,f)
    raise
report={"phase":"Navigation and interaction flow","changes":["URL hash navigation and Back/Forward","resume unfinished composition","confirmed discard","library reference selection guard","settings return path","keyboard focus restoration","calendar selected-month scope","direct plan review","stale approval disabled","keyboard search"],"css_unchanged":True,"functional_regressions":"passed","browser_visual_test":"pending","server_started":False,"backup":str(backup),"sha256":hashlib.sha256(s.encode("utf8")).hexdigest()}
(p/"studio-navigation-review.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf8")
print(json.dumps(report,indent=2))
