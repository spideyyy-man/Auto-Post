from pathlib import Path
base=Path(__file__).parent
p=base/'upgrade-core.mjs';s=p.read_text(encoding='utf-8')
def rep(a,b):
 global s
 if s.count(a)!=1:raise RuntimeError(f'{a[:100]} ({s.count(a)})')
 s=s.replace(a,b,1)
rep("function write(name,body,parse) {","function write(name,body,parse,afterStore) {")
rep("        store(name,body,parse);db.exec('COMMIT');versions.set(name,hash(body));","        store(name,body,parse);if(afterStore)afterStore(db);db.exec('COMMIT');versions.set(name,hash(body));")
rep("      store(name,body,parse);\n      fs.writeFileSync(tmp,body","      store(name,body,parse);if(afterStore)afterStore(db);\n      fs.writeFileSync(tmp,body")
p.write_text(s,encoding='utf-8')
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
rep("import {remoteEnabled,connectionCheck,changeRemote,openRemoteLog,remoteDigest} from './remote-controls.mjs';","import {remoteEnabled,connectionCheck,changeRemote,openRemoteLog,remoteDigest} from './remote-controls.mjs';\nimport {openGallery} from './gallery-core.mjs';\nimport {youtubeAccounts} from './platform-accounts.mjs';")
rep("const PORT = 4517;","const PORT = 4517;\nlet _gallery;const gallery=()=>_gallery??=openGallery(LI);\nconst youtube=youtubeAccounts(PORT);")
rep("function writeWeek(src) {","function writeWeek(src,afterStore) {")
rep("core().write('week.md',src,parseWeek);lastWeekRead=src;","core().write('week.md',src,parseWeek,afterStore);lastWeekRead=src;")
rep("operations:ops().overview(), forecasts:","operations:ops().overview(), gallery:gallery().list(), forecasts:")
rep("return res.end(PAGE.replace('__TOKEN__', TOKEN));","return res.end(PAGE.replace('__TOKEN__', TOKEN).replace('__GALLERY_UI__',()=>fs.readFileSync(path.join(LI,'scripts','gallery-ui.js'),'utf8')));")
rep("  // Everything below needs the token,","""  if(req.method==='GET'&&url.pathname==='/oauth/youtube/callback'){
    let ok=false;try{await youtube.callback(url.searchParams);ok=true;}catch(e){core().event('youtube-oauth','Authorization not completed');}
    res.writeHead(ok?200:400,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'"});
    return res.end('<!doctype html><meta charset="utf-8"><title>Account connection</title><p>'+(ok?'YouTube channel verified for this dashboard session.':'Authorization was not completed. Return to Accounts and try again.')+'</p><a href="/">Return to Content OS</a>');
  }
  // Everything below needs the token,""")
rep("  if (req.method === 'GET' && url.pathname === '/media') {","""  if(req.method==='GET'&&url.pathname==='/gallery/media'){
    const a=gallery().asset(url.searchParams.get('id')),st=fs.statSync(a.file);
    if(!st.isFile()||st.size!==a.bytes)return json(404,{error:'Asset unavailable'});
    const headers={'content-type':a.type,'x-content-type-options':'nosniff','cache-control':'private, no-store','accept-ranges':'bytes'};
    const range=req.headers.range;
    if(range){
      const m=/^bytes=(\\d+)-(\\d*)$/.exec(range),start=m?Number(m[1]):NaN,end=m?(m[2]?Math.min(Number(m[2]),st.size-1):st.size-1):NaN;
      if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>end||end>=st.size){res.writeHead(416,{'content-range':'bytes */'+st.size});return res.end();}
      res.writeHead(206,{...headers,'content-range':'bytes '+start+'-'+end+'/'+st.size,'content-length':end-start+1});return fs.createReadStream(a.file,{start,end}).pipe(res);
    }
    res.writeHead(200,{...headers,'content-length':st.size});return fs.createReadStream(a.file).pipe(res);
  }
  if(req.method==='GET'&&url.pathname==='/api/gallery')return json(200,{posts:gallery().list(),assets:gallery().assets()});
  if(req.method==='GET'&&url.pathname==='/api/gallery/versions')return json(200,{versions:gallery().versions(url.searchParams.get('id'))});
  if(req.method==='GET'&&url.pathname==='/api/accounts')return json(200,{youtube:youtube.status(),linkedin:{platform:'linkedin',configured:publisherConfigured(),mode:publisherMode(),remote:remoteEnabled()}});
  if(req.method==='POST'&&url.pathname==='/api/gallery/upload'){
    const name=decodeURIComponent(String(req.headers['x-filename']||'')),max=100*1024*1024;
    if(Number(req.headers['content-length']||0)>max)return json(413,{error:'Maximum upload size is 100 MB.'});
    const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>max)return json(413,{error:'Maximum upload size is 100 MB.'});chunks.push(c);}
    return json(200,{asset:gallery().addAsset(name,Buffer.concat(chunks))});
  }
  if (req.method === 'GET' && url.pathname === '/media') {""")
rep("  if(url.pathname==='/api/schedule/verify'){","""  if(url.pathname==='/api/accounts/youtube/connect')return json(200,youtube.begin());
  if(url.pathname==='/api/accounts/youtube/disconnect')return json(200,await youtube.disconnect());
  if(url.pathname==='/api/gallery/create')return json(200,{post:gallery().create({platform:body.platform||'linkedin'})});
  if(url.pathname==='/api/gallery/save'){
    const {id,revision,platform,title,body:text,assets,state}=body;
    const p=gallery().save(String(id),revision,{platform,title,body:text,assets,state});
    return json(200,{post:p,duplicates:gallery().duplicates(p.body,p.id)});
  }
  if(url.pathname==='/api/gallery/duplicate')return json(200,{post:gallery().duplicate(String(body.id))});
  if(url.pathname==='/api/gallery/restore')return json(200,{post:gallery().restore(String(body.id),body.revision,body.from)});
  if(url.pathname==='/api/gallery/assign'){
    if(planning||editing||sending!=null)return json(409,{error:'Another operation is in progress.'});
    const item=gallery().assignment(String(body.id),body.revision);
    if(!validSlot(body.date,body.time)||+slotDate(body.date,body.time)<Date.now()+MIN_LEAD_MS)return json(400,{error:'Choose a future date and time.'});
    const src=readWeek(),posts=parseWeek(src).posts,n=Math.max(0,...posts.map(p=>p.n))+1,key=n+'a';
    const project=String(item.title).replace(/[\\r\\n\\u00b7\\[\\]]/g,' ').trim(),text=item.body.trim();
    if(!project||!text||/^## /m.test(text))return json(400,{error:'Invalid title or post text (headings beginning ## are not allowed in this editor).'});
    const normalized=t=>String(t).normalize('NFKC').toLowerCase().replace(/\\s+/g,' ').trim();
    if(posts.some(p=>p.status!=='skipped'&&p.status!=='option'&&normalized(p.text)===normalized(text)))return json(409,{error:'Identical content exists in the scheduling workspace. Edit the copy before assigning.'});
    const candidate={n,key,date:body.date,time:body.time,project,text,status:'drafted',files:item.files};
    const policy=validatePolicy(candidate,posts,scheduler().settings());
    if(policy.errors.length)return json(409,{error:policy.errors.join(' ')});
    if(posts.some(p=>p.status!=='skipped'&&p.date===body.date&&p.time===body.time))return json(409,{error:'That slot is occupied.'});
    const day=DAYS[new Date(body.date+'T00:00:00Z').getUTCDay()];
    const next=src.trimEnd()+'\\n\\n## Post '+n+' \\u00b7 '+day+' '+body.date+' '+body.time+' IST \\u00b7 gallery \\u00b7 '+project+'   [status: drafted]\\nWhy: Content bank '+item.id+'\\nMedia: '+(item.files.length?'Attached':'none')+'\\n'+(item.files.length?'Files: '+item.files.join('; ')+'\\n':'')+'\\n'+text+'\\n';
    if(!parseWeek(next).posts.some(p=>p.key===key&&p.text===text))return json(400,{error:'Cannot represent this draft in scheduling workspace.'});
    writeWeek(next,db=>gallery().linkWithin(db,item.id,item.revision,key));
    core().event('gallery-assigned',key);return json(200,state());
  }
  if(url.pathname==='/api/schedule/verify'){""")
rep("const ui={tab:'next',status:'all',kind:'',q:'',sort:'new'};","const ui={tab:'gallery',status:'all',kind:'',q:'',sort:'new'};\nlet galleryFlush=null;")
rep("if(s!==sig){sig=s;render()}","if(s!==sig){sig=s;if(!galleryFlush)render()}")
rep("const d=D,tabs=[['next','Next posts']","const d=D,tabs=[['gallery','Post gallery'],['next','Next posts']")
rep("['analytics','Analytics'],['monitor','Monitor']","['analytics','Analytics'],['accounts','Accounts'],['monitor','Monitor']")
rep("onclick:()=>{ui.tab=id;ui.status='all';ui.kind='';ui.q='';render();window.scrollTo(0,0)}","onclick:async()=>{if(galleryFlush&&!await galleryFlush())return;galleryFlush=null;ui.tab=id;ui.status='all';ui.kind='';ui.q='';render();window.scrollTo(0,0)}")
rep("ui.tab==='next'?nextTab():","ui.tab==='gallery'?galleryView():ui.tab==='accounts'?accountsView():ui.tab==='next'?nextTab():")
rep("const key=e.dataTransfer.getData('text/plain'),p=D.posts.find(x=>x.key===key);","const key=e.dataTransfer.getData('text/plain');if(key.startsWith('bank:')){const item=D.gallery.find(x=>x.id===key.slice(5));if(item){const time=window.prompt('Choose the publishing time (HH:MM IST)','11:00');if(time)try{await load(await api('/api/gallery/assign',{id:item.id,revision:item.revision,date,time}))}catch(ex){err.textContent=ex.message}}return}const p=D.posts.find(x=>x.key===key);")
rep("nav,err,h('div',{class:'calendar'},...cells),rules,","nav,err,calendarBankTray(),h('div',{class:'calendar'},...cells),rules,")
rep("load();\n</script></body></html>","__GALLERY_UI__\nload();\n</script></body></html>")
rep("</style></head><body><main>","""
.gallery-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:14px}.gallery-tile{padding:0;overflow:hidden;min-width:0;display:flex;flex-direction:column}.gallery-tile .gallery-info{padding:14px;flex:1}.gallery-cover{height:160px;display:grid;place-items:center;background:var(--raise);overflow:hidden;color:var(--muted)}.gallery-cover img,.gallery-cover video{width:100%;height:100%;object-fit:contain}.gallery-cover img{object-fit:cover}.gallery-preview{white-space:pre-wrap;overflow-wrap:anywhere}.gallery-toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:16px}.gallery-upload{border:2px dashed var(--line);border-radius:12px;padding:20px;text-align:center}.gallery-upload.drag{border-color:var(--amber);background:var(--raise)}.gallery-layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}.gallery-media-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;overflow-wrap:anywhere}.gallery-media-row img,.gallery-media-row video{width:90px;height:60px;object-fit:cover;background:var(--raise)}.gallery-preview-card{border:1px solid var(--line);border-radius:12px;padding:16px;overflow-wrap:anywhere}.gallery-preview-card img,.gallery-preview-card video{max-width:100%;max-height:320px;display:block;margin:8px auto}.gallery-tray{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}.gallery-tray button[draggable=true]{cursor:grab}.gallery-editor input,.gallery-editor textarea{max-width:100%;box-sizing:border-box}.gallery-editor textarea{min-height:150px}.gallery-editor input[type=text]{width:100%}@media(max-width:850px){.gallery-layout{grid-template-columns:1fr}.gallery-cover{height:140px}}
</style></head><body><main>""")
p.write_text(s,encoding='utf-8')
p=base/'operations.mjs';s=p.read_text(encoding='utf-8')
rep("'data/source-media','data/linkedin-posts.json'","'data/source-media','data/gallery-media','data/linkedin-posts.json'")
p.write_text(s,encoding='utf-8')
for name in ['test_acceptance.mjs','test_browser.mjs','test_upgrade.mjs']:
 p=base/name;s=p.read_text(encoding='utf-8');assert "'remote-controls.mjs']" in s;s=s.replace("'remote-controls.mjs']","'remote-controls.mjs','gallery-core.mjs','platform-accounts.mjs','gallery-ui.js']")
 if name=='test_browser.mjs':
  a=" await until(()=>has('Next posts'));";assert a in s;s=s.replace(a,a+"\n assert.ok(await click('Next posts'));")
 p.write_text(s,encoding='utf-8')
print('Gallery routes, atomic calendar assignment, platform connections, media streaming and backup scope installed')
