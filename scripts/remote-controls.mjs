import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const fail=(m,code=409)=>Object.assign(Error(m),{code});
const sha=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const BASE='https://api.uplika.com';
const keyOk=env=>!!(env.UPLIKA_API_KEY&&env.LINKEDIN_UPLIKA_ACCOUNT_ID);
const headers=env=>({authorization:'Bearer '+env.UPLIKA_API_KEY,'content-type':'application/json',...(env.UPLIKA_WORKSPACE_ID?{'x-uplika-workspace':env.UPLIKA_WORKSPACE_ID}:{})});
export const remoteEnabled=(env=process.env)=>keyOk(env)&&env.LINKEDIN_ENABLE_REMOTE_MUTATIONS==='1';
async function request(route,env,fetcher,method='GET',body){
 const r=await fetcher(BASE+route,{method,headers:headers(env),redirect:'error',signal:AbortSignal.timeout(20000),...(body?{body:JSON.stringify(body)}:{})});
 if(!r.ok)throw fail('Uplika '+method+' returned HTTP '+r.status+'. No automatic retry.',503);
 const j=await r.json();return j.data||j;
}
export async function connectionCheck({env=process.env,fetcher=fetch}={}){
 if(!keyOk(env))return {state:'not-configured'};
 try{const r=await request('/v1/accounts',env,fetcher),list=Array.isArray(r)?r:r.accounts;
 const a=Array.isArray(list)&&list.find(a=>a.id===env.LINKEDIN_UPLIKA_ACCOUNT_ID&&a.platform==='linkedin');
 return {state:a&&a.status==='active'?'active':a?'not-active':'account-not-matched',mutationsEnabled:remoteEnabled(env)};
 }catch(e){return {state:'unverified',detail:e.message};}
}
function targetMatches(r,env){
 return Array.isArray(r.targets)&&r.targets.length===1&&(r.targets[0].accountId===env.LINKEDIN_UPLIKA_ACCOUNT_ID||r.targets[0].connectionId===env.LINKEDIN_UPLIKA_ACCOUNT_ID)&&(!r.targets[0].platform||r.targets[0].platform==='linkedin');
}
export async function changeRemote({id,operation,previousAt,content,newAt},{env=process.env,fetcher=fetch,now=Date.now()}={}){
 if(!remoteEnabled(env))throw fail('Direct API authorization and explicit remote-mutation enablement required.');
 if(!/^post_[a-zA-Z0-9_-]{1,100}$/.test(id)||!['cancel','move'].includes(operation)||Date.parse(previousAt)<now+30*60e3)throw fail('Remote changes are restricted to schedules more than 30 minutes away.');
 if(operation==='move'&&(!Number.isFinite(Date.parse(newAt))||Date.parse(newAt)<now+15*60e3||Date.parse(newAt)>now+365*864e5))throw fail('Invalid replacement time.');
 const route='/v1/posts/'+encodeURIComponent(id);
 const before=await request(route,env,fetcher);
 if(before.status!=='scheduled'||!targetMatches(before,env)||before.targets[0].status!=='scheduled'||Date.parse(before.scheduledAt)!==Date.parse(previousAt)||before.content!==content)throw fail('Remote post differs from the approved local snapshot. Reconcile in Uplika.');
 // Cancellation moves a not-yet-published post back to draft; never DELETE a public post.
 try{
  await request(route,env,fetcher,'PATCH',operation==='move'?{scheduledAt:newAt}:{draft:true,scheduledAt:null});
  const after=await request(route,env,fetcher);
  if(after.content!==content||!targetMatches(after,env))return {state:'uncertain',detail:'Readback content or account mismatch.'};
  if(operation==='move'&&after.status==='scheduled'&&after.targets[0].status==='scheduled'&&Date.parse(after.scheduledAt)===Date.parse(newAt))return {state:'moved',scheduledAt:after.scheduledAt};
  if(operation==='cancel'&&after.status==='draft'&&after.scheduledAt==null)return {state:'unscheduled'};
  return {state:'uncertain',detail:'Remote readback did not verify requested change.'};
 }catch(e){return {state:'uncertain',detail:e.message};}
}
export function openRemoteLog(root){
 const db=new DatabaseSync(path.join(root,'data','linkedin.sqlite'));db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS remote_changes(id TEXT PRIMARY KEY,post_key TEXT NOT NULL,remote_id TEXT NOT NULL,request TEXT NOT NULL,state TEXT NOT NULL,result TEXT,created TEXT NOT NULL,updated TEXT NOT NULL);");
 function begin(key,req){
  db.exec('BEGIN IMMEDIATE');
  try{
   if(db.prepare("SELECT id FROM remote_changes WHERE remote_id=? AND state IN ('pending','uncertain')").get(req.id))throw fail('A remote change needs reconciliation. No second request allowed.');
   const id=crypto.randomUUID(),now=new Date().toISOString();db.prepare("INSERT INTO remote_changes VALUES(?,?,?,?,'pending',NULL,?,?)").run(id,key,req.id,JSON.stringify(req),now,now);db.exec('COMMIT');return id;
  }catch(e){db.exec('ROLLBACK');throw e;}
 }
 function finish(id,result){db.prepare('UPDATE remote_changes SET state=?,result=?,updated=? WHERE id=?').run(result.state,JSON.stringify(result),new Date().toISOString(),id);}
 function list(){return db.prepare('SELECT id,post_key,remote_id,state,result,created,updated FROM remote_changes ORDER BY created DESC LIMIT 100').all();}
 return {begin,finish,list,close:()=>db.close()};
}
export const remoteDigest=sha;
