import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const url=new URL('./content-os-workspace-preview.html',import.meta.url);
let html=fs.readFileSync(url,'utf8');
const replacements=[
 ["mode:d.mode,targets,at,approval:d.approval,status:", "mode:d.mode,targets,at,when:d.when,approval:d.approval,status:"],
 ["p.at&&p.at<Date.now()&&p.at!==p.created", "p.when==='later'&&p.at&&p.at<Date.now()"],
 ["function filters(){const as=activeAccounts(),ps=[...new Set(as.map(a=>a.platform))];", "function filters(){const as=activeAccounts(),ps=[...new Set(as.map(a=>a.platform))];if(filterPlatform!=='all'&&!ps.includes(filterPlatform))filterPlatform='all';if(filterAccount!=='all'&&!as.some(a=>a.id===filterAccount&&(filterPlatform==='all'||a.platform===filterPlatform)))filterAccount='all';"],
];
let changed=false;
for(const [a,b] of replacements){
 if(html.includes(b))continue;
 assert.equal(html.split(a).length,2,'unexpected source anchor: '+a);
 html=html.replace(a,b);changed=true;
}
const source=html.split('<script>')[1].split('</script>')[0];
new vm.Script(source);
const elems=new Map(),listeners={},storage=new Map();
const document={getElementById(id){if(!elems.has(id))elems.set(id,{textContent:'',innerHTML:'',hidden:false});return elems.get(id)},addEventListener(k,f){listeners[k]=f}};
const ctx=vm.createContext({document,localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},crypto:{randomUUID},setTimeout:()=>0,clearTimeout:()=>{},console,assert});
vm.runInContext(source,ctx);
vm.runInContext(`
assert.equal(state.accounts.length,0);
state.accounts=[{id:'li-a',platform:'LinkedIn',label:'Preview A',enabled:true},{id:'li-b',platform:'LinkedIn',label:'Preview B',enabled:true},{id:'yt-a',platform:'YouTube',label:'Preview C',enabled:true}];
state.library=[{id:'ref1',label:'Reference 1',type:'Placeholder'},{id:'ref2',label:'Reference 2',type:'Placeholder'}];
goto('Create Post');draft.targets=['li-a','yt-a'];draft.shared='ref1';draft.when='now';draft.approval=true;savePlan();
assert.equal(state.plans.length,1);assert.equal(state.plans[0].status,'review');assert.equal(state.plans[0].targets.length,2);assert.equal(state.plans[0].targets[0].reference,state.plans[0].targets[1].reference);assert.equal(state.notifications.length,1);
goto('Create Post');draft.targets=['li-a','li-b','yt-a'];draft.mode='individual';draft.individual={'li-a':'ref1','li-b':'ref2','yt-a':'ref2'};draft.when='draft';savePlan();assert.equal(state.plans.length,2);assert.equal(state.plans[1].targets[1].reference,'ref2');
goto('Create Post');draft.targets=['li-a'];draft.when='later';draft.shared='ref1';draft.time='2000-01-01T00:00';savePlan();assert.equal(state.plans.length,2);
filterPlatform='LinkedIn';filterAccount='li-b';assert.equal(filteredPlans().length,1);assert.equal(filteredPlans()[0].targets.length,1);
goto('Analytics');assert($('view').innerHTML.includes('No connected data'));assert($('view').innerHTML.includes('Impressions'));
goto('Settings');assert($('view').innerHTML.includes('Connect account · backend required'));
goto('Calendar');assert($('view').innerHTML.includes('Scheduled delivery details'));
assert.equal(state.plans[0].when,'now');
`,ctx);
const saved=JSON.parse(storage.get('content-os-design-preview-v1'));
assert.equal(saved.plans.length,2);assert.equal(saved.accounts.length,3);
const p=saved.plans[0];
listeners.click({target:{closest:()=>({dataset:{act:'approve',id:p.id},disabled:false})}});
assert.equal(JSON.parse(storage.get('content-os-design-preview-v1')).plans[0].status,'approved');
if(changed)fs.writeFileSync(url,html);
console.log('PASS: syntax, empty initial workspace, shared and customized multi-account composition, draft, expired schedule rejection, account filters, analytics empty states, local review notification and approval. No browser or network used.');