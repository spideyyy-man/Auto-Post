import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const fail=(m,code=400)=>Object.assign(Error(m),{code});
const iso=()=>new Date().toISOString();
const digest=p=>crypto.createHash('sha256').update(JSON.stringify([p.id,p.revision,p.platform,p.title,p.body,p.assets.map(a=>a.id)])).digest('hex');
const platforms=new Set(['linkedin','youtube','instagram','facebook','threads','x']);
export function openPostizWorkspace(root,bank){
 const db=new DatabaseSync(path.join(root,'data','linkedin.sqlite'));
 db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS postiz_channel_plans(id TEXT PRIMARY KEY,platform TEXT NOT NULL,label TEXT NOT NULL,created TEXT NOT NULL); CREATE TABLE IF NOT EXISTS postiz_previews(id TEXT PRIMARY KEY,source_id TEXT NOT NULL,revision INTEGER NOT NULL,digest TEXT NOT NULL,channel_id TEXT NOT NULL,slot TEXT NOT NULL,payload TEXT NOT NULL,state TEXT NOT NULL,created TEXT NOT NULL);");
 const channel=id=>db.prepare('SELECT * FROM postiz_channel_plans WHERE id=?').get(id);
 const view=r=>{let stale=true;try{const p=bank.get(r.source_id);stale=digest(p)!==r.digest;}catch{}return {...r,payload:JSON.parse(r.payload),stale,channel:channel(r.channel_id)||null};};
 function addChannel(platform,label){
  if(!platforms.has(platform)||typeof label!=='string'||!label.trim()||label.length>80||/[\r\n]/.test(label))throw fail('Choose a platform and a short local planning label.');
  const existing=db.prepare('SELECT * FROM postiz_channel_plans WHERE platform=? AND lower(label)=lower(?)').get(platform,label.trim());if(existing)return existing;
  const id=crypto.randomUUID();db.prepare('INSERT INTO postiz_channel_plans VALUES(?,?,?,?)').run(id,platform,label.trim(),iso());return channel(id);
 }
 function prepare({sourceId,revision,channelId,date,time}){
  const p=bank.get(sourceId),c=channel(channelId);
  if(!c||c.platform!==p.platform)throw fail('Choose a planned channel matching the draft platform.');
  if(p.revision!==revision||p.linked_key||p.state!=='ready')throw fail('Choose a current, unassigned, ready gallery draft.',409);
  if(!p.body.trim()||!p.title.trim())throw fail('Draft requires title and text.');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||!Number.isFinite(Date.parse(date))||new Date(Date.parse(date)).toISOString().slice(0,10)!==date||Date.parse(date+'T'+time+':00+05:30')<Date.now()+15*60000)throw fail('Choose a valid future IST time (at least 15 minutes ahead).');
  const slot=date+'T'+time+':00+05:30',hash=digest(p),id=crypto.randomUUID();
  const payload={title:p.title,body:p.body,platform:p.platform,assets:p.assets.map(a=>({id:a.id,name:a.name,type:a.type,bytes:a.bytes}))};
  db.exec('BEGIN IMMEDIATE');try{
   if(db.prepare("SELECT id FROM postiz_previews WHERE state='preview' AND (digest=? OR (channel_id=? AND slot=?))").get(hash,channelId,slot))throw fail('This revision or channel time already has a local preview. Archive it before replacing.',409);
   db.prepare("INSERT INTO postiz_previews VALUES(?,?,?,?,?,?,?,'preview',?)").run(id,p.id,p.revision,hash,channelId,slot,JSON.stringify(payload),iso());db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
  return view(db.prepare('SELECT * FROM postiz_previews WHERE id=?').get(id));
 }
 function archive(id){if(db.prepare("UPDATE postiz_previews SET state='archived' WHERE id=? AND state='preview'").run(id).changes!==1)throw fail('Preview not found or already archived.',409);}
 function overview(){return {mode:'offline-planning',publishing:false,channels:db.prepare('SELECT * FROM postiz_channel_plans ORDER BY created DESC LIMIT 100').all(),previews:db.prepare('SELECT * FROM postiz_previews ORDER BY created DESC LIMIT 100').all().map(view),eligible:bank.list().filter(p=>p.state==='ready'&&!p.linked_key).map(p=>({id:p.id,revision:p.revision,title:p.title,platform:p.platform,assets:p.assets.length})),note:'Local planning only. These records are not remote channels, schedules, approvals, or publishing jobs.'};}
 return {addChannel,prepare,archive,overview,close:()=>db.close()};
}
