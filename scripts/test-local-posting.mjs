// Direct posting with fake services only: nothing here talks to a real network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createBrands} from './studio-local-brands.mjs';
import {createPosting,providers,publicAddress,safeFetch,composeText,facets} from './studio-local-posting.mjs';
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
  assert.throws(()=>providers.Mastodon.connect({instance,token:'t'.repeat(40)}),instance);
 assert.equal(providers.Mastodon.connect({instance:'mastodon.social',token:'t'.repeat(40)}).instance,'https://mastodon.social');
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
 const authorize=new URL(s.posting.startSignIn('main',s.account,app,redirect)),state=authorize.searchParams.get('state');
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
