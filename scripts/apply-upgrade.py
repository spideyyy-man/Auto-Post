from pathlib import Path
p=Path(__file__).with_name('approve.mjs')
s=p.read_text(encoding='utf-8')
def rep(a,b):
    global s
    if s.count(a)!=1: raise RuntimeError(f'Expected exactly one match: {a[:100]} ({s.count(a)})')
    s=s.replace(a,b,1)
rep("import http from 'node:http';","import http from 'node:http';\nimport {openCore, generate} from './upgrade-core.mjs';")
rep("const PORT = 4517;","const PORT = 4517;\nlet _core;\nconst core=()=>_core??=openCore(LI);")
rep("const brainFile = f => { const p = path.join(LI, 'brain', f); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : ''; };","const brainFile = f => core().read(f);")
rep("const readWeek = () => fs.readFileSync(WEEK, 'utf8');\nfunction writeWeek(src) { fs.writeFileSync(WEEK + '.tmp', src); fs.renameSync(WEEK + '.tmp', WEEK); }","const readWeek = () => core().read('week.md',parseWeek);\nfunction writeWeek(src) { core().write('week.md',src,parseWeek); }")
rep("const state = () => ({ posts: view(), sending, editing: editing?.key ?? null, planning, planError, brain: brain() });","const state = () => { const posts=view(), b=brain(); return { posts, sending, editing: editing?.key ?? null, planning, planError, brain:b, monitor:core().monitor(), forecasts:Object.fromEntries([...new Set(posts.map(p=>p.kind))].map(k=>[k,core().intelligence(b.history,k)])) }; };")
rep("writeWeek(updatePost(readWeek(), p.key, { status: verify(approved, result) }));","const status=verify(approved,result); core().finish(p,status); writeWeek(updatePost(readWeek(), p.key, { status }));")
rep("writeWeek(updatePost(readWeek(), p.key, { status }));\n  }\n}","core().finish(p,status); writeWeek(updatePost(readWeek(), p.key, { status }));\n  }\n}")
rep("  if (url.pathname === '/api/plan') {","""  if (url.pathname === '/api/generate') {
    if (busy) return json(409,{error:busy});
    const context=String(body.context??'').trim();
    if(!context||context.length>12000)return json(400,{error:'Enter context (up to 12,000 characters).'});
    return json(200,await generate({provider:body.provider,context,style:brainFile('style.md'),root:LI,event:core().event}));
  }
  if (url.pathname === '/api/new') {
    if (busy) return json(409,{error:busy});
    const project=clean(body.project||'New post'),kind=clean(body.kind||'project showcase');
    if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(body.date??'')||!/^\\d{2}:\\d{2}$/.test(body.time??'')||!Number.isFinite(+slotDate(body.date,body.time)))return json(400,{error:'Choose a valid date and time.'});
    const src=readWeek(),posts=parseWeek(src).posts;
    if(posts.some(p=>p.date===body.date&&p.time===body.time&&p.status!=='skipped'))return json(409,{error:'That slot is occupied.'});
    const text=String(body.text??'').trim();if(!text||text.length>3000||/^## /m.test(text))return json(400,{error:'Enter valid post text (1–3000 characters).'});
    const n=Math.max(0,...posts.map(p=>p.n))+1, day=DAYS[new Date(body.date+'T00:00:00Z').getUTCDay()];
    writeWeek(src.trimEnd()+'\\n\\n## Post '+n+' · '+day+' '+body.date+' '+body.time+' IST · '+kind+' · '+project+'   [status: drafted]\\nWhy: Manual draft\\nMedia: none\\n\\n'+text+'\\n');
    core().event('draft-created',project);return json(200,state());
  }
  if (url.pathname === '/api/plan') {""")
rep("      writeWeek(updatePost(readWeek(), p.key, { ...e.patch, status: 'sending' }));","      if (/interrupted|left no result|was created/i.test(p.status)) return json(409,{error:'Prior publishing result is uncertain. Check Uplika before proceeding.'});\n      core().reserve(e,parseWeek(readWeek()).posts);\n      writeWeek(updatePost(readWeek(), p.key, { ...e.patch, status: 'sending' }));")
rep("  if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json')","""  if(req.method==='POST'&&url.pathname==='/api/upload'){
    if(planning||editing||sending!=null)return json(409,{error:'Another operation is in progress.'});
    const p=find(url.searchParams.get('k'));if(!actionable(p.status))return json(409,{error:'Post is not editable.'});
    const name=path.basename(decodeURIComponent(String(req.headers['x-filename']||''))),ext=path.extname(name).toLowerCase(),type=TYPES[ext];
    if(!type)return json(400,{error:'Select an image or video.'});
    const isVideo=type.startsWith('video/');
    if(p.files.length>=20||(p.files.length&&(isVideo||p.files.some(f=>(TYPES[path.extname(f).toLowerCase()]||'').startsWith('video/')))))return json(400,{error:'One video or up to 20 images per post.'});
    const max=100*1024*1024;if(Number(req.headers['content-length']||0)>max)return json(413,{error:'Maximum upload size is 100 MB.'});
    const chunks=[];let size=0;
    for await(const c of req){size+=c.length;if(size>max)return json(413,{error:'Maximum upload size is 100 MB.'});chunks.push(c);}
    if(!size)return json(400,{error:'Empty file.'});
    const data=Buffer.concat(chunks),dir=path.join(LI,'data','uploads');fs.mkdirSync(dir,{recursive:true});
    const signature=crypto.createHash('sha256').update(data).digest('hex');
    const f=path.join(dir,signature+ext);
    if(p.files.includes(f))return json(409,{error:'Already attached.'});
    if(!fs.existsSync(f))fs.writeFileSync(f,data,{flag:'wx'});
    const latest=find(p.key);if(!actionable(latest.status))return json(409,{error:'Post changed while uploading.'});
    writeWeek(updatePost(readWeek(),p.key,{files:[...latest.files,f]}));
    core().event('media-upload',name);return json(200,state());
  }
  if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json')""")
rep("    case '/api/save':","""    case '/api/remove-media': {
      if (!actionable(p.status))return json(409,{error:'Post is not editable.'});
      const i=Number(body.index);if(!Number.isInteger(i)||i<0||i>=p.files.length)return json(400,{error:'Invalid attachment.'});
      writeWeek(updatePost(readWeek(),p.key,{files:p.files.filter((_,j)=>i!==j)}));break;
    }
    case '/api/save':""")
rep("main{max-width:920px;","main{max-width:1140px;")
rep("const d=D,tabs=[['next','Next posts'],['ideas','Ideas'],['posted','Posted']];","const d=D,tabs=[['next','Next posts'],['calendar','Calendar'],['compose','Compose'],['ideas','Ideas'],['posted','Posted'],['monitor','Monitor']];")
rep("    toolbar(),\n    ui.tab==='next'?nextTab():ui.tab==='ideas'?ideasTab():postedTab());","    ['next','ideas','posted'].includes(ui.tab)?toolbar():'',\n    ui.tab==='next'?nextTab():ui.tab==='ideas'?ideasTab():ui.tab==='posted'?postedTab():ui.tab==='calendar'?calendarView():ui.tab==='compose'?composeView():monitorView());")
rep("  const media=mediaOf(p);","  const media=mediaOf(p);\n  const attachments=mediaControls(p,err,vals);\n  const gen=generator(ta,()=>p.project+'\\\\n'+ta.value,err);\n  const forecast=D.forecasts?.[p.kind];")
rep("    ta,h('div',{class:'row',style:'margin-top:6px'},count),media,","    ta,h('div',{class:'row',style:'margin-top:6px'},count),gen,media,attachments,forecast?.estimate!=null?h('p',{class:'why'},'Estimated impressions: ~'+forecast.estimate+' (historical baseline; '+forecast.sample+' matching posts, not a guarantee)'):'',")
rep("// ---- Ideas ----",r"""function providerSelect(){return h('select',{'aria-label':'Writing provider'},...['auto','agy','ollama','claude'].map((v,i)=>h('option',{value:v},['Auto: AGY → Ollama','AGY','Local Ollama','Claude'][i])))}
function generator(ta,context,err){
  const select=providerSelect(),button=h('button',{onclick:async()=>{button.disabled=true;button.textContent='Generating…';err.textContent='';try{const r=await api('/api/generate',{provider:select.value,context:context()});ta.value=r.text;ta.dispatchEvent(new Event('input'));err.textContent='Draft generated with '+r.provider+'. Review and save before scheduling.'}catch(e){err.textContent=e.message}finally{button.disabled=false;button.textContent='Generate draft'}}},'Generate draft');
  return h('div',{class:'row'},select,button);
}
function mediaControls(p,err,vals){
  const input=h('input',{type:'file',accept:'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm',multiple:true,'aria-label':'Attach media'});
  const upload=h('button',{onclick:async()=>{upload.disabled=true;try{const saved=await api('/api/save',vals());for(const f of input.files){const r=await fetch('/api/upload?k='+encodeURIComponent(p.key),{method:'POST',headers:{'x-token':T,'x-filename':encodeURIComponent(f.name),'content-type':'application/octet-stream'},body:f});const d=await r.json();if(!r.ok)throw new Error(d.error)}await load()}catch(e){err.textContent=e.message}finally{upload.disabled=false}}},'Upload selected files');
  return h('div',{},h('div',{class:'row'},input,upload),...p.files.map((f,i)=>h('div',{class:'row'},h('span',{},f.name),h('button',{onclick:async()=>{try{await api('/api/save',vals());await act('/api/remove-media',{key:p.key,index:i},err)}catch(e){err.textContent=e.message}}},'Remove'))));
}
function calendarView(){
  const slots=allSlots(),today=new Date(Date.now()+5.5*36e5).toISOString().slice(0,10);
  return h('div',{},h('h2',{},'Next 14 days'),h('div',{class:'calendar'},...Array.from({length:14},(_,i)=>{const date=new Date(Date.parse(today)+i*864e5).toISOString().slice(0,10);const ss=slots.filter(s=>(s.open?s.date:s.lead.date)===date);return h('div',{class:'card calday'},h('b',{},date),...ss.map(s=>h('button',{onclick:()=>{ui.tab='next';ui.status='all';ui.q='';render();if(!s.open)document.getElementById('slot-'+s.n)?.scrollIntoView()}},(s.open?s.time+' · Open':s.lead.time+' · '+s.lead.project+' · '+group(s)))),ss.length?'':h('p',{class:'muted'},'No posts'))})));
}
function composeView(){
  const project=h('input',{placeholder:'Project or topic'}),kind=h('input',{value:'project showcase','aria-label':'Post type'}),date=h('input',{type:'date','aria-label':'Date'}),time=h('input',{type:'time','aria-label':'Time IST'}),context=h('textarea',{placeholder:'Facts, what you built, and optional media description'}),ta=h('textarea',{placeholder:'Review your draft here'}),err=h('p',{class:'why',role:'status'});
  return h('div',{class:'card'},h('h2',{},'Create a post'),h('div',{class:'row'},project,kind,date,time),context,generator(ta,()=>project.value+'\\n'+context.value,err),ta,h('button',{class:'send',onclick:async()=>{try{const d=await api('/api/new',{project:project.value,kind:kind.value,date:date.value,time:time.value,text:ta.value});ui.tab='next';ui.status='waiting';ui.q='';load(d)}catch(e){err.textContent=e.message}}},'Save draft — attach media on Next posts'),err);
}
function monitorView(){
  const m=D.monitor||{};
  return h('div',{},h('div',{class:'card'},h('h2',{},'System activity'),h('p',{},'SQLite storage · local dashboard · approval required'),...((m.posts||[]).map(x=>h('p',{},x.status+': '+x.count)))),h('div',{class:'card'},h('h2',{},'Publishing attempts'),...((m.attempts||[]).map(x=>h('p',{},x.slot+' · '+x.state)))),h('div',{class:'card'},h('h2',{},'Recent events'),...((m.events||[]).map(x=>h('p',{},x.ts+' · '+x.kind+' · '+x.detail))),h('button',{onclick:()=>load()},'Refresh')));
}
// ---- Ideas ----""")
rep("</style></head><body><main>",".calendar{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px}.calday{margin:0;min-height:120px;padding:12px}.calday button{display:block;width:100%;text-align:left;font-size:12px;margin-top:6px}.tabs{flex-wrap:wrap}\n</style></head><body><main>")
p.write_text(s,encoding='utf-8')
print('Patched dashboard successfully')
