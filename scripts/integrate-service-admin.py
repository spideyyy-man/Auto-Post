from pathlib import Path
base=Path(__file__).parent
p=base/'approve.mjs';s=p.read_text(encoding='utf8')
def rep(a,b):
 global s
 if s.count(a)!=1:raise RuntimeError(f'Expected one match: {a[:90]} ({s.count(a)})')
 s=s.replace(a,b,1)
rep("import {localPublishers,openMessageBank} from './local-publishers.mjs';","import {localPublishers,openMessageBank} from './local-publishers.mjs';\nimport {existingOpenWAEnv,serviceAdmin} from './service-admin.mjs';")
rep("const youtube=youtubeAccounts(PORT),local=localPublishers();","const youtube=youtubeAccounts(PORT),local=localPublishers({env:existingOpenWAEnv()}),services=serviceAdmin();")
rep("  if(req.method==='GET'&&url.pathname==='/api/local-publishers')","  if(req.method==='GET'&&url.pathname==='/api/admin/services')return json(200,await services.status());\n  if(req.method==='GET'&&url.pathname==='/api/local-publishers')")
rep("  if(url.pathname==='/api/whatsapp/create')","  if(url.pathname==='/api/admin/action'){if(body.confirm!==true)return json(400,{error:'Confirm the local service operation first.'});return json(200,await services.action(body.service,body.action));}\n  if(url.pathname==='/api/whatsapp/create')")
rep("['whatsapp','WhatsApp'],['monitor','Monitor']","['whatsapp','WhatsApp'],['admin','Admin'],['monitor','Monitor']")
rep("ui.tab==='gallery'?galleryView():ui.tab==='whatsapp'?","ui.tab==='gallery'?galleryView():ui.tab==='admin'?serviceAdminView():ui.tab==='whatsapp'?")
p.write_text(s,encoding='utf8')
p=base/'gallery-ui.js';s=p.read_text(encoding='utf8')
s+=r'''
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
   const btn=(service,action,label,disabled=false)=>h('button',{disabled:disabled||!!s.busy||busy,onclick:()=>void act(service,action)},label);
   body.replaceChildren(
    h('div',{class:'card'},h('h3',{},'System resources'),h('p',{},s.memoryMB+' MiB available RAM'),h('p',{class:'why'},'Start guard: OpenWA requires 1,400 MiB free; Postiz requires 4,096 MiB free. Docker installation requires Windows approval. Existing apps will not be stopped automatically.')),
    h('div',{class:'card'},h('h3',{},'OpenWA'),h('p',{},wa.installed?'Existing installation detected':'Installation not detected'),h('p',{},wa.reachable?'Local endpoint responding':'Local endpoint offline'),h('p',{class:'why'},wa.configured?'Existing key detected; local connection only, sending disabled by default.':'Existing local configuration required.'),h('div',{class:'row'},btn('openwa','install','Check installation'),btn('openwa','start','Start OpenWA',!wa.installed||wa.reachable||s.memoryMB<1400),btn('openwa','stop','Stop managed OpenWA',!wa.managed),h('a',{href:'http://127.0.0.1:8080/dashboard/',target:'_blank',rel:'noopener noreferrer'},'Open dashboard'))),
    h('div',{class:'card'},h('h3',{},'Postiz'),h('p',{},p.prepared?'Deployment prepared':p.staged?'Official Compose files downloaded':'Deployment files missing'),h('p',{},p.docker?'Docker executable detected':'Docker Desktop not installed'),h('p',{},p.reachable?'Local endpoint responding':'Local endpoint offline'),h('p',{class:'why'},'Local deployment, persistent volumes, platform authorization required. The installer link opens the official Docker page; it does not silently elevate privileges.'),h('div',{class:'row'},h('a',{href:'https://docs.docker.com/desktop/setup/install/windows-install/',target:'_blank',rel:'noopener noreferrer'},'Install Docker Desktop'),btn('postiz','install','Prepare installation',!p.staged),btn('postiz','start','Install / start Postiz',!p.prepared||!p.docker||s.memoryMB<4096||p.reachable),btn('postiz','stop','Stop Postiz',!p.docker||!p.prepared),h('a',{href:'http://127.0.0.1:4007/',target:'_blank',rel:'noopener noreferrer'},'Open Postiz'))));
  }catch(e){status.textContent=e.message;}
 }
 void refresh();return h('div',{},h('h2',{},'Admin · Service Manager'),h('p',{class:'why'},'Manage only the known local installations. No arbitrary shell commands, no displayed API keys, no automatic publishing.'),h('button',{onclick:()=>void refresh()},'Refresh service status'),status,body);
}
'''
p.write_text(s,encoding='utf8')
for name in ['test_acceptance.mjs','test_browser.mjs','test_upgrade.mjs','test_gallery.mjs']:
 p=base/name;s=p.read_text(encoding='utf8');assert "'local-publishers.mjs']" in s;s=s.replace("'local-publishers.mjs']","'local-publishers.mjs','service-admin.mjs']");p.write_text(s,encoding='utf8')
print('Admin service routes and UI installed')
