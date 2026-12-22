// Publishing and WhatsApp notification adapters. OFF unless fully configured AND enabled:true; dryRun defaults to true.
// Postiz public API: https://docs.postiz.com/public-api. baseUrl is what precedes /public/v1 (self-hosted: https://host/api).

const clean=(state,detail,extra)=>({state,detail,...extra});
// Statuses that mean the server refused before doing anything. Everything else is unknown.
const refused=new Set([400,401,402,403,404,413,422,429]);

function safeBase(value){
 try{
  const u=new URL(value),loopback=['127.0.0.1','[::1]','localhost'].includes(u.hostname);
  if((u.protocol!=='https:'&&!(u.protocol==='http:'&&loopback))||u.username||u.password||u.search||u.hash)return null;
  return u.href.replace(/\/+$/,'');
 }catch{return null;}
}
const options=extra=>({redirect:'error',signal:AbortSignal.timeout(15000),...extra});

// ledger: Map-like (get/set/delete). Pass a persistent one in production: Postiz has no idempotency key,
// so this record is the only thing that stops a second submit of the same revision to the same channel.
export function createPostizPublisher({baseUrl,apiKey,fetcher=fetch,enabled=false,dryRun=true,ledger=new Map()}={}){
 const base=safeBase(baseUrl),on=enabled===true&&!!base&&!!apiKey,live=dryRun===false;

 async function listChannels(){
  if(!on)return clean('blocked','Postiz publishing is disabled.',{channels:[]});
  try{
   const r=await fetcher(base+'/public/v1/integrations',options({method:'GET',headers:{authorization:apiKey}}));
   const list=r.ok?await r.json():null;
   if(!Array.isArray(list))return clean('blocked','Postiz did not return a channel list.',{channels:[]});
   return clean('accepted','Channels listed.',{channels:list.filter(x=>typeof x?.id==='string').map(x=>({id:x.id,name:String(x.name||'Channel').slice(0,120),platform:String(x.identifier||''),disabled:!!x.disabled}))});
  }catch{return clean('blocked','Postiz could not be reached.',{channels:[]});}
 }

 // post: {id,revision,content,approved:true}. channel: an entry from listChannels(). settings: provider fields
 // Postiz requires for that platform (x needs who_can_reply_post, for example). Text only.
 async function schedule({post,channel,date,settings={}}={}){
  if(!on)return clean('blocked','Postiz publishing is disabled.');
  if(post?.approved!==true)return clean('blocked','Only an approved post can be scheduled.');
  if(!post.id||!Number.isInteger(post.revision)||typeof post.content!=='string'||!post.content.trim())return clean('blocked','Post needs an id, revision and text.');
  if(post.assets?.length)return clean('blocked','Media upload is not supported by this adapter.');
  if(typeof channel?.id!=='string'||!channel.id||!channel.platform||channel.disabled)return clean('blocked','Choose an enabled channel.');
  const at=Date.parse(date);
  if(!(at>Date.now()))return clean('blocked','Schedule date must be in the future.');
  const key=JSON.stringify([post.id,post.revision,channel.id]);
  const prior=ledger.get(key);
  if(prior)return clean(prior.state,'Already submitted or outcome unknown; check Postiz. Not sent again.',{postId:prior.postId,duplicate:true});
  if(!live)return clean('blocked','Dry run; nothing was submitted.',{dryRun:true});
  ledger.set(key,{state:'uncertain'});
  const unknown=()=>clean('uncertain','Outcome unknown; check the Postiz calendar before any other attempt.');
  try{
   const r=await fetcher(base+'/public/v1/posts',options({method:'POST',headers:{authorization:apiKey,'content-type':'application/json'},
    body:JSON.stringify({type:'schedule',date:new Date(at).toISOString(),shortLink:false,tags:[],posts:[{integration:{id:channel.id},value:[{content:post.content,image:[]}],settings:{...settings,__type:channel.platform}}]})}));
   if(refused.has(r.status)){ledger.delete(key);return clean('blocked','Postiz refused the post (HTTP '+r.status+').');}
   if(!r.ok)return unknown();
   const body=await r.json(),postId=Array.isArray(body)?body.find(x=>x?.integration===channel.id)?.postId:null;
   if(typeof postId!=='string'||!postId)return unknown();
   ledger.set(key,{state:'accepted',postId});
   return clean('accepted','Postiz accepted the schedule; publication is not verified.',{postId});
  }catch{return unknown();}
 }
 return {enabled:on,dryRun:!live,listChannels,schedule};
}

// Talks to workers/whatsapp. key makes a repeat call safe; this function itself never retries.
export function createWhatsAppNotifier({baseUrl,token,fetcher=fetch,enabled=false,dryRun=true}={}){
 const base=safeBase(baseUrl),on=enabled===true&&!!base&&!!token,live=dryRun===false;
 async function notify({to,text,key}={}){
  if(!on)return clean('blocked','WhatsApp notification is disabled.');
  if(!/^[1-9]\d{6,14}$/.test(to||'')||typeof text!=='string'||!text.trim()||text.length>3000||!/^[\w-]{8,100}$/.test(key||''))return clean('blocked','Invalid notification.');
  if(!live)return clean('blocked','Dry run; nothing was sent.',{dryRun:true});
  try{
   const r=await fetcher(base+'/send',options({method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json','idempotency-key':key},body:JSON.stringify({to,text})}));
   const body=await r.json();
   if(r.ok&&body?.state==='accepted'&&typeof body.messageId==='string')return clean('accepted','WhatsApp accepted the message; delivery is not verified.',{messageId:body.messageId});
   if(!r.ok&&body?.state==='blocked')return clean('blocked','The worker refused the message (HTTP '+r.status+').');
  }catch{}
  return clean('uncertain','Outcome unknown; check the chat before sending again.');
 }
 return {enabled:on,dryRun:!live,notify};
}
