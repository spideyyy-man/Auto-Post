"""Phase 9: responsive layouts and accessible overflow, without browser startup."""
from pathlib import Path
import datetime, hashlib, json, shutil, subprocess
p=Path(__file__).resolve().parent
f=p/"content-os-experience-v2.html"
before=f.read_text(encoding="utf8")
assert "Studio micro v3" in before and "Studio responsive v3" not in before
css="""
/* Studio responsive v3 */
main{width:100%;min-width:0}
.top .actions,.toolbar,.stage-actions,.summary-item,.connection-row{min-width:0}
.top .actions{flex-wrap:wrap}
.card,.stage,.summary,.hero,.journey,.grid,.two,.composer-shell{min-width:0}
.card h2,.card h3,.connection-row strong,.connection-row small,.summary-item span,.hero h2{overflow-wrap:anywhere}
.card>.row.between>div:first-child{min-width:0}
.catalog-grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr))}
.catalog-grid .connection-row>div{min-width:0}
.toolbar select{min-width:0;max-width:100%;text-overflow:ellipsis}
.tablewrap,.calendar-scroll{max-width:100%;overflow-x:auto;overscroll-behavior-inline:contain}
.calendar-scroll{padding:4px;margin:0 -4px}
.calendar-scroll:focus-visible,.tablewrap:focus-visible{outline-offset:-2px}
.calendar .day{min-width:0}
.calendar .day button{min-height:44px}
.calendar-hint{display:none}
dialog{max-width:min(36rem,calc(100vw - 2rem));max-height:calc(100dvh - 2rem);overflow:auto}
#toast{max-width:min(25rem,calc(100vw - 2rem));right:1rem;bottom:max(1rem,env(safe-area-inset-bottom))}
@media (min-width:681px) and (max-width:1050px){
 .shell{grid-template-columns:7rem minmax(0,1fr)}
 .shell>aside{padding:var(--space-4) var(--space-2)}
 .brand{justify-content:center;padding:0 0 var(--space-4)}
 .nav{flex-direction:column;justify-content:center;align-items:center;text-align:center;gap:4px;min-height:60px;padding:8px 4px}
 .nav em{display:block;font-size:.75rem;line-height:1.3;overflow-wrap:anywhere}
 .nav svg{width:20px;height:20px}
 .stepper button{min-width:0;white-space:normal}
}
@media(max-width:900px){
 .calendar{min-width:35rem}
 .calendar-hint{display:block;margin:var(--space-3) 0 0}
}
@media(max-width:680px){
 .shell>aside{position:relative;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));align-items:stretch;gap:4px;overflow:visible;padding:8px;z-index:auto}
 .nav{width:100%;min-width:0;min-height:60px;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:4px;padding:8px 3px}
 .nav em{display:block;font-size:.75rem;line-height:1.3;overflow-wrap:anywhere}
 .nav svg{width:20px;height:20px}
 .top .actions{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}
 .top .actions #create{grid-column:1/-1}
 .top .actions kbd{display:none}
 .top .actions button{min-width:0;white-space:normal}
 .hero-art{max-width:100%;overflow:hidden}
 .hero .row>button{flex:1 1 10rem;min-width:0}
 .journey button{min-width:0;text-align:left}
 .journey button>div{min-width:0;overflow-wrap:anywhere}
 .summary-strip>div{min-width:0;overflow-wrap:anywhere}
 .stepper{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
 .stepper button{flex-direction:column;justify-content:center;align-items:center;text-align:center;min-width:0;min-height:64px;line-height:1.3;white-space:normal;padding:8px 3px}
 .stage-actions{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}
 .stage-actions button:first-child{grid-column:1/-1;text-align:left;justify-self:start}
 .stage-actions button{white-space:normal;min-width:0}
 .seg button{min-width:0;overflow-wrap:anywhere}
 .toolbar{width:100%}
 .toolbar select{flex:1 1 10rem;width:100%}
 .connection-row{flex-wrap:wrap}
 .connection-row>div{flex:1 1 8rem}
 .connection-row .choice{flex:0 0 auto}
 .card>.row.between>h2{min-width:0}
 .calendar .day{min-height:5rem}
 .calendar .day button{min-height:44px}
 dialog{width:calc(100vw - 2rem)}
}
@media(max-width:360px){
 :root{--page-gutter:12px}
 .shell>aside{grid-template-columns:repeat(3,minmax(0,1fr))}
 .hero{padding:16px}
 .summary-strip>div{padding:12px}
 .stage-actions button{padding-inline:8px}
}
@media(max-height:500px) and (min-width:681px){
 .shell>aside{height:100dvh;overflow-y:auto}
 .summary{position:static}
}
"""
after=before.replace("</style>",css+"</style>",1)
def once(s,a,b):
    assert s.count(a)==1,a
    return s.replace(a,b,1)
# Keep real calendar semantics and actions. Constrain horizontal overflow to a
# named, keyboard-focusable region with a visible narrow-layout hint.
after=once(after,"+filters()+'<div class=\"calendar\" style=\"margin-top:12px\">'","+filters()+'<p class=\"muted calendar-hint\">Scroll the calendar sideways to see all days.</p><div class=\"calendar-scroll\" role=\"region\" aria-label=\"Monthly calendar\" tabindex=\"0\"><div class=\"calendar\" style=\"margin-top:12px\">'")
after=once(after,"+'</div></div><div class=\"card stack\"><h2>Planned posts</h2>'","+'</div></div></div><div class=\"card stack\"><h2>Planned posts</h2>'")
after=once(after,'<div class="tablewrap"><table>','<div class="tablewrap" role="region" aria-label="Planned destinations" tabindex="0"><table>')
assert css.count("{")==css.count("}")
test=p/"test-studio-responsive.mjs"
assert not test.exists()
test_code=r"""import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const html=fs.readFileSync(new URL('./content-os-experience-v2.html',import.meta.url),'utf8');
const css=html.split('/* Studio responsive v3 */')[1].split('</style>')[0];
assert(css.includes('min-width:681px')&&css.includes('max-width:1050px')&&css.includes('max-width:680px')&&css.includes('max-width:360px'));
assert(css.includes('.calendar{min-width:35rem}')&&css.includes('.tablewrap,.calendar-scroll'));
assert(css.includes('.nav em{display:block')&&css.includes('min-height:60px'));
assert(css.includes('max-height:calc(100dvh - 2rem)'));
assert(!css.includes('body{overflow-x:hidden'));
const source=html.split('<script>')[1].split('</script>')[0];
const nodes=new Map(),storage=new Map();
const doc={activeElement:null,getElementById(id){if(!nodes.has(id))nodes.set(id,{id,innerHTML:'',textContent:'',hidden:false,open:false,value:'',focus(){doc.activeElement=this},select(){},showModal(){this.open=true},close(){this.open=false}});return nodes.get(id)},addEventListener(){},querySelectorAll(){return []}};
const ctx=vm.createContext({document:doc,localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},crypto:{randomUUID},setTimeout:()=>0,clearTimeout(){},requestAnimationFrame:f=>f(),console,assert});
vm.runInContext(source,ctx);
const run=s=>vm.runInContext(s,ctx);
run("goto('Calendar')");
const calendar=doc.getElementById('view').innerHTML;
assert(calendar.includes('class="calendar-scroll" role="region" aria-label="Monthly calendar" tabindex="0"'));
assert(calendar.includes('calendar-hint'));
assert.equal((calendar.match(/class="weekday"/g)||[]).length,7);
assert.equal((calendar.match(/<div\b/g)||[]).length,(calendar.match(/<\/div>/g)||[]).length);
run("goto('Create Post')");
assert(doc.getElementById('view').innerHTML.includes('composer-shell'));
assert.equal((doc.getElementById('nav').innerHTML.match(/<em>/g)||[]).length,7);
console.log('PASS: responsive stylesheet contracts, visible navigation labels, keyboard-accessible calendar overflow and balanced calendar markup. Actual viewport checks pending.');
"""
backup=p.parent/"backups"/("studio-responsive-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
backup.mkdir(parents=True,exist_ok=False)
shutil.copy2(f,backup/f.name)
try:
    f.write_text(after,encoding="utf8")
    test.write_text(test_code,encoding="utf8")
    for name in ("test-experience-v2.mjs","test-studio-navigation.mjs","test-studio-transitions.mjs","test-studio-scroll.mjs","test-studio-micro.mjs","test-studio-responsive.mjs"):
        subprocess.run(["node",str(p/name)],cwd=p,check=True)
    assert f.read_text(encoding="utf8")==after
except Exception:
    shutil.copy2(backup/f.name,f)
    test.unlink(missing_ok=True)
    raise
report={"phase":"Responsive refinement","breakpoints_px":[1050,900,680,360],"mobile_navigation":"labeled grid","tablet_navigation":"labeled rail","calendar":"local scroll region","composer":"stacked and reflowed controls","dialog":"viewport constrained","regressions":["base","navigation","transitions","scroll","micro","responsive"],"actual_viewport_checks":"pending","app_server_started":False,"backup":str(backup),"sha256":hashlib.sha256(after.encode("utf8")).hexdigest()}
(p/"studio-responsive-review.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf8")
print("PASS: Phase 9 applied and tested.")
print(json.dumps(report,indent=2))
