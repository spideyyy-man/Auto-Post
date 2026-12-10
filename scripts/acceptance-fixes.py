from pathlib import Path
base=Path(__file__).parent
p=base/'upgrade-core.mjs';s=p.read_text(encoding='utf-8')
def rep(a,b):
 global s
 if s.count(a)!=1: raise RuntimeError(f'Expected one match: {a[:90]} ({s.count(a)})')
 s=s.replace(a,b,1)
start=s.index('  function store(');end=s.index('  function fingerprint',start)
s=s[:start]+"""  const versions=new Map();
  function store(name,body,parse) {
      put.run(name,body,hash(body),new Date().toISOString());
      if(name==='week.md'&&parse) {
        db.exec('DELETE FROM posts');
        const ins=db.prepare('INSERT INTO posts VALUES(?,?,?,?,?,?,?,?)');
        for(const p of parse(body).posts) ins.run(p.key,p.n,p.date,p.time,p.status,p.project,p.text,JSON.stringify(p));
      }
  }
  function read(name,parse) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const f=path.join(root,'brain',name),old=getDoc.get(name);
      let body=old?.body??'';
      if(fs.existsSync(f)){
        const disk=fs.readFileSync(f,'utf8');
        if(!old||old.digest!==hash(disk)){body=disk;store(name,body,parse);}
      }
      db.exec('COMMIT');versions.set(name,hash(body));return body;
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  function write(name,body,parse) {
    const f=path.join(root,'brain',name),tmp=f+'.'+crypto.randomUUID()+'.tmp';
    db.exec('BEGIN IMMEDIATE');
    try {
      const disk=fs.existsSync(f)?fs.readFileSync(f,'utf8'):(getDoc.get(name)?.body??'');
      if(versions.has(name)&&versions.get(name)!==hash(disk))throw Object.assign(new Error('Plan changed in another process; reload before saving.'),{code:409});
      store(name,body,parse);
      fs.writeFileSync(tmp,body,{flag:'wx'});fs.renameSync(tmp,f);
      db.exec('COMMIT');versions.set(name,hash(body));
    }catch(e){db.exec('ROLLBACK');try{fs.rmSync(tmp,{force:true});}catch{}throw e;}
  }
"""+s[end:]
rep("function monitor(){const analytics=importExports();importAttempts();return {analytics,posts:","function monitor(){const analytics=importExports();importAttempts();return {analytics,dbIntegrity:db.prepare('PRAGMA quick_check').get().quick_check,posts:")
p.write_text(s,encoding='utf-8')
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
rep("export function checks(p, now = Date.now()) {","""function validSlot(date,time){
  if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(date||'')||!/^\\d{2}:\\d{2}$/.test(time||''))return false;
  const ms=+slotDate(date,time);if(!Number.isFinite(ms))return false;
  return new Date(ms+5.5*36e5).toISOString().slice(0,16)===date+'T'+time;
}
export function checks(p, now = Date.now()) {""")
rep("const valid = /^\\d{4}-\\d{2}-\\d{2}$/.test(p.date) && /^\\d{2}:\\d{2}$/.test(p.time) && !isNaN(slotDate(p.date, p.time));","const valid = validSlot(p.date,p.time);")
rep("const missing = p.files.filter(f => !fs.existsSync(f));","const missing = p.files.filter(f => {try{return !fs.statSync(f).isFile();}catch{return true;}});")
rep("    const project=clean(body.project||'New post'),kind=clean(body.kind||'project showcase');","    const project=clean(body.project||'New post').replace(/·/g,' '),kind=clean(body.kind||'project showcase').replace(/·/g,' ');")
rep("if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(body.date??'')||!/^\\d{2}:\\d{2}$/.test(body.time??'')||!Number.isFinite(+slotDate(body.date,body.time)))return json(400,{error:'Choose a valid date and time.'});","if(!validSlot(body.date,body.time)||+slotDate(body.date,body.time)<Date.now()+MIN_LEAD_MS)return json(400,{error:'Choose a valid future date and time at least 15 minutes away.'});")
rep("  if (/^\\d{4}-\\d{2}-\\d{2}$/.test(body.date ?? '')) patch.date = body.date;\n  if (/^\\d{2}:\\d{2}$/.test(body.time ?? '')) patch.time = body.time;","""  if(body.date!==undefined||body.time!==undefined){
    const date=body.date??p.date,time=body.time??p.time;
    if(!validSlot(date,time))throw Object.assign(new Error('Choose a valid date and time.'),{code:400});
    patch.date=date;patch.time=time;
  }""")
rep("child.on('error', e => { sending = null; core().releaseUnstarted(p); writeWeek(updatePost(readWeek(), p.key, { status:","child.on('error', e => { sending = null; try{fs.renameSync(f,f+'.not-started-'+Date.now());core().releaseUnstarted(p);}catch(err){core().event('recovery-error',err.message);return;} writeWeek(updatePost(readWeek(), p.key, { status:")
rep("if (p.status==='sending')","if (p.status==='sending')") if False else None
rep("  const ta=h('textarea',{'aria-label':'Post text for post '+p.key});ta.value=p.text;","  if(!p.actionable)return h('div',{class:'card'},h('div',{class:'head'},ptitle(p),chip(p.status)),h('p',{class:'err'},'Publishing result needs reconciliation. Check Uplika before making a new draft. '+p.status),h('div',{class:'preview'},p.text));\n  const ta=h('textarea',{'aria-label':'Post text for post '+p.key});ta.value=p.text;")
rep("const confirm=()=>box.replaceChildren(h('div',{class:'confirm'},","const confirm=async()=>{const v=vals();let approval;try{approval=await api('/api/prepare-send',v)}catch(e){err.textContent=e.message;return;}box.replaceChildren(h('div',{class:'confirm'},")
rep("const v=vals(),r=await api('/api/prepare-send',v);await act('/api/send',{...v,confirmation:r.confirmation},err)","if(JSON.stringify(v)!==JSON.stringify(vals()))throw new Error('Draft changed. Open confirmation again.');await act('/api/send',{...v,confirmation:approval.confirmation},err)")
rep("h('button',{onclick:()=>box.replaceChildren()},'Back'))));","h('button',{onclick:()=>box.replaceChildren()},'Back'))));};")
rep("'gone out'","'scheduled time passed'")
s=s.replace("['out','Gone out']","['out','Scheduled time passed']")
rep("'SQLite storage · local dashboard · approval required'","'SQLite storage · local dashboard · approval required · DB: '+(m.dbIntegrity||'unknown')")
p.write_text(s,encoding='utf-8')
print('Additional fixes applied')
