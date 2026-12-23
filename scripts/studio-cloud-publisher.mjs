// Server-only /api/publisher and approval alerts. Tenant settings live behind cos_preview_publisher (see
// sql/cos-preview-publisher.sql). The Postiz key is encrypted here and never sent back to the browser.
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {createPostizPublisher,createReviewAlerts} from './studio-cloud-connectors.mjs';
import {createStudioCloudStore} from './studio-cloud-store.mjs';
import {isPlanStale} from './studio-cloud-rules.mjs';

const fail=(m,code=400)=>{throw Object.assign(Error(m),{code})};
const plain=v=>v.toLowerCase().replace(/[^a-z]/g,'');
// Planning platform names whose Postiz identifier differs.
const aliases={googlebusinessprofile:'gmb',farcaster:'wrapcast'};
export const fits=(channel,account)=>plain(channel.platform).replace(/(?<=.)(standalone|page)$/,'')===(aliases[plain(account.platform)]??plain(account.platform));
// Fields Postiz requires for a text post. Platforms needing more are refused by Postiz and reported as blocked.
export const platformSettings={x:{who_can_reply_post:'everyone'}};

export function createStudioPublisher({url,publishableKey,writeCapability,env={},fetcher=fetch}){
 const secret=/^[0-9a-f]{64}$/i.test(env.COS_SECRETS_KEY||'')?Buffer.from(env.COS_SECRETS_KEY,'hex'):null;
 const baseUrl=env.COS_POSTIZ_URL,dryRun=env.COS_PUBLISH_DRY_RUN!=='0';
 const enabled=env.COS_PUBLISH_ENABLED==='1'&&!!secret&&createPostizPublisher({baseUrl,apiKey:'url-check',enabled:true}).enabled;
 const alerts=createReviewAlerts({telegramToken:env.COS_TELEGRAM_BOT_TOKEN,resendKey:env.COS_RESEND_API_KEY,brevoKey:env.COS_BREVO_API_KEY,from:env.COS_ALERT_FROM,fetcher});
 const alerting=alerts.telegram||alerts.email;

 // The owner id is authenticated data, so a ciphertext copied to another tenant does not decrypt.
 function seal(owner,text){
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',secret,iv).setAAD(Buffer.from(owner));
  const body=Buffer.concat([c.update(text,'utf8'),c.final()]);
  return Buffer.concat([iv,c.getAuthTag(),body]).toString('base64');
 }
 function unseal(owner,sealed){
  try{
   const b=Buffer.from(sealed,'base64'),d=createDecipheriv('aes-256-gcm',secret,b.subarray(0,12),{authTagLength:16}).setAAD(Buffer.from(owner)).setAuthTag(b.subarray(12,28));
   return Buffer.concat([d.update(b.subarray(28)),d.final()]).toString('utf8');
  }catch{fail('The saved key can no longer be read. Save it again.',409)}
 }
 async function db(token,action,args={}){
  const res=await fetcher(new URL('/rest/v1/rpc/cos_preview_publisher',url),{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{apikey:publishableKey,Authorization:token,'x-cos-preview-proof':writeCapability,'Content-Type':'application/json'},body:JSON.stringify({p_action:action,p_args:args})});
  if(!res.ok)throw Error('Publisher storage failed: '+res.status);
  return res.json();
 }
 const ledger=token=>({
  get:key=>db(token,'lookup',{key}),
  set:(key,v)=>v.state==='accepted'?db(token,'finish',{key,postId:v.postId}):db(token,'claim',{key}),
  delete:key=>db(token,'release',{key})
 });
 const view=row=>({publishing:{enabled,dryRun,hasKey:!!row?.key,channels:row?.channels||{}},alerts:{telegram:alerts.telegram,email:alerts.email,chatId:row?.telegram||'',emailOn:!!row?.email}});

 async function run(body,owner,token){
  const current=async()=>view(await db(token,'get'));
  if(body.action==='remove-key'){await db(token,'set-key',{key:null});return current()}
  if(body.action==='alerts'){
   if(!alerting)fail('Alerts are disabled on this deployment.',409);
   if(typeof body.chatId!=='string'||!/^(-?\d{4,20})?$/.test(body.chatId)||typeof body.email!=='boolean')fail('Enter a numeric Telegram chat ID, or leave it empty.');
   await db(token,'alerts',{telegram:body.chatId,email:body.email});return current();
  }
  if(!enabled)fail('Publishing is disabled on this deployment.',409);
  if(body.action==='save-key'){
   if(typeof body.key!=='string'||!/^[\x21-\x7e]{8,500}$/.test(body.key))fail('Enter the API key from Postiz settings.');
   await db(token,'set-key',{key:seal(owner,body.key)});return current();
  }
  if(!['channels','map','send'].includes(body.action))fail('Unknown action.');
  const row=await db(token,'get');
  if(!row?.key)fail('Save your Postiz API key first.',409);
  const publisher=createPostizPublisher({baseUrl,apiKey:unseal(owner,row.key),fetcher,enabled:true,dryRun,ledger:ledger(token)});
  const channels=async()=>{const r=await publisher.listChannels();if(r.state!=='accepted')fail(r.detail,502);return r.channels};
  if(body.action==='channels')return {channels:await channels()};
  const workspace=await createStudioCloudStore({url,publishableKey,writeCapability,token,fetcher}).read(owner);
  const state=workspace?.payload,account=state?.accounts.find(a=>a.id===body.account);
  if(!account)fail('Account no longer exists.',409);
  if(body.action==='map'){
   let channel=null;
   if(body.channel!==''){
    channel=(await channels()).find(c=>c.id===body.channel);
    if(!channel||!fits(channel,account))fail('Choose a Postiz channel on the same platform as the account.');
   }
   await db(token,'map',{account:account.id,channel:channel?.id??null});return current();
  }
  if(typeof body.text!=='string'||!body.text.trim()||body.text.length>10000)fail('Enter the post text (up to 10000 characters).');
  if(body.version!==workspace.version)fail('Workspace changed; reload and retry.',409);
  const plan=state.plans.find(p=>p.id===body.plan),target=plan?.targets.find(t=>t.account===account.id);
  if(!target||target.posted||plan.status!=='approved'||isPlanStale(state,plan))fail('Only a current, approved plan can be sent.',409);
  const id=row.channels?.[account.id],channel=id&&(await channels()).find(c=>c.id===id);
  if(!channel||!fits(channel,account))fail('Map this account to a Postiz channel first.',409);
  return {result:await publisher.schedule({
   post:{id:plan.id+':'+account.id,revision:target.revision,content:body.text,approved:true},channel,
   date:plan.when==='now'?Date.now()+60000:target.at??plan.at,settings:platformSettings[channel.platform]
  })};
 }

 const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 async function handle(req){
  try{
   const token=req.headers.get('authorization');
   if(!token||!/^Bearer [^\s]+$/.test(token))return reply({error:'Sign in required'},401);
   const auth=await fetcher(new URL('/auth/v1/user',url),{headers:{apikey:publishableKey,Authorization:token}});
   if(!auth.ok)return reply({error:'Sign in required'},401);
   const owner=(await auth.json()).id;
   if(req.method==='GET')return reply(view(enabled||alerting?await db(token,'get'):null));
   if(req.method!=='POST')return reply({error:'Method not allowed'},405);
   if(!req.headers.get('content-type')?.startsWith('application/json'))return reply({error:'JSON required'},415);
   const raw=await req.text();if(raw.length>65536)return reply({error:'Request too large'},413);
   const body=JSON.parse(raw);
   if(!body||typeof body!=='object')fail('Invalid request.');
   return reply(await run(body,owner,token));
  }catch(e){
   if(e instanceof SyntaxError)return reply({error:'Invalid JSON'},400);
   return typeof e.code==='number'&&e.code>=400&&e.code<600?reply({error:e.message},e.code):reply({error:'Publisher request failed'},500);
  }
 }

 // shortcut: one alert per save, no throttle; add one if a free email quota (about 100-300 a day) is ever hit.
 async function onReview({token,email,count}){
  if(!alerting)return;
  const row=await db(token,'get');
  if(row)await alerts.send({chatId:row.telegram,to:row.email?email:'',count});
 }
 return {handle,onReview};
}
