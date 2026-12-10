from pathlib import Path
import shutil
p=Path(__file__).parent/'gallery-ui.js'
s=p.read_text(encoding='utf8')
def rep(a,b):
 global s
 if s.count(a)!=1:raise RuntimeError(f'Expected one match, got {s.count(a)}: {a[:100]}')
 s=s.replace(a,b,1)
rep("let galleryFilter='all',galleryQuery='',galleryStyle='grid';","""let galleryFilter='all',galleryQuery='',galleryStyle='grid',galleryOrder='recent',galleryCollection='';
const contentPlatforms={linkedin:'LinkedIn',youtube:'YouTube',instagram:'Instagram',facebook:'Facebook',threads:'Threads',x:'X'};
const platformLabel=p=>contentPlatforms[p]||p;
const contentLimits={linkedin:3000,youtube:5000,instagram:2200,facebook:5000,threads:500,x:280};
const platformOptions=(current,exclude)=>Object.entries(contentPlatforms).filter(([k])=>k!==exclude).map(([k,v])=>h('option',{value:k,selected:k===current},v));""")
rep("const text=kind==='bank'?p.title+' '+p.body:p.project+' '+p.text;","const text=kind==='bank'?p.title+' '+p.body+' '+(p.meta?.collection||'')+' '+(p.meta?.tags||[]).join(' '):p.project+' '+p.text;")
rep("return text.toLowerCase().includes(q)&&(galleryFilter==='all'||galleryFilter===platform||galleryFilter===state);","return text.toLowerCase().includes(q)&&(!galleryCollection||kind==='bank'&&p.meta?.collection===galleryCollection)&&(galleryFilter==='all'||galleryFilter===platform||galleryFilter===state);")
rep("  body.replaceChildren(h('div',{class:galleryStyle==='grid'?'gallery-grid':''},...all.map","  if(galleryOrder==='priority')all.sort((a,b)=>(b.p.meta?.priority||0)-(a.p.meta?.priority||0));if(galleryOrder==='title')all.sort((a,b)=>String(a.p.title||a.p.project).localeCompare(String(b.p.title||b.p.project)));\n  body.replaceChildren(h('div',{class:galleryStyle==='grid'?'gallery-grid':''},...all.map")
rep("...['all','draft','ready','planned','scheduled','queued','history','linkedin','youtube'].map","...['all','draft','ready','planned','scheduled','queued','history',...Object.keys(contentPlatforms)].map")
rep(" const newPost=async platform=>"," const collectionFilter=h('select',{'aria-label':'Gallery collection'},h('option',{value:''},'All collections'),...[...new Set((D.gallery||[]).map(p=>p.meta?.collection).filter(Boolean))].sort().map(v=>h('option',{value:v,selected:galleryCollection===v},v)));collectionFilter.addEventListener('change',()=>{if(galleryFlush){collectionFilter.value=galleryCollection;return}galleryCollection=collectionFilter.value;list()});\n const sortFilter=h('select',{'aria-label':'Gallery sort'},...['recent','priority','title'].map(v=>h('option',{value:v,selected:galleryOrder===v},v)));sortFilter.addEventListener('change',()=>{if(galleryFlush){sortFilter.value=galleryOrder;return}galleryOrder=sortFilter.value;list()});\n const newPost=async platform=>")
rep("p.platform==='youtube'?'YouTube':'LinkedIn'","platformLabel(p.platform)")
rep("h('p',{class:'why'},p.assets.length+' attachment(s)'),h('div',{class:'row'}","h('p',{class:'why'},p.assets.length+' attachment(s)'),h('p',{class:'why'},[p.meta?.collection,...(p.meta?.tags||[]),p.meta?.priority===2?'High priority':p.meta?.priority===1?'Normal priority':'',p.meta?.sourceId?'Variant':''].filter(Boolean).join(' · ')),h('div',{class:'row'}")
rep("h('button',{onclick:()=>newPost('youtube')},'New YouTube video'),search,select","h('button',{onclick:()=>newPost('youtube')},'New YouTube video'),h('select',{'aria-label':'New platform draft',onchange:e=>{const v=e.target.value;e.target.value='';if(v)void newPost(v)}},h('option',{value:''},'Other platform…'),...platformOptions('','linkedin').filter((_,i)=>i!==0)),search,select,collectionFilter,sortFilter")
rep("h('option',{value:'linkedin',selected:post.platform==='linkedin'},'LinkedIn'),h('option',{value:'youtube',selected:post.platform==='youtube'},'YouTube')","...platformOptions(post.platform)")
rep("platform.value==='linkedin'?'LinkedIn preview':'YouTube preview'","platformLabel(platform.value)+' preview'")
rep("platform.value==='linkedin'&&(ids.length>=20||ids.length&&(video||videos))","platform.value!=='youtube'&&(ids.length>=20||ids.length&&(video||videos))")
rep("This platform accepts one video or, for LinkedIn, up to 20 images.","Workspace media rule: one video or up to 20 images; YouTube accepts one video. Review platform-specific requirements.")
rep("YouTube publishing is not connected. Keep this draft in the bank.","Only LinkedIn calendar assignment is connected. Export other platform drafts manually.")
rep(" const exportBtn=h('button'"," const org=h('div'),variantBox=h('div'),reviewBox=h('div');\n const exportBtn=h('button'")
rep(" drawMedia();\n container.replaceChildren",""" const collection=h('input',{'aria-label':'Post collection',placeholder:'Collection / campaign',value:initial.meta?.collection||''}),tags=h('input',{'aria-label':'Post tags',placeholder:'Tags, separated by commas',value:(initial.meta?.tags||[]).join(', ')}),priority=h('select',{'aria-label':'Post priority'},...[[0,'No priority'],[1,'Normal'],[2,'High']].map(([v,l])=>h('option',{value:v,selected:(initial.meta?.priority||0)===v},l)));
 org.append(h('h3',{},'Organization'),collection,tags,priority,h('button',{onclick:async()=>{if(!await flush())return;try{const r=await api('/api/gallery/meta',{id:post.id,revision:post.revision,collection:collection.value,tags:tags.value.split(',').map(t=>t.trim()).filter(Boolean),priority:Number(priority.value)});post.meta=r.meta;status.textContent='Organization saved.'}catch(e){status.textContent=e.message}}},'Save organization'));
 const review=h('button',{onclick:async()=>{if(!await flush())return;try{const r=await api('/api/intelligence/review',{id:post.id,text:body.value,platform:platform.value});renderContentReview(r,reviewBox)}catch(e){status.textContent=e.message}}},'Score content');
 const remember=h('button',{onclick:async()=>{if(!await flush())return;if(!window.confirm('Remember this saved draft as a writing example?'))return;try{await api('/api/gallery/remember',{id:post.id,revision:post.revision});status.textContent='Saved as an explicit writing example.'}catch(e){status.textContent=e.message}}},'Remember writing style');
 const variants=h('button',{onclick:async()=>{if(!await flush())return;const target=h('select',{'aria-label':'Variant platform'},...platformOptions('',post.platform)),vt=h('input',{'aria-label':'Variant title',value:post.title}),vb=h('textarea',{'aria-label':'Variant text'}),note=h('p',{class:'why'}),attachments=h('div'),chosen=new Set();vb.value=post.body;
  function pick(){chosen.clear();attachments.replaceChildren(...post.assets.map(a=>{const c=h('input',{type:'checkbox',disabled:target.value==='youtube'&&!a.type.startsWith('video/')});c.addEventListener('change',()=>{if(c.checked)chosen.add(a.id);else chosen.delete(a.id)});return h('label',{class:'row'},c,a.name)}));note.textContent=vb.value.length+' / '+contentLimits[target.value]+' workspace characters. Review and shorten text if needed; select compatible media.';}
  target.addEventListener('change',pick);vb.addEventListener('input',()=>{note.textContent=vb.value.length+' / '+contentLimits[target.value]+' workspace characters.'});pick();
  variantBox.replaceChildren(h('h3',{},'Create platform variant'),h('p',{class:'why'},'Starts with the exact source text to avoid invented facts. Edit before saving. AI generation is optional; review its output and platform constraints.'),target,vt,vb,generator(vb,()=>('Rewrite for '+platformLabel(target.value)+' using only these facts and source text. Target workspace limit '+contentLimits[target.value]+' characters. '+vt.value+'\\n'+post.body).slice(0,4500),note),note,attachments,h('button',{onclick:async()=>{try{const r=await api('/api/gallery/variant',{id:post.id,revision:post.revision,platform:target.value,title:vt.value,text:vb.value,assets:post.assets.filter(a=>chosen.has(a.id)).map(a=>a.id)});closed=true;galleryFlush=null;editBank(r.post,container,outerStatus)}catch(e){note.textContent=e.message}}},'Save variant as new draft'),h('button',{onclick:()=>variantBox.replaceChildren()},'Close'));
 }},'Create platform variant');
 drawMedia();
 container.replaceChildren""")
rep("back,manual,ready,revisions,showSchedule,exportBtn","back,manual,ready,revisions,showSchedule,exportBtn,review,remember,variants")
rep("drop,useLibrary,libraryBox,media,schedule,history","drop,useLibrary,libraryBox,media,org,reviewBox,variantBox,schedule,history")
s+=r'''
function renderContentReview(r,box){
 box.replaceChildren(h('div',{class:'card'},h('h3',{},'Editorial quality: '+r.score+' / 100'),h('p',{class:'why'},r.note+' '+r.words+' words · '+r.characters+' characters'),...r.checks.map(c=>h('p',{class:c.pass?'why':'err'},(c.pass?'Pass: ':'Review: ')+c.label+' ('+(c.pass?c.points:0)+'/'+c.points+')'+(c.pass?'':' — '+c.advice))),...r.warnings.map(w=>h('p',{class:w.level==='error'?'err':'why'},w.message))));
}
function renderAudit(r,box){
 box.replaceChildren(h('h3',{},'Scheduling audit'),h('p',{class:'why'},r.future+' future slots · '+r.problems.length+' flagged slots · '+r.duplicates.length+' identical text pairs · '+r.missed.length+' missed drafts'),h('p',{class:'why'},r.note),...r.problems.map(p=>h('div',{class:'card'},h('b',{},p.project+' · '+p.date+' '+p.time+' IST'),...p.errors.map(x=>h('p',{class:'err'},x)),...p.warnings.map(x=>h('p',{class:'why'},x)))),...r.duplicates.map(p=>h('p',{class:'err'},'Review duplicate text: '+p.first+' and '+p.second)),...r.missed.map(p=>h('p',{class:'why'},'Missed draft: '+p.project+' · '+p.date+' '+p.time)));
}
function intelligenceView(){
 const content=h('div'),status=h('p',{class:'why',role:'status'}),kind=h('select',{'aria-label':'Historical post category'}),performance=h('div'),style=h('div'),audit=h('div',{class:'card'});
 async function refresh(){
  try{const r=await api('/api/intelligence?kind='+encodeURIComponent(kind.value||'')),p=r.performance,s=r.style,selected=kind.value;
   kind.replaceChildren(h('option',{value:''},'All categories'),...r.kinds.map(k=>h('option',{value:k,selected:k===selected},k)));
   performance.replaceChildren(h('h3',{},'Historical prediction evaluation'),p.available?h('div',{},h('p',{},'Exploratory estimate: '+p.estimate+' impressions'),h('p',{},'Illustrative error range: '+p.illustrativeRange.join(' – ')),h('p',{class:'why'},'Selected model: '+p.chosen+' · '+p.n+' measured posts · '+p.matching+' category matches'),h('p',{class:'why'},'Cross-validated MAE — global: '+p.mae.global+'; category: '+p.mae.category)):h('p',{},'Insufficient historical measurements ('+p.n+').'),h('p',{class:'why'},p.note));
   style.replaceChildren(h('h3',{},'Writing style profile'),h('p',{},s.count+' explicitly saved examples'),s.metrics?h('p',{class:'why'},'Median words: '+s.metrics.medianWords+' · paragraphs: '+s.metrics.medianParagraphs+' · hashtags: '+s.metrics.medianHashtags+' · question endings: '+s.metrics.questionEndingPercent+'%'):'',h('p',{class:'why'},s.note||'Save examples from a gallery or planned draft.'),s.style?h('p',{},s.style):'',h('p',{class:'why'},'Enable Use learned style in the AI writer to apply these formatting preferences. No saved example text is included.'));
   renderAudit(r.schedule,audit);
  }catch(e){status.textContent=e.message}
 }
 kind.addEventListener('change',()=>void refresh());void refresh();
 const sample=h('textarea',{'aria-label':'Text for editorial review',placeholder:'Paste text to review'}),platform=h('select',{'aria-label':'Review platform'},...platformOptions('linkedin')),result=h('div');
 return h('div',{},h('h2',{},'Content intelligence'),h('p',{class:'why'},'Local editorial and historical analysis. No Docker, no live publishing, no automatic AI model startup.'),status,h('div',{class:'card'},h('h3',{},'Review content'),platform,sample,h('button',{onclick:async()=>{try{renderContentReview(await api('/api/intelligence/review',{text:sample.value,platform:platform.value}),result)}catch(e){status.textContent=e.message}}},'Analyze text'),result),h('div',{class:'card'},kind,performance),h('div',{class:'card'},style),audit);
}
'''
backup=p.with_suffix('.js.before-content-intelligence')
if backup.exists():raise RuntimeError('UI backup already exists')
shutil.copy2(p,backup);p.write_text(s,encoding='utf8')
print('Gallery organization, platform variant editor, intelligence tab and schedule audit UI integrated.')
