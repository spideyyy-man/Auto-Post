from pathlib import Path
import shutil
from datetime import datetime
base=Path(__file__).parent
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
backup=base.parent/'backups'/('overdue-'+datetime.now().strftime('%Y%m%d-%H%M%S'))
backup.mkdir(parents=True,exist_ok=False)
shutil.copy2(p,backup/p.name)
def rep(a,b):
 global s
 if s.count(a)!=1:raise RuntimeError(f'Expected one match: {a[:90]} ({s.count(a)})')
 s=s.replace(a,b,1)
rep("function group(s){if(s.open)return'open';const st=s.lead.locked?s.lead.status:'drafted';if(st.startsWith('scheduled'))return s.at<Date.now()?'out':'scheduled';if(st==='skipped')return'skipped';return'waiting'}","function group(s){if(s.open)return'open';const st=s.lead.locked?s.lead.status:'drafted';if(st.startsWith('scheduled'))return s.at<=Date.now()?'out':'scheduled';if(st==='skipped')return'skipped';if(st==='sending'||st.startsWith('failed')&&!s.lead.actionable)return'recovery';return s.at<=Date.now()?'missed':'waiting'}")
rep("['waiting','Waiting for you'],['open','Open slots']","['waiting','Waiting for you'],['missed','Missed drafts'],['recovery','Scheduling / recovery'],['open','Open slots']")
rep("const now=Date.now(),slots=allSlots(),future=slots.filter(s=>s.at>=now||group(s)==='waiting').sort((x,y)=>x.at-y.at),past=slots.filter(s=>!future.includes(s)).sort((x,y)=>y.at-x.at);\n  return h('div',{},\n    future.length?'':h('p',{},'No slots in the next two weeks.'),\n    ...future.map(s=>s.open?openSlot(s):slotView(s)),\n    past.length?h('h2',{class:'earlier'},'Earlier'):'',...past.map(slotView))","""const slots=allSlots(),future=slots.filter(s=>['open','waiting','scheduled'].includes(group(s))).sort((x,y)=>x.at-y.at),missed=slots.filter(s=>group(s)==='missed').sort((x,y)=>y.at-x.at),recovery=slots.filter(s=>group(s)==='recovery').sort((x,y)=>x.at-y.at),past=slots.filter(s=>['out','skipped'].includes(group(s))).sort((x,y)=>y.at-x.at);
  const section=(label,items,note)=>items.length?h('div',{class:'schedule-section'},h('h2',{class:'earlier'},label),note?h('p',{class:'why'},note):'',...items.map(s=>s.open?openSlot(s):slotView(s))):'';
  return h('div',{},
    h('p',{class:'why'},'Upcoming dates only · '+new Date().toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Kolkata'})+' IST'),
    future.length?section('Upcoming',future):h('p',{},'No upcoming slots.'),
    section('Missed drafts — reschedule',missed,'These dates have passed. Nothing was automatically published. Choose a new time and save.'),
    section('Scheduling / recovery',recovery,'Check the queue or reconcile remote results before trying again.'),
    section('Earlier',past))""")
rep("g==='waiting'?card(s.lead,busy):doneCard(s.lead,g)","['waiting','missed','recovery'].includes(g)?card(s.lead,busy):doneCard(s.lead,g)")
rep("h('span',{class:'tz'},'IST')),when(s.at))","h('span',{class:'tz'},'IST')),group(s)==='missed'?h('span',{class:'chip lock'},'Missed — not sent'):when(s.at))")
rep(".slot.waiting .sbody::before{",".slot.missed .sbody::before,.slot.recovery .sbody::before{border-color:var(--amber);background:var(--amber)}\n.slot.waiting .sbody::before{")
rep("['all','waiting','scheduled','out','skipped','open'].map(v=>","['all','waiting','missed','recovery','scheduled','out','skipped','open'].map(v=>")
# Past dates cannot be chosen for a newly moved draft; unchanged overdue drafts remain editable.
rep("    const conflicts=parseWeek(readWeek()).posts.some(x=>x.n!==p.n","    if(+slotDate(e.date,e.time)<Date.now()+MIN_LEAD_MS)return json(400,{error:'Choose a future time at least 15 minutes away.'});\n    const conflicts=parseWeek(readWeek()).posts.some(x=>x.n!==p.n")
# Existing user-facing refresh timer updates relative text without destroying unsaved edits.
rep("setInterval(()=>document.querySelectorAll('[data-at]').forEach(e=>{e.textContent=rel(+e.dataset.at)}),60000);","""setInterval(()=>{
 document.querySelectorAll('[data-at]').forEach(e=>{e.textContent=rel(+e.dataset.at)});
 if(ui.tab==='next'&&D&&document.querySelector('.slot.waiting [data-at]')){
  const expired=[...document.querySelectorAll('.slot.waiting [data-at]')].some(e=>+e.dataset.at<=Date.now());
  if(expired&&!document.getElementById('rollover-note'))app.prepend(h('p',{id:'rollover-note',class:'banner bad'},'A draft time has passed. Save any edits, then refresh the page to update the upcoming and missed sections.'));
 }
},60000);""")
# prevent old options/skipped entries from occupying a future open slot
rep("const taken=new Set(ps.map(p=>p.date+' '+p.time));","const taken=new Set(ps.filter(p=>p.locked&&p.status!=='skipped').map(p=>p.date+' '+p.time));")
p.write_text(s,encoding='utf-8')
print('Overdue classification and future-date guard installed. Backup: '+str(backup))
