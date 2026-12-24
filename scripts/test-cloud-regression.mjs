import test from 'node:test';
import assert from 'node:assert/strict';
import {applyStudioCommand,isPlanStale,buildPlanningInsights,platformGuidance,formatGuidanceFor} from './studio-cloud-rules.mjs';
import {createStudioCloudApi} from './studio-cloud-api.mjs';
import {createStudioAnalysisApi,createGatewayAnalysisProvider,validateAnalysisInput,analyzeDraftRules,validateAiFeedback} from './studio-cloud-analysis.mjs';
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
 const rows=new Map([[a,{version:0,payload:fresh()}],[b,{version:0,payload:{...fresh(),accounts:[{id:'private',label:'Tenant B'}],library:[{id:'private-reference',label:'Private reference',revision:1,type:'Placeholder'}]}}]]);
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
 assert.equal(read.status,200);const readData=await read.json();assert.deepEqual(readData.state.accounts,[]);assert.deepEqual(readData.planningInsights.accounts,[]);assert.deepEqual(readData.platformGuidance,platformGuidance);assert.deepEqual(readData.analysis,{providerConfigured:false,maxCharacters:4000});
 const write=await api(new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer a','Content-Type':'application/json'},body:JSON.stringify({owner_id:b,version:0,op:{type:'account',platform:'LinkedIn',label:'Tenant A'}})}));
 assert.equal(write.status,200);assert.equal(rows.get(a).version,1);assert.equal(rows.get(b).version,0);assert.equal(rows.get(b).payload.accounts[0].label,'Tenant B');
 assert.deepEqual(calls.map(c=>c.method),['GET','GET','POST']);
 const forbidden=await api(new Request(endpoint,{method:'POST',headers:{Authorization:'Bearer a','Content-Type':'application/json'},body:JSON.stringify({version:1,op:{type:'update-reference',id:'private-reference',revision:1,label:'Intruder',metadata:{format:'text',stage:'ready',platforms:[]}}})}));
 assert.equal(forbidden.status,409);assert.equal(rows.get(a).version,1);assert.equal(rows.get(b).version,0);assert.equal(rows.get(b).payload.library[0].label,'Private reference');assert.deepEqual(calls.map(c=>c.method),['GET','GET','POST','GET']);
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
 assert.match(html,/cloud-reference-form/);assert.match(html,/edit-cloud-reference/);assert.ok(html.includes('opts(d.shared,d.targets)'));assert.ok(html.includes('opts(d.individual[id],[id])'));assert.ok(html.includes('r.id===refs[i]&&cloudReferenceFits(r,acct(account))'));assert.ok(html.includes('if(step>0)content+=composerExtras(d);'));assert.match(html,/cloud-analysis-form/);
 const {Script}=await import('node:vm');
 const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];assert.ok(scripts.length>0);for(const [,source] of scripts)new Script(source);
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
 // New metadata must survive a fresh API instance without altering legacy rows.
 await command({type:'reference',label:'Synthetic metadata',metadata:{format:'image',stage:'ready',platforms:['YouTube']}});
 const managed=current.state.library.at(-1);
 await command({type:'plan',mode:'shared',when:'now',approval:true,targets:[{account:b.id,reference:managed.id,revision:managed.revision}]});
 const review=current.state.plans.at(-1);
 await command({type:'update-reference',id:managed.id,revision:managed.revision,label:'Revised',metadata:{format:'image',stage:'needs-changes',platforms:['YouTube']}});
 assert.equal(current.state.plans.at(-1).stale,true);
 await command({type:'approve',id:review.id},409);
 const updated=structuredClone(current);api=createStudioCloudApi(config);assert.deepEqual(await read(),updated);
 assert.equal(current.state.library[0].id,ref.id);assert.equal(row.version,writes);
});

test('reference intelligence preserves legacy placeholders and invalidates old plan revisions',()=>{
 let state=fresh();
 const command=op=>{state=applyStudioCommand(state,op)};
 const metadata={format:'video',stage:'ready',platforms:['YouTube','LinkedIn']};
 command({type:'account',platform:'LinkedIn',label:'Synthetic'});
 command({type:'account',platform:'Instagram',label:'Synthetic'});
 const [a,b]=state.accounts;
 command({type:'reference',label:'Legacy'});
 const legacy=structuredClone(state.library[0]);
 const makePlan=(r,account)=>({type:'plan',mode:'shared',when:'now',approval:true,targets:[{account:account.id,reference:r.id,revision:r.revision}]});
 command(makePlan(legacy,b));assert.equal(isPlanStale(state,state.plans[0]),false);
 command({type:'reference',label:'Metadata',metadata:{...metadata,stage:'draft'}});
 let ref=state.library[1];assert.equal(ref.eligible,false);
 const reject=(op,code)=>{const copy=structuredClone(state);assert.throws(()=>applyStudioCommand(state,op),e=>e.code===code);assert.deepEqual(state,copy)};
 reject(makePlan(ref,a),409);
 reject({type:'reference',label:'Invalid',metadata:{...metadata,platforms:['unknown']}},400);
 reject({type:'reference',label:'Invalid',metadata:{...metadata,platforms:['LinkedIn','LinkedIn']}},400);
 reject({type:'reference',label:'Invalid',metadata:{...metadata,format:'invalid'}},400);
 reject({type:'reference',label:'Invalid',metadata:{...metadata,stage:'published'}},400);
 reject({type:'reference',label:'Invalid',metadata:{...metadata,platforms:'LinkedIn'}},400);
 reject({type:'update-reference',id:ref.id,revision:0,label:ref.label,metadata},409);
 command({type:'update-reference',id:ref.id,revision:1,label:ref.label,metadata:{...metadata,credentials:'do-not-store',body:'do-not-store'}});
 ref=state.library[1];assert.equal(ref.revision,2);assert.equal(ref.eligible,true);
 assert.deepEqual(ref.metadata,{format:'video',stage:'ready',platforms:['LinkedIn','YouTube']});
 reject({type:'update-reference',id:ref.id,revision:2,label:ref.label,metadata},400);
 reject(makePlan(ref,b),409);
 command(makePlan(ref,a));
 const planned=state.plans[1];assert.equal(isPlanStale(state,planned),false);
 reject({type:'plan',mode:'shared',when:'now',approval:true,targets:[null]},400);
 command({type:'update-reference',id:ref.id,revision:2,label:'Updated',metadata:{...metadata,stage:'needs-changes'}});
 assert.equal(state.library[1].revision,3);assert.equal(isPlanStale(state,planned),true);
 reject({type:'approve',id:planned.id},409);
 reject(makePlan(ref,a),409);
 assert.deepEqual(state.library[0],legacy);assert.equal(isPlanStale(state,state.plans[0]),false);
 command({type:'update-reference',id:ref.id,revision:3,label:'Updated',metadata:{...metadata,platforms:[]}});
 command(makePlan(state.library[1],b));
 command({type:'approve',id:state.plans[2].id});assert.equal(state.plans[2].status,'approved');
});

test('cloud reference editor renders metadata, escapes labels and submits revision with intended platforms',async()=>{
 const {readFile}=await import('node:fs/promises');
 const {createContext,runInContext}=await import('node:vm');
 const handlers={},elements=new Map(),commands=[];
 const element=id=>{if(!elements.has(id))elements.set(id,{value:'',innerHTML:'',focus(){},showModal(){this.open=true},close(){this.open=false},addEventListener(){}});return elements.get(id)};
 const ref={id:'r1',label:'<b>Private label</b>',revision:4,type:'Content metadata',eligible:true,metadata:{format:'video',stage:'ready',platforms:['YouTube']}};
 const context=createContext({icon:()=>'',
  state:{...fresh(),library:[ref],accounts:[{id:'a',label:'Synthetic Video',platform:'YouTube',enabled:true},{id:'b',label:'Synthetic Other',platform:'LinkedIn',enabled:true}]},
  filterPlatform:'all',filterAccount:'all',analytics(){},kpi:(l,v)=>l+': '+v,
  platforms:['LinkedIn','YouTube'],draft:null,page:'Library',dialogContext:null,
  library(){},createReference(){},opts(){},savePlan(){},settings(){},postLimits:{},empty:s=>s,render(){},notify(){},pages:[],names:{},routeNames:{},glyphs:{},
  $:element,esc:v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),
  document:{addEventListener:(name,fn)=>{(handlers[name]??=[]).push(fn)}},window:{},
  command:op=>{commands.push(JSON.parse(JSON.stringify(op)));return {state:{}}}
 });
 for(const name of ['time','client','media'])runInContext(await readFile(new URL('./studio-cloud-'+name+'.js',import.meta.url),'utf8'),context);
 runInContext('function acct(id){return state.accounts.find(a=>a.id===id)}',context);
 assert.match(runInContext("opts('', ['a'])",context),/Private label/);
 assert.doesNotMatch(runInContext("opts('', ['b'])",context),/Private label/);
 assert.match(runInContext("opts('', ['a','b'])",context),/No matching references/);
 context.insights=buildPlanningInsights(context.state);context.guidance=platformGuidance;
 runInContext('cloudPlanningInsights=insights;cloudPlatformGuidance=guidance;filterPlatform="YouTube"',context);
 assert.match(runInContext('analytics()',context),/Synthetic Video/);
 assert.doesNotMatch(runInContext('analytics()',context),/Synthetic Other/);
 assert.match(runInContext('analytics()',context),/Video: 1/);
 assert.match(runInContext('analytics()',context),/data-label="Check format">0</);
 assert.match(runInContext('library()',context),/Documented format/);
 assert.match(runInContext('library()',context),/Official documentation/);
 assert.match(runInContext('library()',context),/Analyze draft/);
 context.analysisResult={metrics:{characters:20,words:3,paragraphs:1,hashtags:0},checks:[{label:'Opening',status:'review',note:'<script>unsafe</script>'}],formatGuidance:{status:'unknown',note:'No guidance yet'},ai:{status:'failed'},mode:'rules'};
 assert.match(runInContext('renderCloudAnalysis(analysisResult)',context),/Rule-based analysis/);
 assert.match(runInContext('renderCloudAnalysis(analysisResult)',context),/&lt;script&gt;unsafe/);
 assert.doesNotMatch(runInContext('renderCloudAnalysis(analysisResult)',context),/<script>/);
 runInContext('openCloudAnalysis()',context);
 assert.match(element('dialog-content').innerHTML,/Live AI provider is not configured/);
 assert.doesNotMatch(element('dialog-content').innerHTML,/id="cloud-analysis-ai"/);
 element('workspace-dialog').close();
 assert.match(runInContext("cloudComposerGuidance({targets:['a'],mode:'shared',shared:'r1'})",context),/Documented format/);
 assert.match(runInContext("cloudGuidanceItem('YouTube','image','<test>')",context),/Format review suggested/);
 assert.match(runInContext("cloudGuidanceItem('Facebook','video')",context),/No guidance yet/);
 assert.match(runInContext("cloudGuidanceItem('YouTube','image','<test>')",context),/&lt;test&gt;/);
 assert.match(runInContext('analytics()',context),/No performance data is available/);
 assert.match(runInContext('library()',context),/&lt;b&gt;Private label/);
 assert.match(runInContext('library()',context),/Ready for planning/);
 assert.match(runInContext('library()',context),/YouTube/);
 runInContext('openCloudReference(state.library[0]); studioRequest=async op=>command(op);',context);
 assert.equal(element('workspace-dialog').open,true);
 assert.match(element('dialog-content').innerHTML,/Revision|revision/);
 element('cloud-ref-name').value='Revised';element('cloud-ref-format').value='video';
 element('cloud-ref-stage').value='ready';context.document.querySelectorAll=()=>[{value:'YouTube'}];
 const e={target:{id:'cloud-reference-form'},preventDefault(){},stopImmediatePropagation(){}};
 for(const handler of handlers.submit)await handler(e);
 assert.deepEqual(commands,[{type:'update-reference',id:'r1',revision:4,label:'Revised',metadata:{format:'video',stage:'ready',platforms:['YouTube']}}]);
 assert.equal(element('workspace-dialog').open,false);
});

test('planning insights separate platform coverage, legacy references, destination statuses and attention',()=>{
 const stamp=1800000000000;
 let s=fresh(),clock=stamp;
 const command=op=>{s=applyStudioCommand(s,op,{now:()=>clock})};
 for(const [platform,label] of [['YouTube','Video'],['LinkedIn','Text'],['Instagram','Disabled']])command({type:'account',platform,label});
 const [a,b,c]=s.accounts;
 const add=(label,format,stage,platforms)=>command({type:'reference',label,metadata:{format,stage,platforms}});
 add('Video ready','video','ready',['YouTube']);
 add('Any ready','image','ready',[]);
 add('Not ready','text','draft',['LinkedIn']);
 command({type:'reference',label:'Legacy'});
 const [video,image,draft,legacy]=s.library;
 const target=(acct,ref)=>({account:acct.id,reference:ref.id,revision:ref.revision});
 const plan=(targets,when='now',at,approval=true)=>command({type:'plan',mode:'shared',targets,when,at,approval});
 plan([target(a,image),target(b,image)],'later',stamp+900000);
 plan([target(b,legacy)],'draft');
 plan([target(a,video)]);command({type:'changes',id:s.plans.at(-1).id});
 plan([target(c,image)],'now',null,false);command({type:'enable',id:c.id,value:false});
 plan([target(a,video)]);command({type:'cancel',id:s.plans.at(-1).id});
 plan([target(b,image)]);command({type:'approve',id:s.plans.at(-1).id});
 const before=structuredClone(s);
 let result=buildPlanningInsights(s,{now:()=>stamp});
 let [x,y,z]=result.accounts;
 assert.equal(x.readyReferences,2);assert.equal(x.legacyReferences,1);
 assert.equal(x.formats.video,1);assert.equal(x.formats.image,1);
 assert.equal(y.readyReferences,1);assert.equal(y.formats.video,0);assert.equal(y.formats.text,0);assert.equal(y.legacyReferences,1);
 assert.equal(z.readyReferences,0);assert.equal(z.legacyReferences,0);assert.equal(z.enabled,false);
 assert.deepEqual(x.targets,{draft:0,review:1,planned:0,approved:0,changes:1,cancelled:1});
 assert.deepEqual(y.targets,{draft:1,review:1,planned:0,approved:1,changes:0,cancelled:0});
 // An approved "due now" plan counts for attention until it is marked as posted.
 assert.equal(x.attention,1);assert.equal(y.attention,1);assert.equal(z.attention,1);
 result=buildPlanningInsights(s,{now:()=>stamp+900000});
 assert.equal(result.accounts[0].attention,2);assert.equal(result.accounts[1].attention,2);
 assert.deepEqual(s,before);
 assert.ok(!JSON.stringify(result).includes('Legacy'));
 command({type:'update-reference',id:image.id,revision:image.revision,label:'Updated',metadata:{format:'image',stage:'needs-changes',platforms:[]}});
 result=buildPlanningInsights(s,{now:()=>stamp});
 assert.equal(result.accounts[0].attention,2);assert.equal(result.accounts[1].attention,2);
 assert.equal(result.accounts[1].readyReferences,0);
});

test('source-backed format guidance is conservative, scoped, and never blocks planning',()=>{
 assert.equal(formatGuidanceFor('LinkedIn','text'),'documented');
 assert.equal(formatGuidanceFor('LinkedIn Page','carousel'),'review');
 assert.equal(formatGuidanceFor('Instagram','text'),'review');
 assert.equal(formatGuidanceFor('Instagram Standalone','carousel'),'documented');
 assert.equal(formatGuidanceFor('YouTube','video'),'documented');
 assert.equal(formatGuidanceFor('YouTube','image'),'review');
 assert.equal(formatGuidanceFor('Threads','carousel'),'documented');
 assert.equal(formatGuidanceFor('Facebook','video'),'unknown');
 assert.equal(formatGuidanceFor('YouTube','other'),'unknown');
 assert.equal(formatGuidanceFor('__proto__','text'),'unknown');
 assert.equal(formatGuidanceFor('YouTube','constructor'),'unknown');
 for(const profile of Object.values(platformGuidance)){
  assert.equal(profile.reviewedOn,'2026-12-22');
  assert.ok(['developers.google.com','developers.facebook.com','learn.microsoft.com'].includes(new URL(profile.source).hostname));
 }
 let s=fresh();const op=x=>{s=applyStudioCommand(s,x)};
 for(const platform of ['LinkedIn','YouTube','Instagram','Threads','Facebook'])op({type:'account',platform,label:'Synthetic'});
 for(const format of ['text','image','video','carousel','link','other'])op({type:'reference',label:format,metadata:{format,stage:'ready',platforms:[]}});
 op({type:'reference',label:'Legacy'});
 const expected=[[3,2,1],[1,4,1],[3,2,1],[4,1,1],[0,0,6]];
 const snapshot=structuredClone(s),rows=buildPlanningInsights(s).accounts;
 for(const [i,row] of rows.entries()){
  assert.equal(row.readyReferences,6);assert.equal(row.legacyReferences,1);
  assert.deepEqual(Object.values(row.formatGuidance),expected[i]);
 }
 assert.deepEqual(s,snapshot);
 const youtube=s.accounts[1],text=s.library[0];
 op({type:'plan',mode:'shared',when:'now',approval:true,targets:[{account:youtube.id,reference:text.id,revision:text.revision}]});
 const plan=s.plans.at(-1);
 assert.equal(isPlanStale(s,plan),false);
 op({type:'approve',id:plan.id});
 assert.equal(s.plans.at(-1).status,'approved');
 assert.equal(s.accounts[1].connected,false);
 assert.ok(!Object.hasOwn(s,'platformGuidance'));
});

const syntheticDraft={text:'A useful lesson. Explain the main idea.\n\nTry one simple example. #Learning #learning',platform:'YouTube',format:'text',goal:'educate',useAi:false};
const syntheticFeedback={summary:'The draft has a clear teaching goal.',strengths:['Short paragraphs.'],improvements:['Clarify the example.']};
test('draft rules provide measured metrics, format advice and checks without storing text',()=>{
 const input=validateAnalysisInput(syntheticDraft),result=analyzeDraftRules(input);
 assert.equal(result.metrics.paragraphs,2);assert.equal(result.metrics.hashtags,2);
 assert.equal(result.formatGuidance.status,'review');
 assert.equal(result.checks.find(c=>c.label==='Hashtags').status,'review');
 assert.ok(result.metrics.words>0);assert.ok(!JSON.stringify(result).includes(syntheticDraft.text));
 assert.equal(analyzeDraftRules(validateAnalysisInput({...syntheticDraft,platform:'general'})).formatGuidance.status,'unknown');
 for(const bad of [{...syntheticDraft,text:' '},{...syntheticDraft,text:'x'.repeat(4001)},{...syntheticDraft,goal:'invalid'},{...syntheticDraft,format:'unknown'},{...syntheticDraft,useAi:'true'},{...syntheticDraft,model:'attacker/model'}])assert.throws(()=>validateAnalysisInput(bad),e=>e.status===400);
 assert.throws(()=>validateAiFeedback({...syntheticFeedback,tool:'publish'}));
 assert.throws(()=>validateAiFeedback({...syntheticFeedback,improvements:[]}));
});
test('analysis route authenticates, bounds inputs and only uses an explicitly requested provider',async()=>{
 const calls=[];let aiCalls=0,quotaCalls=0;
 const fetcher=async(url,opts)=>{
  assert.equal(new URL(url).pathname,'/auth/v1/user');assert.equal(opts.headers.apikey,'mock-public');
  calls.push(opts.headers.Authorization);
  return opts.headers.Authorization==='Bearer valid'?Response.json({id:'synthetic-owner'}):new Response('',{status:401});
 };
 const api=createStudioAnalysisApi({url:'https://example.invalid',publishableKey:'mock-public',fetcher,reserveAnalysisQuota:async token=>{assert.equal(token,'Bearer valid');quotaCalls++;return true},analysisProvider:async input=>{
  aiCalls++;assert.equal(aiCalls,quotaCalls);assert.equal(input.useAi,true);assert.equal(input.text,syntheticDraft.text);assert.equal(Object.hasOwn(input,'owner_id'),false);return syntheticFeedback;
 }});
 const req=(body,auth='valid',method='POST',contentType='application/json')=>new Request('https://preview.invalid/api/analysis',{method,headers:{...(auth?{Authorization:'Bearer '+auth}:{}),'Content-Type':contentType},...(method==='POST'?{body:typeof body==='string'?body:JSON.stringify(body)}:{})});
 assert.equal((await api(req(syntheticDraft,''))).status,401);assert.equal(calls.length,0);
 assert.equal((await api(req({...syntheticDraft,useAi:true},'bad'))).status,401);assert.equal(aiCalls,0);
 assert.equal((await api(req(null,'valid','GET'))).status,405);
 assert.equal((await api(req(syntheticDraft,'valid','POST','text/plain'))).status,415);
 assert.equal((await api(req(syntheticDraft,'valid','POST','application/jsonx'))).status,415);
 assert.equal((await api(req('{'))).status,400);
 assert.equal((await api(req({...syntheticDraft,text:'x'.repeat(4001)}))).status,400);
 assert.equal((await api(req('x'.repeat(57000)))).status,413);
 assert.equal((await api(req({...syntheticDraft,owner_id:'other'}))).status,400);assert.equal(aiCalls,0);
 const local=await api(req(syntheticDraft));assert.equal(local.status,200);assert.equal(local.headers.get('cache-control'),'no-store');
 const localData=await local.json();assert.equal(localData.mode,'rules');assert.equal(localData.ai.status,'not-requested');assert.equal(localData.stored,false);assert.equal(localData.publishing,false);assert.equal(aiCalls,0);assert.equal(quotaCalls,0);
 const response=await api(req({...syntheticDraft,useAi:true}));assert.equal(response.status,200);
 const data=await response.json();assert.equal(data.mode,'ai-assisted');assert.deepEqual(data.ai.feedback,syntheticFeedback);assert.equal(aiCalls,1);
 const fallback=await createStudioAnalysisApi({url:'https://example.invalid',publishableKey:'mock-public',fetcher})(req({...syntheticDraft,useAi:true}));
 assert.equal((await fallback.json()).ai.status,'unavailable');
 const broken=await createStudioAnalysisApi({url:'https://example.invalid',publishableKey:'mock-public',fetcher,reserveAnalysisQuota:async()=>true,analysisProvider:async()=>{throw Error('provider-secret')}})(req({...syntheticDraft,useAi:true}));
 const body=await broken.text();assert.ok(!body.includes('provider-secret'));assert.equal(JSON.parse(body).mode,'rules');assert.equal(JSON.parse(body).ai.status,'failed');
});
test('gateway adapter uses fixed destination, bounded output and validates structured model output',async()=>{
 let calls=0;
 const provider=createGatewayAnalysisProvider({apiKey:'synthetic-key',model:'synthetic/model',fetcher:async(url,req)=>{
  calls++;assert.equal(url,'https://ai-gateway.vercel.sh/v1/chat/completions');assert.equal(req.method,'POST');assert.equal(req.redirect,'error');assert.ok(req.signal);assert.equal(req.headers.Authorization,'Bearer synthetic-key');
  const body=JSON.parse(req.body);assert.equal(body.model,'synthetic/model');assert.equal(body.max_tokens,500);assert.equal(body.stream,false);assert.equal(body.response_format.type,'json_schema');assert.equal(body.tools,undefined);
  assert.deepEqual(JSON.parse(body.messages[1].content),{draft:syntheticDraft.text,platform:'YouTube',format:'text',goal:'educate'});
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(syntheticFeedback)}}]});
 }});
 assert.deepEqual(await provider({...syntheticDraft,useAi:true}),syntheticFeedback);assert.equal(calls,1);
 const invalid=createGatewayAnalysisProvider({apiKey:'synthetic-key',model:'synthetic/model',fetcher:async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({...syntheticFeedback,command:'publish'})}}]})});
 await assert.rejects(()=>invalid({...syntheticDraft,useAi:true}));
 const truncated=createGatewayAnalysisProvider({apiKey:'synthetic-key',model:'synthetic/model',fetcher:async()=>Response.json({choices:[{finish_reason:'length',message:{content:'{}'}}]})});
 await assert.rejects(()=>truncated({...syntheticDraft,useAi:true}));
 const oversized=createGatewayAnalysisProvider({apiKey:'synthetic-key',model:'synthetic/model',fetcher:async()=>Response.json({padding:'x'.repeat(33000)})});
 await assert.rejects(()=>oversized({...syntheticDraft,useAi:true}));
 assert.throws(()=>createGatewayAnalysisProvider({apiKey:'synthetic-key',model:'https://example.invalid'}));
});
test('preview routes draft analysis without persistence and excludes server source',async()=>{
 const {createCloudPreview}=await import('./studio-cloud-preview.mjs');
 const preview=createCloudPreview({url:'https://example.invalid',writeCapability:'synthetic-server',publishableKey:'synthetic-public',fetcher:async(url)=>{
  assert.equal(new URL(url).pathname,'/auth/v1/user');return Response.json({id:'synthetic-owner'});
 }});
 assert.equal((await preview(new Request('https://preview.invalid/api/analysis'))).status,401);
 const res=await preview(new Request('https://preview.invalid/api/analysis',{method:'POST',headers:{Authorization:'Bearer valid','Content-Type':'application/json'},body:JSON.stringify(syntheticDraft)}));
 assert.equal(res.status,200);assert.equal((await res.json()).mode,'rules');
 assert.equal((await preview(new Request('https://preview.invalid/scripts/studio-cloud-analysis.mjs'))).status,404);
 const {readFile}=await import('node:fs/promises');
 const config=JSON.parse(await readFile(new URL('../vercel.json',import.meta.url),'utf8'));
 assert.ok(config.rewrites.some(r=>r.source==='/api/analysis'&&r.destination==='/api/preview'));
});

test('AI quota RPC is server-only, scalar, bounded and fail closed',async()=>{
 const {createStudioAnalysisQuota}=await import('./studio-cloud-quota.mjs');
 let calls=0;
 const config={url:'https://example.invalid',publishableKey:'mock-public',writeCapability:'mock-proof'};
 const reserve=createStudioAnalysisQuota({...config,fetcher:async(url,opts)=>{
  calls++;assert.equal(String(url),'https://example.invalid/rest/v1/rpc/cos_preview_reserve_ai_quota');
  assert.deepEqual(opts.headers,{apikey:'mock-public',Authorization:'Bearer tenant','x-cos-preview-proof':'mock-proof','Content-Type':'application/json'});
  assert.equal(opts.method,'POST');assert.equal(opts.body,'{}');assert.equal(opts.redirect,'error');assert.ok(opts.signal);
  return Response.json(calls===1);
 }});
 assert.equal(await reserve('Bearer tenant'),true);assert.equal(await reserve('Bearer tenant'),false);assert.equal(calls,2);
 assert.equal(createStudioAnalysisQuota({...config,writeCapability:''}),undefined);
 await assert.rejects(()=>reserve('bad'));assert.equal(calls,2);
 for(const result of [Response.json({allowed:true}),Response.json('true'),Response.json('x'.repeat(100)),new Response('denied',{status:403})]){
  await assert.rejects(()=>createStudioAnalysisQuota({...config,fetcher:async()=>result})('Bearer tenant'));
 }
});
test('quota gate refuses denied, missing, failed and malformed reservations without invoking provider',async()=>{
 const fetcher=async()=>Response.json({id:'synthetic-owner'});
 let calls=0,consumed=0;
 const settings={url:'https://example.invalid',publishableKey:'mock-public',fetcher,analysisProvider:async()=>{calls++;return syntheticFeedback}};
 const req=()=>new Request('https://preview.invalid/api/analysis',{method:'POST',headers:{Authorization:'Bearer tenant','Content-Type':'application/json'},body:JSON.stringify({...syntheticDraft,useAi:true})});
 for(const [reserveAnalysisQuota,status] of [[undefined,'quota-unavailable'],[async()=>false,'quota-exhausted'],[async()=>{throw Error('private')},'quota-unavailable'],[async()=>({allowed:true}),'quota-unavailable']]){
  const result=await (await createStudioAnalysisApi({...settings,reserveAnalysisQuota})(req())).json();
  assert.equal(result.mode,'rules');assert.equal(result.ai.status,status);assert.equal(calls,0);
 }
 const reserveAnalysisQuota=async()=>{if(consumed===1)return false;consumed++;return true};
 const a=createStudioAnalysisApi({...settings,reserveAnalysisQuota,analysisProvider:async()=>{calls++;throw Error('failed')}});
 const b=createStudioAnalysisApi({...settings,reserveAnalysisQuota});
 const responses=await Promise.all([a(req()),b(req())]);const statuses=await Promise.all(responses.map(async r=>(await r.json()).ai.status));
 assert.ok(statuses.includes('quota-exhausted'));assert.equal(consumed,1);assert.equal(calls,1);
});
