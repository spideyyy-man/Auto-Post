// The WhatsApp inbox and its automatic replies, with a made-up sender: nothing is connected.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createInbox,entryOf,isAway,textOf,tryFlow,validateFlow} from '../workers/whatsapp/inbox.mjs';
import {createSender} from '../workers/whatsapp/core.mjs';

const start=Date.parse('2027-03-01T09:00Z'),A='919876543210';
const menu={name:'Menu',trigger:{kind:'words',words:['Price','menu']},steps:[{type:'say',text:'Hello {name}'},{type:'ask',text:'What do you need?',save:'Need',options:[{label:'Prices',reply:'From 10'},{label:'A person',then:'person'}]},{type:'ask',text:'Your email?',save:'Email'},{type:'say',text:'Thanks, we will write to {Email}.'}]};
function setup(extra={}){
 let clock=start,n=0,saved=null,answer={state:'accepted'};const sent=[],hooks=[];
 const make=()=>createInbox({read:()=>saved&&JSON.parse(saved),write:d=>{saved=JSON.stringify(d)},now:()=>clock,pause:async()=>{},
  send:async m=>{sent.push(m);await extra.during?.(box,m);return {body:{messageId:'out'+n++,detail:'refused',...answer}}},
  fetcher:async(url,o)=>{hooks.push({url,body:JSON.parse(o.body)});return extra.hook?.()??Response.json([{output:'From n8n'}])}});
 let box=make();
 const say=(text,from=A,more={})=>box.receive({chat:from,id:'in'+n++,me:false,text,at:clock,name:'Asha',...more},true);
 return {get box(){return box},sent,hooks,say,texts:()=>sent.map(m=>m.text),clock:ms=>clock+=ms,answer:v=>answer=v,reopen(){box.flush();box=make()},
  chat:async(id=A)=>(await box.handle({action:'chat',id})).chat,
  async flow(f,on=true){const {id}=await box.handle({action:'save-flow',flow:f});await box.handle({action:'switch-flow',id,on});await box.handle({action:'auto',on:true});return id}};
}

test('messages are read from WhatsApp shapes, hidden numbers are matched, groups are left out',()=>{
 const m=(key,message)=>({key:{id:'1',...key},message,messageTimestamp:start/1000,pushName:'Asha'});
 assert.deepEqual(entryOf(m({remoteJid:'55@lid',remoteJidAlt:A+':3@s.whatsapp.net'},{conversation:'hi'})),{chat:A,lid:'55@lid',id:'1',me:false,text:'hi',at:start,name:'Asha'});
 assert.equal(entryOf(m({remoteJid:'55@lid'},{conversation:'hi'})).chat,'55@lid');
 for(const jid of ['123456-1@g.us','status@broadcast','1@newsletter'])assert.equal(entryOf(m({remoteJid:jid},{conversation:'hi'})),null);
 assert.equal(textOf({ephemeralMessage:{message:{imageMessage:{caption:'look'}}}}),'[Photo] look');
 assert.equal(entryOf(m({remoteJid:A+'@s.whatsapp.net'},{reactionMessage:{}})),null);
});
test('an automation asks, saves the answers and finishes, and stays off until both switches are on',async()=>{
 const s=setup(),id=(await s.box.handle({action:'save-flow',flow:menu})).id;
 await s.say('price?');await s.box.handle({action:'switch-flow',id,on:true});await s.say('price?');assert.equal(s.sent.length,0);
 await s.box.handle({action:'auto',on:true});
 await s.say('That is priceless');assert.equal(s.sent.length,0);
 await s.say('What is the PRICE?');assert.deepEqual(s.texts(),['Hello Asha','What do you need?\n\n1. Prices\n2. A person']);
 s.reopen();
 await s.say('7');await s.say('1');await s.say('a@b.example');
 assert.deepEqual(s.texts().slice(2),['Please reply with a number from 1 to 2.','From 10','Your email?','Thanks, we will write to a@b.example.']);
 const c=await s.chat();assert.deepEqual(c.details,{Need:'Prices',Email:'a@b.example'});assert.equal(c.running,'');
});
test('choosing a person, or answering by hand, takes the chat away from the automation',async()=>{
 const s=setup();await s.flow(menu);
 await s.say('menu');await s.say('A person');
 assert.match((await s.chat()).needs,/person/);const before=s.sent.length;
 await s.say('menu');assert.equal(s.sent.length,before);
 await s.box.handle({action:'resume',id:A});await s.say('menu');assert.ok(s.sent.length>before);
 // A reply typed on the phone.
 await s.box.receive({chat:A,id:'phone',me:true,text:'I am here',at:start,name:''},true);
 const now=s.sent.length;await s.say('1');await s.say('menu');assert.equal(s.sent.length,now);
 await assert.rejects(s.box.handle({action:'send',id:'everyone',text:'hi'}),/country code/);
 const {chat}=await s.box.handle({action:'send',id:'+91 98765 43211',text:'Hello'});assert.equal(chat.id,'919876543211');
});
test('WhatsApp returning our own message does not count as a reply by hand',async()=>{
 const s=setup({during:(box,m)=>box.receive({chat:A,id:'echo'+m.text,me:true,text:m.text,at:start,name:''},true)});
 await s.flow(menu);await s.say('menu');await s.say('1');assert.equal(s.texts().at(-1),'Your email?');
 assert.equal((await s.chat()).messages.filter(m=>m.text==='Hello Asha').length,1);
});
test('stop is respected, and old or first-sync messages never start anything',async()=>{
 const s=setup();await s.flow({name:'Hi',trigger:{kind:'any'},steps:[{type:'say',text:'Hi'}]});
 await s.box.receive({chat:A,id:'old',me:false,text:'hello',at:start,name:''},false);
 await s.say('hello',A,{at:start-HOUR()});assert.equal(s.sent.length,0);
 await s.say('hello');await s.say('again');assert.equal(s.sent.length,1);
 await s.say('STOP');assert.equal(s.sent.length,2);s.clock(2*86400000);await s.say('hello');assert.equal(s.sent.length,2);
 await s.say('start');await s.say('hello');assert.equal(s.sent.length,3);
 // Written while the app was closed: counted and respected, not answered.
 const before=(await s.box.handle({action:'view'})).chats[0].unread;
 await s.box.receive({chat:A,id:'closed',me:false,text:'stop',at:start+86400000,name:''},false,true);
 const after=(await s.box.handle({action:'view'})).chats[0];assert.equal(after.unread,before+1);assert.equal(after.stopped,true);assert.equal(s.sent.length,3);
});
test('files go out with a caption, come back on request, and their keys stay in the service',async()=>{
 const wa={imageMessage:{caption:'Menu',mediaKey:Buffer.from('key'),directPath:'/v/x',url:'https://mmg.whatsapp.net/x',mimetype:'image/jpeg',fileLength:3}};
 const {chat:first}=await (async()=>{const s=setup();return s.box.handle({action:'send',id:A,text:'hi'})})();assert.equal(first.messages[0].media,undefined);
 let asked;const box=createInbox({now:()=>start,download:async m=>{asked=m;return Buffer.from('jpg')},send:async m=>({body:{state:'accepted',messageId:'f1',sent:m,message:wa}})});
 const file={name:'../menu.jpg',type:'image/jpeg',data:Buffer.from('jpg').toString('base64')};
 const {chat}=await box.handle({action:'send',id:A,text:'Menu',file});
 assert.deepEqual(chat.messages.map(m=>[m.text,m.media]),[['[Photo] Menu',{kind:'image',mime:'image/jpeg',name:''}]]);assert.ok(!JSON.stringify(chat).includes('mediaKey'));
 assert.equal((await box.handle({action:'media',id:A,message:'f1'})).data,file.data);assert.equal(asked.mediaKey,Buffer.from('key').toString('base64'));
 await assert.rejects(box.handle({action:'media',id:A,message:'nope'}),/no longer/);
 for(const bad of [{...file,data:''},{...file,type:'x'},{...file,data:Buffer.alloc(16777217).toString('base64')}])await assert.rejects(box.handle({action:'send',id:A,text:'',file:bad}));
 // View-once pictures are named, never fetched.
 const once=entryOf({key:{id:'1',remoteJid:A+'@s.whatsapp.net'},message:{viewOnceMessage:{message:wa}},messageTimestamp:1});assert.equal(once.media,undefined);assert.equal(once.text,'[Photo] Menu');box.flush();
 const out=[],send=createSender({sock:{status:'open',self:'',sendMessage:async(jid,m)=>{out.push(m);return {key:{id:'m'},message:wa}}},allowlist:'any'});
 const doc={kind:'document',bytes:Buffer.from('a'),mime:'application/pdf',name:'a.pdf'};
 assert.equal((await send({to:A,text:'',key:'file-0001',file:doc})).body.message,wa);assert.deepEqual(out[0],{document:doc.bytes,mimetype:'application/pdf',fileName:'a.pdf'});
 assert.equal((await send({to:A,text:'',key:'file-0001',file:{...doc,bytes:Buffer.from('b')}})).status,409);
});
test('an away message goes out only outside opening hours, and saved replies are kept without doubles',async()=>{
 const at=(day,h)=>new Date(2027,2,day,h).getTime(),open={from:'09:00',to:'18:00',days:[1,2,3,4,5]};
 assert.deepEqual([at(1,10),at(1,8),at(1,18),at(6,10)].map(t=>isAway(open,t)),[false,true,true,true]);
 const s=setup();s.clock(at(1,10)-start);await s.flow({name:'Away',trigger:{kind:'away',...open},steps:[{type:'say',text:'Closed'}]});
 await s.say('hi');assert.equal(s.sent.length,0);s.clock(10*3600000);await s.say('hi');await s.say('hello?');assert.deepEqual(s.texts(),['Closed']);
 for(const bad of [{from:'18:00',to:'09:00'},{from:'9',to:'18:00'},{days:[7]}])assert.throws(()=>validateFlow({name:'x',trigger:{kind:'away',...open,...bad},steps:[{type:'say',text:'x'}]}));
 assert.equal((await tryFlow({name:'x',trigger:{kind:'away',...open},steps:[{type:'say',text:'Closed'}]},['hi'])).lines.length,2);
 await s.box.handle({action:'save-reply',text:'On my way'});const {replies}=await s.box.handle({action:'save-reply',text:' On my way '});assert.equal(replies.length,1);
 s.reopen();s.box.forget();assert.equal(s.box.view().replies.length,1);assert.equal((await s.box.handle({action:'delete-reply',id:replies[0].id})).replies.length,0);
});
test('conditions branch on saved customer answers and continue the selected path',async()=>{
 const s=setup();
 const flow={name:'Qualified routing',trigger:{kind:'words',words:['help']},steps:[
  {type:'ask',text:'What do you need?',save:'Topic',options:[{label:'Pricing'},{label:'Support'}]},
  {type:'condition',field:'Topic',operator:'equals',value:'Support',
   yes:[{type:'say',text:'I will route you to support.'}],
   no:[{type:'say',text:'Here are our prices.'}]},
  {type:'say',text:'Thanks for the details.'}
 ]};
 await s.flow(flow);
 await s.say('help');
 await s.say('Support');
 assert.deepEqual(s.texts(),['What do you need?\n\n1. Pricing\n2. Support','I will route you to support.','Thanks for the details.']);
 const t=setup();await t.flow(flow);await t.say('help');await t.say('Pricing');
 assert.deepEqual(t.texts(),['What do you need?\n\n1. Pricing\n2. Support','Here are our prices.','Thanks for the details.']);
});
test('conditions support existence, contains and numeric comparisons',async()=>{
 const s=setup();
 const flow={name:'Budget routing',trigger:{kind:'words',words:['quote']},steps:[
  {type:'ask',text:'What is your budget?',save:'Budget'},
  {type:'condition',field:'Budget',operator:'greater-than',value:'5000',
   yes:[{type:'say',text:'Premium options.'}],no:[{type:'say',text:'Starter options.'}]},
  {type:'condition',field:'Budget',operator:'contains',value:'00',
   yes:[{type:'say',text:'I saved a round-number budget.'}],no:[]}
 ]};
 await s.flow(flow);await s.say('quote');await s.say('7500');
 assert.deepEqual(s.texts(),['What is your budget?','Premium options.','I saved a round-number budget.']);
 const t=setup();await t.flow({...flow,name:'Exists',steps:[{type:'condition',field:'Email',operator:'exists',yes:[{type:'say',text:'Email saved.'}],no:[{type:'say',text:'Email missing.'}]}]});
 await t.say('quote');assert.deepEqual(t.texts(),['Email missing.']);
});
test('condition validation bounds branch size, nesting and operators',()=>{
 const base={name:'Conditions',trigger:{kind:'new'},steps:[{type:'condition',field:'Budget',operator:'greater-than',value:'10',yes:[{type:'say',text:'yes'}],no:[]}]};
 assert.equal(validateFlow(base).steps[0].yes[0].text,'yes');
 for(const bad of [
  {...base,steps:[{...base.steps[0],operator:'execute'}]},
  {...base,steps:[{...base.steps[0],value:''}]},
  {...base,steps:[{...base.steps[0],yes:[{type:'condition',field:'x',operator:'exists',yes:[{type:'condition',field:'x',operator:'exists',yes:[],no:[]}],no:[]}]}]}
 ])assert.throws(()=>validateFlow(bad));
});
test('customer tags can be assigned, filtered from summaries, removed and persisted',async()=>{
 const s=setup();await s.say('Hello');
 const first=await s.box.handle({action:'set-tags',id:A,tags:['Lead','Interested','Lead']});
 assert.deepEqual(first.chat.tags,['Lead','Interested']);
 assert.deepEqual(first.tags,[{name:'Interested',count:1},{name:'Lead',count:1}]);
 s.reopen();
 assert.deepEqual((await s.chat()).tags,['Lead','Interested']);
 const updated=await s.box.handle({action:'set-tags',id:A,tags:['Customer']});
 assert.deepEqual(updated.chat.tags,['Customer']);
 assert.deepEqual(updated.tags,[{name:'Customer',count:1}]);
 await s.box.handle({action:'set-tags',id:A,tags:[]});
 assert.deepEqual((await s.chat()).tags,[]);
 assert.deepEqual((await s.box.handle({action:'view'})).tags,[]);
});
test('customer tags enforce per-contact and global limits and reject invalid names',async()=>{
 const s=setup();await s.say('Hello');
 await assert.rejects(s.box.handle({action:'set-tags',id:A,tags:Array.from({length:21},(_,i)=>'Tag '+i)}),/20 tags/);
 await assert.rejects(s.box.handle({action:'set-tags',id:A,tags:['']}),/tag/i);
 const many=Array.from({length:20},(_,i)=>'Tag '+i);
 await s.box.handle({action:'set-tags',id:A,tags:many});
 await assert.rejects(s.box.handle({action:'set-tags',id:A,tags:[...many,'One more']}),/20 tags/);
});
test('inactivity follow-ups validate their delay and survive restart without firing early',async()=>{
 const s=setup();await s.flow({name:'Quiet lead',trigger:{kind:'inactive',minutes:10},steps:[{type:'say',text:'Still interested?'}]});
 await s.say('Hello');s.clock(9*60000);await s.box.tick();assert.equal(s.sent.length,0);
 s.clock(2*60000);s.reopen();await s.box.tick();assert.deepEqual(s.texts(),['Still interested?']);
 const bad={name:'Too soon',trigger:{kind:'inactive',minutes:4},steps:[{type:'say',text:'Hi'}]};assert.throws(()=>validateFlow(bad),/5 minutes/);
});
test('a new customer reply resets inactivity and STOP or manual takeover cancels follow-ups',async()=>{
 const s=setup();await s.flow({name:'Quiet lead',trigger:{kind:'inactive',minutes:10},steps:[{type:'say',text:'Checking in.'}]});
 await s.say('Hello');s.clock(8*60000);await s.say('One more question');s.clock(9*60000);await s.box.tick();assert.equal(s.sent.length,0);
 s.clock(2*60000);await s.box.tick();assert.deepEqual(s.texts(),['Checking in.']);
 const stopped=setup();await stopped.flow({name:'Quiet lead',trigger:{kind:'inactive',minutes:10},steps:[{type:'say',text:'Checking in.'}]});
 await stopped.say('Hello');await stopped.say('STOP');stopped.clock(11*60000);await stopped.box.tick();assert.equal(stopped.sent.length,0);
 const handed=setup();await handed.flow({name:'Quiet lead',trigger:{kind:'inactive',minutes:10},steps:[{type:'say',text:'Checking in.'}]});
 await handed.say('Hello');await handed.box.handle({action:'send',id:A,text:'I will take it from here'});handed.clock(11*60000);await handed.box.tick();assert.equal(handed.sent.length,1);
});
const HOUR=()=>3600000;
test('two machines cannot answer each other for ever, and a refused reply is shown',async()=>{
 const s=setup();await s.flow({name:'Loop',trigger:{kind:'words',words:['hi']},steps:[{type:'say',text:'hi'}]});
 for(let i=0;i<30;i++)await s.say('hi');
 assert.equal(s.sent.length,12);assert.match((await s.chat()).needs,/too many/);
 s.answer({state:'blocked'});await s.say('hi','919876543211');assert.match((await s.chat('919876543211')).needs,/not sent/);
});
test('waits continue after a restart, and n8n gets the message and its answer is sent',async()=>{
 const s=setup();await s.flow({name:'Late',trigger:{kind:'new'},steps:[{type:'say',text:'One'},{type:'wait',minutes:10},{type:'webhook',url:'http://localhost:5678/webhook/x'},{type:'say',text:'Two'}]});
 await s.say('hello');await s.box.tick();assert.deepEqual(s.texts(),['One']);
 s.clock(11*60000);s.reopen();await s.box.tick();assert.deepEqual(s.texts(),['One','From n8n','Two']);
 assert.deepEqual(s.hooks[0].body,{from:A,name:'Asha',message:'hello',answers:{},automation:'Late'});
 const down=setup({hook:()=>new Response('',{status:500})});await down.flow({name:'x',trigger:{kind:'any'},steps:[{type:'webhook',url:'https://n8n.example/webhook/x'}]});
 await down.say('hello');assert.match((await down.chat()).needs,/n8n/);
});
test('every message is answered, also those sent while a reply is on its way, after more exact automations',async()=>{
 let first=true;const s=setup({hook:()=>{if(first){first=false;s.say('two');s.say('three')}}});
 await s.flow({name:'Bot',trigger:{kind:'every'},steps:[{type:'webhook',url:'https://n8n.example/webhook/x'}]});
 await s.flow({name:'Price',trigger:{kind:'words',words:['price']},steps:[{type:'say',text:'From 10'}]});
 await s.say('one');assert.deepEqual(s.hooks.map(h=>h.body.message),['one','two\nthree']);
 await s.say('price');await s.say('four');assert.deepEqual(s.texts(),['From n8n','From n8n','From 10','From n8n']);
 s.box.flush();await s.box.handle({action:'pause',id:A});await s.say('five');assert.equal(s.sent.length,4);
});
test('automations are checked, trying one sends nothing, and unlinking forgets the chats',async()=>{
 for(const bad of [{...menu,steps:[]},{...menu,trigger:{kind:'words',words:[]}},{...menu,steps:[{type:'webhook',url:'http://10.0.0.1/x'}]},{...menu,steps:[{type:'ask',text:'x',options:[{label:'one'}]}]},{...menu,steps:[{type:'toString'}]}])assert.throws(()=>validateFlow(bad));
 const tried=await tryFlow({...menu,steps:[{type:'wait',minutes:60},...menu.steps]},['menu','1']);
 assert.deepEqual(tried.lines.map(l=>l.text),['menu','Hello Asha','What do you need?\n\n1. Prices\n2. A person','1','From 10','Your email?']);assert.equal(tried.waiting,true);
 const s=setup();await s.flow(menu);await s.say('menu');s.box.forget();
 assert.equal(s.box.view().chats.length,0);assert.equal(s.box.view().auto,false);assert.equal(s.box.view().flows.length,1);
});
test('people who wrote first get room for a conversation; others keep the small limit',async()=>{
 const sock={status:'open',self:'',sendMessage:async()=>({key:{id:'m'}})},send=createSender({sock,allowlist:'any',known:to=>to===A});
 let ok=0;for(let i=0;i<20;i++)if((await send({to:A,text:'hi',key:'warm-000'+i})).status===200)ok++;assert.equal(ok,20);
 ok=0;for(let i=0;i<20;i++)if((await send({to:'919876543211',text:'hi',key:'cold-000'+i})).status===200)ok++;assert.equal(ok,5);
});
