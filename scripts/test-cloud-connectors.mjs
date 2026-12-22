import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createPostizPublisher,createWhatsAppNotifier} from './studio-cloud-connectors.mjs';
import {createSender,createHandler,parseAllowlist} from '../workers/whatsapp/core.mjs';

const SECRET='secret-token-value-0123456789abcdef',TO='15550001111',KEY='key-00000001';
const json=(status,body)=>({status,ok:status<300,json:async()=>body});
function fake(response){
 const calls=[];
 const fetcher=async(url,init)=>{calls.push({url,init});if(response instanceof Error)throw response;return response;};
 return {calls,fetcher};
}
const post={id:'p1',revision:1,content:'Hello',approved:true},channel={id:'c1',platform:'linkedin'};
const date=new Date(Date.now()+86400000).toISOString();
const publisher=(f,extra)=>createPostizPublisher({baseUrl:'https://postiz.example/api',apiKey:SECRET,fetcher:f.fetcher,enabled:true,dryRun:false,...extra});
const notifier=(f,extra)=>createWhatsAppNotifier({baseUrl:'http://127.0.0.1:3021',token:SECRET,fetcher:f.fetcher,enabled:true,dryRun:false,...extra});
function socket(result={key:{id:'m1'}}){
 const sent=[];
 return {sent,status:'open',sendMessage:async(jid,content)=>{sent.push({jid,content});if(result instanceof Error)throw result;return result;}};
}

test('disabled unless fully configured and explicitly enabled',async()=>{
 const f=fake(json(200,[]));
 for(const extra of [{enabled:undefined},{enabled:'true'},{apiKey:''},{baseUrl:'http://postiz.example'},{baseUrl:'https://user:pw@postiz.example'}]){
  assert.equal((await publisher(f,extra).schedule({post,channel,date})).state,'blocked');
  assert.equal((await publisher(f,extra).listChannels()).state,'blocked');
 }
 for(const extra of [{enabled:false},{token:''},{baseUrl:'http://wa.example'}])assert.equal((await notifier(f,extra).notify({to:TO,text:'hi',key:KEY})).state,'blocked');
 assert.equal(f.calls.length,0);
});

test('dry run is the default and submits nothing',async()=>{
 const f=fake(json(200,[]));
 const p=createPostizPublisher({baseUrl:'https://postiz.example',apiKey:SECRET,fetcher:f.fetcher,enabled:true});
 const n=createWhatsAppNotifier({baseUrl:'https://wa.example',token:SECRET,fetcher:f.fetcher,enabled:true});
 assert.equal((await p.schedule({post,channel,date})).dryRun,true);
 assert.equal((await n.notify({to:TO,text:'hi',key:KEY})).dryRun,true);
 assert.equal(f.calls.length,0);
});

test('publisher schedules one approved post once',async()=>{
 const f=fake(json(200,[{postId:'x1',integration:'c1'}])),p=publisher(f);
 assert.equal((await p.schedule({post:{...post,approved:false},channel,date})).state,'blocked');
 assert.equal(f.calls.length,0);
 assert.equal((await p.schedule({post,channel,date})).state,'accepted');
 assert.equal((await p.schedule({post,channel,date})).duplicate,true);
 assert.equal(f.calls.length,1);
 assert.equal(f.calls[0].url,'https://postiz.example/api/public/v1/posts');
 assert.equal(JSON.parse(f.calls[0].init.body).posts[0].settings.__type,'linkedin');
});

test('uncertain outcomes are never retried and leak no token',async()=>{
 for(const response of [Error('failed with '+SECRET),json(500,{}),json(200,{unexpected:SECRET})]){
  const f=fake(response),p=publisher(f);
  const first=await p.schedule({post,channel,date}),second=await p.schedule({post,channel,date});
  assert.equal(first.state,'uncertain');assert.equal(second.state,'uncertain');assert.equal(f.calls.length,1);
  const n=fake(response),result=await notifier(n).notify({to:TO,text:'hi',key:KEY});
  assert.equal(result.state,'uncertain');assert.equal(n.calls.length,1);
  assert.ok(!JSON.stringify([first,second,result,p,notifier(n)]).includes(SECRET));
 }
});

test('a definite refusal is blocked and may be submitted again',async()=>{
 const f=fake(json(400,{message:SECRET})),p=publisher(f);
 assert.equal((await p.schedule({post,channel,date})).state,'blocked');
 assert.equal((await p.schedule({post,channel,date})).state,'blocked');
 assert.equal(f.calls.length,2);
});

test('only allowlisted recipients receive anything',async()=>{
 const sock=socket();
 for(const list of ['',undefined,'15559999999'])assert.equal((await createSender({sock,allowlist:parseAllowlist(list)})({to:TO,text:'hi',key:KEY})).status,403);
 assert.equal(sock.sent.length,0);
});

test('idempotency, rate limit, disconnected and uncertain sends',async()=>{
 const sock=socket(),send=createSender({sock,allowlist:new Set([TO]),limit:2});
 assert.equal((await send({to:TO,text:'hi',key:KEY})).body.state,'accepted');
 assert.equal((await send({to:TO,text:'hi',key:KEY})).body.duplicate,true);
 assert.equal((await send({to:TO,text:'other',key:KEY})).status,409);
 assert.equal(sock.sent.length,1);
 assert.equal((await send({to:TO,text:'two',key:'key-00000002'})).status,200);
 assert.equal((await send({to:TO,text:'three',key:'key-00000003'})).status,429);
 sock.status='reconnecting';
 assert.equal((await send({to:TO,text:'four',key:'key-00000004'})).status,503);
 for(const result of [Error(SECRET),undefined]){
  const broken=socket(result??{}),once=createSender({sock:broken,allowlist:new Set([TO])});
  assert.equal((await once({to:TO,text:'hi',key:KEY})).body.state,'uncertain');
  assert.equal((await once({to:TO,text:'hi',key:KEY})).body.state,'uncertain');
  assert.equal(broken.sent.length,1);
 }
});

test('handler requires the bearer token and never echoes it',async()=>{
 assert.throws(()=>createHandler({token:'short',send:async()=>{}}));
 const sock=socket(),handle=createHandler({token:SECRET,send:createSender({sock,allowlist:new Set([TO])})});
 const call=async authorization=>{
  const req=Object.assign(Readable.from([Buffer.from(JSON.stringify({to:TO,text:'hi'}))]),{method:'POST',url:'/send',headers:{authorization,'idempotency-key':KEY}});
  const out={};
  await handle(req,{writeHead:status=>{out.status=status;},end:body=>{out.body=body;}});
  assert.ok(!out.body.includes(SECRET));
  return out;
 };
 for(const bad of [undefined,'Bearer wrong',SECRET])assert.equal((await call(bad)).status,401);
 assert.equal(sock.sent.length,0);
 assert.equal((await call('Bearer '+SECRET)).status,200);
 assert.equal(sock.sent.length,1);
});
