// Posting times, repeats, batches, spreadsheets, results, saved text and undo. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {applyStudioCommand,platforms} from './studio-cloud-rules.mjs';
import {validateBackup} from './studio-cloud-backup.mjs';
import {createCloudPreview} from './studio-cloud-preview.mjs';

// The page globals the SEO and ads scripts register themselves with.
const context=vm.createContext({Intl,TextEncoder,URL,pages:[['Analytics'],['Settings']],names:{},routeNames:{},glyphs:{},drawAi(){},render(){},document:{addEventListener(){}}});
const read=name=>fs.readFileSync(new URL(name,import.meta.url),'utf8');
const tools=vm.runInContext(['./studio-cloud-time.js','./studio-cloud-seo.js','./studio-cloud-ads.js','./studio-cloud-tools.js'].map(read).join('\n')+
 ';({nextFreeSlot,laterWall,csvText,parseCsv,importPosts,exportPlans,batches,postedItems,resultsSheet,importResults,averages,bestTimes})',context);
const zone='Asia/Kolkata',now=Date.parse('2027-01-01T00:00Z'),at=Date.parse;
const run=(s,op)=>applyStudioCommand(s,op,{now:()=>now});
const fresh=()=>({accounts:[],library:[],plans:[],prefs:{approval:true,notifications:true,timezone:zone},notifications:[]});
const metadata={format:'text',stage:'ready',platforms:[]};
function seeded(){
 let s=run(fresh(),{type:'account',platform:'LinkedIn',label:'Main'});
 s=run(s,{type:'reference',label:'One',text:'Hello',metadata});
 return s;
}
const target=s=>[{account:s.accounts[0].id,reference:s.library[0].id,revision:s.library[0].revision}];
const plan=(s,time)=>({type:'plan',mode:'shared',targets:target(s),at:time,when:'later',approval:true});
const restores=s=>assert.deepEqual(validateBackup({version:1,payload:structuredClone(s)}),s);

test('a batch saves every change or none, and can plan content it just added',()=>{
 const s=seeded();
 const done=run(s,{type:'batch',ops:[{type:'reference',label:'Two',text:'x',metadata},{type:'plan',mode:'shared',targets:[{account:s.accounts[0].id,reference:'$last',revision:1}],at:null,when:'draft',approval:true}]});
 assert.equal(done.plans[0].targets[0].reference,done.library[1].id);
 assert.throws(()=>run(s,{type:'batch',ops:[{type:'reference',label:'Two',metadata},{type:'approve',id:'missing'}]}));
 assert.equal(s.library.length,1);
 for(const ops of [[],[{type:'batch',ops:[]}],Array(101).fill({type:'read-notifications'})])assert.throws(()=>run(s,{type:'batch',ops}));
});
test('posting times give the next slot that no plan uses, in the chosen zone',()=>{
 let s=seeded();const account=s.accounts[0].id;
 assert.equal(tools.nextFreeSlot(s,account,now,zone),null);
 s=run(s,{type:'save-slot',slot:{account,day:1,time:'09:00'}});
 assert.throws(()=>run(s,{type:'save-slot',slot:{account,day:1,time:'09:00'}}));
 assert.throws(()=>run(s,{type:'save-slot',slot:{account,day:7,time:'09:00'}}));
 assert.throws(()=>run(s,{type:'save-slot',slot:{account,day:1,time:'24:00'}}));
 const first=tools.nextFreeSlot(s,account,now,zone);
 assert.equal(first,at('2027-01-04T09:00+05:30'));
 assert.equal(tools.nextFreeSlot(run(s,plan(s,first)),account,now,zone),at('2027-01-11T09:00+05:30'));
 restores(s);
 assert.deepEqual(run(s,{type:'delete-account',id:account}).slots,[]);
});
test('repeats keep the clock time and stay inside short months',()=>{
 assert.equal(tools.laterWall('2027-01-31T09:30','month',1),'2027-02-28T09:30');
 assert.equal(tools.laterWall('2027-01-31T09:30','month',2),'2027-03-31T09:30');
 assert.equal(tools.laterWall('2027-12-28T09:30','week',1),'2028-01-04T09:30');
});
test('CSV rows are checked one by one and become drafts or plans that respect approval',()=>{
 const s=seeded();
 const file=tools.csvText([['name','text','link','platform','account','date','time'],['Good','=SUM(1)\nsecond','','linkedin','main','2027-02-01','9:30'],['','','','','','',''],['Bad','t','http://x','Nope','Main','2027-02-30','10:00'],['Past','t','','','Main','2020-01-01','10:00'],['Clash','t','','','Main','2027-02-01','09:30'],['No account','t','','','','','']]);
 const options={mode:'plan',zone,now,platforms},rows=tools.importPosts(file,s,options).rows;
 assert.deepEqual(Array.from(rows,r=>r.errors.length>0),[false,true,true,true,false]);
 assert.match(rows[1].errors.join(),/https.*Unknown platform.*date/);
 const saved=run(s,{type:'batch',ops:rows.flatMap(r=>r.ops)});
 assert.equal(saved.library[1].text,'=SUM(1)\nsecond');
 assert.equal(saved.plans[0].status,'review');
 assert.equal(saved.plans[0].at,at('2027-02-01T09:30+05:30'));
 assert.equal(saved.library[2].label,'No account');
 const drafts=tools.importPosts(file,s,{...options,mode:'draft'}).rows.flatMap(r=>r.ops);
 assert.ok(drafts.every(o=>o.type==='reference'&&o.metadata.stage==='draft'));
 assert.ok(tools.importPosts('a,b\n1,2',s,options).error);
 const exported=tools.exportPlans(saved,zone);
 assert.match(exported,/"'=SUM\(1\)/);
 assert.match(exported,/"2027-02-01","09:30","","review"/);
 assert.equal(tools.importPosts(exported,s,options).rows[0].ops[0].text,'=SUM(1)\nsecond');
});
test('large imports are split into requests without separating a post from its plan',()=>{
 const groups=Array.from({length:40},()=>[{type:'reference',text:'x'.repeat(5000)},{type:'plan'}]);
 const out=tools.batches(groups);
 assert.ok(out.length>1&&out.every(ops=>ops.length%2===0&&JSON.stringify(ops).length<50000));
 assert.equal(out.flat().length,80);
});
test('results are typed or imported for posted items only, and best times need enough posts',()=>{
 let s=seeded();s.prefs.approval=false;
 s=run(s,{...plan(s,at('2027-01-04T09:00+05:30')),approval:false});
 const id=s.plans[0].id,account=s.accounts[0].id;
 assert.throws(()=>run(s,{type:'results',id,account,results:{likes:1}}));
 s=run(s,{type:'posted',id,account,url:'https://example.invalid/1'});
 assert.throws(()=>run(s,{type:'results',id,account,results:{likes:-1}}));
 const sheet=tools.parseCsv(tools.resultsSheet(s,zone));sheet[1][6]='1,200';sheet[1][7]='5';
 const got=tools.importResults(tools.csvText(sheet),s);
 assert.equal(got.errors.length,0);
 s=run(s,got.ops[0]);
 assert.deepEqual(s.plans[0].targets[0].posted.results,{reach:1200,likes:5});
 assert.equal(tools.importResults('link,clicks\nhttps://example.invalid/1,3',s).ops[0].id,id);
 assert.equal(tools.importResults('key,likes\nnope,3',s).errors.length,1);
 restores(s);
 const item=(day,likes)=>({account,when:at('2027-01-'+day+'T09:00+05:30'),results:{likes}});
 const of=()=>'LinkedIn';
 assert.equal(tools.bestTimes([item('04',1),item('11',1),item('18',1),item('05',9),item('12',9)],of,zone).length,0);
 const best=tools.bestTimes([item('04',1),item('11',1),item('18',1),item('05',9),item('12',9),item('19',9)],of,zone);
 assert.equal(JSON.stringify(best[0].rows[0]),JSON.stringify({day:2,hour:9,n:3,average:9}));
 assert.equal(tools.averages([item('04',2),{results:{}}],()=>'all')[0].likes,2);
});
test('saved text, first comments, duplicates and undo',()=>{
 let s=seeded();
 s=run(s,{type:'save-snippet',snippet:{kind:'hashtags',label:'Launch',text:'#a #b'}});
 assert.throws(()=>run(s,{type:'save-snippet',snippet:{kind:'other',label:'x',text:'y'}}));
 s=run(s,{type:'update-reference',id:s.library[0].id,revision:1,label:'One',metadata,comment:'Link in bio'});
 s=run(s,{type:'duplicate-reference',id:s.library[0].id});
 assert.equal(s.library[1].label,'One (copy)');assert.equal(s.library[1].comment,'Link in bio');assert.equal(s.library[1].history,undefined);
 s=run(s,plan(s,at('2027-01-04T09:00+05:30')));
 s=run(s,{type:'cancel',id:s.plans[0].id});
 const gone=run(s,{type:'delete-reference',id:s.library[0].id});
 assert.equal(gone.plans.length,0);
 restores(gone);restores(s);
 const back=run(gone,{type:'undo-delete'});
 assert.equal(back.library.length,2);assert.deepEqual(back.plans,s.plans);
 assert.throws(()=>run(back,{type:'undo-delete'}));
 const deleted=run(s,{type:'delete-plan',id:s.plans[0].id});
 assert.deepEqual(run(deleted,{type:'undo-delete'}).plans,s.plans);
});
test('old data without the new fields still loads and backs up',()=>{
 const s=seeded();
 for(const key of ['slots','snippets','trash'])assert.equal(s[key],undefined);
 restores(s);
});
test('the served page is one script that parses',async()=>{
 const preview=createCloudPreview({url:'https://synthetic.invalid',writeCapability:'x',publishableKey:'x',fetcher:async()=>new Response('{}')});
 const html=await (await preview(new Request('http://127.0.0.1/'))).text();
 new vm.Script(html.slice(html.indexOf('<script>')+8,html.lastIndexOf('</script>')));
});
