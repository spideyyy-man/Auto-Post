from pathlib import Path
base=Path(__file__).parent
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
def rep(a,b):
 global s
 if s.count(a)!=1:raise RuntimeError(f'{a[:100]} ({s.count(a)})')
 s=s.replace(a,b,1)
rep("import {openLearning,performanceBacktest} from './learning-core.mjs';","import {openLearning,performanceBacktest} from './learning-core.mjs';\nimport {remoteEnabled,connectionCheck,changeRemote,openRemoteLog,remoteDigest} from './remote-controls.mjs';")
rep("const sources=()=>_library??=library(LI),learning=()=>_learning??=openLearning(LI);","const sources=()=>_library??=library(LI),learning=()=>_learning??=openLearning(LI);\nlet _remote;const remoteLog=()=>_remote??=openRemoteLog(LI);")
rep("storageMode:core().authoritative()?'sqlite':'compatibility', operations:","storageMode:core().authoritative()?'sqlite':'compatibility', remoteControl:remoteEnabled(), remoteChanges:remoteLog().list(), operations:")
rep("  if (req.method === 'GET' && url.pathname === '/api/schedule')","  if(req.method==='GET'&&url.pathname==='/api/remote/connection')return json(200,await connectionCheck());\n  if (req.method === 'GET' && url.pathname === '/api/schedule')")
rep("  if(url.pathname==='/api/schedule/settings')","""  if(url.pathname==='/api/remote/prepare'||url.pathname==='/api/remote/confirm'){
    if(!remoteEnabled())return json(409,{error:'Remote controls require direct authorization and explicit enablement.'});
    if(planning||editing||sending!=null)return json(409,{error:'Another operation is running.'});
    const p=find(String(body.key)),operation=body.operation;
    if(!p.status.startsWith('scheduled ')||!['cancel','move'].includes(operation)||+slotDate(p.date,p.time)<Date.now()+30*60e3)return json(409,{error:'Only future schedules more than 30 minutes away may be changed.'});
    const date=operation==='move'?body.date:p.date,time=operation==='move'?body.time:p.time;
    if(!validSlot(date,time))return json(400,{error:'Choose a valid date and time.'});
    if(operation==='move'){
      const policy=validatePolicy({...p,date,time},parseWeek(readWeek()).posts,scheduler().settings());
      if(policy.errors.length)return json(409,{error:policy.errors.join(' ')});
      if(core().monitor().attempts.some(a=>a.slot===date+'T'+time&&a.slot!==p.date+'T'+p.time))return json(409,{error:'Replacement slot has a previous publishing attempt.'});
    }
    const payload={id:p.status.slice(10).trim(),operation,previousAt:p.date+'T'+p.time+':00+05:30',content:p.text,newAt:operation==='move'?date+'T'+time+':00+05:30':null},digest=remoteDigest(payload);
    if(url.pathname==='/api/remote/prepare'){
      const nonce=crypto.randomBytes(24).toString('hex');confirms.set(nonce,{key:'remote:'+p.key,digest,until:Date.now()+120000});
      return json(200,{confirmation:nonce,project:p.project,text:p.text,oldSlot:p.date+' '+p.time+' IST',newSlot:operation==='move'?date+' '+time+' IST':'Remote draft (unscheduled)'});
    }
    const t=confirms.get(body.confirmation);confirms.delete(body.confirmation);
    if(!t||t.key!=='remote:'+p.key||t.until<Date.now()||t.digest!==digest)return json(409,{error:'Remote change confirmation expired or changed.'});
    const id=remoteLog().begin(p.key,payload);
    let result;
    try{result=await changeRemote(payload);}catch(e){result={state:'blocked',detail:e.message};}
    if(['moved','unscheduled'].includes(result.state)){
      try{
        const src=readWeek(),current=parseWeek(src).posts.find(x=>x.key===p.key);
        if(!current||current.status!==p.status||current.text!==p.text||current.date!==p.date||current.time!==p.time)throw Error('Local record changed while remote change was in progress.');
        let next=updatePost(src,p.key,operation==='move'?{date,time}:{status:'remote draft (unscheduled)'});
        if(operation==='move')for(const a of parseWeek(next).posts.filter(x=>x.n===p.n&&x.status==='option'))next=updatePost(next,a.key,{date,time});
        writeWeek(next);scheduler().observe(p.key,{state:operation==='move'?'scheduled':'draft',detail:'Verified remote change',scheduledAt:result.scheduledAt||null});
      }catch(e){result={state:'uncertain',detail:e.message,remoteResult:result};}
    }
    remoteLog().finish(id,result);
    if(!['moved','unscheduled'].includes(result.state))return json(409,{error:result.detail||'Remote change needs reconciliation.'});
    return json(200,state());
  }
  if(url.pathname==='/api/schedule/settings')""")
rep("function doneCard(p,g){","""function remoteControls(p){
 if(!p.status.startsWith('scheduled ')||at(p.date,p.time)<Date.now()+30*60000)return '';
 const date=h('input',{type:'date',value:p.date,'aria-label':'New remote date'}),time=h('input',{type:'time',value:p.time,'aria-label':'New remote time IST'}),err=h('p',{class:'why',role:'status'}),preview=h('div');
 const action=async operation=>{try{const payload={key:p.key,operation,date:date.value,time:time.value},r=await api('/api/remote/prepare',payload);preview.replaceChildren(h('p',{},r.project+' · '+r.oldSlot+' → '+r.newSlot),h('p',{class:'preview'},r.text),h('button',{class:'send',onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{await act('/api/remote/confirm',{...payload,confirmation:r.confirmation},err)}finally{b.disabled=false}}},'Confirm exact remote change'),h('button',{onclick:()=>preview.replaceChildren()},'Back'))}catch(e){err.textContent=e.message}};
 return h('details',{},h('summary',{},'Remote schedule controls'),D.remoteControl?h('div',{},h('p',{class:'why'},'Cancel returns the scheduled post to an unsent remote draft, never deletes a published post.'),h('div',{class:'row'},date,time,h('button',{onclick:()=>action('move')},'Review new time'),h('button',{onclick:()=>action('cancel')},'Review cancellation')),err,preview):h('p',{class:'why'},'Direct credentials and explicit remote-control enablement required.'));
}
function doneCard(p,g){""")
rep("mediaOf(p)),\n  p.status==='skipped'?","mediaOf(p)),remoteControls(p),\n  p.status==='skipped'?")
rep("const data=D.operations||{},settings=data.settings||{},err=h('p',{class:'why',role:'status'});","const data=D.operations||{},settings=data.settings||{},err=h('p',{class:'why',role:'status'}),connection=h('p',{class:'why'},'Connection not checked.');")
rep("h('h2',{},'Operations center'),err,","h('h2',{},'Operations center'),err,h('div',{class:'card'},h('h3',{},'Direct Uplika connection'),h('p',{class:'why'},'Credentials are read from the local environment, never from this dashboard. Remote mutations are disabled until explicitly enabled.'),connection,h('button',{onclick:async()=>{try{const r=await api('/api/remote/connection');connection.textContent=r.state+(r.detail?' · '+r.detail:'')}catch(e){connection.textContent=e.message}}},'Check connection'),...D.remoteChanges.map(x=>h('p',{class:'why'},x.created+' · '+x.post_key+' · '+x.state))),")
p.write_text(s,encoding='utf-8')
for name in ['test_acceptance.mjs','test_browser.mjs','test_upgrade.mjs']:
 p=base/name;s=p.read_text(encoding='utf-8');assert "'extract-document.py']" in s;s=s.replace("'extract-document.py']","'extract-document.py','remote-controls.mjs']");p.write_text(s,encoding='utf-8')
print('Remote unschedule/reschedule controls installed, gated by authorization and explicit enablement')
