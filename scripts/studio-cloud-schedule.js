// Loaded after studio-cloud-client.js: calendar, dashboard, plan editing and account management.
const DAY=86400000,IST=19800000;
const istInput=ms=>ms?new Date(ms+IST).toISOString().slice(0,16):'';
const fromInput=v=>Date.parse(v+'+05:30');
const dayKey=ms=>new Intl.DateTimeFormat('en-CA',{timeZone:state.prefs.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(ms);
const clock=ms=>new Date(ms).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',timeZone:state.prefs.timezone});
const addDays=(key,n)=>new Date(Date.parse(key+'T00:00Z')+n*DAY).toISOString().slice(0,10);
const keyText=(key,opts)=>new Date(key+'T00:00Z').toLocaleDateString('en-IN',{...opts,timeZone:'UTC'});
const weekStart=key=>addDays(key,-new Date(key+'T00:00Z').getUTCDay());
const calViews={day:'Day',week:'Week',month:'Month',provider:'By provider',account:'By account',attention:'Needs attention'};
let calView='month',calDate='';
const button=(act,id,label,cls='',extra='')=>'<button type="button" class="'+cls+'" data-act="'+act+'" data-id="'+esc(id)+'" '+extra+'>'+label+'</button>';

const platformAttr=id=>' data-platform="'+esc((acct(id)?.platform||'').toLowerCase())+'"';
// One entry per destination; a target time overrides the plan time.
function entries(){
 return state.plans.filter(p=>p.status!=='cancelled').flatMap(p=>p.targets.map(t=>{
  const at=t.at??p.at??null,open=['review','planned','approved'].includes(p.status);
  const attention=p.status==='changes'||(open&&(Boolean(p.stale)||(p.when==='later'&&at!==null&&at<=Date.now())));
  return {plan:p,account:t.account,at,attention,name:state.library.find(r=>r.id===t.reference)?.label||'Removed reference'};
 })).sort((a,b)=>(a.at??Infinity)-(b.at??Infinity));
}
const upcoming=list=>list.filter(e=>e.at>Date.now()&&e.plan.status!=='draft'&&e.plan.status!=='changes');
function statusTag(e){
 const s=e.plan.status,late=e.attention&&!e.plan.stale&&s!=='changes';
 const text=e.plan.stale&&s!=='changes'?'Needs review':late?'Time passed':statusLabel(s);
 return '<span class="tag '+(e.attention||s==='review'?'warn':s==='approved'?'good':'neutral')+'">'+esc(text)+'</span>';
}
function entryButton(e,date=false){
 const time=e.at===null?'No time':(date?fmt(e.at):clock(e.at));
 return '<button type="button" class="cal-entry'+(e.attention?' attention':'')+'" data-act="cal-entry" data-id="'+esc(e.plan.id)+'"'+platformAttr(e.account)+'><strong>'+esc(time)+'</strong><span>'+esc(accountName(e.account))+'</span><span>'+esc(e.name)+'</span>'+statusTag(e)+'</button>';
}
const entryList=(list,none,date=true)=>list.length?'<div class="cal-list">'+list.map(e=>entryButton(e,date)).join('')+'</div>':empty(none);

calendar=()=>{
 calDate||=dayKey(Date.now());
 const scope=cloudPlanningScope(),ids=new Set(scope.accounts.map(a=>a.id)),all=entries().filter(e=>ids.has(e.account));
 const timed=all.filter(e=>e.at!==null),on=key=>timed.filter(e=>dayKey(e.at)===key),monthKey=calDate.slice(0,7);
 const inMonth=timed.filter(e=>dayKey(e.at).startsWith(monthKey)),today=dayKey(Date.now());
 let title=keyText(calDate,{month:'long',year:'numeric'}),body='';
 const dayCell=(key,label)=>'<div class="day'+(key===today?' today':'')+(on(key).length?'':' blank')+'">'+button('cal-day',key,esc(label),'link cal-date','aria-label="Open '+esc(keyText(key,{dateStyle:'full'}))+'"')+on(key).map(e=>entryButton(e)).join('')+'</div>';
 if(calView==='day'){
  title=keyText(calDate,{dateStyle:'full'});
  const list=on(calDate),cols=[...new Set(list.map(e=>e.account))],times=[...new Set(list.map(e=>e.at))];
  body=list.length?'<div class="tablewrap" role="region" aria-label="Day schedule" tabindex="0"><table><thead><tr><th scope="col">Time (IST)</th>'+cols.map(id=>'<th scope="col"'+platformAttr(id)+'>'+esc(accountName(id))+'</th>').join('')+'</tr></thead><tbody>'+times.map(at=>'<tr><th scope="row">'+esc(clock(at))+'</th>'+cols.map(id=>'<td>'+list.filter(e=>e.at===at&&e.account===id).map(e=>entryButton(e)).join('')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':empty('Nothing scheduled on this day.');
 }else if(calView==='week'){
  const start=weekStart(calDate),days=Array.from({length:7},(_,i)=>addDays(start,i));
  title=keyText(start,{day:'numeric',month:'short'})+' – '+keyText(days[6],{day:'numeric',month:'short',year:'numeric'});
  body='<div class="cal-grid week">'+days.map(k=>dayCell(k,keyText(k,{weekday:'short',day:'numeric'}))).join('')+'</div>';
 }else if(calView==='month'){
  const first=monthKey+'-01',next=new Date(Date.UTC(Number(monthKey.slice(0,4)),Number(monthKey.slice(5)),1)).toISOString().slice(0,10);
  const count=Math.round((Date.parse(next)-Date.parse(first))/DAY),pad=new Date(first+'T00:00Z').getUTCDay();
  body='<div class="cal-grid month">'+['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=>'<div class="weekday">'+d+'</div>').join('')+'<div class="pad"></div>'.repeat(pad)+Array.from({length:count},(_,i)=>dayCell(addDays(first,i),String(i+1))).join('')+'</div>'+(inMonth.length?'':'<p class="muted cal-none">Nothing scheduled this month.</p>');
 }else if(calView==='provider'){
  const names=[...new Set(scope.accounts.map(a=>a.platform))];
  body=names.map(p=>'<section class="cal-group" data-platform="'+esc(p.toLowerCase())+'"><h3>'+esc(p)+'</h3>'+entryList(inMonth.filter(e=>acct(e.account)?.platform===p),'Nothing scheduled this month.')+'</section>').join('')||empty('Add a planning account in Settings.');
 }else if(calView==='account'){
  body=scope.accounts.map(a=>'<section class="cal-group"'+platformAttr(a.id)+'><h3>'+esc(a.platform+' · '+a.label+(a.enabled?'':' (disabled)'))+'</h3>'+entryList(inMonth.filter(e=>e.account===a.id),'Nothing scheduled this month.')+'</section>').join('')||empty('Add a planning account in Settings.');
 }else{
  title='All dates';
  body=entryList(all.filter(e=>e.attention),'Nothing needs attention.');
 }
 const drafts=all.filter(e=>e.at===null);
 return '<div class="card stack"><div class="seg cal-tabs" role="group" aria-label="Calendar view">'+Object.entries(calViews).map(([k,n])=>button('cal-view',k,n,k===calView?'selected':'','id="cal-view-'+k+'" aria-pressed="'+(k===calView)+'"')).join('')+'</div><div class="row between"><h2 aria-live="polite">'+esc(title)+'</h2>'+(calView==='attention'?'':'<div class="toolbar">'+button('cal-move','-1','‹','','id="cal-prev" aria-label="Previous"')+button('cal-move','0','Today','','id="cal-today"')+button('cal-move','1','›','','id="cal-next" aria-label="Next"')+'</div>')+'</div>'+scope.controls+body+'<small>Times are IST. Publishing is disabled.</small></div>'+(drafts.length?'<div class="card stack"><h2>Drafts without a time</h2>'+entryList(drafts,'',false)+'</div>':'');
};
function moveCalendar(step){
 if(!step){calDate=dayKey(Date.now());return}
 if(calView==='day')calDate=addDays(calDate,step);
 else if(calView==='week')calDate=addDays(calDate,7*step);
 else calDate=new Date(Date.UTC(Number(calDate.slice(0,4)),Number(calDate.slice(5,7))-1+step,1)).toISOString().slice(0,10);
}

const baseOverview=overview;
overview=()=>{
 const all=entries(),start=weekStart(dayKey(Date.now())),end=addDays(start,7);
 const week=all.filter(e=>e.at!==null&&e.plan.status!=='draft'&&e.plan.status!=='changes'&&dayKey(e.at)>=start&&dayKey(e.at)<end);
 const next=upcoming(all),late=all.filter(e=>e.attention),waiting=state.plans.filter(p=>p.status==='review').length;
 const tile=(view,label,n,note)=>'<button type="button" class="card tile" data-act="'+(view==='approvals'?'go-approvals':'go-calendar')+'" data-id="'+view+'"><small>'+label+'</small><span class="kpi">'+n+'</span><small>'+note+'</small></button>';
 const rows=state.accounts.map(a=>{const mine=next.filter(e=>e.account===a.id);return '<tr'+platformAttr(a.id)+'><th scope="row">'+esc(a.label)+'<br><small>'+esc(a.platform+(a.group?' · '+a.group:'')+(a.enabled?'':' · disabled'))+'</small></th><td>'+esc(mine.length?fmt(mine[0].at):'Nothing scheduled')+'</td><td>'+mine.length+'</td><td><span class="tag">Not connected</span></td></tr>'}).join('');
 return baseOverview().split('<div class="summary-strip"')[0]+'<div class="grid dash">'+tile('week','Scheduled this week',week.length,'Account posts, Sunday to Saturday')+tile('approvals','Awaiting approval',waiting,'Plans to review')+tile('attention','Needs attention',late.length,'Changes, stale content or passed times')+'</div><div class="section-heading"><h2>Up next</h2>'+button('go-calendar','month','Open calendar →','link')+'</div><div class="card">'+entryList(next.slice(0,5),'No upcoming posts.')+'</div><div class="section-heading"><h2>Accounts</h2></div><div class="card">'+(rows?'<div class="tablewrap" role="region" aria-label="Accounts" tabindex="0"><table><thead><tr><th>Account</th><th>Next post</th><th>Upcoming</th><th>Connection</th></tr></thead><tbody>'+rows+'</tbody></table></div>':empty('No planning accounts yet.'))+'</div>';
};

approvals=()=>{
 const time=p=>Math.min(...p.targets.map(t=>t.at??p.at??Infinity));
 const all=state.plans.filter(p=>p.status!=='cancelled'),items=(focusedPlanId?all.filter(p=>p.id===focusedPlanId):all).sort((a,b)=>Number(b.status==='review')-Number(a.status==='review')||time(a)-time(b));
 const cancelled=state.plans.filter(p=>p.status==='cancelled');
 const rows=p=>p.targets.map(t=>{const at=t.at??p.at;return '<div class="row between approval-target"'+platformAttr(t.account)+'><span>'+esc(accountName(t.account))+'<br><small>'+esc(state.library.find(r=>r.id===t.reference)?.label||'Removed reference')+'</small></span><small>'+esc(at?fmt(at):'No time set')+'</small></div>'}).join('');
 const card=p=>'<div class="card stack" '+(focusedPlanId===p.id?'id="focused-plan" tabindex="-1"':'')+'><div class="row between"><strong>'+p.targets.length+(p.targets.length===1?' account':' accounts')+'</strong><span class="tag '+(p.stale||p.status==='review'||p.status==='changes'?'warn':p.status==='approved'?'good':'neutral')+'">'+esc(p.stale&&p.status!=='changes'?'Needs review':statusLabel(p.status))+'</span></div>'+rows(p)+'<div class="row">'+(p.status==='review'?button('approve',p.id,'Approve plan','primary',p.stale?'disabled title="Content or account changed. Edit the plan."':'')+button('changes',p.id,'Request changes'):'')+button('edit-plan',p.id,'Edit / reschedule')+button('cancel',p.id,'Cancel plan','flat')+(['draft','changes'].includes(p.status)?button('delete-plan',p.id,'Delete','flat'):'')+'</div></div>';
 return '<div class="two"><div class="card stack"><div class="row between"><h2>'+(focusedPlanId?'Selected plan':'Posts to review')+'</h2>'+(focusedPlanId?'<button class="flat" data-act="all-plans">All plans</button>':'')+'</div>'+(items.map(card).join('')||empty('No posts to review.'))+(cancelled.length&&!focusedPlanId?'<details><summary>Cancelled plans ('+cancelled.length+')</summary><div class="stack">'+cancelled.map(p=>'<div class="card stack">'+rows(p)+'<div class="row">'+button('delete-plan',p.id,'Delete')+'</div></div>').join('')+'</div></details>':'')+'</div><div class="card"><div class="row between"><h2>Notifications</h2><button data-act="read-notifications">Mark all as read</button></div>'+(state.notifications.map(n=>'<div class="card stack"><span class="tag">'+(n.read?'Read':'New')+'</span><span>'+esc(n.text)+'</span><small>'+esc(fmt(n.at))+'</small></div>').join('')||empty('No notifications yet.'))+'</div></div>';
};

const baseSettings=settings;
settings=()=>{
 const row=a=>'<div class="connection-row"'+platformAttr(a.id)+'>'+icon(a.platform)+'<div><strong>'+esc(a.label)+'</strong><br><small>Not connected'+(a.enabled?'':' · disabled')+'</small></div><label class="choice"><input type="checkbox" data-enable="'+esc(a.id)+'" '+(a.enabled?'checked':'')+'>Enabled</label>'+button('rename-account',a.id,'Rename','','aria-label="Rename '+esc(a.label)+'"')+button('group-account',a.id,'Group','','aria-label="Set group for '+esc(a.label)+'"')+button('delete-account',a.id,'Delete','flat','aria-label="Delete '+esc(a.label)+'"')+'</div>';
 const list=[...new Set(state.accounts.map(a=>a.platform))].sort().map(p=>{
  const mine=state.accounts.filter(a=>a.platform===p);
  return '<h3>'+esc(p)+'</h3>'+[...new Set(mine.map(a=>a.group||''))].sort().map(g=>(g?'<small>Group: '+esc(g)+'</small>':'')+mine.filter(a=>(a.group||'')===g).sort((a,b)=>a.label.localeCompare(b.label)).map(row).join('')).join('');
 }).join('')||empty('Add an account to start planning. Live account connections are not available yet.');
 return baseSettings().replace(/<div class="connection-list"[\s\S]*?(?=<details class="catalog")/,()=>'<div class="connection-list" style="margin-top:20px">'+list+'</div>')+'<div class="card row between" style="margin-top:16px"><span class="muted">Signed in to your private workspace.</span><button type="button" data-act="sign-out">Sign out</button></div>';
};
function openAccount(a,kind){
 if(!a)return;
 const rename=kind==='rename';
 dialogContext={kind:'account-edit',id:a.id,field:kind};
 $('dialog-content').innerHTML='<form id="account-form" class="stack"><h2 id="dialog-title">'+(rename?'Rename account':'Set account group')+'</h2><label>'+(rename?'Name':'Group (leave empty for none)')+'<input id="account-value" maxlength="'+(rename?100:40)+'" '+(rename?'required':'')+' value="'+esc(rename?a.label:a.group||'')+'"></label><p id="dialog-error" role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Save</button></div></form>';
 $('workspace-dialog').showModal();$('account-value').focus();
}
function openEntryDialog(p){
 if(!p)return;
 dialogContext={kind:'reschedule',id:p.id};
 const rows=p.targets.map(t=>'<label>'+esc(accountName(t.account)+' — '+(state.library.find(r=>r.id===t.reference)?.label||'Removed reference'))+'<input type="datetime-local" data-new-time="'+esc(t.account)+'" required value="'+esc(istInput(t.at??p.at))+'"></label>').join('');
 $('dialog-content').innerHTML='<form id="reschedule-form" class="stack"><h2 id="dialog-title">Reschedule</h2><p>'+statusTag({plan:p,attention:entries().some(e=>e.plan.id===p.id&&e.attention)})+'</p>'+rows+'<small>Times are IST, at least 15 minutes ahead.'+(p.approval?' The plan returns to review.':'')+'</small><p id="dialog-error" role="alert"></p><div class="row between"><button type="button" data-dialog-close>Close</button><button type="submit" class="primary">Save new time</button></div><div class="row">'+button('edit-plan',p.id,'Edit in composer')+button('view-plan',p.id,'Open in approvals','flat')+'</div></form>';
 $('workspace-dialog').showModal();
}

const signature=p=>JSON.stringify({...p,stale:undefined});
function editPlan(p){
 if(!p||p.status==='cancelled')return notify('This plan is no longer available.');
 const shared=p.targets[0]?.reference||'';
 draft={editing:p.id,signature:signature(p),mode:p.mode,targets:p.targets.map(t=>t.account),shared,individual:Object.fromEntries(p.targets.map(t=>[t.account,t.reference])),when:p.when,time:istInput(p.at),times:Object.fromEntries(p.targets.filter(t=>t.at&&t.at!==p.at).map(t=>[t.account,istInput(t.at)])),approval:p.approval};
 step=0;
 if(p.targets.some(t=>!acct(t.account)?.enabled))notify('Disabled accounts are left out if you save this plan.');
 goto('Create Post');
}
const baseComposer=composer;
composer=()=>{
 let html=baseComposer();const d=draft;
 if(step===2&&d.when==='later'&&(d.targets.length>1||d.times?.[d.targets[0]])){
  const overrides='<details '+(Object.values(d.times||{}).some(Boolean)?'open':'')+'><summary>Different time for some accounts</summary><div class="stack">'+d.targets.map(id=>'<label>'+esc(accountName(id))+'<input type="datetime-local" data-at="'+esc(id)+'" value="'+esc(d.times?.[id]||'')+'"></label>').join('')+'<small>Leave empty to use the time above.</small></div></details>';
  html=html.replace(/id="time" value="[^"]*"><\/label>/,m=>m+overrides);
 }
 return (d.editing?'<p class="tag warn" style="margin-bottom:12px">Editing a saved plan. Approved plans return to review.</p>':'')+html;
};
function planError(at){return !Number.isSafeInteger(at)||at<Date.now()+900000?'Choose times at least 15 minutes from now (IST).':''}
savePlan=async()=>{
 if(!draft?.targets.length)return notify('Choose at least one account.');
 const d=draft,current=d.editing&&state.plans.find(p=>p.id===d.editing);
 if(d.editing&&(!current||signature(current)!==d.signature))return notify('This plan changed elsewhere. Start over and open it again.');
 const at=d.when==='later'?fromInput(d.time):null;
 const targets=d.targets.map(account=>{const reference=d.mode==='shared'?d.shared:d.individual[account],own=d.when==='later'&&d.times?.[account]?fromInput(d.times[account]):null;return {account,reference,revision:state.library.find(r=>r.id===reference)?.revision,...(own!==null&&own!==at&&{at:own})}});
 if(targets.some(t=>!cloudReferenceFits(state.library.find(r=>r.id===t.reference),acct(t.account))))return notify('Choose references ready for planning and intended for each selected platform.');
 const bad=d.when==='later'&&targets.map(t=>planError(t.at??at)).find(Boolean);if(bad)return notify(bad);
 if(await studioRequest({type:d.editing?'update-plan':'plan',...(d.editing&&{id:d.editing}),mode:d.mode,targets,at,when:d.when,approval:d.approval})){
  if(at)calDate=dayKey(at);
  draft=null;goto(d.when==='draft'?'Overview':d.approval?'Approvals':'Calendar');notify('Plan saved. Publishing is disabled.');
 }
};

// Keep typed times in the draft without re-rendering under the cursor.
for(const type of ['input','change'])document.addEventListener(type,e=>{
 const t=e.target;if(!draft||(t.id!=='time'&&!t.dataset?.at))return;
 e.stopImmediatePropagation();
 if(t.id==='time')draft.time=t.value;else(draft.times??={})[t.dataset.at]=t.value;
},true);
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||b.disabled)return;
 const {act,id}=b.dataset,plan=()=>state.plans.find(p=>p.id===id),close=()=>{if($('workspace-dialog').open)$('workspace-dialog').close()};
 const actions={
  'cal-view':()=>{calView=id;render()},
  'cal-move':()=>{moveCalendar(Number(id));render()},
  'cal-day':()=>{calDate=id;calView='day';render();$('cal-view-day')?.focus()},
  'cal-entry':()=>openEntryDialog(plan()),
  'go-calendar':()=>{calView=id;calDate=dayKey(Date.now());goto('Calendar')},
  'go-approvals':()=>goto('Approvals'),
  'edit-plan':()=>{close();editPlan(plan())},
  'view-plan':()=>{close();showPlan(id)},
  'rename-account':()=>openAccount(acct(id),'rename'),
  'group-account':()=>openAccount(acct(id),'group'),
  'sign-out':()=>studioCloudSignOut(cloudConfig)
 };
 if(!Object.hasOwn(actions,act))return;
 e.preventDefault();e.stopImmediatePropagation();actions[act]();
},true);
document.addEventListener('submit',async e=>{
 const form=e.target.id;if(form!=='account-form'&&form!=='reschedule-form')return;
 e.preventDefault();e.stopImmediatePropagation();
 const c=dialogContext,error=text=>{const el=$('dialog-error');if(el)el.textContent=text};
 let op,first;
 if(form==='account-form'){
  const value=$('account-value').value.trim();
  op=c.field==='rename'?{type:'rename-account',id:c.id,label:value}:{type:'group-account',id:c.id,group:value};
 }else{
  const p=state.plans.find(x=>x.id===c.id);if(!p)return error('This plan is no longer available.');
  const times=Object.fromEntries(Array.from(document.querySelectorAll('[data-new-time]'),el=>[el.dataset.newTime,fromInput(el.value)]));
  const bad=Object.values(times).map(planError).find(Boolean);if(bad)return error(bad);
  first=times[p.targets[0].account];
  op={type:'update-plan',id:p.id,mode:p.mode,targets:p.targets.map(t=>({account:t.account,reference:t.reference,revision:t.revision,...(times[t.account]!==first&&{at:times[t.account]})})),at:first,when:'later',approval:p.approval};
 }
 if(await studioRequest(op)){if(first)calDate=dayKey(first);$('workspace-dialog').close();render();notify('Saved to your workspace.')}
 else error($('studio-feedback').textContent);
},true);

// Publishing and alerts. The server decides what is enabled; the Postiz key is write-only.
let publisherInfo=null,publisherChannels=null,publisherLoading=false;
async function publisherRequest(body){
 const r=await fetch('/api/publisher',{method:body?'POST':'GET',headers:{Authorization:'Bearer '+STUDIO_TOKEN,...(body&&{'content-type':'application/json'})},...(body&&{body:JSON.stringify(body)})});
 const data=await r.json();if(r.status===401)window.studioSignInAgain?.();if(!r.ok)throw Error(data.error||'Request failed.');return data;
}
// Redraws only this card, so a late response never closes anything else on the page.
function drawPublisher(){const el=$('publisher-card');if(el)el.innerHTML=publisherCard()}
async function loadPublisher(){
 if(publisherLoading)return;publisherLoading=true;
 try{publisherInfo=await publisherRequest()}catch{publisherInfo={error:true}}
 publisherLoading=false;drawPublisher();
}
function publisherCard(){
 const title='<h2>Publishing and alerts</h2>';
 if(!publisherInfo)return title+'<p class="muted">Loading…</p>';
 if(publisherInfo.error)return title+'<p class="muted">Publishing settings are unavailable right now.</p>';
 const p=publisherInfo.publishing,a=publisherInfo.alerts;
 const remove=p.hasKey?'<button type="button" class="flat" data-act="publisher-remove-key">Remove saved key</button>':'';
 let html=title;
 if(!p.enabled)html+='<p class="muted">Publishing is disabled on this deployment.</p>'+remove;
 else{
  html+=(p.dryRun?'<p class="tag warn">Dry run: nothing is submitted to Postiz.</p>':'')+
   '<form id="publisher-key-form" class="stack"><label>Postiz API key'+(p.hasKey?' (saved; enter a new one to replace it)':'')+'<input type="password" id="publisher-key" autocomplete="off" minlength="8" maxlength="500" required></label><div class="row"><button type="submit">Save key</button>'+remove+'</div></form>';
  if(p.hasKey){
   html+='<h3>Channels</h3><button type="button" data-act="publisher-channels">Load Postiz channels</button>'+state.accounts.map(x=>{
    const chosen=p.channels[x.id]||'',list=publisherChannels;
    return '<label>'+esc(x.platform+' · '+x.label)+(list?'<select data-map="'+esc(x.id)+'">'+cloudOptions([['','Not mapped'],...list.map(c=>[c.id,c.name+' ('+c.platform+')'+(c.disabled?' · disabled':'')])],chosen)+'</select>':'<small>'+(chosen?'Mapped':'Not mapped')+'</small>')+'</label>';
   }).join('');
   const ready=state.plans.filter(x=>x.status==='approved'&&!x.stale).flatMap(x=>x.targets.filter(t=>p.channels[t.account]).map(t=>[x.id+'|'+t.account,accountName(t.account)+' — '+(state.library.find(r=>r.id===t.reference)?.label||'Removed reference')+' — '+fmt(t.at??x.at)]));
   html+='<h3>Send an approved post</h3>'+(ready.length?'<form id="publisher-send-form" class="stack"><label>Approved post<select id="publisher-target">'+cloudOptions(ready,'')+'</select></label><label>Post text (sent to Postiz, not stored here)<textarea id="publisher-text" rows="4" maxlength="10000" required></textarea></label><button type="submit" class="primary">'+(p.dryRun?'Check (dry run)':'Send to Postiz')+'</button><p id="publisher-result" role="status"></p></form>':'<p class="muted">No approved posts with a mapped channel.</p>');
  }
 }
 html+='<h3>Approval alerts</h3>';
 if(!a.telegram&&!a.email)return html+'<p class="muted">Alerts are disabled on this deployment.</p>';
 return html+'<form id="publisher-alert-form" class="stack">'+
  (a.telegram?'<label>Telegram chat ID (send your bot a message first; empty turns Telegram off)<input id="publisher-chat" inputmode="numeric" maxlength="21" value="'+esc(a.chatId)+'"></label>':'<p class="muted">Telegram alerts are disabled on this deployment.</p>')+
  (a.email?'<label class="choice"><input type="checkbox" id="publisher-email" '+(a.emailOn?'checked':'')+'>Email my sign-in address</label>':'<p class="muted">Email alerts are disabled on this deployment.</p>')+
  '<button type="submit">Save alerts</button></form>';
}
const settingsWithAccounts=settings;
settings=()=>{
 if(!publisherInfo||publisherInfo.error)loadPublisher();
 return settingsWithAccounts()+'<section class="card stack" id="publisher-card" style="margin-top:16px">'+publisherCard()+'</section>';
};
async function publisherAct(body,done){
 if(studioBusy)return;
 setStudioBusy(true,body);
 try{const data=await publisherRequest(body);done(data)}catch(e){notify(e.message)}finally{setStudioBusy(false,body)}
}
const publisherSaved=data=>{publisherInfo=data;drawPublisher();notify('Saved.')};
document.addEventListener('click',e=>{
 const act=e.target.closest('button')?.dataset.act;
 if(act!=='publisher-channels'&&act!=='publisher-remove-key')return;
 e.preventDefault();e.stopImmediatePropagation();
 if(act==='publisher-channels')publisherAct({action:'channels'},data=>{publisherChannels=data.channels;drawPublisher()});
 else publisherAct({action:'remove-key'},data=>{publisherChannels=null;publisherSaved(data)});
},true);
document.addEventListener('change',e=>{
 const account=e.target.dataset?.map;if(!account)return;
 e.stopImmediatePropagation();publisherAct({action:'map',account,channel:e.target.value},publisherSaved);
},true);
document.addEventListener('submit',e=>{
 const form=e.target.id;if(!['publisher-key-form','publisher-alert-form','publisher-send-form'].includes(form))return;
 e.preventDefault();e.stopImmediatePropagation();
 if(form==='publisher-key-form')return publisherAct({action:'save-key',key:$('publisher-key').value.trim()},data=>{publisherChannels=null;publisherSaved(data)});
 if(form==='publisher-alert-form')return publisherAct({action:'alerts',chatId:$('publisher-chat')?.value.trim()??'',email:$('publisher-email')?.checked??false},publisherSaved);
 const [plan,account]=$('publisher-target').value.split('|');
 publisherAct({action:'send',plan,account,text:$('publisher-text').value,version:studioVersion},({result})=>{$('publisher-result').textContent=result.detail});
},true);

const startStudio=window.startCloudStudio;
window.startCloudStudio=async()=>{publisherInfo=publisherChannels=null;const result=await startStudio();if(result)goto(routeFromHash(window.location.hash),{history:false});return result};
