import test from 'node:test';
import assert from 'node:assert/strict';
import {validateVoice,analyzeReadability,scoreDraft,suggestHooks,repurpose,checkVoice,compareDrafts} from './studio-cloud-intelligence.mjs';
const voice={name:'Demo',tone:'plain',avoid:['synergy'],prefer:['team'],maxSentenceWords:10,maxHashtags:1};
const draft='Our demo team tested a new checklist this week. It took 3 steps. What would you change? Small fixes add up.';

test('voice profiles are validated',()=>{
 assert.deepEqual(validateVoice(voice),voice);
 for(const bad of [null,[],{...voice,extra:1},{...voice,tone:'loud'},{...voice,name:''},{...voice,avoid:['x'.repeat(41)]},{...voice,prefer:Array(31).fill('a')},{...voice,maxSentenceWords:9},{...voice,maxHashtags:31}])
  assert.throws(()=>validateVoice(bad),{status:400});
});
test('readability reports Flesch only for mostly Latin text',()=>{
 const r=analyzeReadability(draft);
 assert.equal(r.sentences,4);assert.equal(r.longSentences,0);assert.equal(typeof r.readingEase,'number');
 assert.equal(analyzeReadability('これはテストです。これもテストです。').readingEase,null);
 assert.equal(analyzeReadability('').readingEase,null);
});
test('score equals the sum of its factors',()=>{
 for(const v of [undefined,voice]){
  const r=scoreDraft({text:draft,platform:'X',format:'text',goal:'engage'},v);
  assert.equal(r.score,r.factors.reduce((n,f)=>n+f.points,0));
  assert.equal(r.factors.reduce((n,f)=>n+f.max,0),100);
  assert.ok(r.factors.every(f=>f.points>=0&&f.points<=f.max&&f.note));
 }
 assert.equal(scoreDraft({text:'  ',platform:'general',format:'text',goal:'inform'}).score,0);
});
test('hooks use only the writer\'s words',()=>{
 const hooks=suggestHooks(draft);
 assert.ok(hooks.length>0&&hooks.length<=4);
 assert.ok(hooks.every(h=>draft.includes(h.text.replace(/…$/,''))&&h.why));
 assert.deepEqual(suggestHooks(''),[]);
});
test('repurpose trims at sentence boundaries and counts code points',()=>{
 const long=('This is a synthetic sentence. ').repeat(20).trim();
 const [x,other]=repurpose(long,['X','Dribbble']);
 assert.ok(x.truncated&&[...x.draft].length<=280&&x.draft.endsWith('.'));
 assert.ok(long.startsWith(x.draft));
 assert.equal(other.limit,null);assert.equal(other.draft,long);
 assert.equal(repurpose('😀'.repeat(280),['X'])[0].truncated,false);
 assert.equal([...repurpose('😀'.repeat(281),['X'])[0].draft].length,280);
});
test('voice check flags rule breaks on whole words only',()=>{
 const status=text=>Object.fromEntries(checkVoice(text,voice).map(c=>[c.label,c.status]));
 assert.equal(status('Pure synergy. #a #b')['Avoided phrases'],'review');
 assert.equal(status('Pure synergy. #a #b').Hashtags,'review');
 assert.equal(status('Synergyx is a made-up word.')['Avoided phrases'],'info');
});
test('duplicate comparison handles short and non-Latin drafts',()=>{
 assert.equal(compareDrafts(draft,draft.toUpperCase()).label,'near-duplicate');
 assert.equal(compareDrafts(draft,'Completely unrelated words about gardening tools').label,'distinct');
 assert.equal(compareDrafts('Hello','hello').similarity,1);
 assert.equal(compareDrafts('','').similarity,0);
 assert.equal(compareDrafts('नमस्ते दुनिया','नमस्ते दुनिया').similarity,1);
});
test('invalid brand voice is a 400 in workspace saves',async()=>{
 const {createStudioCloudApi}=await import('./studio-cloud-api.mjs');
 const api=createStudioCloudApi({url:'https://example.invalid',writeCapability:'mock',publishableKey:'mock',fetcher:async target=>Response.json(new URL(target).pathname==='/auth/v1/user'?{id:'11111111-1111-4111-8111-111111111111'}:[{version:0,payload:{accounts:[],library:[],plans:[],prefs:{},notifications:[]}}])});
 const post=op=>api(new Request('https://example.invalid/api/workspace',{method:'POST',headers:{Authorization:'Bearer a','Content-Type':'application/json'},body:JSON.stringify({version:0,op})}));
 assert.equal((await post({type:'save-voice',voice:{...voice,tone:'loud'}})).status,400);
 const missing=await post({type:'delete-voice',id:'missing'});
 assert.equal(missing.status,409);assert.equal((await missing.json()).error,'Brand voice no longer exists.');
});
