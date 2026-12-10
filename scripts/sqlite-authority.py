from pathlib import Path
import shutil,datetime
base=Path(__file__).parent
p=base/'upgrade-core.mjs';s=p.read_text(encoding='utf-8')
def rep(a,b):
 global s
 if s.count(a)!=1:raise RuntimeError(a[:100])
 s=s.replace(a,b,1)
rep("  const versions=new Map();","""  const versions=new Map();
  db.exec("CREATE TABLE IF NOT EXISTS storage_config(id INTEGER PRIMARY KEY CHECK(id=1),mode TEXT NOT NULL); CREATE TABLE IF NOT EXISTS document_exports(name TEXT PRIMARY KEY,digest TEXT NOT NULL);");
  const authoritative=()=>db.prepare('SELECT mode FROM storage_config WHERE id=1').get()?.mode==='sqlite';
  const safeName=name=>{if(typeof name!=='string'||!/^[-a-zA-Z0-9_.]+\\.md$/.test(name)||name.includes('..'))throw Error('Invalid document name.');};
  function mirror(name,body){
    const f=path.join(root,'brain',name),tmp=f+'.'+crypto.randomUUID()+'.tmp';
    try{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(tmp,body,{flag:'wx'});fs.renameSync(tmp,f);
      db.prepare('INSERT OR REPLACE INTO document_exports VALUES(?,?)').run(name,hash(body));
    }catch(e){try{fs.rmSync(tmp,{force:true});}catch{}event('mirror-error',name+': '+e.message);}
  }
  function enableSQLite(){
    db.exec('BEGIN IMMEDIATE');
    try{
      db.prepare("INSERT OR REPLACE INTO storage_config VALUES(1,'sqlite')").run();
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    event('storage-mode','SQLite is authoritative; Markdown is export-only.');
  }
  function importDocument(name,parse){
    safeName(name);const body=fs.readFileSync(path.join(root,'brain',name),'utf8');
    db.exec('BEGIN IMMEDIATE');
    try{store(name,body,parse);db.exec('COMMIT');versions.set(name,hash(body));}catch(e){db.exec('ROLLBACK');throw e;}
    event('explicit-document-import',name);return body;
  }""")
rep("  function read(name,parse) {\n    db.exec('BEGIN IMMEDIATE');","""  function read(name,parse) {
    safeName(name);
    db.exec('BEGIN IMMEDIATE');""")
rep("      if(fs.existsSync(f)){\n        const disk=fs.readFileSync(f,'utf8');","""      if(fs.existsSync(f)&&(!authoritative()||!old)){
        const disk=fs.readFileSync(f,'utf8');""")
rep("  function write(name,body,parse) {\n    const f=","""  function write(name,body,parse) {
    safeName(name);
    if(authoritative()){
      db.exec('BEGIN IMMEDIATE');
      try{
        const old=getDoc.get(name),current=old?.digest??hash('');
        if(versions.has(name)&&versions.get(name)!==current)throw Object.assign(Error('Plan changed in another process; reload before saving.'),{code:409});
        store(name,body,parse);db.exec('COMMIT');versions.set(name,hash(body));
      }catch(e){db.exec('ROLLBACK');throw e;}
      // Commit source of truth first. Mirrors are compatibility exports, not inputs.
      mirror(name,body);return;
    }
    const f=""")
rep("return {read,write,event,reserve,finish,releaseUnstarted,monitor,intelligence,syncBrain};","return {read,write,event,reserve,finish,releaseUnstarted,monitor,intelligence,syncBrain,authoritative,enableSQLite,importDocument};")
p.write_text(s,encoding='utf-8')
# No legacy terminal edit may silently write a non-authoritative mirror.
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
rep("  if (url.pathname === '/api/draft') {","  if (url.pathname === '/api/draft') {\n    if(core().authoritative())return json(409,{error:'Use Compose or AI Studio. Markdown terminal editing is disabled in SQLite mode.'});")
rep("    case '/api/claude':","    case '/api/claude':\n      if(core().authoritative())return json(409,{error:'Use the dashboard editor or AI Studio. Markdown terminal editing is disabled in SQLite mode.'});")
rep("schedule:scheduler().overview(), operations:ops().overview(),","schedule:scheduler().overview(), storageMode:core().authoritative()?'sqlite':'compatibility', operations:ops().overview(),")
p.write_text(s,encoding='utf-8')
print('SQLite authoritative mode installed (activation separate)')
