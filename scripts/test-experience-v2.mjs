import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const url=new URL('./content-os-experience-v2.html',import.meta.url);
const html=fs.readFileSync(url,'utf8').replace(/\r\n/g,'\n');
const edits=[
 ["'Listmonk','Moltbook','Whop','Skool','MeWe','Tumblr'];","'Listmonk','Moltbook','Whop','Skool','MeWe','Tumblr','LinkedIn Page','Instagram Standalone','TikTok Business'];"],
 ["let step=0, lastPage='', dialogContext=null;","let step=0, lastPage='', lastStage=-1, dialogContext=null;"],
 ["return '<nav class=\"stepper\"","const stageClass=page===lastPage&&lastStage>=0&&lastStage!==step&&!reduceMotion()?(step>lastStage?' stage-forward':' stage-back'):'';lastStage=step;return '<nav class=\"stepper\""],
 ["<section class=\"stage stage-in\">","<section class=\"stage'+stageClass+'\">"],
 ["function filteredPlans(){return state.plans","function filteredPlans(){normalizeScope();return state.plans"],
 ["function matches(t){","function normalizeScope(){const as=activeAccounts();if(filterPlatform!=='all'&&!as.some(a=>a.platform===filterPlatform))filterPlatform='all';if(filterAccount!=='all'&&!as.some(a=>a.id===filterAccount&&(filterPlatform==='all'||a.platform===filterPlatform)))filterAccount='all'}\nfunction matches(t){"],
 ["function analytics(){const as=activeAccounts()","function analytics(){normalizeScope();const as=activeAccounts()"],
 ["(metricSets[filterPlatform]||['Published posts','Reach / views','Interactions','Audience change'])","(metricSets[{'LinkedIn Page':'LinkedIn','Instagram Standalone':'Instagram','TikTok Business':'TikTok'}[filterPlatform]||filterPlatform]||['Published posts','Reach / views','Interactions','Audience change'])"]
];
for(const [old,replacement] of edits){assert(html.includes(replacement),'Missing expected source refinement: '+old)}
assert(html.includes('prefers-reduced-motion:reduce'));
assert(html.includes('aria-current="page"'));
assert(html.includes('aria-current="step"'));
assert(!/\bprompt\(/.test(html));
assert(!/\bfetch\(/.test(html));
const source=html.split('<script>')[1].split('</script>')[0];
new vm.Script(source);
const els=new Map(),listeners={},storage=new Map();
const document={getElementById(id){if(!els.has(id))els.set(id,{innerHTML:'',textContent:'',value:'',hidden:false,open:false,focus(){this.focused=true},select(){},showModal(){this.open=true},close(){this.open=false}});return els.get(id)},addEventListener(k,f){(listeners[k]??=[]).push(f)},querySelectorAll(){return []}};
const ctx=vm.createContext({document,localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},crypto:{randomUUID},setTimeout:()=>0,clearTimeout:()=>{},requestAnimationFrame:f=>f(),console,assert});
vm.runInContext(source,ctx);
const run=s=>vm.runInContext(s,ctx);
run(`
assert.equal(platforms.length,35);
assert.equal(state.accounts.length,0);
assert($('view').innerHTML.includes('Add accounts'));
assert.equal(addEntry('account','Workspace A','LinkedIn'),true);
assert.equal(addEntry('account','Workspace B','YouTube'),true);
assert.equal(addEntry('account','Workspace C','LinkedIn'),true);
assert.equal(addEntry('account','Bad','Unknown provider'),false);
assert.equal(addEntry('reference','Reference one'),true);
assert.equal(addEntry('reference','Reference two'),true);
const [a,b,c]=state.accounts.map(x=>x.id),[r1,r2]=state.library.map(x=>x.id);
goto('Create Post');assert.equal(step,0);assert.equal(advanceStep('next'),false);
draft.targets=[a,b];assert.equal(advanceStep('next'),true);assert.equal(step,1);
assert.equal(advanceStep('next'),false);draft.shared=r1;assert(advanceStep('next'));
assert.equal(step,2);draft.when='now';draft.approval=true;savePlan();
assert.equal(state.plans.length,1);assert.equal(state.plans[0].status,'review');assert.equal(state.plans[0].targets.length,2);assert(state.plans[0].targets.every(t=>t.reference===r1));assert.equal(state.notifications.length,1);
goto('Create Post');assert.equal(step,0);draft.targets=[a,c,b];assert(advanceStep('next'));draft.mode='individual';draft.individual={[a]:r1,[c]:r2,[b]:r2};assert(advanceStep('next'));draft.when='draft';savePlan();
assert.equal(state.plans.length,2);assert.equal(state.plans[1].targets[1].reference,r2);
goto('Create Post');draft.targets=[a];advanceStep('next');draft.shared=r1;advanceStep('next');draft.when='later';draft.time='2000-01-01T00:00';savePlan();assert.equal(state.plans.length,2);
filterPlatform='LinkedIn';filterAccount=c;assert.equal(filteredPlans().length,1);
goto('Analytics');assert($('view').innerHTML.includes('No data yet'));
acct(c).enabled=false;assert.equal(filteredPlans().length,2);assert.equal(filterAccount,'all');
goto('Settings');assert($('view').innerHTML.includes('Browse platforms'));
assert($('view').innerHTML.includes('Live connections are not available yet'));
openEntry('reference','Add reference','Local only','Reference three');assert($('workspace-dialog').open);assert($('entry-name').focused);$('entry-name').value='Reference three';
`);
for(const f of listeners.submit)f({target:{id:'entry-form'},preventDefault(){}});
run(`assert.equal(state.library.length,3);assert(!$('workspace-dialog').open);openSearch();assert($('workspace-dialog').open);assert($('dialog-content').innerHTML.includes('Analytics'))`);
for(const f of listeners.click)f({target:{closest:()=>({disabled:false,dataset:{commandPage:'Analytics'}})}});
run(`assert.equal(page,'Analytics');assert(!$('workspace-dialog').open);goto('Approvals')`);
const saved=JSON.parse(storage.get('content-os-design-experience-v2'));
for(const f of listeners.click)f({target:{closest:()=>({disabled:false,dataset:{act:'approve',id:saved.plans[0].id}})}});
assert.equal(JSON.parse(storage.get('content-os-design-experience-v2')).plans[0].status,'approved');
run(`goto('Calendar');assert($('view').innerHTML.includes('Planned posts'))`);
// Read-only regression: never rewrite the application.
console.log('PASS: 35 platform slots, guided composer validation, shared/custom delivery, account scope, stale filter recovery, accessible dialog actions, command navigation, local notification and approval, calendar and no external requests.');
