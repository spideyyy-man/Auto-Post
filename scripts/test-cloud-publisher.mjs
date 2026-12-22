import test from 'node:test';
import assert from 'node:assert/strict';
import {createCloudPreview} from './studio-cloud-preview.mjs';
import {applyStudioCommand} from './studio-cloud-rules.mjs';

const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const KEY='postiz-key-0123456789',BOT='123456:abcdefghijklmnopqrstuvwxyz';
const env={COS_PUBLISH_ENABLED:'1',COS_PUBLISH_DRY_RUN:'0',COS_POSTIZ_URL:'https://postiz.invalid/api',COS_SECRETS_KEY:'ab'.repeat(32),COS_TELEGRAM_BOT_TOKEN:BOT,COS_RESEND_API_KEY:'re_synthetic',COS_ALERT_FROM:'alerts@example.invalid'};
const metadata={format:'text',stage:'ready',platforms:['LinkedIn'],category:'Launch'};
function workspace(){
 const run=(s,op)=>applyStudioCommand(s,op);
 let s={accounts:[],library:[],plans:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'},notifications:[]};
 s=run(s,{type:'account',platform:'LinkedIn',label:'Demo'});
 s=run(s,{type:'reference',label:'Ref',metadata});
 const target={account:s.accounts[0].id,reference:s.library[0].id,revision:1};
 return {state:s,target,plan:{type:'plan',mode:'shared',when:'later',approval:true,at:Date.now()+3600000,targets:[target]}};
}
// Synthetic Supabase, Postiz and alert providers. The RPC fake mirrors the SQL; the SQL test covers the real one.
function harness({environment=env,state=workspace().state,postStatus=200,alertError=false}={}){
 const settings={},ledger=new Map(),calls=[];
 let row={version:0,payload:state};
 const fetcher=async(target,options={})=>{
  const u=new URL(target),who=options.headers?.Authorization==='Bearer other'?other:owner;
  calls.push({url:u.href,options});
  if(u.pathname==='/auth/v1/user')return Response.json({id:who,email:'owner@example.invalid'});
  if(u.pathname==='/rest/v1/cos_studio_state')return Response.json(who===owner?[row]:[]);
  if(u.pathname==='/rest/v1/rpc/cos_preview_write'){const b=JSON.parse(options.body);row={version:b.p_version+1,payload:b.p_payload};return Response.json(row)}
  if(u.pathname==='/rest/v1/rpc/cos_preview_publisher'){
   const {p_action:action,p_args:a}=JSON.parse(options.body),id=who+a.key;
   const mine=()=>settings[who]??={key:null,channels:{},telegram:'',email:false};
   if(action==='get')return Response.json(settings[who]??null);
   if(action==='set-key'){mine().key=a.key;mine().channels={}}
   if(action==='map'){if(a.channel===null)delete mine().channels[a.account];else mine().channels[a.account]=a.channel}
   if(action==='alerts')Object.assign(mine(),a);
   if(action==='lookup'){const v=ledger.get(id);return Response.json(v===undefined?null:{state:v?'accepted':'uncertain',postId:v})}
   if(action==='claim'){if(ledger.has(id))return Response.json(false);ledger.set(id,null)}
   if(action==='finish')ledger.set(id,a.postId);
   if(action==='release'&&ledger.get(id)===null)ledger.delete(id);
   return Response.json(true);
  }
  if(u.pathname.endsWith('/integrations'))return Response.json([{id:'c1',name:'Page',identifier:'linkedin'},{id:'c2',name:'Other',identifier:'x'}]);
  if(u.pathname.endsWith('/public/v1/posts'))return postStatus===200?Response.json([{postId:'p1',integration:'c1'}]):new Response('{}',{status:postStatus});
  if(alertError)throw Error('provider down');
  return Response.json({ok:true});
 };
 const preview=createCloudPreview({url:'https://supabase.invalid',writeCapability:'w',publishableKey:'p',env:environment,fetcher});
 const call=async(path,body,who='owner')=>{
  const r=await preview(new Request('https://app.invalid'+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+who,'content-type':'application/json'},body:body&&JSON.stringify(body)}));
  return {status:r.status,text:await r.clone().text(),body:await r.json()};
 };
 const sent=host=>calls.filter(c=>c.url.includes(host));
 return {call,calls,sent,settings,publisher:(body,who)=>call('/api/publisher',body,who),row:()=>row};
}
async function approved(options){
 const w=workspace(),h=harness({state:w.state,...options});
 await h.call('/api/workspace',{version:0,op:w.plan});
 await h.call('/api/workspace',{version:1,op:{type:'approve',id:h.row().payload.plans[0].id}});
 await h.publisher({action:'save-key',key:KEY});
 await h.publisher({action:'map',account:w.target.account,channel:'c1'});
 return {...h,send:extra=>h.publisher({action:'send',plan:h.row().payload.plans[0].id,account:w.target.account,text:'Secret body',version:2,...extra})};
}

test('disabled by default: nothing is stored or contacted',async()=>{
 const h=harness({environment:{}});
 assert.equal((await h.publisher()).body.publishing.enabled,false);
 assert.equal((await h.publisher({action:'save-key',key:KEY})).status,409);
 assert.equal((await h.publisher({action:'alerts',chatId:'12345',email:true})).status,409);
 assert.ok(h.calls.every(c=>c.url.endsWith('/auth/v1/user')));
});
test('the key is encrypted, never returned and bound to its tenant',async()=>{
 const h=harness();
 const saved=await h.publisher({action:'save-key',key:KEY});
 assert.equal(saved.body.publishing.hasKey,true);
 assert.ok(!h.settings[owner].key.includes(KEY));
 for(const text of [saved.text,(await h.publisher()).text])assert.ok(!text.includes(KEY)&&!text.includes(h.settings[owner].key));
 assert.equal((await h.publisher(undefined,'other')).body.publishing.hasKey,false);
 h.settings[other]={...h.settings[owner]};
 assert.equal((await h.publisher({action:'channels'},'other')).status,409);
 assert.equal(h.sent('postiz.invalid').length,0);
});
test('one approved target is sent once, and channels must match the platform',async()=>{
 const h=await approved();
 assert.equal((await h.publisher({action:'map',account:h.row().payload.accounts[0].id,channel:'c2'})).status,400);
 assert.equal((await h.send()).body.result.state,'accepted');
 assert.equal((await h.send()).body.result.duplicate,true);
 assert.equal(h.sent('/public/v1/posts').length,1);
 assert.equal((await h.send({version:1})).status,409);
});
test('unapproved and stale plans are not sent',async()=>{
 for(const change of [p=>{p.plans[0].status='review'},p=>{p.library[0].revision=2}]){
  const h=await approved();change(h.row().payload);
  assert.equal((await h.send()).status,409);
  assert.equal(h.sent('/public/v1/posts').length,0);
 }
});
test('dry run submits nothing; uncertain is never retried; a refusal can be',async()=>{
 const dry=await approved({environment:{...env,COS_PUBLISH_DRY_RUN:undefined}});
 assert.equal((await dry.send()).body.result.dryRun,true);
 assert.equal(dry.sent('/public/v1/posts').length,0);
 for(const [postStatus,attempts] of [[500,1],[400,2]]){
  const h=await approved({postStatus});
  await h.send();await h.send();
  assert.equal(h.sent('/public/v1/posts').length,attempts);
 }
});
test('alerts need opt-in, carry no post text and never block saving',async()=>{
 for(const alertError of [false,true]){
  const w=workspace(),h=harness({state:w.state,alertError});
  await h.publisher({action:'alerts',chatId:'12345',email:true});
  assert.equal((await h.call('/api/workspace',{version:0,op:w.plan})).status,200);
  const [telegram]=h.sent('api.telegram.org'),[mail]=h.sent('api.resend.com');
  assert.equal(JSON.parse(telegram.options.body).chat_id,'12345');
  assert.deepEqual(JSON.parse(mail.options.body).to,['owner@example.invalid']);
  assert.ok(!(telegram.options.body+mail.options.body).includes('Ref'));
 }
 const w=workspace(),quiet=harness({state:w.state});
 await quiet.call('/api/workspace',{version:0,op:w.plan});
 assert.equal(quiet.sent('api.telegram.org').length+quiet.sent('api.resend.com').length,0);
});
test('Brevo is used when only its key is set',async()=>{
 const w=workspace(),h=harness({state:w.state,environment:{COS_BREVO_API_KEY:'synthetic',COS_ALERT_FROM:'a@example.invalid'}});
 await h.publisher({action:'alerts',chatId:'',email:true});
 await h.call('/api/workspace',{version:0,op:w.plan});
 assert.equal(h.sent('api.brevo.com')[0].options.headers['api-key'],'synthetic');
});
