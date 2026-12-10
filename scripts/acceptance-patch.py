from pathlib import Path
base=Path(__file__).parent
p=base/'upgrade-core.mjs';s=p.read_text(encoding='utf-8')
def rep(a,b):
    global s
    if s.count(a)!=1: raise RuntimeError(f'Expected one match: {a[:100]} ({s.count(a)})')
    s=s.replace(a,b,1)
rep("export async function generate({provider='auto',context,style='',root,event=()=>{}}){","""let agyBlockedUntil=0, activeGeneration=false;
export async function generate({provider='auto',context,style='',root,event=()=>{}}){
  if(activeGeneration)throw Object.assign(new Error('A writing request is already running.'),{code:409});
  activeGeneration=true;
  try{return await generateImpl({provider,context,style,root,event});}finally{activeGeneration=false;}
}
async function generateImpl({provider,context,style,root,event}){""")
rep("const order=provider==='auto'?['agy','ollama']: [provider];","const order=provider==='auto'?(Date.now()<agyBlockedUntil?['ollama']:['agy','ollama']): [provider];")
rep("'qwen3:4b-instruct-2507-q4_K_M'","'qwen3.5:2b-q4_K_M'")
rep("num_predict:400,num_ctx:4096","num_predict:200,num_ctx:2048")
rep("style.slice(0,3000)","style.slice(0,1500)")
rep("context.slice(0,12000)","context.slice(0,4500)")
rep("['--mode','plan','--sandbox','--print-timeout','120s','-p',prompt]","['--mode','plan','--sandbox','--effort','low','--print-timeout','45s','-p',prompt]")
rep("timeout:130000,maxBuffer:","timeout:name==='agy'?55000:130000,maxBuffer:")
rep("result=String(result??'').trim().replace(","result=String(result??'').trim().replace(") if False else None
rep("const reason=e.name==='TimeoutError'","const quota=name==='agy'&&/RESOURCE_EXHAUSTED|credits balance|429/i.test(String(e.stderr||'')+' '+String(e.stdout||''));if(quota)agyBlockedUntil=Date.now()+30*60e3;const reason=quota?'account credits exhausted (429)':e.name==='TimeoutError'")
p.write_text(s,encoding='utf-8')
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
# import routine dynamically to avoid cycle during load
start=s.index('function startPlan() {');end=s.index('\nconst TOKEN',start)
s=s[:start]+"""function startPlan() {
  planning=true;planError=null;
  import('./routine.mjs').then(({plan})=>{
    const added=plan(LI);
    if(!added)planError='No new ready projects or available slots. Use Compose to create a custom draft.';
  }).catch(e=>{planError=clean(e.message);core().event('plan-failed',planError);}).finally(()=>{planning=false;});
}
"""+s[end:]
rep("if (planning) return json(409, { error: 'Claude is writing suggestions into the plan. Wait for it to finish.' });","if (planning) return json(409, { error: 'The local planner is writing suggestions. Try again shortly.' });")
rep("  const body = JSON.parse(raw || '{}');","  let body;try{body=JSON.parse(raw||'{}');}catch{return json(400,{error:'Malformed JSON.'});}if(!body||typeof body!=='object'||Array.isArray(body))return json(400,{error:'Expected a JSON object.'});")
rep("function actionable(s) { return s === 'drafted' || s === 'approved' || s.startsWith('failed'); }","function actionable(s) { return s === 'drafted' || s === 'approved' || (s.startsWith('failed: could not start the send run')); }")
rep("    const approved = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;\n    const res = f.replace(/\\.json$/, '.result.json');\n    const status = approved && fs.existsSync(res) ? verify(approved, JSON.parse(fs.readFileSync(res, 'utf8'))) : 'failed: the send was interrupted. Check Uplika before sending again';","""    const res=f.replace(/\\.json$/,'.result.json');let status='failed: the send was interrupted. Check Uplika before sending again';
    try{const approved=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):null;if(approved&&fs.existsSync(res))status=verify(approved,JSON.parse(fs.readFileSync(res,'utf8')));}catch{status='failed: invalid publishing result. Check Uplika before sending again';}""")
rep("    case '/api/save':\n      if (!p.status.startsWith('scheduled')) writeWeek(updatePost(readWeek(), p.key, e.patch));","    case '/api/save':\n      if (!actionable(p.status)&&p.status!=='option')return json(409,{error:'This post is not editable.'});\n      writeWeek(updatePost(readWeek(), p.key, e.patch));")
rep("      if (p.status.startsWith('scheduled')) return json(409, { error: 'Already scheduled: change or cancel it in Uplika.' });","      if (!actionable(p.status)&&p.status!=='option') return json(409, { error: 'Post is not editable; reconcile its status in Uplika.' });")
# keep legacy Claude optional for edit, ideas tab goes to compose instead
rep("h('button',{class:g==='ready'?'send':'',disabled:g==='blocked'||!!D.editing,onclick:()=>{jumpAfter='new';act('/api/draft',{row:i+1},err).then(ok=>{if(!ok)jumpAfter=null})}},'Write a suggestion')","h('button',{class:g==='ready'?'send':'',disabled:g==='blocked'||!!D.editing,onclick:()=>{composeSeed=r;ui.tab='compose';render();window.scrollTo(0,0)}},'Write a suggestion')")
rep("function composeView(){","let composeSeed=null;\nfunction composeView(){")
rep("  return h('div',{class:'card'},h('h2',{},'Create a post')","  if(composeSeed){project.value=composeSeed.Project||'';context.value=composeSeed['What it is']||'';composeSeed=null;}\n  return h('div',{class:'card'},h('h2',{},'Create a post')")
# Confirmation binds snapshot to one action; no actual publish in tests.
rep("const TOKEN = crypto.randomBytes(16).toString('hex');","""const TOKEN = crypto.randomBytes(16).toString('hex');
const confirms=new Map();
function approvalDigest(p){return crypto.createHash('sha256').update(JSON.stringify({key:p.key,status:p.status,text:p.text,date:p.date,time:p.time,files:p.files.map(f=>{const st=fs.statSync(f);return [f,st.size,st.mtimeMs];})})).digest('hex');}
""")
rep("    case '/api/send': {","""    case '/api/prepare-send': {
      if(!actionable(p.status)||sending!=null)return json(409,{error:'Post is not ready to schedule.'});
      const bad=checks(e).filter(c=>!c.ok);if(bad.length)return json(400,{error:bad.map(c=>c.msg).join('; ')});
      for(const [k,v] of confirms)if(v.until<Date.now()||v.key===p.key)confirms.delete(k);
      const nonce=crypto.randomBytes(24).toString('hex');confirms.set(nonce,{key:p.key,digest:approvalDigest(e),until:Date.now()+120000});
      return json(200,{confirmation:nonce});
    }
    case '/api/send': {""")
rep("      core().reserve(e,parseWeek(readWeek()).posts);","""      const approval=confirms.get(body.confirmation);confirms.delete(body.confirmation);
      if(!approval||approval.until<Date.now()||approval.key!==p.key||approval.digest!==approvalDigest(e))return json(409,{error:'Approval expired or the draft changed. Review and confirm again.'});
      core().reserve(e,parseWeek(readWeek()).posts);""")
# Front-end two-step confirm, snapshot checked by server.
rep("h('button',{class:'send',onclick:()=>act('/api/send',vals(),err)},'Yes, schedule it')","h('button',{class:'send',onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{const v=vals(),r=await api('/api/prepare-send',v);await act('/api/send',{...v,confirmation:r.confirmation},err)}catch(ex){err.textContent=ex.message}finally{b.disabled=false}}},'Yes, schedule it')")
# prevent save after skipped/scheduled, fix generated textarea message on re-render and show clear labels
rep("Three for each free slot (one locked, two to choose from). It takes a few minutes; this page updates by itself.","Drafts are selected from ready projects and available slots. Review the fact-based text before approving.")
s=s.replace("Claude is writing suggestions. ","Local planner is preparing drafts. ")
# Add real production report access in UI
rep("  if (req.method === 'GET' && url.pathname === '/api/posts') return json(200, state());","  if (req.method === 'GET' && url.pathname === '/api/posts') return json(200, state());\n  if (req.method === 'GET' && url.pathname === '/api/report') return json(200,{report:brainFile('report.md')});")
rep("h('button',{onclick:()=>load()},'Refresh')","h('button',{onclick:()=>load()},'Refresh'),h('button',{onclick:async()=>{try{const r=await api('/api/report');const pre=h('pre',{style:'white-space:pre-wrap'},r.report||'No report yet');app.append(pre)}catch(e){app.append(h('p',{class:'err'},e.message))}}},'View latest report')")
# leave publishing legacy code, but not use Claude for scheduled reports or planning
p.write_text(s,encoding='utf-8')
p=base/'agent.ps1';s=p.read_text(encoding='utf-8-sig')
start=s.index("  & 'D:\\spideyy\\spideyy.cmd' -p '/linkedin refresh'")
end=s.index("  if ($LASTEXITCODE -ne 0)",start)
s=s[:start]+"""  node scripts/routine.mjs report 2>&1 | Out-File -Encoding utf8 -Append $log
"""+s[end:]
s=s.replace("Claude finished without writing the report.","Local reporting finished without writing the report.")
s=s.replace("Your weekly report and next posts are ready.","Your weekly report is ready.")
start=s.index("  'plan' {");end=s.index("  { $_ -in 'edit', 'draft' }",start)
s=s[:start]+"""  'plan' {
    $log = "$LI\\logs\\plan-$(Get-Date -Format yyyy-MM-dd-HHmmss).log"
    node scripts/routine.mjs plan 2>&1 | Out-File -Encoding utf8 $log
    exit $LASTEXITCODE
  }
"""+s[end:]
start=s.index("  'review' {");end=s.index("\n",start)
s=s[:start]+"""  'review' { Start-Process 'node' -ArgumentList 'scripts/approve.mjs' -WorkingDirectory $LI -WindowStyle Hidden; exit 0 }"""+s[end:]
# weekly report also builds plan, failure doesn't mark success
s=s.replace("  Set-Content -Encoding ascii $Done $xlsx.LastWriteTime.Ticks","  node scripts/routine.mjs plan 2>&1 | Out-File -Encoding utf8 -Append $log\n  if ($LASTEXITCODE -ne 0) { Show-Toast 'LinkedIn plan failed' \"See $log\" '' ''; exit 1 }\n  Set-Content -Encoding ascii $Done $xlsx.LastWriteTime.Ticks")
p.write_text(s,encoding='utf-8-sig')
print('Acceptance hardening applied')
