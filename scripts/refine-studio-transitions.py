"""Phase 6: route/stage transitions, bounded motion and immediate interaction."""
from pathlib import Path
import datetime, hashlib, json, re, shutil, subprocess
p=Path(__file__).resolve().parent
f=p/"content-os-experience-v2.html"
before=f.read_text(encoding="utf8")
for marker in ("Studio typography v3","Studio spacing v3","Studio components v3","Studio navigation v3","Studio motion v3"):
    assert marker in before, marker
assert "/* Studio transitions v3 */" not in before
css="""
/* Studio transitions v3 */
/* Animate only the newly entered page or step. No hidden, blocking exit states. */
@keyframes studio-route-enter{
  from{opacity:.65;transform:translateY(5px)}
  to{opacity:1;transform:translateY(0)}
}
@keyframes studio-step-forward{
  from{opacity:.7;transform:translateX(7px)}
  to{opacity:1;transform:translateX(0)}
}
@keyframes studio-step-back{
  from{opacity:.7;transform:translateX(-7px)}
  to{opacity:1;transform:translateX(0)}
}
@keyframes studio-panel-enter{
  from{opacity:.8;transform:translateY(4px)}
  to{opacity:1;transform:translateY(0)}
}
@media(prefers-reduced-motion:no-preference){
  #view.route-in{animation:studio-route-enter var(--motion-standard) var(--motion-ease-enter) both}
  .stage.stage-forward{animation:studio-step-forward var(--motion-standard) var(--motion-ease-enter) both}
  .stage.stage-back{animation:studio-step-back var(--motion-standard) var(--motion-ease-enter) both}
  dialog[open]{animation:studio-panel-enter var(--motion-standard) var(--motion-ease-enter) both}
}
@media(prefers-reduced-motion:reduce){
  #view.route-in,.stage.stage-forward,.stage.stage-back,dialog[open]{animation:none!important}
}
"""
# Route render removes stale animation before every DOM update. Only actual
# navigation schedules a new entrance, guarded by a monotonically increasing
# render generation so an old frame cannot animate an unrelated update.
old="if(changed){const view=$('view');if(view.classList){view.classList.remove('route-in');requestAnimationFrame(()=>view.classList.add('route-in'))}lastPage=page}else{restoreFocus(focus)}"
new="const view=$('view'),generation=++transitionGeneration;if(view.classList)view.classList.remove('route-in');if(changed){lastPage=page;if(view.classList&&!reduceMotion())requestAnimationFrame(()=>{if(generation===transitionGeneration)view.classList.add('route-in')})}else{restoreFocus(focus)}"
assert before.count(old)==1,"Render anchor changed"
stage_old="const stageClass=lastStage===step?'':' stage-in';lastStage=step;"
stage_new="const stageClass=page===lastPage&&lastStage>=0&&lastStage!==step&&!reduceMotion()?(step>lastStage?' stage-forward':' stage-back'):'';lastStage=step;"
assert before.count(stage_old)==1
anchor="function render(){"
helper="let transitionGeneration=0;\nfunction reduceMotion(){return typeof window!=='undefined'&&typeof window.matchMedia==='function'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches}\n"
assert before.count(anchor)==1
after=before.replace("</style>",css+"</style>",1).replace(old,new,1).replace(stage_old,stage_new,1).replace(anchor,helper+anchor,1)
assert after.replace(css,"",1).replace(new,old,1).replace(stage_new,stage_old,1).replace(helper,"",1)==before
assert css.count("{")==css.count("}") and "infinite" not in css
# Existing regression used exact stage implementation string. Update its
# assertion, not its behavior or fixture expectations.
test=p/"test-experience-v2.mjs"
test_before=test.read_text(encoding="utf8")
# Keep previous test anchor's legacy text and assert the new implementation.
assert stage_old in test_before
test_after=test_before.replace(stage_old,stage_new,1)
# Separate targeted tests exercise rapid navigation, repeated renders,
# forward/back stages, and reduced-motion preference with delayed frames.
focused=p/"test-studio-transitions.mjs"
assert not focused.exists()
test_code=r"""import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const html=fs.readFileSync(new URL('./content-os-experience-v2.html',import.meta.url),'utf8');
const source=html.split('<script>')[1].split('</script>')[0];
const elements=new Map(),frames=[],storage=new Map();
let reduced=false;
const doc={activeElement:null,getElementById(id){if(!elements.has(id)){const classes=new Set();elements.set(id,{id,innerHTML:'',textContent:'',hidden:false,open:false,value:'',classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x)},focus(){doc.activeElement=this},select(){},showModal(){this.open=true},close(){this.open=false},scrollIntoView(){}})}return elements.get(id)},addEventListener(){},querySelectorAll(){return []}};
const win={location:{hash:'#home'},history:{pushState(_a,_b,h){win.location.hash=h}},addEventListener(){},scrollTo(){},matchMedia(){return {matches:reduced}}};
const ctx=vm.createContext({document:doc,window:win,localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},crypto:{randomUUID},setTimeout:()=>0,clearTimeout(){},requestAnimationFrame:f=>frames.push(f),console,assert});
vm.runInContext(source,ctx);
const run=s=>vm.runInContext(s,ctx),flush=()=>{while(frames.length)frames.shift()()};
flush();
run("goto('Library');goto('Calendar');render()");flush();
assert(!doc.getElementById('view').classList.contains('route-in'),'old frame must not animate same-page render');
run("goto('Analytics')");flush();assert(doc.getElementById('view').classList.contains('route-in'));
run("render()");assert(!doc.getElementById('view').classList.contains('route-in'));
run("addEntry('account','Example','LinkedIn');addEntry('reference','One');goto('Create Post');draft.targets=[state.accounts[0].id];render();advanceStep('next')");
assert(doc.getElementById('view').innerHTML.includes('stage stage-forward'));
run("render()");assert(!doc.getElementById('view').innerHTML.includes('stage stage-forward'));
run("advanceStep('0')");assert(doc.getElementById('view').innerHTML.includes('stage stage-back'));
reduced=true;
run("goto('Settings');goto('Create Post');advanceStep('next')");flush();
assert(!doc.getElementById('view').classList.contains('route-in'));
assert(!doc.getElementById('view').innerHTML.includes('stage stage-forward'));
assert(html.includes('prefers-reduced-motion:reduce'));
console.log('PASS: route generation guards, repeat renders, directional steps, reduced-motion preference; no browser started.');
"""
backup=p.parent/"backups"/("studio-transitions-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
backup.mkdir(parents=True,exist_ok=False)
for item in (f,test):shutil.copy2(item,backup/item.name)
try:
    f.write_text(after,encoding="utf8")
    test.write_text(test_after,encoding="utf8")
    focused.write_text(test_code,encoding="utf8")
    for name in ("test-experience-v2.mjs","test-studio-navigation.mjs","test-studio-transitions.mjs"):
        subprocess.run(["node",str(p/name)],cwd=p,check=True)
        assert f.read_text(encoding="utf8")==after
except Exception:
    for item in (f,test):shutil.copy2(backup/item.name,item)
    focused.unlink(missing_ok=True)
    raise
report={"phase":"Page transitions","route_ms":220,"composer_ms":220,"dialog_ms":220,"properties":["opacity","transform"],"directional_steps":True,"stale_frame_guard":True,"same_page_replay":False,"reduced_motion":True,"existing_logic_preserved":True,"regressions":["base","navigation","transitions"],"browser_performance":"pending","app_server_started":False,"backup":str(backup),"sha256":hashlib.sha256(after.encode("utf8")).hexdigest()}
(p/"studio-transitions-review.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf8")
print("PASS: Phase 6 applied and tested.")
print(json.dumps(report,indent=2))
