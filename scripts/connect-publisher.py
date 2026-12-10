from pathlib import Path
base=Path(__file__).parent
p=base/'publisher.mjs';s=p.read_text(encoding='utf-8')
def rep(a,b):
 global s
 if s.count(a)!=1: raise RuntimeError(f'Expected one match: {a[:100]} ({s.count(a)})')
 s=s.replace(a,b,1)
rep("Array.isArray(accounts)?accounts:accounts.accounts","Array.isArray(accounts)?accounts:(accounts.data||accounts.accounts)")
rep("a.id===account&&String(a.platform||a.channel||'').toLowerCase()==='linkedin'","a.id===account&&a.platform==='linkedin'&&a.status==='active'")
rep("const posted=await api('/v1/posts',","const postedResponse=await api('/v1/posts',")
rep(" const id=posted.id||posted.postId;"," const posted=postedResponse.data||postedResponse;\n const id=posted.id||posted.postId;")
rep("try{r=await api('/v1/posts/'+encodeURIComponent(id));}","try{const response=await api('/v1/posts/'+encodeURIComponent(id));r=response.data||response;}")
rep("const matchingTarget=targets.length===1&&(targets[0].accountId===account||targets[0].connectionId===account)&&targets[0].status==='scheduled';","const matchingTarget=targets.length===1&&(targets[0].accountId===account||targets[0].connectionId===account)&&targets[0].status==='scheduled'&&(!targets[0].platform||targets[0].platform==='linkedin');")
rep(" const mediaIds=[];"," if(approved.files.length>20||approved.files.some(f=>String(f.contentType).startsWith('video/'))&&approved.files.length!==1)throw cleanError('Use one video or up to 20 images.');\n const mediaIds=[];")
rep("if(!approved.text?.trim()||!Array.isArray(approved.files)","if(!approved.text?.trim()||approved.text.length>3000||!Array.isArray(approved.files)")
# Fail closed for malformed responses; no real network call is made by tests.
p.write_text(s,encoding='utf-8')
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
rep("import {openStudio,checkDraft} from './studio-core.mjs';","import {openStudio,checkDraft} from './studio-core.mjs';\nimport {publisherMode,publisherConfigured,restSchedule} from './publisher.mjs';")
rep("if (req.method === 'GET' && url.pathname === '/api/studio') return json(200,studio().overview());","if (req.method === 'GET' && url.pathname === '/api/studio') return json(200,{...studio().overview(),publisher:{mode:publisherMode(),configured:publisherConfigured()}});")
rep("  const f = outboxFile(p);\n  fs.writeFileSync(f, JSON.stringify(approved, null, 2));","""  const f = outboxFile(p);
  const direct=publisherMode()==='rest';
  if(direct){
    approved.idempotencyKey=crypto.createHash('sha256').update(JSON.stringify({key:p.key,at:approved.scheduledAt,text:p.text})).digest('hex');
    approved.files=approved.files.map(file=>({...file,sha256:crypto.createHash('sha256').update(fs.readFileSync(file.path)).digest('hex')}));
  }
  fs.writeFileSync(f, JSON.stringify(approved, null, 2));""")
rep("  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(LI, 'scripts', 'agent.ps1'), '-Action', 'send', '-Post', f], { cwd: LI, stdio: 'ignore', windowsHide: true });\n  const finish = () => {","  const finish = () => {")
rep("  child.on('exit', () => { try { finish(); } catch (e) { sending = null; console.error(e); } });","""  if(direct){
    const resultPath=f.replace(/\\.json$/,'.result.json');
    let createdId=null;
    const writeResult=r=>{const tmp=resultPath+'.'+crypto.randomUUID()+'.tmp';fs.writeFileSync(tmp,JSON.stringify(r,null,2));fs.renameSync(tmp,resultPath);};
    void restSchedule(approved,{onCreated:id=>{createdId=id;writeResult({postId:id,status:'unverified',error:'Awaiting readback'});}})
      .then(r=>writeResult(r))
      .catch(e=>writeResult({postId:createdId,status:'unverified',error:clean(e.message)}))
      .then(()=>finish())
      .catch(e=>{sending=null;core().event('recovery-error',e.message);console.error(e);});
    return;
  }
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(LI, 'scripts', 'agent.ps1'), '-Action', 'send', '-Post', f], { cwd: LI, stdio: 'ignore', windowsHide: true });
  child.on('exit', () => { try { finish(); } catch (e) { sending = null; console.error(e); } });""")
rep("if(!actionable(p.status)||sending!=null)return json(409,{error:'Post is not ready to schedule.'});","if(!actionable(p.status)||sending!=null)return json(409,{error:'Post is not ready to schedule.'});\n      if(publisherMode()==='rest'&&!publisherConfigured())return json(409,{error:'Direct publisher is not configured; no post was sent.'});")
rep("      core().reserve(e,parseWeek(readWeek()).posts);","      if(publisherMode()==='rest'&&!publisherConfigured())return json(409,{error:'Direct publisher is not configured; no post was sent.'});\n      core().reserve(e,parseWeek(readWeek()).posts);")
rep("h('p',{},'Available RAM: '+m.freeRamMB+' MB · schema '+m.schema),","h('p',{},'Available RAM: '+m.freeRamMB+' MB · schema '+m.schema),h('p',{},'Publisher: '+(m.publisher?.mode==='rest'?'Direct REST · '+(m.publisher.configured?'configured; live validation required':'not configured'):'Existing approved Uplika adapter')),")
p.write_text(s,encoding='utf-8')
for name in ['test_acceptance.mjs','test_browser.mjs']:
 p=base/name;s=p.read_text(encoding='utf-8');s=s.replace("'studio-core.mjs']","'studio-core.mjs','publisher.mjs']");p.write_text(s,encoding='utf-8')
p=base/'test_upgrade.mjs';s=p.read_text(encoding='utf-8');a="fs.copyFileSync(new URL('./studio-core.mjs',import.meta.url),path.join(childDir,'studio-core.mjs'));";assert a in s;s=s.replace(a,a+"\nfs.copyFileSync(new URL('./publisher.mjs',import.meta.url),path.join(childDir,'publisher.mjs'));");p.write_text(s,encoding='utf-8')
print('Optional publisher adapter integrated; default remains legacy')
