// The Studio backend is the authority; no browser-local data import.
let studioVersion=null,studioBusy=false,studioReady=false;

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
  if(!r.ok){if(r.status===409){const refresh=await fetch('/api/workspace',{headers:{'Authorization':'Bearer '+STUDIO_TOKEN}});if(refresh.ok){const current=await refresh.json();state=current.state;studioVersion=current.version;render()}}throw Error(data.error||'Could not save or load the workspace. Try again.')}
  state=data.state;studioVersion=data.version;studioReady=true;render();
  const notice=document.querySelector('.notice');if(notice)notice.textContent='Studio: private reference library. External gallery and publishing are disabled.';
  return data;
 }catch(e){notify(e.message);return null}finally{setStudioBusy(false,op)}
}
const cloudFormats={text:'Text',image:'Image',video:'Video',carousel:'Carousel',link:'Link',other:'Other'};
const cloudStages={draft:'Draft',ready:'Ready for planning','needs-changes':'Needs changes'};
function cloudReferenceFits(r,a){
 return Boolean(a?.enabled&&r&&r.eligible!==false&&(!r.metadata||(r.metadata.stage==='ready'&&(!r.metadata.platforms.length||r.metadata.platforms.includes(a.platform)))));
}
library=()=>{
 const refs=state.library;
 return '<div class="card"><div class="row between"><h2>Content library</h2><button data-act="add-reference" class="primary">+ Add reference</button></div><p class="muted">Organize references by content format, planning status and intended platforms. Post bodies and media are not stored. Platform selection is your planning preference, not a live platform compatibility check.</p><div class="divider"></div><div class="row" style="margin-bottom:16px"><span class="tag">'+refs.filter(r=>r.metadata?.stage==='ready').length+' ready for planning</span><span class="tag">'+refs.filter(r=>r.metadata&&r.metadata.stage!=='ready').length+' not ready</span><span class="tag">'+refs.filter(r=>!r.metadata).length+' legacy references</span></div>'+(refs.length?'<div class="grid">'+refs.map(r=>{
  const m=r.metadata;
  return '<div class="card"><div class="empty">'+esc(m?cloudFormats[m.format]:'Content reference')+'</div><h3 style="margin-top:12px">'+esc(r.label)+'</h3><small>Revision '+esc(r.revision)+'</small><p><span class="tag '+(m?.stage==='ready'?'good':m?'warn':'neutral')+'">'+esc(m?cloudStages[m.stage]:'Legacy placeholder')+'</span></p><p class="muted">'+esc(m?(m.platforms.join(', ')||'Any planning platform'):'No metadata yet')+'</p><div class="row" style="margin-top:12px"><button data-act="edit-cloud-reference" data-id="'+esc(r.id)+'">Edit details</button><button data-act="use-reference" data-id="'+esc(r.id)+'" '+(r.eligible===false?'disabled':'')+'>Use for a post</button></div></div>';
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
opts=value=>'<option value="">Select a content reference</option>'+state.library.filter(p=>p.eligible!==false).map(p=>'<option value="'+esc(p.id)+'" '+(p.id===value?'selected':'')+'>'+esc(p.label)+' Â· '+esc(p.metadata?cloudFormats[p.metadata.format]+' / '+(p.metadata.platforms.join(', ')||'Any platform'):p.type)+'</option>').join('');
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