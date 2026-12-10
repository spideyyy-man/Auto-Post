import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {releaseInventory,compareInventory} from './provider-lab.mjs';
const now=()=>new Date().toISOString();
const fail=(message,code=400)=>Object.assign(Error(message),{code});
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const fileHash=p=>{const fd=fs.openSync(p,'r'),h=crypto.createHash('sha256'),b=Buffer.alloc(65536);try{let n;while((n=fs.readSync(fd,b,0,b.length,null))>0)h.update(b.subarray(0,n));return h.digest('hex')}finally{fs.closeSync(fd)}};
const scenarios=new Set(['success','preflight-failure','uncertain','interruption']);
export function openProviderControl(root,bank,options={}){
 const db=new DatabaseSync(path.join(root,'data','linkedin.sqlite'));
 db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS provider_approvals(id TEXT PRIMARY KEY,rehearsal TEXT NOT NULL,digest TEXT NOT NULL,state TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL); CREATE UNIQUE INDEX IF NOT EXISTS provider_approval_active ON provider_approvals(rehearsal) WHERE state IN ('approved','running','uncertain'); CREATE TABLE IF NOT EXISTS provider_simulations(id TEXT PRIMARY KEY,approval TEXT NOT NULL UNIQUE,scenario TEXT NOT NULL,state TEXT NOT NULL,detail TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL); CREATE TABLE IF NOT EXISTS provider_release_plans(id TEXT PRIMARY KEY,payload TEXT NOT NULL,state TEXT NOT NULL,created TEXT NOT NULL);");
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}};
 const challenges=new Map();
 const approval=id=>db.prepare('SELECT * FROM provider_approvals WHERE id=?').get(id);
 function rehearsal(id){
  if(typeof id!=='string'||id.length>80)throw fail('Invalid rehearsal ID.');
  const r=db.prepare('SELECT * FROM provider_rehearsals WHERE id=?').get(id);
  if(!r)throw fail('Rehearsal not found.',404);
  const m=JSON.parse(r.manifest);
  if(m.mode!=='simulation-only'||m.publishing!==false||!Array.isArray(m.plans)||!m.plans.length||m.plans.length>10||hash(JSON.stringify(m.plans))!==r.digest)throw fail('Invalid rehearsal snapshot.',409);
  return {...r,manifest:m};
 }
 function verify(r){
  for(const i of r.manifest.plans){
   const p=bank.get(i.id);
   if(p.revision!==i.revision||p.state!=='ready'||p.linked_key||p.title!==i.title||p.body!==i.text||p.platform!==i.platform||JSON.stringify(p.assets.map(a=>({id:a.id,name:a.name,type:a.type,bytes:a.bytes})))!==JSON.stringify(i.assets))throw fail('Source changed; make a new rehearsal.',409);
   for(const a of i.assets){const f=bank.asset(a.id).file;if(fs.statSync(f).size!==a.bytes||fileHash(f)!==a.id)throw fail('Attachment integrity failed.',409);}
  }
 }
 function prepare(id){
  const r=rehearsal(id);verify(r);
  for(const [k,v] of challenges)if(v.until<Date.now())challenges.delete(k);
  if(challenges.size>=50)throw fail('Too many pending reviews.',429);
  const token=crypto.randomBytes(24).toString('hex');challenges.set(token,{id,digest:r.digest,until:Date.now()+120000});
  return {confirmation:token,expiresIn:120,manifest:r.manifest,note:'Approval permits only a local simulation. No external delivery or schedule.'};
 }
 function confirm({id,confirmation,consent}){
  const c=challenges.get(confirmation);challenges.delete(confirmation);
  if(consent!==true||!c||c.id!==id||c.until<Date.now())throw fail('Review expired or confirmation missing.',409);
  const r=rehearsal(id);verify(r);if(r.digest!==c.digest)throw fail('Rehearsal changed.',409);
  return tx(()=>{if(db.prepare("SELECT id FROM provider_approvals WHERE rehearsal=? AND state IN ('approved','running','uncertain')").get(id))throw fail('An active approval already exists.',409);
   const a=crypto.randomUUID(),t=now();db.prepare("INSERT INTO provider_approvals VALUES(?,?,?,'approved',?,?)").run(a,id,r.digest,t,t);return approval(a)});
 }
 function simulate({id,scenario}){
  if(!scenarios.has(scenario))throw fail('Select an isolated test scenario.');
  const a=approval(id);if(!a||a.state!=='approved')throw fail('An unused local approval is required.',409);
  const r=rehearsal(a.rehearsal);verify(r);if(r.digest!==a.digest)throw fail('Approved snapshot changed.',409);
  const run=crypto.randomUUID(),t=now();
  tx(()=>{if(db.prepare("UPDATE provider_approvals SET state='running',updated=? WHERE id=? AND state='approved'").run(t,id).changes!==1)throw fail('Approval already used.',409);db.prepare("INSERT INTO provider_simulations VALUES(?,?,?,'running','Local simulation only.',?,?)").run(run,id,scenario,t,t)});
  if(scenario==='interruption')return {id:run,state:'running',simulated:true,note:'Simulated interruption; use Recover interrupted simulations.'};
  const state=scenario==='success'?'simulated-success':scenario==='preflight-failure'?'blocked':'uncertain';
  const detail={ 'simulated-success':'Mock receipt recorded; nothing sent.',blocked:'Mock preflight rejected before submission.',uncertain:'Mock submission outcome unknown; do not retry automatically.'}[state];
  tx(()=>{db.prepare('UPDATE provider_simulations SET state=?,detail=?,updated=? WHERE id=?').run(state,detail,now(),run);db.prepare('UPDATE provider_approvals SET state=?,updated=? WHERE id=?').run(state,now(),id)});
  return {id:run,state,simulated:true};
 }
 function recover(){return tx(()=>{const rows=db.prepare("SELECT id,approval FROM provider_simulations WHERE state='running'").all();for(const r of rows){db.prepare("UPDATE provider_simulations SET state='uncertain',detail='Simulated interrupted operation; review before another attempt.',updated=? WHERE id=?").run(now(),r.id);db.prepare("UPDATE provider_approvals SET state='uncertain',updated=? WHERE id=?").run(now(),r.approval)}return {recovered:rows.length,simulated:true}})}
 function resolve({id,consent}){
  if(consent!==true)throw fail('Confirm review of this simulated outcome.');
  return tx(()=>{if(db.prepare("UPDATE provider_approvals SET state='reviewed',updated=? WHERE id=? AND state='uncertain'").run(now(),id).changes!==1)throw fail('No uncertain simulation to review.',409);db.prepare("UPDATE provider_simulations SET state='reviewed',detail='Local uncertain outcome acknowledged; no delivery claim.',updated=? WHERE approval=? AND state='uncertain'").run(now(),id);return {reviewed:true}});
 }
 function revoke(id){if(db.prepare("UPDATE provider_approvals SET state='revoked',updated=? WHERE id=? AND state='approved'").run(now(),id).changes!==1)throw fail('Only an unused approval may be revoked.',409);return {revoked:true}}
 function releasePlan(){
  const baseline=db.prepare('SELECT payload FROM provider_release_inventory ORDER BY created DESC,rowid DESC LIMIT 1').get();
  const inv=releaseInventory(options),drift=compareInventory(baseline?JSON.parse(baseline.payload):null,inv);
  const unpinned=inv.postiz.images.filter(i=>!i.digestPinned).map(i=>i.image);
  const blockers=[...(!baseline?['Capture a baseline first.']:[]),...(!inv.postiz.composeCommit||!inv.postiz.compose.present?['Postiz source/configuration not identified.']:[]),...(!inv.openwa.package||!inv.openwa.lockfile.present?['OpenWA version or dependency lock unavailable.']:[]),...(!inv.postiz.images.length?['No image references detected.']:[]),...(unpinned.length?['Resolve and verify immutable image digests.']:[]),...(drift.changes.length?['Tracked release fields changed; review before upgrading.']:[])];
  const payload={inventory:inv,drift,unpinned,blockers,steps:['Verify fresh Content OS backup and restore test','Obtain trusted image digests and test candidate versions separately','Confirm authorization and compatibility','Obtain explicit change approval','Retain previous images and configuration for rollback'],executionEnabled:false,note:'Read-only release plan. No automatic update, image pull, pin or rollback; local inventory is not a provider backup.'};
  const id=crypto.randomUUID();db.prepare("INSERT INTO provider_release_plans VALUES(?,?,'planning',?)").run(id,JSON.stringify(payload),now());return {id,...payload};
 }
 function overview(){const p=db.prepare('SELECT * FROM provider_release_plans ORDER BY created DESC,rowid DESC LIMIT 1').get();return {mode:'simulation-only',publishing:false,approvals:db.prepare('SELECT * FROM provider_approvals ORDER BY created DESC,rowid DESC LIMIT 100').all(),simulations:db.prepare('SELECT * FROM provider_simulations ORDER BY created DESC,rowid DESC LIMIT 100').all(),releasePlan:p?{id:p.id,...JSON.parse(p.payload)}:null}}
 return {prepare,confirm,simulate,recover,resolve,revoke,releasePlan,overview,close:()=>db.close()};
}
