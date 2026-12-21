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
 const api=createStudioCloudApi({url:'https://example.invalid',writeCapability:'mock',publishableKey:'mock',fetcher:()=>{throw Error('Unexpected network')}});
 assert.equal((await api(new Request('https://example.invalid/api/workspace'))).status,401);
});

test('authenticated tenant cannot read or update another tenant via supplied owner',async()=>{
 const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
 const rows=new Map([[a,{version:0,payload:fresh()}],[b,{version:0,payload:{...fresh(),accounts:[{id:'private',label:'Tenant B'}]}}]]);
 const calls=[];
 const api=createStudioCloudApi({url:'https://example.invalid',writeCapability:'mock-server',publishableKey:'mock-public',fetcher:async(target,opts={})=>{
  const u=new URL(target);const method=opts.method||'GET';
   if(u.pathname==='/auth/v1/user')return Response.json({id:opts.headers.Authorization==='Bearer a'?a:b});
  assert.equal(opts.headers.Authorization,'Bearer a');
  assert.equal(opts.headers.apikey,'mock-public');
  if(u.pathname==='/rest/v1/rpc/cos_preview_write'){
   assert.equal(method,'POST');
   assert.equal(opts.headers['x-cos-preview-proof'],'mock-server');
   const body=JSON.parse(opts.body);assert.deepEqual(Object.keys(body).sort(),['p_payload','p_version']);
   calls.push({owner:a,method});
   if(body.p_version!==rows.get(a).version)return Response.json(null);
   rows.set(a,{version:body.p_version+1,payload:body.p_payload});
   return Response.json(rows.get(a));
  }
  assert.equal(u.pathname,'/rest/v1/cos_studio_state');
  const owner=u.searchParams.get('owner_id')?.slice(3);calls.push({owner,method});
  assert.equal(owner,a);
  assert.equal(opts.headers['x-cos-preview-proof'],undefined);
  return Response.json([rows.get(owner)]);
 }});
 const endpoint='https://example.invalid/api/workspace?owner_id='+b;
 const read=await api(new Request(endpoint,{headers:{Authorization:'Bearer a'}}));
 assert.equal(read.status,200);assert.deepEqual((await read.json()).state.accounts,[]);
 const write=await api(new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer a','Content-Type':'application/json'},body:JSON.stringify({owner_id:b,version:0,op:{type:'account',platform:'LinkedIn',label:'Tenant A'}})}));
 assert.equal(write.status,200);assert.equal(rows.get(a).version,1);assert.equal(rows.get(b).version,0);assert.equal(rows.get(b).payload.accounts[0].label,'Tenant B');
 assert.deepEqual(calls.map(c=>c.method),['GET','GET','POST']);
});
test('unsupported method does not reach storage',async()=>{
 const api=createStudioCloudApi({url:'https://example.invalid',writeCapability:'mock',publishableKey:'mock',fetcher:async(target)=>{
  assert.equal(new URL(target).pathname,'/auth/v1/user');
  return Response.json({id:'11111111-1111-4111-8111-111111111111'});
 }});
 const res=await api(new Request('https://example.invalid/api/workspace',{method:'DELETE',headers:{Authorization:'Bearer a'}}));
 assert.equal(res.status,405);
});

test('preview router serves shell, protects workspace and rejects unknown paths',async()=>{
 const {createCloudPreview}=await import('./studio-cloud-preview.mjs');
 const preview=createCloudPreview({url:'https://example.invalid',writeCapability:'synthetic-server-secret',publishableKey:'synthetic-public',fetcher:()=>{throw Error('Unexpected network')}});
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

test('RPC initialization uses user identity and server proof, not caller owner',async()=>{
 const id='11111111-1111-4111-8111-111111111111';
 const api=createStudioCloudApi({url:'https://example.invalid',writeCapability:'proof',publishableKey:'public',fetcher:async(target,opts)=>{
  const path=new URL(target).pathname;
  assert.equal(opts.headers.Authorization,'Bearer valid');
  if(path==='/auth/v1/user')return Response.json({id});
  if(path==='/rest/v1/cos_studio_state')return Response.json([]);
  assert.equal(path,'/rest/v1/rpc/cos_preview_write');
  assert.equal(opts.headers['x-cos-preview-proof'],'proof');
  assert.deepEqual(JSON.parse(opts.body),{p_version:null,p_payload:null});
  return Response.json({version:0,payload:fresh()});
 }});
 const res=await api(new Request('https://example.invalid/api/workspace',{headers:{Authorization:'Bearer valid'}}));
 assert.equal(res.status,200);assert.equal((await res.json()).version,0);
});
test('invalid command never invokes write RPC',async()=>{
 const id='11111111-1111-4111-8111-111111111111';
 const api=createStudioCloudApi({url:'https://example.invalid',writeCapability:'proof',publishableKey:'public',fetcher:async(target)=>{
  const path=new URL(target).pathname;
  if(path==='/auth/v1/user')return Response.json({id});
  assert.equal(path,'/rest/v1/cos_studio_state');
  return Response.json([{version:0,payload:fresh()}]);
 }});
 const res=await api(new Request('https://example.invalid/api/workspace',{method:'POST',headers:{Authorization:'Bearer valid','Content-Type':'application/json'},body:JSON.stringify({version:0,op:{type:'publish'}})}));
 assert.equal(res.status,400);
});

test('write RPC returning null becomes a version conflict',async()=>{
 const id='11111111-1111-4111-8111-111111111111';
 const api=createStudioCloudApi({url:'https://example.invalid',writeCapability:'proof',publishableKey:'public',fetcher:async(target,opts)=>{
  const path=new URL(target).pathname;
  if(path==='/auth/v1/user')return Response.json({id});
  if(path==='/rest/v1/cos_studio_state')return Response.json([{version:0,payload:fresh()}]);
  assert.equal(path,'/rest/v1/rpc/cos_preview_write');
  assert.equal(JSON.parse(opts.body).p_version,0);
  return Response.json(null);
 }});
 const res=await api(new Request('https://example.invalid/api/workspace',{method:'POST',headers:{Authorization:'Bearer valid','Content-Type':'application/json'},body:JSON.stringify({version:0,op:{type:'account',platform:'LinkedIn',label:'Demo'}})}));
 assert.equal(res.status,409);
});

test('Vercel publishes only the dedicated static output directory',async()=>{
 const {readFile,readdir}=await import('node:fs/promises');
 const config=JSON.parse(await readFile(new URL('../vercel.json',import.meta.url),'utf8'));
 assert.equal(config.outputDirectory,'cloud-preview-static');
 const files=await readdir(new URL('../cloud-preview-static/',import.meta.url));
 assert.deepEqual(files.sort(),['robots.txt']);
 assert.match(await readFile(new URL('../cloud-preview-static/robots.txt',import.meta.url),'utf8'),/Disallow: \/\s*$/);
});

test('cloud planning lifecycle persists across API instances without publishing',async()=>{
 const id='11111111-1111-4111-8111-111111111111';
 let row=null,writes=0;
 const config={url:'https://example.invalid',writeCapability:'mock-proof',publishableKey:'mock-public',fetcher:async(target,opts={})=>{
  const u=new URL(target),method=opts.method||'GET';
  assert.equal(opts.headers.Authorization,'Bearer synthetic');
  assert.equal(opts.headers.apikey,'mock-public');
  if(u.pathname==='/auth/v1/user')return Response.json({id});
  if(u.pathname==='/rest/v1/cos_studio_state'){
   assert.equal(method,'GET');assert.equal(u.searchParams.get('owner_id'),'eq.'+id);
   return Response.json(row?[structuredClone(row)]:[]);
  }
  assert.equal(u.pathname,'/rest/v1/rpc/cos_preview_write');
  assert.equal(method,'POST');
  assert.equal(opts.headers['x-cos-preview-proof'],'mock-proof');
  const body=JSON.parse(opts.body);
  assert.deepEqual(Object.keys(body).sort(),['p_payload','p_version']);
  if(body.p_version===null){
   assert.equal(body.p_payload,null);
   row??={version:0,payload:fresh()};
  }else{
   if(body.p_version!==row.version)return Response.json(null);
   row={version:row.version+1,payload:structuredClone(body.p_payload)};
   writes++;
  }
  return Response.json(structuredClone(row));
 }};
 let api=createStudioCloudApi(config),current;
 const endpoint='https://example.invalid/api/workspace',headers={Authorization:'Bearer synthetic'};
 async function read(){
  const r=await api(new Request(endpoint,{headers}));assert.equal(r.status,200);
  const data=await r.json();assert.equal(data.publishing,false);assert.equal(data.connectionsLive,false);
  assert.equal(data.galleryAvailable,false);return data;
 }
 async function command(op,status=200,version=current.version){
  const previous=structuredClone(row),previousWrites=writes;
  const res=await api(new Request(endpoint,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({version,op})}));
  const data=await res.json();assert.equal(res.status,status,JSON.stringify(data));
  if(status===200){
   assert.equal(data.version,version+1);assert.equal(data.publishing,false);assert.equal(data.connectionsLive,false);current=data;
  }else{
   assert.deepEqual(row,previous);assert.equal(writes,previousWrites);
  }
  return data;
 }
 current=await read();assert.equal(current.version,0);
 await command({type:'account',platform:'LinkedIn',label:'Synthetic A'});
 await command({type:'account',platform:'YouTube',label:'Synthetic B'});
 await command({type:'reference',label:'Synthetic reference'});
 const [a,b]=current.state.accounts,ref=current.state.library[0];
 assert.equal(a.connected,false);assert.equal(b.connected,false);
 const at=Date.now()+3600000;
 const op={type:'plan',mode:'shared',when:'later',approval:true,at,targets:[a,b].map(x=>({account:x.id,reference:ref.id,revision:ref.revision}))};
 await command({...op,at:Date.now()-60000},400);
 await command(op,409,current.version-1);
 await command({...op,targets:[op.targets[0],op.targets[0]]},400);
 await command(op);
 const plan=current.state.plans[0];assert.equal(plan.status,'review');assert.equal(plan.at,at);assert.equal(plan.targets.length,2);
 assert.equal(current.state.notifications.length,1);
 await command(op,409);
 await command({type:'approve',id:plan.id});
 assert.equal(current.state.plans[0].status,'approved');
 await command({type:'approve',id:plan.id},409);
 await command({type:'plan',mode:'individual',when:'draft',approval:true,targets:[op.targets[0]]});
 assert.equal(current.state.plans[1].status,'draft');
 await command({type:'plan',mode:'shared',when:'later',approval:true,at:at+3600000,targets:[op.targets[0]]});
 const second=current.state.plans[2];assert.equal(second.status,'review');
 await command({type:'changes',id:second.id});assert.equal(current.state.plans[2].status,'changes');
 await command({type:'enable',id:a.id,value:false});
 assert.equal(current.state.plans[0].stale,true);
 await command({type:'plan',mode:'shared',when:'now',approval:true,targets:[op.targets[0]]},409);
 await command({type:'cancel',id:plan.id});assert.equal(current.state.plans[0].status,'cancelled');
 await command({type:'read-notifications'});assert.ok(current.state.notifications.every(n=>n.read));
 const saved=structuredClone(current);
 api=createStudioCloudApi(config);
 assert.deepEqual(await read(),saved);
 assert.equal(row.version,writes);
});
