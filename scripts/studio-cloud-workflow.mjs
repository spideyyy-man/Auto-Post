// Workflow engine. Pure: it sends and publishes nothing itself; side effects are returned as data.
import {randomUUID} from 'node:crypto';
const fail=(m,code=400)=>{throw Object.assign(Error(m),{code})};
const ID=/^[a-z0-9-]{1,32}$/;
const shapes={
 condition:{keys:['field','op','value','then','else'],edges:['then','else']},
 approval:{keys:['label','then','else'],edges:['then','else']},
 notify:{keys:['text','next'],edges:['next']},
 message:{keys:['channel','text','send','next'],edges:['next']},
 'draft-plan':{keys:['next'],edges:['next']}
};
const isObject=v=>Boolean(v)&&typeof v==='object'&&!Array.isArray(v);
const only=(v,keys)=>{if(!isObject(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Unknown or missing workflow fields.')};
const text=(v,max)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max)fail('Enter text of up to '+max+' characters.');return v.trim()};
const oneOf=(v,list)=>{if(!list.includes(v))fail('Unsupported workflow option.');return v};

export function validateWorkflow(def){
 only(def,['name','start','nodes','schedule']);
 if(!Array.isArray(def.nodes)||def.nodes.length<1||def.nodes.length>20)fail('A workflow needs 1 to 20 nodes.');
 const byId=new Map();
 const nodes=def.nodes.map(n=>{
  if(!isObject(n)||!Object.hasOwn(shapes,n.type))fail('Unknown node type.');
  only(n,['id','type',...shapes[n.type].keys]);
  if(typeof n.id!=='string'||!ID.test(n.id)||byId.has(n.id))fail('Node ids must be unique lowercase ids.');
  const node={id:n.id,type:n.type};
  if(n.type==='condition'){node.field=oneOf(n.field,['format','stage','platform','category']);node.op=oneOf(n.op,['equals','not-equals']);node.value=text(n.value,60)}
  if(n.type==='approval')node.label=text(n.label,100);
  if(n.type==='notify')node.text=text(n.text,200);
  if(n.type==='message'){node.channel=oneOf(n.channel,['whatsapp','email','slack']);node.text=text(n.text,500);if(n.send!==undefined){if(n.channel!=='whatsapp'||n.send!=='me')fail('Only a WhatsApp message to your own number can be sent.');node.send='me'}}
  for(const k of shapes[n.type].edges){if(n[k]!==null&&typeof n[k]!=='string')fail('Each edge must name a node or be null.');node[k]=n[k]}
  byId.set(node.id,node);return node;
 });
 const done=new Set(),open=new Set();
 const visit=id=>{
  if(id===null||done.has(id))return;
  const node=byId.get(id);
  if(!node)fail('An edge references a missing node.');
  if(open.has(id))fail('Workflows cannot contain cycles.');
  open.add(id);shapes[node.type].edges.forEach(k=>visit(node[k]));open.delete(id);done.add(id);
 };
 if(!byId.has(def.start))fail('Choose an existing start node.');
 visit(def.start);
 if(done.size!==nodes.length)fail('Every node must be reachable from the start.');
 return {name:text(def.name,60),start:def.start,nodes,...(def.schedule!==undefined&&{schedule:validateSchedule(def.schedule)})};
}

function validateSchedule(s){
 only(s,['day','time','reference','account','since']);
 const id=v=>{if(typeof v!=='string'||!v||v.length>64)fail('Choose what the schedule runs on.');return v};
 if(s.since!==undefined&&!Number.isSafeInteger(s.since))fail('Invalid schedule.');
 if(typeof s.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time))fail('Choose a start time.');
 return {day:oneOf(s.day,['daily','0','1','2','3','4','5','6']),time:s.time,reference:id(s.reference),...(s.account!==undefined&&{account:id(s.account)}),...(s.since!==undefined&&{since:s.since})};
}

// The schedule's slot that is due now, as 'date time' in the user's zone, or ''. A slot more than an hour old,
// or from before the schedule was saved, is skipped rather than caught up.
export function dueSlot(schedule,timezone,now){
 const zone=new Intl.DateTimeFormat('en-CA',{timeZone:timezone||'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',weekday:'short',hourCycle:'h23'});
 const read=at=>{const p=Object.fromEntries(zone.formatToParts(at).map(x=>[x.type,x.value]));return {day:String(['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(p.weekday)),date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute}};
 // shortcut: minute-by-minute look back, so times near midnight and clock changes need no date arithmetic.
 for(let back=0;back<60;back++){
  const at=now-back*60000,local=read(at);
  if(local.time!==schedule.time||(schedule.day!=='daily'&&schedule.day!==local.day))continue;
  return at>=(schedule.since??0)?local.date+' '+local.time:'';
 }
 return '';
}

// Keeps only the fields the engine reads, so runs stay small and detached from caller objects.
function snapshot(context){
 const r=context?.reference,a=context?.account??null;
 if(!isObject(r)||typeof r.id!=='string'||!Array.isArray(r.platforms)||(a&&(typeof a.id!=='string'||typeof a.platform!=='string')))fail('Choose a content reference and account.');
 return structuredClone({reference:{id:r.id,label:r.label,revision:r.revision,format:r.format,stage:r.stage,platforms:r.platforms,category:r.category},account:a&&{id:a.id,platform:a.platform}});
}
const record=(run,node,outcome,note,at)=>{run.history=[...run.history,{node:node.id,type:node.type,outcome,note,at}].slice(-50)};
function matches(node,{reference,account}){
 const same=v=>String(v??'').toLowerCase()===node.value.toLowerCase();
 const hit=node.field==='platform'?same(account?.platform)||reference.platforms.some(same):same(reference[node.field]);
 return node.op==='equals'?hit:!hit;
}
// Walks from id until the run pauses, fails or ends. Mutates only the fresh run passed in.
function advance(run,id,at){
 const effects=[],{reference,account}=run.context;
 while(id!==null){
  const node=run.workflow.nodes.find(n=>n.id===id);
  run.at=id;
  if(node.type==='approval'){run.status='waiting-approval';record(run,node,'waiting',node.label,at);return {run,effects}}
  if(node.type==='condition'){const yes=matches(node,run.context);record(run,node,yes?'then':'else','',at);id=yes?node.then:node.else;continue}
  if(node.type==='notify')effects.push({type:'notify',text:node.text});
  if(node.type==='message'){
   const fill={reference:reference.label??'',platform:account?.platform??(reference.platforms.join(', ')||'any platform')};
   effects.push({type:'message-preview',channel:node.channel,text:node.text.replace(/\{(reference|platform)\}/g,(_,k)=>fill[k]),...(node.send&&{self:true})});
  }
  if(node.type==='draft-plan'){
   if(!account){run.status='failed';record(run,node,'failed','No account is selected for the draft plan.',at);return {run,effects}}
   effects.push({type:'draft-plan',account:account.id,reference:reference.id,revision:reference.revision});
  }
  record(run,node,'done',node.type==='message'?(node.send?'Queued for your own WhatsApp number.':'Preview only; nothing was sent.'):'',at);id=node.next;
 }
 run.at=null;run.status='completed';
 return {run,effects};
}
const expect=(run,statuses)=>{if(!statuses.includes(run?.status))fail('This run cannot do that in its current state.',409);return structuredClone(run)};

export function startRun(workflow,context,{now=Date.now,id=randomUUID()}={}){
 const {schedule,...flow}=validateWorkflow(workflow),at=now();
 return advance({id,status:'completed',at:flow.start,workflow:flow,context:snapshot(context),history:[],created:at},flow.start,at);
}
export function decideRun(run,approved,{now=Date.now}={}){
 const next=expect(run,['waiting-approval']),at=now();
 if(typeof approved!=='boolean')fail('Approve or reject the run.');
 const node=next.workflow.nodes.find(n=>n.id===next.at);
 record(next,node,approved?'approved':'rejected','',at);
 if(!approved&&node.else===null){next.status='rejected';next.at=null;return {run:next,effects:[]}}
 return advance(next,approved?node.then:node.else,at);
}
// Resuming at the failed node means effects from earlier nodes are never emitted again.
export function retryRun(run,context,{now=Date.now}={}){
 const next=expect(run,['failed']);
 // Counted on the run, not from history, which is capped.
 if((next.retries??0)>=3)fail('This run has reached its retry limit.',409);
 // An approval covers one revision only.
 if(next.history.some(h=>h.outcome==='approved')&&context?.reference?.revision!==next.context.reference.revision)fail('The content changed after this run was approved. Cancel it and run again.',409);
 next.retries=(next.retries??0)+1;next.context=snapshot(context);
 return advance(next,next.at,now());
}
export function cancelRun(run,{now=Date.now}={}){
 const next=expect(run,['waiting-approval','failed']);
 record(next,next.workflow.nodes.find(n=>n.id===next.at),'cancelled','',now());
 next.status='cancelled';next.at=null;
 return next;
}
