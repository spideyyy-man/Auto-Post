// Writing, posting by hand, restoring and backups. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {applyStudioCommand,isPlanStale,buildPlanningInsights} from './studio-cloud-rules.mjs';
import {validateBackup} from './studio-cloud-backup.mjs';
import {startRun} from './studio-cloud-workflow.mjs';

const fresh=()=>({accounts:[],library:[],plans:[],notifications:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'}});
function workspace(){
 const w={s:fresh(),now:1800000000000};
 w.run=op=>{w.s=applyStudioCommand(w.s,op,{now:()=>w.now});return w.s};
 for(const label of ['Main','Second'])w.run({type:'account',platform:'LinkedIn',label});
 w.run({type:'reference',label:'Launch',metadata:{format:'text',stage:'ready',platforms:[]},text:'Line one\r\nLine two',link:'https://example.invalid/a.png'});
 w.ref=()=>w.s.library[0];
 w.targets=()=>w.s.accounts.map(a=>({account:a.id,reference:w.ref().id,revision:w.ref().revision}));
 w.plan=()=>w.s.plans[0];
 return w;
}
const metadata={format:'text',stage:'ready',platforms:[]};

test('post text and link are validated, stored, versioned and restored',()=>{
 const w=workspace();
 assert.equal(w.ref().text,'Line one\nLine two');assert.equal(w.ref().link,'https://example.invalid/a.png');
 const update=extra=>w.run({type:'update-reference',id:w.ref().id,revision:w.ref().revision,label:'Launch',metadata,...extra});
 assert.throws(()=>update({}),/No reference changes/);
 for(const bad of [{text:'x'.repeat(10001)},{text:'a'+String.fromCharCode(0)+'b'},{text:7},{link:'http://example.invalid'},{link:'javascript:alert(1)'},{link:'https://user:pw@example.invalid'}])assert.throws(()=>update(bad),e=>e.code===400);
 update({text:'Edited'});assert.equal(w.ref().revision,2);assert.equal(w.ref().link,'https://example.invalid/a.png');
 w.run({type:'restore-reference',id:w.ref().id,revision:2,restore:1});assert.equal(w.ref().text,'Line one\nLine two');
 for(let i=0;i<5;i++)update({text:'Version '+i});
 assert.deepEqual(w.ref().history.map(h=>'text' in h),[true,true,true,false,false,false,false]);
 update({text:'',link:''});assert.ok(!('text' in w.ref())&&!('link' in w.ref()));
});

test('a full workspace refuses to grow but can still shrink',()=>{
 const w=workspace(),big='x'.repeat(10000);
 w.s.library=Array.from({length:199},(_,i)=>({id:'r'+i,label:'Big',type:'x',revision:1,text:big+big}));
 assert.throws(()=>w.run({type:'reference',label:'More',text:big}),/workspace is full/);
 w.run({type:'delete-reference',id:'r0'});assert.equal(w.s.library.length,198);
});

test('marking posted works per account and keeps the record through later changes',()=>{
 const w=workspace();
 w.run({type:'plan',mode:'shared',when:'now',approval:true,targets:w.targets()});
 const [a,b]=w.s.accounts;
 assert.throws(()=>w.run({type:'posted',id:w.plan().id,account:a.id}),/approved or planned/);
 w.run({type:'approve',id:w.plan().id});
 assert.throws(()=>w.run({type:'posted',id:w.plan().id,account:a.id,url:'javascript:alert(1)'}),e=>e.code===400);
 w.run({type:'posted',id:w.plan().id,account:a.id,url:'https://example.invalid/p/1'});
 assert.equal(w.plan().status,'approved');
 assert.equal(buildPlanningInsights(w.s,{now:()=>w.now}).accounts[0].attention,0);
 w.run({type:'cancel',id:w.plan().id});
 assert.deepEqual(w.s.plans.map(p=>[p.status,p.targets.map(t=>t.account)]),[['cancelled',[b.id]],['posted',[a.id]]]);
 w.run({type:'restore',id:w.plan().id});assert.equal(w.plan().status,'review');
 w.run({type:'approve',id:w.plan().id});w.run({type:'posted',id:w.plan().id,account:b.id});
 assert.equal(w.plan().status,'posted');
 w.run({type:'update-reference',id:w.ref().id,revision:1,label:'Changed',metadata});
 assert.equal(isPlanStale(w.s,w.plan()),false);
 for(const type of ['cancel','update-plan','approve'])assert.throws(()=>w.run({type,id:w.plan().id}),e=>e.code===409);
});

test('rescheduling a changed plan returns it to review with the current revision',()=>{
 const w=workspace(),later=w.now+3600000;
 w.run({type:'plan',mode:'shared',when:'later',at:later,approval:true,targets:w.targets()});
 w.run({type:'update-reference',id:w.ref().id,revision:1,label:'Launch',metadata,text:'New'});
 assert.equal(isPlanStale(w.s,w.plan()),true);
 w.run({type:'update-plan',id:w.plan().id,mode:'shared',when:'later',at:later,approval:true,targets:w.targets()});
 assert.equal(w.plan().status,'review');assert.equal(isPlanStale(w.s,w.plan()),false);
});

test('change notes show until the plan moves on, and notifications can be cleared',()=>{
 const w=workspace();
 w.run({type:'plan',mode:'shared',when:'now',approval:true,targets:w.targets()});
 w.run({type:'changes',id:w.plan().id,note:'  Shorter opening  '});assert.equal(w.plan().note,'Shorter opening');
 w.run({type:'update-plan',id:w.plan().id,mode:'shared',when:'now',approval:true,targets:w.targets()});assert.equal(w.plan().note,undefined);
 const count=w.s.notifications.length;
 w.run({type:'clear-notifications',id:w.s.notifications[0].id});assert.equal(w.s.notifications.length,count-1);
 w.run({type:'clear-notifications'});assert.deepEqual(w.s.notifications,[]);
});

test('workflow conditions ignore case',()=>{
 const flow={name:'Case',start:'s1',nodes:[{id:'s1',type:'condition',field:'platform',op:'equals',value:'linkedin',then:'s2',else:null},{id:'s2',type:'notify',text:'Matched',next:null}]};
 const {effects}=startRun(flow,{reference:{id:'r',platforms:['LinkedIn']},account:null});
 assert.equal(effects.length,1);
});

// Everything the app can save must pass its own restore check.
function everything(){
 const w=workspace();
 w.run({type:'group-account',id:w.s.accounts[0].id,group:'Brand'});
 w.run({type:'reference',label:'Legacy'});
 w.run({type:'update-reference',id:w.ref().id,revision:1,label:'Launch 2',metadata,text:'Two'});
 w.run({type:'plan',mode:'shared',when:'later',at:w.now+3600000,approval:true,targets:w.targets()});
 w.run({type:'changes',id:w.plan().id,note:'Note'});
 w.run({type:'plan',mode:'shared',when:'now',approval:false,targets:w.targets()});
 w.run({type:'posted',id:w.s.plans[1].id,account:w.s.accounts[0].id,url:'https://example.invalid/p'});
 w.run({type:'plan',mode:'shared',when:'draft',at:null,approval:true,targets:w.targets()});
 w.run({type:'save-voice',voice:{name:'House',tone:'plain',avoid:['synergy'],prefer:[],maxSentenceWords:25,maxHashtags:5}});
 w.run({type:'save-template',label:'Tip',metadata});
 w.run({type:'save-workflow',definition:{name:'Flow',start:'s1',nodes:[{id:'s1',type:'approval',label:'Check',then:'s2',else:null},{id:'s2',type:'message',channel:'email',text:'{reference} for {platform}',next:'s3'},{id:'s3',type:'draft-plan',next:null}]}});
 w.run({type:'run-workflow',workflow:w.s.workflows[0].id,reference:w.ref().id,account:w.s.accounts[0].id});
 w.run({type:'decide-run',id:w.s.runs[0].id,approved:true});
 return w.s;
}

test('backup check accepts real workspaces and refuses anything else',()=>{
 const good=()=>({version:3,payload:JSON.parse(JSON.stringify(everything()))});
 assert.ok(validateBackup(good()).plans.length);
 assert.ok(validateBackup({version:0,payload:fresh()}));
 const broken=[
  d=>delete d.version,d=>d.extra=1,d=>d.payload.extra=1,d=>delete d.payload.plans,
  d=>d.payload.accounts[0].platform='Nowhere',d=>d.payload.accounts[0].connected=true,
  d=>d.payload.accounts.push(d.payload.accounts[0]),d=>d.payload.library[0].link='javascript:alert(1)',
  d=>d.payload.library[0].text='x'.repeat(10001),d=>d.payload.library[0].id='"><img>',
  d=>d.payload.plans[0].status='published',d=>d.payload.plans[1].targets[0].posted.url='data:text/html,x',
  d=>d.payload.prefs.timezone='Mars/Base',d=>d.payload.runs[0].history='none'
 ];
 for(const [i,damage] of broken.entries()){const d=good();damage(d);assert.throws(()=>validateBackup(d),e=>e.code===400,'case '+i)}
 for(const value of [null,[],'text',{}])assert.throws(()=>validateBackup(value),e=>e.code===400);
});

test('local mode downloads a backup and restores only valid files',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cos-')),file=path.join(dir,'workspace.json'),port=4611;
 const child=spawn(process.execPath,[fileURLToPath(new URL('./start-local.mjs',import.meta.url))],{env:{...process.env,COS_LOCAL_PORT:String(port),COS_LOCAL_DATA:file}});
 try{
  await new Promise((done,fail)=>{child.stdout.once('data',done);child.once('exit',()=>fail(Error('Local server stopped')))});
  const base='http://127.0.0.1:'+port,post=(body,headers={})=>fetch(base+'/api/restore',{method:'POST',headers:{'content-type':'application/json',...headers},body});
  const backup={version:9,payload:everything()};
  assert.equal((await post(JSON.stringify(backup),{'content-type':'text/plain'})).status,403);
  assert.equal((await post(JSON.stringify(backup),{origin:'https://other.invalid'})).status,403);
  assert.equal((await post('{')).status,400);
  assert.equal((await post(JSON.stringify({version:1,payload:{}}))).status,400);
  assert.equal(fs.existsSync(file),false);
  assert.equal((await post(JSON.stringify(backup))).status,200);
  const saved=await (await fetch(base+'/api/backup')).json();
  assert.equal(saved.version,1);assert.deepEqual(saved.payload,JSON.parse(JSON.stringify(backup.payload)));
  assert.equal((await post(JSON.stringify({version:1,payload:fresh()}))).status,200);
  assert.deepEqual(JSON.parse(fs.readFileSync(file+'.bak','utf8')),saved);
  assert.deepEqual(JSON.parse(fs.readFileSync(file+'.before-restore','utf8')),saved);
 }finally{child.kill();fs.rmSync(dir,{recursive:true,force:true})}
});
