// Chats and automatic replies. No Baileys import: messages come in through receive(), and leave through send().
// Automation answers only people who wrote first, in one-to-one chats, and stops when they say stop,
// when the user answers by hand, or when it would keep talking to another machine.
import {randomUUID} from 'node:crypto';

const HOUR=3600000,DAY=24*HOUR,KEEP=100,CHATS=300;
const fail=(message,code=400)=>{throw Object.assign(Error(message),{code})};
const stopWords=/^\W*(stop|unsubscribe|opt ?out)\W*$/i,startWords=/^\W*(start|resume)\W*$/i;

const words=(v,max,what)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max)fail(what+' needs 1 to '+max+' characters.');return v.trim()};
export function webhookAddress(value){
 let u=null;try{u=new URL(value)}catch{}
 if(!u||u.username||u.password||!(u.protocol==='https:'||(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname))))fail('Enter the webhook address from n8n. It starts with https://, or http://localhost on this computer.');
 return u.href;
}
const steps={
 say:s=>({text:words(s.text,2000,'The message')}),
 ask(s){
  const options=(Array.isArray(s.options)?s.options:[]).map(o=>{
   const then=o?.then??'next';if(!['next','stop','person'].includes(then))fail('Choose what an answer does.');
   return {label:words(o?.label,60,'An answer'),reply:typeof o?.reply==='string'?o.reply.trim().slice(0,2000):'',then};
  });
  if(options.length===1||options.length>9)fail('Give 2 to 9 answers, or none to let them type anything.');
  const save=typeof s.save==='string'?s.save.trim():'';if(save&&!/^[\p{L}\p{N} _-]{1,30}$/u.test(save))fail('Use letters and numbers for the name of a saved answer.');
  return {text:words(s.text,2000,'The question'),options,save};
 },
 wait:s=>{const minutes=Number(s.minutes);if(!Number.isInteger(minutes)||minutes<1||minutes>1440)fail('A wait is 1 to 1440 minutes.');return {minutes}},
 webhook:s=>({url:webhookAddress(s.url)}),
 person:()=>({})
};
const conditionOperators=new Set(['equals','not-equals','contains','not-contains','greater-than','less-than','exists','not-exists']);
function cleanSteps(list,depth=0,budget={count:0}){
 if(!Array.isArray(list)||list.length>20)fail('Each automation path can have up to 20 steps.');
 return list.map(s=>{
  if(!s||typeof s!=='object')fail('Unknown step.');
  budget.count++;if(budget.count>40)fail('An automation can contain up to 40 steps, including branches.');
  if(s.type==='condition'){
   if(depth>=2)fail('Conditions can be nested up to two levels.');
   const field=words(s.field,30,'The field');
   if(!/^[\p{L}\p{N} _-]+$/u.test(field))fail('Use letters and numbers for the field name.');
   const operator=s.operator??'equals';
   if(!conditionOperators.has(operator))fail('Choose a valid condition.');
   const value=typeof s.value==='string'?s.value.trim().slice(0,200):String(s.value??'');
   if(!['exists','not-exists'].includes(operator)&&!value)fail('Enter a value for this condition.');
   return {type:'condition',field,operator,value,yes:cleanSteps(s.yes??[],depth+1,budget),no:cleanSteps(s.no??[],depth+1,budget)};
  }
  if(!Object.hasOwn(steps,s.type))fail('Unknown step.');
  return {type:s.type,...steps[s.type](s)};
 });
}
export function validateFlow(f){
 const kind=f?.trigger?.kind;
 if(!['words','new','any','every','away','inactive'].includes(kind))fail('Choose what starts the automation.');
 const {from,to,days}=f.trigger,clock=/^([01]\d|2[0-3]):[0-5]\d$/;
 const minutes=Number(f.trigger.minutes);
 if(kind==='inactive'&&(!Number.isInteger(minutes)||minutes<5||minutes>10080))fail('An inactivity follow-up must wait 5 minutes to 7 days.');
 if(kind==='away'&&(!clock.test(from)||!clock.test(to)||from>=to||!Array.isArray(days)||days.some(d=>!Number.isInteger(d)||d<0||d>6)))fail('Enter opening hours, with the closing time after the opening time.');
 const list=kind==='words'?[...new Set((Array.isArray(f.trigger.words)?f.trigger.words:[]).map(w=>String(w).trim().toLowerCase()).filter(Boolean))]:[];
 if(kind==='words'&&(!list.length||list.length>20||list.some(w=>w.length>60)))fail('Enter 1 to 20 words that start it.');
 if(!Array.isArray(f.steps)||!f.steps.length||f.steps.length>20)fail('An automation needs 1 to 20 steps.');
 return {name:words(f.name,60,'The name'),trigger:{kind,...(list.length&&{words:list}),...(kind==='away'&&{from,to,days:[...new Set(days)].sort()}),...(kind==='inactive'&&{minutes})},steps:cleanSteps(f.steps)};
}
// Whole words only, so "hi" does not start on "this".
const said=(text,word)=>new RegExp('(^|[^\\p{L}\\p{N}])'+word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'($|[^\\p{L}\\p{N}])','iu').test(text);

// Opening hours are in this computer's time.
export function isAway({from,to,days},at){
 const d=new Date(at),time=String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
 return !days.includes(d.getDay())||time<from||time>=to;
}

const MAX=16*1024*1024,mediaKinds={imageMessage:'image',videoMessage:'video',audioMessage:'audio',documentMessage:'document',stickerMessage:'sticker'};
// What is needed to fetch a file from WhatsApp later; the file itself is not kept. View-once files are left alone.
export function mediaOf(message){
 message=message?.ephemeralMessage?.message??message;message=message?.documentWithCaptionMessage?.message??message;
 const key=Object.keys(mediaKinds).find(k=>message?.[k]),m=message?.[key];
 if(!m?.mediaKey||!m.directPath)return null;
 return {kind:mediaKinds[key],url:String(m.url??''),directPath:String(m.directPath),mediaKey:typeof m.mediaKey==='string'?m.mediaKey:Buffer.from(m.mediaKey).toString('base64'),mime:String(m.mimetype??'').slice(0,100),name:String(m.fileName??'').slice(0,120),size:Number(m.fileLength??0)};
}
// A file from the app: base64 in, checked, and the way WhatsApp shows it.
function fileOf(f){
 const mime=String(f?.type||'application/octet-stream').toLowerCase(),name=String(f?.name??'').replace(/[\\/\p{Cc}]/gu,'').trim().slice(0,120)||'file',bytes=Buffer.from(typeof f?.data==='string'?f.data:'','base64');
 if(!bytes.length)fail('This file is empty.');
 if(bytes.length>MAX)fail('A file can be up to 16 MB.');
 if(!/^[\w.+-]+\/[\w.+-]+$/.test(mime))fail('This file type is not known.');
 return {bytes,mime,name,kind:['image/jpeg','image/png'].includes(mime)?'image':mime==='video/mp4'?'video':'document'};
}

// The readable part of a WhatsApp message, or '' when there is none (reactions, receipts).
export function textOf(message){
 for(let depth=0;message&&depth<4;depth++){
  const inner=(message.ephemeralMessage??message.viewOnceMessage??message.viewOnceMessageV2??message.documentWithCaptionMessage)?.message;
  if(!inner)break;message=inner;
 }
 if(!message)return '';
 const text=message.conversation||message.extendedTextMessage?.text||message.buttonsResponseMessage?.selectedDisplayText||message.listResponseMessage?.title;
 if(text)return String(text).slice(0,4000);
 for(const [key,name] of [['imageMessage','Photo'],['videoMessage','Video'],['audioMessage','Voice message'],['documentMessage','Document'],['stickerMessage','Sticker'],['locationMessage','Location'],['contactMessage','Contact']])
  if(message[key])return ('['+name+'] '+(message[key].caption||message[key].fileName||'')).trim().slice(0,4000);
 return '';
}
const digits=jid=>/^(\d{5,20})(:\d+)?@s\.whatsapp\.net$/.exec(jid??'')?.[1]??'';
// WhatsApp may hide the number behind an @lid address; phoneOf knows the pairs seen so far.
export function entryOf(m,phoneOf=()=>''){
 const jid=m?.key?.remoteJid??'';
 if(!/@(s\.whatsapp\.net|lid)$/.test(jid)||!m.key.id)return null;
 const text=textOf(m.message);if(!text)return null;
 const lid=jid.replace(/:\d+@/,'@'),media=mediaOf(m.message);
 return {chat:digits(jid)||digits(m.key.remoteJidAlt)||phoneOf(lid)||lid,...(lid.endsWith('@lid')&&{lid}),id:m.key.id,me:Boolean(m.key.fromMe),text,at:Number(m.messageTimestamp)*1000||Date.now(),name:m.key.fromMe?'':String(m.pushName||'').slice(0,80),...(media&&{media})};
}

export function createInbox({read=()=>null,write=()=>{},send,download=async()=>fail('Not available here.'),fetcher=fetch,now=Date.now,pause=ms=>new Promise(done=>setTimeout(done,ms))}){
 const data={auto:false,flows:[],replies:[],chats:{},names:{},phones:{},tags:[],...read()};
 for(const c of Object.values(data.chats)){c.tags=Array.isArray(c.tags)?[...new Set(c.tags.filter(t=>typeof t==='string').map(t=>t.trim()).filter(Boolean))].slice(0,20):[];}
 // A conversation cut off in the middle of a reply by a closed app cannot go on; the next message starts afresh.
 for(const c of Object.values(data.chats))if(c.run&&!c.run.asking&&!c.run.until)c.run=null;
 const busy=new Set(),leaving=new Map();let timer=null;
 const flush=()=>{clearTimeout(timer);timer=null;write(data)};
 // Bursts, such as the first sync, become one write.
 const save=()=>{timer??=setTimeout(flush,1000)};
 const phoneOf=lid=>data.phones[lid]??'';
 const chatOf=id=>Object.hasOwn(data.chats,id)?data.chats[id]:fail('This chat is no longer here.',404);
 const nameOf=chat=>data.names[chat.id]||chat.name||(/^\d+$/.test(chat.id)?'+'+chat.id:'Unknown number');
 function open(id){
  if(!Object.hasOwn(data.chats,id)){
   data.chats[id]={id,name:'',messages:[],unread:0,at:now(),details:{},ran:{},autoAt:[]};
   const all=Object.values(data.chats);
   if(all.length>CHATS)delete data.chats[all.sort((a,b)=>a.at-b.at)[0].id];
  }
  return data.chats[id];
 }
 function add(chat,entry){
  if(chat.messages.some(m=>m.id===entry.id))return false;
  chat.messages.push(entry);chat.messages.sort((a,b)=>a.at-b.at);chat.messages.splice(0,chat.messages.length-KEEP);
  chat.at=Math.max(chat.messages.at(-1).at,entry.at);return true;
 }
 const hand=(chat,why)=>{chat.run=null;chat.needs=why;chat.pausedUntil=now()+12*HOUR;save()};

 // One message out. The chat shows it only when WhatsApp took it.
 async function post(chat,text,auto,key=randomUUID(),file){
  const shown=file?('['+({image:'Photo',video:'Video'}[file.kind]??'Document')+'] '+(text||(file.kind==='document'?file.name:''))).trim():text;
  const out=leaving.get(chat.id)??new Set();leaving.set(chat.id,out);out.add(shown);
  try{
   const {body}=await send({to:chat.id,text,key,...(file&&{file})});
   if(body.state==='accepted'&&!body.duplicate){{const media=file&&mediaOf(body.message);add(chat,{id:body.messageId,me:true,text:shown,at:now(),...(auto&&{auto:true}),...(media&&{media})})}save()}
   return body;
  }finally{out.delete(shown)}
 }
 async function say(chat,text){
  chat.autoAt=chat.autoAt.filter(at=>at>now()-600000);
  // Two machines answering each other would never stop.
  if(chat.autoAt.length>=12){hand(chat,'Automation stopped: too many replies in ten minutes.');return false}
  chat.autoAt.push(now());
  const run=chat.run;
  await pause(900);
  // Only this conversation's own run may speak: the user may have answered meanwhile.
  if(run&&chat.run!==run)return false;
  const result=await post(chat,text.replace(/\{([\p{L}\p{N} _-]{1,30})\}/gu,(all,k)=>k==='name'?(chat.name||'there'):chat.details[k]??all),true);
  if(result.state==='accepted')return !run||chat.run===run;
  hand(chat,'An automatic reply was not sent. '+result.detail);return false;
 }
 const question=s=>s.text+(s.options.length?'\n\n'+s.options.map((o,i)=>(i+1)+'. '+o.label).join('\n'):'');
 const conditionMatches=(chat,s)=>{
  const actual=s.field.toLowerCase()==='name'?(chat.name||''):chat.details?.[s.field];
  const present=actual!==undefined&&actual!==null&&String(actual).trim()!=='';
  if(s.operator==='exists')return present;
  if(s.operator==='not-exists')return !present;
  const a=String(actual??'').trim(),b=String(s.value??'').trim();
  if(s.operator==='equals')return a.toLocaleLowerCase()===b.toLocaleLowerCase();
  if(s.operator==='not-equals')return a.toLocaleLowerCase()!==b.toLocaleLowerCase();
  if(s.operator==='contains')return a.toLocaleLowerCase().includes(b.toLocaleLowerCase());
  if(s.operator==='not-contains')return !a.toLocaleLowerCase().includes(b.toLocaleLowerCase());
  const left=Number(a),right=Number(b);
  if(!Number.isFinite(left)||!Number.isFinite(right))return false;
  return s.operator==='greater-than'?left>right:left<right;
 };
 async function advance(chat){
  if(busy.has(chat.id))return;busy.add(chat.id);
  try{
   while(chat.run&&!chat.run.asking){
    const run=chat.run,s=run.steps[run.i];
    // What came in meanwhile is answered together, by a new run.
    if(!s){chat.run=null;if(run.more)start(chat,run.more.join('\n').slice(0,4000),false);continue}
    if(s.type==='condition'){
     const branch=conditionMatches(chat,s)?s.yes:s.no;
     run.steps.splice(run.i,1,...structuredClone(branch));
     continue;
    }
    if(s.type==='say'){if(!await say(chat,s.text))break}
    else if(s.type==='ask'){if(await say(chat,question(s))){run.asking=now();run.tries=0}break}
    else if(s.type==='wait'){run.until??=now()+s.minutes*60000;if(now()<run.until)break;delete run.until}
    else if(s.type==='person'){hand(chat,'Asked for a person.');break}
    else{
     let answer=null;
     try{
      const r=await fetcher(s.url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),headers:{'content-type':'application/json'},body:JSON.stringify({from:chat.id,name:chat.name,message:run.text??[...chat.messages].reverse().find(m=>!m.me)?.text??'',answers:chat.details,automation:run.name})});
      if(r.ok)answer=[await r.json().catch(()=>({}))].flat()[0]??{};
     }catch{}
     if(chat.run!==run)break;
     if(!answer){hand(chat,'n8n did not answer.');break}
     const text=answer.reply??answer.output;
     if(typeof text==='string'&&text.trim()&&!await say(chat,text.trim().slice(0,3000)))break;
    }
    run.i++;
   }
  }finally{busy.delete(chat.id);save()}
 }
 async function answered(chat,text){
  // Not asking while it replies, so a second quick answer is not taken twice.
  const run=chat.run,asked=run.asking,s=run.steps[run.i];delete run.asking;delete run.text;
  const plain=text.trim().toLowerCase();
  const pick=s.options.length?s.options[Number(plain.replace(/\D+$/,''))-1]??s.options.find(o=>o.label.toLowerCase()===plain)??s.options.find(o=>said(text,o.label)):null;
  if(s.options.length&&!pick){
   if(++run.tries>2)return hand(chat,'Did not choose an answer.');
   if(await say(chat,'Please reply with a number from 1 to '+s.options.length+'.'))run.asking=asked;
   return;
  }
  if(s.save)chat.details[s.save]=(pick?.label??text).slice(0,300);
  if(pick?.reply&&!await say(chat,pick.reply))return;
  if(chat.run!==run)return;
  if(pick?.then==='person')return hand(chat,'Asked for a person.');
  if(pick?.then==='stop'){chat.run=null;return}
  run.i++;await advance(chat);
 }
 function start(chat,text,fresh){
  const on=data.flows.filter(f=>f.on),of=kind=>on.filter(f=>f.trigger.kind===kind);
  const flow=of('words').find(f=>f.trigger.words.some(w=>said(text,w)))??of('away').find(f=>isAway(f.trigger,now())&&!(chat.ran[f.id]>now()-12*HOUR))??(fresh?of('new')[0]:null)??of('any').find(f=>!(chat.ran[f.id]>now()-DAY))??of('every')[0];
  if(!flow)return;
  chat.ran[flow.id]=now();chat.run={flow:flow.id,name:flow.name,steps:structuredClone(flow.steps),i:0,text};
 }
 // live is false for messages from before this moment: those are never answered. fresh ones, written while
 // the app was closed, still count as unread and can still say stop; the first sync is only shown.
 async function receive(entry,live,fresh=live){
  if(!entry)return;
  if(entry.lid&&/^\d+$/.test(entry.chat)){
   data.phones[entry.lid]=entry.chat;
   const hidden=data.chats[entry.lid];
   if(hidden&&!data.chats[entry.chat]){data.chats[entry.chat]={...hidden,id:entry.chat};delete data.chats[entry.lid]}
  }
  // The copy WhatsApp returns of what this app is sending.
  if(entry.me&&leaving.get(entry.chat)?.has(entry.text))return;
  const known=Object.hasOwn(data.chats,entry.chat)&&data.chats[entry.chat].messages.length>0,chat=open(entry.chat);
  if(entry.name)chat.name=entry.name;
  if(!add(chat,{id:entry.id,me:entry.me,text:entry.text,at:entry.at,...(entry.media&&{media:entry.media})}))return;
  if(fresh&&!entry.me){chat.lastInboundAt=entry.at;chat.lastInboundId=entry.id;}
  save();
  if(!fresh)return;
  live&&=entry.at>=now()-300000;
  if(entry.me){chat.run=null;chat.needs='';chat.unread=0;chat.pausedUntil=Math.max(chat.pausedUntil??0,entry.at+12*HOUR);return}
  chat.unread++;
  if(stopWords.test(entry.text)){
   const had=chat.run||chat.autoAt.length;chat.run=null;chat.stopped=true;
   if(had&&data.auto&&live)await post(chat,'You will not get automatic messages here any more. Send START to turn them on again.',true);
   return;
  }
  if(chat.stopped&&startWords.test(entry.text)){chat.stopped=false;return}
  if(!live||!data.auto||chat.stopped||chat.pausedUntil>now())return;
  // An unanswered question is dropped after a day.
  if(chat.run?.asking<now()-DAY)chat.run=null;
  if(chat.run?.asking){
   return void await answered(chat,entry.text);
  }
  if(chat.run){
   // After a question, a second quick message is the same answer, not a new one.
   if(chat.run.tries===undefined&&data.flows.some(f=>f.on&&f.trigger.kind==='every'))(chat.run.more??=[]).push(entry.text);
   return;
  }
  start(chat,entry.text,!known);await advance(chat);
 }
 // Continues after waits, also those that ended while the app was closed.
 const tick=async()=>{
  if(!data.auto)return;
  const chats=Object.values(data.chats);
  await Promise.all(chats.filter(c=>c.run?.until&&c.run.until<=now()).map(advance));
  for(const chat of chats){
   if(chat.run||chat.stopped||chat.pausedUntil>now()||!chat.lastInboundAt)continue;
   const due=data.flows.filter(f=>f.on&&f.trigger.kind==='inactive'&&now()-chat.lastInboundAt>=f.trigger.minutes*60000&&chat.inactiveRan?.[f.id]!==chat.lastInboundId);
   if(!due.length)continue;
   chat.inactiveRan??={};for(const flow of due)chat.inactiveRan[flow.id]=chat.lastInboundId;
   const flow=due[0];chat.ran[flow.id]=now();chat.run={flow:flow.id,name:flow.name,steps:structuredClone(flow.steps),i:0,text:chat.messages.filter(m=>!m.me).at(-1)?.text??''};
   save();await advance(chat);
  }
 };
 function learn(contacts){
  for(const c of contacts??[]){
   const lid=[c?.lid,c?.id].find(x=>/@lid$/.test(x??'')),phone=digits(c?.phoneNumber)||digits(c?.id);
   if(lid&&phone)data.phones[lid]=phone;
   const id=phone||lid&&phoneOf(lid);if(id&&c.name)data.names[id]=String(c.name).slice(0,80);
   if(id&&c.notify&&data.chats[id]&&!data.chats[id].name)data.chats[id].name=String(c.notify).slice(0,80);
  }
  save();
 }
 const wrote=id=>Boolean(data.chats[id]?.messages.some(m=>!m.me&&m.at>now()-DAY));
 const summary=c=>({id:c.id,name:nameOf(c),at:c.at,unread:c.unread,last:c.messages.at(-1)?.text.slice(0,120)??'',me:c.messages.at(-1)?.me??false,needs:c.needs||'',stopped:Boolean(c.stopped),paused:c.pausedUntil>now(),running:c.run?.name??'',details:c.details,tags:c.tags??[]});
 const tagSummary=()=>[...new Set(Object.values(data.chats).flatMap(c=>c.tags??[]))].sort((a,b)=>a.localeCompare(b)).map(name=>({name,count:Object.values(data.chats).filter(c=>(c.tags??[]).includes(name)).length}));
 const view=()=>({auto:data.auto,flows:data.flows,replies:data.replies,tags:tagSummary(),chats:Object.values(data.chats).sort((a,b)=>b.at-a.at).map(summary)});
 // The keys that open a file stay here.
 const whole=c=>({...summary(c),messages:c.messages.map(({media,...m})=>media?{...m,media:{kind:media.kind,mime:media.mime,name:media.name}}:m)});
 const flowOf=id=>data.flows.find(f=>f.id===id)??fail('This automation no longer exists.',404);
 const actions={
  view:()=>view(),
  chat({id}){const c=chatOf(id);if(c.unread){c.unread=0;save()}return {chat:whole(c)}},
  contacts:()=>({contacts:Object.entries(data.names).map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name)).slice(0,2000)}),
  tags:()=>({tags:tagSummary()}),
  'set-tags'({id,tags}){
   const c=chatOf(id);
   if(!Array.isArray(tags)||tags.length>20)fail('A contact can have up to 20 tags.');
   const clean=[...new Set(tags.map(t=>words(t,30,'A tag').trim().replace(/\s+/g,' ')))];
   if(clean.some(t=>!/[^\s]/u.test(t)))fail('A tag cannot be empty.');
   const known=new Set(tagSummary().map(t=>t.name));let total=known.size;
   for(const tag of clean)if(!known.has(tag)){if(total>=100)fail('Up to 100 different tags can be used.');known.add(tag);total++}
   c.tags=clean;flush();return {chat:whole(c),...view()};
  },
  async media({id,message}){
   const media=chatOf(id).messages.find(m=>m.id===message)?.media;if(!media)fail('This file is no longer here.',404);
   if(media.size>MAX)fail('This file is larger than 16 MB. Open it on your phone.');
   let bytes;try{bytes=await download(media)}catch{fail('WhatsApp no longer has this file. Open it on your phone.',404)}
   return {mime:media.mime,name:media.name,data:bytes.toString('base64')};
  },
  'save-reply'({text}){
   text=words(text,2000,'The reply');
   if(!data.replies.some(r=>r.text===text)){if(data.replies.length>=30)fail('Up to 30 replies can be saved. Remove one first.');data.replies.push({id:randomUUID(),text})}
   flush();return view();
  },
  'delete-reply'({id}){data.replies=data.replies.filter(r=>r.id!==id);flush();return view()},
  async send({id,text,key,file}){
   const to=String(id??'').trim().replace(/^\+/,'').replace(/(?<=\d)[ ()-]+(?=\d)/g,'');
   if(!/^([1-9]\d{6,14}|\d{5,20}@lid)$/.test(to))fail('Enter the number with its country code, such as 91 98765 43210.');
   file=file?fileOf(file):undefined;text=file&&!String(text??'').trim()?'':words(text,3000,'The message');
   const had=Object.hasOwn(data.chats,to),c=open(to),r=await post(c,text,false,key,file);
   if(r.state!=='accepted'){if(!had)delete data.chats[to];fail(r.detail,409)}
   // Answering by hand takes the chat over from the automation.
   c.run=null;c.needs='';c.unread=0;c.pausedUntil=now()+12*HOUR;save();return {chat:whole(c)};
  },
  resume({id}){const c=chatOf(id);c.pausedUntil=0;c.needs='';save();return {chat:whole(c)}},
  pause({id}){const c=chatOf(id);c.run=null;c.pausedUntil=now()+12*HOUR;save();return {chat:whole(c)}},
  auto({on}){if(typeof on!=='boolean')fail('Invalid setting.');data.auto=on;if(!on)for(const c of Object.values(data.chats))c.run=null;flush();return view()},
  'save-flow'({id,flow}){
   const clean=validateFlow(flow);
   if(id)Object.assign(flowOf(id),clean);
   else{if(data.flows.length>=30)fail('Up to 30 automations can be kept.');id=randomUUID();data.flows.push({id,on:false,...clean})}
   flush();return {id,...view()};
  },
  'switch-flow'({id,on}){if(typeof on!=='boolean')fail('Invalid setting.');flowOf(id).on=on;if(!on)for(const c of Object.values(data.chats))if(c.run?.flow===id)c.run=null;flush();return view()},
  'delete-flow'({id}){flowOf(id);data.flows=data.flows.filter(f=>f.id!==id);for(const c of Object.values(data.chats))if(c.run?.flow===id)c.run=null;flush();return view()},
  try:({flow,messages})=>tryFlow(flow,messages)
 };
 return {receive,learn,tick,wrote,phoneOf,view,flush,
  // Unlinking forgets the conversations; the automations stay.
  forget(){Object.assign(data,{auto:false,chats:{},names:{},phones:{}});flush()},
  async handle(body){if(!Object.hasOwn(actions,body?.action))fail('Unknown action.');return actions[body.action](body)}};
}

// The same engine with nothing connected: shows what an automation would answer. Waits pass at once.
export async function tryFlow(flow,messages){
 const clean=validateFlow(flow),lines=[];if(clean.trigger.kind==='away')clean.trigger={kind:'any'};let clock=Date.now(),n=0;
 if(!Array.isArray(messages)||messages.length>30||messages.some(m=>typeof m!=='string'||m.length>1000))fail('Too much text to try.');
 const box=createInbox({read:()=>({auto:true,flows:[{id:'try',on:true,...clean}]}),now:()=>clock,pause:async()=>{},
  fetcher:async()=>Response.json({reply:'(n8n answers here)'}),
  send:async({text})=>{lines.push({me:true,text});return {body:{state:'accepted',messageId:'m'+n++}}}});
 let state;
 for(const text of messages){
  lines.push({me:false,text});clock+=1000;
  await box.receive({chat:'10000000000',id:'i'+n++,me:false,text,at:clock,name:'Asha'},true);
  for(let i=0;i<20;i++){clock+=1441*60000;await box.tick();clock-=1441*60000}
  state=box.view().chats[0];
 }
 box.flush();
 return {lines,waiting:Boolean(state?.running),note:state?.needs??''};
}
