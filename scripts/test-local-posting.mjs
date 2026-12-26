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

// A made-up Upload-Post: profiles, one sign-in page and background sending.
function uploadPost(s,{users=[],limit=2}={}){
 const seen=[];let state='completed',result={platform:'linkedin',success:true,post_url:'https://www.linkedin.com/feed/x'};
 s.respond(async(url,o={})=>{
  const path=url.replace('https://api.upload-post.com/api/',''),body=typeof o.body==='string'&&o.body.startsWith('{')?JSON.parse(o.body):o.body;
  assert.ok(url.startsWith('https://api.upload-post.com/api/'),url);seen.push({path,method:o.method||'GET',body,key:new Headers(o.headers).get('authorization'),type:new Headers(o.headers).get('content-type')});
  if(!seen.at(-1).key?.endsWith('good-key-0123456789'))return Response.json({success:false},{status:401});
  if(path==='uploadposts/users'&&o.method==='POST'){if(users.length>=limit)return Response.json({success:false},{status:403});users.push({username:body.username,social_accounts:{}});return Response.json({profile:users.at(-1)},{status:201})}
  if(path==='uploadposts/users')return Response.json({profiles:users});
  if(path.startsWith('uploadposts/oauth/'))return Response.json({authorize_url:'https://www.linkedin.com/oauth?x=1'});
  if(path==='uploadposts/users/social'){delete users.find(u=>u.username===body.profile_username).social_accounts[body.social_platform];return Response.json({success:true})}
  if(path.startsWith('uploadposts/users/'))return Response.json({profile:users.find(u=>u.username===path.split('/').at(-1))});
  if(path.startsWith('uploadposts/status'))return Response.json({status:state,results:[result]});
  return Response.json({success:true,request_id:'req-12345'});
 });
 return {seen,users,later:v=>state=v,result:v=>result=v};
}
const KEY='good-key-0123456789',back='http://localhost:4600/oauth';
test('quick sign-in keeps one key, connects after the return, sends once and disconnects',async()=>{
 const s=setup('LinkedIn'),u=uploadPost(s);s.approve();
 await assert.rejects(s.posting.startQuick('main',s.account,'',back),/Paste/);
 await assert.rejects(s.posting.startQuick('main',s.account,'wrong-key-0123456789',back),/did not accept/);
 assert.deepEqual(s.posting.view('main').apps,[]);
 assert.equal(await s.posting.startQuick('main',s.account,KEY,back),'https://www.linkedin.com/oauth?x=1');
 assert.deepEqual(s.posting.view('main').apps,['quick']);
 const {redirect_url,profile}=u.seen.at(-1).body,state=new URL(redirect_url).searchParams.get('state');assert.equal(profile,'content-os-1');
 // Coming back is not proof: the account must be there.
 await assert.rejects(s.posting.finishQuick({state,connect_status:'success'}),/not connected/);
 u.users[0].social_accounts.linkedin={display_name:'Asha',reauth_required:false};
 await s.posting.finishQuick({state,connect_status:'success'});await assert.rejects(s.posting.finishQuick({state,connect_status:'success'}),/old/);
 const view=s.posting.view('main');assert.match(view.connections[s.account].name,/Asha/);assert.ok(!JSON.stringify(view).includes(KEY));
 assert.equal((await s.send()).status,'sent');
 const sent=u.seen.find(c=>c.path==='upload_text'),form=await new Response(sent.body,{headers:{'content-type':sent.type}}).formData();assert.equal(form.get('user'),'content-os-1');assert.equal(form.get('title'),'Hello #launch');
 s.posting.disconnect('main',s.account);await new Promise(setImmediate);assert.equal(u.users[0].social_accounts.linkedin,undefined);s.done();
});
test('quick sign-in without a return is noticed only when the account changed, and cancelling says so',async()=>{
 const s=setup('LinkedIn'),u=uploadPost(s,{users:[{username:'content-os-1',social_accounts:{linkedin:{display_name:'Old'}}},{username:'mine',social_accounts:{}}]});
 await s.posting.startQuick('main',s.account,KEY,back);
 assert.equal((await s.posting.checkQuick('main',s.account)).connections[s.account],undefined);
 u.users[0].social_accounts.linkedin={display_name:'New'};
 assert.match((await s.posting.checkQuick('main',s.account)).connections[s.account].name,/New/);
 await s.posting.startQuick('main',s.account,'',back);const state=new URL(u.seen.at(-1).body.redirect_url).searchParams.get('state');
 await assert.rejects(s.posting.finishQuick({state,connect_status:'cancelled'}),/cancelled/);assert.match(s.posting.view('main').problems[s.account],/cancelled/);s.done();
});
test('a second account gets its own profile, and a full plan is explained',async()=>{
 const s=setup('LinkedIn'),u=uploadPost(s,{limit:1});
 await s.posting.startQuick('main',s.account,KEY,back);u.users[0].social_accounts.linkedin='asha';await s.posting.checkQuick('main',s.account);
 s.run({type:'account',platform:'LinkedIn',label:'Two'});
 await assert.rejects(s.posting.startQuick('main',s.ws.row.payload.accounts[1].id,'',back),/no profile left/);s.done();
});
test('an unfinished or refused Upload-Post job is never shown as posted',async()=>{
 for(const [set,status] of [[u=>u.later('pending'),'uncertain'],[u=>u.result({platform:'linkedin',success:false,message:'Duplicate'}),'failed']]){
  const s=setup('LinkedIn'),u=uploadPost(s);s.approve();await s.posting.startQuick('main',s.account,KEY,back);u.users[0].social_accounts.linkedin='asha';await s.posting.checkQuick('main',s.account);
  set(u);await s.send().catch(()=>{});assert.equal(s.log().status,status);
  assert.equal(u.seen.filter(c=>c.path==='upload_text').length,1);s.done();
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
