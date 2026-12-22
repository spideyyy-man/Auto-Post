import {createCloudPreview} from '../scripts/studio-cloud-preview.mjs';
export default {async fetch(req){
 const {SUPABASE_URL:url,COS_PREVIEW_WRITE_CAPABILITY:writeCapability,SUPABASE_PUBLISHABLE_KEY:publishableKey}=process.env;
 if(!url||!writeCapability||!publishableKey)return new Response('Preview not configured',{status:503});
 const u=new URL(req.url);if(u.pathname==='/api/preview')u.pathname='/';
 // Keep live AI disabled until a specific provider, hard spend cap and durable quota are verified.
 return createCloudPreview({url,writeCapability,publishableKey})(new Request(u,req));
}};
