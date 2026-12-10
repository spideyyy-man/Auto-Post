from pathlib import Path
base=Path(__file__).parent
p=base/'upgrade-core.mjs'
s=p.read_text(encoding='utf-8')
def rep(a,b):
    global s
    if s.count(a)!=1: raise RuntimeError(f'Expected one match: {a[:100]} ({s.count(a)})')
    s=s.replace(a,b,1)
rep("CREATE TABLE IF NOT EXISTS metrics(kind TEXT, impressions REAL, payload TEXT)","CREATE TABLE IF NOT EXISTS metrics(kind TEXT, impressions REAL, payload TEXT); CREATE TABLE IF NOT EXISTS brain_rows(category TEXT, row_id INTEGER, payload TEXT NOT NULL, PRIMARY KEY(category,row_id)); CREATE TABLE IF NOT EXISTS imports(name TEXT PRIMARY KEY, digest TEXT NOT NULL, payload TEXT NOT NULL)")
rep("  function monitor(){return {posts:","""  function syncBrain(brain) {
    const payload=JSON.stringify(brain),digest=hash(payload);
    if(db.prepare("SELECT digest FROM imports WHERE name='brain-tables'").get()?.digest===digest)return;
    db.exec('BEGIN IMMEDIATE');
    try{
      db.exec('DELETE FROM brain_rows; DELETE FROM metrics');
      const insert=db.prepare('INSERT INTO brain_rows VALUES(?,?,?)');
      for(const [k,v] of Object.entries(brain))v.forEach((r,i)=>insert.run(k,i,JSON.stringify(r)));
      const metric=db.prepare('INSERT INTO metrics VALUES(?,?,?)');
      for(const r of brain.history){const n=String(r['Impr.']??'').trim();if(n!==''&&Number.isFinite(Number(n)))metric.run(r.Kind||'unknown',Number(n),JSON.stringify(r));}
      db.prepare("INSERT OR REPLACE INTO imports VALUES('brain-tables',?,?)").run(digest,payload);
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  function importExports(){
    const d=path.join(dir,'exports');if(!fs.existsSync(d))return null;
    const names=fs.readdirSync(d).filter(n=>/^\\d{4}-\\d{2}-\\d{2}_\\d{4}-\\d{2}-\\d{2}\\.json$/.test(n)).sort();
    const put=db.prepare('INSERT OR REPLACE INTO imports VALUES(?,?,?)');
    for(const n of names){try{const raw=fs.readFileSync(path.join(d,n),'utf8').replace(/^\\uFEFF/,'');const h=hash(raw);if(db.prepare('SELECT digest FROM imports WHERE name=?').get(n)?.digest!==h){JSON.parse(raw);put.run(n,h,raw);}}catch(e){event('import-error',n+': '+e.message);}}
    if(!names.length)return null;
    const r=db.prepare('SELECT payload FROM imports WHERE name=?').get(names.at(-1));if(!r)return null;
    const j=JSON.parse(r.payload);return {start:j.start,end:j.end,impressions:j.impressions,membersReached:j.membersReached,engagements:j.engagements,followers:j.followers,newFollowers:j.newFollowers,ageDays:Math.max(0,Math.floor((Date.now()-Date.parse(j.end))/864e5))};
  }
  function importAttempts(){
    const d=path.join(dir,'outbox');if(!fs.existsSync(d))return;
    const insert=db.prepare('INSERT OR IGNORE INTO attempts VALUES(?,?,?,?,?)');
    for(const n of fs.readdirSync(d).filter(x=>/^\\d{4}-\\d{2}-\\d{2}-post\\d+\\.json$/.test(x))){
      try{
        const raw=JSON.parse(fs.readFileSync(path.join(d,n),'utf8').replace(/^\\uFEFF/,''));
        if(typeof raw.text!=='string'||typeof raw.scheduledAt!=='string')continue;
        const resultPath=path.join(d,n.replace(/\\.json$/,'.result.json'));
        const result=fs.existsSync(resultPath)?JSON.parse(fs.readFileSync(resultPath,'utf8').replace(/^\\uFEFF/,'')):null;
        const slot=raw.scheduledAt.slice(0,16),fp=fingerprint(raw);
        if(!db.prepare('SELECT id FROM attempts WHERE slot=?').get(slot))insert.run('legacy:'+n,fp,slot,result?.postId?'legacy-created '+String(result.postId):'legacy-uncertain',raw.approvedAt||new Date().toISOString());
      }catch(e){event('outbox-import-error',n+': '+e.message);}
    }
  }
  function releaseUnstarted(p){db.prepare("DELETE FROM attempts WHERE fingerprint=? AND state='reserved'").run(fingerprint(p));event('send-not-started',p.date+'T'+p.time);}
  function monitor(){const analytics=importExports();importAttempts();return {analytics,posts:""")
rep("  function reserve(p,existing) {\n    const fp=fingerprint(p);","  function reserve(p,existing) {\n    importAttempts();\n    const fp=fingerprint(p);")
rep("const valid=history.map(r=>({kind:r.Kind,n:Number(r['Impr.'])})).filter(r=>Number.isFinite(r.n)&&r.n>=0&&r.kind);","const valid=history.filter(r=>String(r['Impr.']??'').trim()!=='').map(r=>({kind:r.Kind,n:Number(r['Impr.'])})).filter(r=>Number.isFinite(r.n)&&r.n>=0&&r.kind);")
rep("return {read,write,event,reserve,finish,monitor,intelligence};","return {read,write,event,reserve,finish,releaseUnstarted,monitor,intelligence,syncBrain};")
p.write_text(s,encoding='utf-8')
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
rep("return { posts, sending, editing: editing?.key ?? null, planning, planError, brain:b, monitor:core().monitor(),","core().syncBrain(b); return { posts, sending, editing: editing?.key ?? null, planning, planError, brain:b, monitor:core().monitor(),")
rep("child.on('error', e => { sending = null; writeWeek(updatePost(readWeek(), p.key, { status:","child.on('error', e => { sending = null; core().releaseUnstarted(p); writeWeek(updatePost(readWeek(), p.key, { status:")
rep("    const data=Buffer.concat(chunks),dir=path.join(LI,'data','uploads');fs.mkdirSync(dir,{recursive:true});","""    const data=Buffer.concat(chunks),dir=path.join(LI,'data','uploads');fs.mkdirSync(dir,{recursive:true});
    const magic=ext==='.png'?data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):ext==='.jpg'||ext==='.jpeg'?data[0]===255&&data[1]===216:ext==='.gif'?['GIF87a','GIF89a'].includes(data.subarray(0,6).toString()):ext==='.webp'?data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WEBP':ext==='.webm'?data.subarray(0,4).equals(Buffer.from([26,69,223,163])):data.subarray(4,8).toString()==='ftyp';
    if(!magic)return json(400,{error:'File content does not match its extension.'});""")
rep("    const latest=find(p.key);if(!actionable(latest.status))return json(409,{error:'Post changed while uploading.'});","""    const latest=find(p.key);if(!actionable(latest.status)||planning||editing||sending!=null)return json(409,{error:'Post changed while uploading.'});
    if(latest.files.includes(f)||latest.files.length>=20||(latest.files.length&&(isVideo||latest.files.some(f=>(TYPES[path.extname(f).toLowerCase()]||'').startsWith('video/')))))return json(409,{error:'Duplicate attachment or attachment limit reached.'});""")
rep("res.writeHead(200, { 'content-type': type });","res.writeHead(200, { 'content-type': type, 'x-content-type-options': 'nosniff' });")
rep("  const m=D.monitor||{};\n  return h('div',{},","""  const m=D.monitor||{},a=m.analytics;
  return h('div',{},a?h('div',{class:'card'},h('h2',{},'Latest analytics export'),h('p',{},a.start+' to '+a.end+' · '+a.ageDays+' days old'),a.ageDays>7?h('p',{class:'err'},'Analytics are stale — export recent data from LinkedIn.'):null,h('div',{class:'row'},...['impressions','membersReached','engagements','followers','newFollowers'].map(k=>h('div',{class:'card',style:'margin:0;min-width:100px'},h('b',{},a[k]??'—'),h('div',{class:'why'},k))))):null,""")
p.write_text(s,encoding='utf-8')
print('Hardening applied')
