import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const BASE='https://api.uplika.com';
const cleanError=message=>Object.assign(new Error(message),{code:503});
export function publisherMode(env=process.env){return env.LINKEDIN_PUBLISHER==='rest'?'rest':'legacy';}
export function publisherConfigured(env=process.env){return !!(env.UPLIKA_API_KEY&&env.LINKEDIN_UPLIKA_ACCOUNT_ID);}
export async function restSchedule(approved,{env=process.env,fetcher=fetch,onCreated=()=>{}}={}){
 if(!publisherConfigured(env))throw cleanError('Direct Uplika adapter requires an authorized API key and selected LinkedIn connection.');
 const key=env.UPLIKA_API_KEY,account=env.LINKEDIN_UPLIKA_ACCOUNT_ID;
 if(!approved.text?.trim()||approved.text.length>3000||!Array.isArray(approved.files)||Date.parse(approved.scheduledAt)<Date.now()+15*60e3||Date.parse(approved.scheduledAt)>Date.now()+365*864e5||!Number.isFinite(Date.parse(approved.scheduledAt)))throw cleanError('Invalid approved schedule.');
 const api=async(route,{method='GET',body,headers={}}={})=>{
  const response=await fetcher(BASE+route,{method,redirect:'error',signal:AbortSignal.timeout(45000),headers:{authorization:'Bearer '+key,'content-type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!response.ok)throw cleanError('Uplika '+method+' '+route.split('/').slice(0,3).join('/')+' HTTP '+response.status+'; reconcile before retrying.');
  return response.json();
 };
 const accounts=await api('/v1/accounts'),list=Array.isArray(accounts)?accounts:(accounts.data||accounts.accounts);
 if(!Array.isArray(list)||!list.some(a=>a.id===account&&a.platform==='linkedin'&&a.status==='active'))throw cleanError('Configured account is not a verified connected LinkedIn account.');
 if(approved.files.length>20||approved.files.some(f=>String(f.contentType).startsWith('video/'))&&approved.files.length!==1)throw cleanError('Use one video or up to 20 images.');
 const mediaIds=[];
 for(const f of approved.files){
  const data=fs.readFileSync(f.path);
  if(data.length!==f.bytes||!f.sha256||crypto.createHash('sha256').update(data).digest('hex')!==f.sha256)throw cleanError('Approved attachment changed.');
  if(!['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/quicktime','video/webm'].includes(f.contentType))throw cleanError('Unsupported approved media type.');
  if(data.length>100*1024*1024||(f.contentType.startsWith('image/')&&data.length>20*1024*1024))throw cleanError('Media exceeds adapter limit.');
  const presign=await api('/v1/media/presign',{method:'POST',body:{fileName:path.basename(f.path),contentType:f.contentType,bytes:data.length}});
  const url=new URL(presign.uploadUrl);
  if(url.protocol!=='https:'||url.username||url.password||!presign.id||presign.contentType!==f.contentType)throw cleanError('Unexpected media upload response.');
  const sent=await fetcher(url,{method:'PUT',redirect:'error',headers:{'content-type':presign.contentType},body:data,signal:AbortSignal.timeout(180000)});
  if(!sent.ok)throw cleanError('Media upload failed HTTP '+sent.status);
  await api('/v1/media/'+encodeURIComponent(presign.id)+'/complete',{method:'POST'});mediaIds.push(presign.id);
 }
 const idempotency=approved.idempotencyKey;
 if(typeof idempotency!=='string'||!idempotency)throw cleanError('Missing approval idempotency key.');
 const postedResponse=await api('/v1/posts',{method:'POST',headers:{'Idempotency-Key':idempotency},body:{content:approved.text,accountIds:[account],mediaIds,scheduledAt:approved.scheduledAt}});
 const posted=postedResponse.data||postedResponse;
 const id=posted.id||posted.postId;
 if(typeof id!=='string'||!id)throw cleanError('Create returned no id; check Uplika before retry.');
 onCreated(id); // persist the remote id before attempting readback
 let r;
 try{const response=await api('/v1/posts/'+encodeURIComponent(id));r=response.data||response;}catch(e){return {postId:id,status:'unverified',error:e.message};}
 const targets=Array.isArray(r.targets)?r.targets:[];
 const actualMedia=Array.isArray(r.mediaIds)?r.mediaIds:Array.isArray(r.media)?r.media.map(m=>m.id||m.mediaId):null;
 const matchingTarget=targets.length===1&&(targets[0].accountId===account||targets[0].connectionId===account)&&targets[0].status==='scheduled'&&(!targets[0].platform||targets[0].platform==='linkedin');
 const matchingMedia=actualMedia&&JSON.stringify(actualMedia)===JSON.stringify(mediaIds);
 return {postId:id,status:r.status==='scheduled'&&matchingTarget&&matchingMedia?'scheduled':'unverified',content:r.content,scheduledAt:r.scheduledAt,mediaCount:actualMedia?.length??-1};
}

export async function observeRemote(id,{env=process.env,fetcher=fetch}={}){
 if(!publisherConfigured(env))return {state:'not-configured',detail:'Direct API authorization required for live checks.'};
 if(!/^post_[a-zA-Z0-9_-]{1,100}$/.test(String(id)))return {state:'unknown',detail:'Invalid remote identifier.'};
 try{
  const r=await fetcher(BASE+'/v1/posts/'+encodeURIComponent(id),{method:'GET',redirect:'error',headers:{authorization:'Bearer '+env.UPLIKA_API_KEY},signal:AbortSignal.timeout(15000)});
  if(!r.ok)return {state:[401,403].includes(r.status)?'authorization-required':'unverified',detail:'Read-only remote check HTTP '+r.status};
  const json=await r.json(),p=json.data||json,targets=Array.isArray(p.targets)?p.targets:[];
  const target=targets.length===1&&targets[0];
  if(!target||!(target.accountId===env.LINKEDIN_UPLIKA_ACCOUNT_ID||target.connectionId===env.LINKEDIN_UPLIKA_ACCOUNT_ID)||target.platform&&target.platform!=='linkedin')return {state:'unverified',detail:'Remote account did not match the configured LinkedIn connection.'};
  const state=String(target.status||'unknown').toLowerCase();
  if(!['scheduled','published','failed','draft','publishing','cancelled'].includes(state))return {state:'unverified',detail:'Unrecognized remote state.'};
  return {state,detail:'Read back from Uplika; no remote change made.',scheduledAt:typeof p.scheduledAt==='string'?p.scheduledAt:null};
 }catch(e){return {state:'unverified',detail:'Remote status check failed; no publishing call made.'};}
}
