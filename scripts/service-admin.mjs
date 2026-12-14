import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import net from 'node:net';
import {localPublishers} from './local-publishers.mjs';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);
const fail=(message,code=409)=>Object.assign(Error(message),{code});
const waRoot='D:/spideyy/openwa-control',postizRoot='D:/spideyy/Marketing Content/postiz';
const dockerCandidates=[path.join(process.env.LOCALAPPDATA||'','Programs','DockerDesktop','resources','bin','docker.exe'),'C:/Program Files/Docker/Docker/resources/bin/docker.exe'];
const dockerPath=dockerCandidates.find(x=>fs.existsSync(x))||dockerCandidates[1];
const source=path.join(postizRoot,'docker-compose.yaml'),compose=path.join(postizRoot,'compose.content-os.yaml'),envFile=path.join(postizRoot,'.env.content-os');
const waInstalled=()=>fs.existsSync(path.join(waRoot,'node_modules','.bin','wa-automate.cmd'))&&fs.existsSync(path.join(waRoot,'start-openwa.ps1'));
export function existingOpenWAEnv(env=process.env){
 if(env.CONTENT_OS_NATIVE_PREVIEW==='1'||env.OPENWA_BASE_URL||!waInstalled())return env;
 try{
  const line=fs.readFileSync(path.join(waRoot,'.env'),'utf8').split(/\r?\n/).find(x=>/^\s*WA_API_KEY\s*=/.test(x));
  if(!line)return env;
  let key=line.slice(line.indexOf('=')+1).trim();if(/^(['"]).*\1$/.test(key))key=key.slice(1,-1);
  if(!key||/[\r\n]/.test(key))return env;
  return {...env,OPENWA_BASE_URL:'http://127.0.0.1:8080',OPENWA_VARIANT:'easy-api',OPENWA_API_KEY:key,CONTENT_OS_WA_SEND:'0'};
 }catch{return env;}
}
export function preparePostiz(){
 if(!fs.existsSync(source))throw fail('Official Postiz Compose checkout not present.');
 if(fs.existsSync(compose)&&fs.existsSync(envFile))return 'Deployment files already prepared.';
 if(fs.existsSync(compose)||fs.existsSync(envFile))throw fail('Partial deployment configuration exists. Review it rather than overwrite.');
 let s=fs.readFileSync(source,'utf8');
 const replace=(old,v)=>{if(!s.includes(old))throw fail('Upstream configuration changed. Review required.');s=s.replaceAll(old,v);};
 replace('"4007:5000"','"127.0.0.1:4007:5000"');
 replace("'127.0.0.1:8080:8080'","'127.0.0.1:8082:8080'");
 replace("'random string that is unique to every install - just type random characters here!'","'$"+'{CONTENT_OS_POSTIZ_JWT:?required}'+"'");
 replace('postiz-password','$'+'{CONTENT_OS_POSTIZ_DB_PASSWORD:?required}');
 const secret='CONTENT_OS_POSTIZ_JWT='+crypto.randomBytes(48).toString('hex')+'\nCONTENT_OS_POSTIZ_DB_PASSWORD='+crypto.randomBytes(32).toString('hex')+'\n';
 const exclude=path.join(postizRoot,'.git','info','exclude');
 if(fs.existsSync(exclude))fs.appendFileSync(exclude,'\n/compose.content-os.yaml\n/.env.content-os\n');
 fs.writeFileSync(envFile,secret,{flag:'wx',mode:0o600});
 try{fs.writeFileSync(compose,s,{flag:'wx'});}catch(e){fs.rmSync(envFile,{force:true});throw e;}
 return 'Local-only deployment prepared; Docker and platform authorization still required.';
}
// Lite readiness is separate from the upstream stack. Never start an
// unverified lab through the legacy deployment's start action.
const liteRoot=path.join(postizRoot,'lite-v1-lab');
function liteReadiness(reachable,memoryMB){
 let lock=null,envText='';
 try{lock=JSON.parse(fs.readFileSync(path.join(liteRoot,'image-lock-review.json'),'utf8'))}catch{}
 try{envText=fs.readFileSync(path.join(liteRoot,'.env.lite'),'utf8')}catch{}
 const value=k=>envText.split(/\r?\n/).find(line=>line.startsWith(k+'='))?.slice(k.length+1).trim()||'';
 const supportingImagesPinned=!!lock&&['LITE_POSTGRES_IMAGE','LITE_REDIS_IMAGE','LITE_TEMPORAL_IMAGE'].every(k=>lock.registry_images?.[k]?.reference===value(k)&&/@sha256:[a-f0-9]{64}$/.test(value(k)));
 return {sourcePresent:fs.existsSync(path.join(postizRoot,'..','postiz-app-source','Dockerfile.content-os-lite')),supportingImagesPinned,composeValidated:lock?.compose_validation?.startsWith('passed')===true,appReferenceConfigured:!!value('LITE_POSTIZ_IMAGE'),reachable,schemaVerified:false,activationReady:false,buildMemoryMinimumMB:4096,buildMemoryReady:memoryMB>=4096,endpoint:'http://127.0.0.1:4017',state:reachable?'endpoint-reachable-unverified':'lab-not-activated'};
}

export function serviceAdmin(){
 let managedWA=null,active=null,last=null;
 const freeMB=()=>Math.floor(os.freemem()/1048576);
 async function probe(port){return new Promise(resolve=>{const s=net.createConnection({host:'127.0.0.1',port});let settled=false;const finish=v=>{if(settled)return;settled=true;s.destroy();resolve(v);};s.setTimeout(1500);s.once('connect',()=>finish(true));s.once('error',()=>finish(false));s.once('timeout',()=>finish(false));});}
 async function status(){
  if(process.env.CONTENT_OS_NATIVE_PREVIEW==='1')return {nativePreview:true,memoryMB:freeMB(),postizLite:{reachable:false,state:'not-bundled'},openwa:{installed:false,reachable:false,readiness:'not-configured',configured:false},postiz:{staged:false,prepared:false,docker:false,reachable:false}};
  if(process.env.CONTENT_OS_PRODUCT_STACK==='1'&&process.env.CONTENT_OS_CONTAINER_PREVIEW==='1'){
   const client=localPublishers();
   const [connection,wa,postiz]=await Promise.all([client.postizStatus(),client.waStatus(),fetch('http://postiz:5000/api/docs-json',{redirect:'error',signal:AbortSignal.timeout(5000)}).then(r=>r.ok).catch(()=>false)]);
   return {packaged:true,memoryMB:freeMB(),postizLite:{sourcePresent:true,supportingImagesPinned:true,composeValidated:true,appReferenceConfigured:true,reachable:postiz,schemaVerified:false,activationReady:false,endpoint:'http://127.0.0.1:4017',state:postiz?'endpoint-reachable':'starting-or-offline'},openwa:{installed:true,reachable:['ready','not-ready'].includes(wa.state),readiness:wa.state,managed:false,configured:wa.configured},postiz:{staged:false,prepared:false,docker:false,reachable:false},connection};
  }
  const [wa,postiz,lite]=await Promise.all([probe(8080),probe(4007),probe(4017)]);const readiness=wa?(await localPublishers({env:existingOpenWAEnv()}).waStatus()).state:'offline';
  const available=freeMB();return {memoryMB:available,postizLite:liteReadiness(lite,available),busy:active,last,openwa:{installed:waInstalled(),reachable:wa,readiness,managed:!!managedWA&&!managedWA.killed&&managedWA.exitCode===null,configured:!!existingOpenWAEnv().OPENWA_API_KEY},postiz:{staged:fs.existsSync(source),prepared:fs.existsSync(compose)&&fs.existsSync(envFile),docker:fs.existsSync(dockerPath),reachable:postiz}};
 }
 function memory(min){if(freeMB()<min)throw fail('Insufficient free RAM for this service. Close unused applications and retry.');}
 async function action(service,action){
  if(process.env.CONTENT_OS_PRODUCT_STACK==='1'&&process.env.CONTENT_OS_CONTAINER_PREVIEW==='1')throw fail('Use the packaged launcher or Docker Compose to manage services.');
  if(active)throw fail('Another service operation is active.');
  active=service+':'+action;
  try{
   let detail;
   if(service==='openwa'&&action==='install'){
    if(waInstalled())detail='Existing OpenWA installation preserved.';
    else throw fail('Existing OpenWA package/launcher missing; review the original project installation.');
   }else if(service==='openwa'&&action==='start'){
    if(!waInstalled()||!fs.existsSync(path.join(waRoot,'.env')))throw fail('OpenWA installation or local configuration missing.');
    if(await probe(8080))detail='A local service already responds on the OpenWA endpoint. No duplicate launch.';
    else{
     if(managedWA&&managedWA.exitCode===null&&!managedWA.killed)throw fail('Managed launcher already started.');
     memory(1400);
     const child=spawn('powershell.exe',['-NoProfile','-File',path.join(waRoot,'start-openwa.ps1')],{cwd:waRoot,detached:true,stdio:'ignore',windowsHide:true});
     managedWA=child;child.on('error',()=>{last={ok:false,detail:'OpenWA launcher failed to start.'};managedWA=null;});
     child.on('exit',code=>{if(managedWA===child){managedWA=null;last={ok:code===0,detail:'OpenWA launcher exited with code '+code};}});
     child.unref();detail='OpenWA launcher started. Check endpoint readiness; account linking may be required.';
    }
   }else if(service==='openwa'&&action==='stop'){
    if(!managedWA||managedWA.exitCode!==null)throw fail('Only a launcher started by this dashboard can be stopped here. Use the existing OpenWA console for other instances.');
    const pid=managedWA.pid;await run('taskkill.exe',['/PID',String(pid),'/T'],{timeout:15000,windowsHide:true});managedWA=null;detail='Managed launcher stop requested. Session files retained.';
   }else if(service==='postiz'&&action==='install'){
    detail=preparePostiz();
   }else if(service==='postiz'&&['start','stop'].includes(action)){
    if(!fs.existsSync(dockerPath)||!fs.existsSync(compose)||!fs.existsSync(envFile))throw fail('Docker Desktop and prepared Compose deployment are required.');
    if(action==='start')memory(4096);
    await run(dockerPath,['info','--format','{{.ServerVersion}}'],{timeout:10000,windowsHide:true});
    await run(dockerPath,['compose','--env-file',envFile,'-f',compose,'config','--quiet'],{cwd:postizRoot,timeout:15000,windowsHide:true});
    await run(dockerPath,['compose','--env-file',envFile,'-f',compose,...(action==='start'?['up','-d']:['stop'])],{cwd:postizRoot,timeout:180000,windowsHide:true,maxBuffer:2*1024*1024});
    detail=action==='start'?'Postiz containers started; verify the application endpoint.':'Postiz containers stopped; data volumes preserved.';
   }else throw fail('Unsupported service operation.',400);
   last={ok:true,detail};return last;
  }catch(e){last={ok:false,detail:e.code===409||e.code===400?e.message:'Service command failed; check the local installation and Docker status.'};throw fail(last.detail);}
  finally{active=null;}
 }
 return {status,action};
}
