// Loaded after studio-cloud-brands.js: posting from this computer to accounts the user has connected.
const postPlatforms=['LinkedIn','Facebook','Instagram','YouTube','Bluesky','Mastodon','Telegram','Discord'];
const metaKeys=[['clientId','App ID','text',''],['clientSecret','App secret','password','']];
const postFields={
 LinkedIn:[['clientId','Client ID','text',''],['clientSecret','Client secret','password','']],
 Facebook:metaKeys,Instagram:metaKeys,
 YouTube:[['clientId','Client ID','text','….apps.googleusercontent.com'],['clientSecret','Client secret','password','']],
 Bluesky:[['handle','Handle','text','name.bsky.social'],['appPassword','App password','password','xxxx-xxxx-xxxx-xxxx']],
 Mastodon:[['instance','Your server','text','mastodon.social']],
 Telegram:[['botToken','Bot token','password',''],['chat','Channel','text','@channelname']],
 Discord:[['webhook','Webhook address','password','https://discord.com/api/webhooks/…']]
};
const signInNames={LinkedIn:'LinkedIn',Facebook:'Facebook',Instagram:'Facebook',YouTube:'Google',Mastodon:'Mastodon'};
// Through Buffer nobody makes an app or pastes a key: its own approved apps are used. X, Threads and TikTok can only be reached this way.
const quickNames={LinkedIn:'LinkedIn',Facebook:'Facebook',Instagram:'Instagram',YouTube:'YouTube',X:'X',Threads:'Threads',TikTok:'TikTok'};
const canConnect=platform=>postPlatforms.includes(platform)||Object.hasOwn(quickNames,platform);
// Keys are entered once for each of these, then every account and brand signs in with one press.
const appNames={LinkedIn:'linkedin',Facebook:'meta',Instagram:'meta',YouTube:'google'};
const go=(url,label)=>'<a target="_blank" rel="noopener" href="'+url+'">'+label+'</a>';
const callback=platform=>{const url='http://localhost:'+(window.location?.port||4600)+'/oauth/'+platform;return '<span class="copy-line"><code>'+url+'</code><button type="button" data-copy="'+url+'">Copy</button></span>'};
// One thing to do per step: what it is, how, and the page to do it on.
const metaSteps=(platform,uses,permissions)=>[
 ['Create a Meta app','When it asks for a use case, choose '+uses+'.','https://developers.facebook.com/apps/creation/','Open Meta'],
 ['Add the permissions','Under <b>Use cases</b>, open the one you chose and add: '+permissions+'.','https://developers.facebook.com/apps/','Open your apps'],
 ['Leave it in development mode','Nothing to publish. Only if Meta asks for a redirect address, use this one:'+callback(platform)],
 ['Copy the two keys','They are under <b>App settings, Basic</b>.','https://developers.facebook.com/apps/','Open your apps']];
const postSteps={
 LinkedIn:[['Create a LinkedIn app','Any name will do. It asks for a LinkedIn Page: choose yours, or the default Page it offers to individuals.','https://www.linkedin.com/developers/apps/new','Open LinkedIn'],
  ['Switch on two products','On the <b>Products</b> tab, request <b>Share on LinkedIn</b> and <b>Sign In with LinkedIn using OpenID Connect</b>.','https://www.linkedin.com/developers/apps','Open your apps'],
  ['Add the return address','On the <b>Auth</b> tab, add this as a redirect URL:'+callback('linkedin')],
  ['Copy the two keys','They are on the same <b>Auth</b> tab.']],
 Facebook:metaSteps('facebook','<b>Manage everything on your Page</b>','pages_show_list, pages_read_engagement, pages_manage_posts'),
 Instagram:metaSteps('instagram','<b>Manage messaging and content on Instagram</b> and <b>Manage everything on your Page</b>','instagram_basic, instagram_content_publish, pages_show_list, pages_read_engagement, pages_manage_posts'),
 YouTube:[['Switch on YouTube','Press <b>Enable</b>. Create a project if Google asks.','https://console.cloud.google.com/apis/library/youtube.googleapis.com','Open Google'],
  ['Set up the sign-in screen','Choose <b>External</b> users and fill in a name and your address.','https://console.cloud.google.com/auth/overview','Open sign-in screen'],
  ['Press Publish app','While it says Testing, your sign-in ends after 7 days.','https://console.cloud.google.com/auth/audience','Open audience'],
  ['Create a client','Choose the type <b>Desktop app</b>, then press <b>Download JSON</b>.','https://console.cloud.google.com/auth/clients/create','Create client'],
  ['Choose the file you downloaded','Its name starts with client_secret. Google sign-in opens by itself.']],
 Bluesky:[['Make an app password','Add one in Bluesky.','https://bsky.app/settings/app-passwords','Open App passwords'],['Paste it here','Never use your account password.']],
 Telegram:[['Make a bot','Send /newbot to @BotFather and copy the token it gives you.','https://t.me/BotFather','Open @BotFather'],['Let the bot post','Add it to your channel as an administrator that can post.'],['Paste the token','']],
 Discord:[['Make a webhook','In Discord, open the channel settings, then <b>Integrations</b>, <b>Webhooks</b>, <b>New webhook</b>.'],['Press Copy webhook URL','Paste it below.']]
};
const postNotes={
 LinkedIn:'Posts to your own profile, not a company page. LinkedIn asks you to sign in again after about 60 days.',
 Facebook:'Posts to a Facebook Page, not a personal profile. Meta may show posts from a development-mode app only to people on the app.',
 Instagram:'Needs a Business or Creator account linked to a Facebook Page. Pictures pass through that Page as unpublished photos so Instagram can fetch them.',
 YouTube:'Google may warn that it has not verified the app: press Advanced, then continue. Videos go up as public, not made for kids.',
 Mastodon:'Nothing to set up. You sign in on your own server and press Authorize.'
};
let postInfo={connections:{},log:{},apps:[],problems:{}};
async function postingRequest(body){
 const r=await fetch('/api/posting',body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed.');
 postInfo={connections:data.connections,log:data.log,apps:data.apps||[],problems:data.problems||{}};return data;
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
const bufferNotes={LinkedIn:'Posts to your profile or a company page.',Facebook:'Posts to a Facebook Page.',Instagram:'Needs a Business or Creator account.',YouTube:'Meant for Shorts. Videos go up as public, not made for kids.',TikTok:'Needs a TikTok business account.'};
const bufferAbout='Buffer is a separate service: posts, pictures and videos sent this way pass through it. Its free plan holds 3 accounts and asks for no card. A file can be up to 100 MB.';
const bufferOut=id=>'<button type="button" class="flat" data-act="post-forget" data-quick="1" data-account="'+esc(id)+'">Sign out of Buffer</button>';
function quickForm(a){
 const name=quickNames[a.platform],saved=postInfo.apps.includes('buffer');
 return '<form class="stack" data-quick-form="'+esc(a.id)+'"><p>'+(saved?'You are signed in to Buffer. Press the button; if '+name+' is not there yet, a page shows you how to add it.':'Press the button, sign in or make a free account on Buffer, add '+name+' there and press Allow.')+'</p>'+
  '<p role="alert"></p><div class="row"><button type="submit" class="primary">Connect '+name+'</button>'+(saved?bufferOut(a.id):'')+'</div><small>'+(bufferNotes[a.platform]?bufferNotes[a.platform]+' ':'')+bufferAbout+'</small></form>';
}
// The shortest way comes first; the other stays one press away.
function connectWays(a,ownFirst){
 const own=postFields[a.platform]?connectForm(a):'',quick=quickNames[a.platform]?quickForm(a):'';
 if(!own||!quick)return own||quick;
 const more=(title,html)=>'<details class="more"><summary>'+title+'</summary><div class="stack">'+html+'</div></details>';
 return ownFirst||postInfo.apps.includes(appNames[a.platform])?own+more('Another way: through Buffer',quick):quick+more('Another way: straight from this computer',own);
}
// Both ways side by side, before the list of accounts.
const ownWays=['LinkedIn','YouTube','Facebook','Instagram','Bluesky','Mastodon','Telegram','Discord'];
function setupCard(){
 const saved=postInfo.apps.includes('buffer'),through=Object.values(postInfo.connections).filter(c=>c.via).length;
 const row=p=>{
  const mine=state.accounts.filter(a=>a.platform===p&&postInfo.connections[a.id]&&!postInfo.connections[a.id].via&&!postInfo.connections[a.id].expired).length,ready=!appNames[p]||postInfo.apps.includes(appNames[p]);
  return '<li>'+icon(p)+'<span><strong>'+p+'</strong><small>'+(mine?mine+' connected':!appNames[p]?'No app needed':ready?'Ready: just sign in':'Guided setup, once')+'</small></span><button type="button" data-act="own-setup" data-id="'+p+'" aria-label="'+(mine?'Add another ':ready?'Connect ':'Set up ')+p+'">'+(mine?'Add':ready?'Connect':'Set up')+'</button></li>';
 };
 return '<div class="row between"><h2>Connect your accounts</h2>'+(through?'<span class="tag good">'+through+' through Buffer</span>':'')+'</div><div class="ways"><form class="way stack" data-quick-form="*"><h3>With Buffer <span class="tag good">Quickest</span></h3>'+
  '<p>'+(saved?'You are signed in. Added something new on Buffer? Bring it in here.':'Sign in once. Every account you have on Buffer is added here by itself.')+'</p>'+
  '<p role="alert"></p><div class="row"><button type="submit" class="primary">'+(saved?'Add new accounts':'Sign in with Buffer')+'</button>'+(saved?bufferOut(''):'')+'</div><small>LinkedIn, X, Instagram, Facebook, YouTube, Threads and TikTok. '+bufferAbout+'</small></form>'+
  '<div class="way stack"><h3>Straight from this computer</h3><p>Nobody in between, no monthly fee. The guide takes you through it one step at a time.</p><ul class="own-list">'+ownWays.map(row).join('')+'</ul></div></div>';
}
async function ownSetup(platform){
 const free=()=>state.accounts.find(a=>a.platform===platform&&!postInfo.connections[a.id]);
 if(!free()){
  const used=state.accounts.filter(a=>a.platform===platform).map(a=>a.label.toLowerCase());let label='My '+platform;
  for(let n=2;used.includes(label.toLowerCase());n++)label='My '+platform+' '+n;
  if(!await studioRequest({type:'account',platform,label}))return;
  render();
 }
 const a=free();if(a)openConnect(a.id,'','',true);
}
// Steps shown one at a time. Where someone stopped is kept while the app is open.
const guideAt={};
function guide(platform,end){
 const steps=postSteps[platform],last=steps.length-1,at=Math.min(guideAt[platform]||0,last);
 return '<div class="guide" data-guide="'+platform+'">'+'<div class="guide-bar" aria-hidden="true">'+steps.map((_,i)=>'<i'+(i<=at?' class="on"':'')+'></i>').join('')+'</div>'+
  steps.map(([title,how,url,label],i)=>'<section class="stack" data-step="'+i+'"'+(i===at?'':' hidden')+'><small>Step '+(i+1)+' of '+steps.length+'</small><h3 tabindex="-1">'+title+'</h3>'+(how?'<p>'+how+'</p>':'')+(url?'<div class="row"><a class="signin" target="_blank" rel="noopener" href="'+url+'">'+label+' ↗</a></div>':'')+
   (i===last?end:'')+'<div class="row between">'+(i?'<button type="button" class="flat" data-guide-to="'+(i-1)+'">Back</button>':'<span></span>')+(i<last?'<button type="button" '+(url?'':'class="primary" ')+'data-guide-to="'+(i+1)+'">Done, next</button>':'')+'</div></section>').join('')+'</div>';
}
function guideTo(box,step,focus=true){
 guideAt[box.dataset.guide]=step;
 for(const s of box.querySelectorAll('[data-step]'))s.hidden=Number(s.dataset.step)!==step;
 box.querySelectorAll('.guide-bar i').forEach((bar,i)=>bar.classList.toggle('on',i<=step));
 if(focus)box.querySelector('[data-step="'+step+'"] h3').focus();
}
document.addEventListener('click',e=>{const b=e.target.closest('button[data-guide-to]');if(b){e.preventDefault();e.stopImmediatePropagation();guideTo(b.closest('[data-guide]'),Number(b.dataset.guideTo))}},true);
function connectForm(a){
 const {platform}=a,name=signInNames[platform],app=appNames[platform],saved=postInfo.apps.includes(app),steps=postSteps[platform];
 const inputs=postFields[platform].map(([key,label,type,hint])=>'<label>'+label+'<input name="'+key+'" type="'+type+'" '+(saved||app==='google'?'':'required ')+'autocomplete="off" spellcheck="false" maxlength="300" placeholder="'+esc(hint)+'"></label>').join('');
 // Google's file fills in both boxes, so they are only for someone without it.
 const fields=app==='google'?'<label>File from Google<input type="file" data-key-file accept=".json,application/json"></label><details class="more"><summary>Type the keys instead</summary><div class="stack">'+inputs+'</div></details>':inputs;
 const note=postNotes[platform]?'<small>'+postNotes[platform]+'</small>':'',send='<p role="alert"></p><div class="row"><button type="submit" class="primary">'+(name?'Sign in with '+name:'Connect')+'</button></div>';
 const body=saved
  ?'<p>Everything is set up. Sign in with '+name+' and press Allow.</p>'+send+note+'<details class="more"><summary>Use other keys</summary><div class="stack">'+fields+'<div class="row"><button type="button" class="flat" data-act="post-forget" data-account="'+esc(a.id)+'">Forget saved keys</button></div></div></details>'
  :steps?guide(platform,fields+send+note)+(app?'<small>You do this once. After that, '+(app==='meta'?'every Facebook and Instagram':'every '+platform)+' account and brand is one press.</small>':''):fields+send+note;
 return '<form class="stack" data-post-form="'+esc(a.id)+'">'+body+'</form>';
}
function openConnect(id,message='',way='',ownFirst=false){
 const a=acct(id);if(!a)return;
 openDialog(closeHead('Connect '+esc(a.platform+' · '+a.label))+'<div class="stack">'+connectWays(a,ownFirst)+(postizSignIns[a.platform]?'<div class="row"><button type="button" class="flat" data-act="postiz-connect" data-account="'+esc(a.id)+'">Connect through Postiz instead</button></div>':'')+'</div>','connect');
 const box=$('dialog-content').querySelector((way||'form')+' [role=alert]');box.textContent=message;
 if(!message)return;
 box.closest('details')?.setAttribute('open','');
 const steps=box.closest('[data-guide]');if(steps)guideTo(steps,postSteps[a.platform].length-1,false);
}
function postingCard(){
 const title='<h2>Direct posting</h2>';
 if(!window.cosLocal)return title+'<p class="muted">Available only in the app running on your own computer.</p>';
 const mine=state.accounts.filter(a=>canConnect(a.platform));
 const intro='<p class="muted">LinkedIn profiles, Facebook Pages, Instagram, YouTube, X, Threads, TikTok, Bluesky, Mastodon, Telegram channels and Discord can be posted to from here. Sign-in details stay in a file on this computer and are not in backups. Other platforms are posted by hand.</p>';
 if(!mine.length)return title+intro+empty('Connect an account above.');
 const rows=mine.map(a=>{
  const c=postInfo.connections[a.id],name=a.platform+' · '+a.label;
  if(c)return '<div class="stack post-account"><div class="row between"><span><strong>'+esc(name)+'</strong><br><small>Connected: '+esc(c.name)+'</small></span>'+connectionButton(a)+'<button type="button" class="flat" data-act="post-disconnect" data-account="'+esc(a.id)+'" aria-label="Disconnect '+esc(name)+'">Disconnect</button></div>'+
   '<label class="choice"><input type="checkbox" data-auto="'+esc(a.id)+'" '+(c.auto?'checked':'')+'>Post approved plans automatically</label></div>';
  return '<div class="row between post-account"><strong>'+esc(name)+'</strong>'+(connectionButton(a)||'<small>'+connectionNote(a)+'</small>')+'</div>';
 }).join('');
 const recent=Object.values(postInfo.log).sort((x,y)=>y.at-x.at).slice(0,8).map(e=>'<li><span>'+esc(accountName(e.account))+' <small>'+esc(fmt(e.at))+(e.detail?' · '+esc(e.detail):'')+'</small></span><span class="row">'+postTag(e)+safeLink(e.url,'View post')+'</span></li>').join('');
 return title+intro+rows+'<small>Automatic posting works only while the app is running. It skips anything due before you switched it on or more than an hour ago, and never retries by itself when the result is unclear.</small>'+(recent?'<h3>Recently sent</h3><ul class="targets">'+recent+'</ul>':'');
}
const drawPosting=()=>{const card=$('posting-card');if(card)card.innerHTML=postingCard();const ways=$('setup-card');if(ways&&!ways.querySelector('.waiting'))ways.innerHTML=setupCard()};
const settingsBeforePosting=settings;
settings=()=>(window.cosLocal?'<section class="card stack" id="setup-card" style="margin-bottom:16px">'+setupCard()+'</section>':'')+settingsBeforePosting()+'<section class="card stack" id="posting-card" style="margin-top:16px">'+postingCard()+'</section>';
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b||b.disabled||!['post-connect','post-now','post-send','post-disconnect','post-forget','own-setup'].includes(b.dataset.act))return;
 e.preventDefault();e.stopImmediatePropagation();
 if(b.dataset.act==='post-connect')return openConnect(b.dataset.account);
 if(b.dataset.act==='own-setup')return ownSetup(b.dataset.id);
 if(b.dataset.act==='post-now')return openPost(b.dataset.id,b.dataset.account);
 if(b.dataset.act==='post-send')return sendPost(b);
 if(!b.dataset.confirm){b.dataset.confirm='1';b.textContent=b.dataset.quick?'Confirm: sign out':b.dataset.act==='post-forget'?'Confirm: forget keys':'Confirm: forget sign-in';return}
 if(b.dataset.act==='post-forget'){try{await postingRequest({action:b.dataset.quick?'quick-forget':'forget-app',account:b.dataset.account});if(b.dataset.account)openConnect(b.dataset.account);await studioRequest();render();notify(b.dataset.quick?'Signed out of Buffer. Accounts connected through it cannot post until you connect them again.':'Keys deleted from this computer. Accounts already connected stay connected.')}catch(err){notify(err.message)}return}
 try{await postingRequest({action:'disconnect',account:b.dataset.account});await studioRequest();notify('Disconnected. The saved sign-in was deleted.')}catch(err){notify(err.message)}
},true);
document.addEventListener('change',async e=>{
 const id=e.target.dataset?.auto;if(!id)return;
 e.stopImmediatePropagation();
 try{await postingRequest({action:'auto',account:id,on:e.target.checked});notify(e.target.checked?'Approved plans for this account will be posted at their time.':'Automatic posting is off.')}catch(err){notify(err.message)}
 drawPosting();
},true);
document.addEventListener('click',e=>{const b=e.target.closest('button[data-copy]');if(!b)return;e.preventDefault();e.stopImmediatePropagation();copyText(b.dataset.copy)},true);
// Google's own download holds both keys.
document.addEventListener('change',async e=>{
 if(!e.target.matches?.('[data-key-file]')||!e.target.files[0])return;
 e.stopImmediatePropagation();
 const form=e.target.form,box=form.querySelector('[role=alert]');let keys={};
 try{keys=JSON.parse(await e.target.files[0].text())}catch{}
 if(!keys.installed?.client_id||!keys.installed.client_secret){box.textContent=keys.web?'That client is for a website. Create one of type Desktop app.':'That is not the client file from Google.';return}
 form.elements.clientId.value=keys.installed.client_id;form.elements.clientSecret.value=keys.installed.client_secret;box.textContent='';form.requestSubmit();
},true);
document.addEventListener('submit',e=>{
 const id=e.target.dataset?.quickForm;if(!id)return;
 e.preventDefault();e.stopImmediatePropagation();signIn(e.target,id,true);
},true);
document.addEventListener('submit',async e=>{
 const id=e.target.dataset?.postForm;if(!id)return;
 e.preventDefault();e.stopImmediatePropagation();
 const form=e.target;
 if(signInNames[acct(id)?.platform])return signIn(form,id);
 try{await postingRequest({action:'connect',account:id,fields:Object.fromEntries(new FormData(form))});form.reset();$('workspace-dialog').close();await studioRequest();render();notify('Connected. Nothing is posted until you choose to.')}
 catch(err){form.querySelector('[role=alert]').textContent=err.message}
},true);
// These sign in on their own page, in the browser. This waits for the app to hear back.
async function signIn(form,id,quick=false){
 const all=id==='*',box=form.querySelector('[role=alert]'),name=all?'Buffer':(quick?quickNames:signInNames)[acct(id).platform],b=form.querySelector('[type=submit]'),way=quick?'[data-quick-form]':'[data-post-form]';
 const known=()=>Object.values(postInfo.connections).filter(c=>c.via&&!c.expired).length,before=known();
 const shown=()=>form.isConnected&&(all||$('workspace-dialog').open);
 const connected=async()=>{if(!all)$('workspace-dialog').close();await studioRequest();render();const n=known()-before;notify(all?n+(n===1?' account':' accounts')+' connected through Buffer. Nothing is posted until you choose to.':'Connected as '+postInfo.connections[id].name+'. Nothing is posted until you choose to.')};
 const failed=message=>{if(!all)return openConnect(id,message,way);form.querySelector('.waiting')?.remove();drawPosting();const at=$('setup-card')?.querySelector('[role=alert]');if(at)at.textContent=message;else notify(message)};
 let authorize;b.disabled=true;box.textContent='';
 const fields=Object.fromEntries(new FormData(form));
 try{({authorize}=await postingRequest(quick?{action:'quick-start',account:id}:{action:'oauth-start',account:id,fields}))}catch(err){box.textContent=err.message;b.disabled=false;return}
 if(!authorize)return connected();
 window.open(authorize,'_blank','noopener');
 if(!all)for(const other of $('dialog-content').querySelectorAll('form,details,.stack>.row'))if(!other.contains(form)&&!form.contains(other))other.remove();
 form.innerHTML='<p>'+(quick?'Buffer':name)+' opened in your browser. '+(quick?'Follow the steps there':'Sign in there')+' and press Allow. '+(all?'Your accounts then appear here':'This window closes')+' by itself.</p><p role="status" class="waiting">Waiting for '+name+'…</p><div class="row"><a class="signin" target="_blank" rel="noopener" href="'+esc(authorize)+'">Nothing opened? Open it here</a></div>';
 // All accounts at once are waited for on any page, so they show up wherever the user is by then.
 for(let tries=0;tries<300&&(all||shown());tries++){
  await new Promise(done=>setTimeout(done,2000));
  await postingRequest().catch(()=>{});
  if(!all&&!shown())break;
  if(postInfo.problems[id])return failed(postInfo.problems[id]);
  if(all?known()>before:postInfo.connections[id]&&!postInfo.connections[id].expired)return connected();
 }
 if(shown())failed('No answer from '+name+'. Try again.');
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
const sections=[['setup-card','Connect accounts'],['posting-card','Direct posting'],['reminder-card','Reminders'],['slot-card','Posting times'],['media-card','Media'],['look-card','Appearance']];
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
 return canConnect(a.platform)?'Not connected':'Posted by hand: the app cannot sign in to '+esc(a.platform)+' yet';
};
connectionButton=a=>window.cosLocal&&canConnect(a.platform)&&(!postInfo.connections[a.id]||postInfo.connections[a.id].expired)?button('post-connect','',postInfo.connections[a.id]?'Connect again':'Connect','primary','data-account="'+esc(a.id)+'" aria-label="Connect '+esc(a.label)+'"'):'';
const studioBeforePosting=window.startCloudStudio;
window.startCloudStudio=async()=>{
 const result=await studioBeforePosting();
 if(window.cosLocal){loadCopies();await postingRequest().catch(()=>notify('Posting settings could not be loaded.'));if(result)render()}
 return result;
};
