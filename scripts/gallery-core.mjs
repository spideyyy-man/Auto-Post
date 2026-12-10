import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mediaManifest} from './scheduler-core.mjs';
const fail=(message,code=400)=>Object.assign(Error(message),{code});
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const iso=()=>new Date().toISOString();
const types={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.gif':'image/gif','.mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm'};
const limits={linkedin:3000,youtube:5000,instagram:2200,facebook:5000,threads:500,x:280};
const normal=t=>String(t).normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
export function openGallery(root){
 const dir=path.join(root,'data','gallery-media');fs.mkdirSync(dir,{recursive:true});
 const db=new DatabaseSync(path.join(root,'data','linkedin.sqlite'));
 db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS gallery_assets(id TEXT PRIMARY KEY, name TEXT NOT NULL, ext TEXT NOT NULL, bytes INTEGER NOT NULL, created TEXT NOT NULL); CREATE TABLE IF NOT EXISTS gallery_posts(id TEXT PRIMARY KEY, platform TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, assets TEXT NOT NULL, revision INTEGER NOT NULL, state TEXT NOT NULL, linked_key TEXT, created TEXT NOT NULL, updated TEXT NOT NULL); CREATE TABLE IF NOT EXISTS gallery_revisions(post_id TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY(post_id,revision));");
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
 const asset=id=>{if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))throw fail('Invalid asset ID.');const a=db.prepare('SELECT * FROM gallery_assets WHERE id=?').get(id);if(!a)throw fail('Asset not found.',404);return {...a,type:types[a.ext],file:path.join(dir,a.id+a.ext)};};
 const publicAsset=a=>({id:a.id,name:a.name,type:a.type,bytes:a.bytes,created:a.created});
 const raw=id=>{const p=db.prepare('SELECT * FROM gallery_posts WHERE id=?').get(id);if(!p)throw fail('Content not found.',404);return p;};
 const view=p=>({...p,assets:JSON.parse(p.assets).map(id=>publicAsset(asset(id)))});
 function list(){return db.prepare('SELECT * FROM gallery_posts ORDER BY updated DESC LIMIT 200').all().map(view);}
 function assets(){return db.prepare('SELECT id FROM gallery_assets ORDER BY created DESC LIMIT 200').all().map(a=>publicAsset(asset(a.id)));}
 function addAsset(name,b){
  name=path.basename(String(name)).slice(0,180);const ext=path.extname(name).toLowerCase(),type=types[ext];
  if(!type||!Buffer.isBuffer(b)||b.length<8||b.length>(type.startsWith('video/')?100:20)*1048576)throw fail('Use an image up to 20 MB or a video up to 100 MB.');
  const id=sha(b),prior=db.prepare('SELECT id FROM gallery_assets WHERE id=?').get(id);
  if(prior){const a=asset(id);if(!fs.existsSync(a.file)||sha(fs.readFileSync(a.file))!==id)throw fail('Existing asset requires recovery.',409);return publicAsset(a);}
  const file=path.join(dir,id+ext);
  if(!fs.existsSync(file))fs.writeFileSync(file,b,{flag:'wx'});
  try{const m=mediaManifest([file])[0];if(m.sha256!==id)throw fail('Asset integrity mismatch.');}catch(e){fs.rmSync(file,{force:true});throw e;}
  db.prepare('INSERT INTO gallery_assets VALUES(?,?,?,?,?)').run(id,name,ext,b.length,iso());return publicAsset(asset(id));
 }
 function validate(p){
  if(!Object.hasOwn(limits,p.platform)||typeof p.title!=='string'||p.title.length>120||/[\r\n]/.test(p.title)||typeof p.body!=='string'||p.body.length>limits[p.platform]||!Array.isArray(p.assets)||p.assets.length>20||new Set(p.assets).size!==p.assets.length)throw fail('Invalid platform, text, or attachments.');
  const a=p.assets.map(asset),videos=a.filter(x=>x.type.startsWith('video/')).length;
  if(p.platform!=='youtube'&&(videos>1||videos&&a.length>1))throw fail('LinkedIn accepts one video or an image carousel.');
  if(p.platform==='youtube'&&(a.length>1||a.some(x=>!x.type.startsWith('video/'))))throw fail('YouTube drafts accept one video.');
 }
 function snapshot(p){db.prepare('INSERT INTO gallery_revisions VALUES(?,?,?,?)').run(p.id,p.revision,JSON.stringify({platform:p.platform,title:p.title,body:p.body,assets:JSON.parse(p.assets),state:p.state}),iso());}
 function create({platform='linkedin',title='',body='',assets=[]}={}){
  validate({platform,title,body,assets});return tx(()=>{const id=crypto.randomUUID(),now=iso();db.prepare("INSERT INTO gallery_posts VALUES(?,?,?,?,?,1,'draft',NULL,?,?)").run(id,platform,title,body,JSON.stringify(assets),now,now);const p=raw(id);snapshot(p);return view(p);});
 }
 function save(id,revision,patch){
  return tx(()=>{const p=raw(id);if(p.linked_key)throw fail('Assigned draft is edited in the scheduling workspace.',409);if(p.revision!==revision)throw fail('Draft changed in another window. Reload before saving.',409);
   const q={...p,assets:JSON.parse(p.assets),...patch};validate(q);
   const state=q.state==='ready'?'ready':'draft';
   if(state==='ready'&&(!q.title.trim()||!q.body.trim()||(q.platform==='youtube'&&(!q.assets.length||q.title.length>100))||(q.platform==='instagram'&&!q.assets.length)))throw fail('Complete title, description and required video before marking ready.');
   if(p.title===q.title&&p.body===q.body&&p.platform===q.platform&&p.assets===JSON.stringify(q.assets)&&p.state===state)return view(p);
   db.prepare('UPDATE gallery_posts SET platform=?,title=?,body=?,assets=?,state=?,revision=revision+1,updated=? WHERE id=?').run(q.platform,q.title,q.body,JSON.stringify(q.assets),state,iso(),id);
   const next=raw(id);snapshot(next);return view(next);});
 }
 function duplicate(id){const p=raw(id);return create({platform:p.platform,title:(p.title+' (copy)').slice(0,120),body:p.body,assets:JSON.parse(p.assets)});}
 function versions(id){raw(id);return db.prepare('SELECT revision,payload,created FROM gallery_revisions WHERE post_id=? ORDER BY revision DESC LIMIT 100').all(id).map(r=>({...r,payload:JSON.parse(r.payload)}));}
 function restore(id,revision,from){const r=db.prepare('SELECT payload FROM gallery_revisions WHERE post_id=? AND revision=?').get(id,from);if(!r)throw fail('Revision not found.',404);return save(id,revision,{...JSON.parse(r.payload),state:'draft'});}
 function assignment(id,revision){
  const p=raw(id);if(p.linked_key||p.revision!==revision||p.state!=='ready'||p.platform!=='linkedin')throw fail('Choose an unchanged, ready LinkedIn draft.',409);
  const files=JSON.parse(p.assets).map(x=>asset(x).file);mediaManifest(files);return {...p,files};
 }
 function linkWithin(transaction,id,revision,key){
  if(transaction.prepare("UPDATE gallery_posts SET linked_key=?,state='assigned',revision=revision+1,updated=? WHERE id=? AND revision=? AND linked_key IS NULL AND state='ready' AND platform='linkedin'").run(key,iso(),id,revision).changes!==1)throw fail('Content changed or already assigned.',409);
 }
 function duplicates(body,id){const n=normal(body);return n?db.prepare('SELECT id,title,body FROM gallery_posts WHERE id<>?').all(id||'').filter(p=>normal(p.body)===n).map(p=>({id:p.id,title:p.title})):[];}
 return {list,assets,asset,addAsset,create,save,duplicate,versions,restore,assignment,linkWithin,duplicates,get:id=>view(raw(id)),close:()=>db.close()};
}
