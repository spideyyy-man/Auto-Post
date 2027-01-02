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
 nav.insertAdjacentHTML?.('beforeend','<button type="button" class="nav nav-more'+(bottomTabs.includes(page)?'':' active')+'" data-act="more" data-testid="btn-nav-more" aria-label="More pages" aria-haspopup="dialog"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg><em>More</em></button>');
 const foot=document.querySelector('.bottom');
 if(foot)foot.innerHTML=window.cosLocal?'<strong><span class="localdot" aria-hidden="true"></span>On this computer</strong><small>Data stays here</small>':'<strong><span class="localdot" aria-hidden="true"></span>Private workspace</strong><small>Signed in</small>';
};
let dialogOpener=null;
function openDialog(html,kind){
 dialogOpener=captureFocus();
 dialogContext={kind};$('dialog-content').innerHTML=html;
 const dlg=$('workspace-dialog');
 dlg.classList.toggle('panel',kind==='inbox');
 if(!dlg.open)dlg.showModal();
 const target=dlg.querySelector?.('input:not([type=hidden]):not([disabled]),textarea:not([disabled]),select:not([disabled]),[data-dialog-close],#dialog-title');
 if(target&&typeof target.focus==='function'){if(target.id==='dialog-title')target.tabIndex=-1;target.focus({preventScroll:true})}
}
// Kept until the window has faded out, so the side panel does not jump to the middle while closing.
$('workspace-dialog').addEventListener('close',()=>{
 setTimeout(()=>{const d=$('workspace-dialog');if(!d.open)d.classList.remove('panel','instant')},160);
 const opener=dialogOpener;dialogOpener=null;
 setTimeout(()=>{if(document.activeElement===document.body||!document.activeElement){if(opener)restoreFocus(opener);if(document.activeElement===document.body)$('heading')?.focus?.({preventScroll:true})}},0);
});
const closeHead=title=>'<div class="row between"><h2 id="dialog-title" tabindex="-1">'+title+'</h2><button type="button" data-dialog-close aria-label="Close dialog" data-testid="dialog-close">Close</button></div>';
function openMore(){
 openDialog(closeHead('More')+'<div class="command-list" role="navigation" aria-label="More pages">'+pages.filter(([p])=>!bottomTabs.includes(p)).map(([p])=>'<button type="button" data-command-page="'+esc(p)+'" data-testid="more-nav-'+esc(p)+'">'+glyph(p)+esc(names[p])+'</button>').join('')+'<button type="button" data-act="find-page" data-testid="more-find-page">Find a page</button></div>','more');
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
 openDialog(closeHead('Add an account')+'<p class="muted">'+(window.cosLocal?'LinkedIn, Facebook, Instagram, YouTube, X, Threads, TikTok, Bluesky, Mastodon, Telegram and Discord can then be connected. Others are posted by hand.':'For planning only. This does not connect the account.')+'</p><input id="platform-search" type="search" placeholder="Search platforms" aria-label="Search platforms"><div class="catalog-grid">'+platforms.map(p=>'<div class="connection-row platform-card" data-platform="'+esc(p.toLowerCase())+'">'+icon(p)+'<div><strong>'+esc(p)+'</strong></div><button type="button" data-act="add-account" data-platform-name="'+esc(p)+'" aria-label="Add '+esc(p)+'">Add</button></div>').join('')+'</div>','catalog');
 $('platform-search').focus();
}
const settingsWithPublisher=settings;
settings=()=>settingsWithPublisher().replace(/<details class="catalog"[\s\S]*?<\/details>/,'');

// shortcut: counts code points, so links on X read longer than X counts them.
const postRef=id=>state.library.find(r=>r.id===id);
function countTags(r,ids){
 return [...new Set(ids.map(id=>acct(id)?.platform).filter(Boolean))].map(p=>{const max=postLimits[p],length=[...textFor(r,p)].length;return '<span class="tag '+(max&&length>max?'warn':'neutral')+'">'+esc(p)+' '+length+(max?' / '+max+(length>max?' — too long':''):' characters')+'</span>'}).join('');
}
function previewCard(text,link,ids,media){
 const a=acct(ids[0]);
 return '<figure class="post-preview" data-platform="'+esc((a?.platform||'').toLowerCase())+'"><figcaption>'+icon(a?.platform||'?')+'<span><strong>'+esc(a?.label||'Account')+'</strong><br><small>'+esc((a?.platform||'')+(ids.length>1?' and '+(ids.length-1)+' more':''))+'</small></span></figcaption><div class="post-text">'+(esc(text)||'<span class="muted">Your post appears here.</span>')+'</div>'+mediaStrip(media,{download:false})+(link?'<small class="preview-link">'+esc(link)+'</small>':'')+'</figure>';
}
// One preview for each different text among the chosen accounts.
function previews(r,ids){
 const groups=new Map();
 for(const id of ids){const t=textFor(r,acct(id)?.platform);groups.set(t,[...(groups.get(t)||[]),id])}
 return groups.size?[...groups].map(([t,g])=>previewCard(t,r.link||'',g,r.media)).join(''):previewCard(r.text||'',r.link||'',ids,r.media);
}
// Typed text belongs to the content it was typed over; choosing other content drops it.
const editorValues=d=>{const r=postRef(d.shared),typed=d.textFor===d.shared;return {r,text:(typed?d.text:null)??r?.text??'',link:(typed?d.link:null)??r?.link??'',variants:(typed?d.variants:null)??r?.variants??{},comment:(typed?d.comment:null)??r?.comment??'',media:(typed?d.media:null)??r?.media??[]}};
const editorDirty=d=>{const {r,text,link,variants,comment,media}=editorValues(d);return comment!==(r?.comment||'')||JSON.stringify(media)!==JSON.stringify(r?.media||[])||text!==(r?.text||'')||link!==(r?.link||'')||!sameVariants(variants,r?.variants)};
function composerExtras(d){
 let html='';
 if(step===1&&d.mode==='shared'){
  const {r,text,link,variants,comment,media}=editorValues(d),names=[...new Set([...d.targets.map(id=>acct(id)?.platform).filter(Boolean),...Object.keys(variants)])];
  html+='<div class="stack editor"><label>Post text<textarea id="post-text" data-testid="composer-post-text" rows="7" maxlength="10000" placeholder="Write your post">'+esc(text)+'</textarea></label><div class="row counts" id="post-counts">'+countTags({text,variants},d.targets)+'</div>'+snippetPicker('hashtags','post-text')+commentField('post-comment',comment)+variantFields(names,variants)+mediaField(media)+'<label>Media or page link (optional)<input id="post-link" data-testid="composer-post-link" type="url" maxlength="500" placeholder="https://" value="'+esc(link)+'"></label>'+chatLinkButton('post-link')+'<div class="row"><button type="button" data-act="save-post" data-testid="btn-save-post">'+(r?'Save changes':'Save post')+'</button>'+(r?'<small>Saving changes updates this content everywhere; plans that use it need a new review.</small>':'<small>Continue also saves it to your library.</small>')+'</div>'+aiPanel(d)+'<div id="post-preview">'+previews({text,link,variants,media},d.targets)+'</div></div>';
 }else{
  const shown=d.mode==='shared'?[[postRef(d.shared),d.targets]]:d.targets.map(id=>[postRef(d.individual[id]),[id]]);
  html+=shown.filter(([r])=>r).map(([r,ids])=>'<div class="stack">'+previews(r,ids)+'<div class="row counts">'+countTags(r,ids)+smallButton('edit-cloud-reference',r.text?'Edit post':'Write post','data-id="'+esc(r.id)+'"')+'</div></div>').join('');
 }
 return html+'<details class="composer-help"><summary>Platform guidance and draft analysis</summary><div class="stack">'+cloudComposerGuidance(d)+cloudAnalysisLaunch()+'</div></details>';
}
const composerPlain=composer;
composer=()=>composerPlain().replace(draft?.mode==='shared'?/<button data-act="add-reference" class="flat">[^<]*<\/button>/:'','').replace('Use one reference for all selected accounts, or choose a different one for each.','Write one post for all selected accounts, or choose saved content for each.').replace('Approval requests appear in your inbox. Publishing is disabled.','Approval requests appear in your inbox.').replace(/<p class="muted" style="[^"]*">Planning only\. Publishing is disabled\.<\/p>/,'').replace('Write the post in the reference, then copy it from here when it is time.','').replace('Content reference for all accounts','Start from saved content').replace('Select a content reference','New post');
async function savePost(){
 if(mediaUploading){notify('Wait for the upload to finish.');return false}
 const d=draft,{r,text,link,variants,comment,media}=editorValues(d),url=link.trim();
 if(!text.trim()&&!url&&!media.length){notify('Write some text, or add a file or link first.');return false}
 const kind=media.some(m=>/\.(mp4|mov|webm)$/.test(m.id))?'video':media.length>1?'carousel':media.length?'image':url&&!text.trim()?'link':'text';
 const metadata=r?.metadata||{format:kind,stage:'ready',platforms:[]};
 const label=r?.label||text.trim().split('\n')[0].slice(0,60)||media[0]?.name.slice(0,60)||'Link post';
 if(!await studioRequest({type:r?'update-reference':'reference',...(r&&{id:r.id,revision:r.revision}),label,metadata,...(text!==(r?.text||'')&&{text}),...(url!==(r?.link||'')&&{link:url}),...(comment!==(r?.comment||'')&&{comment}),...(!sameVariants(variants,r?.variants)&&{variants}),...(JSON.stringify(media)!==JSON.stringify(r?.media||[])&&{media})}))return false;
 if(!r)d.shared=state.library.at(-1).id;
 delete d.text;delete d.link;delete d.variants;delete d.comment;delete d.media;render();return true;
}
document.addEventListener('input',e=>{
 const t=e.target,platform=t.closest?.('#view')&&t.dataset?.variant;if(!draft||(t.id!=='post-text'&&t.id!=='post-link'&&t.id!=='post-comment'&&!platform))return;
 if(draft.textFor!==draft.shared){delete draft.text;delete draft.link;delete draft.variants;delete draft.comment;delete draft.media;draft.textFor=draft.shared}
 if(platform)draft.variants={...editorValues(draft).variants,[platform]:t.value};else draft[t.id.slice(5)]=t.value;
 const post=editorValues(draft);
 $('post-counts').innerHTML=countTags(post,draft.targets);$('post-preview').innerHTML=previews(post,draft.targets);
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
