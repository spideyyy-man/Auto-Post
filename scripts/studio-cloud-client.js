// The Studio backend is the authority; no browser-local data import.
let studioVersion=null,studioBusy=false,studioReady=false,cloudPlanningInsights=null,cloudPlatformGuidance=null,cloudAnalysisConfig={providerConfigured:false,maxCharacters:4000};

let studioLocked=[],studioPriorFocus=null,studioStale=false;
// A dialog opened before someone else's change must not overwrite it.
const markStale=before=>{if(before!==null&&studioVersion!==before&&$('workspace-dialog').open)studioStale=true};
function setStudioBusy(value,op){
 studioBusy=value;
 const view=$('view'),dialog=$('workspace-dialog'),status=$('studio-operation');
 if(view?.setAttribute)view.setAttribute('aria-busy',String(value));
 if(dialog?.setAttribute)dialog.setAttribute('aria-busy',String(value));
 if(status)status.textContent=value?(op?'Saving changes…':'Loading workspace…'):'';
 if(value){
  studioPriorFocus=document.activeElement;
  studioLocked=Array.from(document.querySelectorAll('#view button,#view input,#view select,#view textarea,#nav button,#create,#command,#bell,#workspace-dialog button,#workspace-dialog input,#workspace-dialog select,#workspace-dialog textarea')).filter(el=>!el.disabled);
  for(const el of studioLocked)el.disabled=true;
 }else{
  for(const el of studioLocked)if(el.isConnected!==false)el.disabled=false;
  const prior=studioPriorFocus;
  if(prior&&studioLocked.includes(prior)&&prior.isConnected!==false&&!prior.disabled&&typeof prior.focus==='function'&&(document.activeElement===document.body||!document.activeElement))prior.focus({preventScroll:true});
  studioLocked=[];studioPriorFocus=null;
 }
}

async function studioRequest(op){
 if(studioBusy){notify('A workspace request is already in progress.');return null}
 if(op&&!studioReady){notify('Studio is not connected. Reload the page before saving.');return null}
 if(op&&studioStale&&$('workspace-dialog').open){notify('This changed elsewhere. Close this window and open it again.');return null}
 const before=studioVersion;
 setStudioBusy(true,op);
 try{
  const r=await fetch('/api/workspace',{method:op?'POST':'GET',headers:{'Authorization':'Bearer '+STUDIO_TOKEN,...(op?{'content-type':'application/json'}:{})},...(op?{body:JSON.stringify({op,version:studioVersion})}:{})});
  const data=await r.json();
  if(!r.ok){if(r.status===401){window.studioSignInAgain?.();throw Error('Session expired. Sign in again; your work is kept.')}if(r.status===409){const refresh=await fetch('/api/workspace',{headers:{'Authorization':'Bearer '+STUDIO_TOKEN}});if(refresh.ok){const current=await refresh.json();state=current.state;studioVersion=current.version;cloudPlanningInsights=current.planningInsights;cloudPlatformGuidance=current.platformGuidance;cloudAnalysisConfig=current.analysis||cloudAnalysisConfig;markStale(before);render()}}throw Error(data.error||'Could not save or load the workspace. Try again.')}
  state=data.state;studioVersion=data.version;cloudPlanningInsights=data.planningInsights;cloudPlatformGuidance=data.platformGuidance;cloudAnalysisConfig=data.analysis||cloudAnalysisConfig;studioReady=true;if(!op)markStale(before);render();
  drawNotice();
  return data;
 }catch(e){notify(e instanceof TypeError&&window.cosLocal?'Content OS is not answering. Open the app again; what you typed is still here.':e.message);return null}finally{setStudioBusy(false,op)}
}
const cloudFormats={text:'Text',image:'Image',video:'Video',carousel:'Carousel',link:'Link',other:'Other'};
const cloudStages={draft:'Draft',ready:'Ready for planning','needs-changes':'Needs changes'};
function cloudReferenceFits(r,a){
 return Boolean(a?.enabled&&r&&r.eligible!==false&&(!r.metadata||(r.metadata.stage==='ready'&&(!r.metadata.platforms.length||r.metadata.platforms.includes(a.platform)))));
}
const cloudGuidanceLabels={documented:'Documented format',review:'Format review suggested',unknown:'No guidance yet'};
function cloudFormatAdvice(platform,format){
 const profile=cloudPlatformGuidance&&Object.hasOwn(cloudPlatformGuidance,platform)?cloudPlatformGuidance[platform]:null;
 const advice=profile&&Object.hasOwn(profile.formats,format)?profile.formats[format]:null;
 if(!advice)return {status:'unknown',note:format?'No reviewed guidance for this platform and format.':'Add reference metadata to view format guidance.'};
 return {...advice,scope:profile.scope,source:profile.source,reviewedOn:profile.reviewedOn};
}
function cloudGuidanceItem(platform,format,name=platform){
 const a=cloudFormatAdvice(platform,format);
 const source=a.source?'<small>'+esc(a.scope)+' · reviewed '+esc(a.reviewedOn)+' · <a href="'+esc(a.source)+'" target="_blank" rel="noopener noreferrer">Official documentation</a></small>':'';
 return '<div class="card stack"><div class="row between"><strong>'+esc(name)+'</strong><span class="tag '+(a.status==='documented'?'good':a.status==='review'?'warn':'neutral')+'">'+esc(cloudGuidanceLabels[a.status])+'</span></div><small>'+esc(a.note)+'</small>'+source+'</div>';
}
function cloudLibraryGuidance(r){
 const m=r.metadata;if(!m?.platforms.length)return '';
 return '<details style="margin-top:12px"><summary>Platform format guidance</summary><div class="stack" style="margin-top:8px">'+m.platforms.map(p=>cloudGuidanceItem(p,m.format)).join('')+'</div></details>';
}
function cloudComposerGuidance(d){
 const rows=d.targets.map(id=>{const a=acct(id),ref=state.library.find(r=>r.id===(d.mode==='shared'?d.shared:d.individual[id]));return a&&ref?cloudGuidanceItem(a.platform,ref.metadata?.format,a.platform+' / '+a.label):''}).filter(Boolean);
 const chosen=[...new Set(d.targets.map(id=>d.mode==='shared'?d.shared:d.individual[id]))].map(id=>state.library.find(r=>r.id===id)).filter(Boolean);
 const posts=chosen.map(r=>'<div class="card stack"><div class="row between"><strong>'+esc(r.label)+'</strong>'+smallButton('edit-cloud-reference',r.text?'Edit post':'Write post','data-id="'+esc(r.id)+'"')+'</div>'+cloudPost(r,false)+'</div>').join('');
 return posts+(rows.length?'<div class="stack"><h3>Platform format guidance</h3><small>Advisory only. A documented format does not verify media, permissions or account eligibility. These notes do not block planning.</small>'+rows.join('')+'</div>':'');
}
// The stored post, shown wherever someone has to read or copy it.
const smallButton=(act,label,attrs)=>'<button type="button" class="flat" data-act="'+act+'" '+attrs+'>'+label+'</button>';
const safeLink=(url,label)=>/^https:\/\//.test(url||'')?'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+label+'</a>':'';
const copyButton=(r,platform,copy=true)=>textFor(r,platform)&&copy?smallButton('copy-text','Copy text','data-id="'+esc(r.id)+'" data-platform-name="'+esc(platform||'')+'"'):'';
// Puts the "chat with us on WhatsApp" address into a post's link field.
const chatLinkButton=box=>typeof waInfo==='object'&&waInfo.chatLink?'<div class="row"><button type="button" class="flat" data-act="chat-fill" data-box="'+box+'">Use my WhatsApp chat link</button></div>':'';
function snippetPicker(kind,box){
 const list=(state.snippets||[]).filter(x=>x.kind===kind);if(!list.length)return '';
 return '<label>'+(kind==='hashtags'?'Add saved hashtags':'Use a saved first comment')+'<select data-snippet="'+box+'"><option value="">Choose…</option>'+cloudOptions(list.map(x=>[x.id,x.label]),'')+'</select></label>';
}
function commentField(id,value){
 return snippetPicker('comment',id)+'<label>First comment (optional, you post it yourself)<textarea id="'+id+'" rows="2" maxlength="10000">'+esc(value)+'</textarea></label>';
}
const commentButton=r=>r?.comment?smallButton('copy-comment','Copy first comment','data-id="'+esc(r.id)+'"'):'';
const postBox=(text,label='Post text')=>text?'<div class="post-text" tabindex="0" role="group" aria-label="'+esc(label)+'">'+esc(text)+'</div>':'';
// With a platform, that platform's text; without one, the main text and every platform version.
function cloudPost(r,copy=true,platform){
 const own=platform?[]:Object.keys(r?.variants||{});
 if(!r?.link&&!r?.media?.length&&!own.length&&!textFor(r,platform)&&!r?.comment)return '';
 return '<div class="stack post-block">'+postBox(textFor(r,platform))+mediaStrip(r.media,{download:copy})+
  (r.comment?'<small>First comment</small>'+postBox(r.comment,'First comment'):'')+
  '<div class="row">'+copyButton(r,platform,copy)+(copy?commentButton(r):'')+safeLink(r.link,'Open media link')+'</div>'+
  (own.length?'<details><summary>Platform versions ('+own.length+')</summary><div class="stack">'+own.map(p=>'<strong>'+esc(p)+'</strong>'+postBox(r.variants[p],p+' text')+(copy?'<div class="row">'+copyButton(r,p)+'</div>':'')).join('')+'</div></details>':'')+'</div>';
}
// One optional text per platform. Left empty, the platform uses the main text.
function variantFields(names,variants){
 return names.map(p=>{const own=variants[p]||'',max=postLimits[p];return '<details class="variant"'+(own?' open':'')+'><summary>Different text for '+esc(p)+'</summary><label>'+esc(p)+' text (empty uses the main text)<textarea data-variant="'+esc(p)+'" rows="4" maxlength="10000">'+esc(own)+'</textarea></label>'+(max?'<small>Limit '+max+' characters.</small>':'')+'</details>'}).join('');
}
const cleanVariants=v=>Object.fromEntries(Object.entries(v||{}).filter(([,t])=>t.trim()).sort(([a],[b])=>a.localeCompare(b)));
const sameVariants=(a,b)=>JSON.stringify(cleanVariants(a))===JSON.stringify(cleanVariants(b));
async function copyText(value){
 try{await navigator.clipboard.writeText(value);notify('Copied.')}catch{notify('Copying is blocked here. Select the text and copy it.')}
}
function cloudAnalysisLaunch(){
 return '<div class="card stack"><div class="row between"><div><h3>Draft analysis</h3><small>Review a draft before planning. No content is saved or published.</small></div><button data-act="cloud-analyze-draft" class="flat">Analyze draft</button></div></div>';
}
// Kept while the page is open, so closing the window loses neither the draft nor the results.
let analysisForm=null;
function openCloudAnalysis(){
 if(studioBusy)return;
 if(analysisForm){
  dialogContext={kind:'analysis'};$('dialog-content').replaceChildren(analysisForm);$('workspace-dialog').showModal();
  $('cloud-analysis-voice').innerHTML='<option value="">None</option>'+cloudOptions((state.voices||[]).map(v=>[v.id,v.name]),$('cloud-analysis-voice').value);
  return $('cloud-analysis-text').focus();
 }
 const target=draft?.targets?.length===1?acct(draft.targets[0]):null;
 const preferred=target?.platform||'general';
 const reference=target?state.library.find(r=>r.id===(draft.mode==='shared'?draft.shared:draft.individual[target.id])):null;
 const selected=reference?.metadata?.format||'text';
 const options=(values,active)=>Object.entries(values).map(([k,v])=>'<option value="'+esc(k)+'" '+(k===active?'selected':'')+'>'+esc(v)+'</option>').join('');
 dialogContext={kind:'analysis'};
 $('dialog-content').innerHTML='<form id="cloud-analysis-form" class="stack"><h2 id="dialog-title">Analyze a draft</h2><p class="muted">Get editorial feedback and format guidance. Draft text is processed for this request, not saved to your workspace. Avoid confidential or personal details.</p><label>Draft text<textarea id="cloud-analysis-text" rows="6" maxlength="4000" required placeholder="Enter draft text to review"></textarea></label><div class="row">'+analysisActions('cloud-analysis-text')+'</div><label>Platform<select id="cloud-analysis-platform">'+options({general:'General',...Object.fromEntries(platforms.map(p=>[p,p]))},preferred)+'</select></label><label>Content format<select id="cloud-analysis-format">'+options(cloudFormats,selected)+'</select></label><label>Goal<select id="cloud-analysis-goal">'+options({inform:'Inform',educate:'Educate',announce:'Announce',engage:'Engage'},'inform')+'</select></label><label>Brand voice<select id="cloud-analysis-voice"><option value="">None</option>'+cloudOptions((state.voices||[]).map(v=>[v.id,v.name]),'')+'</select></label><fieldset id="cloud-analysis-repurpose" class="checks"><legend>Adapt for platforms (optional)</legend>'+cloudChecks(['LinkedIn','X','Threads','Instagram','Bluesky','Mastodon','Facebook','YouTube'],[])+'</fieldset><label>Compare with an earlier draft (optional)<textarea id="cloud-analysis-compare" rows="3" maxlength="4000"></textarea></label>'+(cloudAnalysisConfig.providerConfigured?'<label class="choice"><input type="checkbox" id="cloud-analysis-ai">Send this draft to the configured AI provider for additional feedback</label><small>Leave unchecked to use server-side rules only.</small>':'<small>Rule-based analysis available. Live AI provider is not configured.</small>')+'<div class="row between"><button type="button" data-dialog-close>Close</button><button type="submit" class="primary">Analyze draft</button></div><div id="cloud-analysis-result" role="status" aria-live="polite"></div></form>';
 analysisForm=$('cloud-analysis-form');
 $('workspace-dialog').showModal();$('cloud-analysis-text').focus();
}
function analysisActions(box,platform=''){
 const attrs='data-box="'+esc(box)+'" data-platform-name="'+esc(platform)+'"';
 return smallButton('copy-draft','Copy',attrs)+smallButton('use-draft','Use as post',attrs);
}
function cloudInsights(r){
 const card=(title,body)=>'<div class="card stack"><h3>'+title+'</h3>'+body+'</div>',li=rows=>'<ul>'+rows.map(x=>'<li>'+x+'</li>').join('')+'</ul>';
 let html='';
 if(r.score)html+=card(esc(r.score.label)+': '+esc(r.score.score)+' / 100','<small>A rule checklist. It does not predict reach or engagement.</small>'+li(r.score.factors.map(f=>'<strong>'+esc(f.label)+'</strong> '+esc(f.points)+'/'+esc(f.max)+' — '+esc(f.note))));
 if(r.duplicate)html+=card('Comparison','<p>'+esc(Math.round(r.duplicate.similarity*100))+'% overlap · '+esc(r.duplicate.label)+'</p>');
 if(r.readability)html+=card('Readability','<p>'+esc(r.readability.averageSentenceWords)+' words per sentence · '+esc(r.readability.longSentences)+' long'+(r.readability.readingEase===null?'':' · reading ease '+esc(r.readability.readingEase))+'</p><small>'+esc(r.readability.note)+'</small>');
 if(r.voiceChecks?.length)html+=card('Brand voice',li(r.voiceChecks.map(c=>'<strong>'+esc(c.label)+'</strong>'+(c.status==='review'?' <span class="tag warn">Review</span>':'')+' '+esc(c.note))));
 if(r.hooks?.length)html+=card('Opening ideas from your own words',li(r.hooks.map(h=>esc(h.text)+'<br><small>'+esc(h.why)+'</small>')));
 if(r.variants?.length)html+=card('Adapted drafts (rule-based, not saved)',r.variants.map((v,i)=>'<label>'+esc(v.platform)+(v.limit?' · limit '+esc(v.limit):'')+'<textarea rows="4" readonly id="cloud-variant-'+i+'">'+esc(v.draft)+'</textarea><small>'+esc(v.notes.join(' '))+'</small></label><div class="row">'+analysisActions('cloud-variant-'+i,v.platform)+'</div>').join(''));
 return html;
}
function renderCloudAnalysis(result){
 const m=result.metrics,a=result.ai,g=result.formatGuidance;
 const mode=result.mode==='ai-assisted'?'AI-assisted analysis':'Rule-based analysis';
 const note=a.status==='failed'?'AI feedback unavailable for this request. Showing rule-based results.':a.status==='unavailable'?'AI provider is not configured. Showing rule-based results.':a.status==='quota-exhausted'?'AI usage limit reached. Showing rule-based results.':a.status==='quota-unavailable'?'AI quota check unavailable. Showing rule-based results.':'';
 const feedback=a.status==='completed'&&a.feedback?'<div class="card stack"><h3>AI editorial feedback</h3><p>'+esc(a.feedback.summary)+'</p><h4>Strengths</h4><ul>'+a.feedback.strengths.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul><h4>Suggested improvements</h4><ul>'+a.feedback.improvements.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></div>':'';
 return '<div class="stack"><h3>'+esc(mode)+'</h3>'+(note?'<p class="muted">'+esc(note)+'</p>':'')+'<div class="grid">'+[['Characters',m.characters],['Words',m.words],['Paragraphs',m.paragraphs],['Hashtags',m.hashtags]].map(([l,n])=>'<div class="card"><small>'+esc(l)+'</small><strong>'+esc(n)+'</strong></div>').join('')+'</div>'+cloudInsights(result)+'<div class="card stack"><h3>Editorial checks</h3>'+result.checks.map(c=>'<div><strong>'+esc(c.label)+'</strong> <span class="tag '+(c.status==='review'?'warn':'neutral')+'">'+esc(c.status==='review'?'Review':'Check')+'</span><p class="muted">'+esc(c.note)+'</p></div>').join('')+'</div><div class="card stack"><h3>Format guidance</h3><span class="tag '+(g.status==='review'?'warn':g.status==='documented'?'good':'neutral')+'">'+esc(cloudGuidanceLabels[g.status])+'</span><p>'+esc(g.note)+'</p></div>'+feedback+'<small>Suggestions only. No engagement prediction, live platform verification, or publishing.</small></div>';
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||b.disabled)return;
 const {act,id,box,platformName}=b.dataset;
 if(!['cloud-analyze-draft','copy-comment','copy-text','copy-draft','use-draft'].includes(act))return;
 e.preventDefault();e.stopImmediatePropagation();
 if(act==='cloud-analyze-draft')return openCloudAnalysis();
 if(act==='copy-comment')return copyText(state.library.find(r=>r.id===id)?.comment||'');
 if(act==='copy-text')return copyText(textFor(state.library.find(r=>r.id===id),platformName));
 const text=$(box).value;
 if(!text.trim())return notify('Write some text first.');
 if(act==='copy-draft')return copyText(text);
 openCloudReference({label:text.trim().split('\n')[0].slice(0,60),text,metadata:{format:'text',stage:'ready',platforms:platforms.includes(platformName)?[platformName]:[]}});
},true);
document.addEventListener('submit',async e=>{
 if(e.target.id!=='cloud-analysis-form')return;
 e.preventDefault();e.stopImmediatePropagation();
 if(studioBusy||!studioReady||dialogContext?.kind!=='analysis')return;
 const result=$('cloud-analysis-result'),input={text:$('cloud-analysis-text').value,platform:$('cloud-analysis-platform').value,format:$('cloud-analysis-format').value,goal:$('cloud-analysis-goal').value,useAi:cloudAnalysisConfig.providerConfigured&&$('cloud-analysis-ai')?.checked===true};
 const voice=state.voices?.find(v=>v.id===$('cloud-analysis-voice').value);
 if(voice){const {id,...rules}=voice;input.voice=rules}
 const compare=$('cloud-analysis-compare').value.trim(),repurposeTo=checkedValues('#cloud-analysis-repurpose');
 if(compare)input.compare=compare;
 if(repurposeTo.length>8)return notify('Choose up to 8 platforms.');
 if(repurposeTo.length)input.repurposeTo=repurposeTo;
 setStudioBusy(true,false);result.textContent='Analyzing draft…';
 try{
  const r=await fetch('/api/analysis',{method:'POST',headers:{Authorization:'Bearer '+STUDIO_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(16000)});
  if(r.status===401)window.studioSignInAgain?.();
  const data=await r.json();if(!r.ok)throw Error(data.error||'Analysis unavailable');
  result.innerHTML=renderCloudAnalysis(data);
 }catch(e){result.textContent=e.message==='Analysis unavailable'?'Analysis unavailable. Try again.':'Unable to analyze this draft. Check the input and your session, then try again.'}
 finally{setStudioBusy(false,false)}
},true);
$('workspace-dialog').addEventListener('close',()=>{
 studioStale=false;
 if(dialogContext?.kind==='analysis')dialogContext=null;
});
library=()=>{
 const refs=state.library;
 return '<div class="card"><div class="row between"><h2>Content library</h2><span class="row"><button data-act="cloud-analyze-draft" class="flat">Analyze draft</button><button data-act="add-reference" class="primary">+ Add content</button></span></div><p class="muted">Posts you can reuse. '+(window.cosLocal?'Attach images or video, or add a link.':'Image and video upload is available only in the app on your own computer.')+'</p><div class="row lib-counts"><span class="tag">'+refs.filter(r=>r.metadata?.stage==='ready').length+' ready to plan</span><span class="tag">'+refs.filter(r=>r.metadata&&r.metadata.stage!=='ready').length+' not ready</span><span class="tag">'+refs.filter(r=>!r.metadata).length+' without details</span></div>'+cloudLibraryFilters(refs)+(refs.length?'<div class="rows">'+refs.map(r=>{
  const m=r.metadata;
  return '<div class="item" data-ref data-search="'+esc((r.label+' '+(m?.category||'')+' '+(m?.platforms.join(' ')||'')+' '+(r.text||'')).toLowerCase())+'" data-platforms="'+esc((m?.platforms||[]).join('|'))+'" data-format="'+esc(m?.format||'')+'" data-stage="'+esc(m?.stage||'')+'" data-category="'+esc(m?.category||'')+'"><div class="item-main">'+(m?.platforms.length?'<div class="row lib-marks">'+m.platforms.slice(0,6).map(p=>icon(p,'mini')).join('')+'</div>':'')+'<h3>'+esc(r.label)+'</h3><p class="item-meta"><span class="tag '+(m?.stage==='ready'?'good':m?'warn':'neutral')+'">'+esc(m?cloudStages[m.stage]:'No details')+'</span> <small>'+esc((m?cloudFormats[m.format]+' · '+(m.category?m.category+' · ':'')+(m.platforms.join(', ')||'Any platform'):'Edit it to add a format and platforms'))+'</small></p>'+cloudPost(r)+cloudLibraryGuidance(r)+'</div><div class="item-actions"><button data-act="use-reference" data-id="'+esc(r.id)+'" '+(r.eligible===false?'disabled':'')+'>Use</button><button data-act="edit-cloud-reference" data-id="'+esc(r.id)+'">Edit</button><button data-act="duplicate-reference" data-id="'+esc(r.id)+'">Duplicate</button><button class="flat" data-act="delete-reference" data-id="'+esc(r.id)+'">Delete</button></div></div>';
 }).join('')+'</div><p class="muted" id="library-none" hidden>Nothing matches these filters.</p>':empty('Nothing here yet. Add your first post.'))+'</div>'+cloudReusables();
};
const libraryFilter={search:'',format:'',stage:'',category:'',platform:''};
const cloudOptions=(entries,selected)=>entries.map(([v,n])=>'<option value="'+esc(v)+'" '+(v===selected?'selected':'')+'>'+esc(n)+'</option>').join('');
function cloudLibraryFilters(refs){
 const categories=[...new Set(refs.map(r=>r.metadata?.category).filter(Boolean))].sort();
 if(!categories.includes(libraryFilter.category))libraryFilter.category='';
 const select=(key,label,entries)=>'<select data-library="'+key+'" aria-label="'+label+'"><option value="">'+label+': all</option>'+cloudOptions(entries,libraryFilter[key])+'</select>';
 return '<div class="toolbar" style="margin-bottom:16px"><input type="search" data-library="search" id="library-search" placeholder="Search name, text or category" aria-label="Search references" value="'+esc(libraryFilter.search)+'">'+select('format','Format',Object.entries(cloudFormats))+select('stage','Status',Object.entries(cloudStages))+select('category','Category',categories.map(c=>[c,c]))+select('platform','Platform',[...new Set(refs.flatMap(r=>r.metadata?.platforms||[]))].sort().map(p=>[p,p]))+'</div>';
}
// Filters hide cards in place so typing never loses focus.
function applyLibraryFilter(){
 let shown=0;const cards=document.querySelectorAll('[data-ref]');
 for(const el of cards){
  const d=el.dataset,match=d.search.includes(libraryFilter.search.trim().toLowerCase())&&['format','stage','category'].every(k=>!libraryFilter[k]||d[k]===libraryFilter[k])&&(!libraryFilter.platform||(d.platforms||'').split('|').includes(libraryFilter.platform));
  el.hidden=!match;if(match)shown++;
 }
 const none=$('library-none');if(none)none.hidden=shown>0||!cards.length;
}
// Each brand keeps its own unfinished post.
const composerKey=()=>'cos-composer-draft'+(window.cosBrand&&window.cosBrand!=='main'?':'+window.cosBrand:'');
// An unfinished post survives a reload. Nothing is written before the workspace has loaded.
function keepComposer(){
 if(!studioReady)return;
 try{if(draft&&(draft.targets.length||draft.shared||draft.time))localStorage.setItem(composerKey(),JSON.stringify({draft,step}));else localStorage.removeItem(composerKey())}catch{}
}
const renderStudio=render;
render=()=>{renderStudio();if(page==='Library')applyLibraryFilter();keepComposer()};
for(const type of ['input','change'])document.addEventListener(type,e=>{const key=e.target.dataset?.library;if(key){libraryFilter[key]=e.target.value;applyLibraryFilter()}});
function cloudReusables(){
 const row=(name,note,actions)=>'<div class="row between"><span><strong>'+esc(name)+'</strong><br><small>'+esc(note)+'</small></span><span class="row">'+actions+'</span></div>';
 const button=(act,id,label)=>'<button data-act="'+act+'" data-id="'+esc(id)+'">'+label+'</button>';
 return '<div class="card stack"><h2>Reusable templates</h2>'+((state.templates||[]).map(t=>row(t.label,cloudFormats[t.metadata.format]+' · '+(t.metadata.platforms.join(', ')||'Any platform'),button('use-template',t.id,'Use')+button('delete-template',t.id,'Delete'))).join('')||empty('Save a reference’s details as a template to reuse them.'))+'</div><div class="card stack"><div class="row between"><h2>Brand voices</h2><button data-act="edit-voice">+ Add voice</button></div>'+((state.voices||[]).map(v=>row(v.name,v.tone+' · up to '+v.maxSentenceWords+' words per sentence',button('edit-voice',v.id,'Edit')+button('delete-voice',v.id,'Delete'))).join('')||empty('A brand voice adds your own rules to draft analysis.'))+'</div>';
}
const splitList=v=>v.split(',').map(x=>x.trim()).filter(Boolean);
function openVoice(v){
 dialogContext={kind:'voice',id:v?.id};
 $('dialog-content').innerHTML='<form id="cloud-voice-form" class="stack"><h2 id="dialog-title">'+(v?'Edit brand voice':'Add brand voice')+'</h2><label>Name<input id="voice-name" maxlength="60" required value="'+esc(v?.name||'')+'"></label><label>Tone<select id="voice-tone">'+cloudOptions([['plain','Plain'],['formal','Formal'],['friendly','Friendly'],['bold','Bold']],v?.tone||'plain')+'</select></label><label>Words or phrases to avoid (comma separated)<input id="voice-avoid" value="'+esc((v?.avoid||[]).join(', '))+'"></label><label>Preferred words or phrases (comma separated)<input id="voice-prefer" value="'+esc((v?.prefer||[]).join(', '))+'"></label><label>Longest sentence, in words<input id="voice-sentence" type="number" min="10" max="60" required value="'+esc(v?.maxSentenceWords??25)+'"></label><label>Most hashtags<input id="voice-hashtags" type="number" min="0" max="30" required value="'+esc(v?.maxHashtags??5)+'"></label><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Save voice</button></div></form>';
 $('workspace-dialog').showModal();$('voice-name').focus();
}
document.addEventListener('submit',async e=>{
 if(e.target.id!=='cloud-voice-form')return;
 e.preventDefault();e.stopImmediatePropagation();
 const voice={name:$('voice-name').value,tone:$('voice-tone').value,avoid:splitList($('voice-avoid').value),prefer:splitList($('voice-prefer').value),maxSentenceWords:Number($('voice-sentence').value),maxHashtags:Number($('voice-hashtags').value)};
 if(await studioRequest({type:'save-voice',id:dialogContext.id,voice})){$('workspace-dialog').close();notify('Brand voice saved.')}
},true);
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b||b.disabled)return;
 const {act,id}=b.dataset;
 if(!['save-template','use-template','delete-template','edit-voice','delete-voice','restore-reference','delete-reference','delete-plan','delete-account'].includes(act))return;
 e.preventDefault();e.stopImmediatePropagation();
 if(act==='edit-voice')return openVoice(state.voices?.find(v=>v.id===id));
 if(act==='use-template'){const t=state.templates.find(x=>x.id===id);if(t)openCloudReference({label:t.label,metadata:t.metadata});return}
 if(act==='save-template'){if(!$('cloud-ref-name').value.trim()||!$('cloud-ref-format').value)return notify('Add a name and format first.');if(await studioRequest({type:'save-template',label:$('cloud-ref-name').value,metadata:cloudMetadataInput()}))notify('Template saved.');return}
 if(act==='restore-reference'){const r=state.library.find(x=>x.id===id);if(await studioRequest({type:act,id,revision:r?.revision,restore:Number(b.dataset.restore)})){$('workspace-dialog').close();notify('Version restored as a new revision.')}return}
 // Deletion needs a second press, which says what else it touches.
 if(!b.dataset.confirm){
  b.dataset.confirm='1';b.textContent='Confirm delete';
  const key={'delete-account':'account','delete-reference':'reference'}[act];
  if(key){
   const used=state.plans.filter(p=>p.targets.some(t=>t[key]===id)),active=used.filter(p=>['review','planned','approved'].includes(p.status)).length;
   const count=used.length+(used.length===1?' plan':' plans');
   b.textContent='Confirm delete ('+count+' affected)';
   notify(active?count+' affected, '+active+' still active. Cancel the active ones first.':count+' affected. Press again to delete.');
  }
  return;
 }
 if(!await studioRequest({type:act,id}))return;
 if(act==='delete-reference'||act==='delete-plan')offerUndo('Deleted.',{type:'undo-delete'});else notify('Deleted.');
},true);
function cloudHistory(r){
 if(!r.history?.length)return '';
 return '<details><summary>Version history</summary><ul class="stack">'+r.history.map(h=>'<li><strong>Revision '+esc(h.revision)+'</strong> · '+esc(h.label)+' · '+esc(fmt(h.at))+(h.metadata?' <button type="button" data-act="restore-reference" data-id="'+esc(r.id)+'" data-restore="'+esc(h.revision)+'">Restore</button>':'')+'</li>').join('')+'</ul></details>';
}
const cloudChecks=(names,chosen)=>names.map(p=>'<label class="choice"><input type="checkbox" value="'+esc(p)+'" '+(chosen.includes(p)?'checked':'')+'>'+esc(p)+'</label>').join('');
const checkedValues=box=>Array.from(document.querySelectorAll(box+' input:checked'),i=>i.value);
function cloudMetadataInput(){
 const category=$('cloud-ref-category').value.trim();
 return {format:$('cloud-ref-format').value,stage:$('cloud-ref-stage').value,platforms:checkedValues('#cloud-ref-platforms'),...(category&&{category})};
}
// A template pre-fills the form as a new, unsaved reference.
function openCloudReference(r){
 const m=r?.metadata;
 dialogContext={kind:'cloud-reference',id:r?.id,revision:r?.revision,media:r?.media||[]};
 const options=(values,selected)=>Object.entries(values).map(([key,name])=>'<option value="'+esc(key)+'" '+(key===selected?'selected':'')+'>'+esc(name)+'</option>').join('');
 $('dialog-content').innerHTML='<form id="cloud-reference-form" class="stack"><h2 id="dialog-title">'+(r?.id?'Edit content reference':'Add content reference')+'</h2><p class="muted">'+(r?.id?'Editing a reference creates a new revision. Plans using an older revision will need review.':'Write the post and say where it is meant to go.')+'</p><label>Name<input id="cloud-ref-name" maxlength="100" required value="'+esc(r?.label||'')+'"></label><label>Post text (optional)<textarea id="cloud-ref-text" rows="7" maxlength="10000">'+esc(r?.text||'')+'</textarea></label>'+snippetPicker('hashtags','cloud-ref-text')+commentField('cloud-ref-comment',r?.comment||'')+variantFields([...new Set([...(m?.platforms||[]),...Object.keys(r?.variants||{}),...state.accounts.map(a=>a.platform)])],r?.variants||{})+mediaField(r?.media||[])+'<label>Media link (optional)<input id="cloud-ref-link" type="url" maxlength="500" placeholder="https://" value="'+esc(r?.link||'')+'"></label>'+chatLinkButton('cloud-ref-link')+'<label>Category (optional)<input id="cloud-ref-category" maxlength="40" value="'+esc(m?.category||'')+'"></label><label>Content format<select id="cloud-ref-format" required><option value="">Choose format</option>'+options(cloudFormats,m?.format)+'</select></label><label>Planning status<select id="cloud-ref-stage">'+options(cloudStages,m?.stage||(draft&&page==='Create Post'?'ready':'draft'))+'</select></label><fieldset id="cloud-ref-platforms" class="checks"><legend>Intended platforms (optional)</legend>'+cloudChecks(platforms,m?.platforms||[])+'</fieldset><small>Leave all unticked for any platform. Ready means ready for planning.</small><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Save reference</button></div>'+(r?.id?cloudHistory(r):'')+'<button type="button" class="flat" data-act="save-template">Save these details as a template</button></form>';
 $('workspace-dialog').showModal();$('cloud-ref-name').focus();
}
createReference=()=>openCloudReference();
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||b.disabled||b.dataset.act!=='edit-cloud-reference')return;
 e.preventDefault();e.stopImmediatePropagation();
 const r=state.library.find(x=>x.id===b.dataset.id);if(r)openCloudReference(r);
},true);
document.addEventListener('submit',async e=>{
 if(e.target.id!=='cloud-reference-form')return;
 e.preventDefault();e.stopImmediatePropagation();
 const c=dialogContext;if(c?.kind!=='cloud-reference')return;
 if(mediaUploading)return notify('Wait for the upload to finish.');
 const metadata=cloudMetadataInput(),old=c.id?state.library.find(x=>x.id===c.id):null;
 const text=$('cloud-ref-text').value,link=$('cloud-ref-link').value.trim(),comment=$('cloud-ref-comment')?.value??old?.comment??'';
 const variants=Object.fromEntries(Array.from(e.target.querySelectorAll?.('[data-variant]')||[],el=>[el.dataset.variant,el.value]));
 const result=await studioRequest({type:c.id?'update-reference':'reference',id:c.id,revision:c.revision,label:$('cloud-ref-name').value,metadata,...(text!==(old?.text||'')&&{text}),...(link!==(old?.link||'')&&{link}),...(comment!==(old?.comment||'')&&{comment}),...(!sameVariants(variants,old?.variants)&&{variants}),...(JSON.stringify(c.media)!==JSON.stringify(old?.media||[])&&{media:c.media})});
 if(result){
  $('workspace-dialog').close();
  const last=state.library.at(-1);
  if(!c.id&&last&&draft&&page==='Create Post'){
   if(draft.mode==='shared'){if(draft.targets.every(id=>cloudReferenceFits(last,acct(id))))draft.shared=last.id}
   // Per account: fill the accounts that have no usable choice yet.
   else for(const id of draft.targets)if(cloudReferenceFits(last,acct(id))&&!cloudReferenceFits(state.library.find(r=>r.id===draft.individual[id]),acct(id)))draft.individual[id]=last.id;
   render();
  }
  notify('Content saved.');
 }
},true);
opts=(value,accountIds=[])=>{
 const refs=state.library.filter(r=>r.eligible!==false&&accountIds.every(id=>cloudReferenceFits(r,acct(id))));
 return '<option value="">'+(refs.length?'Select a content reference':'No matching references')+'</option>'+refs.map(p=>'<option value="'+esc(p.id)+'" '+(p.id===value?'selected':'')+'>'+esc(p.label)+' / '+esc(p.metadata?cloudFormats[p.metadata.format]+' / '+(p.metadata.platforms.join(', ')||'Any platform'):p.type)+'</option>').join('');
};
function cloudPlanningScope(){
 const accounts=state.accounts,availablePlatforms=[...new Set(accounts.map(a=>a.platform))];
 if(filterPlatform!=='all'&&!availablePlatforms.includes(filterPlatform))filterPlatform='all';
 const scoped=accounts.filter(a=>filterPlatform==='all'||a.platform===filterPlatform);
 if(filterAccount!=='all'&&!scoped.some(a=>a.id===filterAccount))filterAccount='all';
 return {
  controls:'<div class="toolbar"><select id="filter-platform" aria-label="Platform"><option value="all">All platforms</option>'+availablePlatforms.map(p=>'<option value="'+esc(p)+'" '+(p===filterPlatform?'selected':'')+'>'+esc(p)+'</option>').join('')+'</select><select id="filter-account" aria-label="Account"><option value="all">All accounts</option>'+scoped.map(a=>'<option value="'+esc(a.id)+'" '+(a.id===filterAccount?'selected':'')+'>'+esc(a.label+' / '+a.platform+(a.enabled?'':' (disabled)'))+'</option>').join('')+'</select></div>',
  accounts:scoped.filter(a=>filterAccount==='all'||a.id===filterAccount)
 };
}
analytics=()=>{
 const scope=cloudPlanningScope();
 const rows=(cloudPlanningInsights?.accounts||[]).filter(r=>scope.accounts.some(a=>a.id===r.id));
 const total=f=>rows.reduce((sum,r)=>sum+f(r),0);
 const open=r=>r.targets.review+r.targets.planned+r.targets.approved+r.targets.changes;
 const group='<div class="card"><div class="row between"><h2>Planned work</h2>'+scope.controls+'</div><p class="muted">Counts come from your plans. A plan for three accounts counts three times.</p></div>';
 if(!cloudPlanningInsights)return group+'<div class="card stack">'+empty('Planning data unavailable until the workspace loads.')+'</div>';
 const stats='<div class="grid report-stats" style="margin-top:14px">'+kpi('Open posts',total(open),'Scheduled or in review')+kpi('Awaiting approval',total(r=>r.targets.review),'One per account')+kpi('Needs attention',total(r=>r.attention),'Changed or past time')+kpi('Drafts',total(r=>r.targets.draft),'No time yet')+'</div>';
 const detail='<div class="card stack report"><h2>Content ready for each account</h2><p class="muted">How much of your library each account can use. “Check format” counts items whose format may not suit that platform.</p>'+(rows.length?'<div class="tablewrap" role="region" aria-label="Planning coverage" tabindex="0"><table><thead><tr><th scope="col">Account</th><th scope="col">Ready content</th><th scope="col">Formats</th><th scope="col">Check format</th><th scope="col">Open posts</th><th scope="col">Needs attention</th></tr></thead><tbody>'+rows.map(r=>{
  const a=scope.accounts.find(x=>x.id===r.id),formats=Object.entries(r.formats).filter(([,n])=>n>0).map(([f,n])=>cloudFormats[f]+': '+n).join(', ');
  return '<tr><td data-label="Account"><span class="who">'+icon(a.platform,'mini')+'<span>'+esc(a.label)+'<br><small>'+esc(a.platform+(a.enabled?'':' · disabled'))+'</small></span></span></td><td data-label="Ready content">'+esc(r.readyReferences)+'</td><td data-label="Formats">'+esc(formats||'None')+'</td><td data-label="Check format">'+esc(r.formatGuidance?.review??0)+'</td><td data-label="Open posts">'+esc(open(r))+'</td><td data-label="Needs attention">'+esc(r.attention)+'</td></tr>';
 }).join('')+'</tbody></table></div>':empty('Add a planning account to see content coverage.'))+'</div>';
 return group+stats+detail+'<p class="muted report-note">No performance data is available from your accounts. Results here are the numbers you enter.</p>';
};
savePlan=async()=>{
 if(!draft?.targets.length)return notify('Choose at least one account.');
 const d=draft,targets=d.targets.map(account=>{const reference=d.mode==='shared'?d.shared:d.individual[account];return {account,reference,revision:state.library.find(r=>r.id===reference)?.revision}});
 if(targets.some(t=>!t.reference||!Number.isSafeInteger(t.revision)))return notify('Choose a current content reference for each account.');
 if(targets.some(t=>!cloudReferenceFits(state.library.find(r=>r.id===t.reference),acct(t.account))))return notify('Choose references ready for planning and intended for each selected platform.');
 const at=d.when==='later'?fromInput(d.time):null;
 if(d.when==='later'&&(!Number.isFinite(at)||at<Date.now()+900000))return notify('Choose a time at least 15 minutes from now.');
 const result=await studioRequest({type:'plan',mode:d.mode,targets,at,when:d.when,approval:d.approval});
 if(result){draft=null;goto(d.when==='draft'?'Overview':d.approval?'Approvals':'Calendar');notify('Plan saved.')}
};
document.addEventListener('submit',async e=>{
 if(e.target.id!=='entry-form')return;
 e.preventDefault();e.stopImmediatePropagation();
 if(!dialogContext)return;
 const c=dialogContext,label=$('entry-name').value;
 const result=await studioRequest({type:c.kind,label,platform:c.platform});
 if(result){$('workspace-dialog').close();if(c.kind==='reference'&&draft&&page==='Create Post'&&draft.mode==='shared'){const last=state.library.filter(r=>!r.id.startsWith('gallery:')).at(-1);if(last)draft.shared=last.id;render()}notify('Saved to your workspace.');
  // Straight on to signing in, when the app can post there.
  const added=c.kind==='account'&&state.accounts.at(-1);if(added&&connectionButton(added))openConnect(added.id)}
},true);
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b||b.disabled)return;
 const a=b.dataset.act;if(!['approve','cancel','restore','read-notifications','clear-notifications'].includes(a))return;
 e.stopImmediatePropagation();e.preventDefault();
 if(!await studioRequest({type:a,id:b.dataset.id}))return;
 if(a==='cancel')offerUndo('Plan cancelled.',{type:'restore',id:b.dataset.id});else notify('Updated.');
},true);
document.addEventListener('change',async e=>{
 const t=e.target;
 let op=null;
 if(t.dataset.enable)op={type:'enable',id:t.dataset.enable,value:t.checked};
 else if(t.id==='pref-timezone')op={type:'preference',key:'timezone',value:t.value};
 else if(t.id==='pref-approval'||t.id==='pref-notifications')op={type:'preference',key:t.id==='pref-approval'?'approval':'notifications',value:t.checked};
 if(!op)return;
 e.stopImmediatePropagation();if(!await studioRequest(op))render();
},true);
$('workspace-dialog').addEventListener('cancel',e=>{if(studioBusy)e.preventDefault()});
// Workflows: a linear step list. Conditions and approvals can jump ahead or stop. Nothing is published.
pages.splice(4,0,['Workflows','⇄','Automate reviews and drafts.']);
names.Workflows=routeNames.Workflows='Workflows';routeNames.Workflows='workflows';
glyphs.Workflows='<circle cx="6" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M8 6h6a4 4 0 0 1 4 4v6"/>';
const stepTypes={condition:'Only continue if…',approval:'Ask for approval',notify:'Add a note to the inbox',message:'Write a message','draft-plan':'Save as a draft post'};
const runLabels={'waiting-approval':'Waiting for approval',completed:'Completed',rejected:'Rejected',failed:'Failed',cancelled:'Cancelled'};
const runChoice={workflow:'',reference:'',account:''};
let flowDraft=null;
const starterSteps=()=>[
 {type:'condition',field:'stage',op:'equals',value:'ready'},
 {type:'approval',label:'Check the content is ready to share'},
 {type:'message',channel:'whatsapp',text:'{reference} is approved for {platform}.'},
 {type:'draft-plan'}
];
// Starting points. Each opens in the editor, so nothing is saved until the user presses Save.
const flowTemplates=[
 ['Review before draft','Checks the content is ready, asks you, then saves a draft post.',starterSteps],
 ['Instagram picture check','For Instagram only: look at the picture and first line on a phone first.',()=>[{type:'condition',field:'platform',op:'equals',value:'Instagram'},{type:'approval',label:'Picture and first line look right on a phone'},{type:'draft-plan'}]],
 ['Video checklist','For videos: a reminder in the inbox, then your approval.',()=>[{type:'condition',field:'format',op:'equals',value:'video'},{type:'notify',text:'Check the length, captions and cover of this video.'},{type:'approval',label:'Length, captions and cover are checked'},{type:'draft-plan'}]]
];
const flowPath=types=>'<ol class="flow-path">'+types.map(([t,extra])=>'<li>'+esc(stepTypes[t])+(extra||'')+'</li>').join('')+'</ol>';
const templateCards=()=>'<div class="templates">'+flowTemplates.map(([name,what,steps],i)=>'<button type="button" class="template" data-act="flow-template" data-index="'+i+'"><strong>'+name+'</strong><small>'+what+'</small>'+flowPath(steps().map(s=>[s.type]))+'</button>').join('')+'</div>';
function flowDefinition(f){
 const id=i=>i<f.steps.length?'s'+(i+1):null;
 return {name:f.name,start:'s1',nodes:f.steps.map((s,i)=>{
  const node={id:id(i),type:s.type},next=id(i+1),otherwise=Number(s.otherwise)>i+1?id(Number(s.otherwise)-1):null;
  if(s.type==='condition')return {...node,field:s.field||'stage',op:s.op||'equals',value:s.value||'',then:next,else:otherwise};
  if(s.type==='approval')return {...node,label:s.label||'',then:next,else:otherwise};
  if(s.type==='notify')return {...node,text:s.text||'',next};
  if(s.type==='message')return {...node,channel:s.channel||'whatsapp',text:s.text||'',next,...((s.channel||'whatsapp')==='whatsapp'&&s.send==='me'&&{send:'me'})};
  return {...node,next};
 }),...(f.schedule?.day&&{schedule:{day:f.schedule.day,time:f.schedule.time,reference:f.schedule.reference,...(f.schedule.account&&{account:f.schedule.account})}})};
}
function flowSteps(w){
 return w.nodes.map(n=>({...n,otherwise:n.else?Number(n.else.slice(1)):''}));
}
function renderFlowDialog(){
 const f=flowDraft,input=(i,key,label,value,max)=>'<label>'+label+'<input data-step-field="'+key+'" data-index="'+i+'" maxlength="'+max+'" required value="'+esc(value||'')+'"></label>';
 const select=(i,key,label,entries,value)=>'<label>'+label+'<select data-step-field="'+key+'" data-index="'+i+'">'+cloudOptions(entries,value)+'</select></label>';
 const otherwise=(s,i,label)=>select(i,'otherwise',label,[['','Stop'],...f.steps.map((x,j)=>[String(j+1),'Jump to step '+(j+1)]).slice(i+1)],String(s.otherwise||''));
 $('dialog-content').innerHTML='<form id="flow-form" class="stack"><h2 id="dialog-title">'+(f.id?'Edit workflow':'New workflow')+'</h2><label>Name<input id="flow-name" maxlength="60" required value="'+esc(f.name)+'"></label>'+f.steps.map((s,i)=>'<fieldset class="card stack"><legend>Step '+(i+1)+'</legend>'+select(i,'type','Step type',Object.entries(stepTypes),s.type)+
  (s.type==='condition'?select(i,'field','If',[['stage','Planning status'],['format','Format'],['platform','Platform'],['category','Category']],s.field)+select(i,'op','Comparison',[['equals','is'],['not-equals','is not']],s.op)+input(i,'value','Value (e.g. ready, video, LinkedIn)',s.value,60)+otherwise(s,i,'If not'):'')+
  (s.type==='approval'?input(i,'label','What should the reviewer check?',s.label,100)+otherwise(s,i,'If rejected'):'')+
  (s.type==='notify'?input(i,'text','Notification text',s.text,200):'')+
  (s.type==='message'?select(i,'channel','Channel',[['whatsapp','WhatsApp'],['email','Email'],['slack','Slack']],s.channel)+input(i,'text','Message ({reference} and {platform} are filled in)',s.text,500)+((s.channel||'whatsapp')==='whatsapp'?select(i,'send','What happens',[['','Show a preview only'],['me','Send to my own WhatsApp number']],s.send||'')+'<small>Sending works only in the app on your computer, with WhatsApp linked in Settings. It is tried for one hour.</small>':'<small>Preview only. Nothing is sent.</small>'):'')+
  '<button type="button" class="flat" data-act="remove-step" data-index="'+i+'" aria-label="Remove step '+(i+1)+'" '+(f.steps.length<2?'disabled':'')+'>Remove step</button></fieldset>').join('')+
  scheduleFields(f.schedule||{})+
  '<button type="button" data-act="add-step" '+(f.steps.length>=20?'disabled':'')+'>+ Add step</button><p id="flow-error" role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Save workflow</button></div></form>';
}
function scheduleFields(s){
 const select=(key,label,entries)=>'<label>'+label+'<select data-schedule="'+key+'"'+(key==='reference'&&s.day?' required':'')+'>'+cloudOptions(entries,s[key]||'')+'</select></label>';
 return '<fieldset class="card stack"><legend>Start by itself</legend>'+select('day','How often',[['','No, I press Run'],['daily','Every day'],...['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((n,i)=>[String(i),'Every '+n])])+
  (s.day?'<label>At<input type="time" data-schedule="time" required value="'+esc(s.time||'')+'"></label>'+select('reference','On this content',[['','Choose content'],...state.library.map(r=>[r.id,r.label])])+select('account','For this account',[['','No account'],...activeAccounts().map(a=>[a.id,a.platform+' · '+a.label])])+'<small>Runs while the app is running on your computer. A start missed by more than an hour is skipped.</small>':'')+'</fieldset>';
}
function openFlow(w,template=flowTemplates[0]){
 flowDraft=w?{id:w.id,name:w.name,steps:flowSteps(w),schedule:w.schedule&&{...w.schedule}}:{name:template[0],steps:template[2]()};
 dialogContext={kind:'flow'};renderFlowDialog();$('workspace-dialog').showModal();$('flow-name').focus();
}
function runCard(run){
 const act=(name,label,cls='')=>'<button class="'+cls+'" data-act="'+name+'" data-id="'+esc(run.id)+'">'+label+'</button>';
 return '<div class="card stack"><div class="row between"><strong>'+esc(run.workflow.name)+' · '+esc(run.context.reference.label)+'</strong><span class="tag '+(run.status==='completed'?'good':run.status==='cancelled'?'neutral':'warn')+'">'+esc(runLabels[run.status])+'</span></div><small>'+esc(fmt(run.created))+'</small><details '+(['waiting-approval','failed'].includes(run.status)?'open':'')+'><summary>History</summary><ol>'+run.history.map(h=>'<li>'+esc(stepTypes[h.type]||h.type)+' — '+esc(h.outcome)+(h.note?': '+esc(h.note):'')+'</li>').join('')+'</ol></details>'+
  (run.previews||[]).map(p=>'<div class="card stack"><span class="tag neutral">'+esc(p.channel)+(p.self?' · for your own number':' preview · not sent')+'</span><p>'+esc(p.text)+'</p></div>').join('')+
  (run.status==='waiting-approval'?'<div class="row">'+act('run-approve','Approve','primary')+act('run-reject','Reject')+act('cancel-run','Cancel run','flat')+'</div>':'')+
  (run.status==='failed'?'<div class="row">'+act('retry-run','Retry with selected account','primary')+act('cancel-run','Cancel run','flat')+'</div>':'')+'</div>';
}
function workflows(){
 const flows=state.workflows||[],runs=state.runs||[];
 const select=(key,label,entries,none)=>'<label>'+label+'<select data-run="'+key+'"><option value="">'+none+'</option>'+cloudOptions(entries,runChoice[key])+'</select></label>';
 return '<div class="two"><section class="card stack"><div class="row between"><h2>Workflows</h2><button class="primary" data-act="new-flow">+ New workflow</button></div>'+
  (flows.map(w=>'<div class="card stack"><strong>'+esc(w.name)+'</strong>'+flowPath(w.nodes.map(n=>[n.type,n.send?' to my WhatsApp':'']))+(w.schedule?'<small>Starts '+(w.schedule.day==='daily'?'every day':'weekly')+' at '+esc(w.schedule.time)+'</small>':'')+'<div class="row"><button data-act="edit-flow" data-id="'+esc(w.id)+'">Edit</button><button class="flat" data-act="delete-flow" data-id="'+esc(w.id)+'">Delete</button></div></div>').join('')||'<p class="muted">A workflow runs the same checks on any content, in order, and stops where you say.</p>')+(flows.length?'<details><summary>Start from a template</summary>'+templateCards()+'</details>':'<h3>Start from a template</h3>'+templateCards())+
  '</section><section class="card stack" style="align-self:start"><h2>Run a workflow</h2>'+select('workflow','Workflow',flows.map(w=>[w.id,w.name]),'Choose a workflow')+select('reference','Content',state.library.map(r=>[r.id,r.label]),'Choose content')+select('account','Account',activeAccounts().map(a=>[a.id,a.platform+' · '+a.label]),'No account')+'<button class="primary" data-act="run-flow" '+(!flows.length||!state.library.length?'disabled':'')+'>Run</button><small>Nothing is published. The only thing that can leave is a step set to message your own WhatsApp number.</small></section></div><div class="card stack" style="margin-top:16px"><h2>Run history</h2>'+(runs.map(runCard).join('')||empty('No runs yet.'))+'</div>';
}
document.addEventListener('change',e=>{
 const t=e.target;
 if(t.dataset.run){runChoice[t.dataset.run]=t.value;return}
 if(t.dataset.schedule&&flowDraft){
  (flowDraft.schedule??={})[t.dataset.schedule]=t.value;
  if(t.dataset.schedule==='day'){renderFlowDialog();document.querySelector('[data-schedule="day"]')?.focus()}
  return;
 }
 const key=t.dataset.stepField;if(!key||!flowDraft)return;
 flowDraft.steps[t.dataset.index][key]=t.value;
 if(key==='type'||key==='channel'){const index=t.dataset.index;flowDraft.name=$('flow-name').value;renderFlowDialog();document.querySelector('[data-step-field="'+key+'"][data-index="'+index+'"]')?.focus()}
},true);
document.addEventListener('input',e=>{const t=e.target;if(flowDraft&&t.dataset.stepField)flowDraft.steps[t.dataset.index][t.dataset.stepField]=t.value;if(flowDraft&&t.id==='flow-name')flowDraft.name=t.value});
document.addEventListener('submit',async e=>{
 if(e.target.id!=='flow-form')return;
 e.preventDefault();e.stopImmediatePropagation();
 if(await studioRequest({type:'save-workflow',id:flowDraft.id,definition:flowDefinition(flowDraft)})){$('workspace-dialog').close();notify('Workflow saved.')}
 else if($('flow-error'))$('flow-error').textContent='Not saved. Check each step and try again.';
},true);
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b||b.disabled)return;
 const {act,id,index}=b.dataset;
 if(!['flow-template','new-flow','edit-flow','delete-flow','add-step','remove-step','run-flow','run-approve','run-reject','retry-run','cancel-run'].includes(act))return;
 e.preventDefault();e.stopImmediatePropagation();
 if(act==='new-flow')return openFlow();
 if(act==='flow-template')return openFlow(null,flowTemplates[index]);
 if(act==='edit-flow')return openFlow(state.workflows.find(w=>w.id===id));
 if(act==='add-step'){flowDraft.steps.push({type:'notify',text:''});renderFlowDialog();return}
 if(act==='remove-step'){flowDraft.steps.splice(Number(index),1);const gone=Number(index)+1;for(const s of flowDraft.steps){const to=Number(s.otherwise);if(to)s.otherwise=to===gone?'':String(to>gone?to-1:to)}renderFlowDialog();return}
 let op;
 if(act==='delete-flow'){if(!b.dataset.confirm){b.dataset.confirm='1';b.textContent='Confirm delete';return}op={type:'delete-workflow',id}}
 else if(act==='run-flow'){if(!runChoice.workflow||!runChoice.reference)return notify('Choose a workflow and content.');op={type:'run-workflow',workflow:runChoice.workflow,reference:runChoice.reference,...(runChoice.account&&{account:runChoice.account})}}
 else if(act==='run-approve'||act==='run-reject')op={type:'decide-run',id,approved:act==='run-approve'};
 else op={type:act,id,...(act==='retry-run'&&runChoice.account&&{account:runChoice.account})};
 if(await studioRequest(op))notify('Workflow updated. Nothing was published.');
},true);

window.startCloudStudio=()=>studioRequest();
// The line under the page title says what can be posted from here.
function drawNotice(){
 const notice=document.querySelector('.notice');if(!notice)return;
 const connected=(typeof postInfo!=='undefined'&&Object.keys(postInfo.connections).length>0)||(typeof postizInfo!=='undefined'&&Object.keys(postizInfo.map).length>0);
 notice.textContent=typeof publisherInfo!=='undefined'&&publisherInfo?.publishing?.enabled?'Approved posts can be sent from Settings.':connected?'Connected accounts can post from here. Post the others yourself, then mark them as posted.':window.cosLocal?'No account is connected yet. Connect one in Settings, or publish each post yourself and mark it as posted.':'Publishing is off. Copy each post, publish it yourself, then mark it as posted here.';
}
