from pathlib import Path
from datetime import datetime
import shutil
base=Path(__file__).parent
changes={}
def edit(name,pairs):
 p=base/name;s=p.read_text(encoding='utf8')
 for a,b in pairs:
  if s.count(a)!=1:raise RuntimeError(f'{name}: expected one match, got {s.count(a)} for {a[:110]}')
  s=s.replace(a,b,1)
 changes[p]=s
edit('gallery-core.mjs',[
 ("const normal=t=>","const limits={linkedin:3000,youtube:5000,instagram:2200,facebook:5000,threads:500,x:280};\nconst normal=t=>"),
 ("!['linkedin','youtube'].includes(p.platform)","!Object.hasOwn(limits,p.platform)"),
 ("p.body.length>(p.platform==='linkedin'?3000:5000)","p.body.length>limits[p.platform]"),
 ("if(p.platform==='linkedin'&&(videos>1||videos&&a.length>1))","if(p.platform!=='youtube'&&(videos>1||videos&&a.length>1))"),
 ("(q.platform==='youtube'&&(!q.assets.length||q.title.length>100))","(q.platform==='youtube'&&(!q.assets.length||q.title.length>100))||(q.platform==='instagram'&&!q.assets.length)")])
edit('approve.mjs',[
 ("import {exportGallery} from './offline-export.mjs';","import {exportGallery} from './offline-export.mjs';\nimport {contentReview,styleProfile,predictionReview,scheduleAudit,openContentMeta,platforms} from './content-intelligence.mjs';\nlet _contentMeta;const contentMeta=()=>_contentMeta??=openContentMeta(LI);"),
 ("gallery:gallery().list(), forecasts:","gallery:gallery().list().map(p=>({...p,meta:contentMeta().get(p.id)})), forecasts:"),
 ("  if(req.method==='GET'&&url.pathname==='/api/gallery')return json(200,{posts:gallery().list(),assets:gallery().assets()});","  if(req.method==='GET'&&url.pathname==='/api/gallery')return json(200,{posts:gallery().list().map(p=>({...p,meta:contentMeta().get(p.id)})),assets:gallery().assets()});\n  if(req.method==='GET'&&url.pathname==='/api/intelligence')return json(200,{style:styleProfile(learning().list()),performance:predictionReview(brain().history,url.searchParams.get('kind')||''),schedule:scheduleAudit(parseWeek(readWeek()).posts,scheduler().settings()),kinds:[...new Set(brain().history.map(r=>r.Kind).filter(Boolean))]});"),
 ("  if(url.pathname==='/api/gallery/export')","""  if(url.pathname==='/api/gallery/meta'){
    const p=gallery().get(String(body.id));if(p.revision!==body.revision)return json(409,{error:'Draft changed; reload first.'});
    return json(200,{meta:contentMeta().set(p.id,body)});
  }
  if(url.pathname==='/api/gallery/remember'){
    const p=gallery().get(String(body.id));if(p.revision!==body.revision)return json(409,{error:'Draft changed; reload first.'});
    return json(200,{id:learning().save(p.title||p.platform,p.body)});
  }
  if(url.pathname==='/api/gallery/variant'){
    const p=gallery().get(String(body.id));if(p.revision!==body.revision)return json(409,{error:'Source draft changed; reload first.'});
    if(!Object.hasOwn(platforms,body.platform)||body.platform===p.platform||!Array.isArray(body.assets)||body.assets.some(id=>!p.assets.some(a=>a.id===id)))return json(400,{error:'Choose another platform and only source attachments.'});
    if(typeof body.text!=='string'||!body.text.trim()||checkDraft(body.text).some(w=>w.level==='error'&&w.message.includes('credential')))return json(400,{error:'Review non-sensitive variant text before saving.'});
    const variant=gallery().create({platform:body.platform,title:body.title,body:body.text,assets:body.assets});contentMeta().link(variant.id,p.id);
    return json(200,{post:{...variant,meta:contentMeta().get(variant.id)}});
  }
  if(url.pathname==='/api/intelligence/review'){
    const text=body.text,platform=body.platform||'linkedin',history=parseWeek(readWeek()).posts.filter(p=>p.key!==body.key);
    const source=body.id?gallery().get(String(body.id)):null;
    const assets=source?source.assets:[],other=gallery().list().filter(p=>p.id!==body.id&&p.platform===platform).map(p=>({key:p.title||p.id,text:p.body}));
    return json(200,contentReview({text,platform,assets,history:[...history,...other]}));
  }
  if(url.pathname==='/api/gallery/export')"""),
 ("const p=gallery().save(String(id),revision,{platform,title,body:text,assets,state});\n    return json(200,{post:p,duplicates:gallery().duplicates(p.body,p.id)});","const p=gallery().save(String(id),revision,{platform,title,body:text,assets,state});\n    return json(200,{post:{...p,meta:contentMeta().get(p.id)},duplicates:gallery().duplicates(p.body,p.id)});"),
 ("style:ops().preference().body}));}","style:[ops().preference().body,body.learnStyle===true?styleProfile(learning().list()).style:''].filter(Boolean).join('\\n').slice(0,1500)}));}"),
 ("const select=providerSelect(),button=h('button'","const select=providerSelect(),learn=h('input',{type:'checkbox','aria-label':'Use learned writing style'}),button=h('button'"),
 ("provider:select.value,context:context()","provider:select.value,context:context(),learnStyle:learn.checked"),
 ("return h('div',{class:'row'},select,button,quality);","return h('div',{class:'row'},select,button,quality,h('label',{class:'row'},learn,'Use learned style'));"),
 ("['analytics','Analytics'],['accounts','Accounts']","['analytics','Analytics'],['intelligence','Intelligence'],['accounts','Accounts']"),
 ("ui.tab==='analytics'?analyticsView():monitorView()","ui.tab==='analytics'?analyticsView():ui.tab==='intelligence'?intelligenceView():monitorView()"),
 (" const remoteBox=h('div',{class:'card'},h('h2',{},'Remote publication checks')"," const auditBox=h('div',{class:'card'},h('h2',{},'Schedule conflict audit'),h('button',{onclick:async()=>{try{const r=await api('/api/intelligence');renderAudit(r.schedule,auditBox)}catch(e){err.textContent=e.message}}},'Check calendar conflicts'));\n const remoteBox=h('div',{class:'card'},h('h2',{},'Remote publication checks')"),
 ("rules,h('div',{class:'card'},h('h2',{},'Scheduling queue')","rules,auditBox,h('div',{class:'card'},h('h2',{},'Scheduling queue')")])
edit('scheduler-core.mjs',[
 (" const errors=[],warnings=[],time=at(p);"," const errors=[],warnings=[],time=at(p);\n if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(p.date)||!/^([01]\\d|2[0-3]):[0-5]\\d$/.test(p.time)||!Number.isFinite(Date.parse(p.date))||new Date(Date.parse(p.date)).toISOString().slice(0,10)!==p.date)errors.push('Invalid calendar date or time.');"),
 ("    if(db.prepare('SELECT id FROM attempts WHERE slot=? OR fingerprint=?').get(slot(p),fp(p)))","    const locked=db.prepare(\"SELECT slot FROM attempts WHERE state IN ('reserved','scheduled','uncertain')\").all();\n    if(locked.some(r=>Math.abs(Date.parse(r.slot+':00+05:30')-at(p))<settings().minGapHours*3600e3))throw fail('A reserved or previously submitted slot is within the minimum scheduling interval.');\n    if(db.prepare('SELECT id FROM attempts WHERE slot=? OR fingerprint=?').get(slot(p),fp(p)))")])
edit('learning-core.mjs',[
 ("if(!row.embedding&&remaining-->0)","if((!row.embedding||row.model!==model)&&remaining-->0)"),
 ("return {method,matches:rows.map(r=>({id:r.id,project:r.project,body:r.body,score:q&&r.embedding&&r.model===model?cosine(q,JSON.parse(r.embedding)):lexical(query,r.body)})).sort((a,b)=>b.score-a.score).slice(0,5)};","const eligible=q?rows.filter(r=>r.embedding&&r.model===model):[];\n  if(!eligible.length){q=null;method='lexical-fallback';}else if(eligible.length!==rows.length){method='semantic-local (partial index)';}\n  return {method,matches:(q?eligible:rows).map(r=>({id:r.id,project:r.project,body:r.body,score:q?cosine(q,JSON.parse(r.embedding)):lexical(query,r.body)})).sort((a,b)=>b.score-a.score).slice(0,5)};")])
edit('operations.mjs',[("'data/gallery-media','data/linkedin-posts.json'","'data/gallery-media','data/manual-exports','data/linkedin-posts.json'")])
for name in ['test_acceptance.mjs','test_browser.mjs','test_upgrade.mjs','test_gallery.mjs']:
 edit(name,[("'offline-export.mjs']","'offline-export.mjs','content-intelligence.mjs']")])
backup=base.parent/'backups'/('content-intelligence-source-'+datetime.now().strftime('%Y%m%d-%H%M%S'))
backup.mkdir(parents=True,exist_ok=False)
for p,s in changes.items():shutil.copy2(p,backup/p.name)
for p,s in changes.items():p.write_text(s,encoding='utf8')
print('Content intelligence APIs, storage, learning, scheduler safeguards and backup coverage integrated.')
