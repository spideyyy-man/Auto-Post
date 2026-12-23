// Loaded last: posting times, spreadsheets, drag to move, bulk changes, undo, saved text and results.
const download=(name,text)=>{const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([String.fromCharCode(0xFEFF)+text],{type:'text/csv'}));link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)};
const plural=(n,word)=>n+' '+word+(n===1?'':'s');
const sectionCard=(id,html)=>'<section class="card stack" id="'+id+'" style="margin-top:16px">'+html+'</section>';
const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
// Sends large changes in several requests; returns how many changes were saved.
async function saveGroups(groups){
 let done=0;
 for(const ops of batches(groups)){if(!await studioRequest({type:'batch',ops}))break;done+=ops.length}
 return done;
}

// Posting times.
function slotCard(){
 const list=[...(state.slots||[])].sort((a,b)=>accountName(a.account).localeCompare(accountName(b.account))||a.day-b.day||a.time.localeCompare(b.time));
 return '<h2>Posting times</h2><p class="muted">Weekly times for each account, in '+esc(userZone())+'. “Use next free time” in the post editor fills them in.</p>'+
  (list.length?'<ul class="targets">'+list.map(x=>{const name=accountName(x.account)+', '+weekdays[x.day]+' '+x.time;return '<li><span>'+esc(name)+'</span><button type="button" class="flat" data-act="slot-delete" data-id="'+esc(x.id)+'" aria-label="Remove '+esc(name)+'">Remove</button></li>'}).join('')+'</ul>':'')+
  (state.accounts.length?'<form id="slot-form" class="row"><label>Account<select id="slot-account">'+cloudOptions(state.accounts.map(a=>[a.id,a.platform+' · '+a.label]),'')+'</select></label><label>Day<select id="slot-day">'+cloudOptions(weekdays.map((d,i)=>[String(i),d]),'1')+'</select></label><label>Time<input type="time" id="slot-time" value="09:00" required></label><button type="submit">Add time</button></form>':empty('Add an account first.'));
}
const settingsBeforeSlots=settings;
settings=()=>settingsBeforeSlots()+sectionCard('slot-card',slotCard());
function useNextSlot(){
 const times=draft.targets.map(id=>[id,nextFreeSlot(state,id,Date.now(),userZone())]),missing=times.filter(([,at])=>at===null);
 if(!times.length||missing.length)return notify('Add posting times in Settings for '+(missing.map(([id])=>accountName(id)).join(', ')||'the chosen accounts')+'.');
 draft.time=zoneInput(times[0][1]);draft.times=Object.fromEntries(times.filter(([,at])=>zoneInput(at)!==draft.time).map(([id,at])=>[id,zoneInput(at)]));
 render();notify('Next free time filled in.');
}
const composerBeforeSlots=composer;
composer=()=>{
 const html=composerBeforeSlots(),d=draft;
 if(step!==2||d.when!=='later')return html;
 const extra='<div class="row"><button type="button" data-act="next-slot">Use next free time</button></div>'+(d.editing?'':'<div class="row"><label>Repeat<select id="repeat">'+cloudOptions([['','Does not repeat'],['week','Every week'],['month','Every month']],d.repeat||'')+'</select></label>'+(d.repeat?'<label>Number of posts<input type="number" id="repeat-count" min="2" max="12" value="'+esc(d.count||4)+'"></label>':'')+'</div>'+(d.repeat?'<small>Each one is saved as its own plan, so you can approve, move or cancel it separately.</small>':''));
 return html.replace('<label class="choice"><input type="checkbox" id="approval"',m=>extra+m);
};

// Moving a plan to other times, used by dragging and by the bulk action. Posted accounts are left alone.
function retimeOp(p,times){
 const left=p.targets.filter(t=>!t.posted),was=t=>times[t.account]??t.at??p.at,first=was(left[0]);
 return {type:'update-plan',id:p.id,mode:p.mode,targets:left.map(t=>({account:t.account,reference:t.reference,revision:state.library.find(r=>r.id===t.reference)?.revision,...(was(t)!==first&&{at:was(t)})})),at:first,when:'later',approval:p.approval};
}
const onDay=(at,day)=>instantOf(day+'T'+zoneInput(at).slice(11),userZone());
let dragged=null;
document.addEventListener('dragstart',e=>{const el=e.target.closest?.('[data-drag]');if(!el)return;dragged=el.dataset.drag;e.dataTransfer.setData('text/plain',dragged);e.dataTransfer.effectAllowed='move'});
document.addEventListener('dragend',()=>{dragged=null});
document.addEventListener('dragover',e=>{if(dragged&&e.target.closest?.('.day[data-day]'))e.preventDefault()});
document.addEventListener('drop',async e=>{
 const cell=e.target.closest?.('.day[data-day]');if(!cell||!dragged)return;
 e.preventDefault();
 const [id,account]=dragged.split('|'),p=state.plans.find(x=>x.id===id),t=p?.targets.find(x=>x.account===account&&!x.posted);dragged=null;
 if(!t)return;
 if(p.stale)return notify('Open this post to change it first.');
 const at=onDay(t.at??p.at,cell.dataset.day);
 if(at===(t.at??p.at))return;
 const bad=planError(at);if(bad)return notify(bad);
 if(await studioRequest(retimeOp(p,{[account]:at})))notify('Moved to '+fmt(at)+'.'+(p.approval?' It needs approval again.':''));
});

let importFile='',importMode='draft';
const readImport=()=>importPosts(importFile,state,{mode:importMode,zone:userZone(),now:Date.now(),platforms});
function importPreview(){
 if(!importFile)return '';
 const result=readImport();
 if(result.error)return '<p role="alert">'+esc(result.error)+'</p>';
 const good=result.rows.filter(r=>!r.errors.length);
 return '<div class="tablewrap" role="region" aria-label="Import preview" tabindex="0"><table><thead><tr><th>Row</th><th>Name</th><th>Will be saved as</th></tr></thead><tbody>'+result.rows.map(r=>'<tr><td>'+r.line+'</td><td>'+esc(r.name.slice(0,60))+'</td><td>'+(r.errors.length?'<span class="tag warn">'+esc(r.errors.join(' '))+'</span>':esc(r.outcome))+'</td></tr>').join('')+'</tbody></table></div><div class="row"><button type="button" class="primary" data-act="import-run" '+(good.length?'':'disabled')+'>Import '+plural(good.length,'row')+'</button><button type="button" data-act="import-clear">Cancel</button></div>'+(good.length<result.rows.length?'<small>Rows with a problem are left out.</small>':'');
}
function spreadsheetCard(){
 return '<h2>Import and export</h2><div class="row"><button type="button" data-act="csv-template">Download template</button><button type="button" data-act="csv-export">Export plans (CSV)</button></div><label>Import posts from a CSV file<input type="file" id="import-file" accept=".csv,text/csv"></label><label>Import as<select id="import-mode">'+cloudOptions([['draft','Drafts in the library'],['plan','Plans at the given account and time']],importMode)+'</select></label><small>Times are read in '+esc(userZone())+'.'+(state.prefs.approval?' Plans with a time wait for approval.':'')+'</small><div class="stack" id="import-preview">'+importPreview()+'</div>';
}
async function runImport(){
 const groups=(readImport().rows||[]).filter(r=>!r.errors.length).map(r=>r.ops);if(!groups.length)return;
 const total=groups.flat().length,before=state.library.length;
 // The file is dropped first, so a second press cannot import it twice.
 importFile='';
 const done=await saveGroups(groups),added=state.library.length-before;
 render();notify(done===total?plural(added,'post')+' imported.':'Stopped after '+plural(added,'post')+'. Import the remaining rows again.');
}

