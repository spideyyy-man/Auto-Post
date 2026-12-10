from pathlib import Path
from datetime import datetime
import shutil
base=Path(__file__).parent
changes={}
def edit(name,pairs,append=''):
 p=base/name;s=p.read_text(encoding='utf8')
 for a,b in pairs:
  if s.count(a)!=1:raise RuntimeError(f'{name}: expected one match, got {s.count(a)}: {a[:90]}')
  s=s.replace(a,b,1)
 changes[p]=s+append
edit('approve.mjs',[
 ("import {exportGallery} from './offline-export.mjs';","import {exportGallery} from './offline-export.mjs';\nimport {openPostizWorkspace} from './postiz-workspace.mjs';\nlet _postizWorkspace;const postizWorkspace=()=>_postizWorkspace??=openPostizWorkspace(LI,gallery());"),
 ("  if(req.method==='GET'&&url.pathname==='/api/local-publishers')","  if(req.method==='GET'&&url.pathname==='/api/postiz-workspace')return json(200,{...postizWorkspace().overview(),connection:await local.postizStatus(),service:await services.status()});\n  if(req.method==='GET'&&url.pathname==='/api/local-publishers')"),
 ("  if(url.pathname==='/api/gallery/export')","""  if(url.pathname==='/api/postiz-workspace/channel')return json(200,{channel:postizWorkspace().addChannel(body.platform,body.label)});
  if(url.pathname==='/api/postiz-workspace/preview')return json(200,{preview:postizWorkspace().prepare(body)});
  if(url.pathname==='/api/postiz-workspace/archive'){postizWorkspace().archive(String(body.id));return json(200,{archived:true});}
  if(url.pathname==='/api/gallery/export')"""),
 ("['accounts','Accounts'],['whatsapp','WhatsApp']","['accounts','Accounts'],['postiz','Postiz workspace'],['whatsapp','WhatsApp']"),
 ("ui.tab==='accounts'?accountsView():ui.tab==='next'","ui.tab==='accounts'?accountsView():ui.tab==='postiz'?postizWorkspaceView():ui.tab==='next'")])
edit('gallery-ui.js',[],r'''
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
  panel.replaceChildren(h('div',{class:'card'},h('h3',{},'Connection checklist'),...[[svc.postiz.docker,'Docker executable installed'],[svc.postiz.prepared,'Deployment configuration prepared'],[svc.postiz.reachable,'Postiz port listening'],[conn.configured,'Local API configuration present'],[conn.state==='connected','Verified channel discovery'],[false,'Live publishing adapter verified']].map(([ok,label])=>h('p',{class:ok?'why':'muted'},(ok?'Verified: ':'Pending: ')+label)),h('p',{class:'why'},'Available host memory: '+svc.memoryMB+' MiB. A listening port is not proof of a working API. API credentials must be configured locally, never pasted here.'),h('div',{class:'row'},h('button',{onclick:()=>{ui.tab='admin';render()}},'Service manager'),h('a',{href:'http://127.0.0.1:4007/',target:'_blank',rel:'noopener noreferrer'},'Open local Postiz'))));
 }
 void refresh();
 return h('div',{},h('h2',{},'Postiz workspace'),h('p',{class:'why'},'Offline-first publishing preparation · no Docker required for planning'),h('button',{onclick:()=>void refresh()},'Refresh readiness'),status,tabs,panel);
}
''')
for name in ['test_acceptance.mjs','test_browser.mjs','test_upgrade.mjs','test_gallery.mjs']:
 edit(name,[("'content-intelligence.mjs']","'content-intelligence.mjs','postiz-workspace.mjs']")])
backup=base.parent/'backups'/('postiz-workspace-source-'+datetime.now().strftime('%Y%m%d-%H%M%S'))
backup.mkdir(parents=True,exist_ok=False)
for p,s in changes.items():shutil.copy2(p,backup/p.name)
for p,s in changes.items():p.write_text(s,encoding='utf8')
print('Postiz workspace UI and local-only API integrated; prior source backed up.')
