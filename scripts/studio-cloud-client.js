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
  const notice=document.querySelector('.notice');if(notice)notice.textContent='Studio Â· '+(data.galleryAvailable?'Content library available':'Content library unavailable')+' Â· Publishing is disabled.';
  return data;
 }catch(e){notify(e.message);return null}finally{setStudioBusy(false,op)}
}
opts=value=>'<option value="">Select a content reference</option>'+state.library.filter(p=>p.eligible!==false).map(p=>'<option value="'+esc(p.id)+'" '+(p.id===value?'selected':'')+'>'+esc(p.label)+' Â· '+esc(p.type)+'</option>').join('');
savePlan=async()=>{
 if(!draft?.targets.length)return notify('Choose at least one account.');
 const d=draft,targets=d.targets.map(account=>{const reference=d.mode==='shared'?d.shared:d.individual[account];return {account,reference,revision:state.library.find(r=>r.id===reference)?.revision}});
 if(targets.some(t=>!t.reference||!Number.isSafeInteger(t.revision)))return notify('Choose a current content reference for each account.');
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