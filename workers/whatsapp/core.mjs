// Send rules and HTTP handling. No Baileys import: the socket is injected.
import crypto from 'node:crypto';
import fs from 'node:fs';

const digest=value=>crypto.createHash('sha256').update(value).digest();
const reply=(status,state,detail,extra)=>({status,body:{state,detail,...extra}});

export const parseAllowlist=value=>new Set(String(value||'').split(',').map(x=>x.trim()).filter(x=>/^[1-9]\d{6,14}$/.test(x)));

// Records survive restarts so a repeated key cannot send twice. A damaged file throws: refusing to start is safer than resending.
// shortcut: one JSON file, records kept for 60 days; move to SQLite if this ever holds more than a few thousand.
export function fileStore(file){
 let data={};
 try{data=JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 const records=new Map(Object.entries(data));
 return {
  get:key=>records.get(key),
  values:()=>records.values(),
  set(key,record){
   records.set(key,record);
   for(const [old,r] of records)if(r.at<record.at-60*86400000)records.delete(old);
   fs.writeFileSync(file+'.tmp',JSON.stringify(Object.fromEntries(records)),{mode:0o600});
   fs.renameSync(file+'.tmp',file);
  }
 };
}

// 'self', a phone number, a hidden number (@lid) or a group id, as the address WhatsApp uses.
export function jidOf(to,self){
 if(to==='self')return self||'';
 return /^\d{5,30}(-\d+)?@g\.us$|^\d{5,20}@lid$/.test(to)?to:/^[1-9]\d{6,14}$/.test(to)?to+'@s.whatsapp.net':'';
}

// sock: a Baileys socket (status, sendMessage, self). store: get/set/values. allowlist: a Set, or 'any' when the
// caller confirms each recipient with the user. total caps all recipients together, so this cannot mass message.
// known(to): this person wrote in the last day. A conversation gets more room than a message out of the blue.
export function createSender({sock,allowlist,store=new Map(),known=()=>false,limit=5,total=20,windowMs=3600000,now=Date.now,timeoutMs=10000}){
 // file: {bytes,kind,mime,name}; text is then its caption and may be empty.
 return async function send({to,text,key,file}){
  if(typeof key!=='string'||!/^[\w-]{8,100}$/.test(key))return reply(400,'blocked','An Idempotency-Key header of 8 to 100 characters is required.');
  if(typeof to!=='string'||typeof text!=='string'||!file&&!text.trim()||text.length>3000)return reply(400,'blocked','Send {to,text} with up to 3000 characters.');
  if(allowlist!=='any'&&!allowlist.has(to))return reply(403,'blocked','Recipient is not on the allowlist.');
  const hash=digest(JSON.stringify([to,text,...(file?[digest(file.bytes).toString('hex')]:[])])).toString('hex'),prior=store.get(key);
  if(prior){
   if(prior.hash!==hash)return reply(409,'blocked','This key was used for a different message.');
   if(prior.state==='accepted')return reply(200,'accepted','Already sent.',{messageId:prior.messageId,duplicate:true});
   return reply(409,'uncertain','An earlier attempt has no known outcome; check the chat.');
  }
  if(sock.status!=='open')return reply(503,'blocked','WhatsApp is not connected.');
  const at=now();
  const jid=jidOf(to,sock.self);
  if(!jid)return reply(400,'blocked','That is not a number or group.');
  const chat=known(to),recent=[...store.values()].filter(r=>at-r.at<windowMs&&Boolean(r.chat)===chat);
  if(recent.filter(r=>r.to===to).length>=limit*(chat?12:1))return reply(429,'blocked','Rate limit for this recipient reached.');
  if(recent.length>=total*(chat?15:1))return reply(429,'blocked','Hourly message limit reached.');
  // Written before sending: a crash or timeout leaves the key uncertain.
  store.set(key,{hash,to,at,...(chat&&{chat}),state:'uncertain'});
  let timer;
  try{
   const sent=await Promise.race([sock.sendMessage(jid,file?{[file.kind]:file.bytes,mimetype:file.mime,...(file.kind==='document'&&{fileName:file.name}),...(text.trim()&&{caption:text})}:{text}),new Promise((_,reject)=>{timer=setTimeout(reject,file?120000:timeoutMs);})]);
   const messageId=sent?.key?.id;
   if(messageId){
    store.set(key,{hash,to,at,...(chat&&{chat}),state:'accepted',messageId});
    return reply(200,'accepted','Handed to WhatsApp; delivery is not verified.',{messageId,...(file&&{message:sent.message})});
   }
  }catch{}finally{clearTimeout(timer);}
  return reply(502,'uncertain','Outcome unknown; check the chat.');
 };
}

// routes: extra 'METHOD /path' handlers, behind the same token.
// publicRoutes: [{ method, pattern, maxBytes, handler }] evaluated before Bearer auth (e.g. Meta webhooks).
export function createHandler({token,send,routes={},publicRoutes=[]}){
 if(typeof token!=='string'||token.length<32)throw Error('WA_TOKEN must be at least 32 characters.');
 const expected=digest('Bearer '+token);
 return async function handle(req,res){
  let out;
  try{
   const parsedUrl=new URL(req.url||'/' ,'http://localhost'),pathname=parsedUrl.pathname;
   const pub=publicRoutes.find(r=>r.method===req.method&&(typeof r.pattern==='string'?r.pattern===pathname:r.pattern.test(pathname)));
   if(pub){
    const max=pub.maxBytes??1048576;let size=0;const chunks=[];
    for await(const chunk of req){size+=chunk.length;if(size>max)break;chunks.push(chunk);}
    if(size>max)out={status:413,body:{state:'blocked',detail:'Request body too large.'}};
    else{
     const rawBody=Buffer.concat(chunks);
     const match=typeof pub.pattern==='string'?null:pub.pattern.exec(pathname);
     const params=match?.groups??{};
     try{out=await pub.handler({req,res,url:parsedUrl,rawBody,params});}
     catch(e){if(!e.code||typeof e.code!=='number')throw e;out=reply(e.code,'blocked',e.message);}
    }
    const contentType=out.contentType||'application/json';
    res.writeHead(out.status,{'content-type':contentType});
    res.end(contentType==='application/json'?JSON.stringify(out.body):String(out.body??''));
    return;
   }
   // Equal-length digests keep the comparison constant-time for any header.
   if(!crypto.timingSafeEqual(digest(String(req.headers.authorization||'')),expected))out=reply(401,'blocked','Unauthorized.');
   else{
    const route=(Object.hasOwn(routes,req.method+' '+pathname)&&routes[req.method+' '+pathname])||(Object.hasOwn(routes,req.method+' '+req.url)&&routes[req.method+' '+req.url]);
    // Only the inbox and media/template sends take larger payloads.
    const max=route&&(pathname==='/inbox'||pathname==='/accounts/send-template')?23000000:131072;let size=0,body,badJson=false;const chunks=[];
    for await(const chunk of req){size+=chunk.length;if(size>max)break;chunks.push(chunk);}
    if(size>max)out=reply(413,'blocked','Request body too large.');
    else{
     if(chunks.length){try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{badJson=true;}}
     if(badJson&&req.method==='POST')out=reply(400,'blocked','Invalid JSON body.');
     else if(route)try{out={status:200,body:await route(body,{req,url:parsedUrl,headers:req.headers})}}catch(e){if(!e.code||typeof e.code!=='number')throw e;out=reply(e.code,'blocked',e.message)}
     else if(req.method!=='POST'||pathname!=='/send')out=reply(404,'blocked','Not found.');
     else out=body&&typeof body==='object'?await send({to:body.to,text:body.text,key:req.headers['idempotency-key'],accountId:body.accountId}):reply(400,'blocked','Invalid or oversized JSON.');
    }
   }
  }catch{out=reply(500,'uncertain','Internal error.');}
  res.writeHead(out.status,{'content-type':'application/json'});
  res.end(JSON.stringify(out.body));
 };
}
