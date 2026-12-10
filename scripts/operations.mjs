import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {DatabaseSync,backup} from 'node:sqlite';
import {openCore} from './upgrade-core.mjs';
import {openScheduler,validatePolicy,suggestions} from './scheduler-core.mjs';
import {parseWeek,updatePost,tables,timing} from './approve.mjs';
import {openStudio,checkDraft} from './studio-core.mjs';
import {observeRemote,publisherConfigured} from './publisher.mjs';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const iso=()=>new Date().toISOString();
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const DAY=864e5;
export function openOps(root){
 const db=new DatabaseSync(path.join(root,'data','linkedin.sqlite'));
 db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS ops_settings(id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS ops_alerts(id TEXT PRIMARY KEY,kind TEXT NOT NULL,detail TEXT NOT NULL,created TEXT NOT NULL,seen INTEGER NOT NULL DEFAULT 0,resolved INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS ops_runs(id INTEGER PRIMARY KEY,at TEXT NOT NULL,kind TEXT NOT NULL,detail TEXT NOT NULL); CREATE TABLE IF NOT EXISTS ops_snapshots(name TEXT PRIMARY KEY,created TEXT NOT NULL,files INTEGER NOT NULL,bytes INTEGER NOT NULL,missing INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS writing_preferences(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL,updated TEXT NOT NULL);");
 const settings=()=>({autoMove:true,autoScan:true,...JSON.parse(db.prepare('SELECT payload FROM ops_settings WHERE id=1').get()?.payload||'{}')});
 function configure(v){if(typeof v.autoMove!=='boolean'||typeof v.autoScan!=='boolean')throw Object.assign(Error('Choose valid maintenance settings.'),{code:400});db.prepare('INSERT OR REPLACE INTO ops_settings VALUES(1,?)').run(JSON.stringify({autoMove:v.autoMove,autoScan:v.autoScan}));return settings();}
 const record=(kind,detail)=>db.prepare('INSERT INTO ops_runs(at,kind,detail) VALUES(?,?,?)').run(iso(),kind,String(detail).slice(0,500));
 const alert=(id,kind,detail)=>db.prepare('INSERT OR IGNORE INTO ops_alerts(id,kind,detail,created) VALUES(?,?,?,?)').run(id,kind,detail,iso());
 const resolve=id=>db.prepare('UPDATE ops_alerts SET resolved=1 WHERE id=?').run(id);
 const acknowledge=id=>db.prepare('UPDATE ops_alerts SET seen=1 WHERE id=?').run(id);
 const preference=()=>db.prepare('SELECT body,updated FROM writing_preferences WHERE id=1').get()||{body:'',updated:null};
 function setPreference(body){if(typeof body==='string'&&checkDraft(body).some(w=>w.level==='error'&&w.message.includes('credential')))throw Object.assign(Error('Remove possible credentials from preferences.'),{code:400});if(typeof body!=='string'||body.length>1500)throw Object.assign(Error('Writing preferences must be at most 1500 characters.'),{code:400});db.prepare('INSERT OR REPLACE INTO writing_preferences VALUES(1,?,?)').run(body.trim(),iso());return preference();}
 function overview(){return {settings:settings(),preference:preference(),alerts:db.prepare('SELECT * FROM ops_alerts ORDER BY created DESC LIMIT 50').all(),runs:db.prepare('SELECT * FROM ops_runs ORDER BY id DESC LIMIT 20').all(),snapshots:db.prepare('SELECT * FROM ops_snapshots ORDER BY created DESC LIMIT 10').all()};}
 return {db,settings,configure,record,alert,resolve,acknowledge,preference,setPreference,overview,close:()=>db.close()};
}
export function maintain(root,now=Date.now(),{allowMove=true}={}){
 const ops=openOps(root),scheduler=openScheduler(root),core=openCore(root);
 try{
  let src=core.read('week.md',parseWeek),next=src,posts=parseWeek(src).posts;
  const rules=scheduler.settings(),settings=ops.settings(),slots=timing(core.read('insights.md')),moves=[];
  // Only never-approved, locked, ordinary drafts. No queued, failed or previously approved job is moved.
  if(allowMove&&settings.autoMove&&!rules.vacation){
   src=core.read('week.md',parseWeek);next=src;posts=parseWeek(src).posts;
   for(const p of posts.filter(p=>p.status==='drafted'&&Date.parse(p.date+'T'+p.time+':00+05:30')<=now)){
    if(scheduler.latest(p.key))continue;
    const occupied=parseWeek(next).posts;
    const choices=suggestions(p,occupied,slots,rules,now+15*60e3).filter(x=>!validatePolicy({...p,...x},occupied,rules,{now}).warnings.length);
    const chosen=choices.find(x=>x.preferred)||choices[0];
    if(!chosen){ops.alert('missed:'+p.key+':'+p.date,'missed','No available replacement slot for '+p.project+'.');continue;}
    for(const q of occupied.filter(q=>q.n===p.n&&(q.status==='option'||q.key===p.key)))next=updatePost(next,q.key,{date:chosen.date,time:chosen.time});
    moves.push({key:p.key,project:p.project,from:p.date+' '+p.time,to:chosen.date+' '+chosen.time});
   }
   if(moves.length){core.write('week.md',next,parseWeek);for(const m of moves)ops.alert('moved:'+m.key+':'+m.from,'rescheduled',m.project+' moved from '+m.from+' to '+m.to+' IST. Still awaiting approval.');}
  }
  const jobs=scheduler.overview().jobs;
  for(const j of jobs){const id='job:'+j.id;if(['uncertain','blocked','unarmed'].includes(j.state))ops.alert(id,'scheduling',j.project+': '+j.state+(j.error?' — '+j.error:''));else ops.resolve(id);}
  if(!process.env.UPLIKA_API_KEY||!process.env.LINKEDIN_UPLIKA_ACCOUNT_ID)ops.alert('direct-not-configured','authorization','Direct Uplika authorization is not configured; live remote status is unavailable.');else ops.resolve('direct-not-configured');
  let projects=[];
  // At most one curated metadata scan per day.
  const scan=ops.db.prepare("SELECT at FROM ops_runs WHERE kind='project-scan' ORDER BY id DESC LIMIT 1").get();
  if(settings.autoScan&&(!scan||now-Date.parse(scan.at)>DAY)){
   const catalog=tables(core.read('projects.md'))[0]?.rows||[];
   if(catalog.length){projects=openStudio(root).scan(catalog,path.resolve(root,'..','..'));for(const p of projects.filter(x=>x.changed))ops.alert('milestone:'+p.project+':'+p.commit,'project',p.project+' has a newer Git commit dated '+p.date+'. Review before drafting.');ops.record('project-scan','Observed '+projects.length+' curated repositories.');}
  }
  ops.record('maintenance','Moved '+moves.length+' unapproved drafts; '+jobs.length+' queue records checked.');
  return {moves,alerts:ops.overview().alerts.filter(a=>!a.seen&&!a.resolved).length,projects:projects.length};
 }finally{scheduler.close();ops.close();}
}
const included=['brain','scripts','data/exports','data/outbox','data/uploads','data/approved-media','data/source-media','data/gallery-media','data/manual-exports','data/linkedin-posts.json','README.md'];
function listFiles(root,rel,out){
 const f=path.join(root,rel);if(!fs.existsSync(f))return;
 const st=fs.lstatSync(f);if(st.isSymbolicLink())return;
 if(st.isDirectory()){for(const n of fs.readdirSync(f)){if(n==='__pycache__'||n.endsWith('.tmp'))continue;listFiles(root,path.join(rel,n),out);}}
 else if(st.isFile())out.push(rel);
}
export async function fullBackup(root){
 const ops=openOps(root),db=ops.db,name='complete-'+iso().replace(/[:.]/g,'-')+'-'+crypto.randomUUID().slice(0,6),dest=path.join(root,'backups',name);
 const manifest={created:iso(),root,files:[],externalMedia:[],missing:[],scope:'Project sources, database, drafts, exports, outbox, uploaded and approved media, plus referenced original attachments. Excludes provider work, credentials and unrelated directories.'};
 fs.mkdirSync(dest,{recursive:true});
 const copy=(src,rel)=>{
  const a=fs.statSync(src);if(!a.isFile())throw Error('Not a file');
  const target=path.join(dest,rel);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(src,target);
  const b=fs.readFileSync(target),after=fs.statSync(src);
  if(a.size!==after.size||a.mtimeMs!==after.mtimeMs||b.length!==a.size)throw Error('Source changed during snapshot.');
  const item={path:rel.replace(/\\/g,'/'),bytes:b.length,sha256:sha(b)};manifest.files.push(item);return item;
 };
 try{
  const before=db.prepare('PRAGMA data_version').get().data_version;
  const source=[];for(const rel of included)listFiles(root,rel,source);
  for(const rel of source)copy(path.join(root,rel),rel);
  const week=path.join(root,'brain','week.md');
  if(fs.existsSync(week))for(const f of new Set(parseWeek(fs.readFileSync(week,'utf8')).posts.flatMap(p=>p.files))){
   try{const actual=fs.realpathSync(f),rel=path.relative(root,actual);
    if(!rel.startsWith('..')&&!path.isAbsolute(rel)&&source.some(x=>path.normalize(x)===path.normalize(rel)))continue;
    const ext=path.extname(actual).toLowerCase();if(!['.jpg','.jpeg','.png','.webp','.gif','.mp4','.mov','.webm'].includes(ext))throw Error('Unsupported referenced file.');
    const item=copy(actual,path.join('external-media',sha(actual).slice(0,24)+ext));manifest.externalMedia.push({original:actual,backup:item.path});
   }catch(e){manifest.missing.push({original:f,reason:String(e.message).slice(0,200)});}
  }
  const sqlite=path.join(dest,'linkedin.sqlite');await backup(db,sqlite);
  const check=new DatabaseSync(sqlite,{readOnly:true});try{if(check.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('SQLite backup failed integrity check.');}finally{check.close();}
  if(db.prepare('PRAGMA data_version').get().data_version!==before)throw Error('Database changed during snapshot; retry while idle.');
  const b=fs.readFileSync(sqlite);manifest.files.push({path:'linkedin.sqlite',bytes:b.length,sha256:sha(b)});
  for(const item of manifest.files){const b=fs.readFileSync(path.join(dest,item.path));if(b.length!==item.bytes||sha(b)!==item.sha256)throw Error('Backup hash mismatch.');}
  manifest.integrity='ok';fs.writeFileSync(path.join(dest,'manifest.json'),JSON.stringify(manifest,null,2));
  const bytes=manifest.files.reduce((n,f)=>n+f.bytes,0);
  ops.db.prepare('INSERT INTO ops_snapshots VALUES(?,?,?,?,?)').run(name,manifest.created,manifest.files.length,bytes,manifest.missing.length);
  return {name,files:manifest.files.length,bytes,missing:manifest.missing.length,integrity:'ok'};
 }catch(e){fs.writeFileSync(path.join(dest,'INCOMPLETE.txt'),String(e.message));throw e;}finally{ops.close();}
}
export async function verifyBackup(root,name){
 if(typeof name!=='string'||!/^complete-[0-9TZ-]+-[a-f0-9]{6}$/.test(name))throw Object.assign(Error('Invalid snapshot name.'),{code:400});
 const dir=path.join(root,'backups',name),manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
 if(manifest.integrity!=='ok'||!Array.isArray(manifest.files)||fs.existsSync(path.join(dir,'INCOMPLETE.txt')))throw Error('Snapshot incomplete.');
 for(const f of manifest.files){const target=fs.realpathSync(path.resolve(dir,f.path)),rel=path.relative(fs.realpathSync(dir),target);if(rel.startsWith('..')||path.isAbsolute(rel))throw Error('Unexpected manifest path.');const b=fs.readFileSync(target);if(b.length!==f.bytes||sha(b)!==f.sha256)throw Error('Hash mismatch: '+f.path);}
 const check=new DatabaseSync(path.join(dir,'linkedin.sqlite'),{readOnly:true});try{if(check.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('SQLite integrity failed.');}finally{check.close();}
 return {name,integrity:'ok',files:manifest.files.length,missing:manifest.missing.length,restoreReady:manifest.missing.length===0};
}
export async function remoteSweep(root,now=Date.now()){
 const ops=openOps(root),scheduler=openScheduler(root),core=openCore(root);
 try{
  if(!publisherConfigured())return {checked:0,state:'not-configured'};
  const last=ops.db.prepare("SELECT at FROM ops_runs WHERE kind='remote-check' ORDER BY id DESC LIMIT 1").get();
  if(last&&now-Date.parse(last.at)<3600e3)return {checked:0,state:'cooldown'};
  const posts=parseWeek(core.read('week.md',parseWeek)).posts.filter(p=>p.status.startsWith('scheduled '));
  let checked=0;
  for(const p of posts.slice(0,30)){
   const result=await observeRemote(p.status.slice(10).trim());scheduler.observe(p.key,result);checked++;
   if(result.state==='authorization-required'){ops.alert('remote-auth','authorization','Uplika authorization needs attention.');break;}
   if(result.state==='failed'||result.state==='cancelled')ops.alert('remote:'+p.key+':'+result.state,'remote',p.project+' remote status: '+result.state);
   else if(result.state==='published')ops.resolve('remote:'+p.key+':failed');
  }
  ops.record('remote-check','Read-only status checks: '+checked);return {checked,state:'complete'};
 }finally{scheduler.close();ops.close();}
}
export function analyticsSummary(history){
 const rows=history.map(r=>({kind:String(r.Kind||'unknown'),impressions:String(r['Impr.']??'').trim()})).filter(r=>r.impressions!==''&&Number.isFinite(+r.impressions)&&+r.impressions>=0).map(r=>({...r,impressions:+r.impressions}));
 const stats=a=>{if(!a.length)return {n:0,mean:null,median:null,min:null,max:null};const sorted=a.slice().sort((x,y)=>x-y),n=sorted.length;return {n,mean:Math.round(a.reduce((x,y)=>x+y,0)/n),median:(sorted[Math.floor((n-1)/2)]+sorted[Math.ceil((n-1)/2)])/2,min:sorted[0],max:sorted[n-1]};};
 return {overall:stats(rows.map(r=>r.impressions)),categories:[...new Set(rows.map(r=>r.kind))].map(kind=>({kind,...stats(rows.filter(r=>r.kind===kind).map(r=>r.impressions))})),note:'Historical descriptive figures only; observed min/max are not prediction intervals.'};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
 if(process.argv[2]==='backup')console.log(JSON.stringify(await fullBackup(root)));
 else if(process.argv[2]==='verify-backup')console.log(JSON.stringify(await verifyBackup(root,process.argv[3])));
 else if(process.argv[2]==='alerts'){const o=openOps(root);try{console.log(JSON.stringify(o.overview().alerts.filter(a=>!a.resolved&&!a.seen).map(a=>a.id).sort()));}finally{o.close();}}
 else{const result=maintain(root,Date.now(),{allowMove:process.argv[2]!=='--no-move'});const remote=await remoteSweep(root);console.log(JSON.stringify({...result,remote}));}
 }catch(e){console.error('Operations:',e.message);process.exitCode=1;}
}
