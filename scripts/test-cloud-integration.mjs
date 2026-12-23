import test from 'node:test';
import assert from 'node:assert/strict';
import {applyStudioCommand} from './studio-cloud-rules.mjs';
import {analyzeDraftRules,validateAnalysisInput,draftInsights} from './studio-cloud-analysis.mjs';
import {createCloudPreview} from './studio-cloud-preview.mjs';
const fresh=()=>({accounts:[],library:[],plans:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'},notifications:[]});
const run=(s,...ops)=>ops.reduce((state,op)=>applyStudioCommand(state,op),s);
const definition={name:'Review',start:'s1',nodes:[
 {id:'s1',type:'approval',label:'Check',then:'s2',else:null},
 {id:'s2',type:'message',channel:'whatsapp',text:'{reference} ok',next:'s3'},
 {id:'s3',type:'draft-plan',next:null}
]};
const metadata={format:'text',stage:'ready',platforms:['LinkedIn'],category:'Launch'};
function seeded(){
 const s=run(fresh(),{type:'account',platform:'LinkedIn',label:'Demo'},{type:'reference',label:'Ref',metadata},{type:'save-workflow',definition});
 return {s,account:s.accounts[0].id,reference:s.library[0].id,workflow:s.workflows[0].id};
}
test('approved workflow creates one draft plan and only previews the message',()=>{
 const {s,account,reference,workflow}=seeded();
 const waiting=run(s,{type:'run-workflow',workflow,reference,account});
 assert.equal(waiting.runs[0].status,'waiting-approval');assert.equal(waiting.plans.length,0);
 const done=run(waiting,{type:'decide-run',id:waiting.runs[0].id,approved:true});
 assert.equal(done.runs[0].status,'completed');
 assert.deepEqual(done.runs[0].previews,[{channel:'whatsapp',text:'Ref ok'}]);
 assert.deepEqual(done.plans.map(p=>p.status),['draft']);
 assert.throws(()=>run(done,{type:'decide-run',id:done.runs[0].id,approved:true}),e=>e.code===409);
});
test('content edited during a run cannot be approved, and can be restored',()=>{
 const {s,account,reference,workflow}=seeded();
 const edited=run(s,{type:'run-workflow',workflow,reference,account},{type:'update-reference',id:reference,revision:1,label:'Changed',metadata});
 assert.throws(()=>run(edited,{type:'decide-run',id:edited.runs[0].id,approved:true}),e=>e.code===409);
 const restored=run(edited,{type:'restore-reference',id:reference,revision:2,restore:1});
 assert.equal(restored.library[0].label,'Ref');assert.equal(restored.library[0].revision,3);
});
test('voices and templates are validated, updated and removed',()=>{
 const voice={name:'House',tone:'plain',avoid:['synergy'],prefer:[],maxSentenceWords:20,maxHashtags:3};
 const s=run(fresh(),{type:'save-voice',voice},{type:'save-template',label:'Launch post',metadata});
 assert.equal(run(s,{type:'save-voice',id:s.voices[0].id,voice:{...voice,name:'New'}}).voices[0].name,'New');
 assert.equal(run(s,{type:'delete-template',id:s.templates[0].id}).templates.length,0);
 assert.throws(()=>run(s,{type:'save-voice',voice:{...voice,tone:'loud'}}));
 assert.throws(()=>run(s,{type:'delete-voice',id:'missing'}),e=>e.code===409);
});
test('analysis accepts voice, comparison and adaptations',()=>{
 const input=validateAnalysisInput({text:'We launch today. Read the notes.',platform:'LinkedIn',format:'text',goal:'announce',useAi:false,compare:'We launch today. Read the notes.',repurposeTo:['X']});
 const extra=draftInsights(input);
 assert.equal(extra.duplicate.label,'near-duplicate');assert.equal(extra.variants[0].platform,'X');
 assert.ok(extra.score.score>=0&&extra.score.score<=100);assert.ok(analyzeDraftRules(input).checks.length);
});
test('preview shell includes the workflows page',async()=>{
 const preview=createCloudPreview({url:'https://example.invalid',writeCapability:'mock',publishableKey:'mock'});
 const html=await (await preview(new Request('https://preview.invalid/'))).text();
 assert.ok(html.includes("'Workflows':workflows,"));assert.ok(html.includes("n==='Approvals'?"));
});
const later=()=>Date.now()+3600000;
function twoAccounts(){
 const s=run(fresh(),{type:'account',platform:'LinkedIn',label:'One'},{type:'account',platform:'LinkedIn',label:'Two'},{type:'reference',label:'Ref',metadata});
 const r=s.library[0];
 return {s,r,targets:s.accounts.map(a=>({account:a.id,reference:r.id,revision:r.revision}))};
}
test('accounts can be renamed and grouped',()=>{
 const {s}=twoAccounts(),id=s.accounts[0].id;
 assert.throws(()=>run(s,{type:'rename-account',id,label:'two'}),{code:409});
 assert.equal(run(s,{type:'rename-account',id,label:'ONE'}).accounts[0].label,'ONE');
 const grouped=run(s,{type:'group-account',id,group:' Brand '});
 assert.equal(grouped.accounts[0].group,'Brand');
 assert.equal('group' in run(grouped,{type:'group-account',id,group:''}).accounts[0],false);
 assert.throws(()=>run(s,{type:'group-account',id,group:'x'.repeat(41)}),{code:400});
});
test('per-target times are validated, clash per account and can be edited',()=>{
 const {s,targets}=twoAccounts(),at=later(),own=at+3600000;
 const op={type:'plan',mode:'shared',when:'later',approval:true,at,targets:[targets[0],{...targets[1],at:own}]};
 const planned=run(s,op),plan=planned.plans[0];
 assert.equal(plan.targets[1].at,own);
 assert.throws(()=>run(s,{...op,targets:[{...targets[0],at:1}]}),{code:400});
 assert.throws(()=>run(planned,{...op,at:own,targets:[targets[1]]}),{code:409});
 assert.equal(run(planned,{...op,at:own,targets:[targets[0]]}).plans.length,2);
 assert.throws(()=>applyStudioCommand(planned,{type:'approve',id:plan.id},{now:()=>own}),{code:409});
 const approved=run(planned,{type:'approve',id:plan.id});
 const updated=run(approved,{...op,type:'update-plan',id:plan.id}).plans[0];
 assert.deepEqual([updated.id,updated.created,updated.status],[plan.id,plan.created,'review']);
});
test('deletes are refused while a live plan uses the item',()=>{
 const {s,r,targets}=twoAccounts();
 const planned=run(s,{type:'plan',mode:'shared',when:'now',approval:true,targets:[targets[0]]},{type:'plan',mode:'shared',when:'draft',approval:true,targets});
 const [live,draft]=planned.plans;
 assert.throws(()=>run(planned,{type:'delete-account',id:targets[0].account}),{code:409});
 assert.throws(()=>run(planned,{type:'delete-reference',id:r.id}),{code:409});
 assert.throws(()=>run(planned,{type:'delete-plan',id:live.id}),{code:409});
 assert.equal(run(planned,{type:'delete-plan',id:draft.id}).plans.length,1);
 assert.equal(run(planned,{type:'delete-account',id:targets[1].account}).plans[1].targets.length,1);
 assert.equal(run(planned,{type:'cancel',id:live.id},{type:'delete-reference',id:r.id}).plans.length,0);
});
test('the oldest cancelled plan makes room at the cap',()=>{
 const {s,targets}=twoAccounts();
 s.plans=Array.from({length:500},(_,i)=>({id:'p'+i,mode:'shared',targets:[targets[0]],at:null,when:'draft',approval:true,status:i===3||i===7?'cancelled':'draft',created:i}));
 const next=run(s,{type:'plan',mode:'shared',when:'draft',approval:true,targets});
 assert.equal(next.plans.length,500);
 assert.ok(!next.plans.some(p=>p.id==='p3'));assert.ok(next.plans.some(p=>p.id==='p7'));
});
