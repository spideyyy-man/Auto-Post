// AI connection with fake providers: no network, no real keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createStudioAi,aiProviders,buildPrompt} from './studio-cloud-ai.mjs';

function setup(reply){
 let saved=null;const calls=[];
 const handle=createStudioAi({url:'https://synthetic.invalid',publishableKey:'synthetic',
  fetcher:async()=>Response.json({id:'u'}),
  aiStore:{read:()=>saved,write:v=>saved=v},
  aiFetcher:async(url,options)=>{calls.push({url,options,body:JSON.parse(options.body)});return reply(url)}});
 const call=async body=>{
  const r=await handle(new Request('http://127.0.0.1/api/ai',{method:body?'POST':'GET',headers:{authorization:'Bearer t',...(body&&{'content-type':'application/json'})},body:body&&JSON.stringify(body)}));
  return {status:r.status,data:await r.json()};
 };
 return {call,calls,saved:()=>saved};
}
const claude=()=>Response.json({content:[{type:'thinking',thinking:''},{type:'text',text:'Hello'}]});
const openai=()=>Response.json({choices:[{message:{content:'Hello'}}]});

test('each provider gets its own address and headers, and the key never comes back',async()=>{
 for(const [id,p] of Object.entries(aiProviders)){
  const {call,calls}=setup(id==='anthropic'?claude:openai);
  const connected=await call({action:'connect',provider:id,key:'secret-key-123'});
  assert.equal(connected.status,200);assert.equal(calls.length,0,'saving makes no call');
  assert.ok(!JSON.stringify([connected.data,(await call()).data]).includes('secret-key-123'));
  assert.deepEqual((await call({action:'brief',text:'Launch',platform:'X'})).data,{text:'Hello'});
  const [{url,options,body}]=calls;
  assert.equal(url,p.url);assert.equal(body.model,p.model);assert.equal(options.redirect,'error');
  assert.equal(options.headers['x-api-key'],id==='anthropic'?'secret-key-123':undefined);
  assert.equal(options.headers.Authorization,id==='anthropic'||p.keyless?undefined:'Bearer secret-key-123');
 }
});
test('a saved key is not sent to another provider, and provider errors do not echo it',async()=>{
 const {call,saved}=setup(()=>new Response('bad key secret-key-123',{status:401}));
 await call({action:'connect',provider:'anthropic',key:'secret-key-123'});
 assert.equal((await call({action:'connect',provider:'groq'})).status,400);
 assert.equal(saved().provider,'anthropic');
 const failed=await call({action:'hooks',text:'x'});
 assert.equal(failed.status,502);assert.ok(!failed.data.error.includes('secret'));
 await call({action:'disconnect'});assert.equal(saved(),null);
 assert.equal((await call({action:'hooks',text:'x'})).status,409);
});
test('input is validated and the voice and limit reach the prompt',()=>{
 const {system}=buildPrompt({action:'rewrite',text:'x',platform:'X',voice:{name:'H',tone:'bold',avoid:['synergy'],prefer:[],maxSentenceWords:20,maxHashtags:2}});
 assert.match(system,/280 characters/);assert.match(system,/synergy/);
 assert.throws(()=>buildPrompt({action:'other',text:'x'}));
 assert.throws(()=>buildPrompt({action:'brief',text:' '}));
});
test('without a key store the AI is off',async()=>{
 const handle=createStudioAi({url:'https://synthetic.invalid',publishableKey:'s',fetcher:async()=>Response.json({id:'u'})});
 const get=await handle(new Request('http://127.0.0.1/api/ai',{headers:{authorization:'Bearer t'}}));
 assert.deepEqual(await get.json(),{available:false});
 assert.equal((await handle(new Request('http://127.0.0.1/api/ai'))).status,401);
});
