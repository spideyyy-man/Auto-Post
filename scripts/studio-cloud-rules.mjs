import {randomUUID} from 'node:crypto';
export const platforms=['LinkedIn','YouTube','Instagram','Facebook','Threads','X','TikTok','Pinterest','Reddit','Discord','Slack','Telegram','Bluesky','Mastodon','Twitch','Kick','Google Business Profile','Dribbble','Lemmy','Farcaster','Nostr','VK','Medium','Dev.to','Hashnode','WordPress','Listmonk','Moltbook','Whop','Skool','MeWe','Tumblr','LinkedIn Page','Instagram Standalone','TikTok Business'];
const fail=(m,code=400)=>{throw Object.assign(Error(m),{code})};
export function applyStudioCommand(state,op,{now=Date.now,items=[]}={}){
 if(!op||typeof op!=='object')fail('Invalid command.');
 const s=structuredClone(state),sources=()=>({items});
 const notice=(s,text,plan)=>{if(s.prefs.notifications)s.notifications.unshift({id:randomUUID(),text,plan,at:now(),read:false});s.notifications=s.notifications.slice(0,200)};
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

 return s;
}
