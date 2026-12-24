// Posting straight from this computer to services with free APIs that need no app review. Off until the user
// connects an account. Credentials stay in posting.json beside the brand's data: never sent to the page,
// never part of a backup. MCP has no way in here.
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import net from 'node:net';
import https from 'node:https';
import {createHash,randomBytes} from 'node:crypto';
import {applyStudioCommand,isPlanStale,mediaTypes} from './studio-cloud-rules.mjs';
import {writeJson} from './studio-local-brands.mjs';

export const postingPlatforms=['LinkedIn','Bluesky','Mastodon','Telegram','Discord'];
const HOUR=3600000;
const fail=(message,code=400)=>{throw Object.assign(Error(message),{code})};
const problem=(status,message)=>Object.assign(Error(message),{status,code:502});

// Addresses on this computer or a private network are refused.
const blocked4=new net.BlockList();
for(const [a,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]])blocked4.addSubnet(a,bits,'ipv4');
const global6=new net.BlockList(),special6=new net.BlockList();
global6.addSubnet('2000::',3,'ipv6');
for(const [a,bits] of [['2001::',23],['2001:db8::',32],['2002::',16]])special6.addSubnet(a,bits,'ipv6');
export const publicAddress=ip=>{const v=net.isIP(ip);return v===4?!blocked4.check(ip):v===6&&global6.check(ip,'ipv6')&&!special6.check(ip,'ipv6')};

// HTTPS only, no redirects, and the address is checked at the moment of connecting, so a name cannot change after a check.
export function safeFetch(url,{method='GET',headers={},body}={},lookup=dns.lookup){
 return new Promise((done,reject)=>{
  const u=new URL(url),refused=()=>Object.assign(Error('That address is not a public server.'),{notSent:true});
  if(u.protocol!=='https:'||net.isIP(u.hostname.replace(/^\[|\]$/g,'')))return reject(refused());
  const guarded=(host,options,cb)=>lookup(host,{all:true},(error,list)=>{
   if(error)return cb(error);
   if(!list.length||list.some(a=>!publicAddress(a.address)))return cb(refused());
   options.all?cb(null,list):cb(null,list[0].address,list[0].family);
  });
  const req=https.request(u,{method,lookup:guarded,agent:false,signal:AbortSignal.timeout(180000),headers:{'user-agent':'content-os',...headers,...(body!==undefined&&{'content-length':Buffer.byteLength(body)})}},res=>{
   const chunks=[];let size=0;
   res.on('data',c=>{if((size+=c.length)>1048576)req.destroy(Error('The reply was too large.'));else chunks.push(c)});
   res.on('error',reject);
   res.on('end',()=>done({status:res.statusCode,ok:res.statusCode>=200&&res.statusCode<300,json:async()=>JSON.parse(Buffer.concat(chunks).toString('utf8'))}));
  });
  req.on('error',reject);req.end(body);
 });
}

const refusals={400:'refused the post',401:'rejected the sign-in details',403:'refused: check the permissions',404:'was not found: check the details',413:'says a file is too large',422:'refused the post',429:'says to slow down; try again later'};
// publish marks the one request that makes the post visible. Only that one can end without a known result.
async function call(ctx,url,options,publish){
 let res;
 try{res=await ctx.fetcher(url,options)}
 catch(e){
  const unsent=!publish||e.notSent||['ENOTFOUND','ECONNREFUSED'].includes(e.code);
  throw problem(unsent?'failed':'uncertain',e.notSent?e.message:unsent?ctx.name+' could not be reached. Nothing was posted.':'The connection to '+ctx.name+' was lost while posting. Check there before posting again.');
 }
 let data=null;try{data=await res.json()}catch{}
 if(!res.ok){
  if(publish&&(res.status>=500||res.status===408))throw problem('uncertain',ctx.name+' returned error '+res.status+'. Check there before posting again.');
  throw problem('failed',ctx.name+' '+(refusals[res.status]||'returned error '+res.status)+'.');
 }
 return {status:res.status,data};
}
const sendJson=(ctx,url,body,publish,headers={})=>call(ctx,url,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)},publish);
async function sendForm(ctx,url,fields,publish,headers={}){
 const form=new FormData();
 for(const [name,value] of fields)typeof value==='string'?form.append(name,value):form.append(name,new Blob([value.bytes],{type:value.type}),value.name);
 const packed=new Response(form);
 return call(ctx,url,{method:'POST',headers:{'content-type':packed.headers.get('content-type'),...headers},body:Buffer.from(await packed.arrayBuffer())},publish);
}
const graphemes=text=>[...new Intl.Segmenter().segment(text)].length;
const isVideo=f=>f.type.startsWith('video/');
const upload=f=>({bytes:f.bytes(),type:f.type,name:f.name});

// Links and hashtags are clickable on Bluesky only when marked, by byte position.
export function facets(text){
 const out=[],at=(start,value,feature)=>{const byteStart=Buffer.byteLength(text.slice(0,start));out.push({index:{byteStart,byteEnd:byteStart+Buffer.byteLength(value)},features:[feature]})};
 for(const m of text.matchAll(/https:\/\/[^\s]+/g)){const url=m[0].replace(/[.,;:!?)\]]+$/,'');at(m.index,url,{$type:'app.bsky.richtext.facet#link',uri:url})}
 for(const m of text.matchAll(/(?<=^|\s)#(?!\d+(?:\s|$))[^\s#.,;:!?]{1,64}/g))at(m.index,m[0],{$type:'app.bsky.richtext.facet#tag',tag:m[0].slice(1)});
 return out;
}

// LinkedIn's self-serve products: sign in with OpenID Connect, then post to the member's own profile.
const linkedInVersion={'x-restli-protocol-version':'2.0.0'};
export const providers={
 LinkedIn:{
  connect(){fail('Use Sign in with LinkedIn to connect this account.')},
  label:c=>c.name,
  problem({text,files}){
   if([...text].length>3000)return 'LinkedIn allows 3000 characters.';
   if(files.some(isVideo))return 'Video is not sent to LinkedIn from here. Post it yourself.';
   if(files.length>9)return 'LinkedIn takes up to 9 pictures from here.';
  },
  async send(c,{text,files},ctx){
   const api='https://api.linkedin.com/v2/',auth={authorization:'Bearer '+c.token,...linkedInVersion},media=[];
   for(const f of files){
    const {data}=await sendJson(ctx,api+'assets?action=registerUpload',{registerUploadRequest:{recipes:['urn:li:digitalmediaRecipe:feedshare-image'],owner:c.person,serviceRelationships:[{relationshipType:'OWNER',identifier:'urn:li:userGeneratedContent'}]}},false,auth);
    const asset=data?.value?.asset,to=data?.value?.uploadMechanism?.['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest']?.uploadUrl;
    let host='';try{const u=new URL(to);if(u.protocol==='https:')host=u.hostname}catch{}
    // The token goes with the file, so only LinkedIn's own servers may receive it.
    if(!asset||!(host==='linkedin.com'||host.endsWith('.linkedin.com')))throw problem('failed','LinkedIn did not accept a picture.');
    await call(ctx,to,{method:'POST',headers:{authorization:auth.authorization,'content-type':f.type},body:f.bytes()});
    media.push({status:'READY',media:asset});
   }
   const {data}=await sendJson(ctx,api+'ugcPosts',{author:c.person,lifecycleState:'PUBLISHED',specificContent:{'com.linkedin.ugc.ShareContent':{shareCommentary:{text},shareMediaCategory:media.length?'IMAGE':'NONE',...(media.length&&{media})}},visibility:{'com.linkedin.ugc.MemberNetworkVisibility':'PUBLIC'}},true,auth);
   return /^urn:li:\w+:\d+$/.test(data?.id??'')?'https://www.linkedin.com/feed/update/'+data.id+'/':'';
  }
 },
 Bluesky:{
  connect({handle,appPassword}){
   handle=String(handle??'').trim().replace(/^@/,'').toLowerCase();
   if(!/^([a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(handle))fail('Enter your handle, such as name.bsky.social.');
   // Only the app password shape is taken, so the real account password is never stored.
   appPassword=String(appPassword??'').trim();
   if(!/^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/i.test(appPassword))fail('Enter an app password (xxxx-xxxx-xxxx-xxxx) from Bluesky settings, not your account password.');
   return {handle,appPassword};
  },
  label:c=>'@'+c.handle,
  problem({text,files}){
   if(graphemes(text)>300)return 'Bluesky allows 300 characters, including the link.';
   const videos=files.filter(isVideo);
   if(videos.length?files.length>1||videos[0].type!=='video/mp4':files.length>4)return 'Bluesky takes up to 4 pictures, or 1 MP4 video.';
   if(files.some(f=>!isVideo(f)&&f.size>2000000))return 'Bluesky pictures can be up to 2 MB each.';
  },
  async send(c,{text,files},ctx){
   const api='https://bsky.social/xrpc/';
   const {data:session}=await sendJson(ctx,api+'com.atproto.server.createSession',{identifier:c.handle,password:c.appPassword});
   if(!session?.accessJwt||!session.did)throw problem('failed','Bluesky sign-in failed.');
   const auth={authorization:'Bearer '+session.accessJwt},blobs=[];
   for(const f of files){
    const {data}=await call(ctx,api+'com.atproto.repo.uploadBlob',{method:'POST',headers:{...auth,'content-type':f.type},body:f.bytes()});
    if(!data?.blob)throw problem('failed','Bluesky did not accept a file.');
    blobs.push(data.blob);
   }
   const marks=facets(text),embed=!blobs.length?null:isVideo(files[0])?{$type:'app.bsky.embed.video',video:blobs[0]}:{$type:'app.bsky.embed.images',images:blobs.map(image=>({image,alt:''}))};
   const {data}=await sendJson(ctx,api+'com.atproto.repo.createRecord',{repo:session.did,collection:'app.bsky.feed.post',record:{$type:'app.bsky.feed.post',text,createdAt:new Date(ctx.now()).toISOString(),...(marks.length&&{facets:marks}),...(embed&&{embed})}},true,auth);
   const key=data?.uri?.split('/').pop();
   return key&&/^[\w.~-]+$/.test(key)?'https://bsky.app/profile/'+c.handle+'/post/'+key:'';
  }
 },
 Mastodon:{
  connect({instance,token}){
   instance=String(instance??'').trim();token=String(token??'').trim();
   let url=null;try{url=new URL(/^https?:/i.test(instance)?instance:'https://'+instance)}catch{}
   const host=url?.hostname||'';
   if(url?.protocol!=='https:'||url.username||url.password||url.port||net.isIP(host)||!/\.[a-z][a-z0-9-]+$/.test(host)||/\.(localhost|local|internal|lan|home|arpa)$/.test(host))fail('Enter your server, such as mastodon.social. It must be a public https address.');
   if(!/^[\w-]{20,200}$/.test(token))fail('Enter the access token of an application with write:statuses and write:media.');
   return {instance:url.origin,token};
  },
  label:c=>new URL(c.instance).hostname,
  problem({files}){if(files.length>4)return 'Mastodon takes up to 4 files.'},
  async send(c,{text,files,key},ctx){
   const auth={authorization:'Bearer '+c.token},ids=[];
   for(const f of files){
    let {status,data}=await sendForm(ctx,c.instance+'/api/v2/media',[['file',upload(f)]],false,auth);
    const id=data?.id;if(!/^[\w-]{1,64}$/.test(id??''))throw problem('failed','Mastodon did not accept a file.');
    // Large files are processed after the upload; the post must wait for that.
    for(let tries=0;status===202||status===206;tries++){
     if(tries>=90)throw problem('failed','Mastodon is still processing a file. Nothing was posted; try again later.');
     await ctx.wait(2000);
     ({status}=await call(ctx,c.instance+'/api/v1/media/'+id,{headers:auth}));
    }
    ids.push(id);
   }
   const {data}=await sendJson(ctx,c.instance+'/api/v1/statuses',{status:text,...(ids.length&&{media_ids:ids})},true,{...auth,'idempotency-key':createHash('sha256').update(key+text).digest('hex')});
   return typeof data?.url==='string'?data.url:'';
  }
 },
 Telegram:{
  connect({botToken,chat}){
   botToken=String(botToken??'').trim();chat=String(chat??'').trim();
   if(!/^\d{5,20}:[\w-]{30,100}$/.test(botToken))fail('Enter the bot token that @BotFather gave you.');
   if(!/^(@[A-Za-z]\w{3,31}|-?\d{5,20})$/.test(chat))fail('Enter the channel as @channelname, or its numeric id.');
   return {botToken,chat};
  },
  label:c=>c.chat,
  problem({text,files}){
   if(files.length&&text.length>1024)return 'Telegram allows 1024 characters under a picture or video.';
   if(text.length>4096)return 'Telegram allows 4096 characters.';
   if(files.some(f=>f.size>(isVideo(f)||f.type==='image/gif'?50:10)*1048576))return 'Telegram takes pictures up to 10 MB and videos up to 50 MB from a bot.';
   if(files.some(f=>isVideo(f)&&f.type!=='video/mp4'))return 'Telegram plays MP4 video only.';
   if(files.length>1&&files.some(f=>f.type==='image/gif'))return 'A GIF must be posted on its own on Telegram.';
  },
  async send(c,{text,files},ctx){
   const api='https://api.telegram.org/bot'+c.botToken+'/';
   const kind=f=>isVideo(f)?'video':f.type==='image/gif'?'animation':'photo';
   let reply;
   if(!files.length)reply=await sendJson(ctx,api+'sendMessage',{chat_id:c.chat,text},true);
   else if(files.length===1){
    const k=kind(files[0]);
    reply=await sendForm(ctx,api+'send'+k[0].toUpperCase()+k.slice(1),[['chat_id',c.chat],['caption',text],[k,upload(files[0])]],true);
   }else reply=await sendForm(ctx,api+'sendMediaGroup',[['chat_id',c.chat],['media',JSON.stringify(files.map((f,i)=>({type:kind(f),media:'attach://f'+i,...(!i&&text&&{caption:text})})))],...files.map((f,i)=>['f'+i,upload(f)])],true);
   const id=[reply.data?.result].flat()[0]?.message_id;
   return c.chat.startsWith('@')&&Number.isSafeInteger(id)?'https://t.me/'+c.chat.slice(1)+'/'+id:'';
  }
 },
 Discord:{
  connect({webhook}){
   webhook=String(webhook??'').trim();
   if(!/^https:\/\/discord\.com\/api\/webhooks\/\d{5,25}\/[\w-]{20,200}$/.test(webhook))fail('Paste a webhook address that starts with https://discord.com/api/webhooks/.');
   return {webhook};
  },
  label:c=>'webhook ending '+c.webhook.slice(-4),
  problem({text,files}){
   if([...text].length>2000)return 'Discord allows 2000 characters.';
   if(files.length>10||files.reduce((n,f)=>n+f.size,0)>10*1048576)return 'Discord takes up to 10 MB of files in one webhook message.';
  },
  async send(c,{text,files},ctx){
   // No mentions: a post must not ping a whole server.
   const message={content:text,allowed_mentions:{parse:[]}},url=c.webhook+'?wait=true';
   if(files.length)await sendForm(ctx,url,[['payload_json',JSON.stringify(message)],...files.map((f,i)=>['files['+i+']',upload(f)])],true);
   else await sendJson(ctx,url,message,true);
   return '';
  }
 }
};

// The text for the platform, with the link added when the text does not already hold it.
export function composeText(r,platform){
 const text=(r.variants&&Object.hasOwn(r.variants,platform)?r.variants[platform]:r.text)??'';
 return r.link&&!text.includes(r.link)?(text?text+'\n\n':'')+r.link:text;
}

export function createPosting({brands,fetcher=safeFetch,now=Date.now,wait=ms=>new Promise(done=>setTimeout(done,ms))}){
 const sending=new Set(),signIns=new Map();let ticking=false;
 const fileOf=ws=>path.join(ws.dir,'posting.json');
 // An unreadable file throws: starting over would forget what was already sent.
 const load=ws=>fs.existsSync(fileOf(ws))?JSON.parse(fs.readFileSync(fileOf(ws),'utf8')):{connections:{},log:{}};
 const store=(ws,data)=>writeJson(fileOf(ws),data,0o600);
 const open=id=>brands.workspace(id)??fail('This brand does not exist.',404);
 const account=(ws,id)=>ws.row.payload.accounts.find(a=>a.id===id)??fail('Account no longer exists.',409);
 const connectionFor=(data,a)=>Object.hasOwn(data.connections,a.id)&&data.connections[a.id].platform===a.platform?data.connections[a.id]:null;

 function view(brand){
  const ws=open(brand),data=load(ws),connections={},log={};
  for(const a of ws.row.payload.accounts){
   const c=connectionFor(data,a);
   if(!c)continue;
   const expired=Boolean(c.expires&&c.expires<=now());
   connections[a.id]={platform:c.platform,name:providers[c.platform].label(c)+(expired?' (sign-in expired)':''),auto:c.auto,...(expired&&{expired})};
  }
  // A claim still marked as sending after a restart has no known result.
  for(const [key,entry] of Object.entries(data.log))log[key]=entry.status==='sending'&&!sending.has(brand+'|'+key)?{...entry,status:'uncertain',detail:'The app stopped while posting. Check there before posting again.'}:entry;
  return {connections,log};
 }
 function connect(brand,id,fields){
  const ws=open(brand),a=account(ws,id);
  if(!postingPlatforms.includes(a.platform))fail('Direct posting is not offered for '+a.platform+'.');
  const data=load(ws);
  // Connections of deleted accounts are dropped, with their secrets.
  for(const key of Object.keys(data.connections))if(!ws.row.payload.accounts.some(x=>x.id===key))delete data.connections[key];
  data.connections[id]={...providers[a.platform].connect(fields??{}),platform:a.platform,auto:false,autoSince:null};
  store(ws,data);return view(brand);
 }
 // Returns the address to open. The reply comes back to redirect with the same state, once, within ten minutes.
 function startSignIn(brand,id,fields,redirect){
  const ws=open(brand),a=account(ws,id);
  if(a.platform!=='LinkedIn')fail('Sign-in is offered for LinkedIn only.');
  const clientId=String(fields?.clientId??'').trim(),clientSecret=String(fields?.clientSecret??'').trim();
  if(!/^[\w-]{8,40}$/.test(clientId))fail('Enter the Client ID from your LinkedIn app.');
  if(!/^[\w.=+\/-]{8,200}$/.test(clientSecret))fail('Enter the Client Secret from your LinkedIn app.');
  for(const [key,s] of signIns)if(s.until<now())signIns.delete(key);
  const state=randomBytes(24).toString('base64url');
  signIns.set(state,{brand,id,clientId,clientSecret,redirect,until:now()+600000});
  return 'https://www.linkedin.com/oauth/v2/authorization?'+new URLSearchParams({response_type:'code',client_id:clientId,redirect_uri:redirect,state,scope:'openid profile w_member_social'});
 }
 async function finishSignIn({state,code,error}){
  const s=signIns.get(state);signIns.delete(state);
  if(!s||s.until<now())fail('This sign-in link is old or was already used. Press Connect again.');
  if(error||!code)fail('LinkedIn sign-in was cancelled or refused.');
  const ctx={fetcher,wait,now,name:'LinkedIn'};
  let token,who;
  try{
   token=(await call(ctx,'https://www.linkedin.com/oauth/v2/accessToken',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:String(new URLSearchParams({grant_type:'authorization_code',code,client_id:s.clientId,client_secret:s.clientSecret,redirect_uri:s.redirect}))})).data;
   who=(await call(ctx,'https://api.linkedin.com/v2/userinfo',{headers:{authorization:'Bearer '+token?.access_token}})).data;
  }catch{fail('LinkedIn did not complete the sign-in. Check the Client ID, the Client Secret and the redirect URL.')}
  if(!token?.access_token||!/^[\w-]{1,100}$/.test(who?.sub??''))fail('LinkedIn did not complete the sign-in.');
  const ws=open(s.brand);account(ws,s.id);
  const data=load(ws);
  data.connections[s.id]={platform:'LinkedIn',token:token.access_token,person:'urn:li:person:'+who.sub,name:String(who.name||'LinkedIn member').slice(0,100),expires:now()+(Number(token.expires_in)||0)*1000,auto:false,autoSince:null};
  store(ws,data);
 }
 function disconnect(brand,id){const ws=open(brand),data=load(ws);delete data.connections[id];store(ws,data);return view(brand)}
 function setAuto(brand,id,on){
  const ws=open(brand),data=load(ws),c=connectionFor(data,account(ws,id));
  if(!c)fail('Connect this account first.',409);
  if(typeof on!=='boolean')fail('Invalid setting.');
  c.auto=on;c.autoSince=on?now():null;store(ws,data);return view(brand);
 }
 function autoOff(brand){
  const ws=open(brand);if(!fs.existsSync(fileOf(ws)))return;
  const data=load(ws);for(const c of Object.values(data.connections)){c.auto=false;c.autoSince=null}store(ws,data);
 }

 // Everything from the checks to the saved claim runs without pausing, so one post cannot be claimed twice.
 async function send(brand,{plan:planId,account:accountId,again=false,auto=false}){
  const ws=open(brand),state=ws.row.payload,a=account(ws,accountId),data=load(ws),c=connectionFor(data,a);
  if(!c)fail('Connect this account in Settings first.',409);
  if(c.expires&&c.expires<=now())fail('The sign-in expired. Connect this account again in Settings.',409);
  const plan=state.plans.find(p=>p.id===planId),target=plan?.targets.find(t=>t.account===accountId);
  if(!target||target.posted||!(auto?['approved']:['approved','planned']).includes(plan.status))fail('This post is not waiting to be posted.',409);
  if(isPlanStale(state,plan))fail('The content or account changed. Review the plan first.',409);
  const due=target.at??plan.at;
  if(auto&&!(c.auto&&due<=now()&&due>=now()-HOUR&&due>c.autoSince))fail('Not due for automatic posting.',409);
  const key=planId+'|'+accountId,flight=brand+'|'+key,prior=data.log[key];
  if(sending.has(flight))fail('This post is being sent now.',409);
  if(prior?.status==='sent')fail('This post was already sent.',409);
  // By itself the app sends once. After a definite failure it tries again only when the time was changed.
  if(prior&&auto&&(prior.status!=='failed'||prior.due===due))fail('Already tried.',409);
  if(prior&&!auto&&prior.status!=='failed'&&!again)fail('It is not known whether this was posted. Check there first.',409);
  const provider=providers[c.platform],r=state.library.find(x=>x.id===target.reference);
  const finish=(status,detail,url='')=>{
   const latest=load(ws);latest.log[key]={status,at:now(),due,account:accountId,...(detail&&{detail}),...(url&&{url})};store(ws,latest);return latest.log[key];
  };
  let text,files;
  try{
   text=composeText(r,c.platform);
   files=(r.media??[]).map(m=>{
    const file=path.join(ws.dir,'media',m.id);
    if(!fs.existsSync(file))fail(m.name+' is missing on this computer.');
    return {name:m.name,type:mediaTypes[m.id.split('.').pop()],size:fs.statSync(file).size,bytes:()=>fs.readFileSync(file)};
   });
   if(!text.trim()&&!files.length)fail('This post has nothing to send.');
   const wrong=provider.problem({text,files});if(wrong)fail(wrong);
  }catch(e){
   // Nothing was sent. An automatic post records why, so the reason is on screen.
   if(auto)finish('failed',e.message);
   throw e;
  }
  sending.add(flight);
  try{
   finish('sending');
   let url;
   try{url=await provider.send(c,{text,files,key},{fetcher,wait,now,name:c.platform})}
   catch(e){return finish(e.status??'uncertain',e.status?e.message:'Something went wrong while posting. Check there before posting again.')}
   const link=url.startsWith('https://')&&url.length<=500?url:'';
   const result=finish('sent','',link);
   try{ws.save({version:ws.row.version+1,payload:applyStudioCommand(ws.row.payload,{type:'posted',id:planId,account:accountId,url:link},{now})})}
   catch{return finish('sent','Sent, but the plan changed meanwhile, so it is not marked as posted.',link)}
   return result;
  }finally{sending.delete(flight)}
 }

 // Sends what is due for accounts that have automatic posting on.
 async function tick(){
  if(ticking)return;ticking=true;
  try{
   for(const {id:brand} of brands.list()){
    try{
     const ws=open(brand);if(!fs.existsSync(fileOf(ws)))continue;
     const data=load(ws);
     const due=ws.row.payload.plans.filter(p=>p.status==='approved').flatMap(p=>p.targets.filter(t=>!t.posted&&data.connections[t.account]?.auto&&(t.at??p.at)<=now()&&(t.at??p.at)>=now()-HOUR).map(t=>({plan:p.id,account:t.account})));
     // Refusals are expected here: already sent, stale, or due before the switch was turned on.
     for(const item of due)await send(brand,{...item,auto:true}).catch(()=>{});
    }catch(e){console.error('Automatic posting skipped a brand: '+e.message)}
   }
  }finally{ticking=false}
 }
 return {view,connect,startSignIn,finishSignIn,disconnect,setAuto,autoOff,send,tick};
}
