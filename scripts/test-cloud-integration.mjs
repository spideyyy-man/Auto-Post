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
 assert.ok(html.includes("'Workflows':workflows}"));assert.ok(html.includes('i===6?'));
});
