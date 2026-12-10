"""Phase 8: lightweight feedback, live status, and request-state protection."""
from pathlib import Path
import datetime, hashlib, json, shutil, subprocess
p=Path(__file__).resolve().parent
f=p/"content-os-experience-v2.html"
client=p/"studio-workspace-client.js"
before=f.read_text(encoding="utf8")
cb=client.read_text(encoding="utf8")
assert "Studio scroll v3" in before and "Studio micro v3" not in before
css="""
/* Studio micro v3 */
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
#studio-operation:not(:empty){color:var(--muted);font-size:.875rem;margin-bottom:var(--space-3)}
#studio-operation:empty{display:none}
[aria-busy="true"]{cursor:progress}
@keyframes studio-toast-enter{
  from{opacity:.8;transform:translateY(5px)}
  to{opacity:1;transform:translateY(0)}
}
@media(prefers-reduced-motion:no-preference){
  button{transition:background-color var(--motion-fast),border-color var(--motion-fast),color var(--motion-fast),transform var(--motion-fast) var(--motion-ease-standard)}
  button:active:not(:disabled){transform:scale(.985)}
  .choice,input,select,textarea{transition:background-color var(--motion-fast),border-color var(--motion-fast)}
  #toast:not([hidden]){animation:studio-toast-enter var(--motion-standard) var(--motion-ease-enter) both}
}
@media(prefers-reduced-motion:reduce){
  button:active:not(:disabled){transform:none}
  #toast{animation:none!important}
}
"""
after=before.replace("</style>",css+"</style>",1)
def once(s,a,b):
    assert s.count(a)==1,a
    return s.replace(a,b,1)
after=once(after,'<div id="toast" hidden role="status"></div>','<div id="toast" hidden aria-hidden="true"></div><div id="studio-feedback" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>')
after=once(after,'<div id="view"></div>','<div id="studio-operation" role="status" aria-live="polite" aria-atomic="true"></div><div id="view"></div>')
after=once(after,'notify=t=>{$(\'toast\').textContent=t;$(\'toast\').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$(\'toast\').hidden=true,4500)}','notify=t=>{$(\'toast\').textContent=t;$(\'toast\').hidden=false;$(\'studio-feedback\').textContent=t;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$(\'toast\').hidden=true,6500)}')
after=once(after,"else if(t.dataset.reference)draft.individual[t.dataset.reference]=t.value;else if(t.id==='shared')draft.shared=t.value;","else if(t.dataset.reference){if(draft){draft.individual[t.dataset.reference]=t.value;render()}}else if(t.id==='shared'){if(draft){draft.shared=t.value;render()}}")
after=once(after,"else if(t.id==='time')draft.time=t.value;","else if(t.id==='time'){if(draft){draft.time=t.value;render()}}")
# Request state lives only in the server adapter. Disable currently enabled
# controls for the duration of a request; restore exactly those controls,
# never overriding existing disabled rules or newly rendered controls.
busy_helper="""let studioLocked=[],studioPriorFocus=null;
function setStudioBusy(value,op){
 studioBusy=value;
 const view=$('view'),dialog=$('workspace-dialog'),status=$('studio-operation');
 if(view?.setAttribute)view.setAttribute('aria-busy',String(value));
 if(dialog?.setAttribute)dialog.setAttribute('aria-busy',String(value));
 if(status)status.textContent=value?(op?'Saving changes…':'Loading workspace…'):'';
 if(value){
  studioPriorFocus=document.activeElement;
  studioLocked=Array.from(document.querySelectorAll('#view button,#view input,#view select,#view textarea,#nav button,#create,#command,#bell,#workspace-dialog button,#workspace-dialog input,#workspace-dialog select,#workspace-dialog textarea')).filter(el=>!el.disabled);
  for(const el of studioLocked)el.disabled=true;
 }else{
  for(const el of studioLocked)if(el.isConnected!==false)el.disabled=false;
  const prior=studioPriorFocus;
  if(prior&&studioLocked.includes(prior)&&prior.isConnected!==false&&!prior.disabled&&typeof prior.focus==='function'&&(document.activeElement===document.body||!document.activeElement))prior.focus({preventScroll:true});
  studioLocked=[];studioPriorFocus=null;
 }
}
"""
ca=once(cb,"async function studioRequest(op){",busy_helper+"\nasync function studioRequest(op){")
ca=once(ca,"if(studioBusy)return null;","if(studioBusy){notify('A workspace request is already in progress.');return null}")
ca=once(ca," studioBusy=true;"," setStudioBusy(true,op);")
ca=once(ca,"finally{studioBusy=false}","finally{setStudioBusy(false,op)}")
# Existing native dialog can be dismissed by Escape even while a save is in
# flight; prevent that only during the save, rather than closing/reopening it.
ca=once(ca,"studioRequest();","$('workspace-dialog').addEventListener('cancel',e=>{if(studioBusy)e.preventDefault()});\nstudioRequest();")
assert css.count("{")==css.count("}") and "infinite" not in css
test=p/"test-studio-micro.mjs"
assert not test.exists()
test_code=r"""import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const html=fs.readFileSync(new URL('./content-os-experience-v2.html',import.meta.url),'utf8');
const source=html.split('<script>')[1].split('</script>')[0];
const adapter=fs.readFileSync(new URL('./studio-workspace-client.js',import.meta.url),'utf8');
const nodes=new Map(),listeners={},storage=new Map(),requests=[];
const enabled={disabled:false,isConnected:true},disabled={disabled:true,isConnected:true};
const doc={activeElement:null,body:{},getElementById(id){if(!nodes.has(id)){nodes.set(id,{id,textContent:'',innerHTML:'',hidden:false,open:false,value:'',attrs:{},focus(){doc.activeElement=this},select(){},showModal(){this.open=true},close(){this.open=false},scrollIntoView(){},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,f){(listeners[id+':'+k]??=[]).push(f)}})}return nodes.get(id)},addEventListener(k,f){(listeners[k]??=[]).push(f)},querySelectorAll(q){return q.startsWith('#view button')?[enabled,disabled]:[]},querySelector(){return null}};
const win={location:{hash:'#home'},history:{pushState(_a,_b,h){win.location.hash=h}},addEventListener(){},scrollTo(){},matchMedia(){return {matches:false}}};
const fetch=(...args)=>new Promise((resolve,reject)=>requests.push({args,resolve,reject}));
const ctx=vm.createContext({document:doc,window:win,fetch,STUDIO_TOKEN:'fixture',localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},crypto:{randomUUID},setTimeout:()=>0,clearTimeout(){},requestAnimationFrame:f=>f(),console,assert});
vm.runInContext(source,ctx);
const run=s=>vm.runInContext(s,ctx);
run("notify('Saved locally')");assert.equal(doc.getElementById('studio-feedback').textContent,'Saved locally');assert.equal(doc.getElementById('toast').hidden,false);
run("addEntry('account','Example','LinkedIn');addEntry('reference','First');addEntry('reference','Second');goto('Create Post');draft.targets=[state.accounts[0].id];advanceStep('next')");
const second=run("state.library[1].id");
for(const f of listeners.change)f({target:{id:'shared',dataset:{},value:second}});
assert.equal(run('draft.shared'),second);assert(doc.getElementById('view').innerHTML.includes('Second'));
const fixture=run('state');
vm.runInContext(adapter,ctx);
assert.equal(requests.length,1);assert(enabled.disabled);assert(disabled.disabled);
assert.equal(doc.getElementById('studio-operation').textContent,'Loading workspace…');
assert.equal(doc.getElementById('view').attrs['aria-busy'],'true');
let duplicate=run("studioRequest({type:'plan'})");assert.equal(await duplicate,null);assert.equal(requests.length,1);
assert(doc.getElementById('studio-feedback').textContent.includes('already in progress'));
requests[0].resolve({ok:true,json:async()=>({state:fixture,version:1,galleryAvailable:true})});
await new Promise(resolve=>setImmediate(resolve));
assert(!enabled.disabled);assert(disabled.disabled);assert.equal(doc.getElementById('studio-operation').textContent,'');
assert.equal(doc.getElementById('view').attrs['aria-busy'],'false');
const failed=run("studioRequest({type:'preference',key:'approval',value:true})");assert(enabled.disabled);
requests[1].reject(new Error('Fixture network failure'));assert.equal(await failed,null);
assert(!enabled.disabled);assert(disabled.disabled);assert.equal(doc.getElementById('studio-feedback').textContent,'Fixture network failure');
assert.equal(doc.getElementById('studio-operation').textContent,'');
console.log('PASS: live status, immediate reference summary, in-flight lock, duplicate guard, existing disabled states, and failure recovery. No live network or browser.');
"""
backup=p.parent/"backups"/("studio-micro-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
backup.mkdir(parents=True,exist_ok=False)
for item in (f,client):shutil.copy2(item,backup/item.name)
try:
    f.write_text(after,encoding="utf8")
    client.write_text(ca,encoding="utf8")
    test.write_text(test_code,encoding="utf8")
    subprocess.run(["node","--check",str(client)],cwd=p,check=True)
    for name in ("test-experience-v2.mjs","test-studio-navigation.mjs","test-studio-transitions.mjs","test-studio-scroll.mjs","test-studio-micro.mjs"):
        subprocess.run(["node",str(p/name)],cwd=p,check=True)
    assert f.read_text(encoding="utf8")==after and client.read_text(encoding="utf8")==ca
except Exception:
    for item in (f,client):shutil.copy2(backup/item.name,item)
    test.unlink(missing_ok=True)
    raise
report={"phase":"Micro-interactions","press_feedback_ms":140,"toast_motion_ms":220,"toast_visible_ms":6500,"live_feedback":True,"request_lock":True,"duplicate_request_feedback":True,"existing_disabled_states_preserved":True,"summary_updates":True,"reduced_motion":True,"regressions":["base","navigation","transitions","scroll","micro"],"mocked_network_only":True,"browser_visual_test":"pending","app_server_started":False,"backup":str(backup),"sha256":hashlib.sha256(after.encode("utf8")).hexdigest()}
(p/"studio-micro-review.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf8")
print("PASS: Phase 8 applied and tested.")
print(json.dumps(report,indent=2))
