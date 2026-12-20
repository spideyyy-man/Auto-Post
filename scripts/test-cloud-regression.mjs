import test from 'node:test';
import assert from 'node:assert/strict';
import {applyStudioCommand} from './studio-cloud-rules.mjs';
import {createStudioCloudApi} from './studio-cloud-api.mjs';
const fresh=()=>({accounts:[],library:[],plans:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'},notifications:[]});
test('original account rules preserve input and reject duplicates',()=>{
 const original=fresh();const next=applyStudioCommand(original,{type:'account',platform:'LinkedIn',label:'Demo'});
 assert.equal(original.accounts.length,0);assert.equal(next.accounts.length,1);
 assert.throws(()=>applyStudioCommand(next,{type:'account',platform:'LinkedIn',label:'demo'}));
});
test('unauthenticated API never accesses storage',async()=>{
 const api=createStudioCloudApi({url:'https://example.invalid',serviceKey:'mock',publishableKey:'mock',fetcher:()=>{throw Error('Unexpected network')}});
 assert.equal((await api(new Request('https://example.invalid/api/workspace'))).status,401);
});

test('authenticated tenant cannot read or update another tenant via supplied owner',async()=>{
 const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
 const rows=new Map([[a,{version:0,payload:fresh()}],[b,{version:0,payload:{...fresh(),accounts:[{id:'private',label:'Tenant B'}]}}]]);
 const calls=[];
 const api=createStudioCloudApi({url:'https://example.invalid',serviceKey:'mock-server',publishableKey:'mock-public',fetcher:async(target,opts={})=>{
  const u=new URL(target);const method=opts.method||'GET';
  if(u.pathname==='/auth/v1/user')return Response.json({id:opts.headers.Authorization==='Bearer a'?a:b});
  assert.equal(u.pathname,'/rest/v1/cos_studio_state');
  const owner=u.searchParams.get('owner_id')?.slice(3);calls.push({owner,method});
  assert.equal(owner,a);
  if(method==='PATCH'){
   assert.equal(u.searchParams.get('version'),'eq.0');
   const body=JSON.parse(opts.body);assert.equal(body.owner_id,undefined);
   rows.set(owner,{version:body.version,payload:body.payload});
  }
  return Response.json([rows.get(owner)]);
 }});
 const endpoint='https://example.invalid/api/workspace?owner_id='+b;
 const read=await api(new Request(endpoint,{headers:{Authorization:'Bearer a'}}));
 assert.equal(read.status,200);assert.deepEqual((await read.json()).state.accounts,[]);
 const write=await api(new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer a','Content-Type':'application/json'},body:JSON.stringify({owner_id:b,version:0,op:{type:'account',platform:'LinkedIn',label:'Tenant A'}})}));
 assert.equal(write.status,200);assert.equal(rows.get(a).version,1);assert.equal(rows.get(b).version,0);assert.equal(rows.get(b).payload.accounts[0].label,'Tenant B');
 assert.deepEqual(calls.map(c=>c.method),['GET','GET','PATCH']);
});
test('unsupported method does not reach storage',async()=>{
 const api=createStudioCloudApi({url:'https://example.invalid',serviceKey:'mock',publishableKey:'mock',fetcher:async(target)=>{
  assert.equal(new URL(target).pathname,'/auth/v1/user');
  return Response.json({id:'11111111-1111-4111-8111-111111111111'});
 }});
 const res=await api(new Request('https://example.invalid/api/workspace',{method:'DELETE',headers:{Authorization:'Bearer a'}}));
 assert.equal(res.status,405);
});

test('preview router serves shell, protects workspace and rejects unknown paths',async()=>{
 const {createCloudPreview}=await import('./studio-cloud-preview.mjs');
 const preview=createCloudPreview({url:'https://example.invalid',serviceKey:'synthetic-server-secret',publishableKey:'synthetic-public',fetcher:()=>{throw Error('Unexpected network')}});
 const root=await preview(new Request('https://preview.invalid/'));
 assert.equal(root.status,200);
 assert.match(root.headers.get('content-type'),/text\/html/);
 assert.equal(root.headers.get('cache-control'),'no-store');
 assert.match(root.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 const html=await root.text();
 assert.ok(html.includes('synthetic-public'));assert.ok(!html.includes('synthetic-server-secret'));
 assert.equal((await preview(new Request('https://preview.invalid/api/workspace'))).status,401);
 for(const path of ['/unknown','/scripts/studio-cloud-store.mjs','/api/workspace/']){
  assert.equal((await preview(new Request('https://preview.invalid'+path))).status,404);
 }
 assert.equal((await preview(new Request('https://preview.invalid/',{method:'POST'}))).status,404);
});
