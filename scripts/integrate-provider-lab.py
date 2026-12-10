from pathlib import Path
from datetime import datetime
import shutil
base=Path(__file__).parent
changes={}
def edit(name,pairs,append=''):
 p=base/name;s=p.read_text(encoding='utf8')
 for a,b in pairs:
  if s.count(a)!=1:raise RuntimeError(f'{name}: expected one match for {a[:80]}')
  s=s.replace(a,b,1)
 changes[p]=s+append
edit('approve.mjs',[
 ("import {openPostizWorkspace} from './postiz-workspace.mjs';","import {openPostizWorkspace} from './postiz-workspace.mjs';\nimport {openProviderLab} from './provider-lab.mjs';\nlet _providerLab;const providerLab=()=>_providerLab??=openProviderLab(LI,gallery(),{postizRoot:path.resolve(LI,'..','postiz'),waRoot:path.resolve(LI,'..','..','openwa-control')});"),
 ("  if(req.method==='GET'&&url.pathname==='/api/postiz-workspace')","  if(req.method==='GET'&&url.pathname==='/api/provider-lab')return json(200,providerLab().overview());\n  if(req.method==='GET'&&url.pathname==='/api/postiz-workspace')"),
 ("  if(url.pathname==='/api/postiz-workspace/channel')","  if(url.pathname==='/api/provider-lab/campaign')return json(200,{id:providerLab().campaign(body.title)});\n  if(url.pathname==='/api/provider-lab/rehearse')return json(200,providerLab().rehearse(body));\n  if(url.pathname==='/api/provider-lab/inventory')return json(200,providerLab().capture());\n  if(url.pathname==='/api/postiz-workspace/channel')"),
 ("['postiz','Postiz workspace'],['whatsapp','WhatsApp']","['postiz','Postiz workspace'],['providerlab','Provider lab'],['whatsapp','WhatsApp']"),
 ("ui.tab==='postiz'?postizWorkspaceView():ui.tab==='next'","ui.tab==='postiz'?postizWorkspaceView():ui.tab==='providerlab'?providerLabView():ui.tab==='next'")])
edit('gallery-ui.js',[],r'''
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
 h('div',{class:'card'},h('h3',{},'Version inventory'),h('p',{class:'why'},'Record installed versions, source hashes and image references. Inventory is not a backup or a version lock.'),h('button',{onclick:()=>act('inventory',{})},'Capture local versions'),inv?h('div',{},h('p',{},'Captured '+inv.captured+' · Node '+inv.node),h('p',{},'Postiz Compose commit: '+(inv.postiz.composeCommit||'unknown')),h('p',{},'OpenWA: '+(inv.openwa.package?.version||'not detected')), ...inv.postiz.images.map(i=>h('p',{class:'why'},i.image+' · '+(i.digestPinned?'digest pinned':'not digest pinned'))),h('p',{class:'why'},inv.note)):''),
 h('div',{class:'card'},h('h3',{},'Campaign rehearsal'),title,h('button',{onclick:()=>act('campaign',{title:title.value})},'Create campaign'),campaign,provider,h('p',{class:'why'},'Select up to 10 ready, unassigned drafts. Rehearsal records a provider-neutral local snapshot; it never calls a real publishing API.'),...choices.map(x=>h('label',{class:'row'},x.input,platformLabel(x.p.platform)+' · '+x.p.title)),h('button',{class:'send',onclick:()=>act('rehearse',{campaignId:campaign.value,provider:provider.value,items:choices.filter(x=>x.input.checked).map(x=>({id:x.p.id,revision:x.p.revision}))})},'Run offline rehearsal')),
 h('div',{class:'card'},h('h3',{},'Rehearsal history'),...data.rehearsals.map(r=>h('details',{},h('summary',{},r.provider+' · '+r.created+' · simulation only'),...r.manifest.steps.map(s=>h('p',{class:'why'},s)),...r.manifest.plans.map(p=>h('div',{class:'card'},h('b',{},p.title+' · '+platformLabel(p.platform)),h('p',{class:'gallery-preview'},p.text),h('p',{class:'why'},'Revision '+p.revision+' · '+p.assets.length+' attachments'))))),data.rehearsals.length?'':h('p',{class:'why'},'No rehearsals yet.')));
 }
 void refresh();return h('div',{},h('h2',{},'Provider lab'),h('p',{class:'why'},'Local research, release inventory and campaign simulations. Publishing disabled.'),status,body);
}
''')
for n in ['test_acceptance.mjs','test_browser.mjs','test_upgrade.mjs','test_gallery.mjs']:
 edit(n,[("'postiz-workspace.mjs']","'postiz-workspace.mjs','provider-lab.mjs']")])
backup=base.parent/'backups'/('provider-lab-source-'+datetime.now().strftime('%Y%m%d-%H%M%S'))
backup.mkdir(parents=True,exist_ok=False)
for p,s in changes.items():shutil.copy2(p,backup/p.name)
for p,s in changes.items():p.write_text(s,encoding='utf8')
print('Provider lab integrated with local-only endpoints, UI and fixture dependencies.')
