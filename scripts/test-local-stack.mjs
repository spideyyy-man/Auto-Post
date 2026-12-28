// Against the running stack from start.sh, on a throwaway CI runner only: it writes to the workspace and to
// Postiz's database. A made-up Postiz user and channel; the post is dated a month ahead and WhatsApp is never
// linked, so nothing leaves the machine.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';

if(!process.env.CI)throw Error('Run this only on a CI runner.');
const app='http://127.0.0.1:4600',postiz='http://localhost:4007';
const compose=(args,input)=>execFileSync('docker',['compose',...args],{cwd:new URL('../docker/local/',import.meta.url),input,encoding:'utf8',env:{...process.env,COS_UID:String(process.getuid()),COS_GID:String(process.getgid())}});
const sql=q=>compose(['exec','-T','postgres','psql','-U','cos_admin','-d','cos_postiz','-v','ON_ERROR_STOP=1','-Atq'],q).trim();
async function call(route,body,status=200){
 const r=await fetch(app+route,body?{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer local'},body:JSON.stringify(body)}:{headers:{authorization:'Bearer local'}});
 const data=await r.json();assert.equal(r.status,status,route+' '+JSON.stringify(data));return data;
}

// Every published port is on this computer only.
const ports=execFileSync('docker',['ps','--format','{{.Ports}}'],{encoding:'utf8'});
assert.ok(!/0\.0\.0\.0|\[?::\]?:\d+->/.test(ports),ports);

const register=await fetch(postiz+'/api/auth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({provider:'LOCAL',email:'ci@example.com',password:randomBytes(16).toString('hex'),company:'Synthetic CI'})});
assert.ok(register.ok,'register '+register.status+' '+await register.clone().text());
const cookie=register.headers.getSetCookie().find(c=>c.startsWith('auth='));
assert.ok(cookie,'no sign-in cookie');
let self=null;
for(let attempt=0;attempt<5;attempt++){
 const r=await fetch(postiz+'/api/user/self',{headers:{cookie:cookie.split(';')[0]}});
 if(r.ok){
  const text=await r.text();
  try{self=JSON.parse(text);break}catch{}
 }else if(r.status!==502&&r.status!==503)throw Error('user/self failed with HTTP '+r.status);
 await new Promise(done=>setTimeout(done,1000));
}
assert.ok(self?.publicApi,'no API key');
sql(`INSERT INTO "Integration" ("id","internalId","organizationId","name","providerIdentifier","type","token","disabled","updatedAt") SELECT 'ci-channel','ci-channel',"id",'Synthetic channel','linkedin','social','not-a-provider-token',false,CURRENT_TIMESTAMP FROM "Organization";`);

await call('/api/postiz',{action:'connect',key:'0'.repeat(64)},502);
const connected=await call('/api/postiz',{action:'connect',key:self.publicApi});
assert.ok(!JSON.stringify(connected).includes(self.publicApi));
assert.deepEqual(connected.channels.map(c=>c.id),['ci-channel']);

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpgEgAAAABJRU5ErkJggg==','base64');
const upload=await (await fetch(app+'/api/media',{method:'POST',headers:{'content-type':'image/png'},body:png})).json();
let workspace=await call('/api/workspace');
const run=async op=>workspace=await call('/api/workspace',{version:workspace.version,op});
await run({type:'account',platform:'LinkedIn',label:'CI account'});
await run({type:'reference',label:'CI post',text:'Synthetic post',media:[{id:upload.id,name:'dot.png',size:upload.size}],metadata:{format:'text',stage:'ready',platforms:[]}});
const account=workspace.state.accounts.at(-1).id,reference=workspace.state.library.at(-1);
await run({type:'plan',mode:'shared',targets:[{account,reference:reference.id,revision:reference.revision}],at:Date.now()+30*86400000,when:'later',approval:true});
const plan=workspace.state.plans.at(-1).id;
await call('/api/postiz',{action:'map',account,channel:'ci-channel'});
await call('/api/postiz',{action:'send',plan,account,version:workspace.version},400);
await call('/api/postiz',{action:'send',confirm:true,plan,account,version:workspace.version},409);
await run({type:'approve',id:plan});
const sent=await call('/api/postiz',{action:'send',confirm:true,plan,account,version:workspace.version});
assert.equal(sent.result.state,'accepted',sent.result.detail);

// After a restart the record still stops a second submit, and Postiz reports the post as waiting.
compose(['restart','app']);
for(let i=0;;i++){try{await call('/api/postiz');break}catch(e){if(i>30)throw e;await new Promise(done=>setTimeout(done,2000))}}
const again=await call('/api/postiz',{action:'send',confirm:true,plan,account,version:workspace.version});
assert.equal(again.result.duplicate,true);
const status=await call('/api/postiz',{action:'refresh'});
assert.equal(status.sent[plan+'|'+account].state,'QUEUE');
assert.equal(sql('SELECT count(*)||\' \'||min("state"::text) FROM "Post";'),'1 QUEUE');
assert.match(sql('SELECT "image" FROM "Post";'),/"path":"\/\d{4}\//);

// WhatsApp: off, unlinked, and a send is refused.
const wa=await call('/api/whatsapp');
assert.deepEqual([wa.available,wa.status,wa.reminders,wa.qr],[true,'unlinked',false,'']);
const refused=await call('/api/whatsapp',{action:'send',confirm:true,plan,account,to:'15550000000',version:workspace.version});
assert.equal(refused.result.state,'blocked');
assert.ok(!compose(['logs','--no-color','whatsapp']).includes('whatsapp:'),'WhatsApp tried to connect');
console.log('PASS: full stack, synthetic Postiz user and channel, one scheduled post with a picture, WhatsApp unlinked, nothing sent');
