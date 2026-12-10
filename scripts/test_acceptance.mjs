import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {Script} from 'node:vm';
import {openCore} from './upgrade-core.mjs';
import {parseWeek} from './approve.mjs';
import {plan,report} from './routine.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'linkedin-acceptance-'));
const scriptDir=path.join(root,'scripts');
for(const d of ['scripts','brain','data','data/exports'])fs.mkdirSync(path.join(root,d),{recursive:true});
const files=['upgrade-core.mjs','routine.mjs','approve.mjs','studio-core.mjs','publisher.mjs','scheduler-core.mjs','schedule-worker.mjs','operations.mjs','media-intelligence.mjs','learning-core.mjs','extract-document.py','remote-controls.mjs','gallery-core.mjs','platform-accounts.mjs','gallery-ui.js','local-publishers.mjs','service-admin.mjs','offline-export.mjs','content-intelligence.mjs','postiz-workspace.mjs','provider-lab.mjs','provider-control.mjs'];
for(const f of files)fs.copyFileSync(new URL('./'+f,import.meta.url),path.join(scriptDir,f));
const port=14519;
const script=path.join(scriptDir,'approve.mjs');
fs.writeFileSync(script,fs.readFileSync(script,'utf8').replace('const PORT = 4517;','const PORT = '+port+';'));
const write=(f,v)=>fs.writeFileSync(path.join(root,f),v);
write('brain/week.md','# Test fixture\n');
write('brain/projects.md','| Rank | Project | What it is | Status |\n|---|---|---|---|\n| 1 | Fixture A | A locally saved task list. | ready |\n| 2 | Fixture B | A calendar prototype. | ready |\n');
write('brain/insights.md','1. **Tue 09:00 IST** (test)\n2. **Wed 19:00 IST** (test)\n3. **Sat 11:00 IST** (test)\n');
write('data/exports/2026-11-15_2026-11-21.json',JSON.stringify({start:'2026-11-15',end:'2026-11-21',impressions:100,membersReached:50,engagements:5,followers:20,newFollowers:2}));
const first=plan(root);assert.equal(first,2);assert.equal(plan(root),0);assert.match(report(root),/100 impressions/);
const a=openCore(root),b=openCore(root);const old=a.read('week.md',parseWeek);b.read('week.md',parseWeek);b.write('week.md',old+'\n',parseWeek);assert.throws(()=>a.write('week.md',old+'\nX',parseWeek),/changed in another process/);
write('scripts/agent.ps1',[
'param([string]$Action,[string]$Post)',
'if($Action -ne "send"){exit 2}',
'$p=Get-Content -Encoding UTF8 -LiteralPath $Post -Raw | ConvertFrom-Json',
'if($p.text -match "TEST_INTERRUPTED"){exit 1}',
'$content=$p.text; if($p.text -match "TEST_MISMATCH"){$content="Changed by fake publisher"}',
'$r=@{postId="fixture-only-"+$p.post;status="scheduled";content=$content;mediaCount=@($p.files).Count;scheduledAt=$p.scheduledAt}',
'$out=$Post -replace "\\.json$",".result.json"',
'[System.IO.File]::WriteAllText($out,($r|ConvertTo-Json -Depth 5),[System.Text.UTF8Encoding]::new($false))'
].join('\r\n'));
const base='http://127.0.0.1:'+port;
let child,token,stderr='';
async function start(){
 child=spawn(process.execPath,[script,'--no-open'],{stdio:['ignore','ignore','pipe'],windowsHide:true});
 child.stderr.on('data',x=>stderr+=x);
 for(let i=0;i<50;i++){
  try{const r=await fetch(base);const html=await r.text();for(const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g))new Script(m[1]);token=html.match(/const T='([a-f0-9]+)'/)[1];return;}catch(e){if(e instanceof SyntaxError)throw e;await new Promise(r=>setTimeout(r,200));}
 }throw Error('Server did not start: '+stderr);
}
async function stop(){if(!child)return;const done=new Promise(r=>child.once('exit',r));child.kill();await done;child=null;}
async function req(url,body,expected=200){
 const headers={'x-token':token,'content-type':'application/json'};
 const r=await fetch(base+url,body===undefined?{headers}:{method:'POST',headers,body:JSON.stringify(body)});
 const d=await r.json();assert.equal(r.status,expected,JSON.stringify(d));return d;
}
async function create(text,date='2099-01-05',time='09:00'){
 const d=await req('/api/new',{project:'Fixture',kind:'test',date,time,text});return d.posts.at(-1).key;
}
async function settle(key){
 for(let i=0;i<70;i++){
  const d=await req('/api/posts');const p=d.posts.find(p=>p.key===key);
  if(p.status!=='sending')return p;
  await new Promise(r=>setTimeout(r,250));
 }throw Error('Mock publisher did not settle');
}
async function send(key,text){const {confirmation}=await req('/api/prepare-send',{key,text});await req('/api/send',{key,text,confirmation});return settle(key);}
try{
 await start();
 let d=await req('/api/posts');assert.equal(d.monitor.dbIntegrity,'ok');assert.equal(d.posts.length,2);
 assert.match((await req('/api/report')).report,/100 impressions/);
 assert.equal((await fetch(base+'/api/posts')).status,403);
 await req('/api/new',{project:'bad date',text:'bad date',date:'2099-02-31',time:'09:00'},400);
 await req('/api/new',{project:'bad date',text:'bad date',date:'2099-01-05',time:'24:00'},400);
 const invalid=await fetch(base+'/api/new',{method:'POST',headers:{'x-token':token,'content-type':'application/json'},body:'{'});assert.equal(invalid.status,400);
 const key=await create('Synthetic successful draft');
 await req('/api/send',{key},409);
 const {confirmation}=await req('/api/prepare-send',{key});
 await req('/api/send',{key,text:'Different text',confirmation},409);
 const ok=await send(key,'Synthetic successful draft');assert.match(ok.status,/^scheduled fixture-only-/);
 await req('/api/send',{key},409);
 const dup=await create('Synthetic successful draft','2099-01-06');
 const prep=await req('/api/prepare-send',{key:dup});await req('/api/send',{key:dup,confirmation:prep.confirmation},409);
 const bad=await create('TEST_MISMATCH','2099-01-07');
 const mismatch=await send(bad,'TEST_MISMATCH');assert.match(mismatch.status,/was created/);
 await req('/api/save',{key:bad,text:'new text'},409);await req('/api/prepare-send',{key:bad},409);
 const intr=await create('TEST_INTERRUPTED','2099-01-08');
 const interrupted=await send(intr,'TEST_INTERRUPTED');assert.match(interrupted.status,/no result/);
 await req('/api/prepare-send',{key:intr},409);
 const up=await create('Media fixture','2099-01-09');
 const upload=async bytes=>fetch(base+'/api/upload?k='+up,{method:'POST',headers:{'x-token':token,'x-filename':'test.png','content-type':'application/octet-stream'},body:bytes});
 assert.equal((await upload(Buffer.from('not an image'))).status,400);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ZkAAAAASUVORK5CYII=','base64');
 assert.equal((await upload(png)).status,200);assert.equal((await upload(png)).status,409);
 await req('/api/remove-media',{key:up,index:0});
 await stop();await start();d=await req('/api/posts');assert.equal(d.posts.find(p=>p.key===key).status,ok.status);assert.equal(d.monitor.attempts.length,3);assert.equal(d.posts.find(p=>p.key===intr).actionable,false);
 console.log('PASS: report, planner idempotency, DB write conflict, real HTTP authentication, invalid input, approval replay and changed draft, mock scheduling read-back, duplicate content, mismatch and interrupted recovery, invalid/duplicate media, restart persistence.');
 console.log('Fixture isolated at '+root+'; no production account or external publishing API used.');
}finally{await stop();}
