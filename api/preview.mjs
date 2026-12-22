import {createCloudPreview} from '../scripts/studio-cloud-preview.mjs';
export default {async fetch(req){
 const {SUPABASE_URL:url,COS_PREVIEW_WRITE_CAPABILITY:writeCapability,SUPABASE_PUBLISHABLE_KEY:publishableKey}=process.env;
 if(!url||!writeCapability||!publishableKey)return new Response('Preview not configured',{status:503});
 const u=new URL(req.url);if(u.pathname==='/api/preview')u.pathname='/';
 // Live AI stays disabled until a verified no-cost provider and its account hard cap are confirmed.
 return createCloudPreview({url,writeCapability,publishableKey,env:process.env})(new Request(u,req));
}};
