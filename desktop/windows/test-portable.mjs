import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
const root=path.resolve(process.argv[2]||'');
const node=path.join(root,'runtime','node.exe'),base='http://127.0.0.1:4517';
let child,token,output='';
async function start(){
 output='';
 child=spawn(node,[path.join(root,'start-native.mjs'),'--no-open'],{cwd:root,env:{...process.env,POSTIZ_API_KEY:'must-not-inherit',OPENWA_API_KEY:'must-not-inherit'},windowsHide:true,stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
 for(let i=0;i<90;i++){
  if(child.exitCode!==null)throw Error('Native launcher exited: '+output.slice(-1500));
  try{
   const r=await fetch(base,{signal:AbortSignal.timeout(1000)}),html=await r.text();
   if(r.ok&&html.includes('Content OS Windows preview')){token=html.match(/const T='([a-f0-9]+)'/)[1];return;}
  }catch{}
  await new Promise(r=>setTimeout(r,500));
 }
 throw Error('Windows workspace not ready: '+output.slice(-1500));
}
async function call(route,body,expected=200){
 const r=await fetch(base+route,body===undefined?{headers:{'x-token':token}}:{method:'POST',headers:{'content-type':'application/json','x-token':token},body:JSON.stringify(body)});
 assert.equal(r.status,expected,route);return r.json();
}
async function stop(){
 if(child&&child.exitCode===null&&child.signalCode===null){const done=once(child,'exit');child.kill();await done;}
}
try{
 assert.ok(!fs.existsSync(path.join(root,'data')),'Expected a fresh install');
 await start();
 const addresses=execFileSync('powershell.exe',['-NoProfile','-Command',"(Get-NetTCPConnection -State Listen -LocalPort 4517).LocalAddress"],{encoding:'utf8'}).trim().split(/\r?\n/);
 assert.deepEqual([...new Set(addresses)],['127.0.0.1']);
 const local=await call('/api/local-publishers');assert.equal(local.nativePreview,true);assert.equal(local.postiz.configured,false);assert.equal(local.whatsapp.configured,false);
 assert.deepEqual((await call('/api/gallery')).posts,[]);
 const post=(await call('/api/gallery/create',{platform:'linkedin'})).post;
 const rule=(await call('/api/whatsapp/rules/save',{account:'content-os-2',contact:'10000000001@c.us',keyword:'hello',reply:'Synthetic reply',enabled:true})).rule;
 assert.equal((await call('/api/whatsapp/rules/preview',{account:'content-os-2',contact:'10000000001@c.us',text:'HELLO'})).matched,true);
 for(const route of ['/api/send','/api/whatsapp/confirm','/api/admin/action','/api/accounts/youtube/connect'])await call(route,{},409);
 await stop();await start();
 assert.ok((await call('/api/gallery')).posts.some(p=>p.id===post.id));
 assert.ok((await call('/api/whatsapp/rules')).rules.some(r=>r.id===rule.id));
 assert.equal((await call('/api/posts')).schedule.jobs.length,0);
 console.log('PASS: native Windows launch, loopback binding, isolated credentials, local workflow, blocked external actions, restart persistence');
}finally{await stop();}
