// Postiz and WhatsApp from the app, with fake services only: nothing here talks to a real network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createBrands} from './studio-local-brands.mjs';
import {createPosting} from './studio-local-posting.mjs';
import {createConnections} from './studio-local-connect.mjs';
import {applyStudioCommand} from './studio-cloud-rules.mjs';
import {validateBackup} from './studio-cloud-backup.mjs';
import {createSender,jidOf} from '../workers/whatsapp/core.mjs';

const start=Date.parse('2027-03-01T09:00Z'),KEY='k'.repeat(40);
function setup(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cos-connect-')),brands=createBrands(path.join(dir,'workspace.json')),ws=brands.workspace('main'),at=start+20*60000;
 let clock=start,posts=[],waStatus='open';const calls=[],messages=[];
 const run=op=>ws.save({version:ws.row.version+1,payload:applyStudioCommand(ws.row.payload,op,{now:()=>clock})});
 fs.mkdirSync(path.join(dir,'media'));const media={id:'a'.repeat(32)+'.png',name:'p.png',size:8};
 fs.writeFileSync(path.join(dir,'media',media.id),'12345678');
 run({type:'account',platform:'LinkedIn',label:'Me'});run({type:'reference',label:'Post',text:'Hello',media:[media],metadata:{format:'text',stage:'ready',platforms:[]}});
 const account=ws.row.payload.accounts[0].id,r=ws.row.payload.library[0];
 run({type:'plan',mode:'shared',targets:[{account,reference:r.id,revision:r.revision}],at,when:'later',approval:true});
 const plan=ws.row.payload.plans[0].id;
 const fetcher=async(url,options)=>{
  calls.push({url,options});
  if(url.endsWith('/public/v1/integrations'))return Response.json([{id:'ch1',name:'Page',identifier:'linkedin-page'},{id:'ch2',name:'Other',identifier:'x'}]);
  if(url.endsWith('/public/v1/upload'))return Response.json({id:'m1',path:'http://localhost:4007/uploads/2027/03/01/x.png'});
  if(url.includes('/public/v1/posts?'))return Response.json({posts});
  if(url.endsWith('/public/v1/posts'))return Response.json([{integration:'ch1',postId:'p1'}]);
  if(url.endsWith('/status'))return Response.json({status:waStatus,me:'919876543210'});
  if(url.endsWith('/inbox'))return JSON.parse(options.body).action==='view'?Response.json({auto:false,flows:[],chats:[]}):Response.json({state:'blocked',detail:'Unknown action.'},{status:400});
  if(url.endsWith('/send')){messages.push(JSON.parse(options.body));return Response.json({state:'accepted',detail:'ok'})}
  throw Error('unexpected '+url);
 };
 const make=()=>createConnections({brands,posting:createPosting({brands}),waFile:path.join(dir,'wa.json'),env:{COS_WA_URL:'http://wa:1',COS_WA_TOKEN:'t'.repeat(32)},fetcher,now:()=>clock});
 return {dir,ws,account,plan,at,calls,messages,make,run,connections:make(),clock:t=>clock=t,published:v=>posts=v,status:v=>waStatus=v,
  approve:()=>run({type:'approve',id:plan}),done:()=>fs.rmSync(dir,{recursive:true,force:true})};
}
const created=s=>s.calls.filter(c=>c.url.endsWith('/public/v1/posts')&&c.options.method==='POST');

test('an approved post goes to Postiz once, with its file, and is marked posted only when Postiz published it',async()=>{
 const s=setup();
 await assert.rejects(s.connections.send('main',s.plan,s.account),/Connect Postiz/);assert.equal(s.calls.length,0);
 await s.connections.connect('main',KEY);
 assert.ok(!JSON.stringify(s.connections.view('main')).includes(KEY));
 await assert.rejects(s.connections.map('main',s.account,'ch2'),/same platform/);
 await s.connections.map('main',s.account,'ch1');
 await assert.rejects(s.connections.send('main',s.plan,s.account),/not waiting/);assert.equal(created(s).length,0);
 s.approve();
 assert.equal((await s.connections.send('main',s.plan,s.account)).state,'accepted');
 const body=JSON.parse(created(s)[0].options.body);
 assert.equal(body.date,new Date(s.at).toISOString());
 assert.deepEqual(body.posts[0].value[0],{content:'Hello',image:[{id:'cos-m1',path:'/2027/03/01/x.png'}]});
 // A restarted app reads the same record.
 assert.equal((await s.make().send('main',s.plan,s.account)).duplicate,true);assert.equal(created(s).length,1);
 s.connections.disconnect('main');await s.connections.connect('main',KEY);await s.connections.map('main',s.account,'ch1');
 assert.equal((await s.connections.send('main',s.plan,s.account)).duplicate,true);assert.equal(created(s).length,1);
 s.published([{id:'p1',state:'PUBLISHED',releaseURL:'https://linkedin.com/x'}]);
 const view=await s.connections.refresh('main');
 assert.equal(view.sent[s.plan+'|'+s.account].state,'PUBLISHED');
 assert.equal(s.ws.row.payload.plans[0].status,'posted');s.done();
});
test('WhatsApp reminders go to the own number only when switched on, once, without post text',async()=>{
 const s=setup();
 await s.connections.remind();assert.equal(s.messages.length,0);
 await s.connections.setReminders(true);await s.connections.remind();await s.connections.remind();
 assert.deepEqual(s.messages.map(m=>m.to),['self']);assert.ok(!s.messages[0].text.includes('Hello'));
 s.approve();s.clock(s.at+1000);await s.connections.remind();await s.connections.remind();
 assert.equal(s.messages.length,2);assert.match(s.messages[1].text,/due/);
 await s.connections.sendWhatsApp('main',{plan:s.plan,account:s.account,to:'+91 98765 43210'});
 assert.deepEqual(s.messages[2],{to:'919876543210',text:'Hello'});
 await assert.rejects(s.connections.sendWhatsApp('main',{plan:s.plan,account:s.account,to:'everyone'}),/number/);
 await assert.rejects(s.connections.link(false),/warning/);s.done();
});
test('a scheduled workflow runs once in its slot and messages only the own number, once',async()=>{
 const s=setup();
 // 09:00Z is 14:30 in India, the default zone.
 s.run({type:'save-workflow',definition:{name:'Morning',start:'a',nodes:[{id:'a',type:'message',channel:'whatsapp',text:'{reference} today',send:'me',next:null}],schedule:{day:'daily',time:'14:40',reference:s.ws.row.payload.library[0].id}}});
 const runs=()=>s.ws.row.payload.runs?.length??0;
 s.connections.runSchedules();assert.equal(runs(),0);
 s.clock(start+10*60000+5000);s.connections.runSchedules();s.clock(start+11*60000);s.connections.runSchedules();assert.equal(runs(),1);
 s.status('linking');await s.connections.sendSteps();assert.equal(s.messages.length,0);
 s.status('open');await s.connections.sendSteps();await s.connections.sendSteps();await s.make().sendSteps();
 assert.deepEqual(s.messages,[{to:'self',text:'Post today'}]);
 // A start missed by more than an hour is not caught up.
 s.clock(start+86400000+2*3600000);s.connections.runSchedules();assert.equal(runs(),1);
 assert.throws(()=>s.run({type:'run-scheduled',workflow:s.ws.row.payload.workflows[0].id}),/not due/);
 validateBackup(structuredClone(s.ws.row));s.done();
});
test('the sender caps all recipients together and accepts only numbers, groups and itself',async()=>{
 const sent=[],sock={status:'open',self:'911111111111@s.whatsapp.net',sendMessage:async jid=>{sent.push(jid);return {key:{id:'m'}}}};
 const send=createSender({sock,allowlist:'any',total:3});
 for(const [i,to] of ['self','919876543210','123456789-123456@g.us'].entries())assert.equal((await send({to,text:'hi',key:'key-000'+i})).status,200);
 assert.equal((await send({to:'919876543211',text:'hi',key:'key-0009'})).status,429);
 assert.deepEqual(sent,['911111111111@s.whatsapp.net','919876543210@s.whatsapp.net','123456789-123456@g.us']);
 assert.equal(jidOf('status@broadcast'),'');
});

test('a hosted Postiz gets the key only at its own address, and gives a sign-in link per platform',async()=>{
 const s=setup(),seen=[];
 const fetcher=async(url,options)=>{
  seen.push({url,options});
  if(url.endsWith('/integrations/connect'))return Response.json({url:'https://platform.postiz.com/integrations/connect/abc'});
  return Response.json([]);
 };
 const connections=createConnections({brands:createBrands(path.join(s.dir,'workspace.json')),posting:createPosting({brands:createBrands(path.join(s.dir,'workspace.json'))}),waFile:path.join(s.dir,'wa.json'),env:{},fetcher});
 await assert.rejects(connections.connect('main',KEY,'http://example.com'),/https/);assert.equal(seen.length,0);
 await assert.rejects(connections.signIn('main','facebook'),/Connect Postiz/);
 const view=await connections.connect('main',KEY,'https://api.postiz.com/');
 assert.equal(view.web,'https://platform.postiz.com');assert.equal(seen[0].url,'https://api.postiz.com/public/v1/integrations');
 assert.equal((await connections.signIn('main','instagram-standalone')).url,'https://platform.postiz.com/integrations/connect/abc');
 assert.deepEqual(JSON.parse(seen.at(-1).options.body),{integration:'instagram-standalone'});assert.equal(seen.at(-1).options.headers.authorization,KEY);
 await assert.rejects(connections.signIn('main','x'),/not offered/);
 s.done();
});

test('a hosted Postiz takes Instagram pictures, which the one on this computer cannot',async()=>{
 const s=setup();
 s.run({type:'account',platform:'Instagram',label:'Insta'});
 const account=s.ws.row.payload.accounts.at(-1).id,r=s.ws.row.payload.library[0];
 s.run({type:'plan',mode:'shared',targets:[{account,reference:r.id,revision:r.revision}],at:s.at,when:'later',approval:false});
 const plan=s.ws.row.payload.plans.at(-1).id;
 const fetcher=async url=>Response.json(url.endsWith('/integrations')?[{id:'ig',name:'Insta',identifier:'instagram'}]:url.endsWith('/upload')?{id:'m',path:'https://uploads.postiz.com/x.png'}:[{integration:'ig',postId:'p'}]);
 const brands=createBrands(path.join(s.dir,'workspace.json'));
 const connections=createConnections({brands,posting:createPosting({brands}),waFile:path.join(s.dir,'wa.json'),env:{},fetcher,now:()=>start});
 for(const [server,expected] of [['',null],['https://api.postiz.com','accepted']]){
  await connections.connect('main',KEY,server);await connections.map('main',account,'ig');
  if(expected)assert.equal((await connections.send('main',plan,account)).state,expected);
  else await assert.rejects(connections.send('main',plan,account),/public web address/);
 }
 s.done();
});
test('the chat link is checked and kept, and the inbox passes answers and refusals on',async()=>{
 const s=setup();
 await assert.rejects(s.connections.setChatLink('12 34','Hi'),/country code/);
 await s.connections.setChatLink('+91 98765-43210',' Hi! ');
 assert.deepEqual((await s.make().whatsapp()).chatLink,{number:'919876543210',text:'Hi!'});
 assert.deepEqual((await s.connections.inbox({action:'view'})).flows,[]);
 await assert.rejects(s.connections.inbox({action:'x'}),/Unknown action/);s.done();
});
