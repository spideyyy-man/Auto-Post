let galleryFilter='all',galleryQuery='',galleryStyle='grid',galleryOrder='recent',galleryCollection='';
const contentPlatforms={linkedin:'LinkedIn',youtube:'YouTube',instagram:'Instagram',facebook:'Facebook',threads:'Threads',x:'X'};
const platformLabel=p=>contentPlatforms[p]||p;
const contentLimits={linkedin:3000,youtube:5000,instagram:2200,facebook:5000,threads:500,x:280};
const platformOptions=(current,exclude)=>Object.entries(contentPlatforms).filter(([k])=>k!==exclude).map(([k,v])=>h('option',{value:k,selected:k===current},v));
const galleryURL=a=>'/gallery/media?id='+encodeURIComponent(a.id)+'&t='+T;
function assetPreview(a,controls=false){
 return a.type.startsWith('video/')?h('video',{src:galleryURL(a),controls,preload:'metadata',muted:!controls,playsinline:true}):h('img',{src:galleryURL(a),alt:a.name,loading:'lazy'});
}
function galleryView(){
 const body=h('div'),status=h('p',{class:'why',role:'status'}),search=h('input',{placeholder:'Search posts','aria-label':'Search gallery',value:galleryQuery});
 const list=()=>{
  const q=galleryQuery.toLowerCase(),bank=(D.gallery||[]).filter(p=>!p.linked_key).map(p=>({kind:'bank',p})),planned=D.posts.filter(p=>p.locked).map(p=>({kind:'plan',p}));
  const all=[...bank,...planned].filter(({kind,p})=>{
   const text=kind==='bank'?p.title+' '+p.body+' '+(p.meta?.collection||'')+' '+(p.meta?.tags||[]).join(' '):p.project+' '+p.text;
   const state=kind==='bank'?p.state:p.status.startsWith('scheduled')?'scheduled':p.actionable?'planned':p.status==='sending'?'queued':'history';
   const platform=kind==='bank'?p.platform:'linkedin';
   return text.toLowerCase().includes(q)&&(!galleryCollection||kind==='bank'&&p.meta?.collection===galleryCollection)&&(galleryFilter==='all'||galleryFilter===platform||galleryFilter===state);
  });
  if(galleryOrder==='priority')all.sort((a,b)=>(b.p.meta?.priority||0)-(a.p.meta?.priority||0));if(galleryOrder==='title')all.sort((a,b)=>String(a.p.title||a.p.project).localeCompare(String(b.p.title||b.p.project)));
  body.replaceChildren(h('div',{class:galleryStyle==='grid'?'gallery-grid':''},...all.map(({kind,p})=>kind==='bank'?bankTile(p):planTile(p))));
  if(!all.length)body.append(h('p',{class:'why'},'No matching content. Create a post or change the filter.'));
 };
 const collectionFilter=h('select',{'aria-label':'Gallery collection'},h('option',{value:''},'All collections'),...[...new Set((D.gallery||[]).map(p=>p.meta?.collection).filter(Boolean))].sort().map(v=>h('option',{value:v,selected:galleryCollection===v},v)));collectionFilter.addEventListener('change',()=>{if(galleryFlush){collectionFilter.value=galleryCollection;return}galleryCollection=collectionFilter.value;list()});
 const sortFilter=h('select',{'aria-label':'Gallery sort'},...['recent','priority','title'].map(v=>h('option',{value:v,selected:galleryOrder===v},v)));sortFilter.addEventListener('change',()=>{if(galleryFlush){sortFilter.value=galleryOrder;return}galleryOrder=sortFilter.value;list()});
 const newPost=async platform=>{if(galleryFlush){status.textContent='Finish the current draft or return to the gallery first.';return}try{const r=await api('/api/gallery/create',{platform});editBank(r.post,body,status)}catch(e){status.textContent=e.message}};
 const select=h('select',{'aria-label':'Gallery filter'},...['all','draft','ready','planned','scheduled','queued','history',...Object.keys(contentPlatforms)].map(v=>h('option',{value:v,selected:galleryFilter===v},v[0].toUpperCase()+v.slice(1))));
 select.addEventListener('change',()=>{if(galleryFlush){select.value=galleryFilter;return}galleryFilter=select.value;list()});
 search.addEventListener('input',()=>{if(galleryFlush){search.value=galleryQuery;return}galleryQuery=search.value;list()});
 function bankTile(p){
  const cover=h('div',{class:'gallery-cover'},p.assets.length?assetPreview(p.assets[0]):h('span',{},p.platform==='youtube'?'VIDEO DRAFT':'TEXT POST'));
  return h('div',{class:'card gallery-tile'},cover,h('div',{class:'gallery-info'},h('div',{class:'row'},h('span',{class:'tag'},platformLabel(p.platform)),h('span',{class:'chip'},p.state==='ready'?'Ready · unscheduled':'Draft · unscheduled')),h('h3',{},p.title||'Untitled post'),h('p',{class:'gallery-preview'},p.body.slice(0,160)+(p.body.length>160?'…':'')),h('p',{class:'why'},p.assets.length+' attachment(s)'),h('p',{class:'why'},[p.meta?.collection,...(p.meta?.tags||[]),p.meta?.priority===2?'High priority':p.meta?.priority===1?'Normal priority':'',p.meta?.sourceId?'Variant':''].filter(Boolean).join(' · ')),h('div',{class:'row'},h('button',{onclick:()=>editBank(p,body,status)},'Edit post'),h('button',{onclick:async()=>{try{const r=await api('/api/gallery/duplicate',{id:p.id});editBank(r.post,body,status)}catch(e){status.textContent=e.message}}},'Duplicate'))));
 }
 function planTile(p){
  const f=p.files[0],cover=h('div',{class:'gallery-cover'},f?(f.type==='video'?h('video',{src:'/media?k='+p.key+'&i=0&t='+T,preload:'metadata',muted:true,playsinline:true}):h('img',{src:'/media?k='+p.key+'&i=0&t='+T,alt:f.name,loading:'lazy'})):h('span',{},'LINKEDIN POST'));
  const open=()=>{ui.tab='next';ui.status='all';ui.q='';render();document.getElementById('slot-'+p.n)?.scrollIntoView({block:'start'})};
  return h('div',{class:'card gallery-tile'},cover,h('div',{class:'gallery-info'},h('div',{class:'row'},h('span',{class:'tag'},'LinkedIn'),chip(p.status)),h('h3',{},p.project),h('p',{class:'gallery-preview'},p.text.slice(0,160)+(p.text.length>160?'…':'')),h('p',{class:'why'},p.date+' · '+p.time+' IST'),h('div',{class:'row'},h('button',{onclick:open},p.actionable?'Edit / schedule':'View post'),h('button',{onclick:()=>{ui.tab='calendar';render()}},'Calendar'))));
 }
 list();
 return h('div',{},h('h2',{},'Post gallery'),h('p',{class:'why'},'Prepare content before choosing a date. Ready posts remain unscheduled until you assign a slot; no post is published without separate approval.'),h('div',{class:'gallery-toolbar'},h('button',{class:'send',onclick:()=>newPost('linkedin')},'New LinkedIn post'),h('button',{onclick:()=>newPost('youtube')},'New YouTube video'),h('select',{'aria-label':'New platform draft',onchange:e=>{const v=e.target.value;e.target.value='';if(v)void newPost(v)}},h('option',{value:''},'Other platform…'),...platformOptions('','linkedin').filter((_,i)=>i!==0)),search,select,collectionFilter,sortFilter,h('button',{onclick:()=>{if(galleryFlush)return;galleryStyle=galleryStyle==='grid'?'list':'grid';list()}},'Grid / list')),status,body);
}
function editBank(initial,container,outerStatus){
 let post=initial,ids=initial.assets.map(a=>a.id),assetMap=new Map(initial.assets.map(a=>[a.id,a])),desired=initial.state,dirty=false,timer=null,flight=null,uploading=false,closed=false;
 const title=h('input',{type:'text',placeholder:'Post title or project',value:post.title,'aria-label':'Gallery post title'}),body=h('textarea',{'aria-label':'Gallery post description',placeholder:'Write your post or video description'}),platform=h('select',{'aria-label':'Platform'},...platformOptions(post.platform));
 body.value=post.body;
 const status=h('p',{class:'why',role:'status'},'Saved · revision '+post.revision),media=h('div'),preview=h('div',{class:'gallery-preview-card'}),libraryBox=h('div'),history=h('div'),schedule=h('div'),progress=h('progress',{max:100,value:0});
 progress.hidden=true;
 const fields=()=>({id:post.id,revision:post.revision,title:title.value,body:body.value,platform:platform.value,assets:[...ids],state:desired});
 const drawPreview=()=>{preview.replaceChildren(h('div',{class:'row'},h('span',{class:'tag'},platformLabel(platform.value)+' preview'),h('span',{class:'chip'},desired)),h('b',{},title.value||'Your post'),h('div',{class:'gallery-preview'},body.value||'Description appears here.'),...ids.map(id=>assetPreview(assetMap.get(id),true)),h('p',{class:'why'},'Approximate preview, not the platform’s live layout.'))};
 function drawMedia(){
  media.replaceChildren(...ids.map((id,i)=>{const a=assetMap.get(id);return h('div',{class:'gallery-media-row'},assetPreview(a),h('span',{},a.name+' · '+Math.round(a.bytes/1024)+' KB'),h('button',{disabled:i===0,'aria-label':'Move '+a.name+' earlier',onclick:()=>move(i,-1)},'↑'),h('button',{disabled:i===ids.length-1,'aria-label':'Move '+a.name+' later',onclick:()=>move(i,1)},'↓'),h('button',{onclick:()=>{ids=ids.filter(x=>x!==id);changed();drawMedia()}},'Remove'))}));
  drawPreview();
 }
 function move(i,n){[ids[i],ids[i+n]]=[ids[i+n],ids[i]];changed();drawMedia()}
 function changed(){if(closed)return;desired='draft';dirty=true;status.textContent='Unsaved changes · autosaving…';drawPreview();clearTimeout(timer);timer=setTimeout(()=>void flush(),750)}
 async function flush(){
  clearTimeout(timer);
  if(uploading){status.textContent='Upload in progress. Finish before leaving.';return false;}
  if(flight){const ok=await flight;if(!ok)return false;if(dirty)return flush();return true;}
  if(!dirty)return true;
  dirty=false;const payload=fields();
  flight=(async()=>{try{const r=await api('/api/gallery/save',payload);post=r.post;status.textContent='Saved · revision '+post.revision+(r.duplicates.length?' · identical content also exists in the bank; revise before assigning.':'');return true;}catch(e){dirty=true;status.textContent='Not saved: '+e.message;return false;}})();
  const ok=await flight;flight=null;if(ok&&dirty)return flush();return ok;
 }
 galleryFlush=flush;
 [title,body,platform].forEach(el=>el.addEventListener(el===platform?'change':'input',changed));
 const uploadOne=file=>new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();xhr.open('POST','/api/gallery/upload');xhr.setRequestHeader('x-token',T);xhr.setRequestHeader('x-filename',encodeURIComponent(file.name));xhr.setRequestHeader('content-type','application/octet-stream');
  xhr.upload.onprogress=e=>{if(e.lengthComputable)progress.value=Math.round(100*e.loaded/e.total)};
  xhr.onload=()=>{try{const r=JSON.parse(xhr.responseText);if(xhr.status>=200&&xhr.status<300)resolve(r.asset);else reject(Error(r.error||'Upload failed'));}catch(e){reject(e)}};
  xhr.onerror=()=>reject(Error('Upload interrupted.'));xhr.send(file);
 });
 function attach(a){
  if(ids.includes(a.id))return;
  const videos=ids.some(id=>assetMap.get(id).type.startsWith('video/')),video=a.type.startsWith('video/');
  if(platform.value==='youtube'&&(!video||ids.length)||platform.value!=='youtube'&&(ids.length>=20||ids.length&&(video||videos)))throw Error('Workspace media rule: one video or up to 20 images; YouTube accepts one video. Review platform-specific requirements.');
  assetMap.set(a.id,a);ids.push(a.id);changed();drawMedia();
 }
 async function uploadFiles(files){
  if(uploading)return;uploading=true;progress.hidden=false;
  try{for(const f of files){progress.value=0;status.textContent='Uploading '+f.name;const a=await uploadOne(f);attach(a)}}
  catch(e){status.textContent=e.message;}
  finally{uploading=false;progress.hidden=true;await flush();}
 }
 const picker=h('input',{type:'file',multiple:true,accept:'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm','aria-label':'Choose gallery media',onchange:e=>{void uploadFiles([...e.target.files]);e.target.value=''}});
 const drop=h('div',{class:'gallery-upload',ondragover:e=>{e.preventDefault();drop.classList.add('drag')},ondragleave:()=>drop.classList.remove('drag'),ondrop:e=>{e.preventDefault();drop.classList.remove('drag');void uploadFiles([...e.dataTransfer.files])}},h('p',{},'Drop images or a video here'),picker,progress);
 const useLibrary=h('button',{onclick:async()=>{try{const r=await api('/api/gallery');libraryBox.replaceChildren(...r.assets.map(a=>h('div',{class:'gallery-media-row'},assetPreview(a),h('span',{},a.name),h('button',{onclick:()=>{try{attach(a)}catch(e){status.textContent=e.message}}},'Use asset'))));if(!r.assets.length)libraryBox.textContent='No reusable assets yet.'}catch(e){status.textContent=e.message}}},'Reuse uploaded media');
 const revisions=h('button',{onclick:async()=>{if(!await flush())return;try{const r=await api('/api/gallery/versions?id='+encodeURIComponent(post.id));history.replaceChildren(...r.versions.map(v=>h('details',{},h('summary',{},'Revision '+v.revision+' · '+v.created),h('p',{class:'gallery-preview'},v.payload.title+' — '+v.payload.body),h('p',{class:'why'},v.payload.assets.length+' attachment(s)'),h('button',{onclick:async()=>{if(!await flush())return;try{const r=await api('/api/gallery/restore',{id:post.id,revision:post.revision,from:v.revision});closed=true;galleryFlush=null;editBank(r.post,container,outerStatus)}catch(e){status.textContent=e.message}}},'Restore as new draft revision'))))}catch(e){status.textContent=e.message}}},'Version history');
 async function markReady(){
  if(!await flush())return false;desired='ready';dirty=true;const ok=await flush();if(!ok){desired='draft';dirty=false;return false;}drawPreview();return true;
 }
 const date=h('input',{type:'date','aria-label':'Gallery schedule date'}),time=h('input',{type:'time','aria-label':'Gallery schedule time IST',value:'11:00'});
 date.value=new Date(Date.now()+5.5*36e5+864e5).toISOString().slice(0,10);
 const assign=h('button',{class:'send',onclick:async()=>{if(platform.value!=='linkedin'){status.textContent='Only LinkedIn calendar assignment is connected. Export other platform drafts manually.';return}if(!await markReady())return;try{const r=await api('/api/gallery/assign',{id:post.id,revision:post.revision,date:date.value,time:time.value});closed=true;galleryFlush=null;ui.tab='next';ui.status='waiting';await load(r);}catch(e){status.textContent=e.message}}},'Assign slot — no publishing');
 const showSchedule=h('button',{onclick:()=>schedule.replaceChildren(h('p',{class:'why'},'Assign a future LinkedIn slot. The normal approval screen will still be required.'),h('div',{class:'row'},date,time,assign))},'Schedule options');
 const back=h('button',{onclick:async()=>{if(!await flush())return;closed=true;galleryFlush=null;const d=await api('/api/posts');D=d;render()}},'Back to gallery');
 const ready=h('button',{onclick:()=>void markReady()},'Mark ready');
 const manual=h('button',{onclick:()=>void flush()},'Save now');
 const org=h('div'),variantBox=h('div'),reviewBox=h('div');
 const exportBtn=h('button',{onclick:async()=>{if(!await flush())return;exportBtn.disabled=true;try{const r=await api('/api/gallery/export',{id:post.id,revision:post.revision});status.textContent='Manual export saved ('+r.files+' files): '+r.folder+' — no publishing or schedule change.';}catch(e){status.textContent=e.message;}finally{exportBtn.disabled=false;}}},'Export for manual posting');
 const collection=h('input',{'aria-label':'Post collection',placeholder:'Collection / campaign',value:initial.meta?.collection||''}),tags=h('input',{'aria-label':'Post tags',placeholder:'Tags, separated by commas',value:(initial.meta?.tags||[]).join(', ')}),priority=h('select',{'aria-label':'Post priority'},...[[0,'No priority'],[1,'Normal'],[2,'High']].map(([v,l])=>h('option',{value:v,selected:(initial.meta?.priority||0)===v},l)));
 org.append(h('h3',{},'Organization'),collection,tags,priority,h('button',{onclick:async()=>{if(!await flush())return;try{const r=await api('/api/gallery/meta',{id:post.id,revision:post.revision,collection:collection.value,tags:tags.value.split(',').map(t=>t.trim()).filter(Boolean),priority:Number(priority.value)});post.meta=r.meta;status.textContent='Organization saved.'}catch(e){status.textContent=e.message}}},'Save organization'));
 const review=h('button',{onclick:async()=>{if(!await flush())return;try{const r=await api('/api/intelligence/review',{id:post.id,text:body.value,platform:platform.value});renderContentReview(r,reviewBox)}catch(e){status.textContent=e.message}}},'Score content');
 const remember=h('button',{onclick:async()=>{if(!await flush())return;if(!window.confirm('Remember this saved draft as a writing example?'))return;try{await api('/api/gallery/remember',{id:post.id,revision:post.revision});status.textContent='Saved as an explicit writing example.'}catch(e){status.textContent=e.message}}},'Remember writing style');
 const variants=h('button',{onclick:async()=>{if(!await flush())return;const target=h('select',{'aria-label':'Variant platform'},...platformOptions('',post.platform)),vt=h('input',{'aria-label':'Variant title',value:post.title}),vb=h('textarea',{'aria-label':'Variant text'}),note=h('p',{class:'why'}),attachments=h('div'),chosen=new Set();vb.value=post.body;
  function pick(){chosen.clear();attachments.replaceChildren(...post.assets.map(a=>{const c=h('input',{type:'checkbox',disabled:target.value==='youtube'&&!a.type.startsWith('video/')});c.addEventListener('change',()=>{if(c.checked)chosen.add(a.id);else chosen.delete(a.id)});return h('label',{class:'row'},c,a.name)}));note.textContent=vb.value.length+' / '+contentLimits[target.value]+' workspace characters. Review and shorten text if needed; select compatible media.';}
  target.addEventListener('change',pick);vb.addEventListener('input',()=>{note.textContent=vb.value.length+' / '+contentLimits[target.value]+' workspace characters.'});pick();
  variantBox.replaceChildren(h('h3',{},'Create platform variant'),h('p',{class:'why'},'Starts with the exact source text to avoid invented facts. Edit before saving. AI generation is optional; review its output and platform constraints.'),target,vt,vb,generator(vb,()=>('Rewrite for '+platformLabel(target.value)+' using only these facts and source text. Target workspace limit '+contentLimits[target.value]+' characters. '+vt.value+'\n'+post.body).slice(0,4500),note),note,attachments,h('button',{onclick:async()=>{try{const r=await api('/api/gallery/variant',{id:post.id,revision:post.revision,platform:target.value,title:vt.value,text:vb.value,assets:post.assets.filter(a=>chosen.has(a.id)).map(a=>a.id)});closed=true;galleryFlush=null;editBank(r.post,container,outerStatus)}catch(e){note.textContent=e.message}}},'Save variant as new draft'),h('button',{onclick:()=>variantBox.replaceChildren()},'Close'));
 }},'Create platform variant');
 drawMedia();
 container.replaceChildren(h('div',{class:'card gallery-editor'},h('div',{class:'row'},back,manual,ready,revisions,showSchedule,exportBtn,review,remember,variants),status,h('div',{class:'gallery-layout'},h('div',{},h('label',{},'Platform'),platform,h('label',{},'Title'),title,h('label',{},'Description'),body,generator(body,()=>title.value+'\n'+body.value,status),drop,useLibrary,libraryBox,media,org,reviewBox,variantBox,schedule,history),h('div',{},h('h3',{},'Live preview'),preview))));
}
function calendarBankTray(){
 const items=(D.gallery||[]).filter(p=>p.state==='ready'&&!p.linked_key&&p.platform==='linkedin');
 return items.length?h('div',{class:'card'},h('h3',{},'Ready content bank'),h('p',{class:'why'},'Drag a ready post onto a calendar date, or open its editor to choose a slot. It will still need approval.'),h('div',{class:'gallery-tray'},...items.map(p=>h('button',{draggable:true,ondragstart:e=>e.dataTransfer.setData('text/plain','bank:'+p.id),onclick:()=>{ui.tab='gallery';render()}},p.title)))):'';
}
function osStatus(value){
 const names={'connected':'Connected','ready':'Ready','not-ready':'Link required','not-configured':'Setup required','not-connected':'Not connected','unverified':'Check connection','disabled':'Disabled'};
 return h('span',{class:'os-status '+(['connected','ready'].includes(value)?'good':['not-ready','unverified'].includes(value)?'warn':'')},names[value]||String(value||'Unknown'));
}
function osGo(tab){ui.tab=tab;ui.status='all';ui.kind='';ui.q='';render();window.scrollTo(0,0)}
function platformDashboardView(home){
 const body=h('div'),status=h('p',{class:'why',role:'status'},'Loading platform data…'),filter=h('select',{'aria-label':'Choose platform'},h('option',{value:''},'All platforms'));let data=[];
 function draw(){
  const rows=data.filter(p=>!filter.value||p.id===filter.value);
  body.replaceChildren(h('div',{class:'os-grid'},...rows.map(p=>{
   const ratio=p.drafts?Math.round(p.ready*100/p.drafts):0;
   return h('article',{class:'card'},h('div',{class:'os-platform-title'},h('h3',{},p.label),osStatus(p.connection)),
    h('div',{class:'os-stat-line'},h('div',{},h('strong',{},p.drafts),p.id==='whatsapp'?'Message drafts':'Library drafts'),h('div',{},h('strong',{},p.ready),'Ready'),h('div',{},h('strong',{},p.accounts.length),'Channels')),
    h('div',{class:'os-progress',role:'progressbar','aria-label':p.label+' draft readiness','aria-valuemin':0,'aria-valuemax':100,'aria-valuenow':ratio},h('span',{style:'width:'+ratio+'%'})),h('p',{class:'why'},ratio+'% ready · '+p.media+' with media · '+p.previews+' local previews'),
    p.editorial===null?h('p',{class:'why'},'Editorial score: not enough content'):h('p',{},'Editorial checklist: '+p.editorial+'/100'),
    p.measurement?.available?h('p',{},'Historical impression estimate: '+p.measurement.estimate.toLocaleString()+' ('+p.measurement.n+' measured posts)'):h('p',{class:'why'},p.measurement?'Historical measurement sample: '+p.measurement.n:'Live performance: not connected'),
    ...p.accounts.map(c=>h('div',{class:'os-account'},h('span',{},c.name),osStatus(c.disabled?'disabled':'connected'))),
    h('p',{class:'why'},p.note),h('div',{class:'row'},h('button',{onclick:()=>osGo('accounts')},'Manage connection'),h('button',{onclick:()=>osGo(p.id==='whatsapp'?'whatsapp':'gallery')},p.id==='whatsapp'?'Open messages':'Open library')));
  })));
 }
 async function refresh(){
  status.textContent='Checking local data and authorized channels…';
  try{const selected=filter.value,r=await api('/api/platform-overview');data=r.platforms;filter.replaceChildren(h('option',{value:''},'All platforms'),...data.map(p=>h('option',{value:p.id,selected:p.id===selected},p.label)));status.textContent=r.source;draw()}catch(e){status.textContent='Unable to load platform analysis: '+e.message}
 }
 filter.addEventListener('change',draw);void refresh();
 return h('div',{},home?h('div',{class:'card'},h('h3',{},'Your publishing command center'),h('p',{class:'why'},'Connect your channels, prepare content, and review it before dispatch. Live publishing is not enabled in the Docker preview.'),h('div',{class:'row'},h('button',{class:'send',onclick:()=>osGo('accounts')},'Connect platforms'),h('button',{onclick:()=>osGo('calendar')},'Open calendar'),h('button',{onclick:()=>osGo('platforms')},'Platform analysis'))):'',h('div',{class:'row'},filter,h('button',{onclick:refresh},'Refresh analysis')),status,body);
}
function accountsView(){
 const content=h('div'),status=h('p',{class:'why',role:'status'},'Checking connections…');
 const link=(href,label)=>h('a',{href,target:'_blank',rel:'noopener noreferrer'},label);
 async function refresh(){
  try{
   const [r,local]=await Promise.all([api('/api/accounts'),api('/api/local-publishers')]),y=r.youtube,l=r.linkedin,p=local.postiz,w=local.whatsapp;
   if(local.nativePreview){content.replaceChildren(h('div',{class:'card'},h('h3',{},'Native Windows workspace'),h('p',{},'Postiz Lite and OpenWA are not yet included in the native Windows preview. Your library, planning and workflow simulations are available locally.'),h('button',{onclick:()=>osGo('platforms')},'View platform analysis')));status.textContent='No provider accounts connected.';return;}
   const key=h('input',{type:'password',autocomplete:'off',spellcheck:'false',placeholder:'Paste your Postiz API key','aria-label':'Postiz API key'});
   const connect=h('button',{class:'send',onclick:async()=>{connect.disabled=true;try{await api('/api/connections/postiz/connect',{key:key.value.trim()});key.value='';await refresh();status.textContent='Postiz API key verified and saved locally.'}catch(e){status.textContent=e.message}finally{connect.disabled=false;key.value=''}}},'Verify & connect');
   const groups=[...new Set(p.channels.map(c=>c.platform))];
   const cards=[h('div',{class:'card'},h('div',{class:'os-platform-title'},h('h3',{},'Social accounts · Postiz Lite'),osStatus(p.state)),
    h('p',{},'Connect social accounts using Postiz’s provider authorization. One verified Postiz API key discovers all available channels in that workspace.'),link('http://127.0.0.1:4017/','Open Postiz Lite ↗'),
    local.product?h('div',{class:'os-connection-form'},h('p',{class:'why'},'1. Create or sign in to your local Postiz account. 2. Add channels and obtain your workspace API key. 3. Verify the key here. Provider app credentials may be required by Postiz.'),h('label',{},'Postiz API key',key),connect,p.configured?h('button',{onclick:async()=>{if(!confirm('Remove the saved Content OS connection? Your Postiz accounts will remain intact.'))return;try{await api('/api/connections/postiz/disconnect',{});await refresh()}catch(e){status.textContent=e.message}}},'Remove local connection'):''):h('p',{class:'why'},'Configure the approved local Postiz endpoint and API key in your installation.'),
    h('p',{class:'why'},p.channels.length+' discovered channels · live publishing not enabled'),
    ...groups.map(g=>h('div',{class:'os-account-list'},h('b',{},platformLabel(g)),...p.channels.filter(c=>c.platform===g).map(c=>h('div',{class:'os-account'},h('span',{},c.name),osStatus(c.disabled?'disabled':'connected'))))),
    !p.channels.length?h('div',{class:'os-empty'},'No channels discovered yet. Connect an account in Postiz and refresh.'):''),h('div',{class:'card'},h('div',{class:'os-platform-title'},h('h3',{},'WhatsApp · OpenWA'),osStatus(w.state)),h('p',{},'QR pairing is separate from social OAuth. Open the local dashboard and follow the official WhatsApp linked-device flow.'),link('http://127.0.0.1:8080/dashboard/','Open WhatsApp pairing ↗'),h('p',{class:'why'},'One configured session · messaging is disabled in this product preview.'),h('button',{onclick:()=>osGo('whatsapp')},'Open message drafts'))];
   const advanced=h('details',{class:'card'},h('summary',{},'Advanced connection methods'),h('h3',{},'Direct YouTube OAuth'),h('p',{},y.connected?'Connected: '+y.channel.title:y.configured?'OAuth client configured':'Google OAuth client not configured'),h('p',{class:'why'},'Existing desktop adapter: read-only, temporary session, one selected channel. Direct OAuth is unavailable in the Docker preview; use Postiz for social accounts there.'),!local.product?(y.connected?h('button',{onclick:async()=>{try{await api('/api/accounts/youtube/disconnect',{});await refresh()}catch(e){status.textContent=e.message}}},'Disconnect YouTube'):h('button',{disabled:!y.configured,onclick:async()=>{try{const c=await api('/api/accounts/youtube/connect',{});window.location.assign(c.url)}catch(e){status.textContent=e.message}}},'Connect YouTube')):'',h('h3',{},'Legacy LinkedIn direct API'),h('p',{class:'why'},l.configured?'Direct API configuration detected':'Not configured'),h('p',{class:'why'},'Mode: '+l.mode+'. Separate legacy adapter; not used for Docker preview publishing.'));
   content.replaceChildren(h('div',{class:'os-grid'},...cards),advanced);status.textContent='Connection states refreshed. No messages or posts were sent.';
  }catch(e){status.textContent='Connection check failed: '+e.message}
 }
 void refresh();return h('div',{},h('p',{class:'why'},'Manage social OAuth through Postiz, QR pairing through OpenWA, or supported direct API authorization. This is a local single-user workspace.'),h('button',{onclick:refresh},'Refresh connections'),status,content);
}

function whatsappRulesView(){
 const list=h('div'),status=h('p',{class:'why',role:'status'}),accountCards=h('div',{class:'os-grid'}),account=h('select',{'aria-label':'Receiving WhatsApp account'}),contact=h('input',{type:'tel',placeholder:'International number, digits only','aria-label':'Rule contact'}),keyword=h('input',{placeholder:'e.g. hello','aria-label':'Exact incoming message',maxlength:120}),reply=h('textarea',{'aria-label':'Reply text',placeholder:'Thanks for your message!',maxlength:1000,style:'min-height:92px'}),enabled=h('input',{type:'checkbox',checked:true}),sample=h('input',{'aria-label':'Sample incoming text',placeholder:'Type a sample message'}),canvas=h('div',{class:'flow-canvas','aria-label':'Reply workflow diagram'}),inspector=h('div',{class:'flow-inspector'}),title=h('h3',{},'New reply workflow');let editing=null,accounts=[],rules=[],step='trigger',result=null,scale=1;
 const accountName=id=>accounts.find(a=>a.id===id)?.name||id;
 const fields={trigger:[h('label',{},'Receiving account',account),h('label',{},'Incoming sender',contact)],condition:[h('label',{},'Incoming text equals',keyword)],reply:[h('label',{},'Reply text',reply),h('label',{class:'row'},enabled,'Enable for simulation')]};
 const node=(id,num,label,detail)=>h('button',{class:'flow-node '+id+(step===id?' selected':'')+(result?.matched?' passed':''),'aria-pressed':step===id?'true':'false',onclick:()=>{step=id;draw()}},h('span',{class:'flow-node-index'},num),h('span',{class:'flow-node-title'},label),h('span',{class:'flow-node-detail'},detail),h('span',{class:'flow-port','aria-hidden':'true'}));
 function draw(graphOnly=false){
  const graph=h('div',{class:'flow-graph',style:'zoom:'+scale},node('trigger','01','Incoming message',accountName(account.value)+' · '+(contact.value||'Choose sender')),h('span',{class:'flow-wire','aria-hidden':'true'},'→'),h('div',{class:'flow-condition'},node('condition','02','Exact match',keyword.value||'Set incoming text'),h('div',{class:'flow-false'},h('span',{},'No match'),h('span',{},'↓'),h('span',{class:'flow-stop'},'Stop'))),h('span',{class:'flow-wire','aria-hidden':'true'},'→'),node('reply','03','Reply preview',reply.value.slice(0,55)||'Write response'));
  canvas.replaceChildren(graph);
  if(!graphOnly)inspector.replaceChildren(h('span',{class:'eyebrow'},'NODE SETTINGS'),h('h3',{},({trigger:'Incoming message',condition:'Exact match',reply:'Reply preview'})[step]),...fields[step]);
 }
 function reset(){editing=null;contact.value='';keyword.value='';reply.value='';enabled.checked=true;step='trigger';result=null;title.textContent='New reply workflow';draw()}
 function payload(){return {id:editing,account:account.value,contact:contact.value.trim()+'@c.us',keyword:keyword.value,reply:reply.value,enabled:enabled.checked}}
 function edit(rule){editing=rule.id;account.value=rule.account;contact.value=rule.contact.replace('@c.us','');keyword.value=rule.keyword;reply.value=rule.reply;enabled.checked=rule.enabled;title.textContent='Edit reply workflow';result=null;step='trigger';draw();status.textContent='Editing saved rule.'}
 function drawList(){
  list.replaceChildren(...rules.map(rule=>h('div',{class:'card'},h('div',{class:'os-platform-title'},h('b',{},accountName(rule.account)),osStatus(rule.enabled?'ready':'disabled')),h('p',{class:'why'},'Sender: '+rule.contact.replace('@c.us','')),h('p',{},'IF '+rule.keyword+' → THEN '+rule.reply),h('div',{class:'row'},h('button',{onclick:()=>edit(rule)},'Edit workflow'),h('button',{onclick:async()=>{try{await api('/api/whatsapp/rules/save',{...rule,enabled:!rule.enabled});if(editing===rule.id)enabled.checked=!rule.enabled;await refresh()}catch(e){status.textContent=e.message}}},rule.enabled?'Disable':'Enable'),h('button',{onclick:async()=>{if(!window.confirm('Delete this reply rule?'))return;try{await api('/api/whatsapp/rules/remove',{id:rule.id});if(editing===rule.id)reset();await refresh()}catch(e){status.textContent=e.message}}},'Delete')))));if(!rules.length)list.append(h('div',{class:'os-empty'},'No saved workflows yet.'));
 }
 async function refresh(){
  try{const r=await api('/api/whatsapp/rules'),prior=account.value;accounts=r.accounts;rules=r.rules;account.replaceChildren(...accounts.map(a=>h('option',{value:a.id,selected:a.id===prior},a.name)));if(prior&&accounts.some(a=>a.id===prior))account.value=prior;
   accountCards.replaceChildren(...accounts.map(a=>h('div',{class:'card'},h('div',{class:'os-platform-title'},h('h3',{},a.name),osStatus(a.state)),h('p',{class:'why'},a.state==='offline'&&a.id==='content-os-2'?'Start the second-account launcher in the extracted product folder.':a.state==='not-configured'?'Account slot not configured in this installation.':'Separate session and reply rules.'),a.dashboard&&['ready','not-ready'].includes(a.state)?h('a',{href:a.dashboard,target:'_blank',rel:'noopener noreferrer'},'Open pairing dashboard ↗'):'',h('button',{onclick:()=>{account.value=a.id;step='trigger';result=null;draw()}},'Use this account'))));draw();drawList();
  }catch(e){status.textContent=e.message}
 }
 for(const field of [account,contact,keyword,reply,enabled])field.addEventListener(field===account||field===enabled?'change':'input',()=>{result=null;draw(true)});
 const save=h('button',{class:'send',onclick:async()=>{save.disabled=true;try{const r=await api('/api/whatsapp/rules/save',payload());editing=r.rule.id;title.textContent='Edit reply workflow';status.textContent='Saved locally. No message sent.';await refresh()}catch(e){status.textContent=e.message}finally{save.disabled=false}}},'Save workflow');
 const run=h('button',{onclick:async()=>{try{result=await api('/api/whatsapp/rules/preview',{account:account.value,contact:contact.value.trim()+'@c.us',text:sample.value});status.textContent=result.matched?'Simulation matched · would reply: '+result.reply:result.reason;draw()}catch(e){status.textContent=e.message}}},'Run saved rule test');
 void refresh();return h('section',{class:'flow-workspace'},h('div',{class:'os-platform-title'},h('h3',{},'WhatsApp accounts'),h('button',{onclick:refresh},'Refresh sessions')),accountCards,h('div',{class:'card flow-editor'},h('div',{class:'os-platform-title'},title,h('span',{class:'os-status warn'},'Simulation only')),h('p',{class:'why'},'Select a node to edit it. Rules are isolated by receiving account and sender. Live automatic replies are not enabled.'),h('div',{class:'flow-tools'},h('button',{onclick:()=>{scale=Math.max(.75,scale-.1);draw()},'aria-label':'Zoom out'},'−'),h('button',{onclick:()=>{scale=1;draw()},'aria-label':'Reset zoom'},'Fit'),h('button',{onclick:()=>{scale=Math.min(1.25,scale+.1);draw()},'aria-label':'Zoom in'},'+'),h('button',{onclick:reset},'New workflow')),h('div',{class:'flow-layout'},canvas,inspector),h('div',{class:'row'},save,sample,run),status),h('h3',{},'Saved workflows'),list);
}

function whatsappView(){
 const container=h('div'),status=h('p',{class:'why',role:'status'});
 async function refresh(){
  try{
   const r=await api('/api/whatsapp/drafts'),c=await api('/api/local-publishers');
   container.replaceChildren(h('p',{class:'why'},'OpenWA: '+c.whatsapp.state+' · '+(c.whatsapp.sending?'single-message sending enabled':'draft-only')), ...r.drafts.map(d=>{
    const locked=!!d.dispatch,phone=h('input',{type:'text',placeholder:'International number, digits only','aria-label':'WhatsApp recipient',disabled:locked,value:d.recipient.replace(/@c\.us$/,'')}),msg=h('textarea',{'aria-label':'WhatsApp message',disabled:locked});msg.value=d.message;
    const note=h('p',{class:'why'},d.dispatch||'Unsent draft'),consent=h('input',{type:'checkbox','aria-label':'Recipient expects this message'}),review=h('div');
    async function save(){const r=await api('/api/whatsapp/save',{id:d.id,revision:d.revision,recipient:phone.value.trim()?phone.value.trim()+'@c.us':'',message:msg.value});d.revision=r.draft.revision;note.textContent='Saved';return r.draft;}
    return h('div',{class:'card'},h('h3',{},locked?'Message record':'Message draft'),phone,msg,note,locked?h('p',{class:'why'},'Accepted means submitted, not delivered. Pending or uncertain records must be reviewed in WhatsApp; no automatic retry.'):h('div',{},h('button',{onclick:async()=>{try{await save()}catch(e){note.textContent=e.message}}},'Save message'),h('label',{class:'row'},consent,'This recipient expects this message.'),h('button',{disabled:!c.whatsapp.sending,onclick:async()=>{try{if(!consent.checked)throw Error('Confirm the recipient expects this message.');const saved=await save(),payload={id:saved.id,revision:saved.revision,consent:true},r=await api('/api/whatsapp/prepare',payload);review.replaceChildren(h('p',{},'Recipient: '+r.recipient.replace(/@c\.us$/,'')),h('p',{class:'gallery-preview'},r.message),h('button',{class:'send',onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{await api('/api/whatsapp/confirm',{...payload,confirmation:r.confirmation});await refresh()}catch(ex){note.textContent=ex.message;review.replaceChildren();await refresh()}}},'Confirm exact message'),h('button',{onclick:()=>review.replaceChildren()},'Back'))}catch(e){note.textContent=e.message}}},'Review single message'),review));
   }));
   if(!r.drafts.length)container.append(h('p',{class:'why'},'No WhatsApp drafts yet.'));
  }catch(e){status.textContent=e.message}
 }
 void refresh();
 return h('div',{},h('h2',{},'WhatsApp workspace'),h('p',{class:'why'},'Prepare individual messages for people who expect them. No group blasts, scraped contacts or background sending. Keep personal details in this local workspace.'),h('button',{class:'send',onclick:async()=>{try{await api('/api/whatsapp/create',{});await refresh()}catch(e){status.textContent=e.message}}},'New WhatsApp draft'),status,whatsappRulesView(),container);
}

function serviceAdminView(){
 const body=h('div'),status=h('p',{class:'why',role:'status'});
 let busy=false;
 async function act(service,action){
  if(busy||!window.confirm('Confirm '+action+' for '+service+'?'))return;
  busy=true;status.textContent='Service operation running...';
  try{const r=await api('/api/admin/action',{service,action,confirm:true});status.textContent=r.detail;}
  catch(e){status.textContent=e.message;}
  finally{busy=false;await refresh();}
 }
 async function refresh(){
  try{
   const s=await api('/api/admin/services'),wa=s.openwa,p=s.postiz;
   if(s.nativePreview){body.replaceChildren(h('div',{class:'card'},h('h3',{},'Windows workspace preview'),h('p',{},'Content library and workflow simulation are available without Docker. Postiz Lite and OpenWA native services are not bundled in this preview.')));return;}
   if(s.packaged){
    const lite=s.postizLite;
    body.replaceChildren(h('div',{class:'os-grid'},
     h('div',{class:'card'},h('div',{class:'os-platform-title'},h('h3',{},'Postiz Lite'),osStatus(lite.reachable?'ready':'unverified')),h('p',{},lite.reachable?'The local API is responding.':'The local API is not responding yet.'),h('a',{href:'http://127.0.0.1:4017/',target:'_blank',rel:'noopener noreferrer'},'Open Postiz Lite')),
     h('div',{class:'card'},h('div',{class:'os-platform-title'},h('h3',{},'OpenWA'),osStatus(wa.readiness)),h('p',{},'WhatsApp session readiness'),h('a',{href:'http://127.0.0.1:8080/dashboard/',target:'_blank',rel:'noopener noreferrer'},'Open WhatsApp dashboard')),
     h('div',{class:'card'},h('h3',{},'Installation'),h('p',{},'All services are managed by the product launcher. Use Docker Desktop or Docker Compose to restart them without deleting volumes.'),h('button',{onclick:()=>osGo('accounts')},'Manage account connections'))));
    return;
   }
   const btn=(service,action,label,disabled=false)=>h('button',{disabled:disabled||!!s.busy||busy,onclick:()=>void act(service,action)},label);
   body.replaceChildren(
    h('div',{class:'card'},h('h3',{},'System resources'),h('p',{},s.memoryMB+' MiB available RAM'),h('p',{class:'why'},'Start guard: OpenWA requires 1,400 MiB free; Postiz requires 4,096 MiB free. Docker installation requires Windows approval. Existing apps will not be stopped automatically.')),
    h('div',{class:'card'},h('h3',{},'OpenWA'),h('p',{},wa.installed?'Existing installation detected':'Installation not detected'),h('p',{},wa.reachable?'Local port listening — session: '+(wa.readiness||'unverified'):'Local endpoint offline'),h('p',{class:'why'},wa.configured?'Existing key detected; local connection only, sending disabled by default.':'Existing local configuration required.'),h('div',{class:'row'},btn('openwa','install','Check installation'),btn('openwa','start','Start OpenWA',!wa.installed||wa.reachable||s.memoryMB<1400),btn('openwa','stop','Stop managed OpenWA',!wa.managed),h('a',{href:'http://127.0.0.1:8080/dashboard/',target:'_blank',rel:'noopener noreferrer'},'Open dashboard'))),
    h('div',{class:'card'},h('h3',{},'Postiz'),h('p',{},p.prepared?'Deployment prepared':p.staged?'Official Compose files downloaded':'Deployment files missing'),h('p',{},p.docker?'Docker executable detected':'Docker Desktop not installed'),h('p',{},p.reachable?'Local port listening — verify Postiz login':'Local endpoint offline'),h('p',{class:'why'},'Local deployment, persistent volumes, platform authorization required. The installer link opens the official Docker page; it does not silently elevate privileges.'),h('div',{class:'row'},h('a',{href:'https://docs.docker.com/desktop/setup/install/windows-install/',target:'_blank',rel:'noopener noreferrer'},'Install Docker Desktop'),btn('postiz','install','Prepare installation',!p.staged),btn('postiz','start','Install / start Postiz',!p.prepared||!p.docker||s.memoryMB<4096||p.reachable),btn('postiz','stop','Stop Postiz',!p.docker||!p.prepared),h('a',{href:'http://127.0.0.1:4007/',target:'_blank',rel:'noopener noreferrer'},'Open Postiz'))));
  }catch(e){status.textContent=e.message;}
 }
 void refresh();return h('div',{},h('h2',{},'Admin · Service Manager'),h('p',{class:'why'},'Manage only the known local installations. No arbitrary shell commands, no displayed API keys, no automatic publishing.'),h('button',{onclick:()=>void refresh()},'Refresh service status'),status,body);
}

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

function postizWorkspaceView(){
 const content=h('div'),status=h('p',{class:'why',role:'status'}),tabs=h('div',{class:'row'}),panel=h('div');let data=null,section='overview',loading=false;
 const metrics=(values)=>h('div',{class:'command-metrics'},...values.map(([v,l])=>h('div',{class:'metric'},h('strong',{},v),h('span',{},l))));
 const change=s=>{section=s;draw()};
 async function refresh(){
  if(loading)return;loading=true;status.textContent='Checking local readiness…';
  try{data=await api('/api/postiz-workspace');status.textContent='Local planning workspace loaded.';draw()}catch(e){status.textContent=e.message}finally{loading=false}
 }
 async function mutate(route,payload){try{await api('/api/postiz-workspace/'+route,payload);await refresh()}catch(e){status.textContent=e.message}}
 function draw(){
  if(!data)return;
  tabs.replaceChildren(...[['overview','Overview'],['channels','Channel planner'],['planner','Publishing planner'],['previews','Review history'],['setup','Connection setup']].map(([s,l])=>h('button',{class:section===s?'send':'',onclick:()=>change(s)},l)));
  const active=data.previews.filter(p=>p.state==='preview'),conn=data.connection,svc=data.service;
  if(section==='overview'){
   panel.replaceChildren(metrics([[data.channels.length,'Planned channels'],[data.eligible.length,'Ready gallery drafts'],[active.length,'Local previews'],[conn.channels.length,'Discovered live channels']]),h('div',{class:'card'},h('h3',{},'Offline planning mode'),h('p',{},'Postiz publishing is disabled. Local previews never create remote jobs, even if the engine comes online.'),h('p',{class:'why'},data.note),h('div',{class:'row'},h('button',{class:'send',onclick:()=>change('channels')},'Plan a channel'),h('button',{onclick:()=>change('planner')},'Prepare a post'),h('button',{onclick:()=>change('setup')},'Review connection checklist'))),h('div',{class:'card'},h('h3',{},'Upcoming preview calendar · IST'),...active.slice().sort((a,b)=>a.slot.localeCompare(b.slot)).map(p=>h('p',{},p.slot.slice(0,16).replace('T',' ')+' · '+p.payload.title+' · '+(p.channel?.label||'Unassigned')+(p.stale?' · source changed':''))),active.length?'':h('p',{class:'why'},'No local previews yet.')));return;
  }
  if(section==='channels'){
   const platform=h('select',{'aria-label':'Planned channel platform'},...platformOptions('linkedin')),label=h('input',{'aria-label':'Planned channel label',placeholder:'Local label, e.g. Project updates'});
   panel.replaceChildren(h('div',{class:'card'},h('h3',{},'Plan channels before authorizing'),h('p',{class:'why'},'These labels are local placeholders, not real accounts. Do not enter credentials.'),platform,label,h('button',{class:'send',onclick:()=>mutate('channel',{platform:platform.value,label:label.value})},'Add planned channel')),h('div',{class:'gallery-grid'},...data.channels.map(c=>h('div',{class:'card'},h('span',{class:'tag'},platformLabel(c.platform)),h('h3',{},c.label),h('p',{class:'why'},'Local placeholder · authorization pending')))),h('div',{class:'card'},h('h3',{},'Live discovery (read-only)'),...conn.channels.map(c=>h('p',{},c.platform+' · '+c.name+(c.disabled?' · disabled':''))),conn.channels.length?'':h('p',{class:'why'},'No verified live channels.')));return;
  }
  if(section==='planner'){
   const draft=h('select',{'aria-label':'Ready source draft'},h('option',{value:''},'Choose ready gallery draft'),...data.eligible.map(p=>h('option',{value:p.id},platformLabel(p.platform)+' · '+p.title))),channel=h('select',{'aria-label':'Destination planning channel'}),date=h('input',{type:'date','aria-label':'Preview date',value:new Date(Date.now()+5.5*36e5+864e5).toISOString().slice(0,10)}),time=h('input',{type:'time','aria-label':'Preview time IST',value:'11:00'}),hint=h('p',{class:'why'});
   function selectDraft(){const p=data.eligible.find(x=>x.id===draft.value);channel.replaceChildren(h('option',{value:''},'Choose matching planned channel'),...data.channels.filter(c=>c.platform===p?.platform).map(c=>h('option',{value:c.id},c.label)));hint.textContent=p?p.assets+' ordered attachment(s) · revision '+p.revision:'Mark a gallery draft ready first.'}
   draft.addEventListener('change',selectDraft);selectDraft();
   panel.replaceChildren(h('div',{class:'card'},h('h3',{},'Prepare a local publishing preview'),h('p',{class:'why'},'Choose a ready gallery draft and a matching channel placeholder. This saves an exact local snapshot and proposed time, not a schedule.'),draft,channel,h('div',{class:'row'},date,time),hint,h('button',{class:'send',onclick:async()=>{const p=data.eligible.find(x=>x.id===draft.value);if(!p){status.textContent='Choose a ready draft first.';return}try{await api('/api/postiz-workspace/preview',{sourceId:p.id,revision:p.revision,channelId:channel.value,date:date.value,time:time.value});section='previews';await refresh()}catch(e){status.textContent=e.message}}},'Save offline preview')));return;
  }
  if(section==='previews'){
   panel.replaceChildren(h('h3',{},'Local review history'),h('p',{class:'why'},'Source changes invalidate a preview. Archive obsolete previews and prepare a new one. Nothing here is queued for publishing.'),...data.previews.map(p=>h('div',{class:'card'},h('div',{class:'row'},h('span',{class:'tag'},platformLabel(p.payload.platform)),h('span',{class:'chip'},p.state==='archived'?'Archived':p.stale?'Stale source':'Offline preview')),h('h3',{},p.payload.title),h('p',{class:'why'},p.slot.slice(0,16).replace('T',' ')+' IST · '+(p.channel?.label||'Local channel')+' · revision '+p.revision),h('p',{class:'gallery-preview'},p.payload.body),...p.payload.assets.map(a=>h('div',{class:'gallery-media-row'},assetPreview(a),h('span',{},a.name))),p.state==='preview'?h('button',{onclick:()=>{if(window.confirm('Archive this local preview?'))void mutate('archive',{id:p.id})}},'Archive preview'):'')),data.previews.length?'':h('p',{class:'why'},'No preview history yet.'));return;
  }
  const lite=svc.postizLite||{},legacy=svc.postiz||{};
  if(svc.nativePreview){panel.replaceChildren(h('div',{class:'card'},h('h3',{},'Postiz Lite native integration pending'),h('p',{},'This native Windows preview supports local planning only. No separate Docker installation is needed for the workspace.')));return;}
  if(svc.packaged){
   panel.replaceChildren(h('div',{class:'card'},h('div',{class:'os-platform-title'},h('h3',{},'Postiz Lite'),osStatus(conn.state)),h('p',{},lite.reachable?'Publishing engine is reachable.':'Publishing engine is starting or unavailable.'),h('p',{class:'why'},conn.channels.length+' discovered channels. Local planning is enabled; live Content OS dispatch remains disabled.'),h('div',{class:'row'},h('button',{class:'send',onclick:()=>osGo('accounts')},'Set up account connection'),h('a',{href:'http://127.0.0.1:4017/',target:'_blank',rel:'noopener noreferrer'},'Open Postiz Lite'),h('a',{href:'http://127.0.0.1:4017/api/docs',target:'_blank',rel:'noopener noreferrer'},'API documentation'))));return;
  }
  const deployment=conn.deployment==='lite'?'Postiz Lite (4017)':conn.deployment==='legacy'?'Legacy Postiz (4007)':conn.deployment==='custom-local'?'Custom loopback endpoint':'Not configured';
  panel.replaceChildren(
   h('div',{class:'card'},h('h3',{},'Configured API connection'),h('p',{},deployment),h('p',{class:'why'},conn.endpoint||'Configure the local API endpoint explicitly.'),...[[conn.configured,'API configuration present'],[conn.state==='connected','Authenticated channel-list request'],[conn.state==='connected'&&conn.channels.some(c=>!c.disabled),'At least one enabled channel discovered'],[false,'Live publishing adapter verified']].map(([ok,label])=>h('p',{class:ok?'why':'muted'},(ok?'Verified: ':'Pending: ')+label)),h('p',{class:'why'},'Authentication success with an empty channel list does not establish publishing readiness. Credentials remain local.')),
   h('div',{class:'card'},h('h3',{},'Postiz Lite · candidate deployment'),...[[legacy.docker,'Docker executable installed'],[lite.supportingImagesPinned,'Supporting images pinned'],[lite.composeValidated,'Base Compose validation recorded'],[lite.reachable,'Lite port 4017 listening'],[lite.schemaVerified,'Local schema verified'],[lite.activationReady,'Local activation approved']].map(([ok,label])=>h('p',{class:ok?'why':'muted'},(ok?'Verified: ':'Pending: ')+label)),h('p',{class:'why'},'Available host memory: '+svc.memoryMB+' MiB. Local startup safeguard: '+(lite.buildMemoryMinimumMB||4096)+' MiB. Cloud tests do not approve local activation.'),h('p',{class:'why'},'Legacy port 4007: '+(legacy.reachable?'listening':'offline')+'. A listening port is not proof of API health.'),h('div',{class:'row'},h('button',{onclick:()=>{ui.tab='admin';render()}},'Service manager'),h('a',{href:'http://127.0.0.1:4017/api/docs',target:'_blank',rel:'noopener noreferrer'},'Open Lite API docs'),h('a',{href:'http://127.0.0.1:4007/',target:'_blank',rel:'noopener noreferrer'},'Open legacy Postiz'))));
 }
 void refresh();
 return h('div',{},h('h2',{},'Postiz workspace'),h('p',{class:'why'},'Offline-first publishing preparation · no Docker required for planning'),h('button',{onclick:()=>void refresh()},'Refresh readiness'),status,tabs,panel);
}

function providerLabView(){
 const body=h('div'),status=h('p',{class:'why',role:'status'});let data;
 async function refresh(){try{data=await api('/api/provider-lab');draw()}catch(e){status.textContent=e.message}}
 async function act(route,payload){try{await api('/api/provider-lab/'+route,payload);status.textContent='Saved locally. No external action.';await refresh()}catch(e){status.textContent=e.message}}
 function draw(){
 const title=h('input',{placeholder:'Campaign title','aria-label':'Campaign title'}),campaign=h('select',{'aria-label':'Campaign'},h('option',{value:''},'Choose campaign'),...data.campaigns.map(c=>h('option',{value:c.id},c.title)));
 const provider=h('select',{'aria-label':'Candidate provider'},...data.providers.filter(p=>['postiz','trypost','open-post','openpost','manual'].includes(p.id)).map(p=>h('option',{value:p.id},p.name)));
 const choices=data.eligible.map(p=>({p,input:h('input',{type:'checkbox','aria-label':'Select '+p.title})}));
 const inv=data.inventory;
 body.replaceChildren(h('div',{class:'card'},h('h3',{},'Provider independence'),h('p',{class:'why'},'Research comparisons are not live compatibility certificates. No providers are installed or activated by this page.'),...data.providers.map(p=>h('details',{},h('summary',{},p.name+' — '+p.role),h('p',{},p.license+' · '+p.stack),h('p',{},p.features),h('p',{class:'why'},p.risk+' · '+p.mode),p.url?h('a',{href:p.url,target:'_blank',rel:'noopener noreferrer'},'Official source'):''))),
 h('div',{class:'card'},h('h3',{},'Version inventory'),h('p',{class:'why'},'Record installed versions, source hashes and image references. Inventory is not a backup or a version lock.'),h('button',{onclick:()=>act('inventory',{})},'Capture local versions'),inv?h('div',{},h('p',{},'Captured '+inv.captured+' · Node '+inv.node),h('p',{},'Postiz Compose commit: '+(inv.postiz.composeCommit||'unknown')),h('p',{},'OpenWA: '+(inv.openwa.package?.version||'not detected')), ...inv.postiz.images.map(i=>h('p',{class:'why'},i.image+' · '+(i.digestPinned?'digest pinned':'not digest pinned'))),h('p',{class:'why'},inv.note),inv.drift?h('p',{class:'why'},inv.drift.baseline?(inv.drift.changes.length?'Changed since last capture: '+inv.drift.changes.join(', '):'No changes to tracked release fields'):'First recorded baseline'):''):''),
 h('div',{class:'card'},h('h3',{},'Campaign rehearsal'),title,h('button',{onclick:()=>act('campaign',{title:title.value})},'Create campaign'),campaign,provider,h('p',{class:'why'},'Select up to 10 ready, unassigned drafts. Rehearsal records a provider-neutral local snapshot; it never calls a real publishing API.'),...choices.map(x=>h('label',{class:'row'},x.input,platformLabel(x.p.platform)+' · '+x.p.title)),h('button',{class:'send',onclick:()=>act('rehearse',{campaignId:campaign.value,provider:provider.value,items:choices.filter(x=>x.input.checked).map(x=>({id:x.p.id,revision:x.p.revision}))})},'Run offline rehearsal')),
 h('div',{class:'card'},h('h3',{},'Rehearsal history'),...data.rehearsals.map(r=>h('details',{},h('summary',{},r.provider+' · '+r.created+' · simulation only'+(r.stale?' · source changed':'')),...r.manifest.steps.map(s=>h('p',{class:'why'},s)),...r.manifest.plans.map(p=>h('div',{class:'card'},h('b',{},p.title+' · '+platformLabel(p.platform)),h('p',{class:'gallery-preview'},p.text),h('p',{class:'why'},'Revision '+p.revision+' · '+p.assets.length+' attachments'))))),data.rehearsals.length?'':h('p',{class:'why'},'No rehearsals yet.')));
 }
 void refresh();return h('div',{},h('h2',{},'Provider lab'),h('p',{class:'why'},'Local research, release inventory and campaign simulations. Publishing disabled.'),status,body);
}

function providerControlView(){
 const content=h('div'),status=h('p',{class:'why',role:'status'}),health=h('div',{class:'card'});let control,lab;
 async function refresh(){
  try{[control,lab]=await Promise.all([api('/api/provider-control'),api('/api/provider-lab')]);draw()}catch(e){status.textContent=e.message}
 }
 async function act(route,payload={}){try{const r=await api('/api/provider-control/'+route,payload);status.textContent=r.state?'Local simulation: '+r.state:'Local record saved. No external action.';await refresh()}catch(e){status.textContent=e.message}}
 async function checkHealth(){try{const p=await api('/api/postiz-workspace'),local=await api('/api/local-publishers');health.replaceChildren(h('h3',{},'Read-only service health'),h('p',{},'Postiz: '+p.connection.state+' · '+p.connection.channels.length+' discovered channels'),h('p',{},'OpenWA: '+local.whatsapp.state),h('p',{class:'why'},'Host free memory: '+p.service.memoryMB+' MiB · Postiz port listening: '+(p.service.postiz.reachable?'yes':'no')),h('p',{class:'why'},'Connection health is not authorization to publish. No service is started by this check.'),h('button',{onclick:checkHealth},'Refresh health'))}catch(e){status.textContent=e.message}}
 function draw(){
  const plan=control.releasePlan,review=h('div');
  const active=control.approvals.filter(a=>['approved','running','uncertain'].includes(a.state));
  content.replaceChildren(h('div',{class:'card'},h('h3',{},'Campaign-level local approval'),h('p',{class:'why'},'Review a rehearsal snapshot and approve only a simulated run. Real publishing requires a separately implemented, verified adapter and fresh explicit approval.'),
  ...lab.rehearsals.map(r=>h('div',{class:'card'},h('b',{},r.provider+' · '+r.manifest.plans.length+' draft(s)'),h('p',{class:'why'},r.stale?'Source changed; make a new rehearsal.':'Current rehearsal'),h('button',{disabled:r.stale||active.some(a=>a.rehearsal===r.id),onclick:async()=>{try{const x=await api('/api/provider-control/prepare',{id:r.id});review.replaceChildren(h('h3',{},'Review exact local simulation'),h('p',{class:'why'},x.note),...x.manifest.plans.map(p=>h('div',{class:'card'},h('b',{},platformLabel(p.platform)+' · '+p.title),h('p',{class:'gallery-preview'},p.text),...p.assets.map(a=>h('p',{class:'why'},a.name+' · '+a.bytes+' bytes · '+a.id)))),h('button',{class:'send',onclick:()=>act('confirm',{id:r.id,confirmation:x.confirmation,consent:true})},'Approve local simulation only'),h('button',{onclick:()=>review.replaceChildren()},'Cancel review'))}catch(e){status.textContent=e.message}}},'Review rehearsal'))),lab.rehearsals.length?'':h('p',{class:'why'},'Create a rehearsal in Provider Lab first.'),review),
  h('div',{class:'card'},h('h3',{},'Failure recovery laboratory'),h('p',{class:'why'},'Scenarios exercise the durable local approval state machine. No live provider request is made.'),...active.map(a=>{const scenario=h('select',{'aria-label':'Simulation scenario'},...['success','preflight-failure','uncertain','interruption'].map(v=>h('option',{value:v},v)));return h('div',{class:'card'},h('b',{},a.state+' · '+a.id.slice(0,8)),a.state==='approved'?h('div',{},scenario,h('button',{onclick:()=>act('simulate',{id:a.id,scenario:scenario.value})},'Run mock scenario'),h('button',{onclick:()=>act('revoke',{id:a.id})},'Revoke approval')):a.state==='uncertain'?h('button',{onclick:()=>{if(window.confirm('Acknowledge this simulated unknown outcome? No delivery is implied.'))void act('resolve',{id:a.id,consent:true})}},'Acknowledge simulated outcome'):h('p',{class:'why'},'Interrupted simulation awaiting recovery.'))}),h('button',{onclick:()=>act('recover')},'Recover interrupted simulations'),...control.simulations.map(s=>h('p',{class:'why'},s.scenario+' · '+s.state+' · '+s.detail))),
  h('div',{class:'card'},h('h3',{},'Controlled release planning'),h('button',{onclick:()=>act('release-plan')},'Generate release readiness plan'),plan?h('div',{},h('p',{class:'why'},plan.note),h('p',{},plan.blockers.length+' release blockers'),...plan.blockers.map(x=>h('p',{class:'err'},x)),...plan.unpinned.map(x=>h('p',{class:'why'},'Unpinned: '+x)),...plan.steps.map((x,i)=>h('p',{},(i+1)+'. '+x))):h('p',{class:'why'},'No release plan yet.')));
 }
 health.append(h('h3',{},'Read-only service health'),h('button',{onclick:checkHealth},'Check provider health'));void refresh();
 return h('div',{},h('h2',{},'Provider control'),h('p',{class:'why'},'Offline approval, mock failure recovery and version safeguards. Publishing and automatic upgrades disabled.'),status,health,content);
}
