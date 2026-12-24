// Loaded after studio-cloud-brands.js: posting from this computer to accounts the user has connected.
const postPlatforms=['LinkedIn','Facebook','Instagram','YouTube','Bluesky','Mastodon','Telegram','Discord'];
const postFields={
 LinkedIn:[['clientId','Client ID','text',''],['clientSecret','Client secret','password','']],
 Facebook:[['clientId','App ID','text',''],['clientSecret','App secret','password',''],['pageName','Page name (only if you manage several)','text','']],
 Instagram:[['clientId','App ID','text',''],['clientSecret','App secret','password',''],['pageName','Linked Facebook Page (only if you manage several)','text','']],
 YouTube:[['clientId','Client ID','text','….apps.googleusercontent.com'],['clientSecret','Client secret','password','']],
 Bluesky:[['handle','Handle','text','name.bsky.social'],['appPassword','App password','password','xxxx-xxxx-xxxx-xxxx']],
 Mastodon:[['instance','Your server','text','mastodon.social'],['token','Access token','password','']],
 Telegram:[['botToken','Bot token','password',''],['chat','Channel','text','@channelname']],
 Discord:[['webhook','Webhook address','password','https://discord.com/api/webhooks/…']]
};
const signInNames={LinkedIn:'LinkedIn',Facebook:'Facebook',Instagram:'Facebook',YouTube:'Google'};
const callback=platform=>'http://localhost:'+(window.location?.port||4600)+'/oauth/'+platform;
const postHelp={
 LinkedIn:'Once only: at linkedin.com/developers create an app. Under Products add "Share on LinkedIn" and "Sign In with LinkedIn using OpenID Connect". Under Auth add this redirect URL, then copy the Client ID and secret here: '+callback('linkedin')+'. This posts to your own profile, not a company page. LinkedIn sign-in lasts about 60 days.',
 Facebook:'Once only: at developers.facebook.com create an app for managing a Page and add Facebook Login. Keep it in development mode and you, as its admin, can use it without review. If it asks for a redirect address, enter '+callback('facebook')+'. Posts to a Facebook Page, not a personal profile. Meta may show posts from a development-mode app only to people on the app.',
 Instagram:'Needs an Instagram Business or Creator account linked to a Facebook Page. Once only: at developers.facebook.com create a Meta app with Facebook Login (the same app serves Facebook). If it asks for a redirect address, enter '+callback('instagram')+'. Pictures pass through your Page as unpublished photos so Instagram can fetch them.',
 YouTube:'Once only: at console.cloud.google.com create a project, enable "YouTube Data API v3", set up the consent screen and publish it (in Testing, sign-in ends after 7 days), then create an OAuth client of type "Desktop app". Google warns that the app is unverified: that is your own app. Videos are uploaded as public, not made for kids; Google may hold uploads from an unreviewed project as private.',
 Bluesky:'In Bluesky: Settings, Privacy and security, App passwords. Never your account password.',
 Mastodon:'On your server: Preferences, Development, New application, with write:statuses and write:media.',
 Telegram:'Create a bot with @BotFather and add it to your channel as an administrator that can post.',
 Discord:'In Discord: channel settings, Integrations, Webhooks, New webhook, Copy webhook URL.'
};
let postInfo={connections:{},log:{}};
async function postingRequest(body){
 const r=await fetch('/api/posting',body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed.');
 postInfo={connections:data.connections,log:data.log};return data;
}
const postEntry=(plan,account)=>postInfo.log[plan+'|'+account];
const postStatus={sending:'Sending…',sent:'Sent by the app',failed:'Not posted',uncertain:'May have been posted'};
const postTag=e=>e?'<span class="tag '+(e.status==='sent'?'good':'warn')+'">'+postStatus[e.status]+'</span>':'';
// Shown beside the manual buttons wherever a post is waiting.
postNowButton=(p,t)=>{
 if(!postInfo.connections[t.account]||p.stale)return '';
 const e=postEntry(p.id,t.account);
 if(e?.status==='sent'||e?.status==='sending')return postTag(e);
 return postTag(e)+button('post-now',p.id,e?.status==='uncertain'?'Post again':'Post now','','data-account="'+esc(t.account)+'"')+(e?.detail?'<small>'+esc(e.detail)+'</small>':'');
};
function openPost(planId,accountId){
 const p=state.plans.find(x=>x.id===planId),t=p?.targets.find(x=>x.account===accountId),c=postInfo.connections[accountId];
 if(!t||!c)return notify('This post is no longer waiting.');
 const r=state.library.find(x=>x.id===t.reference),text=textFor(r,c.platform),link=r?.link&&!text.includes(r.link)?r.link:'',e=postEntry(planId,accountId),at=t.at??p.at,unsure=e?.status==='uncertain';
 if(!text.trim()&&!link&&!r?.media?.length)return openDialog(closeHead('Nothing to post yet')+'<p>This content has no text, link or file. Add one in the Library, approve the plan again, then post.</p>','post');
 openDialog(closeHead('Post now?')+'<p>To <strong>'+esc(accountName(accountId))+'</strong> ('+esc(c.name)+'). This publishes at once'+(at>Date.now()+60000?', before the planned time of '+esc(fmt(at)):'')+'. It cannot be undone from this app.</p>'+
  '<div class="post-preview"><div class="post-text">'+esc([text,link].filter(Boolean).join('\n\n'))+'</div>'+mediaStrip(r?.media,{download:false})+'</div>'+
  (r?.comment?'<p class="muted">The first comment is not posted. Add it there yourself.</p>':'')+
  (unsure?'<p><strong>The last attempt may have gone through. Check '+esc(c.platform)+' first, or you may post it twice.</strong></p>':'')+
  '<p id="dialog-error" role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="button" class="primary" data-act="post-send" data-id="'+esc(planId)+'" data-account="'+esc(accountId)+'"'+(unsure?' data-again="1"':'')+'>'+(unsure?'I checked: post again':'Post now')+'</button></div>','post');
}
async function sendPost(b){
 const label=b.textContent;b.disabled=true;b.textContent='Posting…';
 try{
  const {result}=await postingRequest({action:'send',confirm:true,plan:b.dataset.id,account:b.dataset.account,again:Boolean(b.dataset.again),version:studioVersion});
  $('workspace-dialog').close();await studioRequest();
  notify(result.status==='sent'?'Posted.':result.detail);
 }catch(err){
  const box=$('dialog-error');if(box)box.textContent=err.message;else notify(err.message);
  await postingRequest().catch(()=>{});b.textContent=label;b.disabled=false;
 }
}
const connectForm=a=>'<form class="stack" data-post-form="'+esc(a.id)+'"><small>'+postHelp[a.platform]+'</small>'+
 postFields[a.platform].map(([key,label,type,hint])=>'<label>'+label+'<input name="'+key+'" type="'+type+'" '+(key==='pageName'?'':'required ')+'autocomplete="off" spellcheck="false" maxlength="300" placeholder="'+esc(hint)+'"></label>').join('')+
 '<p role="alert"></p><div class="row"><button type="submit" class="primary">Connect</button></div></form>';
function postingCard(){
 const title='<h2>Direct posting</h2>';
 if(!window.cosLocal)return title+'<p class="muted">Available only in the app running on your own computer.</p>';
 const mine=state.accounts.filter(a=>postPlatforms.includes(a.platform));
 const intro='<p class="muted">LinkedIn profiles, Facebook Pages, Instagram, YouTube, Bluesky, Mastodon, Telegram channels and Discord can be posted to from here. Sign-in details stay in a file on this computer and are not in backups. Other platforms are posted by hand.</p>';
 if(!mine.length)return title+intro+empty('Add a LinkedIn, Facebook, Instagram, YouTube, Bluesky, Mastodon, Telegram or Discord account above to connect it.');
 const rows=mine.map(a=>{
  const c=postInfo.connections[a.id],name=a.platform+' · '+a.label;
  if(c)return '<div class="stack post-account"><div class="row between"><span><strong>'+esc(name)+'</strong><br><small>Connected: '+esc(c.name)+'</small></span><button type="button" class="flat" data-act="post-disconnect" data-account="'+esc(a.id)+'" aria-label="Disconnect '+esc(name)+'">Disconnect</button></div>'+
   '<label class="choice"><input type="checkbox" data-auto="'+esc(a.id)+'" '+(c.auto?'checked':'')+'>Post approved plans automatically</label></div>';
  return '<details class="post-account"><summary>Connect '+esc(name)+'</summary>'+connectForm(a)+'</details>';
 }).join('');
 const recent=Object.values(postInfo.log).sort((x,y)=>y.at-x.at).slice(0,8).map(e=>'<li><span>'+esc(accountName(e.account))+' <small>'+esc(fmt(e.at))+(e.detail?' · '+esc(e.detail):'')+'</small></span><span class="row">'+postTag(e)+safeLink(e.url,'View post')+'</span></li>').join('');
 return title+intro+rows+'<small>Automatic posting works only while the app is running. It skips anything due before you switched it on or more than an hour ago, and never retries by itself when the result is unclear.</small>'+(recent?'<h3>Recently sent</h3><ul class="targets">'+recent+'</ul>':'');
}
const drawPosting=()=>{const card=$('posting-card');if(card)card.innerHTML=postingCard()};
const settingsBeforePosting=settings;
settings=()=>settingsBeforePosting()+'<section class="card stack" id="posting-card" style="margin-top:16px">'+postingCard()+'</section>';
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b||b.disabled||!['post-connect','post-now','post-send','post-disconnect'].includes(b.dataset.act))return;
 e.preventDefault();e.stopImmediatePropagation();
 if(b.dataset.act==='post-connect'){const a=acct(b.dataset.account);return openDialog(closeHead('Connect '+esc(a.platform+' · '+a.label))+connectForm(a)+(signInNames[a.platform]?'<div class="row"><button type="button" data-act="postiz-connect" data-account="'+esc(a.id)+'">No developer app? Connect through Postiz</button></div>':''),'connect')}
 if(b.dataset.act==='post-now')return openPost(b.dataset.id,b.dataset.account);
 if(b.dataset.act==='post-send')return sendPost(b);
 if(!b.dataset.confirm){b.dataset.confirm='1';b.textContent='Confirm: forget sign-in';return}
 try{await postingRequest({action:'disconnect',account:b.dataset.account});await studioRequest();notify('Disconnected. The saved sign-in was deleted.')}catch(err){notify(err.message)}
},true);
document.addEventListener('change',async e=>{
 const id=e.target.dataset?.auto;if(!id)return;
 e.stopImmediatePropagation();
 try{await postingRequest({action:'auto',account:id,on:e.target.checked});notify(e.target.checked?'Approved plans for this account will be posted at their time.':'Automatic posting is off.')}catch(err){notify(err.message)}
 drawPosting();
},true);
document.addEventListener('submit',async e=>{
 const id=e.target.dataset?.postForm;if(!id)return;
 e.preventDefault();e.stopImmediatePropagation();
 const form=e.target;
 if(signInNames[acct(id)?.platform])return signIn(form,id);
 try{await postingRequest({action:'connect',account:id,fields:Object.fromEntries(new FormData(form))});form.reset();if(form.closest('#workspace-dialog'))$('workspace-dialog').close();await studioRequest();render();notify('Connected. Nothing is posted until you choose to.')}
 catch(err){form.querySelector('[role=alert]').textContent=err.message}
},true);
// These sign in on their own page, in the browser. This waits for the app to hear back.
async function signIn(form,id){
 const box=form.querySelector('[role=alert]'),name=signInNames[acct(id).platform];
 let authorize;
 try{({authorize}=await postingRequest({action:'oauth-start',account:id,fields:Object.fromEntries(new FormData(form))}))}catch(err){box.textContent=err.message;return}
 form.innerHTML='<p>Sign in and press Allow. This window closes when '+name+' answers.</p><div class="row"><a class="signin" target="_blank" rel="noopener" href="'+esc(authorize)+'">Open '+name+' sign-in</a></div><p role="status">Waiting for '+name+'…</p>';
 for(let tries=0;tries<300&&form.isConnected&&(!form.closest('#workspace-dialog')||$('workspace-dialog').open);tries++){
  await new Promise(done=>setTimeout(done,2000));
  await postingRequest().catch(()=>{});
  const c=postInfo.connections[id];
  if(c&&!c.expired){
   if(form.closest('#workspace-dialog'))$('workspace-dialog').close();
   await studioRequest();render();return notify('Connected. Nothing is posted until you choose to.');
  }
 }
}
// The app may have posted something by itself: pick that up without disturbing anything being typed.
async function watchPosting(){
 if(!window.cosLocal||!studioReady||!Object.values(postInfo.connections).some(c=>c.auto))return;
 const before=JSON.stringify(postInfo.log),had=postInfo.log;
 await postingRequest().catch(()=>{});
 for(const [key,e] of Object.entries(postInfo.log)){
  if(e.status==='sending'||(had[key]?.status===e.status&&had[key].at===e.at))continue;
  const title={sent:'Posted',failed:'Not posted',uncertain:'Check this post'}[e.status],p=state.plans.find(x=>x.id===key.split('|')[0]),name=postName({account:e.account,reference:p?.targets.find(t=>t.account===e.account)?.reference});
  if(reminderState()==='on')announce(title,name+(e.detail?'. '+e.detail:''),'posted-'+key);else notify(title+': '+name);
 }
 if(before!==JSON.stringify(postInfo.log)&&!studioBusy&&!$('workspace-dialog').open&&['Overview','Calendar','Approvals'].includes(page))await studioRequest();
}
setInterval(watchPosting,30000);
// Settings is long, so its sections are one press away.
const sections=[['posting-card','Direct posting'],['reminder-card','Reminders'],['slot-card','Posting times'],['media-card','Media'],['look-card','Appearance']];
const settingsBeforeJumps=settings;
settings=()=>(window.cosLocal?'<div class="row jump" role="group" aria-label="Settings sections">'+sections.map(([id,name])=>'<button type="button" data-jump="'+id+'">'+name+'</button>').join('')+'</div>':'')+settingsBeforeJumps();
document.addEventListener('click',e=>{
 const id=e.target.closest('button')?.dataset.jump;if(!id)return;
 e.preventDefault();e.stopImmediatePropagation();
 const card=$(id);if(card){card.tabIndex=-1;card.focus({preventScroll:true});card.scrollIntoView({block:'start'})}
},true);
// The same sign-in form, opened from the account itself.
connectionNote=a=>{
 if(!window.cosLocal)return 'Not connected';
 if(postInfo.connections[a.id])return postInfo.connections[a.id].expired?'Sign-in expired':'Connected for posting';
 return postPlatforms.includes(a.platform)?'Not connected':'Posted by hand: the app cannot sign in to '+esc(a.platform)+' yet';
};
connectionButton=a=>window.cosLocal&&postPlatforms.includes(a.platform)&&(!postInfo.connections[a.id]||postInfo.connections[a.id].expired)?button('post-connect','',postInfo.connections[a.id]?'Connect again':'Connect','primary','data-account="'+esc(a.id)+'" aria-label="Connect '+esc(a.label)+'"'):'';
const studioBeforePosting=window.startCloudStudio;
window.startCloudStudio=async()=>{
 const result=await studioBeforePosting();
 if(window.cosLocal){loadCopies();await postingRequest().catch(()=>notify('Posting settings could not be loaded.'));if(result)render()}
 return result;
};
