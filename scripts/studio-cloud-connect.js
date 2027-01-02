// Loaded after studio-cloud-post.js: Postiz and WhatsApp in the app on this computer.
let postizInfo={connected:false,channels:[],map:{},sent:{}},waInfo={available:false,status:'unavailable'},waGroups=[];
async function connectRequest(route,body){
 const headers={...(body?{'content-type':'application/json'}:{}),...(typeof STUDIO_TOKEN==='string'&&STUDIO_TOKEN&&STUDIO_TOKEN!=='local'?{'Authorization':'Bearer '+STUDIO_TOKEN}:{}),...(typeof SAAS_WORKSPACE_ID==='string'&&SAAS_WORKSPACE_ID?{'X-Workspace-Id':SAAS_WORKSPACE_ID}:{})};
 const r=await fetch(route,{method:body?'POST':'GET',headers,...(body?{body:JSON.stringify(body)}:{})});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed.');
 return data;
}
const postizRequest=async body=>{const data=await connectRequest('/api/postiz',body);if(data.map)postizInfo=data;return data};
const waRequest=async body=>{const data=await connectRequest('/api/whatsapp',body);if(data.status)waInfo=data;return data};
const postizState={QUEUE:'Scheduled in Postiz',PUBLISHED:'Published by Postiz',ERROR:'Postiz could not post it',DRAFT:'Draft in Postiz',UNKNOWN:'May be in Postiz: check there'};
const postizTag=e=>'<span class="tag '+(['QUEUE','PUBLISHED'].includes(e.state)?'good':'warn')+'">'+(postizState[e.state]||esc(e.state))+'</span>';
const directButton=postNowButton;
postNowButton=(p,t)=>{
 const sent=postizInfo.sent[p.id+'|'+t.account];
 const wa=waInfo.status==='open'&&!p.stale?button('wa-open',p.id,'WhatsApp','flat','data-account="'+esc(t.account)+'"'):'';
 if(sent)return postizTag(sent)+safeLink(sent.url,'View post')+wa;
 if(postizInfo.map[t.account]&&!p.stale)return button('postiz-open',p.id,'Send to Postiz','','data-account="'+esc(t.account)+'"')+wa;
 return directButton(p,t)+wa;
};
function postPreview(planId,accountId){
 const p=state.plans.find(x=>x.id===planId),t=p?.targets.find(x=>x.account===accountId),r=t&&state.library.find(x=>x.id===t.reference);
 const account=state.accounts.find(a=>a.id===accountId);
 if(!r||!account)return null;
 const text=textFor(r,account.platform),link=r.link&&!text.includes(r.link)?r.link:'';
 return {p,r,at:t.at??p.at,text:[text,link].filter(Boolean).join('\n\n')};
}
const sendButtons=(act,planId,accountId,label)=>'<p id="dialog-error" role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="button" class="primary" data-act="'+act+'" data-id="'+esc(planId)+'" data-account="'+esc(accountId)+'">'+label+'</button></div>';
function openPostizSend(planId,accountId){
 const x=postPreview(planId,accountId);if(!x)return notify('This post is no longer waiting.');
 openDialog(closeHead('Send to Postiz?')+'<p>For <strong>'+esc(accountName(accountId))+'</strong>. Postiz publishes it '+(x.at>Date.now()+60000?'at '+esc(fmt(x.at)):'in about a minute')+'. Later changes or a new time here do not reach Postiz: change or delete it there.</p>'+
  '<div class="post-preview"><div class="post-text">'+esc(x.text)+'</div>'+mediaStrip(x.r.media,{download:false})+'</div>'+sendButtons('postiz-send',planId,accountId,'Send to Postiz'),'post');
}
async function openWhatsAppSend(planId,accountId){
 const x=postPreview(planId,accountId);if(!x)return notify('This post is no longer waiting.');
 const connected=(waInfo.accounts||[]).filter(a=>a.status==='open');
 const picked=connected[0]?.id||'';
 try{waGroups=(await waRequest({action:'groups',...(picked&&{accountId:picked})})).groups}catch{waGroups=[]}
 const fromSelect=connected.length?'<label>Send through WhatsApp account<select id="wa-account-from">'+connected.map(a=>'<option value="'+esc(a.id)+'">'+esc(a.clientName+' · '+a.displayName+(a.phoneNumber?' (+'+a.phoneNumber+')':'')+' · '+(a.provider==='meta_cloud'?'Meta Cloud':'Baileys'))+'</option>').join('')+'</select></label>':'';
 openDialog(closeHead('Send on WhatsApp?')+fromSelect+'<label>Group<select id="wa-group"><option value="">A number instead</option>'+waGroups.map(g=>'<option value="'+esc(g.id)+'">'+esc(g.name)+'</option>').join('')+'</select></label>'+
  '<label>Number with country code<input id="wa-number" inputmode="tel" autocomplete="off" maxlength="20" placeholder="919876543210"></label><p class="muted">One message, text only, to people who expect it.</p>'+
  '<div class="post-preview"><div class="post-text">'+esc(x.text)+'</div></div>'+sendButtons('wa-send',planId,accountId,'Review and send'),'post');
}
async function confirmSend(b){
 const whatsapp=b.dataset.act==='wa-send',label=b.textContent;
 const body={action:'send',confirm:true,plan:b.dataset.id,account:b.dataset.account,version:studioVersion};
 if(whatsapp){
  const group=$('wa-group').value;body.to=group||$('wa-number').value.trim();
  const waAccountId=$('wa-account-from')?.value||'';if(waAccountId)body.waAccountId=waAccountId;
  if(!body.to){$('dialog-error').textContent='Choose a group or enter a number.';return}
  const name=group?$('wa-group').selectedOptions[0].textContent:body.to;
  if(b.dataset.confirm!==body.to){b.dataset.confirm=body.to;b.textContent='Confirm: send to '+name;return}
 }
 b.disabled=true;b.textContent='Sending…';
 try{
  const {result}=await (whatsapp?waRequest:postizRequest)(body);
  if(result.state==='blocked')throw Error(result.detail);
  $('workspace-dialog').close();await studioRequest();
  notify(whatsapp?result.detail:result.state==='accepted'?'Postiz accepted it. Publication is shown after it happens.':result.detail);
 }catch(err){$('dialog-error').textContent=err.message;b.textContent=label;b.disabled=false}
}
// The hosted service is paid; the same form takes a server of your own.
const postizServers=()=>[...(window.cosDesktop?[]:[['','Postiz on this computer']]),['https://api.postiz.com','Postiz Cloud (paid, 7-day trial)'],['own','My own Postiz server']];
const postizForm=()=>'<form class="stack" data-postiz-form><label>Where Postiz runs<select name="server" data-postiz-server>'+postizServers().map(([v,n])=>'<option value="'+v+'">'+n+'</option>').join('')+'</select></label>'+
 '<label data-own hidden>Server address<input name="own" type="url" maxlength="300" placeholder="https://postiz.example.com/api"></label>'+
 '<label>Postiz API key<input name="key" type="password" required autocomplete="off" maxlength="500"></label><small>In Postiz: Settings, Developers, Public API. Posts you send this way, with their pictures, go to that server.</small><p role="alert"></p><div class="row"><button type="submit" class="primary">Connect Postiz</button></div></form>';
function postizCard(){
 const intro='<h2>Postiz</h2><p class="muted">Postiz signs in to Instagram, Facebook, YouTube, LinkedIn and more, and posts to them for you.'+(postizInfo.connected?' <a href="'+esc(postizInfo.web)+'" target="_blank" rel="noopener">Open Postiz</a>':'')+'</p>';
 if(!postizInfo.connected)return intro+postizForm();
 const rows=state.accounts.map(a=>{
  const fit=postizInfo.channels.filter(c=>!c.disabled&&c.platform.replace(/[^a-z]/g,'').replace(/(?<=.)(standalone|page)$/,'')===a.platform.toLowerCase().replace(/[^a-z]/g,''));
  return '<label>'+esc(a.platform+' · '+a.label)+'<select data-postiz-map="'+esc(a.id)+'"><option value="">Not through Postiz</option>'+fit.map(c=>'<option value="'+esc(c.id)+'" '+(postizInfo.map[a.id]===c.id?'selected':'')+'>'+esc(c.name)+' ('+esc(c.platform)+')</option>').join('')+'</select></label>';
 }).join('')||empty('Add an account above, then choose its Postiz channel here.');
 const recent=Object.values(postizInfo.sent).sort((x,y)=>y.at-x.at).slice(0,8).map(e=>'<li><span>'+esc(accountName(e.account))+' <small>'+esc(fmt(e.at))+'</small></span><span class="row">'+postizTag(e)+safeLink(e.url,'View post')+'</span></li>').join('');
 return intro+rows+'<div class="row"><button type="button" data-act="postiz-refresh">Refresh channels and status</button><button type="button" class="flat" data-act="postiz-disconnect">Disconnect</button></div>'+(recent?'<h3>Sent to Postiz</h3><ul class="targets">'+recent+'</ul>':'');
}
function waCard(){
 const title='<h2>WhatsApp</h2><p class="muted">Manage multiple client WhatsApp numbers using either <strong>Baileys</strong> (unofficial QR linking — carries restriction/ban risk) or the <strong>official Meta WhatsApp Cloud API</strong>. Use WhatsApp → Dashboard, Chat, Automation, or Link for full multi-account controls.</p>';
 if(window.cosStore)return '<h2>WhatsApp</h2><p class="muted">Not part of the Microsoft Store version, because Baileys is unofficial. The free download outside the Store has it.</p>';
 if(!waInfo.available)return title+'<p class="muted">Off. It needs the full start (start.cmd or start.sh), which runs the WhatsApp service on this computer.</p>';
 const list=Array.isArray(waInfo.accounts)?waInfo.accounts:[];
 if(list.length){
  const openCount=list.filter(a=>a.status==='open').length;
  return title+'<p><strong>'+openCount+' / '+list.length+'</strong> WhatsApp account'+(list.length===1?'':'s')+' connected.</p><label class="choice"><input type="checkbox" data-wa-reminders '+(waInfo.reminders?'checked':'')+'>Remind my default number about approvals and due posts</label><div class="row"><button type="button" class="primary" data-page="WhatsApp">Open WhatsApp Dashboard</button></div>';
 }
 if(waInfo.status==='open')return title+'<p>Linked to <strong>'+esc(waInfo.me)+'</strong>.</p><label class="choice"><input type="checkbox" data-wa-reminders '+(waInfo.reminders?'checked':'')+'>Remind my own number about approvals and due posts</label><div class="row"><button type="button" data-act="wa-unlink">Unlink</button><button type="button" class="primary" data-page="WhatsApp">Open WhatsApp</button></div>';
 if(waInfo.qr)return title+'<p>In WhatsApp: Settings, Linked devices, Link a device. Scan this code.</p><img alt="WhatsApp linking code" width="256" height="256" src="'+esc(waInfo.qr)+'">';
 if(waInfo.status==='connecting'||waInfo.status==='reconnecting')return title+'<p role="status">Connecting…</p>';
 return title+'<p>No account connected yet.</p><label class="choice"><input type="checkbox" id="wa-accept">I understand unofficial Baileys numbers can be banned</label><div class="row"><button type="button" data-act="wa-link">Quick link (Baileys)</button><button type="button" class="primary" data-page="WhatsApp">Add account in WhatsApp</button></div>';
}
const drawCard=(id,html)=>{const card=$(id);if(card)card.innerHTML=html()};
let waPoll=0;
// The code changes every few seconds while linking.
function watchWhatsApp(){
 clearTimeout(waPoll);
 waPoll=setTimeout(async()=>{
  if(!$('whatsapp-card'))return;
  await waRequest().catch(()=>{});drawCard('whatsapp-card',waCard);
  if(waInfo.status!=='open'&&(waInfo.qr||['connecting','reconnecting'].includes(waInfo.status)))watchWhatsApp();
 },3000);
}
sections.splice(1,0,['postiz-card','Postiz'],['whatsapp-card','WhatsApp']);
const settingsBeforeConnect=settings;
settings=()=>settingsBeforeConnect()+(window.cosLocal?'<section class="card stack" id="postiz-card" style="margin-top:16px">'+postizCard()+'</section>'+'<section class="card stack" id="whatsapp-card" style="margin-top:16px">'+waCard()+'</section>':'');
document.addEventListener('click',async e=>{
 const b=e.target.closest('button'),act=b?.dataset.act;
 if(!b||b.disabled||!/^(postiz-|wa-(open|send|link|unlink)$)/.test(act||''))return;
 e.preventDefault();e.stopImmediatePropagation();
 if(act==='postiz-open')return openPostizSend(b.dataset.id,b.dataset.account);
 if(act==='wa-open')return openWhatsAppSend(b.dataset.id,b.dataset.account);
 if(act==='postiz-send'||act==='wa-send')return confirmSend(b);
 if(['postiz-connect','postiz-signin','postiz-use','postiz-check'].includes(act)){
  const {account}=b.dataset;
  if(act==='postiz-connect')return openPostizConnect(account);
  b.disabled=true;
  try{
   if(act==='postiz-use')return await usePostizChannel(account,$('postiz-pick').value);
   if(act==='postiz-signin')return openPostizConnect(account,(await connectRequest('/api/postiz',{action:'signin',integration:b.dataset.integration})).url);
   await postizRequest({action:'refresh'});
   const a=acct(account),free=postizInfo.channels.filter(c=>!c.disabled&&sameAs(c,a)&&!Object.values(postizInfo.map).includes(c.id));
   if(free.length===1)return await usePostizChannel(account,free[0].id);
   openPostizConnect(account);if(!free.length)$('dialog-error').textContent='Postiz has no new '+a.platform+' account yet. Finish the sign-in, then check again.';
  }catch(err){b.disabled=false;const box=$('dialog-error');if(box)box.textContent=err.message;else notify(err.message)}
  return;
 }
 if((act==='postiz-disconnect'||act==='wa-unlink')&&!b.dataset.confirm){b.dataset.confirm='1';b.textContent='Confirm';return}
 try{
  if(act==='wa-link'){if(!$('wa-accept').checked)return notify('Tick the box to accept the risk first.');await waRequest({action:'link',accept:true});drawCard('whatsapp-card',waCard);return watchWhatsApp()}
  if(act==='wa-unlink'){await waRequest({action:'unlink'});return drawCard('whatsapp-card',waCard)}
  b.disabled=true;await postizRequest({action:act.slice(7)});await studioRequest();drawCard('postiz-card',postizCard);
 }catch(err){b.disabled=false;notify(err.message)}
},true);
document.addEventListener('change',async e=>{
 const account=e.target.dataset?.postizMap,reminders=e.target.dataset&&'waReminders' in e.target.dataset;
 if(!account&&!reminders)return;
 e.stopImmediatePropagation();
 try{await (reminders?waRequest({action:'reminders',on:e.target.checked}):postizRequest({action:'map',account,channel:e.target.value}));notify('Saved.')}catch(err){notify(err.message)}
 if(account)drawCard('postiz-card',postizCard);else drawCard('whatsapp-card',waCard);
},true);
document.addEventListener('submit',async e=>{
 if(!e.target.matches?.('[data-postiz-form]'))return;
 e.preventDefault();e.stopImmediatePropagation();
 const form=e.target;
 try{const server=form.elements.server.value;await postizRequest({action:'connect',key:form.elements.key.value.trim(),server:server==='own'?form.elements.own.value.trim():server});const account=form.dataset.account;form.reset();await studioRequest();render();notify('Postiz connected.');if(account)openPostizConnect(account)}
 catch(err){form.querySelector('[role=alert]').textContent=err.message}
},true);
// Postiz is the second route for these: the app's own sign-in window offers it.
const postizSignIns={LinkedIn:[['linkedin','Sign in to LinkedIn'],['linkedin-page','Sign in for a company page']],Facebook:[['facebook','Sign in to Facebook']],
 Instagram:[['instagram-standalone','Sign in to Instagram'],['instagram','Through a Facebook page']],YouTube:[['youtube','Sign in to YouTube']]};
const sameAs=(c,a)=>c.platform.replace(/[^a-z]/g,'').replace(/(?<=.)(standalone|page)$/,'')===a.platform.toLowerCase().replace(/[^a-z]/g,'');
const throughPostiz=a=>postizInfo.map[a.id]&&postizInfo.channels.find(c=>c.id===postizInfo.map[a.id]);
const noteBeforePostiz=connectionNote,buttonBeforePostiz=connectionButton;
connectionNote=a=>{
 const channel=throughPostiz(a);
 if(channel)return 'Connected through Postiz: '+esc(channel.name);
 return noteBeforePostiz(a);
};
connectionButton=a=>{
 if(throughPostiz(a))return '';
 return buttonBeforePostiz(a);
};
function openPostizConnect(accountId,link){
 const a=acct(accountId);if(!a)return;
 const head=closeHead('Connect '+esc(a.platform+' · '+a.label));
 if(!postizInfo.connected)return openDialog(head+'<p>'+esc(a.platform)+' is connected through Postiz. Connect Postiz once and it covers all your accounts.</p>'+postizForm().replace('data-postiz-form','data-postiz-form data-account="'+esc(a.id)+'"'),'connect');
 const found=postizInfo.channels.filter(c=>!c.disabled&&sameAs(c,a));
 openDialog(head+(found.length?'<label>Signed in already. Which one is this account?<select id="postiz-pick">'+found.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.name)+'</option>').join('')+'</select></label><div class="row"><button type="button" class="primary" data-act="postiz-use" data-account="'+esc(a.id)+'">Use this one</button></div>':'')+
  '<p class="muted">Sign in on Postiz\'s page, then come back and press Check again.</p><div class="row">'+
  (link?'<a class="signin" target="_blank" rel="noopener" href="'+esc(link)+'">Open sign-in page</a>':(postizSignIns[a.platform]||[]).map(([id,name])=>'<button type="button" data-act="postiz-signin" data-integration="'+id+'" data-account="'+esc(a.id)+'">'+name+'</button>').join(''))+
  '<button type="button" data-act="postiz-check" data-account="'+esc(a.id)+'">Check again</button></div><p id="dialog-error" role="alert"></p>','connect');
}
async function usePostizChannel(account,channel){
 await postizRequest({action:'map',account,channel});$('workspace-dialog').close();await studioRequest();render();notify('Connected. Nothing is posted until you send it.');
}
document.addEventListener('change',e=>{if(e.target.matches?.('[data-postiz-server]'))e.target.form.querySelector('[data-own]').hidden=e.target.value!=='own'});
const studioBeforeConnect=window.startCloudStudio;
window.startCloudStudio=async()=>{
 const result=await studioBeforeConnect();
 if(window.cosLocal){
  await Promise.all([postizRequest().catch(()=>{}),waRequest().catch(()=>{})]);if(result)render();drawNotice();
  // Statuses are read once at start; Settings has a button for later.
  if(postizInfo.connected)postizRequest({action:'refresh'}).then(studioRequest).catch(()=>{});
 }
 return result;
};
