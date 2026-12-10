from pathlib import Path
base=Path(__file__).parent
p=base/'operations.mjs'
s=p.read_text(encoding='utf-8')
def rep(a,b):
 global s
 if s.count(a)!=1:raise RuntimeError(f'Expected one match: {a[:100]} ({s.count(a)})')
 s=s.replace(a,b,1)
rep("import {openStudio} from './studio-core.mjs';","import {openStudio,checkDraft} from './studio-core.mjs';\nimport {observeRemote,publisherConfigured} from './publisher.mjs';")
rep("function setPreference(body){if(typeof body!=='string'||body.length>1500)","function setPreference(body){if(typeof body==='string'&&checkDraft(body).some(w=>w.level==='error'&&w.message.includes('credential')))throw Object.assign(Error('Remove possible credentials from preferences.'),{code:400});if(typeof body!=='string'||body.length>1500)")
rep("export function maintain(root,now=Date.now()){","export function maintain(root,now=Date.now(),{allowMove=true}={}){")
rep("if(settings.autoMove&&!rules.vacation){","if(allowMove&&settings.autoMove&&!rules.vacation){")
rep("export function analyticsSummary(history){","""export async function verifyBackup(root,name){
 if(typeof name!=='string'||!/^complete-[0-9TZ-]+-[a-f0-9]{6}$/.test(name))throw Object.assign(Error('Invalid snapshot name.'),{code:400});
 const dir=path.join(root,'backups',name),manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
 if(manifest.integrity!=='ok'||!Array.isArray(manifest.files)||fs.existsSync(path.join(dir,'INCOMPLETE.txt')))throw Error('Snapshot incomplete.');
 for(const f of manifest.files){const target=fs.realpathSync(path.resolve(dir,f.path)),rel=path.relative(fs.realpathSync(dir),target);if(rel.startsWith('..')||path.isAbsolute(rel))throw Error('Unexpected manifest path.');const b=fs.readFileSync(target);if(b.length!==f.bytes||sha(b)!==f.sha256)throw Error('Hash mismatch: '+f.path);}
 const check=new DatabaseSync(path.join(dir,'linkedin.sqlite'),{readOnly:true});try{if(check.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('SQLite integrity failed.');}finally{check.close();}
 return {name,integrity:'ok',files:manifest.files.length,missing:manifest.missing.length,restoreReady:manifest.missing.length===0};
}
export async function remoteSweep(root,now=Date.now()){
 const ops=openOps(root),scheduler=openScheduler(root),core=openCore(root);
 try{
  if(!publisherConfigured())return {checked:0,state:'not-configured'};
  const last=ops.db.prepare("SELECT at FROM ops_runs WHERE kind='remote-check' ORDER BY id DESC LIMIT 1").get();
  if(last&&now-Date.parse(last.at)<3600e3)return {checked:0,state:'cooldown'};
  const posts=parseWeek(core.read('week.md',parseWeek)).posts.filter(p=>p.status.startsWith('scheduled '));
  let checked=0;
  for(const p of posts.slice(0,30)){
   const result=await observeRemote(p.status.slice(10).trim());scheduler.observe(p.key,result);checked++;
   if(result.state==='authorization-required'){ops.alert('remote-auth','authorization','Uplika authorization needs attention.');break;}
   if(result.state==='failed'||result.state==='cancelled')ops.alert('remote:'+p.key+':'+result.state,'remote',p.project+' remote status: '+result.state);
   else if(result.state==='published')ops.resolve('remote:'+p.key+':failed');
  }
  ops.record('remote-check','Read-only status checks: '+checked);return {checked,state:'complete'};
 }finally{scheduler.close();ops.close();}
}
export function analyticsSummary(history){""")
rep("try{if(process.argv[2]==='backup')console.log(JSON.stringify(await fullBackup(root)));else console.log(JSON.stringify(maintain(root)));}","""try{
 if(process.argv[2]==='backup')console.log(JSON.stringify(await fullBackup(root)));
 else if(process.argv[2]==='verify-backup')console.log(JSON.stringify(await verifyBackup(root,process.argv[3])));
 else if(process.argv[2]==='alerts'){const o=openOps(root);try{console.log(JSON.stringify(o.overview().alerts.filter(a=>!a.resolved&&!a.seen).map(a=>a.id).sort()));}finally{o.close();}}
 else{const result=maintain(root,Date.now(),{allowMove:process.argv[2]!=='--no-move'});const remote=await remoteSweep(root);console.log(JSON.stringify({...result,remote}));}
 }""")
p.write_text(s,encoding='utf-8')
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
rep("import {openOps,maintain,fullBackup,analyticsSummary} from './operations.mjs';","import {openOps,maintain,fullBackup,analyticsSummary,verifyBackup} from './operations.mjs';")
rep("  if(url.pathname==='/api/operations/backup'){","  if(url.pathname==='/api/operations/verify-backup')return json(200,await verifyBackup(LI,String(body.name)));\n  if(url.pathname==='/api/operations/backup'){")
rep("...(data.snapshots||[]).map(b=>h('p',{},b.name+' · '+b.files+' files · '+Math.round(b.bytes/1048576)+' MB · '+b.missing+' missing'))","...(data.snapshots||[]).map(b=>h('div',{class:'row'},h('span',{},b.name+' · '+b.files+' files · '+Math.round(b.bytes/1048576)+' MB · '+b.missing+' missing'),h('button',{onclick:async()=>{try{const r=await api('/api/operations/verify-backup',{name:b.name});err.textContent='Snapshot verified: '+r.files+' files. '+(r.restoreReady?'All referenced media present.':'Missing references listed in manifest.')}catch(e){err.textContent=e.message}}},'Verify snapshot')))")
# Make new dashboard sections look like a command center, without rewriting working editor.
rep("<title>LinkedIn: your next posts</title>","<title>LinkedIn Content OS</title>")
rep("<h1>Your LinkedIn posts</h1>","<h1>LinkedIn Content OS</h1>")
rep("    d.editing?h('div',{class:'banner'","    h('div',{class:'command-metrics'},...[[d.posts.filter(p=>p.locked&&p.status==='drafted').length,'Drafts awaiting review'],[d.schedule?.jobs?.filter(j=>['queued','running','unarmed'].includes(j.state)).length||0,'Active scheduling jobs'],[d.operations?.alerts?.filter(a=>!a.seen&&!a.resolved).length||0,'Unread alerts'],[d.monitor?.dbIntegrity==='ok'?'OK':'Check','Database']].map(([v,label])=>h('div',{class:'metric'},h('strong',{},v),h('span',{},label)))),\n    d.editing?h('div',{class:'banner'")
rep("</style></head><body><main>",""".command-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:12px 0 22px}.metric{border:1px solid var(--line);border-radius:12px;background:var(--surface);padding:12px;display:flex;flex-direction:column;gap:3px}.metric strong{font-size:23px;line-height:1.2}.metric span{font-size:12px;color:var(--muted)}.tabs{max-width:100%}.tab{padding-inline:12px}@media(max-width:640px){.command-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.metric{min-width:0}}
</style></head><body><main>""")
p.write_text(s,encoding='utf-8')
print('Read-only remote checks, backup verification, dashboard overview integrated')
