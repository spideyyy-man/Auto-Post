from pathlib import Path
base=Path(__file__).parent
p=base/'scheduler-core.mjs';s=p.read_text(encoding='utf-8')
def rep(a,b):
 global s
 if s.count(a)!=1:raise RuntimeError(f'Expected one match: {a[:80]} ({s.count(a)})')
 s=s.replace(a,b,1)
rep("CREATE TABLE IF NOT EXISTS scheduler_heartbeat(id INTEGER PRIMARY KEY CHECK(id=1),at TEXT NOT NULL,pid INTEGER NOT NULL);","CREATE TABLE IF NOT EXISTS scheduler_heartbeat(id INTEGER PRIMARY KEY CHECK(id=1),at TEXT NOT NULL,pid INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS schedule_observations(post_key TEXT PRIMARY KEY,payload TEXT NOT NULL);")
rep(" function heartbeat(){",""" function uncertain(){return db.prepare("SELECT * FROM schedule_jobs WHERE state='uncertain' ORDER BY created DESC LIMIT 100").all();}
 function observe(key,payload){db.prepare('INSERT OR REPLACE INTO schedule_observations VALUES(?,?)').run(key,JSON.stringify({...payload,checked:iso()}));}
 function observation(key){const r=db.prepare('SELECT payload FROM schedule_observations WHERE post_key=?').get(key);return r?JSON.parse(r.payload):null;}
 function heartbeat(){""")
rep("heartbeat:db.prepare('SELECT at,pid FROM scheduler_heartbeat WHERE id=1').get()||null,events:","heartbeat:db.prepare('SELECT at,pid FROM scheduler_heartbeat WHERE id=1').get()||null,observations:db.prepare('SELECT * FROM schedule_observations').all().map(r=>({key:r.post_key,...JSON.parse(r.payload)})),events:")
rep("return {settings,configure,enqueue,arm,latest,get,cancel,claim,finish,heartbeat,overview,publicJob,close:","return {settings,configure,enqueue,arm,latest,get,cancel,claim,finish,heartbeat,overview,publicJob,uncertain,observe,observation,close:")
p.write_text(s,encoding='utf-8')
p=base/'schedule-worker.mjs';s=p.read_text(encoding='utf-8')
rep("if(p.text!==a.text||p.date+'T'+p.time!==j.slot||p.status!=='sending')continue;","if(p.text!==a.text||p.date+'T'+p.time!==j.slot||!(p.status==='sending'||p.status.startsWith('failed:')&&j.state==='scheduled'))continue;")
rep("  scheduler.heartbeat();\n  while(true){","""  scheduler.heartbeat();
  function lateReadback(){
   for(const j of scheduler.uncertain()){
    const a=JSON.parse(j.approved),f=path.join(root,'data','outbox',j.slot.slice(0,10)+'-post'+a.post+'.json'),res=f.replace(/\\.json$/,'.result.json');
    try{
     if(!fs.existsSync(f)||!fs.existsSync(res)||readJSON(f).idempotencyKey!==a.idempotencyKey)continue;
     const r=readJSON(res),status=verify(a,r);
     if(status.startsWith('scheduled '))scheduler.finish(j.id,'scheduled',status,r);
    }catch{}
   }
  }
  lateReadback();
  while(true){""")
rep("  try{syncSchedule(root,scheduler,core);}catch(e){console.error('Schedule mirror:',e.message);}\n }finally","  lateReadback();\n  try{syncSchedule(root,scheduler,core);}catch(e){console.error('Schedule mirror:',e.message);}\n }finally")
p.write_text(s,encoding='utf-8')
p=base/'publisher.mjs';s=p.read_text(encoding='utf-8')
s+="""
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
"""
p.write_text(s,encoding='utf-8')
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
rep("import {publisherMode,publisherConfigured} from './publisher.mjs';","import {publisherMode,publisherConfigured,observeRemote} from './publisher.mjs';")
rep("  if(url.pathname==='/api/schedule/settings')","""  if(url.pathname==='/api/schedule/verify'){
    const p=find(String(body.key)),j=scheduler().latest(p.key);
    const id=p.status.startsWith('scheduled ')?p.status.slice(10).trim():j?.result?JSON.parse(j.result).postId:null;
    if(!id)return json(409,{error:'No known remote post identifier.'});
    const r=await observeRemote(id);scheduler().observe(p.key,r);return json(200,{observation:r});
  }
  if(url.pathname==='/api/schedule/settings')""")
rep("const jobs=D.schedule?.jobs||[];","""const jobs=D.schedule?.jobs||[],remote=D.posts.filter(p=>p.status.startsWith('scheduled '));
 const remoteBox=h('div',{class:'card'},h('h2',{},'Remote publication checks'),h('p',{class:'muted'},'A scheduled time passing is not proof of publication. Live verification requires direct Uplika authorization.'),...remote.map(p=>{const v=D.schedule?.observations?.find(x=>x.key===p.key);return h('div',{class:'row'},h('span',{},p.project+' · '+(v?.state||'not verified')+(v?.checked?' · '+v.checked:'')),h('button',{onclick:async()=>{try{const r=await api('/api/schedule/verify',{key:p.key});err.textContent=r.observation.detail;await load()}catch(e){err.textContent=e.message}}},'Verify remote status'))}));""")
rep("jobs.length?'':h('p',{class:'muted'},'No approved jobs in the new queue yet.')));","jobs.length?'':h('p',{class:'muted'},'No approved jobs in the new queue yet.')),remoteBox);")
# optional external file hash verification failures must not produce 500 on preflight
rep("function approvalDigest(p){return scheduleDigest(p);}","function approvalDigest(p){try{return scheduleDigest(p);}catch(e){throw Object.assign(new Error(e.message),{code:400});}}")
p.write_text(s,encoding='utf-8')
print('Late-result reconciliation and read-only remote status checks added')
