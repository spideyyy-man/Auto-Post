// The Studio backend is the authority; no browser-local data import.
let studioVersion=null,studioBusy=false,studioReady=false,cloudPlanningInsights=null,cloudPlatformGuidance=null,cloudAnalysisConfig={providerConfigured:false,maxCharacters:4000};

let studioLocked=[],studioPriorFocus=null;
function setStudioBusy(value,op){
 studioBusy=value;
 const view=$('view'),dialog=$('workspace-dialog'),status=$('studio-operation');
 if(view?.setAttribute)view.setAttribute('aria-busy',String(value));
 if(dialog?.setAttribute)dialog.setAttribute('aria-busy',String(value));
 if(status)status.textContent=value?(op?'Saving changesâ€¦':'Loading workspaceâ€¦'):'';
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
 setStudioBusy(true,op);
 try{
  const r=await fetch('/api/workspace',{method:op?'POST':'GET',headers:{'Authorization':'Bearer '+STUDIO_TOKEN,...(op?{'content-type':'application/json'}:{})},...(op?{body:JSON.stringify({op,version:studioVersion})}:{})});
  const data=await r.json();
  if(!r.ok){if(r.status===409){const refresh=await fetch('/api/workspace',{headers:{'Authorization':'Bearer '+STUDIO_TOKEN}});if(refresh.ok){const current=await refresh.json();state=current.state;studioVersion=current.version;cloudPlanningInsights=current.planningInsights;cloudPlatformGuidance=current.platformGuidance;cloudAnalysisConfig=current.analysis||cloudAnalysisConfig;render()}}throw Error(data.error||'Could not save or load the workspace. Try again.')}
  state=data.state;studioVersion=data.version;cloudPlanningInsights=data.planningInsights;cloudPlatformGuidance=data.platformGuidance;cloudAnalysisConfig=data.analysis||cloudAnalysisConfig;studioReady=true;render();
  const notice=document.querySelector('.notice');if(notice)notice.textContent='Studio: private reference library. External gallery and publishing are disabled.';
  return data;
 }catch(e){notify(e.message);return null}finally{setStudioBusy(false,op)}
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
 return rows.length?'<div class="stack"><h3>Platform format guidance</h3><small>Advisory only. A documented format does not verify media, permissions or account eligibility. These notes do not block planning.</small>'+rows.join('')+'</div>':'';
}
function cloudAnalysisLaunch(){
 return '<div class="card stack"><div class="row between"><div><h3>Draft analysis</h3><small>Review a draft before planning. No content is saved or published.</small></div><button data-act="cloud-analyze-draft" class="flat">Analyze draft</button></div></div>';
}
function openCloudAnalysis(){
 if(studioBusy)return;
 const target=draft?.targets?.length===1?acct(draft.targets[0]):null;
 const preferred=target?.platform||'general';
 const reference=target?state.library.find(r=>r.id===(draft.mode==='shared'?draft.shared:draft.individual[target.id])):null;
 const selected=reference?.metadata?.format||'text';
 const options=(values,active)=>Object.entries(values).map(([k,v])=>'<option value="'+esc(k)+'" '+(k===active?'selected':'')+'>'+esc(v)+'</option>').join('');
 dialogContext={kind:'analysis'};
 $('dialog-content').innerHTML='<form id="cloud-analysis-form" class="stack"><h2 id="dialog-title">Analyze a draft</h2><p class="muted">Get editorial feedback and format guidance. Draft text is processed for this request, not saved to your workspace. Avoid confidential or personal details.</p><label>Draft text<textarea id="cloud-analysis-text" rows="6" maxlength="4000" required placeholder="Enter draft text to review"></textarea></label><label>Platform<select id="cloud-analysis-platform">'+options({general:'General',...Object.fromEntries(platforms.map(p=>[p,p]))},preferred)+'</select></label><label>Content format<select id="cloud-analysis-format">'+options(cloudFormats,selected)+'</select></label><label>Goal<select id="cloud-analysis-goal">'+options({inform:'Inform',educate:'Educate',announce:'Announce',engage:'Engage'},'inform')+'</select></label>'+(cloudAnalysisConfig.providerConfigured?'<label class="choice"><input type="checkbox" id="cloud-analysis-ai">Send this draft to the configured AI provider for additional feedback</label><small>Leave unchecked to use server-side rules only.</small>':'<small>Rule-based analysis available. Live AI provider is not configured.</small>')+'<div class="row between"><button type="button" data-dialog-close>Close</button><button type="submit" class="primary">Analyze draft</button></div><div id="cloud-analysis-result" role="status" aria-live="polite"></div></form>';
 $('workspace-dialog').showModal();$('cloud-analysis-text').focus();
}
function renderCloudAnalysis(result){
 const m=result.metrics,a=result.ai,g=result.formatGuidance;
 const mode=result.mode==='ai-assisted'?'AI-assisted analysis':'Rule-based analysis';
 const note=a.status==='failed'?'AI feedback unavailable for this request. Showing rule-based results.':a.status==='unavailable'?'AI provider is not configured. Showing rule-based results.':a.status==='quota-exhausted'?'AI usage limit reached. Showing rule-based results.':a.status==='quota-unavailable'?'AI quota check unavailable. Showing rule-based results.':'';
 const feedback=a.status==='completed'&&a.feedback?'<div class="card stack"><h3>AI editorial feedback</h3><p>'+esc(a.feedback.summary)+'</p><h4>Strengths</h4><ul>'+a.feedback.strengths.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul><h4>Suggested improvements</h4><ul>'+a.feedback.improvements.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></div>':'';
 return '<div class="stack"><h3>'+esc(mode)+'</h3>'+(note?'<p class="muted">'+esc(note)+'</p>':'')+'<div class="grid">'+[['Characters',m.characters],['Words',m.words],['Paragraphs',m.paragraphs],['Hashtags',m.hashtags]].map(([l,n])=>'<div class="card"><small>'+esc(l)+'</small><strong>'+esc(n)+'</strong></div>').join('')+'</div><div class="card stack"><h3>Editorial checks</h3>'+result.checks.map(c=>'<div><strong>'+esc(c.label)+'</strong> <span class="tag '+(c.status==='review'?'warn':'neutral')+'">'+esc(c.status==='review'?'Review':'Check')+'</span><p class="muted">'+esc(c.note)+'</p></div>').join('')+'</div><div class="card stack"><h3>Format guidance</h3><span class="tag '+(g.status==='review'?'warn':g.status==='documented'?'good':'neutral')+'">'+esc(cloudGuidanceLabels[g.status])+'</span><p>'+esc(g.note)+'</p></div>'+feedback+'<small>Suggestions only. No engagement prediction, live platform verification, or publishing.</small></div>';
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||b.disabled||b.dataset.act!=='cloud-analyze-draft')return;
 e.preventDefault();e.stopImmediatePropagation();openCloudAnalysis();
},true);
document.addEventListener('submit',async e=>{
 if(e.target.id!=='cloud-analysis-form')return;
 e.preventDefault();e.stopImmediatePropagation();
 if(studioBusy||!studioReady||dialogContext?.kind!=='analysis')return;
 const result=$('cloud-analysis-result'),input={text:$('cloud-analysis-text').value,platform:$('cloud-analysis-platform').value,format:$('cloud-analysis-format').value,goal:$('cloud-analysis-goal').value,useAi:cloudAnalysisConfig.providerConfigured&&$('cloud-analysis-ai')?.checked===true};
 setStudioBusy(true,false);result.textContent='Analyzing draft…';
 try{
  const r=await fetch('/api/analysis',{method:'POST',headers:{Authorization:'Bearer '+STUDIO_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(16000)});
  const data=await r.json();if(!r.ok)throw Error(data.error||'Analysis unavailable');
  result.innerHTML=renderCloudAnalysis(data);
 }catch(e){result.textContent=e.message==='Analysis unavailable'?'Analysis unavailable. Try again.':'Unable to analyze this draft. Check the input and your session, then try again.'}
 finally{setStudioBusy(false,false)}
},true);
$('workspace-dialog').addEventListener('close',()=>{
 if(dialogContext?.kind==='analysis'){
  $('dialog-content').innerHTML='';dialogContext=null;
 }
});
library=()=>{
 const refs=state.library;
 return cloudAnalysisLaunch()+'<div class="card"><div class="row between"><h2>Content library</h2><button data-act="add-reference" class="primary">+ Add reference</button></div><p class="muted">Organize references by content format, planning status and intended platforms. Post bodies and media are not stored. Platform selection is your planning preference, not a live platform compatibility check.</p><div class="divider"></div><div class="row" style="margin-bottom:16px"><span class="tag">'+refs.filter(r=>r.metadata?.stage==='ready').length+' ready for planning</span><span class="tag">'+refs.filter(r=>r.metadata&&r.metadata.stage!=='ready').length+' not ready</span><span class="tag">'+refs.filter(r=>!r.metadata).length+' legacy references</span></div>'+(refs.length?'<div class="grid">'+refs.map(r=>{
  const m=r.metadata;
  return '<div class="card"><div class="empty">'+esc(m?cloudFormats[m.format]:'Content reference')+'</div><h3 style="margin-top:12px">'+esc(r.label)+'</h3><small>Revision '+esc(r.revision)+'</small><p><span class="tag '+(m?.stage==='ready'?'good':m?'warn':'neutral')+'">'+esc(m?cloudStages[m.stage]:'Legacy placeholder')+'</span></p><p class="muted">'+esc(m?(m.platforms.join(', ')||'Any planning platform'):'No metadata yet')+'</p>'+cloudLibraryGuidance(r)+'<div class="row" style="margin-top:12px"><button data-act="edit-cloud-reference" data-id="'+esc(r.id)+'">Edit details</button><button data-act="use-reference" data-id="'+esc(r.id)+'" '+(r.eligible===false?'disabled':'')+'>Use for a post</button></div></div>';
 }).join('')+'</div>':empty('No references yet. Add one to start planning.'))+'</div>';
};
function openCloudReference(r){
 const m=r?.metadata;
 dialogContext={kind:'cloud-reference',id:r?.id,revision:r?.revision};
 const options=(values,selected)=>Object.entries(values).map(([key,name])=>'<option value="'+esc(key)+'" '+(key===selected?'selected':'')+'>'+esc(name)+'</option>').join('');
 $('dialog-content').innerHTML='<form id="cloud-reference-form" class="stack"><h2 id="dialog-title">'+(r?'Edit content reference':'Add content reference')+'</h2><p class="muted">'+(r?'Editing a reference creates a new revision. Plans using an older revision will need review.':'Add organizing details without storing the post body or media.')+'</p><label>Name<input id="cloud-ref-name" maxlength="100" required value="'+esc(r?.label||'')+'"></label><label>Content format<select id="cloud-ref-format" required><option value="">Choose format</option>'+options(cloudFormats,m?.format)+'</select></label><label>Planning status<select id="cloud-ref-stage">'+options(cloudStages,m?.stage||'draft')+'</select></label><label>Intended platforms (optional)<select id="cloud-ref-platforms" multiple size="5">'+platforms.map(p=>'<option value="'+esc(p)+'" '+(m?.platforms.includes(p)?'selected':'')+'>'+esc(p)+'</option>').join('')+'</select></label><small>Leave all unselected for any platform. Use Ctrl/Command to select multiple or deselect. Ready means ready for planning, not publishing.</small><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Save reference</button></div></form>';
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
 const metadata={format:$('cloud-ref-format').value,stage:$('cloud-ref-stage').value,platforms:Array.from($('cloud-ref-platforms').selectedOptions,o=>o.value)};
 const result=await studioRequest({type:c.id?'update-reference':'reference',id:c.id,revision:c.revision,label:$('cloud-ref-name').value,metadata});
 if(result){
  $('workspace-dialog').close();
  if(!c.id&&draft&&page==='Create Post'&&draft.mode==='shared'){
   const last=state.library.at(-1);
   if(last&&draft.targets.every(id=>cloudReferenceFits(last,acct(id)))){draft.shared=last.id;render();}
  }
  notify('Reference saved. Publishing is disabled.');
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
 const group='<div class="card"><div class="row between"><h2>Planning analytics</h2>'+scope.controls+'</div><p class="muted">Internal workspace activity only. Each planned destination is counted once per account; one shared plan can count for multiple destinations.</p></div>';
 if(!cloudPlanningInsights)return group+'<div class="card stack">'+empty('Planning data unavailable until the workspace loads.')+'</div>';
 const stats='<div class="grid" style="margin-top:14px">'+kpi('Open plan destinations',total(open),'Non-draft, non-cancelled plans')+kpi('Awaiting approval',total(r=>r.targets.review),'Destination reviews')+kpi('Needs attention',total(r=>r.attention),'Changes requested, stale plans or planned times passed')+kpi('Draft destinations',total(r=>r.targets.draft),'Not scheduled')+'</div>';
 const detail='<div class="card stack"><h2>Content coverage by account</h2><p class="muted">Ready references match your intended platforms. Format guidance is advisory and does not verify permissions, media or live compatibility. Legacy placeholders are separate.</p>'+(rows.length?'<div class="tablewrap" role="region" aria-label="Planning coverage" tabindex="0"><table><thead><tr><th>Account</th><th>Ready references</th><th>Legacy</th><th>Ready formats</th><th>Format guidance</th><th>Open destinations</th><th>Needs attention</th></tr></thead><tbody>'+rows.map(r=>{
  const a=scope.accounts.find(x=>x.id===r.id),formats=Object.entries(r.formats).filter(([,n])=>n>0).map(([f,n])=>cloudFormats[f]+': '+n).join(', ');
  return '<tr><td>'+esc(a.label)+'<br><small>'+esc(a.platform+(a.enabled?'':' / disabled'))+'</small></td><td>'+esc(r.readyReferences)+'</td><td>'+esc(r.legacyReferences)+'</td><td>'+esc(formats||'None')+'</td><td>'+esc(r.formatGuidance?.documented??0)+' documented / '+esc(r.formatGuidance?.review??0)+' review / '+esc(r.formatGuidance?.unknown??0)+' unknown</td><td>'+esc(open(r))+'</td><td>'+esc(r.attention)+'</td></tr>';
 }).join('')+'</tbody></table></div>':empty('Add a planning account to see content coverage.'))+'</div>';
 return group+stats+detail+'<div class="card stack"><h2>Live performance</h2>'+empty('Views, impressions, engagement and audience metrics require a live account connection. No performance data is available.')+'</div>';
};
savePlan=async()=>{
 if(!draft?.targets.length)return notify('Choose at least one account.');
 const d=draft,targets=d.targets.map(account=>{const reference=d.mode==='shared'?d.shared:d.individual[account];return {account,reference,revision:state.library.find(r=>r.id===reference)?.revision}});
 if(targets.some(t=>!t.reference||!Number.isSafeInteger(t.revision)))return notify('Choose a current content reference for each account.');
 if(targets.some(t=>!cloudReferenceFits(state.library.find(r=>r.id===t.reference),acct(t.account))))return notify('Choose references ready for planning and intended for each selected platform.');
 const at=d.when==='later'?Date.parse(d.time+'+05:30'):null;
 if(d.when==='later'&&(!Number.isFinite(at)||at<Date.now()+900000))return notify('Choose a time at least 15 minutes from now (IST).');
 const result=await studioRequest({type:'plan',mode:d.mode,targets,at,when:d.when,approval:d.approval});
 if(result){draft=null;goto(d.when==='draft'?'Overview':d.approval?'Approvals':'Calendar');notify('Plan saved. Publishing is disabled.')}
};
document.addEventListener('submit',async e=>{
 if(e.target.id!=='entry-form')return;
 e.preventDefault();e.stopImmediatePropagation();
 if(!dialogContext)return;
 const c=dialogContext,label=$('entry-name').value;
 const result=await studioRequest({type:c.kind,label,platform:c.platform});
 if(result){$('workspace-dialog').close();if(c.kind==='reference'&&draft&&page==='Create Post'&&draft.mode==='shared'){const last=state.library.filter(r=>!r.id.startsWith('gallery:')).at(-1);if(last)draft.shared=last.id;render()}notify('Saved to your workspace.')}
},true);
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b||b.disabled)return;
 const a=b.dataset.act;if(!['approve','changes','cancel','read-notifications'].includes(a))return;
 e.stopImmediatePropagation();e.preventDefault();
 if(await studioRequest({type:a,id:b.dataset.id}))notify('Review updated. Nothing has been published.');
},true);
document.addEventListener('change',async e=>{
 const t=e.target;
 let op=null;
 if(t.dataset.enable)op={type:'enable',id:t.dataset.enable,value:t.checked};
 else if(t.id==='pref-approval'||t.id==='pref-notifications')op={type:'preference',key:t.id==='pref-approval'?'approval':'notifications',value:t.checked};
 if(!op)return;
 e.stopImmediatePropagation();if(!await studioRequest(op))render();
},true);
$('workspace-dialog').addEventListener('cancel',e=>{if(studioBusy)e.preventDefault()});
window.startCloudStudio=()=>studioRequest();