// Time zones, per-platform text, media files and reminders. Synthetic data only; no network beyond this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {sniffMedia} from './studio-cloud-media.mjs';
import {applyStudioCommand} from './studio-cloud-rules.mjs';
import {validateBackup} from './studio-cloud-backup.mjs';

const context=vm.createContext({Intl,TextEncoder});
const {wallTime,instantOf,dueReminders,calendarFile}=vm.runInContext(fs.readFileSync(new URL('./studio-cloud-time.js',import.meta.url),'utf8')+';({wallTime,instantOf,dueReminders,calendarFile})',context);
const fresh=()=>({accounts:[],library:[],plans:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'},notifications:[]});
const at=Date.parse;

test('typed times follow the chosen zone, including clock changes',()=>{
 assert.equal(instantOf('2027-01-05T09:30','Asia/Kolkata'),at('2027-01-05T09:30+05:30'));
 assert.equal(instantOf('2027-01-05T09:30','America/New_York'),at('2027-01-05T14:30Z'));
 assert.equal(instantOf('2027-07-05T09:30','America/New_York'),at('2027-07-05T13:30Z'));
 assert.equal(instantOf('2027-03-14T02:30','America/New_York'),at('2027-03-14T07:30Z'),'a skipped time moves forward');
 assert.equal(instantOf('2027-11-07T01:30','America/New_York'),at('2027-11-07T05:30Z'),'a repeated time is the first');
 assert.equal(instantOf('2027-03-28T01:30','Europe/London'),at('2027-03-28T01:30Z'));
 assert.equal(instantOf('2027-10-31T01:30','Europe/London'),at('2027-10-31T00:30Z'));
 assert.equal(wallTime(at('2027-01-01T00:00Z'),'Pacific/Auckland'),'2027-01-01T13:00');
 assert.ok(Number.isNaN(instantOf('','UTC')));
});
test('the time zone preference is checked and survives a backup',()=>{
 const set=value=>applyStudioCommand(fresh(),{type:'preference',key:'timezone',value});
 const saved=set('Europe/London');
 assert.equal(saved.prefs.timezone,'Europe/London');
 assert.equal(validateBackup({version:1,payload:saved}).prefs.timezone,'Europe/London');
 for(const bad of ['Mars/Base','',5,'<img>'])assert.throws(()=>set(bad));
});

const metadata={format:'text',stage:'ready',platforms:[]};
test('platform versions are saved, restored, backed up and removed; old content is unchanged',()=>{
 const run=(s,op)=>applyStudioCommand(s,op);
 let s=run(fresh(),{type:'reference',label:'A',text:'Main',metadata});
 assert.equal('variants' in s.library[0],false);
 const edit=extra=>run(s,{type:'update-reference',id:s.library[0].id,revision:s.library[0].revision,label:'A',metadata,...extra});
 s=edit({variants:{X:'Short',LinkedIn:'  '}});
 assert.deepEqual(s.library[0].variants,{X:'Short'});assert.equal(s.library[0].text,'Main');assert.equal(s.library[0].revision,2);
 assert.throws(()=>edit({variants:{X:'Short'}}),/No reference changes/);
 assert.throws(()=>edit({variants:{Nowhere:'x'}}));assert.throws(()=>edit({variants:['x']}));
 assert.equal(validateBackup(JSON.parse(JSON.stringify({version:1,payload:s}))).library[0].variants.X,'Short');
 s=edit({variants:{}});assert.equal('variants' in s.library[0],false);
 s=run(s,{type:'restore-reference',id:s.library[0].id,revision:3,restore:2});
 assert.deepEqual(s.library[0].variants,{X:'Short'});
});

test('file types come from the bytes',()=>{
 const sniff=bytes=>sniffMedia(Buffer.from(bytes,'latin1'));
 assert.equal(sniff('\x89PNG\r\n\x1a\n0000'),'png');assert.equal(sniff('\xff\xd8\xff\xe0'),'jpg');
 assert.equal(sniff('GIF89a'),'gif');assert.equal(sniff('RIFF0000WEBP'),'webp');
 assert.equal(sniff('0000ftypisom'),'mp4');assert.equal(sniff('0000ftypqt  '),'mov');assert.equal(sniff('\x1aE\xdf\xa3'),'webm');
 for(const bad of ['<svg onload=1>','MZ','0000ftypheic','',"<html>"])assert.equal(sniff(bad),'');
});
test('uploads are checked, served, attached and cleaned up',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cos-media-')),port=4612,base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,[fileURLToPath(new URL('./start-local.mjs',import.meta.url))],{env:{...process.env,COS_LOCAL_PORT:String(port),COS_LOCAL_DATA:path.join(dir,'workspace.json')}});
 try{
  await new Promise((done,fail)=>{child.stdout.once('data',done);child.once('exit',()=>fail(Error('Local server stopped')))});
  const png=Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
  const upload=(body,type,headers={})=>fetch(base+'/api/media',{method:'POST',headers:{'content-type':type,...headers},body});
  assert.equal((await upload(png,'image/png',{origin:'https://other.invalid'})).status,403);
  assert.equal((await upload('<svg/>','image/svg+xml')).status,415);
  assert.equal((await upload('<html>','image/png')).status,400);
  assert.equal((await upload(png,'image/jpeg')).status,400);
  assert.equal((await upload(Buffer.concat([png,Buffer.alloc(10*1024*1024)]),'image/png').catch(()=>({status:413}))).status,413);
  const kept=await (await upload(png,'image/png')).json(),spare=await (await upload(png,'image/png')).json();
  assert.match(kept.id,/^[0-9a-f]{32}\.png$/);
  const got=await fetch(base+'/api/media/'+kept.id+'?download=1');
  assert.equal(got.headers.get('content-type'),'image/png');assert.match(got.headers.get('content-disposition'),/attachment/);
  assert.deepEqual(Buffer.from(await got.arrayBuffer()),png);
  const part=await fetch(base+'/api/media/'+kept.id,{headers:{range:'bytes=1-3'}});
  assert.equal(part.status,206);assert.equal(await part.text(),'PNG');
  for(const bad of ['..%2fworkspace.json','%2e%2e%2fworkspace.json','workspace.json',kept.id+'%00'])assert.equal((await fetch(base+'/api/media/'+bad)).status,404,bad);
  const version=(await (await fetch(base+'/api/workspace',{headers:{authorization:'Bearer local'}})).json()).version;
  const saved=await fetch(base+'/api/workspace',{method:'POST',headers:{authorization:'Bearer local','content-type':'application/json'},body:JSON.stringify({version,op:{type:'reference',label:'With file',metadata,media:[{id:kept.id,name:'a.png',size:kept.size}]}})});
  assert.equal(saved.status,200);
  const backup=await (await fetch(base+'/api/backup')).json();
  assert.equal(validateBackup(backup).library[0].media[0].id,kept.id);
  const clean=await fetch(base+'/api/media-cleanup',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
  assert.equal((await clean.json()).removed,1);
  assert.equal((await fetch(base+'/api/media/'+kept.id)).status,200);
  assert.equal((await fetch(base+'/api/media/'+spare.id)).status,404);
  assert.deepEqual(fs.readdirSync(path.join(dir,'media')),[kept.id]);
 }finally{child.kill();fs.rmSync(dir,{recursive:true,force:true})}
});

test('a reminder falls due once, with the chosen lead time',()=>{
 const state={plans:[{id:'p',status:'approved',when:'later',at:1000000,targets:[{account:'a',reference:'r'},{account:'b',reference:'r',at:9000000},{account:'c',reference:'r',posted:{at:1}}]},
  {id:'q',status:'review',when:'later',at:1,targets:[{account:'a',reference:'r'}]}]};
 assert.equal(dueReminders(state,[],999999,0).length,0);
 const due=dueReminders(state,[],1000000-5*60000,5);
 assert.deepEqual([...due].map(x=>x.account),['a']);
 assert.equal(dueReminders(state,[due[0].key],2000000,0).length,0);
 state.plans[0].at=1500000;
 assert.equal(dueReminders(state,[due[0].key],2000000,0).length,1,'a new time is a new reminder');
 assert.equal(applyStudioCommand(fresh(),{type:'preference',key:'reminderLead',value:15}).prefs.reminderLead,15);
 assert.throws(()=>applyStudioCommand(fresh(),{type:'preference',key:'reminderLead',value:7}));
});
test('the calendar file is escaped, folded and in UTC',()=>{
 const file=calendarFile([{uid:'p-a@content-os',at:at('2027-01-05T09:30+05:30'),title:'Post: a, b; c',text:'line one\nEND:VEVENT '+'é'.repeat(80)}],10,0);
 assert.match(file,/DTSTART:20270105T040000Z\r\n/);assert.match(file,/SUMMARY:Post: a\\, b\\; c\r\n/);assert.match(file,/TRIGGER:-PT10M/);
 assert.equal(file.match(/\r\nEND:VEVENT/g).length,1);
 for(const line of file.split('\r\n'))assert.ok(Buffer.byteLength(line)<=75,line);
 assert.ok(file.replace(/\r\n /g,'').includes('line one\\nEND:VEVENT '+'é'.repeat(80)));
});
