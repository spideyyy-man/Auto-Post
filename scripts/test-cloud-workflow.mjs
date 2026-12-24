import test from 'node:test';
import assert from 'node:assert/strict';
import {validateWorkflow,startRun,decideRun,retryRun,cancelRun} from './studio-cloud-workflow.mjs';

const flow=()=>({name:'Review flow',start:'check',nodes:[
 {id:'check',type:'condition',field:'platform',op:'equals',value:'LinkedIn',then:'ok',else:'skip'},
 {id:'ok',type:'approval',label:'Approve draft',then:'msg',else:null},
 {id:'msg',type:'message',channel:'whatsapp',text:'{reference} for {platform}',next:'plan'},
 {id:'plan',type:'draft-plan',next:null},
 {id:'skip',type:'notify',text:'Not for LinkedIn',next:null}
]});
const context=(account={id:'a1',platform:'LinkedIn'},platforms=['LinkedIn'])=>({reference:{id:'r1',label:'Launch',revision:2,format:'text',stage:'ready',platforms,category:'news'},account});
const options={now:()=>1000,id:'run-1'};
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v)}return v};

test('only a WhatsApp message to yourself can be set to send, and schedules are checked',()=>{
 const bad=change=>{const f=flow();change(f);assert.throws(()=>validateWorkflow(f),{code:400})};
 bad(f=>{f.nodes[2].send='919876543210'});
 bad(f=>{f.nodes[2].send='me';f.nodes[2].channel='email'});
 bad(f=>{f.schedule={day:'daily',time:'25:00',reference:'r1'}});
});
test('condition takes both branches',()=>{
 assert.equal(startRun(flow(),context(),options).run.status,'waiting-approval');
 const other=startRun(flow(),context({id:'a2',platform:'X'},['X']),options);
 assert.equal(other.run.status,'completed');
 assert.deepEqual(other.effects,[{type:'notify',text:'Not for LinkedIn'}]);
});
test('approval emits previews and draft plan; rejection ends the run',()=>{
 const waiting=freeze(startRun(freeze(flow()),freeze(context()),options).run);
 const {run,effects}=decideRun(waiting,true,options);
 assert.equal(run.status,'completed');
 assert.deepEqual(effects,[{type:'message-preview',channel:'whatsapp',text:'Launch for LinkedIn'},{type:'draft-plan',account:'a1',reference:'r1',revision:2}]);
 assert.equal(waiting.status,'waiting-approval');
 assert.deepEqual(JSON.parse(JSON.stringify(run)),run);
 const rejected=decideRun(waiting,false,options);
 assert.equal(rejected.run.status,'rejected');assert.deepEqual(rejected.effects,[]);
 assert.throws(()=>decideRun(run,true,options),{code:409});
 assert.throws(()=>decideRun(waiting,'yes',options),{code:400});
});
test('failed run recovers without repeating effects',()=>{
 const failed=freeze(decideRun(startRun(flow(),context(null),options).run,true,options).run);
 assert.equal(failed.status,'failed');assert.equal(failed.at,'plan');
 const {run,effects}=retryRun(failed,context(),options);
 assert.equal(run.status,'completed');
 assert.deepEqual(effects.map(e=>e.type),['draft-plan']);
 assert.deepEqual(run.history.slice(0,failed.history.length),failed.history);
 assert.throws(()=>retryRun(run,context(),options),{code:409});
});
test('retries are limited and cancel is restricted',()=>{
 let run=decideRun(startRun(flow(),context(null),options).run,true,options).run;
 for(let i=0;i<3;i++)run=retryRun(run,context(null),options).run;
 assert.throws(()=>retryRun(run,context(),options),{code:409});
 const cancelled=cancelRun(freeze(run),options);
 assert.equal(cancelled.status,'cancelled');
 assert.throws(()=>cancelRun(cancelled,options),{code:409});
});
test('invalid definitions are rejected',()=>{
 const bad=change=>{const f=flow();change(f);assert.throws(()=>validateWorkflow(f),{code:400})};
 bad(f=>f.nodes[3].next='check');
 bad(f=>f.nodes[3].next='missing');
 bad(f=>f.nodes.push({id:'orphan',type:'draft-plan',next:null}));
 bad(f=>f.nodes[0].extra=true);
 bad(f=>f.nodes[1].id='check');
 bad(f=>f.name=' ');
});
test('retry cannot reuse an approval for edited content',()=>{
 const failed=decideRun(startRun(flow(),context(null),options).run,true,options).run;
 const edited=context();edited.reference.revision=3;
 assert.throws(()=>retryRun(failed,edited,options),{code:409});
});
