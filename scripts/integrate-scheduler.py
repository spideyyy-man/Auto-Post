from pathlib import Path
base=Path(__file__).parent
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
def rep(a,b):
 global s
 if s.count(a)!=1:raise RuntimeError(f'Expected one match: {a[:100]} ({s.count(a)})')
 s=s.replace(a,b,1)
rep("import {publisherMode,publisherConfigured,restSchedule} from './publisher.mjs';","import {publisherMode,publisherConfigured} from './publisher.mjs';\nimport {openScheduler,mediaManifest,scheduleDigest,validatePolicy,suggestions} from './scheduler-core.mjs';")
rep("const studio=()=>_studio??=openStudio(LI);","const studio=()=>_studio??=openStudio(LI);\nlet _scheduler;\nconst scheduler=()=>_scheduler??=openScheduler(LI);")
# Existing stale recovery now respects queue state; worker finalizes after readback.
rep("    if (p.status !== 'sending' || sending === p.n) continue;","""    if (p.status !== 'sending' || sending === p.n) continue;
    const job=scheduler().latest(p.key);
    if(job&&job.slot===p.date+'T'+p.time&&JSON.parse(job.approved).text===p.text){
      if(['unarmed','queued','running','blocked'].includes(job.state))continue;
      let status;
      if(job.state==='cancelled')status='drafted';
      else if(job.state==='scheduled')status=verify(JSON.parse(job.approved),JSON.parse(job.result));
      else if(job.state==='uncertain')status='failed: '+clean(job.error||'Publishing outcome uncertain. Check Uplika before retrying.');
      if(status){writeWeek(updatePost(readWeek(),p.key,{status}));continue;}
    }""")
rep("text: p.text, slot: fmtSlot(p.date, p.time), checks: checks(p), actionable: actionable(p.status), sending: sending === p.n,","text: p.text, slot: fmtSlot(p.date, p.time), checks: checks(p), actionable: actionable(p.status), sending: sending === p.n, scheduleJob:(()=>{const j=scheduler().latest(p.key);return j?scheduler().publicJob(j):null})(),")
rep("brain:b, monitor:core().monitor(), forecasts:","brain:b, monitor:core().monitor(), schedule:scheduler().overview(), forecasts:")
start=s.index('function startSend(p) {');end=s.index('\n// A Claude terminal',start)
s=s[:start]+"""function startScheduleWorker(){
  const child=spawn(process.execPath,[path.join(LI,'scripts','schedule-worker.mjs')],{cwd:LI,stdio:'ignore',windowsHide:true,detached:true});
  child.on('error',e=>{core().event('scheduler-launch-error',e.message);});child.unref();
}
"""+s[end:]
rep("function approvalDigest(p){return crypto.createHash('sha256').update(JSON.stringify({key:p.key,status:p.status,text:p.text,date:p.date,time:p.time,files:p.files.map(f=>{const st=fs.statSync(f);return [f,st.size,st.mtimeMs];})})).digest('hex');}","function approvalDigest(p){return scheduleDigest(p);}")
rep("  if (req.method === 'GET' && url.pathname === '/api/report') return json(200,{report:brainFile('report.md')});","""  if (req.method === 'GET' && url.pathname === '/api/report') return json(200,{report:brainFile('report.md')});
  if (req.method === 'GET' && url.pathname === '/api/schedule') return json(200,scheduler().overview());
  if (req.method === 'GET' && url.pathname === '/api/schedule/suggestions') {
    const p=find(url.searchParams.get('k'));
    return json(200,{slots:suggestions(p,parseWeek(readWeek()).posts,brain().timing,scheduler().settings())});
  }""")
rep("  if(url.pathname==='/api/jobs/cancel')","""  if(url.pathname==='/api/schedule/settings')return json(200,{settings:scheduler().configure(body)});
  if(url.pathname==='/api/schedule/cancel'){
    const job=scheduler().get(String(body.id));if(!job)return json(404,{error:'Job not found.'});
    scheduler().cancel(job.id);settleStale();return json(200,state());
  }
  if(url.pathname==='/api/schedule/wake'){startScheduleWorker();return json(200,scheduler().overview());}
  if(url.pathname==='/api/jobs/cancel')""")
# Guard edit against exact conflicts; allow saving a previously missed draft's unchanged time.
rep("  const e = edit(p, body);\n  switch","""  const e = edit(p, body);
  if((e.date!==p.date||e.time!==p.time)&&url.pathname!=='/api/send'&&url.pathname!=='/api/prepare-send'){
    const conflicts=parseWeek(readWeek()).posts.some(x=>x.n!==p.n&&!['option','skipped'].includes(x.status)&&x.date===e.date&&x.time===e.time);
    if(conflicts)return json(409,{error:'That slot is occupied.'});
  }
  switch""")
rep("      const quality=checkDraft(e.text,parseWeek(readWeek()).posts.filter(x=>x.key!==p.key));","""      const policy=validatePolicy(e,parseWeek(readWeek()).posts,scheduler().settings());
      if(policy.errors.length)return json(409,{error:policy.errors.join(' ')});
      const quality=checkDraft(e.text,parseWeek(readWeek()).posts.filter(x=>x.key!==p.key));
      quality.push(...policy.warnings.map(message=>({level:'warning',message})));""")
rep("      core().reserve(e,parseWeek(readWeek()).posts);\n      writeWeek(updatePost(readWeek(), p.key, { ...e.patch, status: 'sending' }));\n      startSend(find(p.key));","""      core().monitor(); // import previous outbox attempts before transactional reservation
      const manifest=mediaManifest(e.files),job=scheduler().enqueue(e,parseWeek(readWeek()).posts,publisherMode(),manifest);
      try{writeWeek(updatePost(readWeek(),p.key,{...e.patch,status:'sending'}));scheduler().arm(job.id);}
      catch(err){core().event('schedule-arm-error',err.message);throw err;}
      startScheduleWorker();""")
# Don't create a draft into existing slot, already enforced; make locked slot move all alternatives together.
rep("      writeWeek(updatePost(readWeek(), p.key, e.patch));\n      break;\n    case '/api/skip':","""      {let next=updatePost(readWeek(),p.key,e.patch);
      if(p.status!=='option'&&(e.date!==p.date||e.time!==p.time)){
        for(const alt of parseWeek(next).posts.filter(x=>x.n===p.n&&x.status==='option'))next=updatePost(next,alt.key,{date:e.date,time:e.time});
      }
      writeWeek(next);}
      break;
    case '/api/skip':""")
rep("h('p',{},h('span',{class:'spin'}),'Scheduling in Uplika and checking it back. This takes about a minute.')","""h('p',{},p.scheduleJob?'Scheduling queue: '+p.scheduleJob.state:'Scheduling in Uplika and checking the result.'),p.scheduleJob?.error?h('p',{class:'err'},p.scheduleJob.error):'',p.scheduleJob&&['queued','unarmed','blocked'].includes(p.scheduleJob.state)?h('button',{onclick:()=>{if(window.confirm('Cancel this unsent approval?'))act('/api/schedule/cancel',{id:p.scheduleJob.id})}},'Cancel unsent approval'):''""")
# add missed-slot suggestion button in card
rep("  const forecast=D.forecasts?.[p.kind];","""  const forecast=D.forecasts?.[p.kind];
  const alternatives=h('div'),suggest=h('button',{onclick:async()=>{try{const r=await api('/api/schedule/suggestions?k='+encodeURIComponent(p.key));alternatives.replaceChildren(...r.slots.map(s=>h('button',{onclick:()=>{date.value=s.date;time.value=s.time;err.textContent='Suggested slot selected. Save or approve after review.'}},s.date+' '+s.time+' IST')));if(!r.slots.length)alternatives.textContent='No suitable slot under the current rules.'}catch(e){err.textContent=e.message}}},'Suggest new time');""")
# add suggestion controls next to generation/revision
rep("gen,revisionControls(p,ta,err),media,attachments,","suggest,alternatives,gen,revisionControls(p,ta,err),media,attachments,")
# calendar navigation and schedule management, preserving existing test label
start=s.index('function calendarView(){');end=s.index('\nlet composeSeed',start)
s=s[:start]+r"""let calendarOffset=0,calendarMode='fortnight',calendarFilter='all';
function calendarView(){
 const slots=allSlots(),today=new Date(Date.now()+5.5*36e5).toISOString().slice(0,10),base=new Date(Date.parse(today)+calendarOffset*864e5);
 const month=calendarMode==='month',start=month?new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth(),1)):base;
 const pad=month?(start.getUTCDay()+6)%7:0,count=month?Math.ceil((pad+new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate())/7)*7:calendarMode==='week'?7:14;
 const err=h('p',{class:'err',role:'status'}),settings=D.schedule?.settings||{},jobBox=h('div');
 const step=dir=>{if(month){const d=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+dir,1));calendarOffset=Math.round((d-Date.parse(today))/864e5)}else calendarOffset+=dir*(calendarMode==='week'?7:14);render()};
 const nav=h('div',{class:'row'},h('button',{onclick:()=>step(-1)},'Previous'),h('button',{onclick:()=>{calendarOffset=0;render()}},'Today'),h('button',{onclick:()=>step(1)},'Next'),...['week','fortnight','month'].map(mode=>h('button',{'aria-pressed':calendarMode===mode?'true':'false',onclick:()=>{calendarMode=mode;render()}},mode==='fortnight'?'14 days':mode)),...['all','waiting','scheduled','out','skipped','open'].map(v=>h('button',{'aria-pressed':calendarFilter===v?'true':'false',onclick:()=>{calendarFilter=v;render()}},v)));
 const cells=Array.from({length:count},(_,i)=>{
  const date=new Date(+start+(i-pad)*864e5).toISOString().slice(0,10),ss=slots.filter(s=>(s.open?s.date:s.lead.date)===date&&(calendarFilter==='all'||group(s)===calendarFilter));
  const cell=h('div',{class:'card calday','data-date':date,ondragover:e=>{e.preventDefault()},ondrop:async e=>{e.preventDefault();const key=e.dataTransfer.getData('text/plain'),p=D.posts.find(x=>x.key===key);if(!p?.actionable)return;try{const result=await api('/api/save',{key,date,time:p.time});load(result)}catch(ex){err.textContent=ex.message}}},h('b',{},date),...(settings.blackouts||[]).includes(date)?[h('p',{class:'err'},'Blackout')]:[],...ss.map(s=>{
    const text=s.open?s.time+' · Open':s.lead.time+' · '+s.lead.project+' · '+group(s);
    return h('button',{draggable:!s.open&&s.lead.actionable?'true':'false',ondragstart:e=>{if(!s.open)e.dataTransfer.setData('text/plain',s.lead.key)},onclick:()=>{if(s.open){composeSeed={Date:s.date,Time:s.time};ui.tab='compose';render();return}ui.tab='next';ui.status='all';ui.q='';render();document.getElementById('slot-'+s.n)?.scrollIntoView()}},text);
  }),ss.length?'':h('p',{class:'muted'},'No posts'));
  return cell;
 });
 const gap=h('input',{type:'number',min:'0',max:'168',value:settings.minGapHours??12,'aria-label':'Minimum gap hours'}),weekly=h('input',{type:'number',min:'1',max:'14',value:settings.weeklyTarget??3,'aria-label':'Weekly target'}),vacation=h('input',{type:'checkbox','aria-label':'Vacation mode'});vacation.checked=!!settings.vacation;
 const blackout=h('textarea',{'aria-label':'Blackout dates',placeholder:'YYYY-MM-DD, one date per line'});blackout.value=(settings.blackouts||[]).join('\\n');
 const rules=h('details',{class:'card'},h('summary',{},'Scheduling rules'),h('div',{class:'row'},h('label',{},'Minimum gap (hours)',gap),h('label',{},'Weekly target',weekly),h('label',{},vacation,' Pause new schedules')),h('label',{},'Blackout dates',blackout),h('button',{onclick:async()=>{try{await api('/api/schedule/settings',{minGapHours:Number(gap.value),weeklyTarget:Number(weekly.value),vacation:vacation.checked,blackouts:blackout.value.split(/[,\\n]+/).map(x=>x.trim()).filter(Boolean)});await load()}catch(e){err.textContent=e.message}}},'Save scheduling rules'));
 const jobs=D.schedule?.jobs||[];
 return h('div',{},h('h2',{},calendarMode==='fortnight'?'Next 14 days':calendarMode==='week'?'Week calendar':start.toISOString().slice(0,7)+' · Month calendar'),h('p',{class:'muted'},'India Standard Time (IST) · Drag editable drafts to move their date. Remote schedules must be changed in Uplika.'),nav,err,h('div',{class:'calendar'},...cells),rules,h('div',{class:'card'},h('h2',{},'Scheduling queue'),h('p',{},'Worker heartbeat: '+(D.schedule?.heartbeat?.at||'Not yet started')),h('button',{onclick:async()=>{try{await api('/api/schedule/wake',{});await load()}catch(e){err.textContent=e.message}}},'Check queue now'),...jobs.map(j=>h('div',{class:'row'},h('span',{},j.slot+' IST · '+j.project+' · '+j.state),j.error?h('span',{class:'err'},j.error):'', ['queued','unarmed','blocked'].includes(j.state)?h('button',{onclick:()=>{if(window.confirm('Cancel this unsent approval?'))act('/api/schedule/cancel',{id:j.id},err)}},'Cancel unsent approval'):'')),jobs.length?'':h('p',{class:'muted'},'No approved jobs in the new queue yet.')));
}"""+s[end:]
# raw template literal requires escaped newline regex and string
rep("if(composeSeed){project.value=composeSeed.Project||'';context.value=composeSeed['What it is']||'';composeSeed=null;}","if(composeSeed){project.value=composeSeed.Project||'';context.value=composeSeed['What it is']||'';date.value=composeSeed.Date||'';time.value=composeSeed.Time||'';composeSeed=null;}")
# startup wake only if jobs waiting; avoid redundant launches from fixture and never touch production on test import
rep("void studio().pump().catch(e=>console.error('Studio worker:',e.message)); console.log","void studio().pump().catch(e=>console.error('Studio worker:',e.message)); if(scheduler().overview().jobs.some(j=>j.state==='queued'||j.state==='running'))startScheduleWorker(); console.log")
# polling should not wipe editor while heartbeat changes constantly; avoid infinite polling for blocked jobs
rep("d.posts.some(p=>p.status==='sending')","d.posts.some(p=>p.status==='sending'&&(!p.scheduleJob||['queued','running'].includes(p.scheduleJob.state)))")
p.write_text(s,encoding='utf-8')
for name in ['test_acceptance.mjs','test_browser.mjs','test_upgrade.mjs']:
 p=base/name;s=p.read_text(encoding='utf-8')
 if name=='test_upgrade.mjs':
  a="fs.copyFileSync(new URL('./publisher.mjs',import.meta.url),path.join(childDir,'publisher.mjs'));";assert a in s
  s=s.replace(a,a+"\nfor(const f of ['scheduler-core.mjs','schedule-worker.mjs'])fs.copyFileSync(new URL('./'+f,import.meta.url),path.join(childDir,f));")
 else:s=s.replace("'publisher.mjs']","'publisher.mjs','scheduler-core.mjs','schedule-worker.mjs']")
 p.write_text(s,encoding='utf-8')
print('Scheduling integration applied')
