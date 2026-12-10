from pathlib import Path
base=Path(__file__).parent
p=base/'scheduler-core.mjs';s=p.read_text(encoding='utf-8')
def rep(a,b):
 global s
 if s.count(a)!=1:raise RuntimeError(a[:100])
 s=s.replace(a,b,1)
rep(" function latest(key){",""" function armMany(ids){return tx(()=>{for(const id of ids){if(!db.prepare("UPDATE schedule_jobs SET state='queued',updated=? WHERE id=? AND state='unarmed'").run(iso(),id).changes)throw fail('Batch approval changed.');event(id,'queued');}return ids.map(get);});}
 function latest(key){""")
rep("enqueue,arm,latest,get,cancel","enqueue,arm,armMany,latest,get,cancel")
p.write_text(s,encoding='utf-8')
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
rep("  if(url.pathname==='/api/schedule/settings')","""  if(url.pathname==='/api/batch/prepare'||url.pathname==='/api/batch/confirm'){
    if(planning||editing||sending!=null)return json(409,{error:'Another operation is in progress.'});
    if(!Array.isArray(body.keys)||body.keys.length<1||body.keys.length>10||new Set(body.keys).size!==body.keys.length)return json(400,{error:'Select 1–10 distinct drafts.'});
    if(publisherMode()==='rest'&&!publisherConfigured())return json(409,{error:'Direct publisher not configured.'});
    const src=readWeek(),posts=parseWeek(src).posts,selected=body.keys.map(k=>posts.find(p=>p.key===k));
    if(selected.some(p=>!p||!actionable(p.status)))return json(409,{error:'All selected posts must be editable locked drafts.'});
    const errors=[],warnings=[];
    for(const p of selected){
      const policy=validatePolicy(p,posts,scheduler().settings()),quality=checkDraft(p.text,posts.filter(x=>x.key!==p.key));
      errors.push(...checks(p).filter(c=>!c.ok).map(c=>p.project+': '+c.msg),...policy.errors.map(x=>p.project+': '+x),...quality.filter(w=>w.level==='error').map(w=>p.project+': '+w.message));
      warnings.push(...policy.warnings.map(x=>p.project+': '+x),...quality.filter(w=>w.level!=='error').map(w=>p.project+': '+w.message));
    }
    if(errors.length)return json(409,{error:errors.join(' · ')});
    const digests=selected.map(p=>approvalDigest(p)),digest=crypto.createHash('sha256').update(JSON.stringify(digests)).digest('hex');
    if(url.pathname==='/api/batch/prepare'){
      for(const [k,v] of confirms)if(v.until<Date.now())confirms.delete(k);
      const nonce=crypto.randomBytes(24).toString('hex');confirms.set(nonce,{key:'batch',digest,until:Date.now()+120000});
      return json(200,{confirmation:nonce,warnings,posts:selected.map(p=>({key:p.key,project:p.project,text:p.text,date:p.date,time:p.time,files:p.files.map(f=>path.basename(f))}))});
    }
    const token=confirms.get(body.confirmation);confirms.delete(body.confirmation);
    if(!token||token.key!=='batch'||token.until<Date.now()||token.digest!==digest)return json(409,{error:'Batch approval expired or content changed. Review again.'});
    core().monitor();const jobs=[];let next=src,written=false;
    try{
      for(const p of selected){jobs.push(scheduler().enqueue(p,posts,publisherMode(),mediaManifest(p.files)));next=updatePost(next,p.key,{status:'sending'});}
      writeWeek(next);written=true;scheduler().armMany(jobs.map(j=>j.id));
    }catch(e){
      if(!written)for(const j of jobs){try{scheduler().cancel(j.id);}catch{}}
      throw e;
    }
    startScheduleWorker();return json(200,state());
  }
  if(url.pathname==='/api/schedule/settings')""")
rep("function nextTab(){","""function batchPanel(){
 const eligible=D.posts.filter(p=>p.locked&&p.actionable&&at(p.date,p.time)>Date.now()+15*60000),err=h('p',{class:'why',role:'status'}),preview=h('div'),choices=eligible.map(p=>{const input=h('input',{type:'checkbox','aria-label':'Select '+p.project});return {p,input};});
 const button=h('button',{onclick:async()=>{try{const keys=choices.filter(x=>x.input.checked).map(x=>x.p.key);const r=await api('/api/batch/prepare',{keys});preview.replaceChildren(h('h3',{},'Review each approved post'),...r.posts.map(p=>h('div',{class:'card'},h('b',{},p.project+' · '+p.date+' '+p.time+' IST'),h('p',{class:'preview'},p.text),h('p',{class:'why'},p.files.length?p.files.join(', '):'Text only'))),...r.warnings.map(w=>h('p',{class:'why'},w)),h('button',{class:'send',onclick:async e=>{e.currentTarget.disabled=true;try{await act('/api/batch/confirm',{keys,confirmation:r.confirmation},err)}finally{e.currentTarget.disabled=false}}},'Confirm all '+r.posts.length+' exact schedules'),h('button',{onclick:()=>preview.replaceChildren()},'Cancel review'))}catch(e){err.textContent=e.message}}},'Review selected drafts');
 return eligible.length?h('details',{class:'card'},h('summary',{},'Multi-post approval'),h('p',{class:'why'},'Select drafts to review their exact text, files and times together. Each will still be individually verified.'),...choices.map(x=>h('label',{class:'row'},x.input,x.p.project+' · '+x.p.date+' '+x.p.time+' IST')),button,err,preview):'';
}
function nextTab(){""")
rep("    future.length?section('Upcoming',future)","    batchPanel(),future.length?section('Upcoming',future)")
p.write_text(s,encoding='utf-8')
print('Batch approval with one-time review token and atomic queue activation installed')
