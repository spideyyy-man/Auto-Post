from pathlib import Path
base=Path(__file__).parent
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
def rep(a,b):
 global s
 if s.count(a)!=1:raise RuntimeError(f'{a[:100]} ({s.count(a)})')
 s=s.replace(a,b,1)
rep("import {openOps,maintain,fullBackup,analyticsSummary,verifyBackup} from './operations.mjs';","import {openOps,maintain,fullBackup,analyticsSummary,verifyBackup} from './operations.mjs';\nimport {library} from './media-intelligence.mjs';\nimport {openLearning,performanceBacktest} from './learning-core.mjs';")
rep("const ops=()=>_ops??=openOps(LI);","const ops=()=>_ops??=openOps(LI);\nlet _library,_learning,sourceBusy=false;\nconst sources=()=>_library??=library(LI),learning=()=>_learning??=openLearning(LI);")
rep("return json(200,analyticsSummary(brain().history));","return json(200,{...analyticsSummary(brain().history),backtest:performanceBacktest(brain().history)});")
rep("  if (req.method === 'GET' && url.pathname === '/api/operations')","""  if(req.method==='GET'&&url.pathname==='/api/source/list')return json(200,{files:sources().list(),busy:sourceBusy});
  if(req.method==='GET'&&url.pathname==='/api/memory/list')return json(200,{examples:learning().list()});
  if(req.method==='POST'&&url.pathname==='/api/source/upload'){
    const name=path.basename(decodeURIComponent(String(req.headers['x-filename']||''))),max=50*1024*1024;
    if(Number(req.headers['content-length']||0)>max)return json(413,{error:'Maximum source size is 50 MB.'});
    let size=0;const chunks=[];for await(const c of req){size+=c.length;if(size>max)return json(413,{error:'Maximum source size is 50 MB.'});chunks.push(c);}
    const r=sources().add(name,Buffer.concat(chunks));return json(200,{id:r.id,name:r.name});
  }
  if (req.method === 'GET' && url.pathname === '/api/operations')""")
rep("  if(url.pathname==='/api/operations/settings')","""  if(url.pathname==='/api/memory/save'){
    const p=find(String(body.key));if(!['drafted','approved'].includes(p.status)&&!p.status.startsWith('scheduled '))return json(409,{error:'Choose a saved draft or previously scheduled post.'});
    return json(200,{id:learning().save(p.project,p.text)});
  }
  if(url.pathname==='/api/memory/remove'){learning().remove(String(body.id));return json(200,{examples:learning().list()});}
  if(url.pathname==='/api/memory/search'){
    if(sourceBusy||studio().busy())return json(409,{error:'Local AI is busy.'});
    sourceBusy=true;try{return json(200,await learning().search(body.query));}finally{sourceBusy=false;}
  }
  if(url.pathname==='/api/source/inspect'){
    if(sourceBusy||studio().busy())return json(409,{error:'Local AI is busy.'});
    sourceBusy=true;try{return json(200,await sources().inspect(String(body.id)));}finally{sourceBusy=false;}
  }
  if(url.pathname==='/api/operations/settings')""")
rep("  if(url.pathname==='/api/jobs/write')return json(202,studio().submit('write',{provider:body.provider||'auto',context:body.context,style:ops().preference().body}));","  if(url.pathname==='/api/jobs/write'){if(sourceBusy)return json(409,{error:'Local source analysis is running.'});return json(202,studio().submit('write',{provider:body.provider||'auto',context:body.context,style:ops().preference().body}));}")
rep("if (busy) return json(409,{error:busy});\n    const context=String(body.context??'').trim();","if (busy||sourceBusy) return json(409,{error:busy||'Local source analysis is running.'});\n    const context=String(body.context??'').trim();")
rep("  if(url.pathname==='/api/jobs/vision'){","  if(url.pathname==='/api/jobs/vision'){\n    if(sourceBusy)return json(409,{error:'Local source analysis is running.'});")
rep("||studio().busy()||scheduler().overview()","||studio().busy()||sourceBusy||scheduler().overview()")
rep("!studio().busy() && Date.now()","!studio().busy() && !sourceBusy && Date.now()")
rep("['studio','AI Studio'],['operations','Operations']","['studio','AI Studio'],['sources','Source library'],['memory','Writing memory'],['operations','Operations']")
rep("ui.tab==='studio'?studioView():ui.tab==='operations'","ui.tab==='studio'?studioView():ui.tab==='sources'?sourceView():ui.tab==='memory'?memoryView():ui.tab==='operations'")
rep("suggest,alternatives,gen,revisionControls(p,ta,err),","suggest,alternatives,gen,revisionControls(p,ta,err),h('button',{onclick:async()=>{try{await api('/api/memory/save',{key:p.key});err.textContent='Saved current stored draft as a writing example.'}catch(e){err.textContent=e.message}}},'Remember saved draft'),")
rep("function operationsView(){",r"""function sourceView(){
 const content=h('div'),status=h('p',{class:'why',role:'status'}),input=h('input',{type:'file',accept:'.pdf,.txt,.md,.mp4,.mov,.webm,.png,.jpg,.jpeg,.webp','aria-label':'Upload source for local inspection'});
 const refresh=async()=>{try{const r=await api('/api/source/list');content.replaceChildren(...r.files.map(f=>h('div',{class:'card'},h('b',{},f.name),h('p',{class:'why'},Math.round(f.bytes/1024)+' KB · '+f.ext),f.result?h('details',{},h('summary',{},'Reviewed source excerpt'),h('p',{class:'why'},f.result.scope),h('p',{class:'preview'},f.result.text),!f.result.restricted?h('button',{onclick:()=>{composeSeed={'What it is':f.result.text.slice(0,4500)};ui.tab='compose';render()}},'Use excerpt in Compose'):''):h('button',{disabled:r.busy,onclick:async e=>{const b=e.currentTarget;b.disabled=true;status.textContent='Local inspection running…';try{await api('/api/source/inspect',{id:f.id});status.textContent='Extracted. Review the result before using it.';await refresh()}catch(ex){status.textContent=ex.message}finally{b.disabled=false}}},'Inspect locally'),f.error?h('p',{class:'err'},f.error):'')));if(!r.files.length)content.textContent='No sources uploaded.'}catch(e){status.textContent=e.message}};
 const upload=h('button',{onclick:async()=>{const f=input.files[0];if(!f)return;upload.disabled=true;try{const r=await fetch('/api/source/upload',{method:'POST',headers:{'x-token':T,'x-filename':encodeURIComponent(f.name),'content-type':'application/octet-stream'},body:f});const j=await r.json();if(!r.ok)throw Error(j.error);input.value='';status.textContent='Source saved locally. Select Inspect locally.';await refresh()}catch(e){status.textContent=e.message}finally{upload.disabled=false}}},'Upload source');
 void refresh();return h('div',{},h('h2',{},'Source library'),h('p',{class:'why'},'Local PDF and text extraction, image descriptions and three-frame video sampling. Files are not attached to published posts. Review excerpts before sending them to any AI provider.'),h('div',{class:'card'},h('div',{class:'row'},input,upload),status),content);
}
function memoryView(){
 const content=h('div'),result=h('div'),err=h('p',{class:'why',role:'status'}),query=h('input',{placeholder:'Search remembered writing examples','aria-label':'Search memory'});
 const refresh=async()=>{const r=await api('/api/memory/list');content.replaceChildren(...r.examples.map(x=>h('div',{class:'card'},h('b',{},x.project),h('p',{class:'preview'},x.body),h('button',{onclick:async()=>{if(window.confirm('Remove this writing example?')){await api('/api/memory/remove',{id:x.id});await refresh()}}},'Remove example'))));if(!r.examples.length)content.textContent='Save an example from a draft card first.'};
 void refresh().catch(e=>err.textContent=e.message);
 return h('div',{},h('h2',{},'Writing memory'),h('p',{class:'why'},'Only examples you explicitly remember are indexed. Semantic embeddings run on your local Ollama model; keyword matching is the fallback.'),h('div',{class:'card'},h('div',{class:'row'},query,h('button',{onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{const r=await api('/api/memory/search',{query:query.value});result.replaceChildren(h('p',{class:'why'},r.method),...r.matches.map(x=>h('div',{class:'card'},h('b',{},x.project),h('p',{class:'preview'},x.body))))}catch(ex){err.textContent=ex.message}finally{b.disabled=false}}},'Search')),err,result),content);
}
function operationsView(){""")
rep("h('p',{class:'why'},'Use comparable fresh analytics exports before drawing conclusions.')","h('p',{class:'why'},a.backtest?.note||''),a.backtest?.available?h('div',{class:'card'},h('b',{},'Exploratory historical prediction errors'),h('p',{},'Category model MAE: '+a.backtest.categoryMAE+' · Global baseline MAE: '+a.backtest.baselineMAE+' impressions ('+a.backtest.n+' posts)')):'',h('p',{class:'why'},'Use comparable fresh analytics exports before drawing conclusions.')")
rep("onclick:async e=>{e.currentTarget.disabled=true;try{await act('/api/batch/confirm',{keys,confirmation:r.confirmation},err)}finally{e.currentTarget.disabled=false}}","onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{await act('/api/batch/confirm',{keys,confirmation:r.confirmation},err)}finally{b.disabled=false}}")
p.write_text(s,encoding='utf-8')
p=base/'operations.mjs';s=p.read_text(encoding='utf-8')
rep("'data/approved-media','data/linkedin-posts.json'","'data/approved-media','data/source-media','data/linkedin-posts.json'")
p.write_text(s,encoding='utf-8')
for name in ['test_acceptance.mjs','test_browser.mjs','test_upgrade.mjs']:
 p=base/name;s=p.read_text(encoding='utf-8');assert "'operations.mjs']" in s;s=s.replace("'operations.mjs']","'operations.mjs','media-intelligence.mjs','learning-core.mjs','extract-document.py']");p.write_text(s,encoding='utf-8')
print('Source library and local writing memory connected')
