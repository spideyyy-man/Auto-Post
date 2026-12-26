// The WhatsApp inbox and its automatic replies, with a made-up sender: nothing is connected.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createInbox,entryOf,textOf,tryFlow,validateFlow} from '../workers/whatsapp/inbox.mjs';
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
