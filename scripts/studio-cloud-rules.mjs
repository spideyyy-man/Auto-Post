import {randomUUID} from 'node:crypto';
import {validateWorkflow,startRun,decideRun,retryRun,cancelRun} from './studio-cloud-workflow.mjs';
import {validateVoice} from './studio-cloud-intelligence.mjs';
export const platforms=['LinkedIn','YouTube','Instagram','Facebook','Threads','X','TikTok','Pinterest','Reddit','Discord','Slack','Telegram','Bluesky','Mastodon','Twitch','Kick','Google Business Profile','Dribbble','Lemmy','Farcaster','Nostr','VK','Medium','Dev.to','Hashnode','WordPress','Listmonk','Moltbook','Whop','Skool','MeWe','Tumblr','LinkedIn Page','Instagram Standalone','TikTok Business'];
const fail=(m,code=400)=>{throw Object.assign(Error(m),{code})};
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
function contentMetadata(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||!contentFormats.includes(value.format)||!contentStages.includes(value.stage)||!Array.isArray(value.platforms)||value.platforms.length>platforms.length||value.platforms.some(p=>!platforms.includes(p))||new Set(value.platforms).size!==value.platforms.length)fail('Choose a content format, planning status and valid intended platforms.');
 const category=value.category===undefined?'':value.category;
 if(typeof category!=='string'||category.trim().length>40||/[\r\n]/.test(category))fail('Enter a category of up to 40 characters.');
 return {format:value.format,stage:value.stage,platforms:platforms.filter(p=>value.platforms.includes(p)),...(category.trim()?{category:category.trim()}:{})};
}
// Cancelled plans never count against the cap for good: the oldest makes room.
function roomForPlan(s){
 if(s.plans.length<500)return true;
 const i=s.plans.findIndex(p=>p.status==='cancelled');if(i<0)return false;
 s.plans.splice(i,1);return true;
}
const live=['review','planned','approved'];
const timeOf=(p,t)=>t.at??p.at;
const remember=(r,at)=>{r.history=[{revision:r.revision,label:r.label,metadata:r.metadata??null,at},...(r.history||[])].slice(0,10)};
// The engine only describes side effects; apply the safe, internal-only ones here.
function applyRun(s,{run,effects},notice,now){
 const skip=note=>run.history.push({node:'',type:'draft-plan',outcome:'skipped',note,at:now()});
 for(const e of effects){
  if(e.type==='notify')notice(s,e.text,null);
  if(e.type==='message-preview')run.previews=[...(run.previews||[]),{channel:e.channel,text:e.text}];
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
 return p.targets.some(t=>!referenceFitsAccount(state.library.find(r=>r.id===t.reference),state.accounts.find(a=>a.id===t.account),t.revision));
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
   if(attention||(live.includes(p.status)&&p.when==='later'&&Number.isSafeInteger(timeOf(p,t))&&timeOf(p,t)<=current))row.attention++;
  }
 }
 return {accounts:rows};
}
export function applyStudioCommand(state,op,{now=Date.now,items=[]}={}){
 if(!op||typeof op!=='object')fail('Invalid command.');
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
   const planFields=self=>{
    if(!Array.isArray(op.targets)||op.targets.length<1||op.targets.length>150||!['shared','individual'].includes(op.mode)||!['draft','later','now'].includes(op.when)||typeof op.approval!=='boolean')fail('Check the selected accounts and scheduling options.');
    if(op.targets.some(t=>!t||typeof t!=='object'||typeof t.account!=='string'||typeof t.reference!=='string'||!Number.isSafeInteger(t.revision)))fail('Choose current references and accounts.');
    if(new Set(op.targets.map(t=>t.account)).size!==op.targets.length)fail('Select each account only once.');
    const later=op.when==='later';
    const targets=op.targets.map(t=>{const a=account(t.account),r=ref(t.reference);if(!referenceFitsAccount(r,a,t.revision))fail('Choose enabled accounts and current references ready for their intended platforms.',409);return {account:a.id,reference:r.id,revision:r.revision,...(later&&t.at!==undefined?{at:t.at}:{})}});
    if(op.mode==='shared'&&new Set(targets.map(t=>t.reference)).size!==1)fail('Choose one content reference for all accounts.');
    const at=op.when==='draft'?null:op.when==='now'?now():op.at;
    const next={mode:op.mode,targets,at,when:op.when,approval:op.approval,status:op.when==='draft'?'draft':op.approval?'review':'planned'};
    if(later){
     if([at,...targets.map(t=>timeOf(next,t))].some(v=>!Number.isSafeInteger(v)||v<now()+15*60000||v>now()+366*86400000))fail('Choose a time between 15 minutes from now and one year from now.');
     if(s.plans.some(p=>p!==self&&!['cancelled','draft','changes'].includes(p.status)&&p.targets.some(t=>targets.some(x=>x.account===t.account&&timeOf(next,x)===timeOf(p,t)))))fail('An account already has a plan at this time. Choose a different time.',409);
    }
    return next;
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
     s.library.push(r);break
    }
    case 'update-reference':{
     const r=s.library.find(x=>x.id===op.id);
     if(!r||!Number.isSafeInteger(op.revision)||r.revision!==op.revision)fail('The content reference changed. Reload and try again.',409);
     const name=label(op.label),metadata=contentMetadata(op.metadata);
     if(r.label===name&&JSON.stringify(r.metadata)===JSON.stringify(metadata))fail('No reference changes to save.');
     if(r.revision>=Number.MAX_SAFE_INTEGER)fail('Reference revision limit.');
     remember(r,now());
     r.label=name;r.metadata=metadata;r.type='Content metadata';r.eligible=metadata.stage==='ready';r.revision++;
     break
    }
    case 'restore-reference':{
     const r=s.library.find(x=>x.id===op.id);
     const old=r&&r.revision===op.revision&&r.history?.find(h=>h.revision===op.restore);
     if(!old?.metadata)fail('That version is not available. Reload and try again.',409);
     remember(r,now());r.label=old.label;r.metadata=old.metadata;r.type='Content metadata';r.eligible=old.metadata.stage==='ready';r.revision++;
     break
    }
    case 'save-workflow':upsert(s.workflows,op.id,validateWorkflow(op.definition),20,'Workflow');break;
    case 'delete-workflow':remove(s.workflows,op.id,'Workflow');break;
    case 'run-workflow':{
     const w=s.workflows.find(x=>x.id===op.workflow);if(!w)fail('Workflow no longer exists.',409);
     const {id,...definition}=w;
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
    case 'enable':{const a=account(op.id);if(!a||typeof op.value!=='boolean')fail('Account setting could not be saved.');a.enabled=op.value;break}
    case 'preference':{if(!['approval','notifications'].includes(op.key)||typeof op.value!=='boolean')fail('Preference could not be saved.');s.prefs[op.key]=op.value;break}
    case 'rename-account':{const a=existing(op.id),name=label(op.label);uniqueName(name,a);a.label=name;break}
    case 'group-account':{const a=existing(op.id);if(typeof op.group!=='string'||op.group.trim().length>40||/[\r\n]/.test(op.group))fail('Enter a group name of up to 40 characters.');if(op.group.trim())a.group=op.group.trim();else delete a.group;break}
    case 'delete-account':dropTargets('account',op.id,'account');remove(s.accounts,op.id,'Account');break;
    case 'delete-reference':dropTargets('reference',op.id,'content');remove(s.library,op.id,'Content reference');break;
    case 'delete-plan':{const p=plan(op.id);if(p&&!['draft','changes','cancelled'].includes(p.status))fail('Only draft, returned or cancelled plans can be deleted.',409);remove(s.plans,op.id,'Plan');break}
    case 'plan':{
     const p={id:randomUUID(),...planFields(),created:now()};
     if(!roomForPlan(s))fail('Plan limit reached. Delete or cancel a plan first.');
     s.plans.push(p);requestReview(p);break
    }
    case 'update-plan':{const p=plan(op.id);if(!p||p.status==='cancelled')fail('This plan is no longer available.',409);Object.assign(p,planFields(p));requestReview(p);break}
    case 'approve':{const p=plan(op.id);if(!p||p.status!=='review')fail('This plan is no longer awaiting approval.',409);if(p.when==='later'&&p.targets.some(t=>timeOf(p,t)<=now()))fail('The planned time has passed. Edit the plan or create a new one.',409);if(p.targets.some(t=>{const r=ref(t.reference);return !referenceFitsAccount(r,account(t.account),t.revision)}))fail('The content or an account changed. Create a new plan before approving.',409);p.status='approved';notice(s,'Plan approved. Publishing is disabled.',p.id);break}
    case 'changes':{const p=plan(op.id);if(!p||p.status!=='review')fail('This plan is no longer awaiting approval.',409);p.status='changes';notice(s,'Changes requested.',p.id);break}
    case 'cancel':{const p=plan(op.id);if(!p||p.status==='cancelled')fail('This plan is no longer available.',409);p.status='cancelled';break}
    case 'read-notifications':s.notifications.forEach(n=>n.read=true);break;
    default:fail('Unknown workspace command.');
   }

 return s;
}
