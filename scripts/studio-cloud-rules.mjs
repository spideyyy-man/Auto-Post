import {randomUUID} from 'node:crypto';
import {validateWorkflow,dueSlot,startRun,decideRun,retryRun,cancelRun} from './studio-cloud-workflow.mjs';
import {validateVoice} from './studio-cloud-intelligence.mjs';
export const platforms=['LinkedIn','YouTube','Instagram','Facebook','Threads','X','TikTok','Pinterest','Reddit','Discord','Slack','Telegram','Bluesky','Mastodon','Twitch','Kick','Google Business Profile','Dribbble','Lemmy','Farcaster','Nostr','VK','Medium','Dev.to','Hashnode','WordPress','Listmonk','Moltbook','Whop','Skool','MeWe','Tumblr','LinkedIn Page','Instagram Standalone','TikTok Business'];
const fail=(m,code=400)=>{throw Object.assign(Error(m),{code})};
// Minutes before a post is due.
export const reminderLeads=[0,5,10,15,30,60,1440];
export function isTimeZone(value){
 if(typeof value!=='string'||value.length>60||!/^[A-Za-z][\w+\/-]*$/.test(value))return false;
 try{new Intl.DateTimeFormat('en',{timeZone:value});return true}catch{return false}
}
// Character limits are advisory; the page shows the same numbers.
export const postLimits={X:280,Bluesky:300,Threads:500,Mastodon:500,Pinterest:500,'Google Business Profile':1500,Discord:2000,Instagram:2200,'Instagram Standalone':2200,TikTok:2200,'TikTok Business':2200,LinkedIn:3000,'LinkedIn Page':3000,Telegram:4096,YouTube:5000,Reddit:40000,Slack:40000,Facebook:63206};
export const contentFormats=['text','image','video','carousel','link','other'];
export const contentStages=['draft','ready','needs-changes'];
// Advisory only: these describe documented API routes, not live account eligibility.
const reviewedOn='2026-12-22';
const documented=note=>({status:'documented',note});
const review=note=>({status:'review',note});
const linkedin={scope:'LinkedIn organic Posts API',source:'https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api?view=li-lms-2026-09',reviewedOn,formats:{
 text:documented('Text-only organic posts are described by the Posts API.'),
 image:documented('Organic image posts use the image asset route.'),
 video:documented('Organic video posts use the video asset route.'),
 carousel:review('Confirm the intended asset type: organic multi-image and document posts differ from the sponsored carousel API.'),
 link:review('Confirm whether this reference is an article attachment or a text post containing a link.')
}};
const instagram={scope:'Instagram professional account Content Publishing API',source:'https://developers.facebook.com/documentation/instagram-platform/content-publishing',reviewedOn,formats:{
 image:documented('Single-image posts have a documented media route.'),
 video:documented('Video and reel posts have documented media routes; verify the intended placement.'),
 carousel:documented('Multi-image or video carousel posts have a documented media route.'),
 text:review('The documented publishing route uses media; prepare an image or video attachment for this text concept.'),
 link:review('The documented publishing route uses media; a standalone link is not established by this guide.')
}};
const youtube={scope:'YouTube Data API video upload',source:'https://developers.google.com/youtube/data/reference/rest/v3/videos/insert',reviewedOn,formats:{
 video:documented('The video upload method accepts video media with optional metadata.'),
 text:review('A video upload requires media; a text-only community post is outside this route.'),
 image:review('A standalone image is outside the video upload route.'),
 carousel:review('A carousel is outside the video upload route.'),
 link:review('A standalone link is outside the video upload route.')
}};
const threads={scope:'Threads API posts',source:'https://developers.facebook.com/documentation/threads/posts',reviewedOn,formats:{
 text:documented('Text threads have a documented post route.'),
 image:documented('Image threads have a documented post route.'),
 video:documented('Video threads have a documented post route.'),
 carousel:documented('Carousel threads have a documented post route.'),
 link:review('Confirm whether the link will be included in a text thread or as a link attachment.')
}};
export const platformGuidance=Object.freeze({LinkedIn:linkedin,'LinkedIn Page':linkedin,Instagram:instagram,'Instagram Standalone':instagram,YouTube:youtube,Threads:threads});
export function formatGuidanceFor(platform,format){
 const profile=Object.hasOwn(platformGuidance,platform)?platformGuidance[platform]:null;
 return profile&&Object.hasOwn(profile.formats,format)?profile.formats[format].status:'unknown';
}
export function postText(value){
 const v=typeof value==='string'?value.replace(/\r\n?/g,'\n'):null;
 if(v===null||v.length>10000||/[\x00-\x08\x0b-\x1f\x7f]/.test(v)||v.isWellFormed?.()===false)fail('Enter post text of up to 10000 characters.');
 return v;
}
// Text that differs on one platform. An empty entry means that platform uses the main text.
export function postVariants(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!platforms.includes(k)))fail('Choose listed platforms for the platform versions.');
 const out={};
 for(const p of platforms)if(Object.hasOwn(value,p)){const v=postText(value[p]);if(v.trim())out[p]=v}
 if(Object.values(out).join('').length>30000)fail('The platform versions are too long together.');
 return out;
}
// Files uploaded on this computer. The extension, set by the server from the file's bytes, is the type.
export const mediaTypes={jpg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm'};
export const mediaId=/^[0-9a-f]{32}\.(jpg|png|gif|webp|mp4|mov|webm)$/;
export const mediaLimit=id=>mediaTypes[id.split('.').pop()].startsWith('video/')?200*1024*1024:10*1024*1024;
export function postMedia(value){
 const bad=()=>fail('Check the attached files: up to 10 can be added to one post.');
 if(!Array.isArray(value)||value.length>10||new Set(value.map(m=>m?.id)).size!==value.length)bad();
 return value.map(m=>{
  if(typeof m?.id!=='string'||!mediaId.test(m.id)||typeof m.name!=='string'||!m.name||m.name.length>100||/[\x00-\x1f\x7f]/.test(m.name)||!Number.isSafeInteger(m.size)||m.size<1||m.size>mediaLimit(m.id))bad();
  return {id:m.id,name:m.name,size:m.size};
 });
}
// Rendered as a link in the browser, so only https is accepted.
export function postLink(value){
 if(value==='')return '';
 let u=null;try{u=typeof value==='string'&&value.length<=500?new URL(value):null}catch{}
 if(u?.protocol!=='https:'||u.username||u.password||u.href.length>500)fail('Enter a link that starts with https://, up to 500 characters.');
 return u.href;
}
// The post itself: an absent field is left as it was, an empty one is removed.
function setPost(r,op){
 for(const [key,clean] of [['text',postText],['link',postLink],['comment',postText]]){
  if(op[key]===undefined)continue;
  const v=clean(op[key]);if(v.trim())r[key]=v;else delete r[key];
 }
 if(op.variants!==undefined){const v=postVariants(op.variants);if(Object.keys(v).length)r.variants=v;else delete r.variants}
 if(op.media!==undefined){const v=postMedia(op.media);if(v.length)r.media=v;else delete r.media}
}
export function contentMetadata(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||!contentFormats.includes(value.format)||!contentStages.includes(value.stage)||!Array.isArray(value.platforms)||value.platforms.length>platforms.length||value.platforms.some(p=>!platforms.includes(p))||new Set(value.platforms).size!==value.platforms.length)fail('Choose a content format, planning status and valid intended platforms.');
 const category=value.category===undefined?'':value.category;
 if(typeof category!=='string'||category.trim().length>40||/[\r\n]/.test(category))fail('Enter a category of up to 40 characters.');
 return {format:value.format,stage:value.stage,platforms:platforms.filter(p=>value.platforms.includes(p)),...(category.trim()?{category:category.trim()}:{})};
}
// Cancelled and posted plans never count against the cap for good: the oldest makes room.
function roomForPlan(s){
 if(s.plans.length<500)return true;
 let i=s.plans.findIndex(p=>p.status==='cancelled');if(i<0)i=s.plans.findIndex(p=>p.status==='posted');if(i<0)return false;
 s.plans.splice(i,1);return true;
}
export const resultMetrics=['reach','likes','comments','shares','clicks'];
// Numbers the user typed from the platform; a blank one is left out rather than counted as zero.
export function postResults(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.entries(value).some(([k,v])=>!resultMetrics.includes(k)||!Number.isSafeInteger(v)||v<0||v>1e12))fail('Enter results as whole numbers of 0 or more.');
 return Object.fromEntries(resultMetrics.filter(k=>Object.hasOwn(value,k)).map(k=>[k,value[k]]));
}
export function postingSlot(value){
 if(typeof value?.account!=='string'||!Number.isInteger(value.day)||value.day<0||value.day>6||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value.time))fail('Choose an account, a weekday and a time.');
 return {account:value.account,day:value.day,time:value.time};
}
export function snippet(value,label){
 const text=postText(value?.text).trim();
 if(!['hashtags','comment'].includes(value?.kind)||!text||text.length>2200)fail('Enter a name and up to 2200 characters of text.');
 return {kind:value.kind,label:label(value.label),text};
}
export const campaignObjectives=['Awareness','Traffic','Engagement','Leads','App promotion','Sales'];
// A Meta ads plan. Drafts may be incomplete; only the name is required.
export function validateCampaign(c){
 const bad=()=>fail('Check the campaign: a name, a budget and 1 to 10 ads are needed, and text must not be too long.');
 if(!c||typeof c!=='object'||Array.isArray(c))bad();
 const text=(v,max)=>typeof v==='string'&&v.length<=max?v.replace(/\r\n?/g,'\n'):bad();
 const name=text(c.name,100).trim();
 if(!name||/\n/.test(name)||!campaignObjectives.includes(c.objective)||!['daily','total'].includes(c.budgetType)||!(Number.isFinite(c.budget)&&c.budget>=0&&c.budget<=1e9)||!(Number.isInteger(c.days)&&c.days>=1&&c.days<=365)||!Array.isArray(c.variants)||c.variants.length<1||c.variants.length>10)bad();
 return {name,objective:c.objective,audience:text(c.audience,2000),budget:c.budget,budgetType:c.budgetType,days:c.days,link:postLink(c.link),
  variants:c.variants.map(v=>({primary:text(v?.primary,2000),headline:text(v?.headline,255),description:text(v?.description,255)}))};
}
const live=['review','planned','approved'];
const timeOf=(p,t)=>t.at??p.at;
const remember=(r,at)=>{
 r.history=[{revision:r.revision,label:r.label,metadata:r.metadata??null,at,text:r.text||'',link:r.link||'',...(r.comment&&{comment:r.comment}),...(r.variants&&{variants:r.variants})},...(r.history||[])].slice(0,10);
 // Only the newest versions keep their post text, so history cannot fill the workspace.
 for(const h of r.history.slice(3)){delete h.text;delete h.link;delete h.variants;delete h.comment}
};
// The engine only describes side effects; apply the safe, internal-only ones here.
function applyRun(s,{run,effects},notice,now){
 const skip=note=>run.history.push({node:'',type:'draft-plan',outcome:'skipped',note,at:now()});
 for(const e of effects){
  if(e.type==='notify')notice(s,e.text,null);
  if(e.type==='message-preview')run.previews=[...(run.previews||[]),{channel:e.channel,text:e.text,...(e.self&&{self:true,at:now()})}];
  if(e.type==='draft-plan'){
   const r=s.library.find(x=>x.id===e.reference),a=s.accounts.find(x=>x.id===e.account);
   if(!referenceFitsAccount(r,a,e.revision)){skip('Draft plan not created: the reference or account is not eligible.');continue}
   if(!roomForPlan(s)){skip('Draft plan not created: plan limit reached.');continue}
   s.plans.push({id:randomUUID(),mode:'shared',targets:[{account:a.id,reference:r.id,revision:r.revision}],at:null,when:'draft',approval:true,status:'draft',created:now()});
  }
 }
 return run;
}
function workflowContext(s,reference,account){
 const r=s.library.find(x=>x.id===reference),a=account?s.accounts.find(x=>x.id===account):null;
 if(!r||(account&&!a?.enabled))fail('Choose a current content reference and an enabled account.',409);
 return {reference:{id:r.id,label:r.label,revision:r.revision,format:r.metadata?.format??'',stage:r.metadata?.stage??'',platforms:r.metadata?.platforms??[],category:r.metadata?.category??''},account:a?{id:a.id,platform:a.platform}:null};
}
// Update the item with this id, or append a new one up to the limit.
function upsert(list,id,value,limit,name){
 if(id===undefined){if(list.length>=limit)fail(name+' limit reached.');list.push({id:randomUUID(),...value});return}
 const i=list.findIndex(x=>x.id===id);if(i<0)fail(name+' no longer exists.',409);list[i]={id,...value};
}
const remove=(list,id,name)=>{const i=list.findIndex(x=>x.id===id);if(i<0)fail(name+' no longer exists.',409);list.splice(i,1)};
export function referenceFitsAccount(r,a,revision){
 return Boolean(a?.enabled&&r&&r.revision===revision&&r.eligible!==false&&(!r.metadata||(r.metadata.stage==='ready'&&(!r.metadata.platforms.length||r.metadata.platforms.includes(a.platform)))));
}
export function isPlanStale(state,p){
 return p.status!=='posted'&&p.targets.filter(t=>!t.posted).some(t=>!referenceFitsAccount(state.library.find(r=>r.id===t.reference),state.accounts.find(a=>a.id===t.account),t.revision));
}

/** Derived planning data only. No provider calls or engagement estimates. */
export function buildPlanningInsights(state,{now=Date.now}={}){
 const rows=state.accounts.map(a=>{
  const formats=Object.fromEntries(contentFormats.map(f=>[f,0]));
  const formatGuidance={documented:0,review:0,unknown:0};
  let readyReferences=0,legacyReferences=0;
  for(const r of state.library){
   if(!referenceFitsAccount(r,a,r.revision))continue;
   if(r.metadata&&Object.hasOwn(formats,r.metadata.format)){
    formats[r.metadata.format]++;readyReferences++;formatGuidance[formatGuidanceFor(a.platform,r.metadata.format)]++;
   }else if(!r.metadata)legacyReferences++;
  }
  return {id:a.id,platform:a.platform,enabled:a.enabled,readyReferences,legacyReferences,formats,formatGuidance,targets:{draft:0,review:0,planned:0,approved:0,changes:0,cancelled:0},attention:0};
 });
 const byId=new Map(rows.map(r=>[r.id,r])),current=now();
 for(const p of state.plans){
  const attention=p.status==='changes'||(live.includes(p.status)&&isPlanStale(state,p));
  for(const t of p.targets){
   const row=byId.get(t.account);
   if(!row||!Object.hasOwn(row.targets,p.status))continue;
   row.targets[p.status]++;
   if(!t.posted&&(attention||(live.includes(p.status)&&p.when!=='draft'&&Number.isSafeInteger(timeOf(p,t))&&timeOf(p,t)<=current)))row.attention++;
  }
 }
 return {accounts:rows};
}
// Below the database limit of 8 MB.
const size=v=>Buffer.byteLength(JSON.stringify(v));
export function applyStudioCommand(state,op,{now=Date.now,items=[]}={}){
 if(!op||typeof op!=='object')fail('Invalid command.');
 // Several changes saved as one: all of them apply, or none.
 if(op.type==='batch'){
  if(!Array.isArray(op.ops)||!op.ops.length||op.ops.length>100||op.ops.some(o=>!o||o.type==='batch'))fail('Choose between 1 and 100 changes at a time.');
  return op.ops.reduce((s,o)=>{
   // '$last' is the content an earlier step in the same batch has just added.
   if(o.type==='plan'&&Array.isArray(o.targets))o={...o,targets:o.targets.map(t=>t?.reference==='$last'?{...t,reference:s.library.at(-1)?.id}:t)};
   return applyStudioCommand(s,o,{now,items});
  },state);
 }
 const s=structuredClone(state),sources=()=>({items});
 const notice=(s,text,plan)=>{if(s.prefs.notifications)s.notifications.unshift({id:randomUUID(),text,plan,at:now(),read:false});s.notifications=s.notifications.slice(0,200)};
   const label=v=>{if(typeof v!=='string'||!v.trim()||v.trim().length>100||/[\r\n]/.test(v))fail('Enter a short name without line breaks.');return v.trim()};
   const account=id=>s.accounts.find(a=>a.id===id);
   const ref=id=>[...s.library,...sources().items].find(r=>r.id===id);
   const plan=id=>s.plans.find(p=>p.id===id);
   const uniqueName=(name,{platform,id})=>s.accounts.some(a=>a.platform===platform&&a.id!==id&&a.label.toLowerCase()===name.toLowerCase())&&fail('An account with this name already exists for this platform.',409);
   const existing=id=>account(id)??fail('Account no longer exists.',409);
   const dropTargets=(key,id,name)=>{
    if(s.plans.some(p=>live.includes(p.status)&&p.targets.some(t=>t[key]===id)))fail('A plan in review, planned or approved uses this '+name+'. Cancel that plan first.',409);
    for(const p of s.plans)p.targets=p.targets.filter(t=>t[key]!==id);
    s.plans=s.plans.filter(p=>p.targets.length);
   };
   // Shared by plan and update-plan; self is the plan being replaced.
   const planFields=(self,chosen=op.targets)=>{
    if(!Array.isArray(chosen)||chosen.length<1||chosen.length>150||!['shared','individual'].includes(op.mode)||!['draft','later','now'].includes(op.when)||typeof op.approval!=='boolean')fail('Check the selected accounts and scheduling options.');
    if(chosen.some(t=>!t||typeof t!=='object'||typeof t.account!=='string'||typeof t.reference!=='string'||!Number.isSafeInteger(t.revision)))fail('Choose current references and accounts.');
    if(new Set(chosen.map(t=>t.account)).size!==chosen.length)fail('Select each account only once.');
    const later=op.when==='later';
    const targets=chosen.map(t=>{const a=account(t.account),r=ref(t.reference);if(!referenceFitsAccount(r,a,t.revision))fail('Choose enabled accounts and current references ready for their intended platforms.',409);return {account:a.id,reference:r.id,revision:r.revision,...(later&&t.at!==undefined?{at:t.at}:{})}});
    if(op.mode==='shared'&&new Set(targets.map(t=>t.reference)).size!==1)fail('Choose one content reference for all accounts.');
    const at=op.when==='draft'?null:op.when==='now'?now():op.at;
    const next={mode:op.mode,targets,at,when:op.when,approval:op.approval,status:op.when==='draft'?'draft':op.approval?'review':'planned'};
    if(later){
     if([at,...targets.map(t=>timeOf(next,t))].some(v=>!Number.isSafeInteger(v)||v<now()+15*60000||v>now()+366*86400000))fail('Choose a time between 15 minutes from now and one year from now.');
     if(s.plans.some(p=>p!==self&&!['cancelled','draft','changes','posted'].includes(p.status)&&p.targets.some(t=>!t.posted&&targets.some(x=>x.account===t.account&&timeOf(next,x)===timeOf(p,t)))))fail('An account already has a plan at this time. Choose a different time.',409);
    }
    return next;
   };
   // Accounts already posted keep their record in a plan of their own.
   const splitPosted=p=>{
    const done=p.targets.filter(t=>t.posted);if(!done.length)return;
    if(!roomForPlan(s))fail('Plan limit reached. Delete or cancel a plan first.');
    p.targets=p.targets.filter(t=>!t.posted);s.plans.push({...p,id:randomUUID(),targets:done,status:'posted'});
   };
   const requestReview=p=>{if(p.status==='review')notice(s,'Approval requested for '+p.targets.length+(p.targets.length===1?' account.':' accounts.'),p.id)};
   s.workflows??=[];s.runs??=[];s.voices??=[];s.templates??=[];
   const runIndex=id=>{const i=s.runs.findIndex(x=>x.id===id);if(i<0)fail('This run no longer exists.',409);return i};
   switch(op.type){
    case 'account':{if(!platforms.includes(op.platform)||s.accounts.length>=150)fail('Choose a listed platform. Up to 150 planning accounts are allowed.');const name=label(op.label);uniqueName(name,{platform:op.platform});s.accounts.push({id:randomUUID(),platform:op.platform,label:name,enabled:true,connected:false});break}
    case 'reference':{
     if(s.library.length>=200)fail('Reference limit.');
     const r={id:randomUUID(),label:label(op.label),type:'Placeholder',revision:1};
     if(op.metadata!==undefined){r.metadata=contentMetadata(op.metadata);r.eligible=r.metadata.stage==='ready';r.type='Content metadata';}
     setPost(r,op);
     s.library.push(r);break
    }
    case 'update-reference':{
     const r=s.library.find(x=>x.id===op.id);
     if(!r||!Number.isSafeInteger(op.revision)||r.revision!==op.revision)fail('The content reference changed. Reload and try again.',409);
     const name=label(op.label),metadata=contentMetadata(op.metadata);
     const post={text:r.text,link:r.link,comment:r.comment,variants:r.variants,media:r.media};setPost(post,op);
     if(r.label===name&&JSON.stringify(r.metadata)===JSON.stringify(metadata)&&post.text===r.text&&post.link===r.link&&post.comment===r.comment&&JSON.stringify(post.variants)===JSON.stringify(r.variants)&&JSON.stringify(post.media)===JSON.stringify(r.media))fail('No reference changes to save.');
     if(r.revision>=Number.MAX_SAFE_INTEGER)fail('Reference revision limit.');
     remember(r,now());
     setPost(r,op);r.label=name;r.metadata=metadata;r.type='Content metadata';r.eligible=metadata.stage==='ready';r.revision++;
     break
    }
    case 'restore-reference':{
     const r=s.library.find(x=>x.id===op.id);
     const old=r&&r.revision===op.revision&&r.history?.find(h=>h.revision===op.restore);
     if(!old?.metadata)fail('That version is not available. Reload and try again.',409);
     const saved={...old};remember(r,now());
     // Versions too old to hold post text leave the current text in place.
     setPost(r,{text:saved.text,link:saved.link,...(saved.text!==undefined&&{variants:saved.variants||{},comment:saved.comment||''})});r.label=old.label;r.metadata=old.metadata;r.type='Content metadata';r.eligible=old.metadata.stage==='ready';r.revision++;
     break
    }
    case 'save-workflow':{
     const flow=validateWorkflow(op.definition);
     if(flow.schedule){workflowContext(s,flow.schedule.reference,flow.schedule.account);flow.schedule.since=now()}
     upsert(s.workflows,op.id,flow,20,'Workflow');break
    }
    case 'run-scheduled':{
     const w=s.workflows.find(x=>x.id===op.workflow),slot=w?.schedule&&dueSlot(w.schedule,s.prefs.timezone,now());
     if(!slot||w.ran===slot)fail('This workflow is not due.',409);
     const {id,ran,...definition}=w,{reference,account}=w.schedule;
     // Marked even when it cannot run, so it is reported once and not retried every minute.
     w.ran=slot;
     const open=['waiting-approval','failed'],full=s.runs.length>=50,done=s.runs.findLastIndex(x=>!open.includes(x.status));
     let context;try{context=workflowContext(s,reference,account)}catch{}
     if(!context||(full&&done<0)){notice(s,'Scheduled workflow "'+w.name+'" did not run: '+(context?'finish or cancel open runs first.':'its content or account is no longer available.'),null);break}
     if(full)s.runs.splice(done,1);
     const run=applyRun(s,startRun(definition,context,{now}),notice,now);s.runs.unshift(run);
     if(run.status!=='completed')notice(s,'Scheduled workflow "'+w.name+'" '+(run.status==='failed'?'failed.':'is waiting for your approval.'),null);
     break
    }
    case 'delete-workflow':remove(s.workflows,op.id,'Workflow');break;
    case 'run-workflow':{
     const w=s.workflows.find(x=>x.id===op.workflow);if(!w)fail('Workflow no longer exists.',409);
     const {id,ran,...definition}=w;
     if(s.runs.length>=50){const done=s.runs.findLastIndex(x=>!['waiting-approval','failed'].includes(x.status));if(done<0)fail('Finish or cancel open runs first.',409);s.runs.splice(done,1)}
     s.runs.unshift(applyRun(s,startRun(definition,workflowContext(s,op.reference,op.account),{now}),notice,now));break
    }
    case 'decide-run':{
     const i=runIndex(op.id),run=s.runs[i];
     const current=s.library.find(x=>x.id===run.context.reference.id);
     if(op.approved===true&&current?.revision!==run.context.reference.revision)fail('The content changed since this run started. Reject or cancel it and run again.',409);
     s.runs[i]=applyRun(s,decideRun(run,op.approved,{now}),notice,now);break
    }
    case 'retry-run':{const i=runIndex(op.id),run=s.runs[i];s.runs[i]=applyRun(s,retryRun(run,workflowContext(s,run.context.reference.id,op.account),{now}),notice,now);break}
    case 'cancel-run':{const i=runIndex(op.id);s.runs[i]=cancelRun(s.runs[i],{now});break}
    case 'save-voice':upsert(s.voices,op.id,validateVoice(op.voice),10,'Brand voice');break;
    case 'delete-voice':remove(s.voices,op.id,'Brand voice');break;
    case 'save-template':upsert(s.templates,op.id,{label:label(op.label),metadata:contentMetadata(op.metadata)},30,'Template');break;
    case 'delete-template':remove(s.templates,op.id,'Template');break;
    case 'save-campaign':upsert(s.campaigns??=[],op.id,validateCampaign(op.campaign),20,'Campaign');break;
    case 'delete-campaign':remove(s.campaigns??[],op.id,'Campaign');break;
    case 'enable':{const a=account(op.id);if(!a||typeof op.value!=='boolean')fail('Account setting could not be saved.');a.enabled=op.value;break}
    case 'preference':{const ok=op.key==='timezone'?isTimeZone(op.value):op.key==='reminderLead'?reminderLeads.includes(op.value):['approval','notifications'].includes(op.key)&&typeof op.value==='boolean';if(!ok)fail('Preference could not be saved.');s.prefs[op.key]=op.value;break}
    case 'rename-account':{const a=existing(op.id),name=label(op.label);uniqueName(name,a);a.label=name;break}
    case 'group-account':{const a=existing(op.id);if(typeof op.group!=='string'||op.group.trim().length>40||/[\r\n]/.test(op.group))fail('Enter a group name of up to 40 characters.');if(op.group.trim())a.group=op.group.trim();else delete a.group;break}
    case 'delete-account':dropTargets('account',op.id,'account');remove(s.accounts,op.id,'Account');if(s.slots)s.slots=s.slots.filter(x=>x.account!==op.id);delete s.trash;break;
    // The last deleted content or plan is kept so it can be put back.
    case 'delete-reference':{const kept={reference:s.library.find(r=>r.id===op.id),plans:structuredClone(s.plans.filter(p=>p.targets.some(t=>t.reference===op.id)))};dropTargets('reference',op.id,'content');remove(s.library,op.id,'Content reference');s.trash=kept;break}
    case 'undo-delete':{
     const kept=s.trash;if(!kept)fail('There is nothing to undo.',409);
     if(kept.reference){if(s.library.length>=200)fail('Reference limit.');s.library.push(kept.reference)}
     for(const p of kept.plans){
      const i=s.plans.findIndex(x=>x.id===p.id);
      if(i>=0)s.plans[i]=p;else{if(!roomForPlan(s))fail('Plan limit reached.');s.plans.push(p)}
     }
     delete s.trash;break
    }
    case 'duplicate-reference':{
     const r=s.library.find(x=>x.id===op.id);if(!r)fail('Content reference no longer exists.',409);
     if(s.library.length>=200)fail('Reference limit.');
     const {history,...copy}=structuredClone(r);
     s.library.push({...copy,id:randomUUID(),revision:1,label:r.label.slice(0,93)+' (copy)'});break
    }
    case 'save-slot':{const slot=postingSlot(op.slot);existing(slot.account);s.slots??=[];if(s.slots.some(x=>x.account===slot.account&&x.day===slot.day&&x.time===slot.time))fail('This posting time is already listed.',409);upsert(s.slots,undefined,slot,300,'Posting time');break}
    case 'delete-slot':remove(s.slots??[],op.id,'Posting time');break;
    case 'save-snippet':upsert(s.snippets??=[],op.id,snippet(op.snippet,label),30,'Saved text');break;
    case 'delete-snippet':remove(s.snippets??[],op.id,'Saved text');break;
    case 'results':{
     const t=plan(op.id)?.targets.find(x=>x.account===op.account);
     if(!t?.posted)fail('Results can be added only to a posted item.',409);
     const r=postResults(op.results);if(Object.keys(r).length)t.posted.results=r;else delete t.posted.results;
     break
    }
    case 'delete-plan':{const p=plan(op.id);if(p&&!['draft','changes','cancelled','posted'].includes(p.status))fail('Only draft, returned, cancelled or posted plans can be deleted.',409);remove(s.plans,op.id,'Plan');s.trash={plans:[p]};break}
    case 'plan':{
     const p={id:randomUUID(),...planFields(),created:now()};
     if(!roomForPlan(s))fail('Plan limit reached. Delete or cancel a plan first.');
     s.plans.push(p);requestReview(p);break
    }
    case 'update-plan':{
     const p=plan(op.id);if(!p||['cancelled','posted'].includes(p.status))fail('This plan is no longer available.',409);
     const done=p.targets.filter(t=>t.posted).map(t=>t.account);
     const next=planFields(p,done.length&&Array.isArray(op.targets)?op.targets.filter(t=>!done.includes(t?.account)):op.targets);
     splitPosted(p);Object.assign(p,next);delete p.note;requestReview(p);break
    }
    case 'approve':{const p=plan(op.id);if(!p||p.status!=='review')fail('This plan is no longer awaiting approval.',409);if(p.when==='later'&&p.targets.some(t=>timeOf(p,t)<=now()))fail('The planned time has passed. Edit the plan or create a new one.',409);if(p.targets.some(t=>{const r=ref(t.reference);return !referenceFitsAccount(r,account(t.account),t.revision)}))fail('The content or an account changed. Create a new plan before approving.',409);p.status='approved';delete p.note;notice(s,'Plan approved.',p.id);break}
    case 'changes':{
     const p=plan(op.id);if(!p||p.status!=='review')fail('This plan is no longer awaiting approval.',409);
     const note=op.note===undefined?'':postText(op.note).trim();if(note.length>500)fail('Keep the note to 500 characters.');
     p.status='changes';if(note)p.note=note;else delete p.note;notice(s,'Changes requested.'+(note?' '+note.slice(0,200):''),p.id);break
    }
    case 'cancel':{const p=plan(op.id);if(!p||['cancelled','posted'].includes(p.status))fail('This plan is no longer available.',409);splitPosted(p);p.status='cancelled';break}
    case 'restore':{
     const p=plan(op.id);if(!p||p.status!=='cancelled')fail('Only a cancelled plan can be restored.',409);
     if(p.when==='later'&&s.plans.some(o=>live.includes(o.status)&&o.targets.some(t=>!t.posted&&p.targets.some(x=>x.account===t.account&&timeOf(p,x)===timeOf(o,t)))))fail('An account already has a plan at this time.',409);
     p.status=p.when==='draft'?'draft':p.approval?'review':'planned';requestReview(p);break
    }
    case 'posted':{
     const p=plan(op.id),t=p?.targets.find(x=>x.account===op.account);
     if(!t||t.posted||!['approved','planned'].includes(p.status))fail('Only an approved or planned post can be marked as posted.',409);
     const url=op.url===undefined?'':postLink(op.url);
     t.posted={at:now(),...(url&&{url})};
     if(p.targets.every(x=>x.posted))p.status='posted';
     break
    }
    case 'read-notifications':s.notifications.forEach(n=>n.read=true);break;
    case 'clear-notifications':if(op.id===undefined)s.notifications=[];else remove(s.notifications,op.id,'Notification');break;
    default:fail('Unknown workspace command.');
   }
 // The undo copy gives way first. A change that shrinks a full workspace still goes through.
 if(s.trash&&size(s)>3900000)delete s.trash;
 if(size(s)>4000000&&size(s)>size(state))fail('The workspace is full. Delete some content first.');

 return s;
}
