"""Phase 7: progressive, nonblocking viewport reveals; no service launch."""
from pathlib import Path
import datetime, hashlib, json, shutil, subprocess

p=Path(__file__).resolve().parent
f=p/"content-os-experience-v2.html"
before=f.read_text(encoding="utf8")
assert "Studio transitions v3" in before and "Studio scroll v3" not in before
css="""
/* Studio scroll v3 */
/* Content remains visible before observation and without JavaScript.
   A small entrance accent plays only on a section's first intersection. */
@keyframes studio-section-reveal{
  from{opacity:.88;transform:translateY(7px)}
  to{opacity:1;transform:translateY(0)}
}
@media(prefers-reduced-motion:no-preference){
  [data-reveal].section-reveal{animation:studio-section-reveal var(--motion-emphasis) var(--motion-ease-enter) both}
  [data-reveal].section-reveal:focus-within{animation:none}
}
@media(prefers-reduced-motion:reduce){
  [data-reveal].section-reveal{animation:none!important}
}
"""
# Explicit, stable keys identify only supporting sections, not primary controls.
edits=[
 ('<div class="journey">','<div class="journey" data-reveal="home-actions">'),
 ('<div class="summary-strip">','<div class="summary-strip" data-reveal="home-summary">'),
 ('<div class="card">\'+(waiting?','<div class="card" data-reveal="home-up-next">\'+(waiting?'),
 ('<div class="grid" style="margin-top:14px">\'+metrics.map','<div class="grid" data-reveal="analytics-metrics" style="margin-top:14px">\'+metrics.map'),
 ('<div class="two" style="margin-top:14px"><div class="card"><h2>Performance over time','<div class="two" data-reveal="analytics-detail" style="margin-top:14px"><div class="card"><h2>Performance over time'),
 ('<div class="card stack"><h2>Post performance','<div class="card stack" data-reveal="analytics-posts"><h2>Post performance'),
]
after=before.replace("</style>",css+"</style>",1)
for a,b in edits:
    assert after.count(a)==1,a
    after=after.replace(a,b,1)
helper="""let revealObserver=null,revealGeneration=0,revealSeen=new Set();
function refreshSectionReveals(routeChanged){
  const generation=++revealGeneration;
  if(revealObserver){revealObserver.disconnect();revealObserver=null}
  if(routeChanged)revealSeen=new Set();
  if(reduceMotion()||typeof IntersectionObserver!=='function')return;
  const view=$('view');
  if(!view||typeof view.querySelectorAll!=='function')return;
  const candidates=Array.from(view.querySelectorAll('[data-reveal]')).filter(el=>!revealSeen.has(el.dataset.reveal));
  if(!candidates.length)return;
  revealObserver=new IntersectionObserver(entries=>{
    if(generation!==revealGeneration||reduceMotion())return;
    for(const entry of entries){
      if(!entry.isIntersecting)continue;
      const el=entry.target,key=el.dataset.reveal;
      if(!key||revealSeen.has(key))continue;
      revealSeen.add(key);
      revealObserver?.unobserve(el);
      // Do not move a section that contains the user's active control.
      if(!el.contains?.(document.activeElement))el.classList.add('section-reveal');
    }
  },{root:null,threshold:.12});
  for(const el of candidates)revealObserver.observe(el);
}
"""
anchor="function render(){"
assert after.count(anchor)==1
after=after.replace(anchor,helper+anchor,1)
old="}else{restoreFocus(focus)}}"
new="}else{restoreFocus(focus)}refreshSectionReveals(changed)}"
assert after.count(old)==1
after=after.replace(old,new,1)
# Check the patch only adds its declared style, markup, and observation hook.
restored=after.replace(css,"",1).replace(helper,"",1).replace(new,old,1)
for a,b in reversed(edits):restored=restored.replace(b,a,1)
assert restored==before
assert "opacity:0;" not in css and "visibility:hidden" not in css
assert "infinite" not in css and "scroll-behavior" not in css
test=p/"test-studio-scroll.mjs"
assert not test.exists()
test_code=r"""import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const html=fs.readFileSync(new URL('./content-os-experience-v2.html',import.meta.url),'utf8');
const source=html.split('<script>')[1].split('</script>')[0];
const elements=new Map(),observers=[],storage=new Map();
let reduced=false,focused=null;
function section(key){const set=new Set();return {dataset:{reveal:key},classList:{add:x=>set.add(x),contains:x=>set.has(x)},contains:x=>x===focused&&focused!==null}}
class Observer{
 constructor(cb,options){this.cb=cb;this.options=options;this.targets=[];this.disconnected=false;observers.push(this)}
 observe(el){this.targets.push(el)}
 unobserve(el){this.targets=this.targets.filter(x=>x!==el)}
 disconnect(){this.disconnected=true;this.targets=[]}
 fire(el,isIntersecting=true){this.cb([{target:el,isIntersecting}])}
}
const doc={activeElement:null,getElementById(id){if(!elements.has(id)){const classes=new Set();let markup='';const el={id,textContent:'',hidden:false,open:false,value:'',classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)},focus(){doc.activeElement=this},select(){},showModal(){this.open=true},close(){this.open=false},scrollIntoView(){},querySelectorAll(){return Array.from(markup.matchAll(/data-reveal="([^"]+)"/g),m=>section(m[1]))}};Object.defineProperty(el,'innerHTML',{get:()=>markup,set:v=>markup=v});elements.set(id,el)}return elements.get(id)},addEventListener(){},querySelectorAll(){return []}};
const win={location:{hash:'#home'},history:{pushState(_a,_b,h){win.location.hash=h}},addEventListener(){},scrollTo(){},matchMedia(){return {matches:reduced}}};
const ctx=vm.createContext({document:doc,window:win,IntersectionObserver:Observer,localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},crypto:{randomUUID},setTimeout:()=>0,clearTimeout(){},requestAnimationFrame:f=>f(),console,assert});
vm.runInContext(source,ctx);
const run=s=>vm.runInContext(s,ctx);
let obs=observers.at(-1);assert.equal(obs.targets.length,3);assert.equal(obs.options.threshold,.12);
const item=obs.targets[0];obs.fire(item,false);assert(!item.classList.contains('section-reveal'));obs.fire(item);assert(item.classList.contains('section-reveal'));assert.equal(obs.targets.length,2);
const stale=obs.targets[0];run("render()");assert(obs.disconnected);obs.fire(stale);assert(!stale.classList.contains('section-reveal'));
obs=observers.at(-1);assert.equal(obs.targets.length,2);
focused={};doc.activeElement=focused;const active=obs.targets[0];obs.fire(active);assert(!active.classList.contains('section-reveal'));focused=null;doc.activeElement=null;
run("goto('Analytics')");assert.equal(observers.at(-1).targets.length,3);
run("goto('Overview')");assert.equal(observers.at(-1).targets.length,3);
const prior=observers.at(-1),count=observers.length;reduced=true;run("render()");assert(prior.disconnected);assert.equal(observers.length,count);
reduced=false;ctx.IntersectionObserver=undefined;run("goto('Analytics')");assert.equal(observers.length,count);
assert(html.includes('prefers-reduced-motion:reduce'));
console.log('PASS: first intersection, one reveal per visit, observer cleanup, stale callback guards, focused control protection, reduced motion and fallback.');
"""
backup=p.parent/"backups"/("studio-scroll-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
backup.mkdir(parents=True,exist_ok=False)
shutil.copy2(f,backup/f.name)
try:
    f.write_text(after,encoding="utf8")
    test.write_text(test_code,encoding="utf8")
    for name in ("test-experience-v2.mjs","test-studio-navigation.mjs","test-studio-transitions.mjs","test-studio-scroll.mjs"):
        subprocess.run(["node",str(p/name)],cwd=p,check=True)
        assert f.read_text(encoding="utf8")==after
except Exception:
    shutil.copy2(backup/f.name,f)
    test.unlink(missing_ok=True)
    raise
report={"phase":"Scroll-triggered animations","sections":6,"observer_threshold":.12,"duration_ms":380,"properties":["opacity","transform"],"once_per_visit":True,"content_visible_without_observer":True,"focused_control_protection":True,"observer_cleanup":True,"reduced_motion":True,"regressions":["base","navigation","transitions","scroll"],"browser_visual_performance":"pending","app_server_started":False,"backup":str(backup),"sha256":hashlib.sha256(after.encode("utf8")).hexdigest()}
(p/"studio-scroll-review.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf8")
print("PASS: Phase 7 applied; no browser or server launched.")
print(json.dumps(report,indent=2))
