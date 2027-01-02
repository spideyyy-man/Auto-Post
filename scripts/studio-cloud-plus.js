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

// Undo stays on screen longer than a message, and can be reached by keyboard.
let undoTimer;
function offerUndo(message,op){
 let bar=$('undo-bar');
 if(!bar){bar=document.createElement('div');bar.id='undo-bar';bar.setAttribute('role','status');document.body.append(bar)}
 bar.innerHTML='<span>'+esc(message)+'</span><button type="button">Undo</button>';bar.hidden=false;
 bar.querySelector('button').onclick=async()=>{bar.hidden=true;if(await studioRequest(op))notify('Undone.')};
 clearTimeout(undoTimer);undoTimer=setTimeout(()=>{bar.hidden=true},20000);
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

// Bulk changes on the Approvals page.
const picked=new Set();
const pickable=p=>p&&!['cancelled','posted'].includes(p.status);
const approvalsBeforeBulk=approvals;
approvals=()=>{
 for(const id of picked)if(!pickable(state.plans.find(p=>p.id===id)))picked.delete(id);
 const html=approvalsBeforeBulk();if(focusedPlanId||!state.plans.some(pickable))return html;
 const bar='<div class="row bulk" role="group" aria-label="Change selected plans"><button type="button" data-act="bulk-all">Select all shown</button><span role="status" id="bulk-count">'+picked.size+' selected</span><button type="button" data-act="bulk-approve">Approve</button><button type="button" data-act="bulk-review">Make review page</button><label class="row">Move by days<input type="number" id="bulk-days" value="7" min="-365" max="365"></label><button type="button" data-act="bulk-move">Move</button><button type="button" class="flat" data-act="bulk-cancel">Cancel plans</button></div>';
 return html.replace('<div class="rows">',m=>bar+m);
};
async function bulk(kind,button){
 let plans=[...picked].map(id=>state.plans.find(p=>p.id===id)).filter(pickable);
 if(!plans.length)return notify('Select one or more plans first.');
 const chosen=plans.length;let ops;
 if(kind==='bulk-approve'){
  plans=plans.filter(p=>p.status==='review'&&!p.stale&&!pastDue(p));
  ops=plans.map(p=>({type:'approve',id:p.id}));
 }else if(kind==='bulk-cancel'){
  if(!button.dataset.confirm){button.dataset.confirm='1';button.textContent='Confirm: cancel '+plural(chosen,'plan');return}
  ops=plans.map(p=>({type:'cancel',id:p.id}));
 }else{
  const days=Number($('bulk-days').value);if(!Number.isInteger(days)||!days||Math.abs(days)>365)return notify('Enter a number of days, such as 7 or -1.');
  const moved=plans.filter(p=>p.when==='later'&&!p.stale).map(p=>[p,Object.fromEntries(p.targets.filter(t=>!t.posted).map(t=>[t.account,onDay(t.at??p.at,nextDays(zoneInput(t.at??p.at).slice(0,10),days))]))]).filter(([,times])=>Object.values(times).every(at=>!planError(at)));
  // The one furthest along the way goes first, so selected plans do not block each other.
  moved.sort(([a],[b])=>days>0?b.at-a.at:a.at-b.at);
  plans=moved.map(([p])=>p);ops=moved.map(([p,times])=>retimeOp(p,times));
 }
 if(!ops.length)return notify('None of the selected plans can be changed this way.');
 if(ops.length>100)return notify('Choose up to 100 plans at a time.');
 if(!await studioRequest({type:'batch',ops}))return;
 picked.clear();render();
 const message=plural(plans.length,'plan')+' changed.'+(chosen>plans.length?' '+(chosen-plans.length)+' skipped.':'');
 if(kind==='bulk-cancel')offerUndo(message,{type:'batch',ops:plans.map(p=>({type:'restore',id:p.id}))});else notify(message);
}

// Saved hashtags and first comments, and spreadsheets, in the Library.
let importFile='',importMode='draft';
const readImport=()=>importPosts(importFile,state,{mode:importMode,zone:userZone(),now:Date.now(),platforms});
function importPreview(){
 if(!importFile)return '';
 const result=readImport();
 if(result.error)return '<p role="alert">'+esc(result.error)+'</p>';
 const good=result.rows.filter(r=>!r.errors.length);
 return '<div class="tablewrap" role="region" aria-label="Import preview" tabindex="0"><table><thead><tr><th scope="col">Row</th><th scope="col">Name</th><th scope="col">Will be saved as</th></tr></thead><tbody>'+result.rows.map(r=>'<tr><td>'+r.line+'</td><td>'+esc(r.name.slice(0,60))+'</td><td>'+(r.errors.length?'<span class="tag warn">'+esc(r.errors.join(' '))+'</span>':esc(r.outcome))+'</td></tr>').join('')+'</tbody></table></div><div class="row"><button type="button" class="primary" data-act="import-run" '+(good.length?'':'disabled')+'>Import '+plural(good.length,'row')+'</button><button type="button" data-act="import-clear">Cancel</button></div>'+(good.length<result.rows.length?'<small>Rows with a problem are left out.</small>':'');
}
function spreadsheetCard(){
 return '<h2>Import and export</h2><div class="row"><button type="button" data-act="csv-template">Download template</button><button type="button" data-act="csv-export">Export plans (CSV)</button></div><label>Import posts from a CSV file<input type="file" id="import-file" accept=".csv,text/csv"></label><label>Import as<select id="import-mode">'+cloudOptions([['draft','Drafts in the library'],['plan','Plans at the given account and time']],importMode)+'</select></label><small>Times are read in '+esc(userZone())+'.'+(state.prefs.approval?' Plans with a time wait for approval.':'')+'</small><div class="stack" id="import-preview">'+importPreview()+'</div>';
}
function snippetCard(){
 return '<div class="row between"><h2>Hashtags and first comments</h2><button type="button" data-act="snippet-edit">+ Add</button></div>'+((state.snippets||[]).map(x=>'<div class="row between"><span><strong>'+esc(x.label)+'</strong> <span class="tag neutral">'+(x.kind==='hashtags'?'Hashtags':'First comment')+'</span><br><small>'+esc(x.text.slice(0,120))+'</small></span><span class="row"><button type="button" data-act="snippet-edit" data-id="'+esc(x.id)+'" aria-label="Edit '+esc(x.label)+'">Edit</button><button type="button" class="flat" data-act="snippet-delete" data-id="'+esc(x.id)+'" aria-label="Delete '+esc(x.label)+'">Delete</button></span></div>').join('')||empty('Save hashtag sets and first comments to reuse them.'));
}
const libraryBeforeExtras=library;
library=()=>libraryBeforeExtras()+sectionCard('snippet-card',snippetCard())+sectionCard('spreadsheet-card',spreadsheetCard());
function openSnippet(x){
 dialogContext={kind:'snippet',id:x?.id};
 $('dialog-content').innerHTML='<form id="snippet-form" class="stack"><h2 id="dialog-title">'+(x?'Edit saved text':'Save text to reuse')+'</h2><label>Name<input id="snippet-label" maxlength="100" required value="'+esc(x?.label||'')+'"></label><label>Kind<select id="snippet-kind">'+cloudOptions([['hashtags','Hashtags'],['comment','First comment']],x?.kind||'hashtags')+'</select></label><label>Text<textarea id="snippet-text" rows="4" maxlength="2200" required>'+esc(x?.text||'')+'</textarea></label><p id="dialog-error" role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Save</button></div></form>';
 $('workspace-dialog').showModal();$('snippet-label').focus();
}
async function runImport(){
 const groups=(readImport().rows||[]).filter(r=>!r.errors.length).map(r=>r.ops);if(!groups.length)return;
 const total=groups.flat().length,before=state.library.length;
 // The file is dropped first, so a second press cannot import it twice.
 importFile='';
 const done=await saveGroups(groups),added=state.library.length-before;
 render();notify(done===total?plural(added,'post')+' imported.':'Stopped after '+plural(added,'post')+'. Import the remaining rows again.');
}

// Results typed or imported for posted items.
function resultsSection(){
 const items=postedItems(state),have=items.filter(x=>x.results),zone=userZone(),title=m=>m[0].toUpperCase()+m.slice(1);
 const num=v=>v===null?'–':esc(v.toLocaleString('en-IN'));
 const table=(name,head,rows)=>'<h3>'+name+'</h3><div class="tablewrap" role="region" aria-label="'+name+'" tabindex="0"><table><thead><tr><th scope="col">'+head+'</th><th scope="col">Posts</th>'+metricNames.map(m=>'<th scope="col">'+title(m)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr><th scope="row">'+esc(r.name)+'</th><td>'+r.n+'</td>'+metricNames.map(m=>'<td>'+num(r[m])+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
 let report='';
 if(have.length){
  const best=bestTimes(have,id=>acct(id)?.platform,zone),hourText=h=>String(h).padStart(2,'0')+':00';
  const liked=averages(have.map(x=>({...x,results:{likes:engagement(x.results)}})),x=>acct(x.account)?.platform||'Removed account').filter(r=>r.likes!==null).map(r=>({name:r.name,value:r.likes})).sort((a,b)=>b.value-a.value);
  report='<p class="muted">Averages per post, from the numbers you entered.</p>'+(liked.length?'<h3>Likes, comments, shares and clicks per post</h3>'+barList(liked):'')+table('By platform','Platform',averages(have,x=>acct(x.account)?.platform||'Removed account'))+table('By account','Account',averages(have,x=>accountName(x.account)))+table('By month','Month',averages(have,x=>wallTime(x.when,zone).slice(0,7)))+
   '<h3>Best times</h3>'+(best.length?best.map(b=>'<p><strong>'+esc(b.platform)+'</strong></p><ul>'+b.rows.map(r=>'<li>'+weekdays[r.day]+' '+hourText(r.hour)+'–'+hourText(r.hour+3)+': '+num(r.average)+' likes, comments, shares and clicks per post ('+r.n+' posts)</li>').join('')+'</ul>').join('')+'<small>From your own posts only, so treat small samples with care. Times are the planned ones, in '+esc(zone)+'.</small>':'<p class="muted">Not enough results yet. A platform needs at least two time slots with 3 posts each.</p>');
 }
 const rows=items.slice(0,30).map(x=>{const name=state.library.find(r=>r.id===x.reference)?.label||'Removed reference';return '<li><span><strong>'+esc(name)+'</strong> <small>'+esc(accountName(x.account)+' · '+fmt(x.when))+(x.results?' · '+esc(metricNames.filter(m=>m in x.results).map(m=>m+' '+x.results[m]).join(', ')):'')+'</small></span><button type="button" data-act="results-edit" data-id="'+esc(x.key)+'" aria-label="'+(x.results?'Edit':'Add')+' results for '+esc(name+', '+accountName(x.account))+'">'+(x.results?'Edit results':'Add results')+'</button></li>'}).join('');
 return sectionCard('results-card','<h2>Results</h2>'+(items.length?'<div class="row"><button type="button" data-act="results-sheet">Download results sheet (CSV)</button><label>Import a filled sheet<input type="file" id="results-file" accept=".csv,text/csv"></label></div><div id="results-problems" role="alert"></div>'+report+'<h3>Posted items</h3><ul class="targets">'+rows+'</ul>'+(items.length>30?'<small>The newest 30 are listed. Use the sheet for older ones.</small>':''):empty('Mark a post as posted, then add its numbers here.')));
}
// Posts per week, four back and three ahead. Solid is posted, outlined is still to go out.
function weekCounts(list,today){
 const first=addDays(weekStart(today),-28);
 return Array.from({length:8},(_,i)=>{const from=addDays(first,7*i),to=addDays(from,7),mine=list.filter(e=>e.at!==null&&dayKey(e.at)>=from&&dayKey(e.at)<to);return {from,posted:mine.filter(e=>e.posted).length,open:mine.filter(e=>!e.posted).length}});
}
const barList=rows=>{const top=Math.max(1,...rows.map(r=>r.value));return '<ul class="bars">'+rows.map(r=>'<li><span class="who">'+icon(r.name,'mini')+'<span>'+esc(r.name)+'</span></span><span class="bar"><i style="width:'+r.value/top*100+'%"></i></span><strong>'+esc(r.value.toLocaleString('en-IN'))+'</strong></li>').join('')+'</ul>'};
function planCharts(){
 const ids=new Set(cloudPlanningScope().accounts.map(a=>a.id)),list=entries().filter(e=>ids.has(e.account)&&(e.posted||e.plan.status!=='draft'));
 if(!list.length)return '';
 const today=dayKey(Date.now()),weeks=weekCounts(list,today),top=Math.max(1,...weeks.map(w=>w.posted+w.open)),name=w=>keyText(w.from,{day:'numeric',month:'short'}),now=weekStart(today);
 const names=[...new Set(list.map(e=>acct(e.account)?.platform).filter(Boolean))].map(p=>({name:p,value:list.filter(e=>acct(e.account)?.platform===p).length})).sort((a,b)=>b.value-a.value);
 return '<div class="two charts"><section class="card stack"><div class="row between"><h2>Posts by week</h2><div class="legend"><span><i class="posted"></i>Posted</span><span><i class="open"></i>To go out</span></div></div><div class="columns" role="group" aria-label="Posts by week">'+weeks.map(w=>{
  const text='Week of '+name(w)+': '+w.posted+' posted, '+w.open+' to go out';
  return '<div class="column'+(w.from===now?' now':'')+'" tabindex="0" role="img" aria-label="'+esc(text)+'" data-tip="'+esc(text)+'"><span class="stackbar" style="height:'+(w.posted+w.open)/top*100+'%">'+(w.posted+w.open?'<b>'+(w.posted+w.open)+'</b>':'')+(w.open?'<i class="open" style="flex-grow:'+w.open+'"></i>':'')+(w.posted?'<i class="posted" style="flex-grow:'+w.posted+'"></i>':'')+'</span><small>'+esc(w.from===now?'This week':name(w))+'</small></div>';
 }).join('')+'</div><details><summary>Show as a table</summary><div class="tablewrap" role="region" aria-label="Posts by week" tabindex="0"><table><thead><tr><th scope="col">Week of</th><th scope="col">Posted</th><th scope="col">To go out</th></tr></thead><tbody>'+weeks.map(w=>'<tr><td>'+esc(name(w))+'</td><td>'+w.posted+'</td><td>'+w.open+'</td></tr>').join('')+'</tbody></table></div></details></section><section class="card stack"><h2>Posts by platform</h2>'+barList(names)+'<small>Planned and posted, all dates.</small></section></div>';
}
const analyticsBeforeResults=analytics;
analytics=()=>analyticsBeforeResults().replace('<div class="card stack report">',m=>planCharts()+m)+resultsSection();
names.Analytics='Reports';
pages.find(p=>p[0]==='Analytics')[2]='What is planned, and how your posts did.';
function openResults(key){
 const x=postedItems(state).find(y=>y.key===key);if(!x)return;
 dialogContext={kind:'results',id:x.plan,account:x.account};
 $('dialog-content').innerHTML='<form id="results-form" class="stack"><h2 id="dialog-title">Results</h2><p class="muted">'+esc(accountName(x.account))+'. Leave a field empty if you do not have the number.</p>'+metricNames.map(m=>'<label>'+m[0].toUpperCase()+m.slice(1)+'<input type="number" min="0" step="1" data-metric="'+m+'" value="'+esc(x.results?.[m]??'')+'"></label>').join('')+'<p id="dialog-error" role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Save</button></div></form>';
 $('workspace-dialog').showModal();
}

document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b||b.disabled)return;
 const {act,id}=b.dataset;
 const actions={
  'next-slot':useNextSlot,
  'slot-delete':async()=>{if(await studioRequest({type:'delete-slot',id}))notify('Removed.')},
  'bulk-all':()=>{for(const box of document.querySelectorAll('[data-pick]')){box.checked=true;picked.add(box.dataset.pick)}$('bulk-count').textContent=picked.size+' selected'},
  'bulk-approve':()=>bulk(act,b),'bulk-move':()=>bulk(act,b),'bulk-cancel':()=>bulk(act,b),
  'duplicate-reference':async()=>{if(await studioRequest({type:'duplicate-reference',id}))notify('Copy added to the library.')},
  'csv-template':()=>download('content-os-import-template.csv',csvText([importColumns,['Example post','Delete this row and add your own.','','','LinkedIn','','','','']])),
  'csv-export':()=>download('content-os-plans-'+dayKey(Date.now())+'.csv',exportPlans(state,userZone())),
  'import-run':runImport,
  'import-clear':()=>{importFile='';render()},
  'snippet-edit':()=>openSnippet(state.snippets?.find(x=>x.id===id)),
  'snippet-delete':async()=>{if(!b.dataset.confirm){b.dataset.confirm='1';b.textContent='Confirm delete';return}if(await studioRequest({type:'delete-snippet',id}))notify('Deleted.')},
  'results-sheet':()=>download('content-os-results-'+dayKey(Date.now())+'.csv',resultsSheet(state,userZone())),
  'results-edit':()=>openResults(id)
 };
 if(!Object.hasOwn(actions,act))return;
 e.preventDefault();e.stopImmediatePropagation();await actions[act]();
},true);
document.addEventListener('change',async e=>{
 const t=e.target;
 if(t.dataset?.pick){t.checked?picked.add(t.dataset.pick):picked.delete(t.dataset.pick);$('bulk-count').textContent=picked.size+' selected'}
 else if(t.id==='repeat'&&draft){draft.repeat=t.value;render()}
 else if(t.id==='repeat-count'&&draft){draft.count=Number(t.value);keepComposer()}
 else if(t.id==='import-mode'){importMode=t.value;$('import-preview').innerHTML=importPreview()}
 else if(t.id==='import-file'){
  const chosen=t.files[0];if(!chosen)return;
  if(chosen.size>1048576)return notify('Choose a CSV file under 1 MB.');
  importFile=await chosen.text();$('import-preview').innerHTML=importPreview();
 }else if(t.id==='results-file'){
  const chosen=t.files[0];if(!chosen)return;
  if(chosen.size>1048576)return notify('Choose a CSV file under 1 MB.');
  const result=importResults(await chosen.text(),state);
  if(result.error)return notify(result.error);
  const done=result.ops.length?await saveGroups(result.ops.map(o=>[o])):0;
  const box=$('results-problems');if(box)box.innerHTML=result.errors.length?'<ul>'+result.errors.slice(0,10).map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'';
  notify('Results saved for '+plural(done,'post')+'.');
 }else if(t.dataset?.snippet){
  const item=state.snippets?.find(x=>x.id===t.value),box=$(t.dataset.snippet);t.value='';
  if(!item||!box)return;
  box.value=item.kind==='hashtags'&&box.value.trim()?box.value.trimEnd()+'\n\n'+item.text:item.text;
  box.dispatchEvent(new Event('input',{bubbles:true}));
 }
});
document.addEventListener('submit',async e=>{
 const form=e.target.id;if(!['slot-form','snippet-form','results-form'].includes(form))return;
 e.preventDefault();e.stopImmediatePropagation();
 let op;
 if(form==='slot-form')op={type:'save-slot',slot:{account:$('slot-account').value,day:Number($('slot-day').value),time:$('slot-time').value}};
 else if(form==='snippet-form')op={type:'save-snippet',id:dialogContext.id,snippet:{label:$('snippet-label').value,kind:$('snippet-kind').value,text:$('snippet-text').value}};
 else op={type:'results',id:dialogContext.id,account:dialogContext.account,results:Object.fromEntries(Array.from(e.target.querySelectorAll('[data-metric]')).filter(el=>el.value!=='').map(el=>[el.dataset.metric,Number(el.value)]))};
 if(await studioRequest(op)){if(form!=='slot-form')$('workspace-dialog').close();notify('Saved.')}
 else if(form!=='slot-form')$('dialog-error').textContent=$('studio-feedback').textContent;
},true);
