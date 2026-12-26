// Direct posting with fake services only: nothing here talks to a real network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createBrands} from './studio-local-brands.mjs';
import {createPosting,providers,mastodonServer,sendTimeout,publicAddress,safeFetch,composeText,facets} from './studio-local-posting.mjs';
import {applyStudioCommand} from './studio-cloud-rules.mjs';
import {validateBackup} from './studio-cloud-backup.mjs';

const start=Date.parse('2027-03-01T09:00Z'),HOOK='https://discord.com/api/webhooks/123456789/'+'a'.repeat(30);
function setup(platform='Discord',{approval=true}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cos-post-')),brands=createBrands(path.join(dir,'workspace.json')),ws=brands.workspace('main'),at=start+20*60000;
 let clock=start,reply=()=>Response.json({id:'1'});const calls=[];
 const run=op=>ws.save({version:ws.row.version+1,payload:applyStudioCommand(ws.row.payload,op,{now:()=>clock})});
 run({type:'account',platform,label:'Me'});run({type:'reference',label:'Post',text:'Hello #launch',metadata:{format:'text',stage:'ready',platforms:[]}});
 const account=ws.row.payload.accounts[0].id,r=ws.row.payload.library[0];
 run({type:'plan',mode:'shared',targets:[{account,reference:r.id,revision:r.revision}],at,when:'later',approval});
 const plan=ws.row.payload.plans[0].id;
 const posting=createPosting({brands,now:()=>clock,wait:async()=>{},fetcher:async(url,options)=>{calls.push({url,options});return reply(url,options)}});
 return {dir,ws,posting,account,plan,calls,run,at,
  approve:()=>run({type:'approve',id:plan}),tick:async t=>{clock=t;await posting.tick()},
  respond:f=>reply=f,log:()=>posting.view('main').log[plan+'|'+account],send:extra=>posting.send('main',{plan,account,...extra}),
  done:()=>fs.rmSync(dir,{recursive:true,force:true})};
}
const hook=s=>s.posting.connect('main',s.account,{webhook:HOOK});

test('nothing is sent until connected, confirmed or switched on, and secrets stay out of views and backups',async()=>{
 const s=setup();s.approve();
 await s.tick(s.at);assert.equal(s.calls.length,0);
 await assert.rejects(s.send(),/Connect/);
 hook(s);await s.tick(s.at);assert.equal(s.calls.length,0);
 assert.ok(!JSON.stringify(s.posting.view('main')).includes('a'.repeat(30)));
 assert.ok(!JSON.stringify(s.ws.row).includes('webhooks'));validateBackup(structuredClone(s.ws.row));
 assert.equal((await s.send()).status,'sent');assert.equal(s.calls.length,1);
 assert.equal(s.calls[0].url,HOOK+'?wait=true');
 assert.deepEqual(JSON.parse(s.calls[0].options.body),{content:'Hello #launch',allowed_mentions:{parse:[]}});
 assert.equal(s.ws.row.payload.plans[0].status,'posted');
 await assert.rejects(s.send({again:true}));
 assert.equal(s.calls.length,1);s.done();
});
test('a sealed file still posts, and plain sign-ins are sealed at start',async()=>{
 const s=setup();s.approve();hook(s);const raw=()=>fs.readFileSync(path.join(s.dir,'posting.json'),'utf8');
 assert.ok(raw().includes('webhooks'));
 globalThis.cosVault={seal:t=>Buffer.from(t).toString('base64'),open:t=>Buffer.from(t,'base64').toString()};
 try{s.posting.protect();assert.ok(!raw().includes('webhooks'));assert.equal((await s.send()).status,'sent');assert.ok(!raw().includes('webhooks'));
  // A failed decryption at start must not wipe what is saved.
  const kept=raw();globalThis.cosVault.open=()=>{throw Error('locked')};s.posting.protect();assert.equal(raw(),kept)}
 finally{delete globalThis.cosVault;s.done()}
});
test('automatic posting sends an approved due post once, and only inside the window',async()=>{
 const s=setup();hook(s);s.posting.setAuto('main',s.account,true);
 await s.tick(s.at+1000);assert.equal(s.calls.length,0,'not approved yet');
 // Back to before the planned time: a plan cannot be approved after it.
 await s.tick(s.at-60000);s.approve();
 await s.tick(s.at-1000);assert.equal(s.calls.length,0,'not due');
 await s.tick(s.at+3600001);assert.equal(s.calls.length,0,'more than an hour late');
 await Promise.all([s.tick(s.at+1000),s.tick(s.at+1000)]);await s.tick(s.at+2000);
 assert.equal(s.calls.length,1);assert.equal(s.log().status,'sent');s.done();
});
test('a post due before automatic posting was switched on is left alone',async()=>{
 const s=setup();s.approve();hook(s);
 await s.tick(s.at+60000);s.posting.setAuto('main',s.account,true);await s.tick(s.at+61000);
 assert.equal(s.calls.length,0);s.done();
});
test('a plan that needs no approval is never posted automatically',async()=>{
 const s=setup('Discord',{approval:false});hook(s);s.posting.setAuto('main',s.account,true);
 await s.tick(s.at+1000);assert.equal(s.calls.length,0);s.done();
});
test('the claim is saved before sending, and an unclear result is never retried by itself',async()=>{
 const s=setup();s.approve();hook(s);s.posting.setAuto('main',s.account,true);
 let claimed;
 s.respond(()=>{claimed=JSON.parse(fs.readFileSync(path.join(s.dir,'posting.json'),'utf8')).log[s.plan+'|'+s.account].status;throw Error('timeout')});
 await s.tick(s.at+1000);assert.equal(claimed,'sending');assert.equal(s.log().status,'uncertain');
 await s.tick(s.at+40000);assert.equal(s.calls.length,1);
 await assert.rejects(s.send(),/Check there/);
 s.respond(()=>new Response('',{status:200}));
 assert.equal((await s.send({again:true})).status,'sent');s.done();
});
test('a server error is unclear, a refusal is a definite failure',async()=>{
 for(const [status,expected] of [[502,'uncertain'],[401,'failed'],[429,'failed']]){
  const s=setup();s.approve();hook(s);s.respond(()=>new Response('{}',{status}));
  assert.equal((await s.send()).status,expected,String(status));
  assert.equal(s.ws.row.payload.plans[0].status,'approved');s.done();
 }
});
test('a changed post is not sent',async()=>{
 const s=setup();s.approve();hook(s);const r=s.ws.row.payload.library[0];
 s.run({type:'update-reference',id:r.id,revision:r.revision,label:r.label,metadata:r.metadata,text:'Changed'});
 await assert.rejects(s.send(),/changed/);
 assert.equal(s.calls.length,0);s.done();
});
test('Bluesky signs in, marks links and hashtags by byte, and uploads pictures',async()=>{
 const s=setup('Bluesky');
 const media={id:'0'.repeat(32)+'.png',name:'a.png',size:4};
 fs.mkdirSync(path.join(s.dir,'media'));fs.writeFileSync(path.join(s.dir,'media',media.id),'abcd');
 const r=s.ws.row.payload.library[0];
 s.run({type:'update-reference',id:r.id,revision:r.revision,label:r.label,metadata:r.metadata,text:'Café #new',link:'https://example.invalid/x',media:[media]});
 s.run({type:'update-plan',id:s.plan,mode:'shared',targets:[{account:s.account,reference:r.id,revision:r.revision+1}],at:s.at,when:'later',approval:true});s.approve();
 assert.throws(()=>s.posting.connect('main',s.account,{handle:'me.bsky.social',appPassword:'my real password'}),/app password/);
 s.posting.connect('main',s.account,{handle:'@me.bsky.social',appPassword:'aaaa-bbbb-cccc-dddd'});
 s.respond(url=>Response.json(url.endsWith('createSession')?{accessJwt:'j',did:'did:plc:x'}:url.endsWith('uploadBlob')?{blob:{ref:'b'}}:{uri:'at://did:plc:x/app.bsky.feed.post/abc'}));
 const result=await s.send();
 assert.equal(result.url,'https://bsky.app/profile/me.bsky.social/post/abc');
 const record=JSON.parse(s.calls.at(-1).options.body).record;
 assert.equal(record.embed.images.length,1);
 assert.deepEqual(record.facets.map(f=>Buffer.from(record.text).subarray(f.index.byteStart,f.index.byteEnd).toString()),['https://example.invalid/x','#new']);
 assert.equal(facets('a #1 b').length,0);s.done();
});
test('Mastodon waits for a file to be processed, and Telegram keeps its token out of errors',async()=>{
 const sent=[],ctx={now:Date.now,wait:async()=>{},name:'Mastodon',fetcher:async url=>{sent.push(url);
  return url.endsWith('/api/v2/media')?Response.json({id:'7'},{status:202}):url.includes('/api/v1/media/')?Response.json({},{status:sent.length<3?206:200}):Response.json({url:'https://example.social/@me/1'})}};
 const file={name:'v.mp4',type:'video/mp4',size:4,bytes:()=>Buffer.from('abcd')};
 assert.equal(await providers.Mastodon.send({instance:'https://example.social',token:'t'},{text:'x',files:[file],key:'k'},ctx),'https://example.social/@me/1');
 assert.equal(sent.length,4);
 const token='123456:'+'s'.repeat(35),s=setup('Telegram');s.approve();
 s.posting.connect('main',s.account,{botToken:token,chat:'@mychannel'});
 s.respond(url=>{throw Error('failed to reach '+url)});
 assert.ok(!JSON.stringify(await s.send()).includes(token));s.done();
});
test('only public https servers and real Discord webhooks are accepted',async()=>{
 for(const instance of ['http://mastodon.social','https://localhost','https://127.0.0.1','https://[::1]','https://10.0.0.5','https://router.local','https://user:pw@example.social','https://example.social:8443'])
  assert.throws(()=>mastodonServer(instance),instance);
 assert.equal(mastodonServer('mastodon.social'),'https://mastodon.social');assert.equal(mastodonServer('@me@mastodon.social'),'https://mastodon.social');
 for(const webhook of ['https://discord.com.evil.invalid/api/webhooks/123456789/'+'a'.repeat(30),'http://discord.com/api/webhooks/123456789/'+'a'.repeat(30),HOOK+'/../x'])
  assert.throws(()=>providers.Discord.connect({webhook}),webhook);
 for(const ip of ['127.0.0.1','10.1.1.1','192.168.1.1','169.254.169.254','172.20.0.1','100.64.0.1','::1','fe80::1','fc00::1','::ffff:127.0.0.1','2002:7f00:1::'])assert.equal(publicAddress(ip),false,ip);
 for(const ip of ['93.184.216.34','2606:4700::1111'])assert.equal(publicAddress(ip),true,ip);
 // A public name that resolves to a private address is refused when connecting.
 await assert.rejects(safeFetch('https://inside.example.invalid/',{},(host,o,cb)=>cb(null,[{address:'10.0.0.1',family:4}])),/not a public server/);
 await assert.rejects(safeFetch('https://127.0.0.1/'),/not a public server/);
 assert.equal(composeText({text:'see https://a.invalid',link:'https://a.invalid'},'X'),'see https://a.invalid');
});

test('LinkedIn signs in once per link and posts to the member, with pictures kept on LinkedIn hosts',async()=>{
 const s=setup('LinkedIn'),redirect='http://localhost:4600/oauth/linkedin',app={clientId:'abcd1234efgh',clientSecret:'secretsecret12'};
 assert.throws(()=>s.posting.connect('main',s.account,app),/Sign in with LinkedIn/);
 const authorize=new URL(await s.posting.startSignIn('main',s.account,app,'http://localhost:4600/oauth')),state=authorize.searchParams.get('state');
 assert.equal(authorize.searchParams.get('redirect_uri'),redirect);assert.ok(!authorize.href.includes(app.clientSecret));
 await assert.rejects(s.posting.finishSignIn({state:'forged',code:'c'}),/old or was already used/);assert.equal(s.calls.length,0);
 s.respond(url=>url.includes('accessToken')?Response.json({access_token:'tok-123',expires_in:5184000}):url.includes('userinfo')?Response.json({sub:'abc_1',name:'Member'}):Response.json({id:'urn:li:share:42'}));
 await s.posting.finishSignIn({state,code:'c'});
 await assert.rejects(s.posting.finishSignIn({state,code:'c'}),/already used/);
 assert.equal(s.posting.view('main').connections[s.account].name,'Member');assert.ok(!JSON.stringify(s.posting.view('main')).includes('tok-123'));
 s.approve();assert.equal((await s.send()).url,'https://www.linkedin.com/feed/update/urn:li:share:42/');
 const post=s.calls.at(-1);assert.equal(post.url,'https://api.linkedin.com/v2/ugcPosts');assert.equal(JSON.parse(post.options.body).author,'urn:li:person:abc_1');
 const ctx={name:'LinkedIn',now:Date.now,fetcher:async()=>Response.json({value:{asset:'urn:li:digitalmediaAsset:1',uploadMechanism:{'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest':{uploadUrl:'https://linkedin.com.example.net/u'}}}})};
 await assert.rejects(providers.LinkedIn.send({token:'t',person:'urn:li:person:a'},{text:'x',files:[{type:'image/png',bytes:()=>Buffer.from('x')}]},ctx),/did not accept a picture/);
 s.done();
});

// Signs in against fake Meta or Google, then posts what was approved.
async function signedIn(platform,app,reply){
 const s=setup(platform);s.respond(reply);
 const authorize=new URL(await s.posting.startSignIn('main',s.account,app,'http://localhost:4600/oauth'));
 assert.ok(!authorize.href.includes(app.clientSecret));
 const more=await s.posting.finishSignIn({state:authorize.searchParams.get('state'),code:'c'});
 return {s,authorize,more};
}
const meta={clientId:'123456789012',clientSecret:'secretsecret12'};
const pages={data:[{id:'11',name:'Shop',access_token:'page-token',instagram_business_account:{id:'22',username:'shop'}},{id:'33',name:'Other',access_token:'other-token'}]};

test('Facebook asks which Page, and posts to that one',async()=>{
 const reply=url=>url.includes('access_token')&&url.includes('oauth')?Response.json({access_token:'user-token'}):url.includes('me/accounts')?Response.json(pages):Response.json({id:'11_99'});
 const {s,more}=await signedIn('Facebook',meta,reply);
 assert.deepEqual(more.choices,['Shop','Other']);assert.deepEqual(s.posting.view('main').connections,{});
 await s.posting.finishSignIn({state:more.state,choice:'0'});
 await assert.rejects(s.posting.finishSignIn({state:more.state,choice:'0'}),/already used/);
 assert.equal(s.posting.view('main').connections[s.account].name,'Shop');assert.ok(!JSON.stringify(s.posting.view('main')).includes('page-token'));
 s.approve();assert.equal((await s.send()).url,'https://www.facebook.com/11_99');
 assert.match(s.calls.at(-1).url,/\/11\/(feed|photos)$/);assert.equal(s.calls.at(-1).options.headers.authorization,'OAuth page-token');
 s.done();
});

test('Instagram picks the Page with a linked account, and hosts a picture there before publishing',async()=>{
 const reply=url=>url.includes('oauth')?Response.json({access_token:'user-token'}):url.includes('me/accounts')?Response.json(pages):
  url.includes('/photos')?Response.json({id:'55'}):url.includes('fields=images')?Response.json({images:[{source:'https://cdn.example/p.jpg'}]}):
  url.includes('status_code')?Response.json({status_code:'FINISHED'}):url.includes('permalink')?Response.json({permalink:'https://www.instagram.com/p/abc/'}):Response.json({id:'77'});
 const {s}=await signedIn('Instagram',meta,reply);
 assert.equal(s.posting.view('main').connections[s.account].name,'@shop');
 const seen=[],ctx={name:'Instagram',now:Date.now,wait:async()=>{},fetcher:async(url,options)=>{seen.push({url,options});return reply(url)}};
 const url=await providers.Instagram.send({ig:'22',page:'11',token:'t'},{text:'Hi',files:[{type:'image/jpeg',name:'p.jpg',bytes:()=>Buffer.from('x')}]},ctx);
 assert.equal(url,'https://www.instagram.com/p/abc/');
 assert.match(String(seen[0].options.body),/name="published"\r\n\r\nfalse/);
 assert.match(String(seen.find(c=>c.url.endsWith('/22/media')).options.body),/cdn\.example/);
 assert.match(providers.Instagram.problem({text:'Hi',files:[]}),/needs a picture/);
 s.done();
});

test('YouTube signs in on this computer, refreshes before uploading, and takes one video',async()=>{
 const app={clientId:'12345-abc.apps.googleusercontent.com',clientSecret:'GOCSPX-secretsecret'};
 const reply=url=>url.includes('oauth2.googleapis')?Response.json({access_token:'a',refresh_token:'r'}):url.includes('channels')?Response.json({items:[{snippet:{title:'My channel'}}]}):Response.json({id:'dQw4w9WgXcQ'});
 const {s,authorize}=await signedIn('YouTube',app,reply);
 assert.equal(authorize.searchParams.get('redirect_uri'),'http://127.0.0.1:4600/oauth/youtube');
 assert.equal(s.posting.view('main').connections[s.account].name,'My channel');
 let body;const ctx={name:'YouTube',now:Date.now,fetcher:async(url,options)=>{if(url.includes('/upload/'))body=String(options.body);return reply(url)}};
 const video={type:'video/mp4',name:'v.mp4',bytes:()=>Buffer.from('movie')};
 assert.equal(await providers.YouTube.send({refresh:'r',clientId:app.clientId,clientSecret:app.clientSecret},{text:'Title <here>\nMore',files:[video]},ctx),'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
 assert.match(body,/"title":"Title here"/);assert.match(body,/movie/);
 assert.match(providers.YouTube.problem({text:'x',files:[]}),/one video/);
 s.done();
});

test('keys are typed once, shared by Facebook and Instagram, kept from the page, and kept only when they work',async()=>{
 const reply=url=>url.includes('oauth')?Response.json({access_token:'user-token'}):Response.json(pages);
 const s=setup('Instagram'),start=fields=>s.posting.startSignIn('main',s.account,fields,'http://localhost:4600/oauth'),stateOf=url=>new URL(url).searchParams.get('state');
 await assert.rejects(start({}),/Enter the keys/);
 s.respond(()=>new Response('{}',{status:400}));
 await assert.rejects(s.posting.finishSignIn({state:stateOf(await start(meta)),code:'c'}),/did not complete/);
 assert.deepEqual(s.posting.view('main').apps,[]);assert.match(s.posting.view('main').problems[s.account],/did not complete/);
 s.respond(reply);await s.posting.finishSignIn({state:stateOf(await start(meta)),code:'c'});
 assert.deepEqual(s.posting.view('main').problems,{});assert.deepEqual(s.posting.view('main').apps,['meta']);
 assert.ok(!JSON.stringify(s.posting.view('main')).includes(meta.clientSecret));
 s.run({type:'account',platform:'Facebook',label:'Page'});
 const page=s.ws.row.payload.accounts.at(-1).id,again=new URL(await s.posting.startSignIn('main',page,{},'http://localhost:4600/oauth'));
 assert.equal(again.searchParams.get('client_id'),meta.clientId);
 const more=await s.posting.finishSignIn({state:again.searchParams.get('state'),code:'c'});
 await assert.rejects(s.posting.finishSignIn({state:more.state,choice:'length'}),/Choose one/);
 await assert.rejects(s.posting.finishSignIn({state:stateOf(await start({})),error:'access_denied'}),/cancelled/);
 const file=path.join(s.dir,'developer-apps.json');
 globalThis.cosVault={seal:t=>Buffer.from(t).toString('base64'),open:t=>Buffer.from(t,'base64').toString()};
 try{assert.ok(fs.readFileSync(file,'utf8').includes(meta.clientSecret));s.posting.protect();assert.ok(!fs.readFileSync(file,'utf8').includes(meta.clientSecret));await start({});
  assert.deepEqual(s.posting.forgetApp('main',s.account).apps,[]);assert.ok(s.posting.view('main').connections[s.account])}finally{delete globalThis.cosVault}
 s.done();
});

test('Mastodon needs only the server name: it gets its own keys, then signs in',async()=>{
 const s=setup('Mastodon');
 s.respond(url=>Response.json(url.endsWith('/api/v1/apps')?{client_id:'id',client_secret:'hidden'}:url.endsWith('/oauth/token')?{access_token:'tok'}:{username:'me'}));
 const authorize=new URL(await s.posting.startSignIn('main',s.account,{instance:'example.social'},'http://localhost:4600/oauth'));
 assert.equal(authorize.origin,'https://example.social');assert.ok(!authorize.href.includes('hidden'));
 assert.equal(authorize.searchParams.get('redirect_uri'),'http://localhost:4600/oauth/mastodon');
 await s.posting.finishSignIn({state:authorize.searchParams.get('state'),code:'c'});
 assert.equal(s.posting.view('main').connections[s.account].name,'@me@example.social');assert.deepEqual(s.posting.view('main').apps,[]);
 s.respond(()=>{throw Error('down')});
 await assert.rejects(s.posting.startSignIn('main',s.account,{instance:'example.social'},'http://localhost:4600/oauth'),/could not be reached/);
 s.done();
});

test('a large upload is given longer than a small one',()=>{
 assert.equal(sendTimeout(0),180000);
 assert.equal(sendTimeout(200*1048576),180000+2097152);
});

// A made-up Uplika: registration, sign-in, tools over MCP and background sending.
function uplika(s,{accounts=[],workspaces=null}={}){
 const seen=[];let target={status:'published',url:'https://www.linkedin.com/feed/x'},refuse=null,token='a1',refreshes=0,ends=false;
 s.respond(async(url,o={})=>{
  const path=url.replace('https://api.uplika.com/',''),form=typeof o.body==='string'&&!o.body.startsWith('{')?Object.fromEntries(new URLSearchParams(o.body)):null,body=form??(typeof o.body==='string'?JSON.parse(o.body):o.body);
  if(url==='https://files.example/put'){seen.push({path:'put',method:o.method,body,auth:o.headers.authorization});return new Response('')}
  assert.ok(url.startsWith('https://api.uplika.com/'),url);
  if(path.endsWith('/register')){seen.push({path:'register',body});return Response.json({client_id:'client-1'})}
  if(path.endsWith('/token')){
   seen.push({path:'token',body});if(ends&&body.refresh_token)return Response.json({error:'invalid_grant'},{status:400});
   if(body.refresh_token){refreshes++;assert.equal(body.refresh_token,'r'+refreshes);token='a'+(refreshes+1)}
   return Response.json({access_token:token,refresh_token:'r'+(refreshes+1),expires_in:3600});
  }
  assert.equal(path,'mcp');if(o.headers.authorization!=='Bearer '+token)return new Response('{}',{status:401});
  if(body.method==='initialize')return Response.json({id:body.id,result:{protocolVersion:'2025-06-18'}},{headers:{'mcp-session-id':'s1'}});
  assert.equal(o.headers['mcp-session-id'],'s1');if(body.method.startsWith('notifications/'))return new Response('',{status:202});
  const answer=result=>new Response('event: message\ndata: '+JSON.stringify({jsonrpc:'2.0',id:body.id,result})+'\n\n',{headers:{'content-type':'text/event-stream'}});
  if(body.method==='tools/list')return answer({tools:[{name:'media_complete',inputSchema:{properties:{mediaId:{}}}},{name:'get_post',inputSchema:{properties:{id:{}}}}]});
  const {name,arguments:args}=body.params;seen.push({path:name,body:args});
  const say=(out,isError=false)=>answer({content:[{type:'text',text:JSON.stringify(out)}],isError});
  if(name==='list_accounts')return workspaces&&!args.workspaceId?say({error:{code:'workspace_required',message:'Which one?',workspaces}},true):say({data:accounts.filter(a=>!workspaces||a.in===args.workspaceId)});
  if(name==='media_presign')return say({id:'med_1',uploadUrl:'https://files.example/put',contentType:args.contentType});
  if(name==='media_complete')return say({id:'med_1'});
  if(name==='publish')return refuse?say(refuse,true):say({id:'post_1',status:'publishing'});
  return say({id:'post_1',targets:[target]});
 });
 return {seen,accounts,target:v=>target=v,refuse:v=>refuse=v,end:()=>ends=true,of:name=>seen.filter(c=>c.path===name)};
}
const back='http://localhost:4600/oauth',stateOf=url=>new URL(url).searchParams.get('state');
const asha={id:'acc_asha',platform:'linkedin',displayName:'Asha',status:'active'};
const allow=async s=>s.posting.finishQuick({state:stateOf(await s.posting.startQuick('main',s.account,back)),code:'c'});
test('Uplika needs no key: allow once, connect, send with a file, and the next account is one press',async()=>{
 const s=setup('LinkedIn'),u=uplika(s,{accounts:[asha]});s.approve();
 const url=new URL(await s.posting.startQuick('main',s.account,back)),q=url.searchParams;
 assert.equal(url.origin+url.pathname,'https://api.uplika.com/api/auth/oauth2/authorize');assert.equal(q.get('code_challenge_method'),'S256');assert.ok(!q.get('scope').includes('ads'));
 assert.deepEqual(u.of('register')[0].body.redirect_uris,[back+'/quick']);
 assert.equal(await s.posting.finishQuick({state:q.get('state'),code:'c'}),undefined);
 const {createHash}=await import('node:crypto');assert.equal(createHash('sha256').update(u.of('token')[0].body.code_verifier).digest('base64url'),q.get('code_challenge'));
 await assert.rejects(s.posting.finishQuick({state:q.get('state'),code:'c'}),/old/);
 const view=s.posting.view('main');assert.match(view.connections[s.account].name,/Asha/);assert.ok(!/"a1"|"r1"/.test(JSON.stringify(view)));
 const picture={id:'11111111-1111-4111-8111-111111111111.png',name:'a.png',type:'image/png',size:3};
 fs.mkdirSync(path.join(s.dir,'media'),{recursive:true});fs.writeFileSync(path.join(s.dir,'media',picture.id),'abc');s.ws.row.payload.library[0].media=[picture];
 const sent=await s.send();assert.equal(sent.status,'sent',JSON.stringify(sent));assert.equal(sent.url,'https://www.linkedin.com/feed/x');
 assert.deepEqual(u.of('put')[0],{path:'put',method:'PUT',body:Buffer.from('abc'),auth:undefined});assert.deepEqual(u.of('media_complete')[0].body,{mediaId:'med_1'});
 assert.deepEqual(u.of('publish')[0].body,{content:'Hello #launch',accountIds:['acc_asha'],mediaIds:['med_1']});
 s.run({type:'account',platform:'Threads',label:'T'});u.accounts.push({id:'acc_t',platform:'threads',handle:'asha',status:'active'});
 const threads=s.ws.row.payload.accounts.at(-1).id;assert.equal(await s.posting.startQuick('main',threads,back),null);assert.match(s.posting.view('main').connections[threads].name,/asha/);
 assert.deepEqual(s.posting.forgetQuick('main').connections,{});await assert.rejects(s.posting.send('main',{plan:s.plan,account:threads}),/Connect/);s.done();
});
test('without that account on Uplika the page says what to do, an account is used once, and several are asked about',async()=>{
 const s=setup('LinkedIn'),u=uplika(s,{accounts:[{...asha,status:'expired'}]});
 const next=await allow(s);assert.equal(next.links.length,2);assert.equal(s.posting.view('main').connections[s.account],undefined);
 u.accounts[0].status='active';await s.posting.finishQuick({state:stateOf(next.links[1][1]),code:'c'});assert.equal(u.of('register').length,1);
 s.run({type:'account',platform:'LinkedIn',label:'Two'});const two=s.ws.row.payload.accounts.at(-1).id;
 const page=await s.posting.startQuick('main',two,back);assert.ok(page.startsWith(back+'/quick?state='));
 assert.ok((await s.posting.finishQuick({state:stateOf(page)})).links);
 await assert.rejects(s.posting.finishQuick({state:stateOf((await s.posting.finishQuick({state:stateOf(await s.posting.startQuick('main',two,back))})).links[1][1]),error:'access_denied'}),/cancelled/);
 assert.match(s.posting.view('main').problems[two],/cancelled/);s.done();
 const w=setup('LinkedIn'),v=uplika(w,{accounts:[{...asha,in:'ws_1'},{id:'acc_shop',platform:'linkedin',handle:'shop',in:'ws_2'}],workspaces:[{id:'ws_1',name:'Me'},{id:'ws_2',name:'Shop'}]});w.approve();
 const ask=await allow(w);assert.deepEqual(ask.choices,['Asha (Me)','shop (Shop)']);
 await w.posting.finishQuick({state:ask.state,choice:'1'});assert.equal((await w.send()).status,'sent');
 assert.deepEqual(v.of('publish')[0].body,{content:'Hello #launch',accountIds:['acc_shop'],workspaceId:'ws_2'});w.done();
});
test('the Uplika sign-in renews itself, and says so when it ended',async()=>{
 const s=setup('LinkedIn'),u=uplika(s,{accounts:[asha]});s.approve();await allow(s);await s.tick(start+2*3600000);
 assert.equal((await s.send()).status,'sent');assert.equal(u.of('token').length,2);s.done();
 const d=setup('LinkedIn'),v=uplika(d,{accounts:[asha]});d.approve();await allow(d);v.end();await d.tick(start+2*3600000);
 assert.equal((await d.send()).status,'failed');assert.equal(v.of('publish').length,0);assert.equal(d.posting.view('main').connections[d.account].expired,true);
 assert.match(await d.posting.startQuick('main',d.account,back),/authorize/);d.done();
});
test('an unfinished or refused Uplika post is never shown as posted',async()=>{
 for(const [set,status] of [[u=>u.target({status:'publishing'}),'uncertain'],[u=>u.target({status:'failed',errorCode:'publish_outcome_unknown'}),'uncertain'],[u=>u.target({status:'failed',error:{message:'Duplicate'}}),'failed'],[u=>u.refuse({error:{code:'content_too_long',message:'Too long'}}),'failed'],[u=>u.refuse({oops:1}),'uncertain']]){
  const s=setup('LinkedIn'),u=uplika(s,{accounts:[asha]});s.approve();await allow(s);set(u);
  await s.send();assert.equal(s.log().status,status);assert.equal(u.of('publish').length,1);s.done();
 }
});
// A made-up Buffer, answering in the shapes its documentation describes.
function buffer(s,{channels}){
 const seen=[],id=n=>String(n).padStart(24,'0');let post={status:'sent',externalLink:'https://x.com/a/1'},refuse=null;
 s.respond(async(url,o={})=>{
  if(url==='https://auth.buffer.com/reg')return Response.json({client_id:'b-client'});
  if(url==='https://auth.buffer.com/token')return Response.json({access_token:'b1',refresh_token:'br1',expires_in:3600});
  if(url==='https://uploads.buffer.com/u/1'){seen.push({path:'put',body:o.body,auth:o.headers.authorization});return Response.json({id:id(7),status:'processing'})}
  assert.equal(url,'https://mcp.buffer.com/mcp');assert.equal(o.headers.authorization,'Bearer b1');
  const {method,params,id:n}=JSON.parse(o.body);
  if(method!=='tools/call')return Response.json({id:n,result:{}});
  seen.push({path:params.name,body:params.arguments});
  if(params.name==='create_post'&&refuse)return Response.json({id:n,result:{isError:true,content:[{type:'text',text:refuse}]}});
  const out={get_account:{account:{organizations:[{id:id(1),name:'Me'}]}},list_channels:{channels},upload_asset:{id:id(7),uploadUrl:'https://uploads.buffer.com/u/1'},list_assets:{assets:[{id:id(7),status:'ready'}]},
   create_post:{post:{id:id(9),status:'sending'}},get_post:{id:id(9),...post}}[params.name];
  return Response.json({id:n,result:{content:[{type:'text',text:JSON.stringify(out)}]}});
 });
 return {id,post:v=>post=v,refuse:v=>refuse=v,of:name=>seen.filter(c=>c.path===name)};
}
const x={id:'0'.repeat(23)+'5',service:'twitter',name:'asha',type:'profile'};
const viaBuffer=async s=>s.posting.finishQuick({state:stateOf(await s.posting.startQuick('main',s.account,back,'buffer')),code:'c'});
test('Buffer posts at once with a file, beside Uplika, and skips channels it cannot post to',async()=>{
 const s=setup('X'),b=buffer(s,{channels:[x,{...x,id:'0'.repeat(23)+'6',isLocked:true},{...x,id:'0'.repeat(23)+'8',service:'linkedin'}]});s.approve();
 const q=new URL(await s.posting.startQuick('main',s.account,back,'buffer')).searchParams;assert.equal(q.get('prompt'),'consent');assert.ok(q.get('scope').includes('offline_access'));
 assert.equal(await s.posting.finishQuick({state:q.get('state'),code:'c'}),undefined);
 assert.match(s.posting.view('main').connections[s.account].name,/asha \(through Buffer\)/);
 const picture={id:'11111111-1111-4111-8111-111111111111.png',name:'a.png',type:'image/png',size:3};
 fs.mkdirSync(path.join(s.dir,'media'),{recursive:true});fs.writeFileSync(path.join(s.dir,'media',picture.id),'abc');s.ws.row.payload.library[0].media=[picture];
 const sent=await s.send();assert.equal(sent.status,'sent',JSON.stringify(sent));assert.equal(sent.url,'https://x.com/a/1');
 assert.deepEqual(b.of('put'),[{path:'put',body:Buffer.from('abc'),auth:undefined}]);
 assert.deepEqual(b.of('create_post')[0].body,{channelId:x.id,schedulingType:'automatic',mode:'shareNow',text:'Hello #launch',assets:[{image:{id:b.id(7)}}]});
 await assert.rejects(s.posting.startQuick('main',s.account,back,'constructor'),/not offered/);
 assert.deepEqual(s.posting.forgetQuick('main','uplika').connections[s.account].via,'buffer');assert.deepEqual(s.posting.forgetQuick('main','buffer').connections,{});s.done();
});
test('an unfinished or refused Buffer post is never shown as posted',async()=>{
 for(const [set,status] of [[b=>b.post({status:'sending'}),'uncertain'],[b=>b.post({status:'error',error:{message:'Duplicate'}}),'failed'],[b=>b.refuse('Post is too long'),'failed'],[b=>b.refuse('Unexpected error'),'uncertain']]){
  const s=setup('X'),b=buffer(s,{channels:[x]});s.approve();await viaBuffer(s);set(b);
  await s.send();assert.equal(s.log().status,status);assert.equal(b.of('create_post').length,1);assert.ok(b.of('get_post').length<=12);s.done();
 }
});
test('a build with its own Google client needs no keys, and proves the sign-in with PKCE',async()=>{
 const s=setup('YouTube');
 try{
  Object.assign(process.env,{COS_GOOGLE_CLIENT_ID:'built-in.apps.googleusercontent.com',COS_GOOGLE_CLIENT_SECRET:'built-in-secret'});
  assert.deepEqual(s.posting.view('main').apps,['google']);
  const url=new URL(await s.posting.startSignIn('main',s.account,{},back)),q=url.searchParams;
  assert.equal(q.get('client_id'),'built-in.apps.googleusercontent.com');assert.equal(q.get('code_challenge_method'),'S256');assert.ok(!url.href.includes('built-in-secret'));
  let body;s.respond((address,o)=>{if(address.includes('/token')){body=new URLSearchParams(o.body);return Response.json({access_token:'a',refresh_token:'r',expires_in:3600})}return Response.json({items:[{id:'c',snippet:{title:'Channel'}}]})});
  await s.posting.finishSignIn({state:q.get('state'),code:'x'});
  const {createHash}=await import('node:crypto');
  assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),q.get('code_challenge'));
  assert.ok(!fs.existsSync(path.join(s.dir,'developer-apps.json')));
 }finally{delete process.env.COS_GOOGLE_CLIENT_ID;delete process.env.COS_GOOGLE_CLIENT_SECRET;s.done()}
});
