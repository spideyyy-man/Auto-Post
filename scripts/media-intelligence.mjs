import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {inspectImage,checkDraft} from './studio-core.mjs';
const exec=promisify(execFile),here=path.dirname(fileURLToPath(import.meta.url));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const bad=(m,code=400)=>Object.assign(Error(m),{code});
const EXT=['.pdf','.txt','.md','.mp4','.mov','.webm','.png','.jpg','.jpeg','.webp'];
export function library(root){
 const dir=path.join(root,'data','source-media');fs.mkdirSync(dir,{recursive:true});
 const db=new DatabaseSync(path.join(root,'data','linkedin.sqlite'));db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS source_media(id TEXT PRIMARY KEY,name TEXT NOT NULL,ext TEXT NOT NULL,bytes INTEGER NOT NULL,created TEXT NOT NULL,result TEXT,error TEXT);");
 const get=id=>{if(!/^[a-f0-9]{64}$/.test(id))throw bad('Invalid source media ID.');const row=db.prepare('SELECT * FROM source_media WHERE id=?').get(id);if(!row)throw bad('Source not found.',404);return row;};
 function add(name,data){
  name=path.basename(String(name)).slice(0,180);const ext=path.extname(name).toLowerCase();
  if(!EXT.includes(ext)||!Buffer.isBuffer(data)||!data.length||data.length>50*1048576)throw bad('Use a supported PDF, text, video or image file up to 50 MB.');
  if(ext==='.pdf'&&data.subarray(0,5).toString()!=='%PDF-')throw bad('Invalid PDF signature.');
  if(['.txt','.md'].includes(ext)&&(data.includes(0)||data.length>1024*1024))throw bad('Text files must be UTF-8 and at most 1 MB.');
  const id=hash(data),f=path.join(dir,id+ext),prior=db.prepare('SELECT * FROM source_media WHERE id=?').get(id);
  if(prior)return prior;
  if(!fs.existsSync(f))fs.writeFileSync(f,data,{flag:'wx'});
  db.prepare('INSERT INTO source_media VALUES(?,?,?,?,?,NULL,NULL)').run(id,name,ext,data.length,new Date().toISOString());return get(id);
 }
 function list(){return db.prepare('SELECT * FROM source_media ORDER BY created DESC LIMIT 100').all().map(r=>({...r,result:r.result?JSON.parse(r.result):null}));}
 async function inspect(id,{vision=inspectImage}={}){
  const r=get(id),f=path.join(dir,id+r.ext),b=fs.readFileSync(f);
  if(b.length!==r.bytes||hash(b)!==id)throw bad('Stored source has changed.');
  if(r.result)return JSON.parse(r.result);
  let result;
  try{
   if(r.ext==='.pdf'){
    const x=await exec('python',[path.join(here,'extract-document.py'),f],{timeout:25000,maxBuffer:100000,windowsHide:true});
    result=JSON.parse(x.stdout);
   }else if(['.txt','.md'].includes(r.ext)){
    result={kind:'document',text:new TextDecoder('utf-8',{fatal:true}).decode(b).slice(0,12000),scope:'First 12,000 characters of UTF-8 text.'};
   }else if(['.mp4','.mov','.webm'].includes(r.ext)){
    const probe=await exec('ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type,width,height','-of','json',f],{timeout:15000,maxBuffer:100000,windowsHide:true});
    const meta=JSON.parse(probe.stdout),seconds=Number(meta.format?.duration);
    if(!Number.isFinite(seconds)||seconds<=0||seconds>3600)throw bad('Video must have a valid duration up to one hour.');
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'linkedin-frames-'));const frames=[];
    try{
     // Sample three frames; no claim to have understood speech or the whole video.
     for(const fraction of [.1,.5,.9]){
      const t=seconds*fraction,frame=path.join(dir,'frame-'+Math.round(fraction*100)+'.png');
      await exec('ffmpeg',['-nostdin','-v','error','-ss',String(t),'-i',f,'-frames:v','1','-vf','scale=640:-2','-y',frame],{timeout:25000,maxBuffer:100000,windowsHide:true});
      const observation=await vision(frame);frames.push({seconds:Math.round(t*10)/10,text:observation.text});
     }
     result={kind:'video',duration:seconds,frames,scope:'Three sampled frames only; no audio transcription or complete scene coverage.',text:frames.map(x=>x.seconds+'s: '+x.text).join('\n')};
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
   }else{const v=await vision(f);result={kind:'image',text:v.text,scope:'Local visual description; manually review.'};}
   if(typeof result.text!=='string'||!result.text.trim())throw bad('No readable content extracted.');
   const warnings=checkDraft(result.text).filter(x=>x.level==='error'&&x.message.includes('credential'));
   if(warnings.length){result.text='[Possible credential detected. Review the original locally; extracted content was withheld.]';delete result.frames;result.restricted=true;}
   result.reviewRequired=true;db.prepare('UPDATE source_media SET result=?,error=NULL WHERE id=?').run(JSON.stringify(result),id);return result;
  }catch(e){db.prepare('UPDATE source_media SET error=? WHERE id=?').run(String(e.message).slice(0,300),id);throw e;}
 }
 return {add,get,list,inspect,close:()=>db.close()};
}
