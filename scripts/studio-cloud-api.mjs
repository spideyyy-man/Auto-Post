import {createStudioCloudStore} from './studio-cloud-store.mjs';
import {applyStudioCommand,isPlanStale,buildPlanningInsights,platformGuidance} from './studio-cloud-rules.mjs';
// Server-only handler; caller must supply deployment secrets, never browser config.
export function createStudioCloudApi({url,writeCapability,publishableKey,fetcher=fetch,analysisProvider,reserveAnalysisQuota,onReview}){
 const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 const view=row=>({version:row.version,state:{...row.payload,plans:row.payload.plans.map(p=>({...p,stale:isPlanStale(row.payload,p)}))},planningInsights:buildPlanningInsights(row.payload),platformGuidance,analysis:{providerConfigured:typeof analysisProvider==='function'&&typeof reserveAnalysisQuota==='function',maxCharacters:4000},galleryAvailable:false,publishing:false,connectionsLive:false});
 return async function handle(req){
  try{
   const token=req.headers.get('authorization');
   if(!token||!/^Bearer [^\s]+$/.test(token))return reply({error:'Sign in required'},401);
   const auth=await fetcher(new URL('/auth/v1/user',url),{headers:{apikey:publishableKey,Authorization:token}});
   if(!auth.ok)return reply({error:'Sign in required'},401);
   const {id:owner,email}=await auth.json();
   if(!['GET','POST'].includes(req.method))return reply({error:'Method not allowed'},405);
   const store=createStudioCloudStore({url,publishableKey,writeCapability,token,fetcher});
   let row=await store.read(owner);
   if(!row)row=await store.initialize(owner);
   if(req.method==='GET')return reply(view(row));
   if(!req.headers.get('content-type')?.startsWith('application/json'))return reply({error:'JSON required'},415);
   const raw=await req.text();if(raw.length>65536)return reply({error:'Request too large'},413);
   const body=JSON.parse(raw);
   if(!Number.isSafeInteger(body.version)||body.version!==row.version)return reply({error:'Workspace changed; reload and retry'},409);
   const payload=applyStudioCommand(row.payload,body.op);
   const saved=await store.compareAndSwap(owner,row.version,payload);
   // Runs after the save and swallows every failure: an alert must never cost the user their change.
   const waiting=new Set(row.payload.plans.filter(p=>p.status==='review').map(p=>p.id));
   const count=saved.payload.plans.filter(p=>p.status==='review'&&!waiting.has(p.id)).length;
   if(count&&onReview)try{await onReview({token,email,count})}catch{}
   return reply(view(saved));
  }catch(e){return reply({error:e.code===409||e.code===400?e.message:e instanceof SyntaxError?'Invalid JSON':'Workspace request failed'},e.code===409?409:e.code===400||e instanceof SyntaxError?400:500);}
 };
}
