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

