import {createCloudPreview} from '../scripts/studio-cloud-preview.mjs';
import {createSaasApp} from '../saas/service.mjs';
import {createSaasRouter} from '../saas/router.mjs';

let cachedSaasRouter=null;
async function getSaasRouter(env){
 if(cachedSaasRouter)return cachedSaasRouter;
 const app=await createSaasApp({env,supabaseUrl:env.SUPABASE_URL||'',supabasePublishableKey:env.SUPABASE_PUBLISHABLE_KEY||''});
 cachedSaasRouter=createSaasRouter(app);
 return cachedSaasRouter;
}

export default {async fetch(req){
 const {SUPABASE_URL:url,COS_PREVIEW_WRITE_CAPABILITY:writeCapability,SUPABASE_PUBLISHABLE_KEY:publishableKey}=process.env;
 if(!url||!writeCapability||!publishableKey)return new Response('Preview not configured',{status:503});
 const u=new URL(req.url);if(u.pathname==='/api/preview')u.pathname='/';
 const saasRouter=await getSaasRouter(process.env);
 return createCloudPreview({url,writeCapability,publishableKey,env:process.env,saasRouter})(new Request(u,req));
}};
