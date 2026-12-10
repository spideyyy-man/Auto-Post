from pathlib import Path
from datetime import datetime
import shutil
base=Path(__file__).parent
changes={}
def patch(name,pairs,append=''):
 p=base/name;s=p.read_text(encoding='utf8')
 for a,b in pairs:
  if s.count(a)!=1:raise RuntimeError(f'{name}: expected one match, got {s.count(a)} for {a[:90]}')
  s=s.replace(a,b,1)
 changes[p]=s+append
patch('approve.mjs',[
 ("import {openProviderLab} from './provider-lab.mjs';","import {openProviderLab} from './provider-lab.mjs';\nimport {openProviderControl} from './provider-control.mjs';\nlet _providerControl;const providerControl=()=>{providerLab();return _providerControl??=openProviderControl(LI,gallery(),{postizRoot:path.resolve(LI,'..','postiz'),waRoot:path.resolve(LI,'..','..','openwa-control')})};"),
 ("  if(req.method==='GET'&&url.pathname==='/api/provider-lab')","  if(req.method==='GET'&&url.pathname==='/api/provider-control')return json(200,providerControl().overview());\n  if(req.method==='GET'&&url.pathname==='/api/provider-lab')"),
 ("  if(url.pathname==='/api/provider-lab/campaign')","""  if(url.pathname==='/api/provider-control/prepare')return json(200,providerControl().prepare(body.id));
  if(url.pathname==='/api/provider-control/confirm')return json(200,{approval:providerControl().confirm(body)});
  if(url.pathname==='/api/provider-control/simulate')return json(200,providerControl().simulate(body));
  if(url.pathname==='/api/provider-control/recover')return json(200,providerControl().recover());
  if(url.pathname==='/api/provider-control/resolve')return json(200,providerControl().resolve(body));
  if(url.pathname==='/api/provider-control/revoke')return json(200,providerControl().revoke(body.id));
  if(url.pathname==='/api/provider-control/release-plan')return json(200,providerControl().releasePlan());
  if(url.pathname==='/api/provider-lab/campaign')"""),
 ("['providerlab','Provider lab'],['whatsapp','WhatsApp']","['providerlab','Provider lab'],['providercontrol','Provider control'],['whatsapp','WhatsApp']"),
 ("ui.tab==='providerlab'?providerLabView():ui.tab==='next'","ui.tab==='providerlab'?providerLabView():ui.tab==='providercontrol'?providerControlView():ui.tab==='next'")])
patch('gallery-ui.js',[],r'''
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
''')
for n in ['test_acceptance.mjs','test_browser.mjs','test_upgrade.mjs','test_gallery.mjs']:
 patch(n,[("'provider-lab.mjs']","'provider-lab.mjs','provider-control.mjs']")])
# Existing gallery fixture uses 'run' for the provider rehearsal. Exercise control before it changes the source.
p=base/'test_gallery.mjs';s=changes[p]
anchor=" let lab=await call('/api/provider-lab');assert.equal(lab.publishing,false);"
assert s.count(anchor)==1
s=s.replace(anchor,""" const review=await call('/api/provider-control/prepare',{id:run.id});
 await call('/api/provider-control/confirm',{id:run.id,confirmation:review.confirmation,consent:false},409);
 async function approveMock(){const x=await call('/api/provider-control/prepare',{id:run.id});const a=(await call('/api/provider-control/confirm',{id:run.id,confirmation:x.confirmation,consent:true})).approval;await call('/api/provider-control/confirm',{id:run.id,confirmation:x.confirmation,consent:true},409);return a;}
 const aMock=await approveMock();
 const interrupted=await call('/api/provider-control/simulate',{id:aMock.id,scenario:'interruption'});assert.equal(interrupted.state,'running');
 assert.equal((await call('/api/provider-control/recover',{})).recovered,1);
 const blockedReview=await call('/api/provider-control/prepare',{id:run.id});await call('/api/provider-control/confirm',{id:run.id,confirmation:blockedReview.confirmation,consent:true},409);
 await call('/api/provider-control/simulate',{id:aMock.id,scenario:'success'},409);
 await call('/api/provider-control/resolve',{id:aMock.id,consent:true});
 const nextMock=await approveMock();assert.equal((await call('/api/provider-control/simulate',{id:nextMock.id,scenario:'preflight-failure'})).state,'blocked');
 const successMock=await approveMock();assert.equal((await call('/api/provider-control/simulate',{id:successMock.id,scenario:'success'})).state,'simulated-success');
 await call('/api/provider-control/simulate',{id:successMock.id,scenario:'success'},409);
 const release=await call('/api/provider-control/release-plan',{});assert.equal(release.executionEnabled,false);
 const control=await call('/api/provider-control');assert.equal(control.publishing,false);assert.equal(control.simulations.length,3);
 console.log('PASS: offline two-step campaign approval, single-use confirmation, interrupted simulation recovery, uncertainty lock, explicit review, preflight block, mock receipt, no replay, release planning without execution.');
"""+anchor)
changes[p]=s
backup=base.parent/'backups'/('provider-control-source-'+datetime.now().strftime('%Y%m%d-%H%M%S'))
backup.mkdir(parents=True,exist_ok=False)
for p,s in changes.items():shutil.copy2(p,backup/p.name)
for p,s in changes.items():p.write_text(s,encoding='utf8')
print('Provider control integrated with isolated HTTP acceptance tests and source backup.')
