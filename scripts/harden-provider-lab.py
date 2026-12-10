from pathlib import Path
from datetime import datetime
import shutil
base=Path(__file__).parent
changes={}
def patch(name,pairs):
 p=base/name;s=p.read_text(encoding='utf8')
 for a,b in pairs:
  if s.count(a)!=1:raise RuntimeError(f'{name}: unexpected matches {s.count(a)} for {a[:90]}')
  s=s.replace(a,b,1)
 changes[p]=s
patch('provider-lab.mjs',[
 ("import {DatabaseSync} from 'node:sqlite';","import {DatabaseSync} from 'node:sqlite';\nimport {checkDraft} from './studio-core.mjs';"),
 ("export function releaseInventory(","""const fileHash=p=>{const h=crypto.createHash('sha256'),fd=fs.openSync(p,'r'),buffer=Buffer.alloc(65536);try{let n;while((n=fs.readSync(fd,buffer,0,buffer.length,null))>0)h.update(buffer.subarray(0,n));return h.digest('hex')}finally{fs.closeSync(fd)}};
const candidatePlatforms={postiz:['linkedin','youtube','instagram','facebook','threads','x'],trypost:['linkedin','youtube','instagram','facebook','threads','x'],'open-post':['linkedin','x'],openpost:['linkedin','youtube','instagram','facebook','threads','x'],manual:['linkedin','youtube','instagram','facebook','threads','x']};
export function compareInventory(previous,current){
 if(!previous)return {baseline:false,changes:[],note:'Capture the first release baseline.'};
 const fields=x=>({node:x.node,composeCommit:x.postiz.composeCommit,composeHash:x.postiz.compose.sha256||null,images:JSON.stringify(x.postiz.images),waVersion:x.openwa.package?.version||null,waLock:x.openwa.lockfile.sha256||null,waLicense:x.openwa.licenseFile.sha256||null});
 const a=fields(previous),b=fields(current);return {baseline:true,changes:Object.keys(a).filter(k=>a[k]!==b[k]),note:'Change detection only; not a security or compatibility guarantee.'};
}
export function releaseInventory("""),
 ("const read=(p)=>{try{return fs.readFileSync(p)}catch{return null}};","const read=(p)=>{try{const st=fs.statSync(p);return st.isFile()&&st.size<=16*1024*1024?fs.readFileSync(p):null}catch{return null}};"),
 ("const file=(p)=>{const b=read(p);return b?{present:true,sha256:hash(b),bytes:b.length}:{present:false}};","const file=(p)=>{try{const st=fs.statSync(p);return st.isFile()?{present:true,sha256:fileHash(p),bytes:st.size}:{present:false}}catch{return {present:false}}};"),
 ("const listRuns=()=>db.prepare('SELECT * FROM provider_rehearsals ORDER BY created DESC LIMIT 100').all().map(r=>({...r,manifest:JSON.parse(r.manifest)}));","""const listRuns=()=>db.prepare('SELECT * FROM provider_rehearsals ORDER BY created DESC LIMIT 100').all().map(r=>{const manifest=JSON.parse(r.manifest),stale=manifest.plans.some(i=>{try{const p=bank.get(i.id);return p.revision!==i.revision||p.state!=='ready'||!!p.linked_key}catch{return true}});return {...r,manifest,stale}});
 const latestInventory=()=>{const r=db.prepare('SELECT payload FROM provider_release_inventory ORDER BY created DESC,rowid DESC LIMIT 1').get();return r?JSON.parse(r.payload):null};"""),
 ("!Array.isArray(items)||!items.length||items.length>10||new Set(items.map(i=>i.id)).size!==items.length","!Array.isArray(items)||!items.length||items.length>10||items.some(i=>!i||typeof i.id!=='string'||!Number.isInteger(i.revision))||new Set(items.map(i=>i.id)).size!==items.length"),
 ("if(provider==='open-post'&&!['linkedin','x'].includes(p.platform))throw fail('This candidate does not support the selected gallery platform.');","""if(!candidatePlatforms[provider]?.includes(p.platform))throw fail('The selected platform is outside this candidate's local rehearsal matrix.');
   if(checkDraft(p.body).some(w=>w.level==='error'&&w.message.includes('credential'))||checkDraft(p.title).some(w=>w.level==='error'&&w.message.includes('credential')))throw fail('Remove possible credentials from the draft.');
   for(const a of p.assets){const src=bank.asset(a.id);if(fs.statSync(src.file).size!==a.bytes||fileHash(src.file)!==a.id)throw fail('Attachment integrity check failed.',409);}""".replace("candidate's","candidate")),
 ("const digest=hash(JSON.stringify(plans)),id=crypto.randomUUID();","plans.sort((a,b)=>a.id.localeCompare(b.id));const digest=hash(JSON.stringify(plans)),id=crypto.randomUUID();"),
 ("steps:['Validate source revisions','Check candidate platform support','Review text and ordered media','Await future real account authorization and separate approval']","steps:['Source revisions and attachment hashes checked','Local candidate platform matrix checked (live compatibility unverified)','Review text and ordered media','Await future real account authorization and separate approval']"),
 ("function capture(){const payload=releaseInventory({postizRoot,waRoot});const id=crypto.randomUUID();","function capture(){const payload=releaseInventory({postizRoot,waRoot});payload.drift=compareInventory(latestInventory(),payload);const id=crypto.randomUUID();"),
 ("function overview(){const inventory=db.prepare('SELECT payload FROM provider_release_inventory ORDER BY created DESC LIMIT 1').get();return {providers,campaigns:listCampaigns(),rehearsals:listRuns(),inventory:inventory?JSON.parse(inventory.payload):null,","function overview(){return {providers,campaigns:listCampaigns(),rehearsals:listRuns(),inventory:latestInventory(),"),
])
patch('gallery-ui.js',[
 ("h('p',{class:'why'},inv.note))","h('p',{class:'why'},inv.note),inv.drift?h('p',{class:'why'},inv.drift.baseline?(inv.drift.changes.length?'Changed since last capture: '+inv.drift.changes.join(', '):'No changes to tracked release fields'):'First recorded baseline'):'')"),
 ("r.provider+' · '+r.created+' · simulation only'","r.provider+' · '+r.created+' · simulation only'+(r.stale?' · source changed':'')")
])
patch('test_gallery.mjs',[
 (" const versions=await call('/api/gallery/versions?id='+p.id);",""" const campaign=(await call('/api/provider-lab/campaign',{title:'Fixture launch'})).id;
 const campaignArgs={campaignId:campaign,provider:'manual',items:[{id:updated.id,revision:updated.revision}]};
 await call('/api/provider-lab/rehearse',{...campaignArgs,items:[{id:updated.id,revision:updated.revision-1}]},409);
 await call('/api/provider-lab/rehearse',{...campaignArgs,items:[null]},400);
 const run=await call('/api/provider-lab/rehearse',campaignArgs);assert.equal(run.duplicate,false);
 assert.equal((await call('/api/provider-lab/rehearse',campaignArgs)).id,run.id);
 const firstInventory=await call('/api/provider-lab/inventory',{});assert.equal(firstInventory.drift.baseline,false);
 const nextInventory=await call('/api/provider-lab/inventory',{});assert.equal(nextInventory.drift.baseline,true);assert.equal(nextInventory.drift.changes.length,0);
 let lab=await call('/api/provider-lab');assert.equal(lab.publishing,false);assert.equal(lab.rehearsals[0].manifest.publishing,false);assert.equal(lab.rehearsals[0].stale,false);
 await call('/api/gallery/save',{id:updated.id,revision:updated.revision,platform:'linkedin',title:updated.title,body:'Revised after rehearsal',assets:updated.assets.map(a=>a.id),state:'ready'});
 lab=await call('/api/provider-lab');assert.equal(lab.rehearsals[0].stale,true);assert.equal((await call('/api/posts')).schedule.jobs.length,0);
 console.log('PASS: provider campaign simulation, stale revision rejection, media integrity, replay deduplication, release drift baseline and stale rehearsal detection; no live publishing.');
 const versions=await call('/api/gallery/versions?id='+p.id);""")
])
backup=base.parent/'backups'/('provider-lab-hardening-'+datetime.now().strftime('%Y%m%d-%H%M%S'))
backup.mkdir(parents=True,exist_ok=False)
for p,s in changes.items():shutil.copy2(p,backup/p.name)
for p,s in changes.items():p.write_text(s,encoding='utf8')
print('Provider lab hardened, source backups created, tests extended.')
