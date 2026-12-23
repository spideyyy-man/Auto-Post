// What an outside AI assistant may do here: read, and write content DRAFTS. There is deliberately no tool that
// approves, deletes, schedules, marks as posted or publishes.
import {platforms} from './studio-cloud-rules.mjs';
// The app's rule for which text a platform gets.
const textFor=(r,platform)=>(r?.variants&&Object.hasOwn(r.variants,platform??'')?r.variants[platform]:r?.text)??'';

const str=(description,extra)=>({type:'string',description,...extra});
const draftFields={name:str('Short name, up to 100 characters'),text:str('The post text'),variants:{type:'object',additionalProperties:{type:'string'},description:'Text that differs on one platform, keyed by platform name. On update this replaces all platform versions.'},link:str('Optional https:// link to media or a page'),
 platforms:{type:'array',items:{type:'string',enum:platforms},description:'Intended platforms; leave out for any'}};
const none={type:'object',properties:{}};
export const tools=[
 {name:'list_brands',description:'List the brands. Each has its own accounts, content and plans.',inputSchema:none,annotations:{readOnlyHint:true}},
 {name:'list_accounts',description:'List the planning accounts (platform and name).',inputSchema:none,annotations:{readOnlyHint:true}},
 {name:'list_library',description:'List saved content: id, name, stage, platforms, text and link.',inputSchema:none,annotations:{readOnlyHint:true}},
 {name:'list_plans',description:'List plans with their status, times and accounts.',inputSchema:none,annotations:{readOnlyHint:true}},
 {name:'list_due_posts',description:'List approved or planned posts whose time has come and are not yet marked as posted.',inputSchema:none,annotations:{readOnlyHint:true}},
 {name:'create_draft',description:'Save a new content draft. The user reviews it, marks it ready and plans it in the app.',inputSchema:{type:'object',properties:draftFields,required:['name','text']}},
 {name:'update_draft',description:'Change a content draft that is not yet ready and not used by a plan. Fields left out stay as they are.',inputSchema:{type:'object',properties:{id:str('Id from list_library'),...draftFields},required:['id']}}
];

// Every other tool takes a brand by name; without one it works on the first brand.
for(const tool of tools)if(tool.name!=='list_brands')tool.inputSchema={...tool.inputSchema,properties:{...tool.inputSchema.properties,brand:str('Brand name from list_brands; leave out for the first brand')}};

export function createMcpHandler({base,fetcher=fetch}){
 async function app(op,version,brand,path='/api/workspace'){
  let res;
  try{res=await fetcher(base+path,{method:op?'POST':'GET',headers:{Authorization:'Bearer local',...(brand&&{'x-brand':brand}),...(op&&{'Content-Type':'application/json'})},...(op&&{body:JSON.stringify({op,version})})})}
  catch{throw Error('The app is not running. Start it with start-local.cmd and try again.')}
  const data=await res.json();
  if(!res.ok)throw Object.assign(Error(data.error||'The app refused the request.'),{status:res.status});
  return data;
 }
 // One retry: the user may save something in the app between the read and the write.
 async function change(build,brand){
  for(let attempt=0;;attempt++){
   const {state,version}=await app(null,null,brand);
   try{return await app(build(state),version,brand)}catch(e){if(e.status!==409||attempt)throw e}
  }
 }
 // The instant, and the same moment as the user reads it in the app.
 const when=(ms,zone='Asia/Kolkata')=>ms?{time:new Date(ms).toISOString(),localTime:new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:zone}).format(ms),timeZone:zone}:{time:null};
 const item=r=>({id:r.id,name:r.label,stage:r.metadata?.stage??'',platforms:r.metadata?.platforms??[],text:r.text??'',variants:r.variants??{},link:r.link??'',files:(r.media??[]).map(m=>m.name)});
 const brands=async()=>(await app(null,null,null,'/api/brands')).brands;
 async function call(name,args){
  if(!tools.some(t=>t.name===name))throw Error('Unknown tool.');
  if(name==='list_brands')return (await brands()).map(b=>b.name);
  let brand;
  if(args.brand!==undefined){
   const found=(await brands()).find(b=>b.name.toLowerCase()===String(args.brand).trim().toLowerCase());
   if(!found)throw Error('No brand has this name. Use list_brands.');
   brand=found.id;
  }
  if(name==='create_draft'){
   if(typeof args.text!=='string'||!args.text.trim())throw Error('Give the post text.');
   const saved=await change(()=>({type:'reference',label:args.name,text:args.text,link:args.link??'',...(args.variants&&{variants:args.variants}),metadata:{format:'text',stage:'draft',platforms:args.platforms??[]}}),brand);
   return {saved:item(saved.state.library.at(-1)),note:'Saved as a draft. The user must reload the app to see it.'};
  }
  if(name==='update_draft'){
   const saved=await change(state=>{
    const r=state.library.find(x=>x.id===args.id);
    if(!r)throw Error('No content has this id.');
    if(r.metadata?.stage==='ready'||!r.metadata||state.plans.some(p=>p.status!=='cancelled'&&p.targets.some(t=>t.reference===r.id)))throw Error('Only drafts that no plan uses can be changed here. Ask the user to edit this one in the app.');
    return {type:'update-reference',id:r.id,revision:r.revision,label:args.name??r.label,metadata:{...r.metadata,...(args.platforms&&{platforms:args.platforms})},...(args.text!==undefined&&{text:args.text}),...(args.variants!==undefined&&{variants:args.variants}),...(args.link!==undefined&&{link:args.link})};
   },brand);
   return {saved:item(saved.state.library.find(x=>x.id===args.id))};
  }
  const {state}=await app(null,null,brand);
  const account=id=>{const a=state.accounts.find(x=>x.id===id);return a?a.platform+' · '+a.label:'Removed account'};
  const content=id=>state.library.find(x=>x.id===id);
  if(name==='list_accounts')return state.accounts.map(a=>({platform:a.platform,name:a.label,enabled:a.enabled}));
  if(name==='list_library')return state.library.map(item);
  if(name==='list_plans')return state.plans.map(p=>({id:p.id,status:p.status,needsReview:p.stale,targets:p.targets.map(t=>({account:account(t.account),content:content(t.reference)?.label,...when(t.at??p.at,state.prefs.timezone),posted:Boolean(t.posted)}))}));
  return state.plans.filter(p=>['approved','planned'].includes(p.status)).flatMap(p=>p.targets.filter(t=>!t.posted&&(t.at??p.at)<=Date.now())
   .map(t=>({account:account(t.account),content:content(t.reference)?.label,files:(content(t.reference)?.media??[]).map(m=>m.name),text:textFor(content(t.reference),state.accounts.find(a=>a.id===t.account)?.platform),...when(t.at??p.at,state.prefs.timezone),needsReview:p.stale})));
 }
 // JSON-RPC over MCP's initialize handshake. Returns null for notifications.
 return async function handle({id,method,params}){
  if(id===undefined)return null;
  const ok=result=>({jsonrpc:'2.0',id,result});
  if(method==='initialize'){
   const known=['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
   return ok({protocolVersion:known.includes(params?.protocolVersion)?params.protocolVersion:known[0],capabilities:{tools:{}},serverInfo:{name:'content-os',version:'1.0.0'}});
  }
  if(method==='ping')return ok({});
  if(method==='tools/list')return ok({tools});
  if(method==='tools/call'){
   try{return ok({content:[{type:'text',text:JSON.stringify(await call(params?.name,params?.arguments??{}))}]})}
   catch(e){return ok({content:[{type:'text',text:e.message}],isError:true})}
  }
  return {jsonrpc:'2.0',id,error:{code:-32601,message:'Method not found'}};
 };
}
