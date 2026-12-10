import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {checkDraft} from './studio-core.mjs';
const fail=(m,code=400)=>Object.assign(Error(m),{code});
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const iso=()=>new Date().toISOString();
export const providers=[
{id:'postiz',name:'Postiz',license:'AGPL-3.0',role:'Primary publishing candidate',stack:'Compose, PostgreSQL, Redis, Temporal',url:'https://github.com/gitroomhq/postiz-app',features:'Multi-network publishing, API, calendar',risk:'Resource demand, social API authorization',mode:'prepared; live publishing unverified'},
{id:'trypost',name:'TryPost',license:'AGPL-3.0',role:'Alternative publisher',stack:'Laravel / Docker',url:'https://github.com/trypostit/trypost',features:'Per-network variations, review workflows',risk:'Provider credentials, deployment overhead',mode:'research only'},
{id:'open-post',name:'Open-Post',license:'MIT',role:'Lightweight candidate',stack:'Node.js + SQLite',url:'https://github.com/CodesbyFebin/Open-Post',features:'Sandbox, lightweight scheduler',risk:'Small project, fewer networks, live tests required',mode:'research only'},
{id:'openpost',name:'OpenPost',license:'AGPL-3.0-only',role:'Alternative publisher',stack:'One container with PostgreSQL (current README)',url:'https://github.com/getopenpost/openpost',features:'Multi-network support, media storage',risk:'Version-dependent architecture, external APIs',mode:'research only'},
{id:'activepieces',name:'Activepieces',license:'MIT community / commercial enterprise',role:'Workflow inspiration',stack:'Self-hosted workflow engine',url:'https://github.com/activepieces/activepieces',features:'Modular steps and connectors',risk:'Extra service and enterprise limits',mode:'research only'},
{id:'node-red',name:'Node-RED',license:'Apache-2.0',role:'Local workflow inspiration',stack:'Node.js',url:'https://nodered.org/about/license/',features:'Event-driven modular flows',risk:'Connector maintenance and execution permissions',mode:'research only'},
{id:'openwa',name:'open-wa (wa-automate)',license:'Hippocratic + Do Not Harm 1.1; feature licenses',role:'Existing messaging gateway',stack:'Node.js / WhatsApp client',url:'https://openwa.dev/docs/licensing/pricing/',features:'Local session and HTTP interface',risk:'Unofficial protocol, feature licensing, upstream changes',mode:'installed; live sends unverified'},
{id:'meta',name:'WhatsApp Business Platform',license:'Provider terms',role:'Official messaging alternative',stack:'Meta Cloud API',url:'https://developers.facebook.com/documentation/business-messaging/whatsapp/overview',features:'Official authorization and message API',risk:'Pricing, consent, eligibility and template requirements',mode:'research only'},
{id:'manual',name:'Manual export',license:'Local Content OS code',role:'Current independent fallback',stack:'Node.js + SQLite',url:'',features:'Ordered media, text, checksums',risk:'Manual review and posting required',mode:'local available'}
];
const fileHash=p=>{const h=crypto.createHash('sha256'),fd=fs.openSync(p,'r'),buffer=Buffer.alloc(65536);try{let n;while((n=fs.readSync(fd,buffer,0,buffer.length,null))>0)h.update(buffer.subarray(0,n));return h.digest('hex')}finally{fs.closeSync(fd)}};
const candidatePlatforms={postiz:['linkedin','youtube','instagram','facebook','threads','x'],trypost:['linkedin','youtube','instagram','facebook','threads','x'],'open-post':['linkedin','x'],openpost:['linkedin','youtube','instagram','facebook','threads','x'],manual:['linkedin','youtube','instagram','facebook','threads','x']};
export function compareInventory(previous,current){
 if(!previous)return {baseline:false,changes:[],note:'Capture the first release baseline.'};
 const fields=x=>({node:x.node,composeCommit:x.postiz.composeCommit,composeHash:x.postiz.compose.sha256||null,images:JSON.stringify(x.postiz.images),waVersion:x.openwa.package?.version||null,waLock:x.openwa.lockfile.sha256||null,waLicense:x.openwa.licenseFile.sha256||null});
 const a=fields(previous),b=fields(current);return {baseline:true,changes:Object.keys(a).filter(k=>a[k]!==b[k]),note:'Change detection only; not a security or compatibility guarantee.'};
}
export function releaseInventory({postizRoot,waRoot}={}){
 const read=(p)=>{try{const st=fs.statSync(p);return st.isFile()&&st.size<=16*1024*1024?fs.readFileSync(p):null}catch{return null}};
 const file=(p)=>{try{const st=fs.statSync(p);return st.isFile()?{present:true,sha256:fileHash(p),bytes:st.size}:{present:false}}catch{return {present:false}}};
 const packageInfo=waRoot?read(path.join(waRoot,'node_modules','@open-wa','wa-automate','package.json')):null;
 let wa=null;try{const j=JSON.parse(packageInfo);wa={name:j.name,version:j.version,license:j.license}}catch{}
 let commit=null;try{const h=read(path.join(postizRoot,'.git','HEAD')).toString().trim();const raw=h.startsWith('ref: ')?read(path.join(postizRoot,'.git',h.slice(5)))?.toString().trim():h;if(/^[a-f0-9]{40}$/.test(raw))commit=raw}catch{}
 const compose=postizRoot?read(path.join(postizRoot,'compose.content-os.yaml')):null;
 const images=compose?[...new Set(compose.toString().split(/\r?\n/).map(l=>l.match(/^\s*image:\s*["']?([A-Za-z0-9._/@:-]+)["']?\s*(?:#.*)?$/)?.[1]).filter(Boolean))]:[];
 return {captured:iso(),node:process.version,postiz:{composeCommit:commit,compose:postizRoot?file(path.join(postizRoot,'compose.content-os.yaml')):{present:false},images:images.map(image=>({image,digestPinned:/@sha256:[a-f0-9]{64}$/.test(image)}))},openwa:{package:wa,lockfile:waRoot?file(path.join(waRoot,'package-lock.json')):{present:false},licenseFile:waRoot?file(path.join(waRoot,'node_modules','@open-wa','wa-automate','LICENSE.md')):{present:false}},note:'Inventory only: no secrets, image pulls, updates or rollback. A Compose commit does not pin container images. External APIs may change.'};
}
export function openProviderLab(root,bank,{postizRoot,waRoot}={}){
 const db=new DatabaseSync(path.join(root,'data','linkedin.sqlite'));db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS provider_campaigns(id TEXT PRIMARY KEY,title TEXT NOT NULL,created TEXT NOT NULL); CREATE TABLE IF NOT EXISTS provider_rehearsals(id TEXT PRIMARY KEY,campaign TEXT NOT NULL,provider TEXT NOT NULL,manifest TEXT NOT NULL,digest TEXT NOT NULL,created TEXT NOT NULL, UNIQUE(campaign,provider,digest)); CREATE TABLE IF NOT EXISTS provider_release_inventory(id TEXT PRIMARY KEY,payload TEXT NOT NULL,created TEXT NOT NULL)");
 const listCampaigns=()=>db.prepare('SELECT * FROM provider_campaigns ORDER BY created DESC LIMIT 100').all();
 const listRuns=()=>db.prepare('SELECT * FROM provider_rehearsals ORDER BY created DESC LIMIT 100').all().map(r=>{const manifest=JSON.parse(r.manifest),stale=manifest.plans.some(i=>{try{const p=bank.get(i.id);return p.revision!==i.revision||p.state!=='ready'||!!p.linked_key}catch{return true}});return {...r,manifest,stale}});
 const latestInventory=()=>{const r=db.prepare('SELECT payload FROM provider_release_inventory ORDER BY created DESC,rowid DESC LIMIT 1').get();return r?JSON.parse(r.payload):null};
 function campaign(title){if(typeof title!=='string'||!title.trim()||title.length>100||/[\r\n]/.test(title))throw fail('Enter a short campaign title.');const id=crypto.randomUUID();db.prepare('INSERT INTO provider_campaigns VALUES(?,?,?)').run(id,title.trim(),iso());return id}
 function rehearse({campaignId,provider,items}){
  if(!db.prepare('SELECT id FROM provider_campaigns WHERE id=?').get(campaignId)||!providers.some(p=>p.id===provider&&['postiz','trypost','open-post','openpost','manual'].includes(p.id))||!Array.isArray(items)||!items.length||items.length>10||items.some(i=>!i||typeof i.id!=='string'||!Number.isInteger(i.revision))||new Set(items.map(i=>i.id)).size!==items.length)throw fail('Select a campaign, publishing candidate and 1–10 different drafts.');
  const plans=items.map(i=>{const p=bank.get(i.id);if(p.revision!==i.revision||p.state!=='ready'||p.linked_key)throw fail('Choose unchanged, unassigned ready drafts.',409);if(!candidatePlatforms[provider]?.includes(p.platform))throw fail('The selected platform is outside this candidate local rehearsal matrix.');
   if(checkDraft(p.body).some(w=>w.level==='error'&&w.message.includes('credential'))||checkDraft(p.title).some(w=>w.level==='error'&&w.message.includes('credential')))throw fail('Remove possible credentials from the draft.');
   for(const a of p.assets){const src=bank.asset(a.id);if(fs.statSync(src.file).size!==a.bytes||fileHash(src.file)!==a.id)throw fail('Attachment integrity check failed.',409);}return {id:p.id,revision:p.revision,platform:p.platform,title:p.title,text:p.body,assets:p.assets.map(a=>({id:a.id,name:a.name,type:a.type,bytes:a.bytes}))}});
  plans.sort((a,b)=>a.id.localeCompare(b.id));const digest=hash(JSON.stringify(plans)),id=crypto.randomUUID();
  const manifest={schema:1,mode:'simulation-only',publishing:false,provider,steps:['Source revisions and attachment hashes checked','Local candidate platform matrix checked (live compatibility unverified)','Review text and ordered media','Await future real account authorization and separate approval'],plans};
  const old=db.prepare('SELECT id FROM provider_rehearsals WHERE campaign=? AND provider=? AND digest=?').get(campaignId,provider,digest);if(old)return {id:old.id,duplicate:true};
  db.prepare('INSERT INTO provider_rehearsals VALUES(?,?,?,?,?,?)').run(id,campaignId,provider,JSON.stringify(manifest),digest,iso());return {id,duplicate:false};
 }
 function capture(){const payload=releaseInventory({postizRoot,waRoot});payload.drift=compareInventory(latestInventory(),payload);const id=crypto.randomUUID();db.prepare('INSERT INTO provider_release_inventory VALUES(?,?,?)').run(id,JSON.stringify(payload),iso());return payload}
 function overview(){return {providers,campaigns:listCampaigns(),rehearsals:listRuns(),inventory:latestInventory(),eligible:bank.list().filter(p=>p.state==='ready'&&!p.linked_key).map(p=>({id:p.id,revision:p.revision,title:p.title,platform:p.platform})),publishing:false};}
 return {campaign,rehearse,capture,overview,close:()=>db.close()};
}
