// Loaded last: reminders while the page is open, and a calendar file for when it is not.
const remindedKey='cos-reminded',remindersOffKey='cos-reminders-off',baseTitle=document.title;
const kept={get:k=>{try{return localStorage.getItem(k)}catch{return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch{}}};
const reminderLead=()=>state.prefs.reminderLead||0;
const reminderState=()=>typeof Notification!=='function'?'unsupported':Notification.permission==='denied'?'blocked':Notification.permission==='granted'&&kept.get(remindersOffKey)!=='1'?'on':'off';
let remindedNow=[],lastDue=null;
const reminded=()=>{try{const list=JSON.parse(kept.get(remindedKey));return Array.isArray(list)?[...list,...remindedNow]:remindedNow}catch{return remindedNow}};
const postName=x=>accountName(x.account)+' — '+(state.library.find(r=>r.id===x.reference)?.label||'Removed reference');
function announce(title,body,tag){
 // Some phone browsers allow permission but cannot show a notification from a page.
 try{const n=new Notification(title,{body,tag});n.onclick=()=>{window.focus();goto('Overview');n.close()}}catch{notify(title+': '+body)}
}
function checkReminders(){
 if(!studioReady)return;
 const now=Date.now(),due=pendingPosts(state).filter(x=>x.at<=now).length;
 document.title=(due?'('+due+') ':'')+baseTitle;
 const changed=lastDue!==null&&due!==lastDue;lastDue=due;
 // The dashboard has nothing to type into, so it can be redrawn when a post falls due.
 if(changed&&page==='Overview'&&!$('workspace-dialog').open&&!studioBusy)render();
 if(reminderState()!=='on')return;
 const seen=reminded(),fresh=dueReminders(state,seen,now,reminderLead());
 if(!fresh.length)return;
 // Recorded first, so neither the next check nor another open tab repeats it.
 remindedNow=fresh.map(x=>x.key);kept.set(remindedKey,JSON.stringify([...new Set([...seen,...remindedNow])].slice(-1000)));
 if(fresh.length>3)announce(fresh.length+' posts to publish','Open the dashboard to see them.','content-os-many');
 else for(const x of fresh)announce(x.at>now?'Post due at '+clock(x.at):'Post is due',postName(x),x.key);
}
const renderBeforeReminders=render;
render=()=>{renderBeforeReminders();checkReminders()};
setInterval(checkReminders,30000);
document.addEventListener('visibilitychange',checkReminders);

const reminderNotes={unsupported:'This browser cannot show desktop notifications.',blocked:'Notifications are blocked for this page. Allow them in the browser\'s site settings.',off:'Desktop notifications are off.',on:'Desktop notifications are on.'};
function reminderCard(){
 const s=reminderState(),leads=[[0,'When the post is due'],[5,'5 minutes before'],[10,'10 minutes before'],[15,'15 minutes before'],[30,'30 minutes before'],[60,'1 hour before'],[1440,'1 day before']];
 return '<h2>Reminders</h2><p>'+reminderNotes[s]+'</p>'+(s==='on'?'<div class="row"><button type="button" data-act="reminders-off">Turn off</button></div>':s==='off'?'<div class="row"><button type="button" class="primary" data-act="reminders-on">Turn on desktop notifications</button></div>':'')+
  '<label>Remind me<select id="pref-reminder">'+cloudOptions(leads.map(([v,n])=>[String(v),n]),String(reminderLead()))+'</select></label><small>'+(window.cosDesktop?'Notifications work while Content OS is running, even with its window closed.':'Notifications work only while this page is open. The tab title shows how many posts are due.')+'</small>'+
  '<h3>Phone or desktop calendar</h3><p class="muted">For reminders with the app closed, download the calendar file and import it. It is a copy of what is scheduled now: download it again after changes, and delete cancelled posts from your calendar yourself.</p><div class="row"><button type="button" data-act="calendar-file">Download calendar file (.ics)</button></div>';
}
const drawReminders=()=>{const card=$('reminder-card');if(card)card.innerHTML=reminderCard()};
const settingsBeforeReminders=settings;
settings=()=>settingsBeforeReminders()+'<section class="card stack" id="reminder-card" style="margin-top:16px">'+reminderCard()+'</section>';
function downloadCalendar(){
 const posts=pendingPosts(state);
 if(!posts.length)return notify('No approved or planned posts to put in a calendar.');
 const events=posts.map(x=>({uid:x.uid,at:x.at,title:'Post: '+postName(x),text:textFor(state.library.find(r=>r.id===x.reference),acct(x.account)?.platform)}));
 const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([calendarFile(events,reminderLead(),Date.now())],{type:'text/calendar'}));
 link.download='content-os-posts.ics';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
 notify(events.length+(events.length===1?' post':' posts')+' saved to the calendar file.');
}
document.addEventListener('click',async e=>{
 const act=e.target.closest('button')?.dataset.act;
 if(!['reminders-on','reminders-off','calendar-file'].includes(act))return;
 e.preventDefault();e.stopImmediatePropagation();
 if(act==='calendar-file')return downloadCalendar();
 kept.set(remindersOffKey,act==='reminders-off'?'1':'0');
 if(act==='reminders-on'&&await Notification.requestPermission()!=='granted')notify('Notifications were not allowed.');
 drawReminders();checkReminders();
},true);
document.addEventListener('change',async e=>{
 if(e.target.id!=='pref-reminder')return;
 e.stopImmediatePropagation();
 if(!await studioRequest({type:'preference',key:'reminderLead',value:Number(e.target.value)}))render();
},true);
