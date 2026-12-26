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
import {seal,unseal,writeJson} from './studio-local-brands.mjs';

export const postingPlatforms=['LinkedIn','Facebook','Instagram','YouTube','Bluesky','Mastodon','Telegram','Discord'];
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

// A large video needs longer than a text post: three minutes, plus time to upload at 100 KB a second.
export const sendTimeout=bytes=>180000+Math.ceil(bytes/100);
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
  const req=https.request(u,{method,lookup:guarded,agent:false,signal:AbortSignal.timeout(sendTimeout(body===undefined?0:Buffer.byteLength(body))),headers:{'user-agent':'content-os',...headers,...(body!==undefined&&{'content-length':Buffer.byteLength(body)})}},res=>{
   const chunks=[];let size=0;
   res.on('data',c=>{if((size+=c.length)>1048576)req.destroy(Error('The reply was too large.'));else chunks.push(c)});
   res.on('error',reject);
   res.on('end',()=>done({status:res.statusCode,ok:res.statusCode>=200&&res.statusCode<300,headers:{get:name=>res.headers[name]??null},text:async()=>Buffer.concat(chunks).toString('utf8')}));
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
 // An event stream carries the same JSON after "data:"; the answer is the last one.
 let data=null;try{const raw=await res.text();data=JSON.parse(/event-stream/.test(res.headers.get('content-type'))?raw.split(/\r?\n/).filter(l=>l.startsWith('data:')).at(-1).slice(5):raw)}catch{}
 if(!res.ok){
  if(publish&&(res.status>=500||res.status===408))throw problem('uncertain',ctx.name+' returned error '+res.status+'. Check there before posting again.');
  throw Object.assign(problem('failed',ctx.name+' '+(refusals[res.status]||'returned error '+res.status)+'.'),{http:res.status,data});
 }
 return {status:res.status,data,headers:res.headers};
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

// Meta and Google: the user's own developer app. Instagram and Facebook share one Meta app.
const GRAPH='https://graph.facebook.com/v27.0/';
const form=(ctx,url,token,fields,publish)=>sendForm(ctx,url,fields,publish,{authorization:'OAuth '+token});
const read=async(ctx,url,token)=>(await call(ctx,url,{headers:{authorization:'OAuth '+token}})).data;
const urlEncoded=(ctx,url,fields)=>call(ctx,url,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:String(new URLSearchParams(fields))});
const graphId=(data,name)=>{const id=data?.id;if(!/^\d[\d_]{0,60}$/.test(id??''))throw problem('failed',name+' did not accept a file.');return id};
const metaSignIn=(scope,pick)=>({
 id:/^\d{5,25}$/,
 authorize:(s,state)=>'https://www.facebook.com/v27.0/dialog/oauth?'+new URLSearchParams({response_type:'code',client_id:s.clientId,redirect_uri:s.redirect,state,scope}),
 async finish(code,s,ctx){
  const app={client_id:s.clientId,client_secret:s.clientSecret};
  const short=(await urlEncoded(ctx,GRAPH+'oauth/access_token',{...app,redirect_uri:s.redirect,code})).data?.access_token;
  // Page tokens taken from a long-lived user token do not expire on a timer.
  const long=(await urlEncoded(ctx,GRAPH+'oauth/access_token',{...app,grant_type:'fb_exchange_token',fb_exchange_token:short})).data?.access_token;
  const pages=(await read(ctx,GRAPH+'me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=100',long))?.data??[];
  return pick(pages);
 }
});
// One connection for each Page. With several, the return page asks which.
function perPage(pages,what,connection){
 if(!pages.length)fail('No '+what+' was found. Allow your Page on the Facebook screen, then connect again.');
 return pages.map(connection);
}
const GOOGLE_TOKEN='https://oauth2.googleapis.com/token';
const mastodonScope='read:accounts write:statuses write:media';
export function mastodonServer(instance){
 instance=String(instance??'').trim().replace(/^@?[^@/\s]+@/,'');
 let url=null;try{url=new URL(/^https?:/i.test(instance)?instance:'https://'+instance)}catch{}
 const host=url?.hostname||'';
 if(url?.protocol!=='https:'||url.username||url.password||url.port||net.isIP(host)||!/\.[a-z][a-z0-9-]+$/.test(host)||/\.(localhost|local|internal|lan|home|arpa)$/.test(host))fail('Enter your server, such as mastodon.social. It must be a public https address.');
 return url.origin;
}
// Developer keys are typed once and serve every account and brand. Facebook and Instagram share one Meta app.
// Google's desktop clients are public by design, so a build may carry one (desktop/payload.mjs): then nobody sets anything up.
const builtIn=()=>{const {COS_GOOGLE_CLIENT_ID:clientId,COS_GOOGLE_CLIENT_SECRET:clientSecret}=process.env;return clientId&&clientSecret?{google:{clientId,clientSecret}}:{}};
const appOf={LinkedIn:'linkedin',Facebook:'meta',Instagram:'meta',YouTube:'google'};
export const providers={
 LinkedIn:{
  connect(){fail('Use Sign in with LinkedIn to connect this account.')},
  label:c=>c.name,
  signIn:{
   id:/^[\w-]{8,40}$/,
   authorize:(s,state)=>'https://www.linkedin.com/oauth/v2/authorization?'+new URLSearchParams({response_type:'code',client_id:s.clientId,redirect_uri:s.redirect,state,scope:'openid profile w_member_social'}),
   async finish(code,s,ctx){
    const token=(await urlEncoded(ctx,'https://www.linkedin.com/oauth/v2/accessToken',{grant_type:'authorization_code',code,client_id:s.clientId,client_secret:s.clientSecret,redirect_uri:s.redirect})).data;
    const who=(await call(ctx,'https://api.linkedin.com/v2/userinfo',{headers:{authorization:'Bearer '+token?.access_token}})).data;
    if(!token?.access_token||!/^[\w-]{1,100}$/.test(who?.sub??''))fail('LinkedIn did not complete the sign-in.');
    return {token:token.access_token,person:'urn:li:person:'+who.sub,name:String(who.name||'LinkedIn member').slice(0,100),expires:ctx.now()+(Number(token.expires_in)||0)*1000};
   }
  },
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
 Facebook:{
  connect(){fail('Use Sign in with Facebook to connect this account.')},
  label:c=>c.name,
  signIn:metaSignIn('pages_show_list,pages_read_engagement,pages_manage_posts',pages=>perPage(pages,'Facebook Page',p=>({page:p.id,token:p.access_token,name:String(p.name).slice(0,100)}))),
  problem({files}){
   if(files.some(isVideo)&&files.length>1)return 'Facebook takes one video, or up to 10 pictures, from here.';
   if(files.length>10)return 'Facebook takes up to 10 pictures from here.';
  },
  async send(c,{text,files},ctx){
   const page=GRAPH+c.page+'/',site='https://www.facebook.com/';
   if(files.length&&isVideo(files[0])){
    const {data}=await form(ctx,page+'videos',c.token,[['description',text],['source',upload(files[0])]],true);
    return data?.id?site+c.page+'/videos/'+data.id:'';
   }
   let reply;
   if(files.length===1)reply=await form(ctx,page+'photos',c.token,[['caption',text],['source',upload(files[0])]],true);
   else{
    const ids=[];
    for(const f of files)ids.push(graphId((await form(ctx,page+'photos',c.token,[['published','false'],['source',upload(f)]])).data,'Facebook'));
    reply=await form(ctx,page+'feed',c.token,[['message',text],...ids.map((id,i)=>['attached_media['+i+']',JSON.stringify({media_fbid:id})])],true);
   }
   const id=reply.data?.post_id??reply.data?.id;
   return /^\d+_\d+$/.test(id??'')?site+id:'';
  }
 },
 Instagram:{
  connect(){fail('Use Sign in with Facebook to connect this account.')},
  label:c=>c.name,
  signIn:metaSignIn('pages_show_list,pages_read_engagement,pages_manage_posts,instagram_basic,instagram_content_publish',pages=>perPage(pages.filter(p=>p.instagram_business_account),'Page with a linked Instagram Business or Creator account',p=>{
   const ig=p.instagram_business_account;
   return {ig:ig.id,page:p.id,token:p.access_token,name:'@'+String(ig.username||p.name).slice(0,100)};
  })),
  problem({text,files}){
   if(!files.length)return 'Instagram needs a picture or a video.';
   if([...text].length>2200)return 'Instagram allows 2200 characters.';
   if(files.some(isVideo)&&files.length>1)return 'Instagram takes one video, or up to 10 pictures, from here.';
   if(files.length>10)return 'Instagram takes up to 10 pictures from here.';
   if(files.some(f=>f.type==='image/gif'))return 'Instagram does not take GIF files.';
  },
  async send(c,{text,files},ctx){
   const media=GRAPH+c.ig+'/media';
   const container=async fields=>graphId((await form(ctx,media,c.token,fields)).data,'Instagram');
   // Instagram fetches pictures from a web address. An unpublished photo on the linked Page provides one.
   const address=async f=>{
    const photo=graphId((await form(ctx,GRAPH+c.page+'/photos',c.token,[['published','false'],['source',upload(f)]])).data,'Facebook');
    const url=(await read(ctx,GRAPH+photo+'?fields=images',c.token))?.images?.[0]?.source;
    if(!String(url).startsWith('https://'))throw problem('failed','Facebook did not give an address for a picture.');
    return url;
   };
   let id;
   if(isVideo(files[0])){
    id=await container([['media_type','REELS'],['upload_type','resumable'],['caption',text]]);
    const bytes=files[0].bytes();
    await call(ctx,'https://rupload.facebook.com/ig-api-upload/v27.0/'+id,{method:'POST',headers:{authorization:'OAuth '+c.token,offset:'0',file_size:String(bytes.length)},body:bytes});
   }else if(files.length===1)id=await container([['image_url',await address(files[0])],['caption',text]]);
   else{
    const children=[];
    for(const f of files)children.push(await container([['image_url',await address(f)],['is_carousel_item','true']]));
    id=await container([['media_type','CAROUSEL'],['children',children.join(',')],['caption',text]]);
   }
   for(let tries=0;;tries++){
    const status=(await read(ctx,GRAPH+id+'?fields=status_code',c.token))?.status_code;
    if(status==='FINISHED')break;
    if(status!=='IN_PROGRESS'||tries>=100)throw problem('failed','Instagram could not process the file. Nothing was posted.');
    await ctx.wait(3000);
   }
   const done=graphId((await form(ctx,GRAPH+c.ig+'/media_publish',c.token,[['creation_id',id]],true)).data,'Instagram');
   // The post is out; a missing link must not turn that into a failure.
   const link=await read(ctx,GRAPH+done+'?fields=permalink',c.token).catch(()=>null);
   return link?.permalink??'';
  }
 },
 YouTube:{
  connect(){fail('Use Sign in with Google to connect this account.')},
  label:c=>c.name,
  signIn:{
   id:/^[\w-]{5,100}\.apps\.googleusercontent\.com$/,
   authorize:(s,state)=>'https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({response_type:'code',client_id:s.clientId,redirect_uri:s.redirect,state,access_type:'offline',prompt:'consent',code_challenge:createHash('sha256').update(s.verifier).digest('base64url'),code_challenge_method:'S256',scope:'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly'}),
   async finish(code,s,ctx){
    const t=(await urlEncoded(ctx,GOOGLE_TOKEN,{grant_type:'authorization_code',code,code_verifier:s.verifier,client_id:s.clientId,client_secret:s.clientSecret,redirect_uri:s.redirect})).data;
    const who=await call(ctx,'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',{headers:{authorization:'Bearer '+t?.access_token}});
    const title=who.data?.items?.[0]?.snippet?.title;
    if(!t?.refresh_token||!title)fail('No YouTube channel was found for that Google account.');
    return {refresh:t.refresh_token,clientId:s.clientId,clientSecret:s.clientSecret,name:String(title).slice(0,100)};
   }
  },
  problem({text,files}){
   if(files.length!==1||!isVideo(files[0]))return 'YouTube takes exactly one video.';
   if([...text].length>5000)return 'YouTube allows 5000 characters.';
  },
  async send(c,{text,files},ctx){
   let token;
   try{token=(await urlEncoded(ctx,GOOGLE_TOKEN,{grant_type:'refresh_token',refresh_token:c.refresh,client_id:c.clientId,client_secret:c.clientSecret})).data?.access_token}catch{}
   if(!token)throw problem('failed','YouTube sign-in no longer works. Connect the account again.');
   const clean=text.replace(/[<>]/g,''),title=clean.split('\n')[0].trim().slice(0,100)||'Video',edge='cos-'+randomBytes(16).toString('hex');
   const meta={snippet:{title,description:clean,categoryId:'22'},status:{privacyStatus:'public',selfDeclaredMadeForKids:false}};
   const body=Buffer.concat([Buffer.from('--'+edge+'\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(meta)+'\r\n--'+edge+'\r\ncontent-type: '+files[0].type+'\r\n\r\n'),files[0].bytes(),Buffer.from('\r\n--'+edge+'--')]);
   const {data}=await call(ctx,'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'multipart/related; boundary='+edge},body},true);
   return /^[\w-]{5,20}$/.test(data?.id??'')?'https://www.youtube.com/watch?v='+data.id:'';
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
  connect(){fail('Use Sign in with Mastodon to connect this account.')},
  // A connection made with an access token by an earlier version has no name.
  label:c=>c.name??new URL(c.instance).hostname,
  signIn:{
   // Every server hands out keys by itself, so there is nothing to set up first.
   async register({instance},redirect,ctx){
    const server=mastodonServer(instance);
    const app=(await urlEncoded(ctx,server+'/api/v1/apps',{client_name:'Content OS',redirect_uris:redirect,scopes:mastodonScope})).data;
    if(typeof app?.client_id!=='string'||typeof app.client_secret!=='string')fail('That server did not answer like a Mastodon server.');
    return {instance:server,clientId:app.client_id,clientSecret:app.client_secret};
   },
   authorize:(s,state)=>s.instance+'/oauth/authorize?'+new URLSearchParams({response_type:'code',client_id:s.clientId,redirect_uri:s.redirect,state,scope:mastodonScope}),
   async finish(code,s,ctx){
    const token=(await urlEncoded(ctx,s.instance+'/oauth/token',{grant_type:'authorization_code',code,client_id:s.clientId,client_secret:s.clientSecret,redirect_uri:s.redirect})).data?.access_token;
    const who=(await call(ctx,s.instance+'/api/v1/accounts/verify_credentials',{headers:{authorization:'Bearer '+token}})).data;
    if(!token||!who?.username)fail('Mastodon did not complete the sign-in.');
    return {instance:s.instance,token,name:'@'+String(who.username).slice(0,60)+'@'+new URL(s.instance).hostname};
   }
  },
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

// Uplika (uplika.com) and Buffer (buffer.com): their approved apps do the signing in, so the user only presses Allow and
// pastes no key. The app signs in like an AI agent does (OAuth with PKCE, then MCP calls). Posts and files sent this way pass through that service.
const quick={
 LinkedIn:{key:'linkedin',chars:3000,photos:20},Facebook:{key:'facebook',photos:10},Instagram:{key:'instagram',chars:2200,photos:20,media:true},YouTube:{key:'youtube',chars:5000,photos:0,media:true},
 X:{key:'x',chars:280,photos:4},Threads:{key:'threads',chars:500,photos:20},TikTok:{key:'tiktok',chars:2200,photos:35,media:true}
};
export const quickPlatforms=Object.keys(quick);
const hubId=/^[\w-]{4,100}$/;
// Finds the first part of an answer that fits: Buffer documents what its tools return, not how it is nested.
const dig=(v,fits,depth=5)=>{
 if(!v||typeof v!=='object'||!depth)return;
 if(fits(v))return v;
 for(const x of Object.values(v)){const found=dig(x,fits,depth-1);if(found)return found}
};
const oneLine=v=>String(v).replace(/\s+/g,' ').slice(0,200);
// Opens one conversation and returns a function that uses a tool there.
async function hubTalk(hub,ctx,token){
 ctx={...ctx,name:hub.name};
 let count=0,headers={authorization:'Bearer '+token,accept:'application/json, text/event-stream'},tools=null;
 const ask=(method,params,publish)=>sendJson(ctx,hub.mcp,{jsonrpc:'2.0',...(!method.startsWith('notifications/')&&{id:++count}),method,params},publish,headers);
 const hello=await ask('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'Content OS',version:'1'}}),session=hello.headers.get('mcp-session-id');
 headers={...headers,'mcp-protocol-version':hello.data?.result?.protocolVersion??'2025-06-18',...(session&&{'mcp-session-id':session})};
 await ask('notifications/initialized',{});
 const use=async(name,args,publish)=>{
  const {data}=await ask('tools/call',{name,arguments:args},publish),result=data?.result;let out=result?.structuredContent;
  for(const c of result?.content??[])if(!out)try{out=JSON.parse(c.text)}catch{}
  if(out&&!result.isError&&(hub.ownErrors||!out.error))return out;
  const e=out?.error??data?.error??{},said=oneLine(e.message??result?.content?.[0]?.text??'no answer');
  // Only a named refusal proves that nothing went out. Buffer's have no code, only a sentence.
  const refused=hub.ownErrors?result?.isError&&!/unexpected|internal|time.?out|timed out/i.test(said):typeof e.code==='string'&&!/unknown|unconfirmed/.test(e.code);
  throw Object.assign(problem(publish&&!refused?'uncertain':'failed',hub.name+': '+said),{reason:e.code,workspaces:e.workspaces??out?.workspaces});
 };
 // The published tool list says what each tool calls its id.
 use.byId=async(name,id)=>{
  tools??=(await ask('tools/list',{})).data?.result?.tools??[];
  const fields=Object.keys(tools.find(t=>t.name===name)?.inputSchema?.properties??{});
  return {[['id','mediaId','postId'].find(f=>fields.includes(f))??'id']:id};
 };
 return use;
}
function quickProblem({text,files},platform){
 const q=quick[platform],video=files.some(isVideo);
 if(q.media&&!files.length)return platform+(q.photos?' needs a picture or a video.':' takes exactly one video.');
 if(video&&files.length>1)return platform+' takes one video, or pictures, not both.';
 if(!video&&files.length>q.photos)return q.photos?platform+' takes up to '+q.photos+' pictures from here.':platform+' takes exactly one video.';
 if(q.chars&&[...text].length>q.chars)return platform+' allows '+q.chars+' characters.';
}
const uplika={
 name:'Uplika',register:'https://api.uplika.com/api/auth/oauth2/register',authorize:'https://api.uplika.com/api/auth/oauth2/authorize',token:'https://api.uplika.com/api/auth/oauth2/token',
 mcp:'https://api.uplika.com/mcp',scope:'accounts:read posts:read posts:write offline_access',channels:'https://uplika.com/en/dashboard/connections',
 room:platform=>'One Uplika workspace holds one '+platform+' account; for a second one, add a workspace there.',
 label:c=>c.name+' (through Uplika'+(c.platform==='TikTok'?', as a draft you finish in TikTok':'')+')',
 problem:quickProblem,
 async list(use,platform){
  const list=out=>[out?.data??out?.accounts??out].flat();let all;
  try{all=list(await use('list_accounts',{}))}
  catch(e){
   if(e.reason!=='workspace_required')throw e;
   all=[];for(const w of (e.workspaces??[]).slice(0,30))all.push(...list(await use('list_accounts',{workspaceId:w.id})).map(a=>({...a,workspace:w.id,where:w.name})));
  }
  return all.filter(a=>a?.platform===quick[platform].key&&(a.status??'active')==='active').map(a=>({id:a.id,name:a.displayName||a.handle,workspace:a.workspace,where:a.where}));
 },
 async send(c,{text,files},ctx,talk){
  const use=await talk(),at=c.workspace?{workspaceId:c.workspace}:{},mediaIds=[],first=text.replace(/[<>]/g,'').split('\n')[0].trim();
  for(const f of files){
   const slot=await use('media_presign',{fileName:f.name,contentType:f.type,bytes:f.size,...at});
   if(!hubId.test(slot.id??'')||!String(slot.uploadUrl).startsWith('https://'))throw problem('failed','Uplika did not accept a file.');
   await call({...ctx,name:'Uplika'},slot.uploadUrl,{method:'PUT',headers:{'content-type':slot.contentType??f.type},body:f.bytes()});
   await use('media_complete',{...await use.byId('media_complete',slot.id),...at});mediaIds.push(slot.id);
  }
  // TikTok wants the person to choose who sees a post, so it goes to their inbox there to finish.
  const options={YouTube:{youtube:{title:first.slice(0,100)||'Video',privacyStatus:'public',madeForKids:false}},TikTok:{tiktok:{postMode:'draft',...(!files.some(isVideo)&&{title:first.slice(0,90)||'Photos'})}}}[c.platform];
  const sent=await use('publish',{content:c.platform==='YouTube'?text.replace(/[<>]/g,''):text,accountIds:[c.channel],...(mediaIds.length&&{mediaIds}),...(options&&{options}),...at},true),id=(sent.post??sent).id;
  if(!hubId.test(id??''))throw problem('uncertain','Uplika gave no receipt. Check '+c.platform+' before posting again.');
  // It works in the background: ask until this one is done.
  const which=await use.byId('get_post',id).catch(()=>({id}));
  for(let tries=0;tries<120;tries++){
   await ctx.wait(4000);
   const post=await use('get_post',{...which,...at}).catch(()=>null),target=(post?.post??post)?.targets?.[0];
   if(target?.status==='published')return typeof target.url==='string'?target.url:'';
   if(target?.status!=='failed'&&target?.status!=='cancelled')continue;
   const code=String(target.errorCode??target.error?.code??'');
   throw problem(/unknown|unconfirmed/.test(code)?'uncertain':'failed',c.platform+' did not take the post: '+String(target.error?.message??target.error??(code||'no reason given')).replace(/\s+/g,' ').slice(0,200));
  }
  throw problem('uncertain','Uplika is still working on it. Check '+c.platform+' before posting again.');
 }
};
const hex=/^[a-f0-9]{24}$/,BUFFER_FILE=100*1048576;
// Its free plan allows 150 requests in 15 minutes, so each question waits twice as long as the one before.
const patience=async function*(ctx){for(let tries=0;tries<12;tries++){await ctx.wait(Math.min(60000,5000*2**tries));yield}};
const buffer={
 name:'Buffer',register:'https://auth.buffer.com/reg',authorize:'https://auth.buffer.com/auth',token:'https://auth.buffer.com/token',mcp:'https://mcp.buffer.com/mcp',
 scope:'account:read posts:read posts:write assets:read assets:write offline_access',extra:{prompt:'consent'},ownErrors:true,channels:'https://publish.buffer.com',
 room:()=>'The free plan there holds three accounts.',
 label:c=>c.name+' (through Buffer)',
 problem(post,platform){
  // shortcut: one request per file, up to 100 MB; larger ones need its upload in parts.
  return quickProblem(post,platform)??(post.files.some(f=>f.size>BUFFER_FILE)?'Through Buffer a file can be up to 100 MB from here.':undefined);
 },
 async list(use,platform){
  const all=[];
  for(const o of (dig(await use('get_account',{}),v=>Array.isArray(v.organizations))?.organizations??[]).slice(0,10)){
   const list=dig(await use('list_channels',{organizationId:o.id}),v=>Array.isArray(v)&&v.some(c=>c?.service&&c.id))??[];
   // Buffer can only remind about Facebook groups and personal Instagram accounts, not post to them.
   all.push(...list.filter(c=>c?.service===(platform==='X'?'twitter':quick[platform].key)&&!c.isDisconnected&&!c.isLocked&&!(c.type==='group'||platform==='Instagram'&&c.type==='profile'))
    .map(c=>({id:c.id,name:(c.displayName||c.name||platform)+(c.type==='page'?' (page)':''),workspace:o.id,where:o.name})));
  }
  return all;
 },
 async send(c,{text,files},ctx,talk){
  const use=await talk(),assets=[],video=files.some(isVideo),first=text.split('\n')[0].trim();
  for(const f of files){
   const slot=await use('upload_asset',{organizationId:c.workspace,file:{name:f.name,size:f.size}});
   const to=Object.values(dig(slot,v=>Object.values(v).some(x=>typeof x==='string'&&x.startsWith('https://uploads.buffer.com/')))??{}).find(x=>typeof x==='string'&&x.startsWith('https://uploads.buffer.com/'));
   if(!to)throw problem('failed','Buffer did not accept a file.');
   const done=dig((await call({...ctx,name:'Buffer'},to,{method:'PUT',headers:{},body:f.bytes()})).data,v=>hex.test(v.id)),id=done?.id??dig(slot,v=>hex.test(v.id))?.id??dig(slot,v=>hex.test(v.assetId))?.assetId;
   if(!hex.test(id??''))throw problem('failed','Buffer did not accept a file.');
   let status=done?.status;
   if(status!=='ready')for await(const _ of patience(ctx)){
    status=dig(await use('list_assets',{organizationId:c.workspace,ids:[id]}),v=>v.id===id)?.status;
    if(status==='ready'||status==='failed')break;
   }
   if(status!=='ready')throw problem('failed','Buffer could not read '+f.name+'. Nothing was posted.');
   assets.push({[isVideo(f)?'video':'image']:{id}});
  }
  const metadata={Facebook:{facebook:{type:'post'}},Instagram:{instagram:{type:video?'reel':'post',shouldShareToFeed:true}},YouTube:{youtube:{title:first.slice(0,100)||'Video',categoryId:'22',privacy:'public',madeForKids:false}}}[c.platform];
  const post=v=>hex.test(v.id)&&typeof v.status==='string';
  let at=dig(await use('create_post',{channelId:c.channel,schedulingType:'automatic',mode:'shareNow',text,...(assets.length&&{assets}),...(metadata&&{metadata})},true),post);
  if(!at)throw problem('uncertain','Buffer gave no receipt. Check '+c.platform+' before posting again.');
  const {id}=at;
  for await(const _ of patience(ctx)){
   at=dig(await use('get_post',{postId:id}).catch(()=>null),v=>post(v)&&v.id===id);
   if(at?.status==='error')throw problem('failed',c.platform+' did not take the post: '+oneLine(at.error?.message??at.error??'no reason given'));
   if(at?.status==='sent')return typeof at.externalLink==='string'?at.externalLink:'';
  }
  throw problem('uncertain','Buffer is still working on it. Check '+c.platform+' before posting again.');
 }
};
const hubs={uplika,buffer};

// The text for the platform, with the link added when the text does not already hold it.
export function composeText(r,platform){
 const text=(r.variants&&Object.hasOwn(r.variants,platform)?r.variants[platform]:r.text)??'';
 return r.link&&!text.includes(r.link)?(text?text+'\n\n':'')+r.link:text;
}

export function createPosting({brands,fetcher=safeFetch,now=Date.now,wait=ms=>new Promise(done=>setTimeout(done,ms))}){
 const sending=new Set(),signIns=new Map(),problems=new Map();let ticking=false;
 const fileOf=ws=>path.join(ws.dir,'posting.json');
 // An unreadable file throws: starting over would forget what was already sent.
 const load=ws=>{
  if(!fs.existsSync(fileOf(ws)))return {connections:{},log:{}};
  const data=JSON.parse(fs.readFileSync(fileOf(ws),'utf8'));return {...data,connections:unseal(data.connections,{})};
 };
 const store=(ws,data)=>writeJson(fileOf(ws),{...data,connections:seal(data.connections)},0o600);
 // Sealed one by one, so keys that cannot be opened here do not take the others with them.
 const appsFile=()=>path.join(open('main').dir,'developer-apps.json');
 const readApps=()=>fs.existsSync(appsFile())?JSON.parse(fs.readFileSync(appsFile(),'utf8')):{};
 const saveApp=(name,app)=>{const apps=readApps();if(app)apps[name]=seal(app);else delete apps[name];writeJson(appsFile(),apps,0o600)};
 // Encrypts what an earlier version saved as plain text.
 function protect(){for(const [name,app] of Object.entries(readApps()))if(!app.sealed)saveApp(name,app);for(const {id} of brands.list()){const ws=open(id);if(fs.existsSync(fileOf(ws))&&!JSON.parse(fs.readFileSync(fileOf(ws),'utf8')).connections?.sealed)store(ws,load(ws))}}
 const hubApp=via=>{const app=Object.hasOwn(hubs,via)?unseal(readApps()[via],null):null;return app?.refresh?app:null};
 const providerOf=c=>c.via?hubs[c.via]:providers[c.platform];
 const open=id=>brands.workspace(id)??fail('This brand does not exist.',404);
 const account=(ws,id)=>ws.row.payload.accounts.find(a=>a.id===id)??fail('Account no longer exists.',409);
 // One made through a service that is no longer used counts as not connected.
 const connectionFor=(data,a)=>{const c=Object.hasOwn(data.connections,a.id)?data.connections[a.id]:null;return c?.platform===a.platform&&(!c.via||hubApp(c.via))?c:null};

 function view(brand){
  const ws=open(brand),data=load(ws),connections={},log={};
  for(const a of ws.row.payload.accounts){
   const c=connectionFor(data,a);
   if(!c)continue;
   const expired=Boolean(c.expires&&c.expires<=now()||c.via&&hubApp(c.via).ended);
   connections[a.id]={platform:c.platform,name:providerOf(c).label(c)+(expired?' (sign-in expired)':''),auto:c.auto,...(c.via&&{via:c.via}),...(expired&&{expired})};
  }
  // A claim still marked as sending after a restart has no known result.
  for(const [key,entry] of Object.entries(data.log))log[key]=entry.status==='sending'&&!sending.has(brand+'|'+key)?{...entry,status:'uncertain',detail:'The app stopped while posting. Check there before posting again.'}:entry;
  const failed=Object.fromEntries([...problems].filter(([k])=>k.startsWith(brand+'|')).map(([k,v])=>[k.slice(brand.length+1),v]));
  return {connections,log,apps:[...new Set([...Object.keys(readApps()),...Object.keys(builtIn())])],problems:failed};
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
 // Returns the address to open. The reply comes back to redirectBase/<platform> with the same state, once, within ten minutes.
 async function startSignIn(brand,id,fields,redirectBase){
  const ws=open(brand),{platform}=account(ws,id),signIn=Object.hasOwn(providers,platform)&&providers[platform].signIn;
  if(!signIn)fail('Sign-in is not offered for '+platform+'.');
  // Google's desktop sign-in is documented with the loopback number; the others take the name.
  const redirect=(platform==='YouTube'?redirectBase.replace('//localhost:','//127.0.0.1:'):redirectBase)+'/'+platform.toLowerCase();
  let app;
  if(signIn.register){
   try{app=await signIn.register(fields??{},redirect,{fetcher,wait,now,name:platform})}
   catch(e){if(e.code===400)throw e;fail('That server could not be reached or refused. Check its name.')}
  }else{
   const clientId=String(fields?.clientId??'').trim(),clientSecret=String(fields?.clientSecret??'').trim();
   app=clientId||clientSecret?{clientId,clientSecret}:unseal(readApps()[appOf[platform]],null)??builtIn()[appOf[platform]];
   if(!app)fail('Enter the keys from your '+platform+' developer app.');
   if(!signIn.id.test(app.clientId))fail('Enter the Client ID from your '+platform+' developer app.');
   if(!/^[\w.=+\/-]{8,200}$/.test(app.clientSecret))fail('Enter the Client Secret from your developer app.');
  }
  problems.delete(brand+'|'+id);
  const verifier=randomBytes(32).toString('base64url');
  return signIn.authorize({...app,redirect,verifier},remember({...app,brand,id,platform,redirect,verifier}));
 }
 function remember(s){
  for(const [key,old] of signIns)if(old.until<now())signIns.delete(key);
  const state=randomBytes(24).toString('base64url');signIns.set(state,{...s,until:now()+600000});return state;
 }
 // Resolves with {state,choices} when the user still has to say which Page.
 async function finishSignIn({state,code,error,choice}){
  const s=signIns.get(state);signIns.delete(state);
  if(!s||s.until<now())fail('This sign-in link is old or was already used. Press Connect again.');
  try{
   let found=s.found?.[Number(choice)];
   if(!s.found){
    if(error||!code)fail(s.platform+' sign-in was cancelled or refused.');
    // Keys are kept once the platform has accepted them, also when no Page was found.
    const keep=()=>{if(appOf[s.platform]&&builtIn()[appOf[s.platform]]?.clientId!==s.clientId)saveApp(appOf[s.platform],{clientId:s.clientId,clientSecret:s.clientSecret})};
    try{found=await providers[s.platform].signIn.finish(code,s,{fetcher,wait,now,name:s.platform});keep()}
    catch(e){if(e.code===400){keep();throw e}fail(s.platform+' did not complete the sign-in. Check the keys and the return address.')}
    if(Array.isArray(found)&&found.length>1)return {state:remember({...s,found}),choices:found.map(c=>c.name)};
    found=[found].flat()[0];
   }
   if(!found)fail('Choose one of the Pages. Press Connect again.');
   const ws=open(s.brand);
   if(account(ws,s.id).platform!==s.platform)fail('The account changed. Press Connect again.',409);
   const data=load(ws);
   data.connections[s.id]={...found,platform:s.platform,auto:false,autoSince:null};
   store(ws,data);
  }catch(e){problems.set(s.brand+'|'+s.id,e.code?e.message:'Sign-in failed. Press Connect again.');throw e}
 }
 // One press through Uplika or Buffer. The sign-in there is kept and serves every account and brand.
 const ended=via=>hubs[via].name+' ended the sign-in. Connect this account again.',ctxOf=via=>({fetcher,wait,now,name:hubs[via].name}),refreshing={};
 const keepHub=(via,app,t)=>{if(!t?.access_token||!(t.refresh_token??app.refresh))throw problem('failed',hubs[via].name+' did not complete the sign-in.');saveApp(via,{clientId:app.clientId,redirect:app.redirect,access:t.access_token,refresh:t.refresh_token??app.refresh,until:now()+(Number(t.expires_in)||3600)*1000})};
 async function hubToken(via){
  const app=hubApp(via),hub=hubs[via];
  if(!app||app.ended)throw problem('failed',ended(via));
  if(app.until>now()+60000)return app.access;
  // The refresh token works once, so two posts at the same moment share one renewal.
  return refreshing[via]??=(async()=>{
   try{keepHub(via,app,(await urlEncoded(ctxOf(via),hub.token,{grant_type:'refresh_token',refresh_token:app.refresh,client_id:app.clientId,resource:hub.mcp})).data)}
   catch(e){if(![400,401].includes(e.http))throw e;saveApp(via,{...app,ended:true});throw problem('failed',ended(via))}
   return hubApp(via).access;
  })().finally(()=>{delete refreshing[via]});
 }
 const talkTo=via=>async()=>hubTalk(hubs[via],ctxOf(via),await hubToken(via));
 // Channels there that no other account in this app uses.
 async function hubFree({brand,id,platform,via}){
  const all=await hubs[via].list(await talkTo(via)(),platform),taken=new Set();
  for(const {id:b} of brands.list()){const ws=open(b),data=load(ws);for(const a of ws.row.payload.accounts){const c=connectionFor(data,a);if(c?.via&&!(b===brand&&a.id===id))taken.add(c.channel)}}
  return all.filter(a=>hubId.test(a.id??'')&&!taken.has(a.id))
   .map(a=>({channel:a.id,name:String(a.name||platform).slice(0,100),...(a.workspace&&{workspace:a.workspace,where:String(a.where??'').slice(0,60)})}));
 }
 async function hubAllow(s,redirect){
  const hub=hubs[s.via],kept=unseal(readApps()[s.via],null);
  const clientId=kept?.redirect===redirect?kept.clientId:(await sendJson(ctxOf(s.via),hub.register,{client_name:'Content OS',redirect_uris:[redirect],token_endpoint_auth_method:'none',grant_types:['authorization_code','refresh_token'],response_types:['code'],scope:hub.scope})).data?.client_id;
  if(typeof clientId!=='string'||!clientId)fail(hub.name+' did not answer. Try again.',409);
  const verifier=randomBytes(32).toString('base64url');
  return hub.authorize+'?'+new URLSearchParams({response_type:'code',client_id:clientId,redirect_uri:redirect,scope:hub.scope,resource:hub.mcp,...hub.extra,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',
   state:remember({via:s.via,brand:s.brand,id:s.id,platform:s.platform,redirect,clientId,verifier})});
 }
 function keepChannel(s,found){
  const ws=open(s.brand);
  if(account(ws,s.id).platform!==s.platform)fail('The account changed. Press Connect again.',409);
  const data=load(ws),{where,...channel}=found;
  data.connections[s.id]={via:s.via,...channel,platform:s.platform,auto:false,autoSince:null};store(ws,data);
 }
 // Resolves with the page to open, or null when the account could be connected at once.
 async function startQuick(brand,id,redirectBase,via='uplika'){
  const {platform}=account(open(brand),id),s={via,brand,id,platform},redirect=redirectBase+'/quick';
  if(!Object.hasOwn(hubs,via)||!Object.hasOwn(quick,platform))fail('Quick sign-in is not offered for '+platform+'.');
  problems.delete(brand+'|'+id);
  try{
   if(hubApp(via)&&!hubApp(via).ended)try{
    const free=await hubFree(s);
    if(free.length!==1)return redirect+'?state='+remember({...s,redirect});
    keepChannel(s,free[0]);return null;
   }catch(e){if(e.http!==401&&!hubApp(via)?.ended)throw e}
   return await hubAllow(s,redirect);
  }catch(e){fail(e.message,e.code===400?400:409)}
 }
 // Resolves with a question or the next steps for the browser page, or nothing when the account is connected.
 async function finishQuick({state,code,error,choice}){
  const s=signIns.get(state),hub=hubs[s?.via];
  if(!hub||s.until<now())fail('This sign-in link is old or was already used. Press Connect again.');
  signIns.delete(state);
  try{
   if(s.verifier){
    if(error||!code)fail('The '+hub.name+' sign-in was cancelled or refused.');
    keepHub(s.via,s,(await urlEncoded(ctxOf(s.via),hub.token,{grant_type:'authorization_code',code,redirect_uri:s.redirect,client_id:s.clientId,code_verifier:s.verifier,resource:hub.mcp})).data);
   }
   const free=s.found??await hubFree(s),found=s.found?free[Number(choice)]:free.length===1?free[0]:null;
   if(found)return keepChannel(s,found);
   if(s.found)fail('Choose one of the accounts. Press Connect again.');
   if(free.length)return {state:remember({via:s.via,brand:s.brand,id:s.id,platform:s.platform,found:free}),choices:free.map(f=>f.name+(f.where?' ('+f.where+')':''))};
   return {message:'You are signed in to '+hub.name+'. Two steps are left for '+s.platform+'. '+hub.room(s.platform),links:[['1. Connect '+s.platform+' on '+hub.name,hub.channels],['2. When that is done, press here and Allow',await hubAllow(s,s.redirect)]]};
  }catch(e){const said=e.code===400||e.code===409||e.status?e.message:'Sign-in failed. Press Connect again.';problems.set(s.brand+'|'+s.id,said);fail(said)}
 }
 function forgetQuick(brand,via='uplika'){if(!Object.hasOwn(hubs,via))fail('Unknown service.');saveApp(via,null);return view(brand)}
 function forgetApp(brand,id){const name=appOf[account(open(brand),id).platform];if(name)saveApp(name,null);return view(brand)}
 function disconnect(brand,id){
  const ws=open(brand),data=load(ws);
  delete data.connections[id];store(ws,data);return view(brand);
 }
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
  if(c.via&&hubApp(c.via).ended)fail(ended(c.via),409);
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
  const provider=providerOf(c),r=state.library.find(x=>x.id===target.reference);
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
   const wrong=provider.problem({text,files},c.platform);if(wrong)fail(wrong);
  }catch(e){
   // Nothing was sent. An automatic post records why, so the reason is on screen.
   if(auto)finish('failed',e.message);
   throw e;
  }
  sending.add(flight);
  try{
   finish('sending');
   let url;
   try{url=await provider.send(c,{text,files,key},{fetcher,wait,now,name:c.platform},c.via&&talkTo(c.via))}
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
 return {protect,view,connect,startSignIn,finishSignIn,startQuick,finishQuick,forgetQuick,forgetApp,disconnect,setAuto,autoOff,send,tick};
}
