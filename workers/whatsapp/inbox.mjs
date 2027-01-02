// Chats, customer tags, conditional automations, and multi-stage inactivity follow-ups.
// No Baileys import: messages come in through receive(), and leave through send().
// Automation answers only people who wrote first, in one-to-one chats, and stops when they say stop,
// when the user answers by hand, or when it would keep talking to another machine.
import {createHash,randomUUID} from 'node:crypto';
import {evaluateCondition,isBlockedPrivateHost,normalizeConditionStep} from './conditions.mjs';

const HOUR=3600000,DAY=24*HOUR,KEEP=100,CHATS=300;
const TAG_COLORS=new Set(['teal','blue','amber','rose','purple','slate','green']);
const fail=(message,code=400)=>{throw Object.assign(Error(message),{code})};
const stopWords=/^\W*(stop|unsubscribe|opt ?out)\W*$/i,startWords=/^\W*(start|resume)\W*$/i;
const followupKey=idempotencyKey=>'inact-'+createHash('sha256').update(String(idempotencyKey||'')).digest('hex').slice(0,24);

const words=(v,max,what)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max)fail(what+' needs 1 to '+max+' characters.');return v.trim()};
const cleanTagName=v=>words(v,30,'A tag').replace(/\s+/g,' ');
const cleanTagList=(raw,maxCount=10,label='Tag filter')=>{
 if(raw===undefined||raw===null)return [];
 if(!Array.isArray(raw)||raw.length>maxCount)fail(label+' can have up to '+maxCount+' tags.');
 const seen=new Set(),out=[];
 for(const item of raw){
  const t=cleanTagName(item),k=t.toLowerCase();
  if(!seen.has(k)){seen.add(k);out.push(t)}
 }
 return out;
};
export function matchesTagFilter(chat,trigger){
 const tags=new Set((Array.isArray(chat?.tags)?chat.tags:[]).map(t=>String(t).trim().toLowerCase()));
 const req=Array.isArray(trigger?.requireTags)?trigger.requireTags:[];
 const exc=Array.isArray(trigger?.excludeTags)?trigger.excludeTags:[];
 if(req.some(t=>!tags.has(String(t).trim().toLowerCase())))return false;
 if(exc.some(t=>tags.has(String(t).trim().toLowerCase())))return false;
 return true;
}
export function webhookAddress(value){
 let u=null;try{u=new URL(value)}catch{}
 if(!u||u.username||u.password||!(u.protocol==='https:'||(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname))))fail('Enter the webhook address from n8n. It starts with https://, or http://localhost on this computer.');
 if(u.protocol==='https:'&&isBlockedPrivateHost(u.hostname))fail('External webhook addresses cannot target private or local network IPs.');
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
 person:()=>({}),
 tag:s=>{
  const mode=s.mode??'add';
  if(!['add','remove'].includes(mode))fail('Choose whether to add or remove the tag.');
  return {mode,tag:cleanTagName(s.tag)};
 }
};
function cleanSteps(list,depth=0,budget={count:0}){
 if(!Array.isArray(list)||list.length>20)fail('Each automation path can have up to 20 steps.');
 return list.map(s=>{
  if(!s||typeof s!=='object')fail('Unknown step.');
  budget.count++;if(budget.count>60)fail('An automation can contain up to 60 steps, including branches.');
  if(s.type==='condition')return normalizeConditionStep(s,cleanSteps,depth,budget,fail,words);
  if(!Object.hasOwn(steps,s.type))fail('Unknown step.');
  return {type:s.type,...steps[s.type](s)};
 });
}
function cleanTemplate(tpl){
 if(!tpl)return undefined;
 if(typeof tpl!=='object')fail('Invalid template configuration.');
 const name=String(tpl.name||'').trim();
 if(!/^[a-z0-9_]{1,512}$/.test(name))fail('Template name must use lowercase letters, numbers, and underscores.');
 const languageCode=String(tpl.languageCode||'en_US').trim()||'en_US';
 const category=['utility','authentication','marketing'].includes(tpl.category)?tpl.category:'utility';
 return {name,languageCode,category};
}
export function validateFlow(f){
 const kind=f?.trigger?.kind;
 if(!['words','new','any','every','away','inactive','tag'].includes(kind))fail('Choose what starts the automation.');
 const {from,to,days}=f.trigger,clock=/^([01]\d|2[0-3]):[0-5]\d$/;
 if(kind==='away'&&(!clock.test(from)||!clock.test(to)||from>=to||!Array.isArray(days)||days.some(d=>!Number.isInteger(d)||d<0||d>6)))fail('Enter opening hours, with the closing time after the opening time.');
 const list=kind==='words'?[...new Set((Array.isArray(f.trigger.words)?f.trigger.words:[]).map(w=>String(w).trim().toLowerCase()).filter(Boolean))]:[];
 if(kind==='words'&&(!list.length||list.length>20||list.some(w=>w.length>60)))fail('Enter 1 to 20 words that start it.');

 const requireTags=cleanTagList(f.trigger.requireTags,10,'Required tags');
 const excludeTags=cleanTagList(f.trigger.excludeTags,10,'Excluded tags');

 let triggerTags=[];
 if(kind==='tag'){
  const rawTags=Array.isArray(f.trigger.tags)?f.trigger.tags:(f.trigger.tag?[f.trigger.tag]:[]);
  triggerTags=cleanTagList(rawTags,10,'Trigger tags');
  if(!triggerTags.length)fail('Choose at least one tag to start this automation.');
 }

 let minutes,stages;
 if(kind==='inactive'){
  if(Array.isArray(f.trigger.stages)&&f.trigger.stages.length){
   if(f.trigger.stages.length>5)fail('An inactivity follow-up can have up to 5 stages.');
   let prev=0;
   stages=f.trigger.stages.map(st=>{
    const m=Number(st?.minutes);
    if(!Number.isInteger(m)||m<5||m>10080)fail('An inactivity follow-up must wait 5 minutes to 7 days.');
    if(m<=prev)fail('Follow-up stage delays must be strictly increasing.');
    prev=m;
    const out={minutes:m};
    if(typeof st?.text==='string'&&st.text.trim())out.text=words(st.text,2000,'The follow-up message');
    if(Array.isArray(st?.steps)&&st.steps.length)out.steps=cleanSteps(st.steps);
    if(st?.template)out.template=cleanTemplate(st.template);
    return out;
   });
   minutes=stages[0].minutes;
  }else{
   minutes=Number(f.trigger.minutes);
   if(!Number.isInteger(minutes)||minutes<5||minutes>10080)fail('An inactivity follow-up must wait 5 minutes to 7 days.');
  }
 }

 const allStagesSelfContained=kind==='inactive'&&Array.isArray(stages)&&stages.length>0&&stages.every(st=>Boolean(st.text||st.steps?.length||st.template));
 const rawSteps=Array.isArray(f.steps)?f.steps:[];
 if(!allStagesSelfContained&&(!rawSteps.length||rawSteps.length>20))fail('An automation needs 1 to 20 steps.');
 if(rawSteps.length>20)fail('An automation needs 1 to 20 steps.');

 const trigger={
  kind,
  ...(list.length&&{words:list}),
  ...(kind==='away'&&{from,to,days:[...new Set(days)].sort()}),
  ...(kind==='inactive'&&{minutes,...(stages&&{stages})}),
  ...(kind==='tag'&&{tags:triggerTags}),
  ...(requireTags.length&&{requireTags}),
  ...(excludeTags.length&&{excludeTags})
 };
 return {name:words(f.name,60,'The name'),trigger,steps:cleanSteps(rawSteps)};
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

function stagesOf(flow){
 if(Array.isArray(flow?.trigger?.stages)&&flow.trigger.stages.length)return flow.trigger.stages;
 return [{minutes:Number(flow?.trigger?.minutes||60)}];
}

function createMemoryFollowupsStore(data,now){
 if(!Array.isArray(data.followups))data.followups=[];
 return {
  schedule({chatId,flowId,flowName,triggerMessageId,baseAt=now(),stages=[],maxRetries=2}){
   const created=[];
   stages.forEach((stage,stageIndex)=>{
    const delayMinutes=Number(stage.minutes);
    if(!Number.isFinite(delayMinutes)||delayMinutes<1)return;
    const idempotencyKey=`inact:local:${chatId}:${flowId}:${triggerMessageId}:${stageIndex}`;
    if(data.followups.some(j=>j.idempotencyKey===idempotencyKey))return;
    const job={
     id:'fu_'+randomUUID().replace(/-/g,'').slice(0,16),
     chatId:String(chatId),flowId:String(flowId),flowName:String(flowName||'').slice(0,120),
     stageIndex,totalStages:stages.length,delayMinutes,triggerMessageId:String(triggerMessageId),
     idempotencyKey,status:'scheduled',scheduledAt:Number(baseAt)+delayMinutes*60000,
     executedAt:null,cancelReason:'',errorDetail:'',retryCount:0,maxRetries,nextRetryAt:null,
     messageId:'',creditsCharged:0,createdAt:now(),updatedAt:now()
    };
    data.followups.push(job);created.push(job);
   });
   if(data.followups.length>500)data.followups.splice(0,data.followups.length-500);
   return created;
  },
  cancel({chatId='',flowId='',id='',reason='Cancelled'}={}){
   let n=0;const ts=now();
   for(const j of data.followups){
    if(j.status!=='scheduled'&&j.status!=='processing'&&!(j.status==='failed'&&j.nextRetryAt!==null))continue;
    if(chatId&&j.chatId!==String(chatId))continue;
    if(flowId&&j.flowId!==String(flowId))continue;
    if(id&&j.id!==String(id))continue;
    j.status='cancelled';j.cancelReason=String(reason||'Cancelled').slice(0,200);j.nextRetryAt=null;j.updatedAt=ts;n++;
   }
   return n;
  },
  claimDue(nowTs=now(),limit=25){
   const due=data.followups
    .filter(j=>(j.status==='scheduled'&&j.scheduledAt<=nowTs)||(j.status==='failed'&&j.retryCount<j.maxRetries&&j.nextRetryAt!==null&&j.nextRetryAt<=nowTs))
    .sort((a,b)=>a.scheduledAt-b.scheduledAt||a.stageIndex-b.stageIndex)
    .slice(0,limit);
   for(const j of due){j.status='processing';j.updatedAt=nowTs}
   return due.map(j=>({...j}));
  },
  complete(id,{status,messageId='',creditsCharged=0,errorDetail='',retryCount,nextRetryAt=null,cancelReason=''}={}){
   const j=data.followups.find(x=>x.id===String(id));if(!j)return false;
   j.status=status;if(status==='sent')j.executedAt=now();
   if(messageId)j.messageId=messageId;if(creditsCharged>0)j.creditsCharged=creditsCharged;
   j.errorDetail=String(errorDetail||'').slice(0,300);
   if(retryCount!==undefined)j.retryCount=retryCount;
   j.nextRetryAt=nextRetryAt;
   if(cancelReason)j.cancelReason=String(cancelReason).slice(0,200);
   j.updatedAt=now();return true;
  },
  list({status='all',chatId='',flowId='',limit=60}={}){
   return data.followups
    .filter(j=>(status==='all'||j.status===status)&&(!chatId||j.chatId===String(chatId))&&(!flowId||j.flowId===String(flowId)))
    .sort((a,b)=>b.scheduledAt-a.scheduledAt||b.updatedAt-a.updatedAt)
    .slice(0,limit);
  },
  stats(){
   const out={scheduled:0,processing:0,sent:0,failed:0,cancelled:0};
   for(const j of data.followups)if(Object.hasOwn(out,j.status))out[j.status]++;
   return out;
  }
 };
}

export function createInbox({
 read=()=>null,write=()=>{},send,download=async()=>fail('Not available here.'),
 fetcher=fetch,now=Date.now,pause=ms=>new Promise(done=>setTimeout(done,ms)),
 provider='baileys',onMessage=null,onAutomationEvent=null,
 onTagCatalogChange=null,onChatTagsChange=null,followupsStore=null
}){
 const data={auto:false,flows:[],replies:[],chats:{},names:{},phones:{},executions:[],tagCatalog:[],followups:[],...read()};
 if(!Array.isArray(data.executions))data.executions=[];
 if(!Array.isArray(data.tagCatalog))data.tagCatalog=[];
 if(!Array.isArray(data.followups))data.followups=[];
 for(const c of Object.values(data.chats)){
  c.tags=Array.isArray(c.tags)?[...new Set(c.tags.filter(t=>typeof t==='string').map(t=>t.trim().replace(/\s+/g,' ')).filter(Boolean))].slice(0,20):[];
  // A conversation cut off in the middle of a reply by a closed app cannot go on; waits, asks and scheduled retries persist.
  if(c.run&&!c.run.asking&&!c.run.until&&!c.run.retryAt)c.run=null;
 }
 const fuStore=followupsStore??createMemoryFollowupsStore(data,now);
 const busy=new Set(),leaving=new Map();let timer=null,tickBusy=false;
 const flush=()=>{clearTimeout(timer);timer=null;write(data)};
 // Bursts, such as the first sync, become one write.
 const save=()=>{timer??=setTimeout(flush,1000)};
 const phoneOf=lid=>data.phones[lid]??'';
 const chatOf=id=>Object.hasOwn(data.chats,id)?data.chats[id]:fail('This chat is no longer here.',404);
 const nameOf=chat=>data.names[chat.id]||chat.name||(/^\d+$/.test(chat.id)?'+'+chat.id:'Unknown number');

 function pushTrace(run,entry){
  if(!run)return;
  if(!Array.isArray(run.trace))run.trace=[];
  run.trace.push({at:now(),...entry});
  if(run.trace.length>40)run.trace.splice(0,run.trace.length-40);
 }
 function trackExecution(run,chat,status,detail=''){
  if(!run?.execId)return;
  const ts=now();
  const entry={
   id:run.execId,flowId:run.flow,flowName:run.name,chatId:chat.id,triggerKind:run.triggerKind||'',
   status,detail:String(detail||'').slice(0,300),
   messagesSent:Number(run.messagesSent||0),creditsUsed:Number(run.creditsUsed||0),
   retryCount:Number(run.retryCount||0),stepIndex:Number(run.i||0),
   trace:Array.isArray(run.trace)?run.trace.slice(-40):[],
   startedAt:run.startedAt||ts,finishedAt:status==='running'?null:ts
  };
  const idx=data.executions.findIndex(e=>e.id===entry.id);
  if(idx>=0)data.executions[idx]=entry;else data.executions.unshift(entry);
  if(data.executions.length>150)data.executions.splice(150);
  try{onAutomationEvent?.(entry)}catch{}
 }
 function open(id){
  if(!Object.hasOwn(data.chats,id)){
   data.chats[id]={id,name:'',messages:[],unread:0,at:now(),details:{},ran:{},autoAt:[],tags:[]};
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
 function cancelFollowups({chatId='',flowId='',id='',reason='Cancelled'}={}){
  const changed=fuStore.cancel({chatId,flowId,id,reason});
  if(changed>0&&!followupsStore)save();
  return changed;
 }
 function completeJobIfBound(run,status,detail=''){
  if(!run?.followupJobId)return;
  fuStore.complete(run.followupJobId,{status,messageId:run.lastMessageId||'',creditsCharged:Number(run.creditsUsed||0),errorDetail:status==='failed'?detail:'',cancelReason:status==='cancelled'?detail:''});
  run.followupJobId=null;
 }
 const hand=(chat,why,execStatus='handoff')=>{
  const prev=chat.run;chat.run=null;chat.needs=why;chat.pausedUntil=now()+12*HOUR;
  cancelFollowups({chatId:chat.id,reason:why||'Handed off to human'});
  if(prev){
   pushTrace(prev,{kind:execStatus,detail:why});
   completeJobIfBound(prev,execStatus==='failed'?'failed':'cancelled',why);
   trackExecution(prev,chat,execStatus,why);
  }
  save();
 };

 function ensureCatalogEntry(name,color='teal',description=''){
  const k=name.toLowerCase();
  let existing=data.tagCatalog.find(t=>t.name.toLowerCase()===k);
  if(!existing){
   if(data.tagCatalog.length>=100)fail('Up to 100 different tags can be used.');
   existing={id:'tag_'+randomUUID().replace(/-/g,'').slice(0,12),name,color:TAG_COLORS.has(color)?color:'teal',description:String(description||'').trim().slice(0,120)};
   data.tagCatalog.push(existing);
  }
  return existing;
 }
 function applyChatTags(chat,tags,{triggerFlows=false,sync=true}={}){
  if(!Array.isArray(tags)||tags.length>20)fail('A contact can have up to 20 tags.');
  const seen=new Set(),clean=[];
  for(const raw of tags){
   const t=cleanTagName(raw),k=t.toLowerCase();
   if(!seen.has(k)){seen.add(k);clean.push(t)}
  }
  const existingNames=new Set(tagSummary().map(t=>t.name.toLowerCase()));
  for(const t of data.tagCatalog)existingNames.add(t.name.toLowerCase());
  let total=existingNames.size;
  for(const tag of clean){
   const k=tag.toLowerCase();
   if(!existingNames.has(k)){
    if(total>=100)fail('Up to 100 different tags can be used.');
    existingNames.add(k);total++;
   }
  }
  const beforeLower=new Set((chat.tags||[]).map(t=>t.toLowerCase()));
  const added=clean.filter(t=>!beforeLower.has(t.toLowerCase()));
  chat.tags=clean;
  if(sync){
   try{onChatTagsChange?.({chatId:chat.id,tags:clean,added})}catch{}
  }
  if(triggerFlows&&added.length&&data.auto&&!chat.stopped&&!(chat.pausedUntil>now())&&!chat.run){
   const addedLower=new Set(added.map(t=>t.toLowerCase()));
   const flow=data.flows.find(f=>f.on&&f.trigger.kind==='tag'&&(f.trigger.tags||[]).some(t=>addedLower.has(t.toLowerCase()))&&matchesTagFilter(chat,f.trigger));
   if(flow){
    const ts=now();
    chat.ran[flow.id]=ts;
    chat.run={execId:randomUUID(),flow:flow.id,name:flow.name,triggerKind:'tag',startedAt:ts,messagesSent:0,creditsUsed:0,sendSeq:0,retryCount:0,stepRetry:0,trace:[],steps:structuredClone(flow.steps),i:0,text:chat.messages.filter(m=>!m.me).at(-1)?.text??''};
    pushTrace(chat.run,{kind:'trigger',trigger:'tag',tags:added});
    trackExecution(chat.run,chat,'running');
    return {tags:clean,added,pendingRun:advance(chat)};
   }
  }
  return {tags:clean,added,pendingRun:null};
 }

 // One message out. The chat shows it only when the provider took it.
 async function post(chat,text,auto,key=randomUUID(),file,template){
  const shown=template?('[Template: '+template.name+']'+(text?' '+text:'')):file?('['+({image:'Photo',video:'Video'}[file.kind]??'Document')+'] '+(text||(file.kind==='document'?file.name:''))).trim():text;
  const out=leaving.get(chat.id)??new Set();leaving.set(chat.id,out);out.add(shown);
  try{
   const {body}=await send({to:chat.id,text,key,auto:Boolean(auto),...(file&&{file}),...(template&&{template})});
   if(body.state==='accepted'&&!body.duplicate){
    const media=file&&(mediaOf(body.message)||(body.media?{kind:body.media.kind||file.kind,mediaId:body.media.mediaId,mime:body.media.mime||file.mime,name:body.media.name||file.name,size:Number(body.media.size||file.bytes?.length||0)}:null));
    add(chat,{id:body.messageId,me:true,text:shown,at:now(),status:'sent',...(auto&&{auto:true}),...(media&&{media})});
    try{onMessage?.({direction:'out',chatId:chat.id,messageId:body.messageId,at:now(),auto:Boolean(auto),hasMedia:Boolean(file),mediaKind:file?.kind||'',creditsCharged:Number(body.creditsCharged||0)})}catch{}
    save();
   }
   return body;
  }finally{out.delete(shown)}
 }
 const renderVars=(chat,text)=>String(text||'').replace(/\{([\p{L}\p{N} _-]{1,30})\}/gu,(all,k)=>k==='name'?(chat.name||'there'):chat.details[k]??all);
 async function say(chat,text){
  chat.autoAt=chat.autoAt.filter(at=>at>now()-600000);
  // Two machines answering each other would never stop.
  if(chat.autoAt.length>=12){hand(chat,'Automation stopped: too many replies in ten minutes.','stopped');return false}
  chat.autoAt.push(now());
  const run=chat.run;
  await pause(900);
  // Only this conversation's own run may speak: the user may have answered meanwhile.
  if(run&&chat.run!==run)return false;
  const seq=run?(run.sendSeq||0):0;
  const retryNum=run?(run.stepRetry||0):0;
  const key=run
   ? (run.keyPrefix&&seq===0&&retryNum===0?run.keyPrefix:'auto-'+String(run.execId).replace(/-/g,'').slice(0,16)+'-s'+seq+(retryNum?'-r'+retryNum:''))
   : randomUUID();
  const result=await post(chat,renderVars(chat,text),true,key);
  if(result.state==='accepted'){
   if(run){
    run.sendSeq=seq+1;run.stepRetry=0;delete run.retryAt;
    run.messagesSent=(run.messagesSent||0)+1;
    run.creditsUsed=(run.creditsUsed||0)+Number(result.creditsCharged||0);
    run.lastMessageId=result.messageId||run.lastMessageId||'';
    pushTrace(run,{kind:'say',status:'sent',messageId:result.messageId||'',credits:Number(result.creditsCharged||0)});
    if(run.followupJobId){
     fuStore.complete(run.followupJobId,{status:'sent',messageId:result.messageId||'',creditsCharged:Number(run.creditsUsed||0)});
     run.followupJobId=null;
    }
    trackExecution(run,chat,'running');
   }
   return !run||chat.run===run;
  }
  if(result.state==='blocked'&&result.retryable===true&&run&&retryNum<2){
   run.stepRetry=retryNum+1;
   run.retryCount=(run.retryCount||0)+1;
   run.retryAt=now()+run.stepRetry*30000;
   pushTrace(run,{kind:'retry',step:'say',attempt:run.stepRetry,detail:String(result.detail||'').slice(0,180)});
   trackExecution(run,chat,'running','Retry scheduled: '+String(result.detail||'').slice(0,160));
   flush();
   return 'retry';
  }
  if(run)pushTrace(run,{kind:'error',step:'say',state:result.state,detail:String(result.detail||'').slice(0,180)});
  hand(chat,'An automatic reply was not sent. '+result.detail,'failed');return false;
 }
 const question=s=>s.text+(s.options.length?'\n\n'+s.options.map((o,i)=>(i+1)+'. '+o.label).join('\n'):'');
 async function callWebhookWithRetry(run,chat,s){
  const payload=JSON.stringify({from:chat.id,name:chat.name,...(chat.tags?.length&&{tags:chat.tags}),message:run.text??[...chat.messages].reverse().find(m=>!m.me)?.text??'',answers:chat.details,automation:run.name});
  for(let attempt=0;attempt<=2;attempt++){
   try{
    const r=await fetcher(s.url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),headers:{'content-type':'application/json'},body:payload});
    if(r.ok)return [await r.json().catch(()=>({}))].flat()[0]??{};
    if((r.status===429||r.status>=500)&&attempt<2){
     run.retryCount=(run.retryCount||0)+1;
     pushTrace(run,{kind:'retry',step:'webhook',attempt:attempt+1,status:r.status});
     await pause(500*(attempt+1));
     if(chat.run!==run)return null;
     continue;
    }
    pushTrace(run,{kind:'error',step:'webhook',status:r.status});
    return null;
   }catch(err){
    if(attempt<2){
     run.retryCount=(run.retryCount||0)+1;
     pushTrace(run,{kind:'retry',step:'webhook',attempt:attempt+1,detail:String(err?.message||'network error').slice(0,120)});
     await pause(500*(attempt+1));
     if(chat.run!==run)return null;
     continue;
    }
    pushTrace(run,{kind:'error',step:'webhook',detail:String(err?.message||'network error').slice(0,120)});
    return null;
   }
  }
  return null;
 }
 async function advance(chat){
  if(busy.has(chat.id))return;busy.add(chat.id);
  try{
   while(chat.run&&!chat.run.asking){
    const run=chat.run,s=run.steps[run.i];
    // What came in meanwhile is answered together, by a new run.
    if(!s){
     completeJobIfBound(run,'sent');
     pushTrace(run,{kind:'completed'});
     trackExecution(run,chat,'completed');
     chat.run=null;
     if(run.more)start(chat,run.more.join('\n').slice(0,4000),false);
     continue;
    }
    if(s.type==='condition'){
     const msgText=run.text??[...chat.messages].reverse().find(m=>!m.me)?.text??'';
     const res=evaluateCondition(s,{chat,messageText:msgText,now:now()});
     const branch=res.matched?s.yes:s.no;
     pushTrace(run,{kind:'condition',combinator:res.combinator,matched:res.matched,branch:res.matched?'yes':'no',rules:res.ruleResults});
     run.steps.splice(run.i,1,...structuredClone(branch));
     continue;
    }
    if(s.type==='tag'){
     const current=Array.isArray(chat.tags)?chat.tags:[];
     const next=s.mode==='remove'?current.filter(t=>t.toLowerCase()!==s.tag.toLowerCase()):[...current,s.tag];
     try{applyChatTags(chat,next,{triggerFlows:false,sync:true});pushTrace(run,{kind:'tag',mode:s.mode,tag:s.tag})}
     catch(err){pushTrace(run,{kind:'error',step:'tag',detail:err.message})}
     run.i++;continue;
    }
    if(s.type==='say'){const ok=await say(chat,s.text);if(ok!==true)break}
    else if(s.type==='ask'){const ok=await say(chat,question(s));if(ok===true){run.asking=now();run.tries=0}break}
    else if(s.type==='wait'){run.until??=now()+s.minutes*60000;if(now()<run.until)break;delete run.until}
    else if(s.type==='person'){hand(chat,'Asked for a person.','handoff');break}
    else{
     const answer=await callWebhookWithRetry(run,chat,s);
     if(chat.run!==run)break;
     if(!answer){hand(chat,'n8n did not answer.','failed');break}
     pushTrace(run,{kind:'webhook',status:'ok'});
     const text=answer.reply??answer.output;
     if(typeof text==='string'&&text.trim()){const ok=await say(chat,text.trim().slice(0,3000));if(ok!==true)break}
    }
    run.i++;
   }
  }finally{busy.delete(chat.id);save()}
 }
 async function answered(chat,text,selectedOptionId=''){
  // Not asking while it replies, so a second quick answer is not taken twice.
  const run=chat.run,asked=run.asking,s=run.steps[run.i];delete run.asking;delete run.text;
  const plain=text.trim().toLowerCase();
  const pick=s.options.length?(selectedOptionId?s.options.find(o=>o.id&&String(o.id)===String(selectedOptionId)):null)??s.options[Number(plain.replace(/\D+$/,''))-1]??s.options.find(o=>o.label.toLowerCase()===plain)??s.options.find(o=>said(text,o.label)):null;
  if(s.options.length&&!pick){
   if(++run.tries>2)return hand(chat,'Did not choose an answer.','handoff');
   if((await say(chat,'Please reply with a number from 1 to '+s.options.length+'.'))===true)run.asking=asked;
   return;
  }
  if(s.save)chat.details[s.save]=(pick?.label??text).slice(0,300);
  if(pick?.reply&&(await say(chat,pick.reply))!==true)return;
  if(chat.run!==run)return;
  if(pick?.then==='person')return hand(chat,'Asked for a person.','handoff');
  if(pick?.then==='stop'){pushTrace(run,{kind:'stopped',detail:'Ended by option.'});trackExecution(run,chat,'stopped','Ended by option.');chat.run=null;return}
  run.i++;await advance(chat);
 }
 function start(chat,text,fresh){
  const on=data.flows.filter(f=>f.on&&matchesTagFilter(chat,f.trigger)),of=kind=>on.filter(f=>f.trigger.kind===kind);
  const flow=of('words').find(f=>f.trigger.words.some(w=>said(text,w)))??of('away').find(f=>isAway(f.trigger,now())&&!(chat.ran[f.id]>now()-12*HOUR))??(fresh?of('new')[0]:null)??of('any').find(f=>!(chat.ran[f.id]>now()-DAY))??of('every')[0];
  if(!flow)return;
  const ts=now();
  chat.ran[flow.id]=ts;
  chat.run={execId:randomUUID(),flow:flow.id,name:flow.name,triggerKind:flow.trigger.kind,startedAt:ts,messagesSent:0,creditsUsed:0,sendSeq:0,retryCount:0,stepRetry:0,trace:[],steps:structuredClone(flow.steps),i:0,text};
  pushTrace(chat.run,{kind:'trigger',trigger:flow.trigger.kind});
  trackExecution(chat.run,chat,'running');
 }
 function scheduleInactiveForChat(chat,baseAt){
  if(!data.auto||chat.stopped||chat.pausedUntil>now()||!chat.lastInboundId)return;
  const flows=data.flows.filter(f=>f.on&&f.trigger.kind==='inactive'&&matchesTagFilter(chat,f.trigger));
  for(const flow of flows){
   fuStore.schedule({chatId:chat.id,flowId:flow.id,flowName:flow.name,triggerMessageId:chat.lastInboundId,baseAt:baseAt||chat.lastInboundAt||now(),stages:stagesOf(flow)});
  }
 }
 // live is false for messages from before this moment: those are never answered. fresh ones, written while
 // the app was closed, still count as unread and can still say stop; the first sync is only shown.
 async function receive(entry,live,fresh=live){
  if(!entry)return;
  if(entry.selectedOptionId)entry.selectedOptionId=String(entry.selectedOptionId).slice(0,200);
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
  if(fresh&&!entry.me){
   chat.lastInboundAt=entry.at;chat.lastInboundId=entry.id;
   cancelFollowups({chatId:chat.id,reason:'Customer replied'});
  }
  save();
  if(!fresh)return;
  live&&=entry.at>=now()-300000;
  if(entry.me){
   cancelFollowups({chatId:chat.id,reason:'Manual reply from WhatsApp'});
   if(chat.run){pushTrace(chat.run,{kind:'stopped',detail:'Paused by manual reply.'});trackExecution(chat.run,chat,'stopped','Paused by manual reply.')}
   chat.run=null;chat.needs='';chat.unread=0;chat.pausedUntil=Math.max(chat.pausedUntil??0,entry.at+12*HOUR);return;
  }
  try{onMessage?.({direction:'in',chatId:entry.chat,messageId:entry.id,at:entry.at,hasMedia:Boolean(entry.media),mediaKind:entry.media?.kind||''})}catch{}
  chat.unread++;
  if(stopWords.test(entry.text)){
   cancelFollowups({chatId:chat.id,reason:'Contact sent STOP'});
   const had=chat.run||chat.autoAt.length;
   if(chat.run){pushTrace(chat.run,{kind:'stopped',detail:'Contact sent STOP.'});trackExecution(chat.run,chat,'stopped','Contact sent STOP.')}
   chat.run=null;chat.stopped=true;
   if(had&&data.auto&&live)await post(chat,'You will not get automatic messages here any more. Send START to turn them on again.',true);
   return;
  }
  if(chat.stopped&&startWords.test(entry.text)){chat.stopped=false;return}
  if(!live||!data.auto||chat.stopped||chat.pausedUntil>now())return;
  scheduleInactiveForChat(chat,entry.at);
  // An unanswered question is dropped after a day.
  if(chat.run?.asking<now()-DAY)chat.run=null;
  if(chat.run?.asking){
   return void await answered(chat,entry.text,entry.selectedOptionId||'');
  }
  if(chat.run){
   // After a question, a second quick message is the same answer, not a new one.
   if(chat.run.tries===undefined&&data.flows.some(f=>f.on&&f.trigger.kind==='every'))(chat.run.more??=[]).push(entry.text);
   return;
  }
  start(chat,entry.text,!known);await advance(chat);
 }
 async function executeFollowupJob(job){
  const chat=data.chats[job.chatId];
  const flow=data.flows.find(f=>f.id===job.flowId);
  if(!data.auto){fuStore.complete(job.id,{status:'cancelled',cancelReason:'Automation disabled'});return}
  if(!flow||!flow.on){fuStore.complete(job.id,{status:'cancelled',cancelReason:'Workflow disabled or deleted'});return}
  if(!chat){fuStore.complete(job.id,{status:'cancelled',cancelReason:'Chat no longer exists'});return}
  if(chat.stopped){fuStore.complete(job.id,{status:'cancelled',cancelReason:'Contact sent STOP'});return}
  if(chat.pausedUntil>now()){fuStore.complete(job.id,{status:'cancelled',cancelReason:'Automation paused'});return}
  if(chat.lastInboundId!==job.triggerMessageId){fuStore.complete(job.id,{status:'cancelled',cancelReason:'Customer replied'});return}
  if(!matchesTagFilter(chat,flow.trigger)){fuStore.complete(job.id,{status:'cancelled',cancelReason:'Customer tags no longer match'});return}
  if(chat.run){
   // Defer briefly instead of overlapping an active conversation flow.
   fuStore.complete(job.id,{status:'scheduled',nextRetryAt:null,errorDetail:'Deferred while another automation is running.'});
   return;
  }

  const stage=stagesOf(flow)[job.stageIndex]??stagesOf(flow)[0]??{};
  const sendKey=followupKey(job.idempotencyKey);
  const execId=randomUUID();
  const ts=now();

  // Enforce Meta 24-hour customer service window for non-template follow-ups.
  if(provider==='meta_cloud'&&!stage.template&&chat.lastInboundAt&&now()-chat.lastInboundAt>DAY){
   const detail='META_24H_WINDOW_EXPIRED: Use an approved Meta template for follow-ups more than 24 hours after the last customer message.';
   fuStore.complete(job.id,{status:'failed',errorDetail:detail});
   const fakeRun={execId,flow:flow.id,name:flow.name,triggerKind:'inactive',startedAt:ts,messagesSent:0,creditsUsed:0,i:0,trace:[{at:ts,kind:'error',detail}]};
   trackExecution(fakeRun,chat,'failed',detail);
   return;
  }

  // Direct template or direct stage text send.
  if(stage.template||stage.text){
   const result=await post(chat,stage.text?renderVars(chat,stage.text):'',true,sendKey,undefined,stage.template);
   if(result.state==='accepted'){
    const creditsCharged=Number(result.creditsCharged||0);
    fuStore.complete(job.id,{status:'sent',messageId:result.messageId||'',creditsCharged});
    const fakeRun={execId,flow:flow.id,name:flow.name,triggerKind:'inactive',startedAt:ts,messagesSent:1,creditsUsed:creditsCharged,i:1,trace:[{at:now(),kind:'followup',stage:job.stageIndex+1,totalStages:job.totalStages,messageId:result.messageId||'',credits:creditsCharged}]};
    trackExecution(fakeRun,chat,'completed','Follow-up stage '+(job.stageIndex+1)+'/'+job.totalStages+' sent.');
    return;
   }
   const nextRetry=(job.retryCount||0)+1;
   if(result.state==='blocked'&&result.retryable===true&&nextRetry<(job.maxRetries??2)){
    fuStore.complete(job.id,{status:'failed',retryCount:nextRetry,nextRetryAt:now()+nextRetry*60000,errorDetail:result.detail});
    return;
   }
   const detail=String(result.detail||'Follow-up delivery failed.');
   fuStore.complete(job.id,{status:'failed',retryCount:job.retryCount||0,nextRetryAt:null,errorDetail:detail});
   const fakeRun={execId,flow:flow.id,name:flow.name,triggerKind:'inactive',startedAt:ts,messagesSent:0,creditsUsed:0,i:0,trace:[{at:now(),kind:'error',stage:job.stageIndex+1,detail}]};
   trackExecution(fakeRun,chat,'failed',detail);
   return;
  }

  // Step-based stage (or top-level flow.steps).
  const runSteps=Array.isArray(stage.steps)&&stage.steps.length?stage.steps:flow.steps;
  if(!Array.isArray(runSteps)||!runSteps.length){
   fuStore.complete(job.id,{status:'cancelled',cancelReason:'No follow-up steps configured'});
   return;
  }
  chat.ran[flow.id]=ts;
  chat.run={
   execId,flow:flow.id,name:flow.name,triggerKind:'inactive',startedAt:ts,
   messagesSent:0,creditsUsed:0,sendSeq:0,retryCount:0,stepRetry:0,
   followupJobId:job.id,keyPrefix:sendKey,
   trace:[{at:ts,kind:'followup',stage:job.stageIndex+1,totalStages:job.totalStages}],
   steps:structuredClone(runSteps),i:0,
   text:chat.messages.filter(m=>!m.me).at(-1)?.text??''
  };
  trackExecution(chat.run,chat,'running');
  save();await advance(chat);
 }
 // Continues waits, scheduled retries, and due inactivity follow-ups across restarts.
 async function tick(){
  if(!data.auto||tickBusy)return;
  tickBusy=true;
  try{
   const ts=now();
   const chats=Object.values(data.chats);
   const resumable=chats.filter(c=>(c.run?.until&&c.run.until<=ts)||(c.run?.retryAt&&c.run.retryAt<=ts));
   for(const c of resumable){if(c.run?.retryAt&&c.run.retryAt<=ts)delete c.run.retryAt}
   await Promise.all(resumable.map(advance));

   // Ensure eligible chats with an active inbound message have their inactivity jobs persisted (idempotent).
   for(const chat of chats){
    if(!chat.stopped&&!(chat.pausedUntil>ts)&&chat.lastInboundAt&&chat.lastInboundId){
     scheduleInactiveForChat(chat,chat.lastInboundAt);
    }
   }
   const dueJobs=fuStore.claimDue(ts,25);
   for(const job of dueJobs){
    await executeFollowupJob(job);
   }
   if(dueJobs.length&&!followupsStore)save();
  }finally{tickBusy=false}
 }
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
 const catalogSummary=()=>{
  const counts=new Map();
  for(const c of Object.values(data.chats))for(const t of c.tags??[])counts.set(t.toLowerCase(),(counts.get(t.toLowerCase())||0)+1);
  const items=[...data.tagCatalog].map(t=>({...t,count:counts.get(t.name.toLowerCase())||0}));
  const known=new Set(items.map(t=>t.name.toLowerCase()));
  for(const t of tagSummary())if(!known.has(t.name.toLowerCase()))items.push({id:'',name:t.name,color:'teal',description:'',count:t.count});
  return items.sort((a,b)=>a.name.localeCompare(b.name));
 };
 const view=()=>({auto:data.auto,flows:data.flows,replies:data.replies,tags:tagSummary(),tagCatalog:catalogSummary(),chats:Object.values(data.chats).sort((a,b)=>b.at-a.at).map(summary),executions:data.executions.slice(0,50),followupStats:fuStore.stats()});
 // The keys that open a file (mediaKey, mediaId) stay inside the service.
 const whole=c=>({...summary(c),messages:c.messages.map(({media,...m})=>media?{...m,media:{kind:media.kind,mime:media.mime,name:media.name}}:m)});
 const flowOf=id=>data.flows.find(f=>f.id===id)??fail('This automation no longer exists.',404);
 const actions={
  view:()=>view(),
  executions:()=>({executions:data.executions}),
  followups:({status='all',chatId='',flowId='',limit=60}={})=>({followups:fuStore.list({status,chatId,flowId,limit}),stats:fuStore.stats()}),
  'cancel-followup'({id,reason='Cancelled by admin'}){
   if(!id)fail('Follow-up ID is required.');
   const cancelled=cancelFollowups({id,reason});
   flush();return {cancelled,followups:fuStore.list(),stats:fuStore.stats()};
  },
  chat({id}){const c=chatOf(id);if(c.unread){c.unread=0;save()}return {chat:whole(c)}},
  contacts:()=>({contacts:Object.entries(data.names).map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name)).slice(0,2000)}),
  tags:()=>({tags:tagSummary(),tagCatalog:catalogSummary()}),
  async 'set-tags'({id,tags}){
   const c=chatOf(id);
   const res=applyChatTags(c,tags,{triggerFlows:true,sync:true});
   if(res.pendingRun)await res.pendingRun;
   flush();return {chat:whole(c),...view()};
  },
  'create-tag'({name,color='teal',description=''}){
   const clean=cleanTagName(name);
   if(data.tagCatalog.some(t=>t.name.toLowerCase()===clean.toLowerCase()))fail(`Tag "${clean}" already exists.`,409);
   const tag=ensureCatalogEntry(clean,color,description);
   try{onTagCatalogChange?.({action:'create',tag})}catch{}
   flush();return {tag,...view()};
  },
  'update-tag'({id,name,color,description}){
   const tag=data.tagCatalog.find(t=>t.id===id)??fail('Tag not found.',404);
   const prev=tag.name;
   if(name!==undefined){
    const clean=cleanTagName(name);
    if(clean.toLowerCase()!==prev.toLowerCase()&&data.tagCatalog.some(t=>t.id!==id&&t.name.toLowerCase()===clean.toLowerCase()))fail(`Tag "${clean}" already exists.`,409);
    tag.name=clean;
    if(clean!==prev)for(const c of Object.values(data.chats))c.tags=(c.tags??[]).map(t=>t.toLowerCase()===prev.toLowerCase()?clean:t);
   }
   if(color!==undefined&&TAG_COLORS.has(color))tag.color=color;
   if(description!==undefined)tag.description=String(description||'').trim().slice(0,120);
   try{onTagCatalogChange?.({action:'update',tag,previousName:prev})}catch{}
   flush();return {tag,...view()};
  },
  'delete-tag'({id}){
   const idx=data.tagCatalog.findIndex(t=>t.id===id);if(idx<0)fail('Tag not found.',404);
   const [removed]=data.tagCatalog.splice(idx,1);
   for(const c of Object.values(data.chats))c.tags=(c.tags??[]).filter(t=>t.toLowerCase()!==removed.name.toLowerCase());
   try{onTagCatalogChange?.({action:'delete',tag:removed})}catch{}
   flush();return {deleted:true,...view()};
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
   if(r.state!=='accepted'){
    if(!had)delete data.chats[to];
    const code=r.code==='INSUFFICIENT_WALLET_CREDITS'||r.code==='ACCOUNT_ALLOCATION_EXCEEDED'||r.code==='ACCOUNT_MESSAGE_LIMIT_EXCEEDED'?402:r.code==='ACCOUNT_DISCONNECTED'?503:409;
    fail(r.detail,code);
   }
   // Answering by hand takes the chat over from the automation and cancels pending follow-ups.
   cancelFollowups({chatId:c.id,reason:'Manual reply / takeover'});
   if(c.run){pushTrace(c.run,{kind:'stopped',detail:'Taken over by manual reply.'});trackExecution(c.run,c,'stopped','Taken over by manual reply.')}
   c.run=null;c.needs='';c.unread=0;c.pausedUntil=now()+12*HOUR;save();return {chat:whole(c)};
  },
  resume({id}){const c=chatOf(id);c.pausedUntil=0;c.needs='';save();return {chat:whole(c)}},
  pause({id}){
   const c=chatOf(id);
   cancelFollowups({chatId:c.id,reason:'Automation paused'});
   if(c.run){pushTrace(c.run,{kind:'stopped',detail:'Paused manually.'});trackExecution(c.run,c,'stopped','Paused manually.')}
   c.run=null;c.pausedUntil=now()+12*HOUR;save();return {chat:whole(c)};
  },
  auto({on}){
   if(typeof on!=='boolean')fail('Invalid setting.');
   data.auto=on;
   if(!on){for(const c of Object.values(data.chats))c.run=null;cancelFollowups({reason:'Automation disabled'})}
   flush();return view();
  },
  'save-flow'({id,flow}){
   const clean=validateFlow(flow);
   if(id){Object.assign(flowOf(id),clean);cancelFollowups({flowId:id,reason:'Workflow updated'})}
   else{if(data.flows.length>=30)fail('Up to 30 automations can be kept.');id=randomUUID();data.flows.push({id,on:false,...clean})}
   flush();return {id,...view()};
  },
  'switch-flow'({id,on}){
   if(typeof on!=='boolean')fail('Invalid setting.');
   flowOf(id).on=on;
   if(!on){for(const c of Object.values(data.chats))if(c.run?.flow===id)c.run=null;cancelFollowups({flowId:id,reason:'Workflow disabled'})}
   flush();return view();
  },
  'delete-flow'({id}){
   flowOf(id);data.flows=data.flows.filter(f=>f.id!==id);
   for(const c of Object.values(data.chats))if(c.run?.flow===id)c.run=null;
   cancelFollowups({flowId:id,reason:'Workflow deleted'});
   flush();return view();
  },
  try:({flow,messages})=>tryFlow(flow,messages)
 };
 function updateStatus(messageId,status,error=''){
  if(!messageId||!status)return false;
  for(const c of Object.values(data.chats)){
   const m=c.messages.find(msg=>msg.id===messageId);
   if(m){m.status=String(status);if(error)m.statusError=String(error).slice(0,200);else delete m.statusError;save();return true}
  }
  return false;
 }
 function syncTagCatalog(catalog){
  if(!Array.isArray(catalog))return;
  data.tagCatalog=catalog.map(t=>({id:t.id,name:t.name,color:t.color||'teal',description:t.description||''}));
  save();
 }
 function renameTagInChats(previousName,nextName){
  if(!previousName||!nextName||previousName===nextName)return;
  for(const c of Object.values(data.chats)){
   if(Array.isArray(c.tags))c.tags=c.tags.map(t=>t.toLowerCase()===previousName.toLowerCase()?nextName:t);
  }
  save();
 }
 function removeTagFromChats(name){
  if(!name)return;
  for(const c of Object.values(data.chats)){
   if(Array.isArray(c.tags))c.tags=c.tags.filter(t=>t.toLowerCase()!==name.toLowerCase());
  }
  save();
 }
 return {receive,learn,tick,wrote,phoneOf,view,flush,updateStatus,syncTagCatalog,renameTagInChats,removeTagFromChats,
  getAllChatsTags:()=>Object.values(data.chats).filter(c=>c.tags?.length).map(c=>({chatId:c.id,tags:c.tags})),
  recordExternalMessage(entry){
   if(!entry?.chat||!entry?.id)return false;
   const c=open(entry.chat);
   const added=add(c,{id:entry.id,me:Boolean(entry.me),text:entry.text,at:entry.at||now(),status:entry.status||'sent',...(entry.media&&{media:entry.media})});
   if(added)save();
   return added;
  },
  // Unlinking forgets the conversations and pending follow-ups; the automations stay.
  forget(){cancelFollowups({reason:'Account unlinked'});Object.assign(data,{auto:false,chats:{},names:{},phones:{},followups:[]});flush()},
  async handle(body){if(!Object.hasOwn(actions,body?.action))fail('Unknown action.');return actions[body.action](body)}};
}

// The same engine with nothing connected: shows what an automation would answer. Waits and inactivity delays pass at once.
export async function tryFlow(flow,messages){
 const clean=validateFlow(flow),lines=[];
 const isInactive=clean.trigger.kind==='inactive',isTag=clean.trigger.kind==='tag';
 if(clean.trigger.kind==='away')clean.trigger={kind:'any'};
 let clock=Date.now(),n=0;
 if(!Array.isArray(messages)||messages.length>30||messages.some(m=>typeof m!=='string'||m.length>1000))fail('Too much text to try.');
 const box=createInbox({read:()=>({auto:true,flows:[{id:'try',on:true,...clean}]}),now:()=>clock,pause:async()=>{},
  fetcher:async()=>Response.json({reply:'(n8n answers here)'}),
  send:async({text})=>{lines.push({me:true,text});return {body:{state:'accepted',messageId:'m'+n++}}}});
 let state;
 for(const text of messages){
  lines.push({me:false,text});clock+=1000;
  await box.receive({chat:'10000000000',id:'i'+n++,me:false,text,at:clock,name:'Asha'},true);
  if(isTag&&n===1){
   const tagList=[...(clean.trigger.tags||[]),...(clean.trigger.requireTags||[])];
   await box.handle({action:'set-tags',id:'10000000000',tags:tagList});
  }
  if(isInactive){
   const stages=stagesOf(clean);
   const base=clock;
   for(const st of stages){clock=base+st.minutes*60000+1000;await box.tick()}
  }
  for(let i=0;i<20;i++){clock+=1441*60000;await box.tick();clock-=1441*60000}
  state=box.view().chats[0];
 }
 box.flush();
 return {lines,waiting:Boolean(state?.running),note:state?.needs??''};
}
