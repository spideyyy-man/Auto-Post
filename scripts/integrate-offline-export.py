from pathlib import Path
from datetime import datetime
import shutil
base=Path(__file__).parent
changes={}
def edit(name, pairs):
 p=base/name;s=p.read_text(encoding='utf8')
 for a,b in pairs:
  if s.count(a)!=1:raise RuntimeError(f'{name}: unexpected match count {s.count(a)} for {a[:100]}')
  s=s.replace(a,b,1)
 changes[p]=s
edit('approve.mjs',[
 ("import {existingOpenWAEnv,serviceAdmin} from './service-admin.mjs';","import {existingOpenWAEnv,serviceAdmin} from './service-admin.mjs';\nimport {exportGallery} from './offline-export.mjs';"),
 ("  if(url.pathname==='/api/gallery/duplicate')","  if(url.pathname==='/api/gallery/export')return json(200,await exportGallery(LI,gallery(),String(body.id),body.revision));\n  if(url.pathname==='/api/gallery/duplicate')")])
edit('gallery-ui.js',[
 (" const manual=h('button',{onclick:()=>void flush()},'Save now');",""" const manual=h('button',{onclick:()=>void flush()},'Save now');
 const exportBtn=h('button',{onclick:async()=>{if(!await flush())return;exportBtn.disabled=true;try{const r=await api('/api/gallery/export',{id:post.id,revision:post.revision});status.textContent='Manual export saved ('+r.files+' files): '+r.folder+' — no publishing or schedule change.';}catch(e){status.textContent=e.message;}finally{exportBtn.disabled=false;}}},'Export for manual posting');"""),
 ("back,manual,ready,revisions,showSchedule","back,manual,ready,revisions,showSchedule,exportBtn"),
 ("wa.reachable?'Local endpoint responding':'Local endpoint offline'","wa.reachable?'Local port listening — session: '+(wa.readiness||'unverified'):'Local endpoint offline'"),
 ("p.reachable?'Local endpoint responding':'Local endpoint offline'","p.reachable?'Local port listening — verify Postiz login':'Local endpoint offline'")])
edit('service-admin.mjs',[
 ("import crypto from 'node:crypto';","import crypto from 'node:crypto';\nimport net from 'node:net';\nimport {localPublishers} from './local-publishers.mjs';"),
 (" async function probe(url){try{const r=await fetch(url,{signal:AbortSignal.timeout(2500),redirect:'manual'});return r.status>0&&r.status<500;}catch{return false;}}"," async function probe(port){return new Promise(resolve=>{const s=net.createConnection({host:'127.0.0.1',port});let settled=false;const finish=v=>{if(settled)return;settled=true;s.destroy();resolve(v);};s.setTimeout(1500);s.once('connect',()=>finish(true));s.once('error',()=>finish(false));s.once('timeout',()=>finish(false));});}"),
 ("  const wa=await probe('http://127.0.0.1:8080/health'),postiz=await probe('http://127.0.0.1:4007/');","  const [wa,postiz]=await Promise.all([probe(8080),probe(4007)]);const readiness=wa?(await localPublishers({env:existingOpenWAEnv()}).waStatus()).state:'offline';"),
 ("openwa:{installed:waInstalled(),reachable:wa,managed:","openwa:{installed:waInstalled(),reachable:wa,readiness,managed:"),
 ("if(await probe('http://127.0.0.1:8080/health'))","if(await probe(8080))")])
for name in ['test_acceptance.mjs','test_browser.mjs','test_upgrade.mjs','test_gallery.mjs']:
 edit(name,[("'service-admin.mjs']","'service-admin.mjs','offline-export.mjs']")])
backup=base.parent/'backups'/('offline-export-source-'+datetime.now().strftime('%Y%m%d-%H%M%S'))
backup.mkdir(parents=True,exist_ok=False)
for p,s in changes.items():
 shutil.copy2(p,backup/p.name)
for p,s in changes.items():p.write_text(s,encoding='utf8')
print('Applied offline export and service readiness changes; previous sources backed up.')
