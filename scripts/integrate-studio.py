from pathlib import Path
base=Path(__file__).parent
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
def rep(a,b):
 global s
 if s.count(a)!=1: raise RuntimeError(f'Expected one match: {a[:100]} ({s.count(a)})')
 s=s.replace(a,b,1)
rep("import {openCore, generate} from './upgrade-core.mjs';","import {openCore} from './upgrade-core.mjs';\nimport {openStudio,checkDraft} from './studio-core.mjs';")
rep("const core=()=>_core??=openCore(LI);","const core=()=>_core??=openCore(LI);\nlet _studio;\nconst studio=()=>_studio??=openStudio(LI);")
rep("function writeWeek(src) { core().write('week.md',src,parseWeek); }","""function writeWeek(src) {
  const previous=new Map(parseWeek(readWeek()).posts.map(p=>[p.key,p]));
  core().write('week.md',src,parseWeek);
  for(const p of parseWeek(src).posts){const old=previous.get(p.key);if(!old||old.text!==p.text){if(old)studio().version(p.key,'draft',old.text);studio().version(p.key,'draft',p.text);}}
}""")
rep("brain:b, monitor:core().monitor(), forecasts:","brain:b, monitor:core().monitor(), forecasts:")
rep("  if (req.method === 'GET' && url.pathname === '/api/report') return json(200,{report:brainFile('report.md')});","""  if (req.method === 'GET' && url.pathname === '/api/report') return json(200,{report:brainFile('report.md')});
  if (req.method === 'GET' && url.pathname === '/api/studio') return json(200,studio().overview());
  if (req.method === 'GET' && url.pathname === '/api/job') {const j=studio().get(url.searchParams.get('id'));return json(j?200:404,j||{error:'Job not found.'});}
  if (req.method === 'GET' && url.pathname === '/api/versions') {const p=find(url.searchParams.get('k'));return json(200,{versions:studio().versions(p.key)});}
""")
rep("  if (planning) return json(409, { error: 'The local planner is writing suggestions. Try again shortly.' });","""  if(url.pathname==='/api/jobs/cancel')return json(200,studio().cancel(body.id));
  if(url.pathname==='/api/jobs/write')return json(202,studio().submit('write',{provider:body.provider||'auto',context:body.context}));
  if(url.pathname==='/api/jobs/vision'){
    const p=find(String(body.key)),i=Number(body.index);
    if(!Number.isInteger(i)||i<0||i>=p.files.length)return json(400,{error:'Choose an attached image.'});
    const f=fs.realpathSync(p.files[i]),dir=fs.realpathSync(path.join(LI,'data','uploads'));
    const rel=path.relative(dir,f);
    if(rel.startsWith('..')||path.isAbsolute(rel)||!fs.statSync(f).isFile()||fs.statSync(f).size>5*1024*1024||!['.png','.jpg','.jpeg','.webp'].includes(path.extname(f).toLowerCase()))return json(400,{error:'Vision accepts dashboard-uploaded PNG, JPEG or WebP images up to 5 MB.'});
    return json(202,studio().submit('vision',{file:f}));
  }
  if(url.pathname==='/api/studio/backup')return json(200,await studio().snapshot());
  if(url.pathname==='/api/studio/scan')return json(200,{projects:studio().scan(brain().projects,path.resolve(LI,'..','..'))});
  if(url.pathname==='/api/quality'){
    const text=String(body.text??''),other=parseWeek(readWeek()).posts.filter(p=>p.key!==body.key);
    return json(200,{warnings:checkDraft(text,other)});
  }
  if (planning) return json(409, { error: 'The local planner is writing suggestions. Try again shortly.' });""")
rep("    return json(200,await generate({provider:body.provider,context,style:brainFile('style.md'),root:LI,event:core().event}));","""    const j=studio().submit('write',{provider:body.provider||'auto',context});
    let result=j;while(['queued','running'].includes(result.state)){await new Promise(r=>setTimeout(r,500));result=studio().get(j.id);}
    return result.state==='succeeded'?json(200,result.result):json(503,{error:result.error||'Writing job did not finish.'});""")
rep("    case '/api/save':","""    case '/api/restore-version': {
      if(!actionable(p.status))return json(409,{error:'Post is not editable.'});
      const v=studio().versions(p.key).find(v=>v.id===Number(body.id));
      if(!v||/^## /m.test(v.body)||v.body.length>3000)return json(400,{error:'Revision not available or invalid.'});
      writeWeek(updatePost(readWeek(),p.key,{text:v.body}));break;
    }
    case '/api/save':""")
rep("      for(const [k,v] of confirms)if(v.until<Date.now()||v.key===p.key)confirms.delete(k);","""      const quality=checkDraft(e.text,parseWeek(readWeek()).posts.filter(x=>x.key!==p.key));
      if(quality.some(w=>w.level==='error'))return json(400,{error:quality.filter(w=>w.level==='error').map(w=>w.message).join('; ')});
      for(const [k,v] of confirms)if(v.until<Date.now()||v.key===p.key)confirms.delete(k);""")
rep("      core().reserve(e,parseWeek(readWeek()).posts);","""      const quality=checkDraft(e.text);
      if(quality.some(w=>w.level==='error'))return json(400,{error:quality.filter(w=>w.level==='error').map(w=>w.message).join('; ')});
      core().reserve(e,parseWeek(readWeek()).posts);""")
rep("return json(200,{confirmation:nonce});","return json(200,{confirmation:nonce,warnings:quality});")
rep("const d=D,tabs=[['next','Next posts'],['calendar','Calendar'],['compose','Compose'],['ideas','Ideas'],['posted','Posted'],['monitor','Monitor']];","const d=D,tabs=[['next','Next posts'],['calendar','Calendar'],['compose','Compose'],['ideas','Ideas'],['posted','Posted'],['studio','AI Studio'],['monitor','Monitor']];")
# look for actual ternary
if "ui.tab==='compose'?composeView():monitorView()" in s:
 rep("ui.tab==='compose'?composeView():monitorView()","ui.tab==='compose'?composeView():ui.tab==='studio'?studioView():monitorView()")
elif "ui.tab==='compose'?composeView():ui.tab==='monitor'?monitorView()" in s:
 rep("ui.tab==='compose'?composeView():ui.tab==='monitor'?monitorView()","ui.tab==='compose'?composeView():ui.tab==='studio'?studioView():ui.tab==='monitor'?monitorView()")
else:
 a="ui.tab==='calendar'?calendarView():ui.tab==='compose'?composeView():monitorView()"
 if a not in s: print([l for l in s.splitlines() if "composeView()" in l][:3]);raise RuntimeError('render branch not found')
 rep(a,"ui.tab==='calendar'?calendarView():ui.tab==='compose'?composeView():ui.tab==='studio'?studioView():monitorView()")
start=s.index('function generator(ta,context,err){');end=s.index('\nfunction mediaControls',start)
s=s[:start]+r"""async function waitJob(job,err){
  while(['queued','running'].includes(job.state)){
    err.textContent='AI job '+job.state+' · saved in job history';await new Promise(r=>setTimeout(r,1000));job=await api('/api/job?id='+encodeURIComponent(job.id));
  }
  if(job.state!=='succeeded')throw new Error(job.error||'Job '+job.state);
  return job.result;
}
function generator(ta,context,err){
  const select=providerSelect(),button=h('button',{onclick:async()=>{button.disabled=true;button.textContent='Generating…';err.textContent='';try{const job=await api('/api/jobs/write',{provider:select.value,context:context()});const r=await waitJob(job,err);ta.value=r.text;ta.dispatchEvent(new Event('input'));err.textContent='Draft generated with '+r.provider+'. Review factual accuracy and save.'}catch(e){err.textContent=e.message}finally{button.disabled=false;button.textContent='Generate draft'}}},'Generate draft');
  const quality=h('button',{onclick:async()=>{try{const r=await api('/api/quality',{text:ta.value});err.textContent=r.warnings.length?r.warnings.map(w=>w.message).join(' · '):'No rule-based warnings. Review facts manually.'}catch(e){err.textContent=e.message}}},'Check quality');
  return h('div',{class:'row'},select,button,quality);
}
function revisionControls(p,ta,err){
 const box=h('div');
 return h('div',{},h('button',{onclick:async()=>{try{const r=await api('/api/versions?k='+encodeURIComponent(p.key));box.replaceChildren(...r.versions.map(v=>h('details',{},h('summary',{},v.created+' · '+v.kind),h('p',{class:'preview'},v.body),h('button',{onclick:()=>{ta.value=v.body;ta.dispatchEvent(new Event('input'));err.textContent='Revision loaded into editor; save to keep it.'}},'Use this text'))));if(!r.versions.length)box.textContent='No saved revisions yet.'}catch(e){err.textContent=e.message}}},'Version history'),box);
}
function studioView(){
 const body=h('div'),err=h('p',{class:'err',role:'status'});
 async function refresh(){
  try{
   const m=await api('/api/studio');
   body.replaceChildren(h('div',{class:'card'},h('h2',{},'Provider health'),h('p',{},'Available RAM: '+m.freeRamMB+' MB · schema '+m.schema),...['agy','ollama','claude'].map(name=>{const p=m.providers.find(x=>x.provider===name);return h('p',{},name+' · '+(p?p.state+' · '+p.detail:'Not tested yet')+(p&&p.cooldown_until>Date.now()?' · cooldown active':''))})),
    h('div',{class:'card'},h('h2',{},'AI jobs'),...m.jobs.map(j=>h('details',{},h('summary',{},j.kind+' · '+j.state+' · '+j.created),j.error?h('p',{class:'err'},j.error):'',j.result?h('p',{class:'preview'},j.result.text||'Completed'):'',j.state==='queued'?h('button',{onclick:async()=>{try{await api('/api/jobs/cancel',{id:j.id});await refresh()}catch(e){err.textContent=e.message}}},'Cancel queued job'):''))),
    h('div',{class:'card'},h('h2',{},'Project intelligence'),h('p',{},'Read-only scan of curated project Git metadata. No automatic publishing.'),...m.projectObservations.map(p=>h('p',{},p.project+' · '+p.date+' · '+p.commit+(p.changed?' · newer commit':''))),h('button',{onclick:async()=>{try{await api('/api/studio/scan',{});await refresh()}catch(e){err.textContent=e.message}}},'Scan projects')),
    h('div',{class:'card'},h('h2',{},'Database snapshots'),h('p',{},m.versions+' saved draft revisions. Snapshots cover SQLite, not uploaded files.'),...m.backups.map(b=>h('p',{},b.name+' · '+b.integrity+' · '+b.bytes+' bytes')),h('button',{onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{const r=await api('/api/studio/backup',{});err.textContent='Verified snapshot '+r.name;await refresh()}catch(e){err.textContent=e.message}finally{b.disabled=false}}},'Create verified backup')));
  }catch(e){err.textContent=e.message}
 }
 void refresh();return h('div',{},h('div',{class:'row'},h('button',{onclick:refresh},'Refresh studio')),err,body);
}"""+s[end:]
rep("const gen=generator(ta,()=>p.project+'\\\\n'+ta.value,err);","const gen=generator(ta,()=>p.project+'\\\\n'+ta.value,err);")
# Add controls to existing generator row on individual post
rep("const forecast=D.forecasts?.[p.kind];","const forecast=D.forecasts?.[p.kind];")
rep("count),gen,media,attachments,","count),gen,revisionControls(p,ta,err),media,attachments,")
rep("h('span',{},f.name),h('button',{onclick:async()=>{try{await api('/api/save',vals());","h('span',{},f.name),f.type==='image'?h('button',{onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{const j=await api('/api/jobs/vision',{key:p.key,index:i});const r=await waitJob(j,err);err.textContent='Local image description (verify): '+r.text}catch(ex){err.textContent=ex.message}finally{b.disabled=false}}},'Describe image'):'',h('button',{onclick:async()=>{try{await api('/api/save',vals());")
# prevent auto-close during jobs; process persisted queued jobs on server start
rep("server.listen(PORT, '127.0.0.1', () => { console.log","server.listen(PORT, '127.0.0.1', () => { void studio().pump(); console.log")
rep("if (sending == null && !editing && !planning && Date.now() - lastHit","if (sending == null && !editing && !planning && !studio().busy() && Date.now() - lastHit")
# show quality warnings on confirmation
a="h('div',{class:'row',style:'margin:0'},h('button',{class:'send',onclick:async e=>"
rep(a,"...((approval.warnings||[]).map(w=>h('p',{class:'why'},w.message))),"+a)
p.write_text(s,encoding='utf-8')
for name in ['test_acceptance.mjs','test_browser.mjs']:
 p=base/name;s=p.read_text(encoding='utf-8');s=s.replace("'routine.mjs','approve.mjs'","'routine.mjs','approve.mjs','studio-core.mjs'").replace("'approve.mjs','upgrade-core.mjs','routine.mjs'","'approve.mjs','upgrade-core.mjs','routine.mjs','studio-core.mjs'");p.write_text(s,encoding='utf-8')
p=base/'test_upgrade.mjs';s=p.read_text(encoding='utf-8');a="fs.copyFileSync(new URL('./upgrade-core.mjs',import.meta.url),path.join(childDir,'upgrade-core.mjs'));";assert a in s;s=s.replace(a,a+"\nfs.copyFileSync(new URL('./studio-core.mjs',import.meta.url),path.join(childDir,'studio-core.mjs'));");p.write_text(s,encoding='utf-8')
print('Studio integration applied')
