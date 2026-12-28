// Postiz and WhatsApp for the app on this computer. Both are off until the user connects them, and nothing is
// sent without a click, except WhatsApp messages to the linked number itself: reminders when switched on,
// and workflow steps set to send there.
// The Postiz key and the send records stay in postiz.json beside the brand's data: never sent to the page,
// never part of a backup.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createPostizPublisher} from './studio-cloud-connectors.mjs';
import {fits,platformSettings} from './studio-cloud-publisher.mjs';
import {composeText} from './studio-local-posting.mjs';
import {applyStudioCommand,isPlanStale,mediaTypes} from './studio-cloud-rules.mjs';
import {dueSlot} from './studio-cloud-workflow.mjs';
import {seal,unseal,writeJson} from './studio-local-brands.mjs';

const DAY=86400000;
// The sign-ins Postiz can start for us. Its own approved apps do the authorising.
export const signInPlatforms=['linkedin','linkedin-page','facebook','instagram','instagram-standalone','youtube'];
// HTTPS, or http on this computer only, so the key never crosses a network in the open.
function address(value){
 let u=null;try{u=new URL(value)}catch{}
 if(!u||u.username||u.password||u.search||u.hash||!(u.protocol==='https:'||(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname))))fail('Enter the server address, starting with https://.');
 return u.href.replace(/\/+$/,'');
}
const fail=(message,code=400)=>{throw Object.assign(Error(message),{code})};
const sha=value=>createHash('sha256').update(value).digest('hex');
const readJson=(file,missing)=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):missing;

export function createConnections({brands,posting,waFile,env=process.env,fetcher=fetch,now=Date.now}){
 const baseUrl=env.COS_POSTIZ_URL||'http://127.0.0.1:4007/api',web=env.COS_POSTIZ_WEB||'http://localhost:4007';
 const waUrl=env.COS_WA_URL||'',waToken=env.COS_WA_TOKEN||'';
 const open=id=>brands.workspace(id)??fail('This brand does not exist.',404);
 const fileOf=ws=>path.join(ws.dir,'postiz.json');
 // An unreadable file throws: starting over would forget what was already sent.
 const load=ws=>{const data=readJson(fileOf(ws),{key:'',channels:[],map:{},ledger:{},sent:{}});return {...data,key:unseal(data.key,'')}};
 const store=(ws,data)=>writeJson(fileOf(ws),{...data,key:seal(data.key)},0o600);
 function protect(){for(const {id} of brands.list()){const ws=open(id);if(typeof readJson(fileOf(ws),{}).key==='string')store(ws,load(ws))}}

 function publisher(ws,key){
  // Read and written without pausing, so one post cannot be claimed twice.
  const change=edit=>{const data=load(ws);const result=edit(data.ledger);store(ws,data);return result};
  const {server}=load(ws);
  return createPostizPublisher({baseUrl:server||baseUrl,apiKey:key,fetcher,enabled:true,dryRun:false,trusted:['postiz'],media:true,ledger:{
   get:k=>load(ws).ledger[k],
   set:(k,v)=>change(l=>{if(v.state==='uncertain'&&l[k])return false;l[k]=v}),
   delete:k=>change(l=>{delete l[k]})
  }});
 }
 function view(brand){
  const data=load(open(brand));
  const site=!data.server?web:data.server==='https://api.postiz.com'?'https://platform.postiz.com':data.server.replace(/\/api$/,'');
  return {web:site,server:data.server||'',connected:!!data.key,channels:data.channels,map:data.map,sent:data.sent};
 }
 async function channelsOf(ws,key){
  const r=await publisher(ws,key).listChannels();
  if(r.state!=='accepted')fail(r.detail+' Check that Postiz is running and the key is right.',502);
  return r.channels;
 }
 // server is empty for the Postiz started beside the app. A key is only ever sent to the address it was entered with.
 async function connect(brand,key,server=''){
  const ws=open(brand);
  if(typeof key!=='string'||!/^[\x21-\x7e]{8,500}$/.test(key))fail('Enter the API key from Postiz settings.');
  server=server?address(String(server).trim()):'';
  const before=load(ws);
  store(ws,{...before,server,key:'',channels:[],map:server===(before.server||'')?before.map:{}});
  try{
   const channels=await channelsOf(ws,key);
   store(ws,{...load(ws),key,channels});
  }catch(e){store(ws,before);throw e}
  return view(brand);
 }
 // A link to Postiz's sign-in page for one platform, good for an hour.
 async function signIn(brand,integration){
  const ws=open(brand),data=load(ws);
  if(!data.key)fail('Connect Postiz first.',409);
  if(!signInPlatforms.includes(integration))fail('Sign-in is not offered for that platform.');
  let link=null;
  try{
   const r=await fetcher((data.server||baseUrl).replace(/\/+$/,'')+'/public/v1/integrations/connect',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{authorization:data.key,'content-type':'application/json'},body:JSON.stringify({integration})});
   if(r.ok)link=new URL((await r.json()).url);
  }catch{}
  if(!link||!(link.protocol==='https:'||['localhost','127.0.0.1'].includes(link.hostname)&&link.protocol==='http:'))fail('Postiz did not give a sign-in link. Connect the channel inside Postiz, then press Check again.',502);
  return {url:link.href};
 }
 // The send records are kept, so connecting again cannot send the same post twice.
 function disconnect(brand){const ws=open(brand);store(ws,{...load(ws),key:'',channels:[],map:{}});return view(brand)}
 async function map(brand,accountId,channelId){
  const ws=open(brand),account=ws.row.payload.accounts.find(a=>a.id===accountId)??fail('Account no longer exists.',409);
  const data=load(ws);
  if(!data.key)fail('Connect Postiz first.',409);
  if(channelId===''){delete data.map[accountId];store(ws,data);return view(brand)}
  if(posting.view(brand).connections[accountId])fail('Disconnect direct posting for this account first, so a post cannot go out twice.',409);
  const channel=data.channels.find(c=>c.id===channelId);
  if(!channel||!fits(channel,account))fail('Choose a Postiz channel on the same platform as the account.');
  data.map[accountId]=channelId;store(ws,data);return view(brand);
 }
 // The plan, its target and content, or a refusal when the post is not ready to leave the app.
 function ready(ws,planId,accountId){
  const state=ws.row.payload,plan=state.plans.find(p=>p.id===planId),target=plan?.targets.find(t=>t.account===accountId);
  const account=state.accounts.find(a=>a.id===accountId);
  if(!account||!target||target.posted||!['approved','planned'].includes(plan.status))fail('This post is not waiting to be posted.',409);
  if(isPlanStale(state,plan))fail('The content or account changed. Review the plan first.',409);
  return {plan,target,account,content:state.library.find(r=>r.id===target.reference),due:target.at??plan.at};
 }
 async function send(brand,planId,accountId){
  const ws=open(brand),data=load(ws);
  if(!data.key)fail('Connect Postiz first.',409);
  const channel=(await channelsOf(ws,data.key)).find(c=>c.id===data.map[accountId]);
  // Checked after the last wait, so the post is the one the workspace holds now.
  const {target,account,content,due}=ready(ws,planId,accountId);
  if(!channel||!fits(channel,account))fail('Choose a Postiz channel for this account first.',409);
  const assets=(content.media??[]).map(m=>{
   const file=path.join(ws.dir,'media',m.id);
   if(!fs.existsSync(file))fail(m.name+' is missing on this computer.');
   return {name:m.name,type:mediaTypes[m.id.split('.').pop()],bytes:()=>fs.readFileSync(file)};
  });
  // These fetch the file from a web address, which a file on this computer does not have.
  if(assets.length&&/^(facebook|instagram|threads|tiktok|pinterest|slack)/.test(channel.platform)&&/^(localhost|127\.0\.0\.1|postiz)$/.test(new URL(data.server||baseUrl).hostname))
   fail(account.platform+' needs pictures and video at a public web address, which this computer does not have. Post it by hand, or see docs/install.md.',409);
  const text=composeText(content,account.platform),at=Math.max(due,now()+60000);
  const settings={...platformSettings[channel.platform],...(channel.platform.startsWith('instagram')&&{post_type:'post'}),...(channel.platform==='youtube'&&{title:content.label.slice(0,100),type:'public'})};
  const result=await publisher(ws,data.key).schedule({post:{id:planId+':'+accountId,revision:target.revision,content:text,approved:true,assets},channel,date:at,settings});
  if(result.state!=='blocked'&&!result.duplicate){
   const latest=load(ws);
   latest.sent[planId+'|'+accountId]={account:accountId,channel:channel.id,due,at,state:result.state==='accepted'?'QUEUE':'UNKNOWN',...(result.postId&&{postId:result.postId})};
   store(ws,latest);
  }
  return result;
 }
 // Reads what Postiz did with the posts, and marks published ones as posted.
 async function refresh(brand){
  const ws=open(brand),data=load(ws);
  if(!data.key)return view(brand);
  const channels=await channelsOf(ws,data.key),waiting=Object.values(data.sent).filter(s=>s.postId&&s.state!=='PUBLISHED');
  let posts=[];
  if(waiting.length){
   const times=waiting.map(s=>s.at),r=await publisher(ws,data.key).listPosts(Math.min(...times)-DAY,Math.max(...times)+DAY);
   if(r.state!=='accepted')fail(r.detail,502);
   posts=r.posts;
  }
  const latest=load(ws);latest.channels=channels;
  for(const [key,entry] of Object.entries(latest.sent)){
   const post=posts.find(p=>p.id===entry.postId);
   if(!post||!/^[A-Z]{3,20}$/.test(post.state))continue;
   entry.state=post.state;
   const link=String(post.releaseURL??'');
   if(link.startsWith('https://')&&link.length<=500)entry.url=link;
   if(entry.state!=='PUBLISHED')continue;
   const [planId,accountId]=key.split('|');
   try{ws.save({version:ws.row.version+1,payload:applyStudioCommand(ws.row.payload,{type:'posted',id:planId,account:accountId,url:entry.url??''},{now})})}
   catch{/* The plan changed or was already marked; the Postiz record still shows it. */}
  }
  store(ws,latest);return view(brand);
 }

 // WhatsApp: the worker holds the linked sessions, inboxes, wallet, and Meta Cloud API; the app proxies requests to it.
 const settingsOf=()=>readJson(waFile,{reminders:false,reminded:{}});
 async function worker(route,body,headers={},wait=20000){
  if(!waUrl||!waToken)fail('WhatsApp needs the full start (start.cmd or start.sh).',409);
  let r,data;
  try{
   r=await fetcher(waUrl+route,{method:body!==undefined?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(wait),headers:{authorization:'Bearer '+waToken,...(body!==undefined&&{'content-type':'application/json'}),...headers},...(body!==undefined&&{body:JSON.stringify(body)})});
   data=await r.json();
  }catch{fail('The WhatsApp service could not be reached.',502)}
  if(!r.ok&&route!=='/send'&&data?.detail){
   fail(data.detail,[400,402,403,404,409,429,502,503].includes(r.status)?r.status:400);
  }
  return data;
 }
 async function whatsapp(){
  const {reminders,chatLink=null}=settingsOf();
  if(!waUrl||!waToken)return {available:false,status:'unavailable',reminders,chatLink,accounts:[],defaultAccountId:null};
  const s=await worker('/status').catch(()=>null);
  return {
   available:!!s,
   status:s?.status??'unreachable',
   qr:s?.qr??'',
   me:s?.me??'',
   reminders,
   chatLink,
   ...(Array.isArray(s?.accounts)&&{accounts:s.accounts}),
   ...(s?.defaultAccountId!==undefined&&{defaultAccountId:s.defaultAccountId})
  };
 }
 async function link(accept,accountId){
  if(accept!==true)fail('Accept the warning first.');
  await worker('/link',accountId?{accountId}:{});return whatsapp();
 }
 async function unlink(accountId){await worker('/unlink',accountId?{accountId}:{});writeJson(waFile,{...settingsOf(),reminders:false},0o600);return whatsapp()}
 async function setReminders(on){
  if(typeof on!=='boolean')fail('Invalid setting.');
  writeJson(waFile,{...settingsOf(),reminders:on},0o600);return whatsapp();
 }
 // The number and first words of the "chat with us" link that goes on posts.
 async function setChatLink(number,text,accountId){
  number=String(number??'').replace(/[ ()+-]/g,'');
  if(!/^[1-9]\d{6,14}$/.test(number))fail('Enter your number with its country code, such as 91 98765 43210.');
  if(typeof text!=='string'||text.length>300)fail('The first message can have up to 300 characters.');
  writeJson(waFile,{...settingsOf(),chatLink:{number,text:text.trim()}},0o600);
  if(accountId&&waUrl&&waToken){
   await worker('/accounts/update',{accountId,chatLink:{number,text:text.trim()}}).catch(()=>{});
  }
  return whatsapp();
 }
 async function inbox(body){
  const r=await worker('/inbox',body,{},body.file||body.action==='media'?150000:20000);
  if(r.state==='blocked'){
   const code=r.code==='INSUFFICIENT_WALLET_CREDITS'||r.code==='ACCOUNT_ALLOCATION_EXCEEDED'||r.code==='ACCOUNT_MESSAGE_LIMIT_EXCEEDED'?402:r.code==='ACCOUNT_DISCONNECTED'?503:409;
   fail(r.detail,code);
  }
  return r;
 }
 const groups=async accountId=>({groups:(await worker('/groups'+(accountId?'?accountId='+encodeURIComponent(accountId):''))).groups??[]});
 // One post to one chat, after a confirmation that showed both.
 async function sendWhatsApp(brand,{plan:planId,account:accountId,to,waAccountId}){
  const ws=open(brand),{target,account,content}=ready(ws,planId,accountId);
  const chat=String(to??'').trim().replace(/^\+/,'').replace(/(?<=\d)[ ()-]+(?=\d)/g,'');
  if(!/^([1-9]\d{6,14}|\d{5,30}(-\d+)?@g\.us)$/.test(chat))fail('Choose a group, or enter a number with its country code.');
  const text=composeText(content,account.platform);
  if(!text.trim())fail('This post has no text to send.');
  const body={to:chat,text,...(waAccountId&&{accountId:waAccountId})};
  const r=await worker('/send',body,{'idempotency-key':sha([planId,accountId,target.revision,chat,waAccountId||''].filter(Boolean).join('|'))});
  return {result:{state:r.state,detail:r.detail}};
 }
 // Agency multi-account, Meta Cloud API, shared wallet & activity proxy methods
 const agencyOverview=accountId=>worker('/agency/overview'+(accountId?'?accountId='+encodeURIComponent(accountId):''));
 const listAccounts=()=>worker('/accounts');
 const createAccount=data=>worker('/accounts',data??{});
 const updateAccount=data=>worker('/accounts/update',data??{});
 const deleteAccount=data=>worker('/accounts/delete',data??{});
 const connectAccount=data=>worker('/accounts/connect',data??{});
 const disconnectAccount=data=>worker('/accounts/disconnect',data??{});
 const configureMeta=data=>worker('/accounts/meta/configure',data??{});
 const verifyMeta=data=>worker('/accounts/meta/verify',data??{});
 const completeMetaEmbeddedSignup=data=>worker('/accounts/meta/embedded-signup',data??{});
 const metaConfig=()=>worker('/accounts/meta/config');
 const sendTemplate=data=>worker('/accounts/send-template',data??{}, {}, 60000);
 const walletView=()=>worker('/wallet');
 const walletTopUp=data=>worker('/wallet/topup',data??{});
 const walletBasis=data=>worker('/wallet/basis',data??{});
 const walletAllocation=data=>worker('/wallet/allocation',data??{});
 const walletReallocate=data=>worker('/wallet/reallocate',data??{});
 const walletPricing=data=>worker('/wallet/pricing',data??{});
 const activity=({accountId='all',eventType='all',limit=60}={})=>{
  const qs=new URLSearchParams({accountId,eventType,limit:String(limit)}).toString();
  return worker('/activity?'+qs);
 };
 const accountTags=accountId=>worker('/accounts/tags?accountId='+encodeURIComponent(accountId||''));
 const createTag=data=>worker('/accounts/tags/create',data??{});
 const updateTag=data=>worker('/accounts/tags/update',data??{});
 const deleteTag=data=>worker('/accounts/tags/delete',data??{});
 const accountFollowups=({accountId='',status='all',chatId='',flowId='',limit=60}={})=>{
  const qs=new URLSearchParams({accountId,status,chatId,flowId,limit:String(limit)}).toString();
  return worker('/accounts/followups?'+qs);
 };
 const cancelFollowup=data=>worker('/accounts/followups/cancel',data??{});
 const accountExecutions=({accountId='',flowId='',status='all',limit=50}={})=>{
  const qs=new URLSearchParams({accountId,flowId,status,limit:String(limit)}).toString();
  return worker('/accounts/executions?'+qs);
 };
 async function forwardMetaWebhook({method,pathname,search='',rawBody,headers={}}){
  if(!waUrl)return {status:503,contentType:'text/plain',body:'WhatsApp worker unavailable.'};
  const fwdHeaders={};
  if(headers['x-hub-signature-256'])fwdHeaders['x-hub-signature-256']=headers['x-hub-signature-256'];
  if(headers['content-type'])fwdHeaders['content-type']=headers['content-type'];
  try{
   const r=await fetcher(waUrl+pathname+search,{
    method,
    redirect:'error',
    signal:AbortSignal.timeout(20000),
    headers:fwdHeaders,
    ...(method==='POST'&&rawBody&&{body:rawBody})
   });
   return {status:r.status,contentType:r.headers.get('content-type')||'application/json',body:await r.text()};
  }catch{
   return {status:502,contentType:'text/plain',body:'WhatsApp webhook worker unreachable.'};
  }
 }
 // Fixed wording: reminders never carry post text.
 async function remind(){
  const s=settingsOf();
  if(!s.reminders||(await whatsapp()).status!=='open')return;
  const waiting=[],due=[];
  for(const {id:brand} of brands.list()){
   const state=open(brand).row.payload;
   for(const p of state.plans){
    if(p.status==='review')waiting.push(['r',brand,p.id,...p.targets.map(t=>t.revision)].join('|'));
    if(!['approved','planned'].includes(p.status))continue;
    for(const t of p.targets){
     const at=t.at??p.at;
     if(!t.posted&&at<=now()&&at>now()-DAY&&!load(open(brand)).sent[p.id+'|'+t.account])due.push(['d',brand,p.id,t.account,at].join('|'));
    }
   }
  }
  const fresh=list=>list.filter(k=>!s.reminded[k]),a=fresh(waiting),d=fresh(due);
  if(!a.length&&!d.length)return;
  const text=['Content OS',a.length&&a.length+' plan(s) waiting for approval.',d.length&&d.length+' post(s) due now.'].filter(Boolean).join('\n');
  const r=await worker('/send',{to:'self',text},{'idempotency-key':sha([...a,...d].join('|'))});
  // A refusal (not connected, rate limit) is tried again later; an unclear result is not.
  if(r.state==='blocked')return;
  const latest=settingsOf();
  for(const k of [...a,...d])latest.reminded[k]=now();
  for(const [k,at] of Object.entries(latest.reminded))if(at<now()-90*DAY)delete latest.reminded[k];
  writeJson(waFile,latest,0o600);
 }
 // Starts the workflows whose time has come.
 function runSchedules(){
  for(const {id:brand} of brands.list()){
   const ws=open(brand);
   for(const w of ws.row.payload.workflows??[]){
    const slot=w.schedule&&dueSlot(w.schedule,ws.row.payload.prefs.timezone,now());
    if(!slot||w.ran===slot)continue;
    try{ws.save({version:ws.row.version+1,payload:applyStudioCommand(ws.row.payload,{type:'run-scheduled',workflow:w.id},{now})})}
    catch(e){console.error('Scheduled workflow failed: '+e.message)}
   }
  }
 }
 // Workflow messages to the linked number itself, for an hour after the step ran.
 async function sendSteps(){
  const queued=[];
  for(const {id:brand} of brands.list())for(const run of open(brand).row.payload.runs??[])for(const [i,p] of (run.previews??[]).entries())
   if(p.self&&p.at>now()-DAY/24)queued.push({key:['w',brand,run.id,i].join('|'),text:p.text});
  if(!queued.length||(await whatsapp()).status!=='open')return;
  for(const {key,text} of queued){
   if(settingsOf().reminded[key])continue;
   const r=await worker('/send',{to:'self',text},{'idempotency-key':sha(key)});
   if(r.state==='blocked')return;
   const latest=settingsOf();latest.reminded[key]=now();writeJson(waFile,latest,0o600);
  }
 }
 return {protect,view,connect,signIn,disconnect,map,send,refresh,whatsapp,link,unlink,setReminders,setChatLink,inbox,groups,sendWhatsApp,remind,runSchedules,sendSteps,
  agencyOverview,listAccounts,createAccount,updateAccount,deleteAccount,connectAccount,disconnectAccount,
  configureMeta,verifyMeta,completeMetaEmbeddedSignup,metaConfig,sendTemplate,
  walletView,walletTopUp,walletBasis,walletAllocation,walletReallocate,walletPricing,activity,
  accountTags,createTag,updateTag,deleteTag,accountFollowups,cancelFollowup,accountExecutions,forwardMetaWebhook};
}
