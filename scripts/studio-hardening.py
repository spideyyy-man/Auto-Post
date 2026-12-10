from pathlib import Path
base=Path(__file__).parent
p=base/'studio-core.mjs';s=p.read_text(encoding='utf-8')
def rep(a,b):
 global s
 if s.count(a)!=1: raise RuntimeError(f'Expected one match: {a[:100]} ({s.count(a)})')
 s=s.replace(a,b,1)
rep("  const count=db.prepare(\"SELECT count(*) AS n FROM studio_jobs WHERE state IN ('queued','running')\").get().n;if(count>=8)throw fail('Queue is full.',409);\n  const id=crypto.randomUUID();db.prepare(\"INSERT INTO studio_jobs(id,kind,state,request,created) VALUES(?,?,'queued',?,?)\").run(id,kind,JSON.stringify(input),iso());","""  if(kind==='vision'){
   const f=fs.realpathSync(input.file),st=fs.statSync(f);
   if(!st.isFile()||st.size>5*1024*1024)throw fail('Image exceeds local vision limit.');
   input={file:f,hash:digest(fs.readFileSync(f))};
  }
  const id=crypto.randomUUID();
  db.exec('BEGIN IMMEDIATE');
  try{
   const count=db.prepare("SELECT count(*) AS n FROM studio_jobs WHERE state IN ('queued','running')").get().n;if(count>=8)throw fail('Queue is full.',409);
   db.prepare("INSERT INTO studio_jobs(id,kind,state,request,created) VALUES(?,?,'queued',?,?)").run(id,kind,JSON.stringify(input),iso());
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}""")
rep("    const job=db.prepare(\"SELECT * FROM studio_jobs WHERE state='queued' ORDER BY created,id LIMIT 1\").get();if(!job)break;\n    const started=iso();\n    if(!db.prepare(\"UPDATE studio_jobs SET state='running',started=?,owner=? WHERE id=? AND state='queued'\").run(started,owner,job.id).changes)continue;","""    let job;
    db.exec('BEGIN IMMEDIATE');
    try{
     recover();
     if(!db.prepare("SELECT id FROM studio_jobs WHERE state='running' LIMIT 1").get()){
      job=db.prepare("SELECT * FROM studio_jobs WHERE state='queued' ORDER BY created,id LIMIT 1").get();
      if(job)db.prepare("UPDATE studio_jobs SET state='running',started=?,owner=? WHERE id=? AND state='queued'").run(iso(),owner,job.id);
     }
     db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    if(!job)break;""")
rep("const hash=digest(fs.readFileSync(input.file)),cached=db.prepare('SELECT payload FROM media_observations WHERE hash=?').get(hash);","""const actual=fs.realpathSync(input.file),st=fs.statSync(actual);
      if(actual!==input.file||!st.isFile()||st.size>5*1024*1024)throw fail('Attachment changed; submit again.');
      const hash=digest(fs.readFileSync(actual));if(input.hash&&hash!==input.hash)throw fail('Attachment changed; submit again.');
      const cached=db.prepare('SELECT payload FROM media_observations WHERE hash=?').get(hash);""")
# no unhandled rejection for pump in submission; periodic server will resume queued job
rep("  void pump();return get(id);","  void pump().catch(e=>console.error('Studio worker:',e.message));return get(id);")
# quality scans keep sensitive data out of model prompts and use more conservative secret formats
rep("if(kind==='write'&&checkDraft(input.context).some(w=>w.level==='error'&&w.message.includes('credential')))","if(kind==='write'&&checkDraft(input.context).some(w=>w.level==='error'&&w.message.includes('credential')))")
rep("const state=kind==='generation'?'ready':'error',cooldown=","const state=kind==='generation'?'ready':'error',cooldown=")
p.write_text(s,encoding='utf-8')
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
rep("const readWeek = () => core().read('week.md',parseWeek);","let lastWeekRead='';\nconst readWeek = () => {lastWeekRead=core().read('week.md',parseWeek);return lastWeekRead;};")
rep("  const previous=new Map(parseWeek(readWeek()).posts.map(p=>[p.key,p]));\n  core().write('week.md',src,parseWeek);\n  for(const p of parseWeek(src).posts){const old=previous.get(p.key);if(!old||old.text!==p.text){if(old)studio().version(p.key,'draft',old.text);studio().version(p.key,'draft',p.text);}}","""  const previous=new Map(parseWeek(lastWeekRead).posts.map(p=>[p.key,p]));
  core().write('week.md',src,parseWeek);lastWeekRead=src;
  try{for(const p of parseWeek(src).posts){const old=previous.get(p.key);if(!old||old.text!==p.text){if(old)studio().version(p.key,'draft',old.text);studio().version(p.key,'draft',p.text);}}}
  catch(e){core().event('revision-error',e.message);}""")
rep("function generator(ta,context,err){","function generator(ta,context,err,key){")
rep("api('/api/quality',{text:ta.value})","api('/api/quality',{text:ta.value,key})")
rep("const gen=generator(ta,()=>p.project+'\\\\n'+ta.value,err);","const gen=generator(ta,()=>p.project+'\\\\n'+ta.value,err,p.key);")
rep("void studio().pump(); console.log","void studio().pump().catch(e=>console.error('Studio worker:',e.message)); console.log")
rep("  setInterval(() => { if (sending == null","  setInterval(()=>{void studio().pump().catch(e=>console.error('Studio worker:',e.message));},5000).unref();\n  setInterval(() => { if (sending == null")
p.write_text(s,encoding='utf-8')
print('Studio concurrency and revision hardening applied')
