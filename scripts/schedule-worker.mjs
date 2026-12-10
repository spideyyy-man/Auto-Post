import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import crypto from 'node:crypto';
import {openScheduler,mediaManifest,validatePolicy} from './scheduler-core.mjs';
import {openCore} from './upgrade-core.mjs';
import {parseWeek,updatePost,verify} from './approve.mjs';
import {restSchedule,publisherConfigured} from './publisher.mjs';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const readJSON=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const clean=s=>String(s).replace(/[\r\n\[\]]/g,' ').slice(0,350);
const atomic=(f,v)=>{const tmp=f+'.'+crypto.randomUUID()+'.tmp';fs.writeFileSync(tmp,JSON.stringify(v,null,2),{flag:'wx'});fs.renameSync(tmp,f);};
export function syncSchedule(root,scheduler,core){
 const src=core.read('week.md',parseWeek);
 let next=src;
 for(const p of parseWeek(src).posts){
  const j=scheduler.latest(p.key);if(!j)continue;
  const a=JSON.parse(j.approved);
  if(p.text!==a.text||p.date+'T'+p.time!==j.slot||!(p.status==='sending'||p.status.startsWith('failed:')&&j.state==='scheduled'))continue;
  let status;
  if(j.state==='scheduled')status=verify(a,JSON.parse(j.result));
  else if(j.state==='cancelled')status='drafted';
  else if(j.state==='blocked')continue; // no dispatch: wait for explicit cancellation or correction
  else if(j.state==='uncertain')status='failed: '+clean(j.error||'Publishing outcome uncertain. Check Uplika before retrying.');
  if(status)next=updatePost(next,p.key,{status});
 }
 if(next!==src)core.write('week.md',next,parseWeek);
}
export async function runWorker(root){
 const scheduler=openScheduler(root),core=openCore(root);
 try{
  scheduler.heartbeat();
  function lateReadback(){
   for(const j of scheduler.uncertain()){
    const a=JSON.parse(j.approved),f=path.join(root,'data','outbox',j.slot.slice(0,10)+'-post'+a.post+'.json'),res=f.replace(/\.json$/,'.result.json');
    try{
     if(!fs.existsSync(f)||!fs.existsSync(res)||readJSON(f).idempotencyKey!==a.idempotencyKey)continue;
     const r=readJSON(res),status=verify(a,r);
     if(status.startsWith('scheduled '))scheduler.finish(j.id,'scheduled',status,r);
    }catch{}
   }
  }
  lateReadback();
  while(true){
   const job=scheduler.claim();if(!job)break;
   const a=JSON.parse(job.approved),dir=path.join(root,'data','outbox'),f=path.join(dir,job.slot.slice(0,10)+'-post'+a.post+'.json'),resultPath=f.replace(/\.json$/,'.result.json');
   let attempted=false,createdId=null;
   try{
    const posts=parseWeek(core.read('week.md',parseWeek)).posts,p=posts.find(p=>p.key===job.post_key);
    if(!p||p.status!=='sending'||p.text!==a.text||p.date+'T'+p.time!==job.slot)throw Error('Approved draft no longer matches the plan. No publishing call made.');
    const policy=validatePolicy(p,posts,scheduler.settings());
    if(policy.errors.length)throw Error(policy.errors.join(' ')+' No publishing call made.');
    const manifest=mediaManifest(a.files.map(x=>x.path));
    if(manifest.some((m,i)=>m.sha256!==a.files[i].sha256||m.bytes!==a.files[i].bytes))throw Error('Approved media changed. No publishing call made.');
    if(job.mode==='rest'&&!publisherConfigured())throw Error('Direct authorization not configured. No publishing call made.');
    if(fs.existsSync(f)||fs.existsSync(resultPath))throw Error('Existing outbox record; reconcile before proceeding.');
    fs.mkdirSync(dir,{recursive:true});atomic(f,a);
    if(job.mode==='rest'){
     attempted=true;
     const r=await restSchedule(a,{onCreated:id=>{createdId=id;atomic(resultPath,{postId:id,status:'unverified',error:'Awaiting readback'});}});
     atomic(resultPath,r);
    }else{
     await new Promise((resolve,reject)=>{
      const child=spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts','agent.ps1'),'-Action','send','-Post',f],{cwd:root,stdio:'ignore',windowsHide:true});
      child.once('spawn',()=>{attempted=true;});
      child.once('error',reject);child.once('exit',resolve);
     });
    }
    const r=fs.existsSync(resultPath)?readJSON(resultPath):null,status=verify(a,r);
    scheduler.finish(job.id,status.startsWith('scheduled ')?'scheduled':'uncertain',status,r,status.startsWith('scheduled ')?null:status.replace(/^failed:\s*/,''));
   }catch(e){
    // Only an untouched or provably unstarted submission may be released. No auto retry.
    const safe=!attempted&&!fs.existsSync(resultPath)&&!fs.existsSync(f);
    const detail=clean(e.message);
    scheduler.finish(job.id,safe?'blocked':'uncertain',safe?'blocked':'uncertain',createdId?{postId:createdId,status:'unverified'}:null,detail);
   }
   try{syncSchedule(root,scheduler,core);}catch(e){console.error('Schedule mirror:',e.message);}
   scheduler.heartbeat();
  }
  lateReadback();
  try{syncSchedule(root,scheduler,core);}catch(e){console.error('Schedule mirror:',e.message);}
 }finally{scheduler.close();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{await runWorker(root);}catch(e){console.error('Scheduler:',e.message);process.exitCode=1;}
}
