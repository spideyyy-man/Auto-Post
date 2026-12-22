// Loaded after studio-cloud-schedule.js: app chrome, inbox panel, platform picker and the post editor.
pages.find(p=>p[0]==='Analytics')[2]='What is planned, waiting and missing, by account.';
names.Analytics='Planning report';
const bottomTabs=['Overview','Calendar','Create Post','Approvals'];
const renderChrome=render;
render=()=>{
 renderChrome();
 // The composer has its own final button, so the header one would only repeat it.
 $('create').hidden=page==='Create Post';
 const nav=$('nav');
 for(const b of nav.querySelectorAll?.('.nav[data-page]')||[])if(!bottomTabs.includes(b.dataset.page))b.classList.add('nav-extra');
 nav.insertAdjacentHTML?.('beforeend','<button type="button" class="nav nav-more'+(bottomTabs.includes(page)?'':' active')+'" data-act="more" aria-haspopup="dialog"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg><em>More</em></button>');
 const foot=document.querySelector('.bottom');
 if(foot&&!window.cosLocal)foot.innerHTML='<strong><span class="localdot"></span>Private workspace</strong><small>Signed in</small>';
};
function openDialog(html,kind){
 dialogContext={kind};$('dialog-content').innerHTML=html;
 $('workspace-dialog').classList.toggle('panel',kind==='inbox');
 if(!$('workspace-dialog').open)$('workspace-dialog').showModal();
}
$('workspace-dialog').addEventListener('close',()=>$('workspace-dialog').classList.remove('panel'));
const closeHead=title=>'<div class="row between"><h2 id="dialog-title">'+title+'</h2><button type="button" data-dialog-close>Close</button></div>';
function openMore(){
 openDialog(closeHead('More')+'<div class="command-list">'+pages.filter(([p])=>!bottomTabs.includes(p)).map(([p])=>'<button data-command-page="'+esc(p)+'">'+glyph(p)+esc(names[p])+'</button>').join('')+'<button type="button" data-act="find-page">Find a page</button></div>','more');
}
function openInbox(){
 const today=dayKey(Date.now()),list=state.notifications;
 const groups=[['New',list.filter(n=>!n.read)],['Earlier today',list.filter(n=>n.read&&dayKey(n.at)===today)],['Earlier',list.filter(n=>n.read&&dayKey(n.at)!==today)]];
 const row=n=>{
  const plan=state.plans.find(p=>p.id===n.plan&&p.status!=='cancelled');
  const label=plan&&state.library.find(r=>r.id===plan.targets[0]?.reference)?.label;
  const body='<span>'+esc(n.text)+'</span><small>'+esc((label?label+' · ':'')+fmt(n.at))+'</small>';
  return '<li>'+(plan?'<button type="button" class="note" data-act="inbox-open" data-id="'+esc(n.plan)+'">'+body+'</button>':'<div class="note">'+body+'</div>')+'</li>';
 };
 openDialog(closeHead('Notifications')+(list.length?'<div class="row"><button type="button" data-act="inbox-read">Mark all as read</button><button type="button" class="flat" data-act="inbox-clear">Clear all</button></div>':'')+(groups.filter(([,l])=>l.length).map(([t,l])=>'<h3>'+t+' ('+l.length+')</h3><ul class="notes">'+l.map(row).join('')+'</ul>').join('')||empty('No notifications yet.')),'inbox');
}
function openCatalog(){
 openDialog(closeHead('Add an account')+'<p class="muted">For planning only. This does not connect the account.</p><input id="platform-search" type="search" placeholder="Search platforms" aria-label="Search platforms"><div class="catalog-grid">'+platforms.map(p=>'<div class="connection-row platform-card" data-platform="'+esc(p.toLowerCase())+'">'+icon(p)+'<div><strong>'+esc(p)+'</strong></div><button type="button" data-act="add-account" data-platform-name="'+esc(p)+'" aria-label="Add '+esc(p)+'">Add</button></div>').join('')+'</div>','catalog');
 $('platform-search').focus();
}
const settingsWithPublisher=settings;
settings=()=>settingsWithPublisher().replace(/<details class="catalog"[\s\S]*?<\/details>/,'');

// Character limits are advisory. shortcut: counts code points, so links on X read longer than X counts them.
const postLimits={X:280,Bluesky:300,Threads:500,Mastodon:500,Pinterest:500,'Google Business Profile':1500,Discord:2000,Instagram:2200,'Instagram Standalone':2200,TikTok:2200,'TikTok Business':2200,LinkedIn:3000,'LinkedIn Page':3000,Telegram:4096,YouTube:5000,Reddit:40000,Slack:40000,Facebook:63206};
const postRef=id=>state.library.find(r=>r.id===id);
function countTags(text,ids){
 const length=[...text].length;
 return [...new Set(ids.map(id=>acct(id)?.platform).filter(Boolean))].map(p=>{const max=postLimits[p];return '<span class="tag '+(max&&length>max?'warn':'neutral')+'">'+esc(p)+' '+length+(max?' / '+max+(length>max?' — too long':''):' characters')+'</span>'}).join('');
}
function previewCard(text,link,ids){
 const a=acct(ids[0]);
 return '<figure class="post-preview" data-platform="'+esc((a?.platform||'').toLowerCase())+'"><figcaption>'+icon(a?.platform||'?')+'<span><strong>'+esc(a?.label||'Account')+'</strong><br><small>'+esc((a?.platform||'')+(ids.length>1?' and '+(ids.length-1)+' more':''))+'</small></span></figcaption><div class="post-text">'+(esc(text)||'<span class="muted">Your post appears here.</span>')+'</div>'+(link?'<small class="preview-link">'+esc(link)+'</small>':'')+'</figure>';
}
// Typed text belongs to the content it was typed over; choosing other content drops it.
const editorValues=d=>{const r=postRef(d.shared),typed=d.textFor===d.shared;return {r,text:(typed?d.text:null)??r?.text??'',link:(typed?d.link:null)??r?.link??''}};
const editorDirty=d=>{const {r,text,link}=editorValues(d);return text!==(r?.text||'')||link!==(r?.link||'')};
function composerExtras(d){
 let html='';
 if(step===1&&d.mode==='shared'){
  const {r,text,link}=editorValues(d);
  html+='<div class="stack editor"><label>Post text<textarea id="post-text" rows="7" maxlength="10000" placeholder="Write your post">'+esc(text)+'</textarea></label><div class="row counts" id="post-counts">'+countTags(text,d.targets)+'</div><label>Media or page link (optional)<input id="post-link" type="url" maxlength="500" placeholder="https://" value="'+esc(link)+'"></label><div class="row"><button type="button" data-act="save-post">'+(r?'Save changes':'Save post')+'</button>'+(r?'<small>Saving changes updates this content everywhere; plans that use it need a new review.</small>':'<small>Continue also saves it to your library.</small>')+'</div><div id="post-preview">'+previewCard(text,link,d.targets)+'</div></div>';
 }else{
  const shown=d.mode==='shared'?[[postRef(d.shared),d.targets]]:d.targets.map(id=>[postRef(d.individual[id]),[id]]);
  html+=shown.filter(([r])=>r).map(([r,ids])=>'<div class="stack">'+previewCard(r.text||'',r.link||'',ids)+'<div class="row counts">'+countTags(r.text||'',ids)+smallButton('edit-cloud-reference',r.text?'Edit post':'Write post','data-id="'+esc(r.id)+'"')+'</div></div>').join('');
 }
 return html+'<details class="composer-help"><summary>Platform guidance and draft analysis</summary><div class="stack">'+cloudComposerGuidance(d)+cloudAnalysisLaunch()+'</div></details>';
}
const composerPlain=composer;
composer=()=>composerPlain().replace(draft?.mode==='shared'?/<button data-act="add-reference" class="flat">[^<]*<\/button>/:'','').replace('Use one reference for all selected accounts, or choose a different one for each.','Write one post for all selected accounts, or choose saved content for each.').replace('Approval requests appear in your inbox. Publishing is disabled.','Approval requests appear in your inbox.').replace(/<p class="muted" style="[^"]*">Planning only\. Publishing is disabled\.<\/p>/,'').replace('Write the post in the reference, then copy it from here when it is time.','').replace('Content reference for all accounts','Start from saved content').replace('Select a content reference','New post');
async function savePost(){
 const d=draft,{r,text,link}=editorValues(d),url=link.trim();
 if(!text.trim()&&!url){notify('Write some text or add a link first.');return false}
 const metadata=r?.metadata||{format:url&&!text.trim()?'link':'text',stage:'ready',platforms:[]};
 const label=r?.label||text.trim().split('\n')[0].slice(0,60)||'Link post';
 if(!await studioRequest({type:r?'update-reference':'reference',...(r&&{id:r.id,revision:r.revision}),label,metadata,...(text!==(r?.text||'')&&{text}),...(url!==(r?.link||'')&&{link:url})}))return false;
 if(!r)d.shared=state.library.at(-1).id;
 delete d.text;delete d.link;render();return true;
}
document.addEventListener('input',e=>{
 const t=e.target;if(!draft||(t.id!=='post-text'&&t.id!=='post-link'))return;
 if(draft.textFor!==draft.shared){delete draft.text;delete draft.link;draft.textFor=draft.shared}
 draft[t.id==='post-text'?'text':'link']=t.value;
 const {text,link}=editorValues(draft);
 $('post-counts').innerHTML=countTags(text,draft.targets);$('post-preview').innerHTML=previewCard(text,link,draft.targets);
 keepComposer();
});
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b||b.disabled)return;
 const {act,id,step:to}=b.dataset,stop=()=>{e.preventDefault();e.stopImmediatePropagation()};
 if(b.id==='bell'){stop();return openInbox()}
 if(to==='next'&&step===1&&draft?.mode==='shared'&&editorDirty(draft)){stop();if(await savePost())advanceStep('next');return}
 if(act==='save-post'){stop();if(await savePost())notify('Content saved.');return}
 if(act==='more'){stop();return openMore()}
 if(act==='find-page'){stop();return openSearch()}
 if(act==='browse-platforms'){stop();return openCatalog()}
 if(act==='inbox-open'){stop();$('workspace-dialog').close();return showPlan(id)}
 if(act==='inbox-read'||act==='inbox-clear'){stop();if(await studioRequest({type:act==='inbox-read'?'read-notifications':'clear-notifications'}))openInbox()}
},true);
