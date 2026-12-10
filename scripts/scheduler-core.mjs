import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const iso=()=>new Date().toISOString(),fail=(m,code=409)=>Object.assign(new Error(m),{code});
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const fp=p=>sha(p.text.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim());
const active=s=>!['option','skipped','cancelled'].includes(s);
const slot=p=>p.date+'T'+p.time;
const at=p=>Date.parse(slot(p)+':00+05:30');
const DAY=864e5;
const types={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.gif':'image/gif','.mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm'};
const DEFAULT={minGapHours:12,weeklyTarget:3,vacation:false,blackouts:[]};
export function mediaManifest(files){
 return files.map(f=>{
  const ext=path.extname(f).toLowerCase(),type=types[ext],st=fs.statSync(f);
  if(!type||!st.isFile()||st.size<8||st.size>100*1024*1024||(type.startsWith('image/')&&st.size>20*1024*1024))throw fail('Invalid attachment size or type: '+path.basename(f),400);
  const b=fs.readFileSync(f);
  const valid=ext==='.png'?b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):ext==='.jpg'||ext==='.jpeg'?b[0]===255&&b[1]===216:ext==='.gif'?['GIF87a','GIF89a'].includes(b.subarray(0,6).toString()):ext==='.webp'?b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WEBP':ext==='.webm'?b.subarray(0,4).equals(Buffer.from([26,69,223,163])):b.subarray(4,8).toString()==='ftyp';
  if(!valid||b.length!==st.size)throw fail('Attachment is corrupt or changed: '+path.basename(f),400);
  return {path:f,contentType:type,bytes:b.length,sha256:sha(b)};
 });
}
export function scheduleDigest(p){return sha(JSON.stringify({key:p.key,status:p.status,date:p.date,time:p.time,text:p.text,files:mediaManifest(p.files)}));}
export function validatePolicy(p,posts,settings=DEFAULT,{now=Date.now(),checkSpacing=true}={}){
 const errors=[],warnings=[],time=at(p);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(p.date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(p.time)||!Number.isFinite(Date.parse(p.date))||new Date(Date.parse(p.date)).toISOString().slice(0,10)!==p.date)errors.push('Invalid calendar date or time.');
 if(!Number.isFinite(time)||time<now+15*60e3)errors.push('Choose a time at least 15 minutes in the future (IST).');
 if(settings.vacation)errors.push('Vacation mode is on; new schedules are paused.');
 if(settings.blackouts.includes(p.date))errors.push('This date is a scheduling blackout.');
 const others=posts.filter(x=>x.n!==p.n&&active(x.status));
 if(others.some(x=>slot(x)===slot(p)))errors.push('This time is already occupied.');
 if(checkSpacing&&others.some(x=>Math.abs(at(x)-time)<settings.minGapHours*3600e3))errors.push('Another post is within the '+settings.minGapHours+'-hour minimum interval.');
 const weekStart=Date.parse(p.date+'T00:00:00Z')-((new Date(p.date+'T00:00:00Z').getUTCDay()+6)%7)*DAY;
 const weekly=others.filter(x=>Date.parse(x.date+'T00:00:00Z')>=weekStart&&Date.parse(x.date+'T00:00:00Z')<weekStart+7*DAY).length;
 if(weekly>=settings.weeklyTarget)warnings.push('This exceeds the weekly target of '+settings.weeklyTarget+' posts.');
 return {errors,warnings};
}
export function suggestions(p,posts,timing,settings,now=Date.now()){
 const out=[],today=new Date(now+5.5*3600e3).toISOString().slice(0,10),days=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
 for(let i=0;i<35&&out.length<6;i++){
  const date=new Date(Date.parse(today)+i*DAY).toISOString().slice(0,10),day=days[new Date(date+'T00:00:00Z').getUTCDay()];
  const times=timing.filter(t=>t.day===day).map(t=>t.time);
  for(const time of times.length?times:['09:00','19:00']){
   const c={...p,date,time};if(!validatePolicy(c,posts,settings,{now}).errors.length)out.push({date,time,preferred:times.length>0});
   if(out.length>=6)break;
  }
 }
 return out;
}
export function openScheduler(root){
 const dir=path.join(root,'data');fs.mkdirSync(dir,{recursive:true});
 const db=new DatabaseSync(path.join(dir,'linkedin.sqlite'));
 db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY,fingerprint TEXT NOT NULL UNIQUE,slot TEXT NOT NULL,state TEXT NOT NULL,created TEXT NOT NULL); CREATE TABLE IF NOT EXISTS schedule_settings(id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS schedule_jobs(id TEXT PRIMARY KEY,post_key TEXT NOT NULL,slot TEXT NOT NULL,state TEXT NOT NULL,approved TEXT NOT NULL,mode TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL,owner INTEGER,result TEXT,error TEXT); CREATE INDEX IF NOT EXISTS schedule_state ON schedule_jobs(state,created); CREATE TABLE IF NOT EXISTS schedule_events(id INTEGER PRIMARY KEY,job_id TEXT,at TEXT NOT NULL,kind TEXT NOT NULL,detail TEXT NOT NULL); CREATE TABLE IF NOT EXISTS scheduler_heartbeat(id INTEGER PRIMARY KEY CHECK(id=1),at TEXT NOT NULL,pid INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS schedule_observations(post_key TEXT PRIMARY KEY,payload TEXT NOT NULL);");
 const get=id=>db.prepare('SELECT * FROM schedule_jobs WHERE id=?').get(id);
 const event=(id,kind,detail='')=>db.prepare('INSERT INTO schedule_events(job_id,at,kind,detail) VALUES(?,?,?,?)').run(id||null,iso(),kind,String(detail).slice(0,500));
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}};
 function settings(){return {...DEFAULT,...JSON.parse(db.prepare('SELECT payload FROM schedule_settings WHERE id=1').get()?.payload||'{}')};}
 function configure(value){
  const next={minGapHours:Number(value.minGapHours),weeklyTarget:Number(value.weeklyTarget),vacation:value.vacation,blackouts:value.blackouts};
  if(!Number.isInteger(next.minGapHours)||next.minGapHours<0||next.minGapHours>168||!Number.isInteger(next.weeklyTarget)||next.weeklyTarget<1||next.weeklyTarget>14||typeof next.vacation!=='boolean'||!Array.isArray(next.blackouts)||next.blackouts.length>90||next.blackouts.some(d=>typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(Date.parse(d)).toISOString().slice(0,10)!==d))throw fail('Invalid scheduling rules.',400);
  db.prepare('INSERT OR REPLACE INTO schedule_settings VALUES(1,?)').run(JSON.stringify(next));event(null,'rules-updated');return next;
 }
 function enqueue(p,posts,mode,manifest){
  const policy=validatePolicy(p,posts,settings());if(policy.errors.length)throw fail(policy.errors.join(' '));
  if(posts.some(x=>x.key!==p.key&&/^(scheduled|sending)/.test(x.status)&&fp(x)===fp(p)))throw fail('Duplicate content already scheduled.');
  const id=crypto.randomUUID(),stage=path.join(dir,'approved-media',id),files=[];
  try{
   if(manifest.length)fs.mkdirSync(stage,{recursive:true});
   for(let i=0;i<manifest.length;i++){
    const f=manifest[i],dest=path.join(stage,String(i+1)+path.extname(f.path).toLowerCase());fs.copyFileSync(f.path,dest,fs.constants.COPYFILE_EXCL);
    const b=fs.readFileSync(dest);if(b.length!==f.bytes||sha(b)!==f.sha256)throw fail('Attachment changed during approval.');
    files.push({...f,path:dest});
   }
   const approved={post:p.n,key:p.key,project:p.project,text:p.text,scheduledAt:slot(p)+':00+05:30',visibility:'PUBLIC',files,approvedAt:iso(),idempotencyKey:id};
   tx(()=>{
    const locked=db.prepare("SELECT slot FROM attempts WHERE state IN ('reserved','scheduled','uncertain')").all();
    if(locked.some(r=>Math.abs(Date.parse(r.slot+':00+05:30')-at(p))<settings().minGapHours*3600e3))throw fail('A reserved or previously submitted publishing attempt is within the minimum scheduling interval.');
    if(db.prepare('SELECT id FROM attempts WHERE slot=? OR fingerprint=?').get(slot(p),fp(p)))throw fail('This content or time already has a publishing attempt. Reconcile before retrying.');
    db.prepare('INSERT INTO attempts VALUES(?,?,?,?,?)').run(id,fp(p),slot(p),'reserved',iso());
    db.prepare("INSERT INTO schedule_jobs(id,post_key,slot,state,approved,mode,created,updated) VALUES(?,?,?,'unarmed',?,?,?,?)").run(id,p.key,slot(p),JSON.stringify(approved),mode,iso(),iso());event(id,'approved');
   });return get(id);
  }catch(e){try{fs.rmSync(stage,{recursive:true,force:true});}catch{}throw e;}
 }
 function arm(id){return tx(()=>{if(!db.prepare("UPDATE schedule_jobs SET state='queued',updated=? WHERE id=? AND state='unarmed'").run(iso(),id).changes)throw fail('Approval no longer available.');event(id,'queued');return get(id);});}
 function armMany(ids){return tx(()=>{for(const id of ids){if(!db.prepare("UPDATE schedule_jobs SET state='queued',updated=? WHERE id=? AND state='unarmed'").run(iso(),id).changes)throw fail('Batch approval changed.');event(id,'queued');}return ids.map(get);});}
 function latest(key){return db.prepare('SELECT * FROM schedule_jobs WHERE post_key=? ORDER BY created DESC,rowid DESC LIMIT 1').get(key);}
 function cancel(id){
  return tx(()=>{const j=get(id);if(!j||!['unarmed','queued','blocked'].includes(j.state))throw fail('Only jobs that have not reached the publisher can be cancelled.');
   db.prepare("UPDATE schedule_jobs SET state='cancelled',updated=? WHERE id=?").run(iso(),id);db.prepare('DELETE FROM attempts WHERE id=?').run(id);event(id,'cancelled');return get(id);
  });
 }
 function claim(){
  return tx(()=>{
   const running=db.prepare("SELECT * FROM schedule_jobs WHERE state='running'").all();
   for(const j of running){let live=false;try{if(j.owner){process.kill(j.owner,0);live=true;}}catch(e){live=e.code==='EPERM';}
    if(live)return null;
    db.prepare("UPDATE schedule_jobs SET state='uncertain',error='Worker interrupted. Check publisher before retrying.',updated=? WHERE id=?").run(iso(),j.id);db.prepare("UPDATE attempts SET state='uncertain' WHERE id=?").run(j.id);event(j.id,'interrupted');
   }
   const j=db.prepare("SELECT * FROM schedule_jobs WHERE state='queued' ORDER BY slot,created LIMIT 1").get();if(!j)return null;
   if(!db.prepare("UPDATE schedule_jobs SET state='running',owner=?,updated=? WHERE id=? AND state='queued'").run(process.pid,iso(),j.id).changes)return null;
   event(j.id,'claimed');return get(j.id);
  });
 }
 function finish(id,state,status,result=null,error=null){
  if(!['scheduled','uncertain','blocked'].includes(state))throw fail('Invalid result state.');
  return tx(()=>{const j=get(id);if(!j||!['running','uncertain'].includes(j.state))return j;
   db.prepare('UPDATE schedule_jobs SET state=?,result=?,error=?,updated=?,owner=NULL WHERE id=?').run(state,result?JSON.stringify(result):null,error,iso(),id);
   db.prepare('UPDATE attempts SET state=? WHERE id=?').run(status,id);event(id,state,status);return get(id);});
 }
 function uncertain(){return db.prepare("SELECT * FROM schedule_jobs WHERE state='uncertain' ORDER BY created DESC LIMIT 100").all();}
 function observe(key,payload){db.prepare('INSERT OR REPLACE INTO schedule_observations VALUES(?,?)').run(key,JSON.stringify({...payload,checked:iso()}));}
 function observation(key){const r=db.prepare('SELECT payload FROM schedule_observations WHERE post_key=?').get(key);return r?JSON.parse(r.payload):null;}
 function heartbeat(){db.prepare('INSERT OR REPLACE INTO scheduler_heartbeat VALUES(1,?,?)').run(iso(),process.pid);}
 function publicJob(j){const a=JSON.parse(j.approved);return {id:j.id,key:j.post_key,slot:j.slot,state:j.state,mode:j.mode,project:a.project,created:j.created,updated:j.updated,error:j.error,result:j.result?JSON.parse(j.result):null};}
 function overview(){return {settings:settings(),jobs:db.prepare('SELECT * FROM schedule_jobs ORDER BY created DESC,rowid DESC LIMIT 100').all().map(publicJob),heartbeat:db.prepare('SELECT at,pid FROM scheduler_heartbeat WHERE id=1').get()||null,observations:db.prepare('SELECT * FROM schedule_observations').all().map(r=>({key:r.post_key,...JSON.parse(r.payload)})),events:db.prepare('SELECT * FROM schedule_events ORDER BY id DESC LIMIT 20').all()};}
 return {settings,configure,enqueue,arm,armMany,latest,get,cancel,claim,finish,heartbeat,overview,publicJob,uncertain,observe,observation,close:()=>db.close()};
}
