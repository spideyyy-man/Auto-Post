import {DatabaseSync} from 'node:sqlite';
import {randomUUID,createHash} from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
export const platforms=['LinkedIn','YouTube','Instagram','Facebook','Threads','X','TikTok','Pinterest','Reddit','Discord','Slack','Telegram','Bluesky','Mastodon','Twitch','Kick','Google Business Profile','Dribbble','Lemmy','Farcaster','Nostr','VK','Medium','Dev.to','Hashnode','WordPress','Listmonk','Moltbook','Whop','Skool','MeWe','Tumblr','LinkedIn Page','Instagram Standalone','TikTok Business'];
const fail=(m,code=400)=>{throw Object.assign(Error(m),{code})};
const initial=()=>({accounts:[],library:[],plans:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'},notifications:[]});
export function openStudio(root,{now=Date.now}={}){
 const dir=path.join(root,'data');fs.mkdirSync(dir,{recursive:true});
 const db=new DatabaseSync(path.join(dir,'studio-workspace.sqlite'));
 db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS studio_state(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL,payload TEXT NOT NULL);");
 db.prepare('INSERT OR IGNORE INTO studio_state VALUES(1,0,?)').run(JSON.stringify(initial()));
 const read=()=>{const r=db.prepare('SELECT version,payload FROM studio_state WHERE id=1').get();return {version:r.version,state:JSON.parse(r.payload)}};
 function sources(){
  let g;
  try{
   const f=path.join(dir,'linkedin.sqlite');if(!fs.existsSync(f))return {available:false,items:[]};
   g=new DatabaseSync(f,{readOnly:true});g.exec('PRAGMA busy_timeout=1000; PRAGMA query_only=ON');
   const items=g.prepare("SELECT id,platform,revision,state,linked_key FROM gallery_posts ORDER BY updated DESC LIMIT 200").all().map(r=>({id:'gallery:'+r.id,label:'Gallery reference '+createHash('sha256').update(r.id).digest('hex').slice(0,8),type:r.platform+' · '+r.state,revision:r.revision,eligible:r.state==='ready'&&!r.linked_key,sourcePlatform:r.platform}));
   return {available:true,items};
  }catch{return {available:false,items:[]}}finally{g?.close()}
 }
 const notice=(s,text,plan)=>{if(s.prefs.notifications)s.notifications.unshift({id:randomUUID(),text,plan,at:now(),read:false});s.notifications=s.notifications.slice(0,200)};
 function view(){const {version,state}=read(),g=sources();const refs=[...state.library,...g.items];return {version,state:{...state,library:refs,plans:state.plans.map(p=>({...p,stale:p.targets.some(t=>{const r=refs.find(x=>x.id===t.reference);return !r||r.revision!==t.revision||r.eligible===false||!state.accounts.find(a=>a.id===t.account&&a.enabled)})}))},galleryAvailable:g.available,publishing:false,connectionsLive:false}}
 function mutate(op,expected){
  if(!op||typeof op!=='object'||!Number.isSafeInteger(expected))fail('Invalid command.');
  db.exec('BEGIN IMMEDIATE');
  try{
   const {version,state:s}=read();if(version!==expected)fail('The workspace changed in another window. Review the latest version and try again.',409);
   const label=v=>{if(typeof v!=='string'||!v.trim()||v.trim().length>100||/[\r\n]/.test(v))fail('Enter a short name without line breaks.');return v.trim()};
   const account=id=>s.accounts.find(a=>a.id===id);
   const ref=id=>[...s.library,...sources().items].find(r=>r.id===id);
   const plan=id=>s.plans.find(p=>p.id===id);
   switch(op.type){
    case 'account':{if(!platforms.includes(op.platform)||s.accounts.length>=150)fail('Choose a listed platform. Up to 150 planning accounts are allowed.');const name=label(op.label);if(s.accounts.some(a=>a.platform===op.platform&&a.label.toLowerCase()===name.toLowerCase()))fail('An account with this name already exists for this platform.',409);s.accounts.push({id:randomUUID(),platform:op.platform,label:name,enabled:true,connected:false});break}
    case 'reference':{if(s.library.length>=200)fail('Reference limit.');s.library.push({id:randomUUID(),label:label(op.label),type:'Placeholder',revision:1});break}
    case 'enable':{const a=account(op.id);if(!a||typeof op.value!=='boolean')fail('Account setting could not be saved.');a.enabled=op.value;break}
    case 'preference':{if(!['approval','notifications'].includes(op.key)||typeof op.value!=='boolean')fail('Preference could not be saved.');s.prefs[op.key]=op.value;break}
    case 'plan':{
     if(s.plans.length>=500||!Array.isArray(op.targets)||op.targets.length<1||op.targets.length>35||!['shared','individual'].includes(op.mode)||!['draft','later','now'].includes(op.when)||typeof op.approval!=='boolean')fail('Check the selected accounts and scheduling options.');
     if(new Set(op.targets.map(t=>t?.account)).size!==op.targets.length)fail('Select each account only once.');
     const targets=op.targets.map(t=>{const a=account(t.account),r=ref(t.reference);if(!a?.enabled||!r||r.eligible===false||r.revision!==t.revision)fail('Choose enabled accounts and current references marked ready.',409);return {account:a.id,reference:r.id,revision:r.revision}});
     if(op.mode==='shared'&&new Set(targets.map(t=>t.reference)).size!==1)fail('Choose one content reference for all accounts.');
     const at=op.when==='draft'?null:op.when==='now'?now():op.at;
     if(op.when==='later'&&(!Number.isSafeInteger(at)||at<now()+15*60000||at>now()+366*86400000))fail('Choose a time between 15 minutes from now and one year from now.');
     if(op.when==='later'&&s.plans.some(p=>!['cancelled','draft','changes'].includes(p.status)&&p.at===at&&p.targets.some(t=>targets.some(x=>x.account===t.account))))fail('An account already has a plan at this time. Choose a different time.',409);
     const p={id:randomUUID(),mode:op.mode,targets,at,when:op.when,approval:op.approval,status:op.when==='draft'?'draft':op.approval?'review':'planned',created:now()};s.plans.push(p);if(p.status==='review')notice(s,'Approval requested for '+targets.length+(targets.length===1?' account.':' accounts.'),p.id);break
    }
    case 'approve':{const p=plan(op.id);if(!p||p.status!=='review')fail('This plan is no longer awaiting approval.',409);if(p.when==='later'&&p.at<=now())fail('The planned time has passed. Create a new plan.',409);if(p.targets.some(t=>{const r=ref(t.reference);return !account(t.account)?.enabled||!r||r.eligible===false||r.revision!==t.revision}))fail('The content or an account changed. Create a new plan before approving.',409);p.status='approved';notice(s,'Plan approved. Publishing is disabled.',p.id);break}
    case 'changes':{const p=plan(op.id);if(!p||p.status!=='review')fail('This plan is no longer awaiting approval.',409);p.status='changes';notice(s,'Changes requested.',p.id);break}
    case 'cancel':{const p=plan(op.id);if(!p||p.status==='cancelled')fail('This plan is no longer available.',409);p.status='cancelled';break}
    case 'read-notifications':s.notifications.forEach(n=>n.read=true);break;
    default:fail('Unknown workspace command.');
   }
   db.prepare('UPDATE studio_state SET version=version+1,payload=? WHERE id=1').run(JSON.stringify(s));db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
  return view();
 }
 return {view,mutate,close:()=>db.close()};
}
