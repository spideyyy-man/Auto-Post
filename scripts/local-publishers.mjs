import crypto from 'node:crypto';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
const fail=(message,code=409)=>Object.assign(Error(message),{code});
const sha=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function localBase(value){
 if(!value)return null;
 try{const u=new URL(value);if(u.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(u.hostname)||u.username||u.password||u.search||u.hash||u.pathname.includes('..'))return null;return u.href.replace(/\/$/,'');}catch{return null;}
}
export function localPublishers({env=process.env,fetcher=fetch}={}){
 // Container networking is opt-in and restricted to the exact packaged services.
 const product=env.CONTENT_OS_PRODUCT_STACK==='1'&&env.CONTENT_OS_CONTAINER_PREVIEW==='1';
 const postiz=product&&env.POSTIZ_BASE_URL==='http://postiz:5000/api'?env.POSTIZ_BASE_URL:localBase(env.POSTIZ_BASE_URL),wa=product&&env.OPENWA_BASE_URL==='http://openwa:8080'?env.OPENWA_BASE_URL:localBase(env.OPENWA_BASE_URL),variant=env.OPENWA_VARIANT,session=env.OPENWA_SESSION_ID;
 const postizConfigured=!!(postiz&&env.POSTIZ_API_KEY);
 const postizDeployment=postiz?(product&&postiz==='http://postiz:5000/api'?'lite':new URL(postiz).port==='4017'?'lite':new URL(postiz).port==='4007'?'legacy':'custom-local'):null;
 const postizMeta={deployment:postizDeployment,endpoint:postiz||null};
 const waConfigured=!!(wa&&env.OPENWA_API_KEY&&(['easy-api','gateway'].includes(variant))&&(variant!=='gateway'||/^[\w-]{1,100}$/.test(session||'')));
 async function get(url,headers){
  const r=await fetcher(url,{method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!r.ok)throw fail('HTTP '+r.status,503);return await r.json();
 }
 async function postizStatus(){
  if(!postizConfigured)return {...postizMeta,configured:false,state:'not-configured',channels:[],publishing:false};
  try{
   const j=await get(postiz+'/public/v1/integrations',{authorization:env.POSTIZ_API_KEY});
   if(!Array.isArray(j))throw Error('Unexpected channel list');
   return {...postizMeta,configured:true,state:'connected',channels:j.filter(x=>typeof x.id==='string').map(x=>({id:x.id,name:String(x.name||'Channel').slice(0,120),platform:String(x.identifier||''),disabled:!!x.disabled})),publishing:false};
  }catch{return {...postizMeta,configured:true,state:'unverified',channels:[],publishing:false};}
 }
 async function waStatus(){
  if(!waConfigured)return {configured:false,state:'not-configured',variant:null,sending:false};
  try{
   const j=await get(wa+(variant==='gateway'?'/api/sessions/'+encodeURIComponent(session):'/health'),{'x-api-key':env.OPENWA_API_KEY});
   const ready=variant==='gateway'?j.status==='ready':j.connected===true||j.session?.ready===true;
   return {configured:true,state:ready?'ready':'not-ready',variant,sending:ready&&env.CONTENT_OS_WA_SEND==='1'};
  }catch{return {configured:true,state:'unverified',variant,sending:false};}
 }
 // Only an explicitly approved one-to-one message. Never bulk send or infer recipients.
 async function sendApproved({recipient,message,id}){
  if(!waConfigured||env.CONTENT_OS_WA_SEND!=='1')throw fail('OpenWA sending is not enabled.');
  if(!/^[1-9]\d{6,14}@c\.us$/.test(recipient)||typeof message!=='string'||!message.trim()||message.length>3000||!/^[a-f0-9-]{36}$/.test(id))throw fail('Invalid approved message.');
  const health=await waStatus();if(!health.sending)return {state:'blocked',detail:'OpenWA not ready; no message submitted.'};
  const gateway=variant==='gateway',route=gateway?'/api/sessions/'+encodeURIComponent(session)+'/messages/send-text':'/api/messages/sendText';
  try{
   const r=await fetcher(wa+route,{method:'POST',headers:{'content-type':'application/json','x-api-key':env.OPENWA_API_KEY,...(gateway?{'idempotency-key':id}:{})},body:JSON.stringify(gateway?{chatId:recipient,text:message,linkPreview:false}:{to:recipient,content:message}),redirect:'error',signal:AbortSignal.timeout(30000)});
   if(!r.ok)return {state:'uncertain',detail:'HTTP '+r.status+'; check the conversation before another attempt.'};
   const j=await r.json(),messageId=gateway?j.messageId:j.success===true?j.data:null;
   if(typeof messageId!=='string'||!messageId)return {state:'uncertain',detail:'No valid message receipt; check WhatsApp.'};
   return {state:'accepted',detail:'WhatsApp accepted the message; delivery/read status not verified.',messageId};
  }catch{return {state:'uncertain',detail:'Connection interrupted; check WhatsApp before sending again.'};}
 }
 return {postizStatus,waStatus,sendApproved};
}
export function openMessageBank(root){
 const db=new DatabaseSync(path.join(root,'data','linkedin.sqlite'));
 db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS wa_drafts(id TEXT PRIMARY KEY, recipient TEXT NOT NULL, message TEXT NOT NULL, revision INTEGER NOT NULL, updated TEXT NOT NULL); CREATE TABLE IF NOT EXISTS wa_dispatch(id TEXT PRIMARY KEY,draft_id TEXT NOT NULL,revision INTEGER NOT NULL,digest TEXT NOT NULL UNIQUE,state TEXT NOT NULL,result TEXT,created TEXT NOT NULL);");
 function get(id){const r=db.prepare('SELECT * FROM wa_drafts WHERE id=?').get(id);if(!r)throw fail('Draft not found.',404);return r;}
 function create(){const id=crypto.randomUUID();db.prepare("INSERT INTO wa_drafts VALUES(?,'','',1,?)").run(id,new Date().toISOString());return get(id);}
 function save({id,revision,recipient,message}){
  if(typeof recipient!=='string'||recipient.length>20||recipient&&!/^[1-9]\d{6,14}@c\.us$/.test(recipient)||typeof message!=='string'||message.length>3000)throw fail('Enter one recipient and text up to 3,000 characters.',400);
  if(db.prepare("SELECT id FROM wa_dispatch WHERE draft_id=? AND state IN ('pending','uncertain','accepted')").get(id))throw fail('This draft has a sending record; review it before making another draft.');
  if(db.prepare('UPDATE wa_drafts SET recipient=?,message=?,revision=revision+1,updated=? WHERE id=? AND revision=?').run(recipient,message,new Date().toISOString(),id,revision).changes!==1)throw fail('Draft changed; reload.');
  return get(id);
 }
 function begin(draft){
  const id=crypto.randomUUID(),digest=sha([draft.recipient,draft.message]);
  db.exec('BEGIN IMMEDIATE');
  try{
   const current=get(draft.id);if(current.revision!==draft.revision||current.recipient!==draft.recipient||current.message!==draft.message)throw fail('Draft changed.');
   if(db.prepare("SELECT id FROM wa_dispatch WHERE draft_id=? AND state IN ('pending','uncertain','accepted')").get(draft.id)||db.prepare('SELECT id FROM wa_dispatch WHERE digest=?').get(digest))throw fail('An identical message or unresolved attempt already exists. Review WhatsApp first.');
   db.prepare("INSERT INTO wa_dispatch VALUES(?,?,?,?,'pending',NULL,?)").run(id,draft.id,draft.revision,digest,new Date().toISOString());db.exec('COMMIT');return id;
  }catch(e){db.exec('ROLLBACK');throw e;}
 }
 function finish(id,result){if(result.state==='blocked'){db.prepare("DELETE FROM wa_dispatch WHERE id=? AND state='pending'").run(id);return;}db.prepare("UPDATE wa_dispatch SET state=?,result=? WHERE id=? AND state='pending'").run(result.state,JSON.stringify(result),id);}
 function list(){return db.prepare('SELECT d.*, (SELECT state FROM wa_dispatch WHERE draft_id=d.id ORDER BY created DESC LIMIT 1) AS dispatch FROM wa_drafts d ORDER BY updated DESC LIMIT 100').all();}
 return {get,create,save,begin,finish,list,close:()=>db.close()};
}
