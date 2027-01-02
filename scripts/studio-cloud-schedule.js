// Loaded after studio-cloud-client.js: calendar, dashboard, plan editing and account management.
const DAY=86400000;
const userZone=()=>state.prefs.timezone||'Asia/Kolkata';
const zoneInput=ms=>ms?wallTime(ms,userZone()):'';
const fromInput=v=>instantOf(v,userZone());
const dayKey=ms=>new Intl.DateTimeFormat('en-CA',{timeZone:state.prefs.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(ms);
const clock=ms=>new Date(ms).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit',timeZone:state.prefs.timezone});
// "Tomorrow, 7:31 am" near today; the date further away. The full date stays in the tooltip.
function whenText(ms){
 const days=Math.round((Date.parse(dayKey(ms)+'T00:00Z')-Date.parse(dayKey(Date.now())+'T00:00Z'))/DAY),near={'-1':'Yesterday',0:'Today',1:'Tomorrow'}[days];
 return (near||keyText(dayKey(ms),days>1&&days<7?{weekday:'long'}:{day:'numeric',month:'short',...(dayKey(ms).slice(0,4)!==dayKey(Date.now()).slice(0,4)&&{year:'numeric'})}))+', '+clock(ms);
}
const markOf=id=>icon(acct(id)?.platform||'?','mini');
const addDays=(key,n)=>new Date(Date.parse(key+'T00:00Z')+n*DAY).toISOString().slice(0,10);
const keyText=(key,opts)=>new Date(key+'T00:00Z').toLocaleDateString('en-IN',{...opts,timeZone:'UTC'});
const weekStart=key=>addDays(key,-new Date(key+'T00:00Z').getUTCDay());
const calViews={day:'Day',week:'Week',month:'Month',provider:'By provider',account:'By account',attention:'Needs attention'};
// Phones open on the week around today; a month grid is unreadable there.
let calView=window.matchMedia?.('(max-width:680px)').matches?'week':'month',calDate='';
const button=(act,id,label,cls='',extra='')=>'<button type="button" class="'+cls+'" data-act="'+act+'" data-id="'+esc(id)+'" '+extra+'>'+label+'</button>';

const platformAttr=id=>' data-platform="'+esc((acct(id)?.platform||'').toLowerCase())+'"';
const dragAttr=e=>e.posted||e.at===null||e.plan.status==='draft'?'':' draggable="true" data-drag="'+esc(e.plan.id+'|'+e.account)+'"';
// One entry per destination; a target time overrides the plan time.
function entries(){
 return state.plans.filter(p=>p.status!=='cancelled').flatMap(p=>p.targets.map(t=>{
  const at=t.at??p.at??null,open=['review','planned','approved'].includes(p.status);
  const attention=!t.posted&&(p.status==='changes'||(open&&(Boolean(p.stale)||(p.when!=='draft'&&at!==null&&at<=Date.now()))));
  return {plan:p,account:t.account,posted:Boolean(t.posted),at,attention,name:state.library.find(r=>r.id===t.reference)?.label||'Removed reference'};
 })).sort((a,b)=>(a.at??Infinity)-(b.at??Infinity));
}
const upcoming=list=>list.filter(e=>!e.posted&&e.at>Date.now()&&e.plan.status!=='draft'&&e.plan.status!=='changes');
function statusTag(e){
 if(e.posted)return '<span class="tag good">Posted</span>';
 const s=e.plan.status,late=e.attention&&!e.plan.stale&&s!=='changes';
 const text=e.plan.stale&&s!=='changes'?'Needs review':late?'Time passed':statusLabel(s);
 return '<span class="tag '+(e.attention||s==='review'?'warn':s==='approved'?'good':'neutral')+'">'+esc(text)+'</span>';
}
function entryButton(e,date=false){
 const time=e.at===null?'No time':(date?whenText(e.at):clock(e.at));
 return '<button type="button" class="cal-entry'+(e.attention?' attention':'')+'" data-act="cal-entry" data-id="'+esc(e.plan.id)+'"'+dragAttr(e)+platformAttr(e.account)+(e.at===null?'':' title="'+esc(fmt(e.at))+'"')+'>'+markOf(e.account)+'<strong>'+esc(time)+'</strong><span class="cal-name">'+esc(e.name)+'</span><span class="cal-who">'+esc(accountName(e.account))+'</span>'+statusTag(e)+'</button>';
}
// Month cells hold one line per post, two posts, then a count that opens the day.
function monthChips(key,list){
 return list.slice(0,2).map(e=>{const name=accountName(e.account),time=clock(e.at);return '<button type="button" class="cal-entry chip'+(e.attention?' attention':'')+'" data-act="cal-entry" data-id="'+esc(e.plan.id)+'"'+dragAttr(e)+platformAttr(e.account)+' title="'+esc(time+' · '+name+' · '+e.name)+'" aria-label="'+esc(time+', '+name+', '+e.name+(e.attention?', needs attention':''))+'">'+markOf(e.account)+'<strong>'+esc(time)+'</strong><span class="cal-name">'+esc(e.name)+'</span></button>'}).join('')+(list.length>2?button('cal-day',key,'+'+(list.length-2)+' more','link cal-more','aria-label="'+(list.length-2)+' more on '+esc(keyText(key,{dateStyle:'full'}))+'"'):'');
}
const entryList=(list,none,date=true)=>list.length?'<div class="cal-list">'+list.map(e=>entryButton(e,date)).join('')+'</div>':empty(none);

calendar=()=>{
 calDate||=dayKey(Date.now());
 const scope=cloudPlanningScope(),ids=new Set(scope.accounts.map(a=>a.id)),all=entries().filter(e=>ids.has(e.account));
 const timed=all.filter(e=>e.at!==null),on=key=>timed.filter(e=>dayKey(e.at)===key),monthKey=calDate.slice(0,7);
 const inMonth=timed.filter(e=>dayKey(e.at).startsWith(monthKey)),today=dayKey(Date.now());
 let title=keyText(calDate,{month:'long',year:'numeric'}),body='';
 const dayCell=(key,label)=>'<div class="day'+(key===today?' today':'')+(on(key).length?'':' blank')+'" data-day="'+key+'">'+button('cal-day',key,esc(label),'link cal-date','aria-label="Open '+esc(keyText(key,{dateStyle:'full'}))+'"')+(calView==='month'?monthChips(key,on(key)):on(key).map(e=>entryButton(e)).join(''))+'</div>';
 if(calView==='day'){
  title=keyText(calDate,{dateStyle:'full'});
  const list=on(calDate),cols=[...new Set(list.map(e=>e.account))],times=[...new Set(list.map(e=>e.at))];
  body=list.length?'<div class="tablewrap" role="region" aria-label="Day schedule" tabindex="0"><table><thead><tr><th scope="col">Time</th>'+cols.map(id=>'<th scope="col"'+platformAttr(id)+'>'+esc(accountName(id))+'</th>').join('')+'</tr></thead><tbody>'+times.map(at=>'<tr><th scope="row">'+esc(clock(at))+'</th>'+cols.map(id=>'<td>'+list.filter(e=>e.at===at&&e.account===id).map(e=>entryButton(e)).join('')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':empty('Nothing scheduled on this day.');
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
 return '<div class="card stack"><div class="seg cal-tabs" role="tablist" aria-label="Calendar view">'+Object.entries(calViews).map(([k,n])=>button('cal-view',k,n,k===calView?'selected':'','id="cal-view-'+k+'" role="tab" aria-selected="'+(k===calView)+'" aria-current="'+(k===calView?'true':'false')+'" data-testid="cal-tab-'+k+'"')).join('')+'</div><div class="row between"><h2 aria-live="polite">'+esc(title)+'</h2>'+(calView==='attention'?'':'<div class="toolbar">'+button('cal-move','-1','‹','','id="cal-prev" aria-label="Previous"')+button('cal-move','0','Today','','id="cal-today"')+button('cal-move','1','›','','id="cal-next" aria-label="Next"')+'</div>')+'</div>'+scope.controls+body+'<small>Times are '+esc(userZone())+'.'+(calView==='week'||calView==='month'?' Drag a post to another day, or open it to set a new time.':'')+'</small></div>'+(drafts.length?'<div class="card stack"><h2>Drafts without a time</h2>'+entryList(drafts,'',false)+'</div>':'');
};
function moveCalendar(step){
 if(!step){calDate=dayKey(Date.now());return}
 if(calView==='day')calDate=addDays(calDate,step);
 else if(calView==='week')calDate=addDays(calDate,7*step);
 else calDate=new Date(Date.UTC(Number(calDate.slice(0,4)),Number(calDate.slice(5,7))-1+step,1)).toISOString().slice(0,10);
}

// The day at a glance: what goes out next, then the coming seven days with one mark per post.
function todayCard(all,next){
 const today=dayKey(Date.now()),first=next[0],late=all.filter(e=>e.attention).length;
 const line=first?'<strong>'+esc(first.name)+'</strong><br>'+esc(whenText(first.at)+' · '+accountName(first.account)):'Nothing is scheduled yet. Write a post and give it a time.';
 const days=Array.from({length:7},(_,i)=>{
  const key=addDays(today,i),list=all.filter(e=>e.at!==null&&e.plan.status!=='draft'&&dayKey(e.at)===key),n=list.length;
  return '<button type="button" class="strip-day'+(i?'':' now')+'" data-act="cal-open" data-id="'+key+'" aria-label="'+esc(keyText(key,{dateStyle:'full'})+', '+n+(n===1?' post':' posts'))+'"><small>'+(i?esc(keyText(key,{weekday:'short'})):'Today')+'</small><strong>'+Number(key.slice(8))+'</strong><span class="strip-marks">'+list.slice(0,3).map(e=>markOf(e.account)).join('')+(n>3?'<small>+'+(n-3)+'</small>':'')+'</span></button>';
 }).join('');
 return '<section class="card today-card"><div class="row between"><div><small>'+esc(keyText(today,{weekday:'long',day:'numeric',month:'long'}))+'</small><h2>'+(first?'Next up':'A clear calendar')+'</h2><p>'+line+'</p></div>'+(late?button('go-calendar','attention',late+(late===1?' post needs':' posts need')+' attention',''):'')+'</div><div class="week-strip" role="group" aria-label="The next seven days">'+days+'</div></section>'+firstSteps();
}
// Shown until the first plan exists.
function firstSteps(){
 if(state.plans.length)return '';
 const linked=typeof postInfo!=='undefined'&&Object.keys(postInfo.connections).length>0;
 const steps=[...(window.cosLocal?[['Connect your accounts',linked,'Settings']]:[['Add an account',true,'Settings']]),['Write your first post',state.library.length>0,'Create Post'],['Give it a time',false,'Create Post']];
 return '<section class="card" style="margin-top:16px"><h2>Get started</h2><ul class="steps">'+steps.map(([name,done,to])=>'<li'+(done?' class="done"':'')+'><span aria-hidden="true">'+(done?'✓':'')+'</span>'+name+(done?'<small>Done</small>':'<button type="button" data-page="'+to+'">Open</button>')+'</li>').join('')+'</ul></section>';
}
const baseOverview=overview;
overview=()=>{
 // Before the first account there is nothing to report, only a way in.
 if(!state.accounts.length)return baseOverview().split('<div class="section-heading">')[0];
 const all=entries(),start=weekStart(dayKey(Date.now())),end=addDays(start,7);
 const week=all.filter(e=>e.at!==null&&e.plan.status!=='draft'&&e.plan.status!=='changes'&&dayKey(e.at)>=start&&dayKey(e.at)<end);
 const next=upcoming(all),late=all.filter(e=>e.attention),waiting=state.plans.filter(p=>p.status==='review').length;
 const tile=(view,label,n,note)=>'<button type="button" class="card tile" data-act="'+(view==='approvals'?'go-approvals':'go-calendar')+'" data-id="'+view+'"><small>'+label+'</small><span class="kpi">'+n+'</span><small>'+note+'</small></button>';
 const list=state.accounts.map(a=>{const mine=next.filter(e=>e.account===a.id);return '<li'+platformAttr(a.id)+'>'+icon(a.platform)+'<span class="acct-name"><strong>'+esc(a.label)+'</strong><small>'+esc(a.platform+(a.group?' · '+a.group:'')+(a.enabled?'':' · disabled'))+'</small></span><span class="acct-next"><small>Next post</small>'+esc(mine.length?whenText(mine[0].at):'Nothing scheduled')+'</span><span class="tag '+(mine.length?'good':'neutral')+'">'+mine.length+' upcoming</span></li>'}).join('');
 return todayCard(all,next)+dueNow()+'<div class="grid tiles dash">'+tile('approvals','Awaiting approval',waiting,'Plans to review')+tile('week','This week',week.length,'Posts, Sunday to Saturday')+tile('attention','Needs attention',late.length,'Changed or past time')+'</div><div class="section-heading"><h2>Up next</h2>'+button('go-calendar','month','Open calendar →','link')+'</div><div class="card">'+entryList(next.slice(0,6),'No upcoming posts.')+'</div><div class="section-heading"><h2>Accounts</h2></div><div class="card"><ul class="acct-list">'+list+'</ul></div>';
};

// Posting is by hand: copy the text, post it, then say so here.
const planOpen=p=>['approved','planned'].includes(p.status);
// Replaced by studio-cloud-post.js where an account can be posted to.
let postNowButton=()=>'',connectionNote=()=>'Not connected',connectionButton=()=>'';
const pastDue=p=>p.when==='later'&&p.targets.some(t=>!t.posted&&(t.at??p.at)<=Date.now());
function targetBlock(p,t){
 const r=state.library.find(x=>x.id===t.reference),at=t.at??p.at;
 let html='<div class="stack approval-target"'+platformAttr(t.account)+'><div class="row between"><span>'+esc(accountName(t.account))+'<br><small>'+esc(r?.label||'Removed reference')+'</small></span><small>'+esc(at?fmt(at):'No time set')+'</small></div>';
 if(t.posted)return html+'<div class="row"><span class="tag good">Posted '+esc(fmt(t.posted.at))+'</span>'+safeLink(t.posted.url,'View post')+'</div></div>';
 if(p.status==='cancelled')return html+'</div>';
 html+=cloudPost(r,planOpen(p)&&!p.stale,acct(t.account)?.platform);
 if(planOpen(p))html+='<div class="row">'+postNowButton(p,t)+button('mark-posted',p.id,'Mark as posted','','data-account="'+esc(t.account)+'"')+'</div>';
 return html+'</div>';
}
function dueNow(){
 const due=state.plans.filter(planOpen).flatMap(p=>p.targets.filter(t=>!t.posted&&(t.at??p.at)<=Date.now()).map(t=>[p,t])).sort(([p,t],[q,u])=>(t.at??p.at)-(u.at??q.at));
 const row=([p,t])=>{
  const r=state.library.find(x=>x.id===t.reference);
  return '<div class="item due approval-target"'+platformAttr(t.account)+'>'+icon(acct(t.account)?.platform||'?')+'<div class="item-main"><h3>'+esc(r?.label||'Removed reference')+'</h3><small>'+esc(accountName(t.account)+' · '+whenText(t.at??p.at))+'</small>'+mediaStrip(r?.media)+(p.stale?'<small>Content or account changed. Open the plan before posting.</small>':'')+'</div><div class="item-actions">'+(p.stale?'':copyButton(r,acct(t.account)?.platform)+commentButton(r))+safeLink(r?.link,'Media link')+postNowButton(p,t)+button('mark-posted',p.id,'Mark as posted','primary','data-account="'+esc(t.account)+'"')+button('open-plan',p.id,'Open','flat')+'</div></div>';
 };
 if(!due.length)return '';
 return '<div class="section-heading"><h2>Due now</h2></div><div class="card" id="due-now">'+due.slice(0,5).map(row).join('')+(due.length>5?button('go-calendar','attention',(due.length-5)+' more due · see all','link'):'')+'</div>';
}

let apprTab='review';
const statusClass=p=>p.stale||p.status==='review'||p.status==='changes'?'warn':p.status==='approved'||p.status==='posted'?'good':'neutral';
const gone=p=>!pickable(p);
function planRow(p){
 const open=planOpen(p),refOf=t=>state.library.find(r=>r.id===t.reference);
 const titles=[...new Set(p.targets.map(t=>refOf(t)?.label||'Removed reference'))].join(', ');
 const first=refOf(p.targets[0]),text=textFor(first,acct(p.targets[0].account)?.platform);
 const targets=p.targets.map(t=>{
  const at=t.at??p.at,r=refOf(t);
  let end='';
  if(t.posted)end='<span class="tag good">Posted '+esc(fmt(t.posted.at))+'</span>'+safeLink(t.posted.url,'View post');
  else if(open)end=(p.stale?'':copyButton(r,acct(t.account)?.platform)+commentButton(r))+safeLink(r?.link,'Open media link')+postNowButton(p,t)+button('mark-posted',p.id,'Mark as posted','','data-account="'+esc(t.account)+'"');
  return '<li class="approval-target"'+platformAttr(t.account)+'><span class="who">'+markOf(t.account)+'<span><strong>'+esc(accountName(t.account))+'</strong> <small>'+esc(at?whenText(at):'No time set')+'</small></span></span><span class="row">'+end+'</span></li>';
 }).join('');
 const main=p.status==='review'?(pastDue(p)?button('cal-entry',p.id,'Reschedule','primary'):button('approve',p.id,'Approve plan','primary',p.stale?'disabled title="Content or account changed. Edit the plan."':''))+button('changes',p.id,'Request changes'):open&&pastDue(p)?button('cal-entry',p.id,'Reschedule'):'';
 const edit=p.status==='cancelled'?button('restore',p.id,'Restore'):p.status==='posted'?'':button('edit-plan',p.id,'Edit');
 const rest=(gone(p)?'':button('cancel',p.id,'Cancel plan','flat'))+(['draft','changes','posted','cancelled'].includes(p.status)?button('delete-plan',p.id,'Delete','flat'):'');
 return '<article class="item plan" '+(focusedPlanId===p.id?'id="focused-plan" tabindex="-1"':'')+'><div class="item-main"><div class="row">'+(focusedPlanId||gone(p)?'':'<label class="pick"><input type="checkbox" data-pick="'+esc(p.id)+'" '+(picked.has(p.id)?'checked':'')+' aria-label="Select plan: '+esc(titles)+'"></label>')+'<h3>'+esc(titles)+'</h3><span class="tag '+statusClass(p)+'">'+esc(p.stale&&!['changes','cancelled'].includes(p.status)?'Needs review':statusLabel(p.status))+'</span></div>'+(text?'<p class="clamp">'+esc(text)+'</p>':'')+mediaStrip([...new Map(p.targets.flatMap(t=>refOf(t)?.media||[]).map(m=>[m.id,m])).values()])+(p.note?'<p><strong>Changes requested:</strong> '+esc(p.note)+'</p>':'')+'<ul class="targets">'+targets+'</ul></div><div class="item-actions">'+main+edit+(rest?'<details class="more"><summary>More</summary><div class="stack">'+rest+'</div></details>':'')+'</div></article>';
}
approvals=()=>{
 const time=p=>Math.min(...p.targets.map(t=>t.at??p.at??Infinity));
 if(focusedPlanId){
  const one=state.plans.find(p=>p.id===focusedPlanId);
  return '<div class="card"><div class="row between"><h2>Selected plan</h2><button class="flat" data-act="all-plans">All plans</button></div><div class="rows">'+(one?planRow(one):empty('This plan is no longer available.'))+'</div></div>';
 }
 const lists={review:state.plans.filter(p=>p.status==='review'),scheduled:state.plans.filter(planOpen),all:state.plans};
 const items=[...lists[apprTab]].sort((a,b)=>apprTab==='all'?time(b)-time(a):time(a)-time(b));
 const names={review:'To review',scheduled:'Scheduled',all:'All'},none={review:'Nothing is waiting for your review.',scheduled:'Nothing is scheduled.',all:'No plans yet.'};
 return '<div class="card"><div class="seg appr-tabs" role="group" aria-label="Plan status">'+Object.entries(names).map(([k,n])=>button('appr-tab',k,n+' <span class="tag">'+lists[k].length+'</span>',k===apprTab?'selected':'','id="appr-'+k+'" aria-pressed="'+(k===apprTab)+'"')).join('')+'</div><div class="rows">'+(items.map(planRow).join('')||empty(none[apprTab]))+'</div></div>';
};

const baseSettings=settings;
const zoneChoices=()=>[...new Set([userZone(),'Asia/Kolkata','UTC',...(Intl.supportedValuesOf?.('timeZone')||[])])].sort();
const zonePicker=()=>'<label>Time zone<select id="pref-timezone">'+cloudOptions(zoneChoices().map(z=>[z,z]),userZone())+'</select></label><small>Every time is shown and typed in this zone. Scheduled posts keep the same moment.</small>';
settings=()=>{
 const row=a=>'<div class="connection-row"'+platformAttr(a.id)+'>'+icon(a.platform)+'<div><strong>'+esc(a.label)+'</strong><br><small>'+connectionNote(a)+(a.enabled?'':' · disabled')+'</small></div>'+connectionButton(a)+'<label class="choice"><input type="checkbox" data-enable="'+esc(a.id)+'" '+(a.enabled?'checked':'')+'>Enabled</label>'+button('rename-account',a.id,'Rename','','aria-label="Rename '+esc(a.label)+'"')+button('group-account',a.id,'Group','','aria-label="Set group for '+esc(a.label)+'"')+button('delete-account',a.id,'Delete','flat','aria-label="Delete '+esc(a.label)+'"')+'</div>';
 const list=[...new Set(state.accounts.map(a=>a.platform))].sort().map(p=>{
  const mine=state.accounts.filter(a=>a.platform===p);
  return '<h3>'+esc(p)+'</h3>'+[...new Set(mine.map(a=>a.group||''))].sort().map(g=>(g?'<small>Group: '+esc(g)+'</small>':'')+mine.filter(a=>(a.group||'')===g).sort((a,b)=>a.label.localeCompare(b.label)).map(row).join('')).join('');
 }).join('')||empty('Add an account to start planning.');
 const session=window.cosLocal
  ?'<section class="card stack" style="margin-top:16px"><h2>Backup</h2><p class="muted">Your work is stored only on this computer. Keep a copy somewhere else.</p><div class="row">'+button('download-backup','','Download backup')+'</div><div id="copy-card">'+copyCard()+'</div><form id="restore-form" class="stack"><label>Restore from a backup file<input type="file" id="restore-file" accept=".json,application/json" required></label><div class="row"><button type="submit">Restore from backup</button></div></form></section>'
  :'<div class="card row between" style="margin-top:16px"><span class="muted">Signed in to your private workspace.</span><button type="button" data-act="sign-out">Sign out</button></div>';
 return baseSettings().replace(/<small>Time zone<\/small>[\s\S]*?Applies to new plans\.<\/small>/,zonePicker).replace(/<div class="connection-list"[\s\S]*?(?=<details class="catalog")/,()=>'<div class="connection-list" style="margin-top:20px">'+list+'</div>')+session;
};
// The app keeps a copy of each day by itself; this puts one back.
let copyDaysKept=[];
const copyCard=()=>'<h3>Daily copies</h3><p class="muted">The app keeps one copy a day of plans and library, for the last 14 days it was open. Pictures and videos are not in them.</p>'+(copyDaysKept.length?'<div class="row"><label>Day<select id="copy-day">'+cloudOptions(copyDaysKept.map(d=>[d,keyText(d,{dateStyle:'long'})]),'')+'</select></label>'+button('copy-restore','','Go back to this day')+'</div>':'<small>The first copy is made after you add something.</small>');
async function loadCopies(){try{copyDaysKept=(await (await fetch(brandUrl('/api/copies'))).json()).days||[]}catch{copyDaysKept=[]}const box=$('copy-card');if(box)box.innerHTML=copyCard()}
async function restoreCopy(b){
 if(!b.dataset.confirm){b.dataset.confirm='1';b.textContent='Confirm: replace all current data';return}
 try{
  const r=await fetch('/api/restore',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({copy:$('copy-day').value})});
  if(!r.ok)throw Error((await r.json().catch(()=>({}))).error||'The copy could not be restored.');
  draft=null;await studioRequest();notify('Restored. Automatic posting was switched off; turn it on again when you have checked your plans.');
 }catch(err){notify(err.message)}
}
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
 const open=p.status!=='posted';
 const rows=p.targets.map(t=>targetBlock(p,t)+(t.posted?'':'<label>New time for '+esc(accountName(t.account))+'<input type="datetime-local" data-new-time="'+esc(t.account)+'" required value="'+esc(zoneInput(t.at??p.at))+'"></label>')).join('');
 $('dialog-content').innerHTML='<form id="reschedule-form" class="stack"><h2 id="dialog-title">'+(open?'Reschedule':'Posted plan')+'</h2><p>'+statusTag({plan:p,posted:!open,attention:entries().some(e=>e.plan.id===p.id&&e.attention)})+'</p>'+(p.note?'<p><strong>Changes requested:</strong> '+esc(p.note)+'</p>':'')+rows+(open?'<small>Times are '+esc(userZone())+', at least 15 minutes ahead.'+(p.approval?' The plan returns to review.':'')+'</small>':'')+'<p id="dialog-error" role="alert"></p><div class="row between"><button type="button" data-dialog-close>Close</button>'+(open?'<button type="submit" class="primary">Save new time</button>':'')+'</div><div class="row">'+(open?button('edit-plan',p.id,'Edit in composer'):'')+button('view-plan',p.id,'Open in approvals','flat')+'</div></form>';
 $('workspace-dialog').showModal();
}
// A small dialog with one field, used for the post link and the change note.
function openAsk(kind,title,field,extra){
 dialogContext={kind,...extra};
 $('dialog-content').innerHTML='<form id="'+kind+'-form" class="stack"><h2 id="dialog-title">'+title+'</h2>'+field+'<p id="dialog-error" role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Save</button></div></form>';
 if(!$('workspace-dialog').open)$('workspace-dialog').showModal();$('ask-value').focus();
}

const signature=p=>JSON.stringify({...p,stale:undefined});
function editPlan(p){
 if(!p||['cancelled','posted'].includes(p.status))return notify('This plan is no longer available.');
 // Accounts already posted stay as they are.
 const left=p.targets.filter(t=>!t.posted),shared=left[0]?.reference||'';
 draft={editing:p.id,signature:signature(p),mode:p.mode,targets:left.map(t=>t.account),shared,individual:Object.fromEntries(left.map(t=>[t.account,t.reference])),when:p.when,time:zoneInput(p.at),times:Object.fromEntries(left.filter(t=>t.at&&t.at!==p.at).map(t=>[t.account,zoneInput(t.at)])),approval:p.approval};
 step=0;
 if(left.some(t=>!acct(t.account)?.enabled))notify('Disabled accounts are left out if you save this plan.');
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
function planError(at){return !Number.isSafeInteger(at)?'Choose a date and time.':at<Date.now()+900000?'Choose times at least 15 minutes from now ('+userZone()+').':''}
savePlan=async()=>{
 if(!draft?.targets.length)return notify('Choose at least one account.');
 const d=draft,current=d.editing&&state.plans.find(p=>p.id===d.editing);
 if(d.editing&&(!current||signature(current)!==d.signature))return notify('This plan changed elsewhere. Start over and open it again.');
 const at=d.when==='later'?fromInput(d.time):null;
 const targets=d.targets.map(account=>{const reference=d.mode==='shared'?d.shared:d.individual[account],own=d.when==='later'&&d.times?.[account]?fromInput(d.times[account]):null;return {account,reference,revision:state.library.find(r=>r.id===reference)?.revision,...(own!==null&&own!==at&&{at:own})}});
 if(targets.some(t=>!cloudReferenceFits(state.library.find(r=>r.id===t.reference),acct(t.account))))return notify('Choose references ready for planning and intended for each selected platform.');
 const bad=d.when==='later'&&targets.map(t=>planError(t.at??at)).find(Boolean);if(bad)return notify(bad);
 let op={type:d.editing?'update-plan':'plan',...(d.editing&&{id:d.editing}),mode:d.mode,targets,at,when:d.when,approval:d.approval};
 if(!d.editing&&d.when==='later'&&d.repeat){
  const count=d.count||4;
  if(!Number.isInteger(count)||count<2||count>12)return notify('Repeat between 2 and 12 times.');
  const move=(ms,n)=>instantOf(laterWall(zoneInput(ms),d.repeat,n),userZone()),first=op;
  op={type:'batch',ops:Array.from({length:count},(_,n)=>n?{...first,at:move(at,n),targets:targets.map(t=>({...t,...(t.at!==undefined&&{at:move(t.at,n)})}))}:first)};
 }
 if(await studioRequest(op)){
  if(at)calDate=dayKey(at);
  draft=null;goto(d.when==='draft'?'Overview':d.approval?'Approvals':'Calendar');notify('Plan saved.');
 }
};

// Keep typed times in the draft without re-rendering under the cursor.
for(const type of ['input','change'])document.addEventListener(type,e=>{
 const t=e.target;if(!draft||(t.id!=='time'&&!t.dataset?.at))return;
 e.stopImmediatePropagation();
 if(t.id==='time')draft.time=t.value;else(draft.times??={})[t.dataset.at]=t.value;
 keepComposer();
},true);
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||b.disabled)return;
 const {act,id}=b.dataset,plan=()=>state.plans.find(p=>p.id===id),close=()=>{if($('workspace-dialog').open)$('workspace-dialog').close()};
 const actions={
  'cal-view':()=>{calView=id;render()},
  'cal-move':()=>{moveCalendar(Number(id));render()},
  'cal-day':()=>{calDate=id;calView='day';render();$('cal-view-day')?.focus()},
  'cal-open':()=>{calDate=id;calView='day';goto('Calendar')},
  'copy-restore':()=>restoreCopy(b),
  'cal-entry':()=>openEntryDialog(plan()),
  'go-calendar':()=>{calView=id;calDate=dayKey(Date.now());goto('Calendar')},
  'go-approvals':()=>{apprTab='review';goto('Approvals')},
  'appr-tab':()=>{apprTab=id;render();$('appr-'+id)?.focus()},
  'edit-plan':()=>{close();editPlan(plan())},
  'view-plan':()=>{close();showPlan(id)},
  'rename-account':()=>openAccount(acct(id),'rename'),
  'group-account':()=>openAccount(acct(id),'group'),
  'sign-out':()=>{try{localStorage.removeItem(composerKey())}catch{}studioCloudSignOut(cloudConfig)},
  'mark-posted':()=>openAsk('posted','Mark as posted','<p class="muted">'+esc(accountName(b.dataset.account))+'</p><label>Link to the post (optional)<input type="url" id="ask-value" maxlength="500" placeholder="https://"></label>',{id,account:b.dataset.account}),
  'changes':()=>openAsk('changes','Request changes','<label>What should change? (optional)<textarea id="ask-value" rows="4" maxlength="500"></textarea></label>',{id}),
  'download-backup':downloadBackup
 };
 if(!Object.hasOwn(actions,act))return;
 e.preventDefault();e.stopImmediatePropagation();actions[act]();
},true);
async function downloadBackup(){
 try{
  const r=await fetch(brandUrl('/api/backup'));if(!r.ok)throw Error();
  const link=document.createElement('a');link.href=URL.createObjectURL(await r.blob());link.download='content-os-backup-'+dayKey(Date.now())+'.json';link.click();URL.revokeObjectURL(link.href);
 }catch{notify('The backup could not be downloaded.')}
}
// Replacing everything needs a second press.
document.addEventListener('submit',async e=>{
 if(e.target.id!=='restore-form')return;
 e.preventDefault();e.stopImmediatePropagation();
 const submit=e.target.querySelector('button'),chosen=$('restore-file').files[0];
 if(!chosen||studioBusy)return;
 if(!submit.dataset.confirm){submit.dataset.confirm='1';submit.textContent='Confirm: replace all current data';return}
 try{
  const r=await fetch('/api/restore',{method:'POST',headers:{'content-type':'application/json'},body:await chosen.text()});
  if(!r.ok)throw Error((await r.json().catch(()=>({}))).error||'The backup could not be restored.');
  draft=null;await studioRequest();notify('Backup restored.');
 }catch(err){notify(err.message)}
},true);
document.addEventListener('submit',async e=>{
 const form=e.target.id;if(!['account-form','reschedule-form','posted-form','changes-form'].includes(form))return;
 e.preventDefault();e.stopImmediatePropagation();
 const c=dialogContext,error=text=>{const el=$('dialog-error');if(el)el.textContent=text};
 let op,first;
 if(form==='posted-form'){
  const url=$('ask-value').value.trim();op={type:'posted',id:c.id,account:c.account,...(url&&{url})};
 }else if(form==='changes-form'){
  op={type:'changes',id:c.id,note:$('ask-value').value};
 }else if(form==='account-form'){
  const value=$('account-value').value.trim();
  op=c.field==='rename'?{type:'rename-account',id:c.id,label:value}:{type:'group-account',id:c.id,group:value};
 }else{
  const p=state.plans.find(x=>x.id===c.id);if(!p)return error('This plan is no longer available.');
  const inputs=Array.from(document.querySelectorAll('[data-new-time]')),left=p.targets.filter(t=>!t.posted);
  // Unchanged times save nothing, unless the plan needs a fresh review.
  if(!p.stale&&inputs.every(el=>el.value===zoneInput(left.find(t=>t.account===el.dataset.newTime)?.at??p.at))){$('workspace-dialog').close();return notify('No changes to save.')}
  // An untouched field keeps its instant, which its text cannot express when clocks go back.
  const was=id=>left.find(t=>t.account===id)?.at??p.at;
  const times=Object.fromEntries(inputs.map(el=>{const id=el.dataset.newTime;return [id,el.value===zoneInput(was(id))?was(id):fromInput(el.value)]}));
  const bad=Object.values(times).map(planError).find(Boolean);if(bad)return error(bad);
  first=times[left[0].account];
  // The current revision goes along, so a plan whose content changed can return to review.
  op={type:'update-plan',id:p.id,mode:p.mode,targets:left.map(t=>({account:t.account,reference:t.reference,revision:state.library.find(r=>r.id===t.reference)?.revision,...(times[t.account]!==first&&{at:times[t.account]})})),at:first,when:'later',approval:p.approval};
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
// The text of the post a "plan|account" choice points at.
function storedText(value){
 const [plan,account]=value.split('|'),target=state.plans.find(p=>p.id===plan)?.targets.find(t=>t.account===account);
 return textFor(state.library.find(r=>r.id===target?.reference),acct(account)?.platform);
}
document.addEventListener('change',e=>{if(e.target.id==='publisher-target')$('publisher-text').value=storedText(e.target.value)});
function publisherCard(){
 const title='<h2>Publishing and alerts</h2>';
 if(!publisherInfo)return title+'<p class="muted">Loading…</p>';
 if(publisherInfo.error)return title+'<p class="muted">Publishing settings are unavailable right now.</p>';
 const p=publisherInfo.publishing,a=publisherInfo.alerts;
 const remove=p.hasKey?'<button type="button" class="flat" data-act="publisher-remove-key">Remove saved key</button>':'';
 let html=title;
 if(!p.enabled)html+='<p class="muted">Direct publishing is not switched on here.</p>'+remove;
 else{
  html+=(p.dryRun?'<p class="tag warn">Dry run: nothing is submitted to Postiz.</p>':'')+
   '<form id="publisher-key-form" class="stack"><label>Postiz API key'+(p.hasKey?' (saved; enter a new one to replace it)':'')+'<input type="password" id="publisher-key" autocomplete="off" minlength="8" maxlength="500" required></label><div class="row"><button type="submit">Save key</button>'+remove+'</div></form>';
  if(p.hasKey){
   html+='<h3>Channels</h3><button type="button" data-act="publisher-channels">Load Postiz channels</button>'+state.accounts.map(x=>{
    const chosen=p.channels[x.id]||'',list=publisherChannels;
    return '<label>'+esc(x.platform+' · '+x.label)+(list?'<select data-map="'+esc(x.id)+'">'+cloudOptions([['','Not mapped'],...list.map(c=>[c.id,c.name+' ('+c.platform+')'+(c.disabled?' · disabled':'')])],chosen)+'</select>':'<small>'+(chosen?'Mapped':'Not mapped')+'</small>')+'</label>';
   }).join('');
   const ready=state.plans.filter(x=>x.status==='approved'&&!x.stale).flatMap(x=>x.targets.filter(t=>!t.posted&&p.channels[t.account]).map(t=>[x.id+'|'+t.account,accountName(t.account)+' — '+(state.library.find(r=>r.id===t.reference)?.label||'Removed reference')+' — '+fmt(t.at??x.at)]));
   html+='<h3>Send an approved post</h3>'+(ready.length?'<form id="publisher-send-form" class="stack"><label>Approved post<select id="publisher-target">'+cloudOptions(ready,'')+'</select></label><label>Post text (changes here are sent, not saved)<textarea id="publisher-text" rows="4" maxlength="10000" required>'+esc(storedText(ready[0][0]))+'</textarea></label><button type="submit" class="primary">'+(p.dryRun?'Check (dry run)':'Send to Postiz')+'</button><p id="publisher-result" role="status"></p></form>':'<p class="muted">No approved posts with a mapped channel.</p>');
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
window.startCloudStudio=async()=>{
 publisherInfo=publisherChannels=null;
 // Read before loading, because the first render rewrites the stored draft.
 try{const saved=JSON.parse(localStorage.getItem(composerKey()));if(Array.isArray(saved?.draft?.targets)&&saved.draft.individual&&(!draft||(!draft.targets.length&&!draft.shared))){draft=saved.draft;step=[0,1,2].includes(saved.step)?saved.step:0}}catch{}
 const result=await startStudio();if(result)goto(routeFromHash(window.location.hash),{history:false});return result};
