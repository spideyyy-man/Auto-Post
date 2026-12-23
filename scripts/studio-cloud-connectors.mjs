// Publishing, WhatsApp and approval-alert adapters. Publishing and WhatsApp are OFF unless fully configured AND enabled:true; dryRun defaults to true.
// Postiz public API: https://docs.postiz.com/public-api. baseUrl is what precedes /public/v1 (self-hosted: https://host/api).

const clean=(state,detail,extra)=>({state,detail,...extra});
// Statuses that mean the server refused before doing anything. Everything else is unknown.
const refused=new Set([400,401,402,403,404,413,422,429]);

// trusted: extra host names the operator allows over plain http (the Postiz container in the local stack).
function safeBase(value,trusted=[]){
 try{
  const u=new URL(value),loopback=['127.0.0.1','[::1]','localhost',...trusted].includes(u.hostname);
  if((u.protocol!=='https:'&&!(u.protocol==='http:'&&loopback))||u.username||u.password||u.search||u.hash)return null;
  return u.href.replace(/\/+$/,'');
 }catch{return null;}
}
const options=extra=>({redirect:'error',signal:AbortSignal.timeout(15000),...extra});

// ledger: Map-like (get/set/delete), may be async; set() returning false means another caller holds the key.
// Pass a persistent one in production: Postiz has no idempotency key, so this record is the only thing that
// stops a second submit of the same revision to the same channel.
// Postiz refuses its own address when a provider reads it back on a self-hosted install, so a file it stored
// on this computer is referred to by its path inside the upload folder, which Postiz reads from disk.
function mediaRef(file){
 const local=/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/uploads(\/.+)$/.exec(file.path);
 return local?{id:'cos-'+file.id,path:local[1]}:{id:file.id,path:file.path};
}
export const postizMedia=['image/jpeg','image/png','image/gif','image/webp','video/mp4'];

export function createPostizPublisher({baseUrl,apiKey,fetcher=fetch,enabled=false,dryRun=true,ledger=new Map(),trusted,media=false}={}){
 const base=safeBase(baseUrl,trusted),on=enabled===true&&!!base&&!!apiKey,live=dryRun===false;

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
 // Postiz requires for that platform (x needs who_can_reply_post, for example). post.assets ({name,type,bytes()})
 // are uploaded first, and only when the publisher was created with media:true.
 async function schedule({post,channel,date,settings={}}={}){
  if(!on)return clean('blocked','Postiz publishing is disabled.');
  if(post?.approved!==true)return clean('blocked','Only an approved post can be scheduled.');
  if(!post.id||!Number.isInteger(post.revision)||typeof post.content!=='string'||!post.content.trim())return clean('blocked','Post needs an id, revision and text.');
  const assets=post.assets??[];
  if(assets.length&&!media)return clean('blocked','Media upload is not supported by this adapter.');
  if(assets.some(f=>!postizMedia.includes(f.type)))return clean('blocked','Postiz takes JPEG, PNG, GIF, WebP and MP4 files only.');
  if(typeof channel?.id!=='string'||!channel.id||!channel.platform||channel.disabled)return clean('blocked','Choose an enabled channel.');
  const at=new Date(date).getTime();
  if(!(at>Date.now()))return clean('blocked','Schedule date must be in the future.');
  const key=JSON.stringify([post.id,post.revision,channel.id]);
  const prior=await ledger.get(key);
  if(prior)return clean(prior.state,'Already submitted or outcome unknown; check Postiz. Not sent again.',{postId:prior.postId,duplicate:true});
  if(!live)return clean('blocked','Dry run; nothing was submitted.',{dryRun:true});
  if(await ledger.set(key,{state:'uncertain'})===false)return clean('uncertain','Another attempt holds this post; check Postiz. Not sent again.',{duplicate:true});
  const unknown=()=>clean('uncertain','Outcome unknown; check the Postiz calendar before any other attempt.');
  const image=[];
  try{
   for(const f of assets){
    const form=new FormData();form.append('file',new Blob([f.bytes()],{type:f.type}),f.name);
    const r=await fetcher(base+'/public/v1/upload',options({method:'POST',signal:AbortSignal.timeout(300000),headers:{authorization:apiKey},body:form}));
    const file=r.ok?await r.json():null;
    if(typeof file?.id!=='string'||typeof file.path!=='string')throw Error();
    image.push(mediaRef(file));
   }
  }catch{await ledger.delete(key);return clean('blocked','Postiz did not take a file. Nothing was scheduled.');}
  try{
   const r=await fetcher(base+'/public/v1/posts',options({method:'POST',headers:{authorization:apiKey,'content-type':'application/json'},
    body:JSON.stringify({type:'schedule',date:new Date(at).toISOString(),shortLink:false,tags:[],posts:[{integration:{id:channel.id},value:[{content:post.content,image}],settings:{...settings,__type:channel.platform}}]})}));
   if(refused.has(r.status)){
    await ledger.delete(key);
    let why='';try{const m=(await r.json())?.msg??'';if(typeof m==='string'&&m)why=' '+m.slice(0,200)}catch{}
    return clean('blocked','Postiz refused the post (HTTP '+r.status+').'+why);
   }
   if(!r.ok)return unknown();
   const body=await r.json(),postId=Array.isArray(body)?body.find(x=>x?.integration===channel.id)?.postId:null;
   if(typeof postId!=='string'||!postId)return unknown();
   await ledger.set(key,{state:'accepted',postId});
   return clean('accepted','Postiz accepted the schedule; publication is not verified.',{postId});
  }catch{return unknown();}
 }
 // What became of scheduled posts: id, state (QUEUE, PUBLISHED, ERROR, DRAFT) and the public address.
 async function listPosts(from,to){
  if(!on)return clean('blocked','Postiz publishing is disabled.',{posts:[]});
  try{
   const r=await fetcher(base+'/public/v1/posts?'+new URLSearchParams({startDate:new Date(from).toISOString(),endDate:new Date(to).toISOString()}),options({method:'GET',headers:{authorization:apiKey}}));
   const body=r.ok?await r.json():null;
   if(!Array.isArray(body?.posts))return clean('blocked','Postiz did not return its posts.',{posts:[]});
   return clean('accepted','Posts listed.',{posts:body.posts});
  }catch{return clean('blocked','Postiz could not be reached.',{posts:[]});}
 }
 return {enabled:on,dryRun:!live,listChannels,schedule,listPosts};
}

// "A plan is waiting for approval" notices. Fixed text, never post content. A channel exists only when the
// deployment configured it; send() never throws.
export function createReviewAlerts({telegramToken,resendKey,brevoKey,from,fetcher=fetch}={}){
 const telegram=/^\d+:[\w-]{20,}$/.test(telegramToken||''),email=!!from&&!!(resendKey||brevoKey);
 const post=(url,headers,body)=>fetcher(url,options({method:'POST',signal:AbortSignal.timeout(5000),headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)}));
 async function send({chatId,to,count}){
  const subject='Content OS: approval needed',text=count+(count===1?' plan is':' plans are')+' waiting for approval. Sign in to review.';
  const jobs=[];
  if(telegram&&chatId)jobs.push(post('https://api.telegram.org/bot'+telegramToken+'/sendMessage',{},{chat_id:chatId,text:'Content OS: '+text}));
  if(email&&to)jobs.push(resendKey
   ?post('https://api.resend.com/emails',{authorization:'Bearer '+resendKey},{from,to:[to],subject,text})
   :post('https://api.brevo.com/v3/smtp/email',{'api-key':brevoKey},{sender:{email:from},to:[{email:to}],subject,textContent:text,htmlContent:'<p>'+text+'</p>'}));
  await Promise.allSettled(jobs);
 }
 return {telegram,email,send};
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
